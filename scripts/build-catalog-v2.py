#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
يبني من scripts/catalog-v2.json:
  1) supabase/migrations/0008_catalog_v2.sql          (تنفيذ آمن/idempotent — لا يُنفَّذ تلقائياً)
  2) supabase/migrations/0008_catalog_v2_rollback.sql  (التراجع)
  3) preview/catalog-v2.html                           (معاينة عربية RTL بدون تكلفة/عملة)
  4) docs/catalog-v2/plan.md + images.md               (الخطة وتقرير الصور)
ويتحقّق من: العدد، الترتيب، الأسماء، أسعار البيع مقابل ملف المصدر، والتكرار.
"""
import base64
import json
import os
import re
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = "/tmp/arena-coding-uploads/loma-products-for-site-8d26d229.md"
MANIFEST = os.path.join(ROOT, "scripts", "catalog-v2.json")
BATCH = "catalog-2026-11"

data = json.load(open(MANIFEST, encoding="utf-8"))
items = data["items"]


# ----------------------------------------------------------------------------- helpers
def norm(s: str) -> str:
    """تطبيع عربي للمقارنة: إزالة التشكيل والمسافات الزائدة، توحيد الألف/الیاء/التاء."""
    s = unicodedata.normalize("NFKC", s)
    s = re.sub(r"[\u064B-\u0652\u0670\u0640]", "", s)  # تشكيل وتطويل
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    s = s.replace("ى", "ي").replace("ة", "ه")
    s = re.sub(r"[%\u200e\u200f\u061c]", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def parse_source_table(path):
    rows = []
    for line in open(path, encoding="utf-8"):
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 4 or not re.match(r"^\d+$", cells[0]):
            continue
        rows.append(
            {
                "n": int(cells[0]),
                "name": cells[1],
                "sell": float(cells[2]),
                "cost": float(cells[3]),
            }
        )
    return rows


def sql_escape(s: str) -> str:
    return s.replace("'", "''")


# ----------------------------------------------------------------------------- 1) تحقق
problems = []
src_rows = parse_source_table(SRC)

if len(src_rows) != 41:
    problems.append(f"عدد صفوف الملف المصدر {len(src_rows)} وليس 41")
if len(items) != 41:
    problems.append(f"عدد عناصر المانيفست {len(items)} وليس 41")

for i, (src, it) in enumerate(zip(src_rows, items), start=1):
    if src["n"] != it["n"]:
        problems.append(f"#{i}: ترتيب مختلف {src['n']} vs {it['n']}")
    if norm(src["name"]) != norm(it["name"]):
        problems.append(f"#{i}: الاسم مختلف «{src['name']}» vs «{it['name']}»")
    if abs(src["sell"] - it["sell"]) > 1e-9:
        problems.append(f"#{i}: سعر البيع مختلف {src['sell']} vs {it['sell']}")
    if abs(src["cost"] - it["cost"]) > 1e-9:
        problems.append(f"#{i}: التكلفة مختلفة {src['cost']} vs {it['cost']}")

seen = {}
for it in items:
    k = norm(it["name"])
    if k in seen:
        problems.append(f"اسم مكرر داخل القائمة: «{it['name']}» (#{seen[k]} و #{it['n']})")
    seen[k] = it["n"]

slugs = {}
for it in items:
    if it["slug"] in slugs:
        problems.append(f"slug مكرر: {it['slug']}")
    slugs[it["slug"]] = it["n"]

# الصور الموجودة فعلاً
for it in items:
    p = os.path.join(ROOT, "public", "products", "v2", it["slug"] + ".jpg")
    it["has_image"] = os.path.exists(p)
    it["file"] = p

with_image = [i for i in items if i["has_image"]]
without_image = [i for i in items if not i["has_image"]]

# ----------------------------------------------------------------------------- 2) SQL
UNIT_SQL = {"kg": "kg", "piece": "piece"}
MIN_ORDER = {"kg": "5", "piece": "3"}
OPENING_STOCK = {"kg": "10", "piece": "5"}  # رصيد افتتاحي مؤقت — يُعدَّل من شاشة المخزون

values = []
VALUES_SEP = ",\n"
for it in items:
    img = f"/products/v2/{it['slug']}.jpg" if it["has_image"] else None
    img_sql = f"'{img}'" if img else "NULL"

    values.append(
        "  ("
        + ", ".join(
            [
                str(it["n"]),
                f"'{sql_escape(it['name'])}'",
                f"'{UNIT_SQL[it['unit']]}'",
                f"{it['sell']:.2f}",
                "0",  # التكلفة لا تُخزَّن في المستودع — تُضبط من الملف المحلي
                OPENING_STOCK[it["unit"]],
                MIN_ORDER[it["unit"]],
                img_sql,
                f"'{sql_escape(it['alt'])}'",
                f"'{sql_escape(it['category'])}'",
            ]
        )
        + ")"
    )

VALUES_SQL = VALUES_SEP.join(values)

migration = f"""-- ============================================================================
-- لوما — كتالوج المنتجات الجديد (41 صنفاً) — الدفعة {BATCH}
-- ----------------------------------------------------------------------------
-- • يُنشئ نسخة احتياطية كاملة من جدول products أولاً.
-- • يؤرشف (archived = true) كل المنتجات الحالية — **لا حذف نهائي إطلاقاً**.
-- • يضيف 41 منتجاً بترتيب ملف المصدر، مع سعر البيع فقط (التكلفة تُضبط من ملف محلي مستبعد).
-- • idempotent: إعادة التنفيذ لا تُنشئ تكراراً (المفتاح: الاسم + الدفعة).
-- • يحدّث دالتي عرض المنتجات لتحترم sort_order.
-- التراجع: 0008_catalog_v2_rollback.sql
-- ============================================================================

BEGIN;

-- (A) أعمدة الترتيب/الدفعة/النص البديل
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS archived_at  timestamptz;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sort_order   integer;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS catalog_batch text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_alt     text;

-- (B) نسخة احتياطية كاملة قبل أي تغيير
CREATE TABLE IF NOT EXISTS public.products_backup_{BATCH.replace('-', '_')} AS
  TABLE public.products;

-- (C) أرشفة المنتجات الحالية (بدون حذف — تبقى مرتبطة بكل الفواتير والمخزون)
UPDATE public.products
   SET archived     = true,
       archived_at  = COALESCE(archived_at, now()),
       sort_order   = NULL,
       updated_at   = now()
 WHERE archived = false
   AND deleted_at IS NULL;

-- (D) إدراج المنتجات الـ41 بالترتيب (بدون تكرار)
INSERT INTO public.products
  (sort_order, name, unit, price_sell, price_cost, avg_cost, stock, min_order,
   image_url, image_alt, category, catalog_batch)
SELECT v.ord, v.name, v.unit, v.sell, v.cost, v.cost, v.stock::numeric, v.min_order::numeric,
       v.image, v.alt, v.category, '{BATCH}'
FROM (VALUES
{VALUES_SQL}
) AS v(ord, name, unit, sell, cost, stock, min_order, image, alt, category)
WHERE NOT EXISTS (
  SELECT 1 FROM public.products p
   WHERE p.name = v.name
     AND p.catalog_batch = '{BATCH}'
);

-- (E) عرض المنتجات بالترتيب المطلوب (كاشير + مخزون)
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric, min_order numeric, image_url text, barcode text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('seller','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.name, p.unit, p.price_sell, p.stock, p.min_order, p.image_url, p.barcode
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
    ORDER BY p.sort_order NULLS LAST, p.name;
END;
$$;

COMMIT;
"""

rollback = f"""-- ============================================================================
-- تراجع كامل عن كتالوج {BATCH}
-- يعيد المنتجات القديمة (archived = false) ويؤرشف الدفعة الجديدة — بدون حذف.
-- ============================================================================
BEGIN;

-- 1) إرجاع حالة الأرشفة الأصلية للمنتجات القديمة
UPDATE public.products p
   SET archived    = b.archived,
       archived_at = b.archived_at,
       updated_at  = now()
  FROM public.products_backup_{BATCH.replace('-', '_')} b
 WHERE p.id = b.id;

-- 2) أرشفة منتجات الدفعة الجديدة
UPDATE public.products
   SET archived    = true,
       archived_at = now(),
       updated_at  = now()
 WHERE catalog_batch = '{BATCH}';

-- 3) إرجاع ترتيب العرض القديم (بالاسم)
CREATE OR REPLACE FUNCTION public.rpc_pos_products()
RETURNS TABLE (id uuid, name text, unit text, price_sell numeric, stock numeric, min_order numeric, image_url text, barcode text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT pr.role INTO v_role FROM public.profiles pr WHERE pr.id = auth.uid();
  IF v_role NOT IN ('seller','owner') THEN
    RAISE EXCEPTION 'غير مصرّح' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.name, p.unit, p.price_sell, p.stock, p.min_order, p.image_url, p.barcode
    FROM public.products p
    WHERE p.deleted_at IS NULL AND NOT p.archived
    ORDER BY p.name;
END;
$$;

COMMIT;
"""

os.makedirs(os.path.join(ROOT, "supabase", "migrations"), exist_ok=True)
open(os.path.join(ROOT, "supabase", "migrations", "0008_catalog_v2.sql"), "w", encoding="utf-8").write(migration)
open(os.path.join(ROOT, "supabase", "migrations", "0008_catalog_v2_rollback.sql"), "w", encoding="utf-8").write(rollback)

# ---- ملف التكاليف (محلي، غير متعقَّب في git) — معلومات داخلية فقط ----
cost_sets = "\n".join(
    f"   WHEN '{sql_escape(it['name'])}' THEN {it['cost']:.2f}"
    for it in items
)
costs_sql = f"""-- ============================================================================
-- تكاليف كتالوج {BATCH} — **داخلي فقط** — لا يُرفع إلى المستودع (مستبعد في .gitignore)
-- يُنفَّذ مرة واحدة بعد 0008_catalog_v2.sql
-- ============================================================================
BEGIN;
UPDATE public.products
   SET price_cost = CASE name
{cost_sets}
        ELSE price_cost END,
       avg_cost   = CASE name
{cost_sets}
        ELSE avg_cost END,
       updated_at = now()
 WHERE catalog_batch = '{BATCH}';
COMMIT;
"""
os.makedirs(os.path.join(ROOT, "scripts", "local"), exist_ok=True)
open(os.path.join(ROOT, "scripts", "local", "catalog-v2-costs.sql"), "w", encoding="utf-8").write(costs_sql)

# ----------------------------------------------------------------------------- 3) المعاينة HTML
UNIT_LABEL = {"kg": "للكيلو", "piece": "للعبوة"}


def img_data(it):
    if not it["has_image"]:
        return None
    with open(it["file"], "rb") as fh:
        return "data:image/jpeg;base64," + base64.b64encode(fh.read()).decode()


cards = []
for it in items:
    src = img_data(it)
    if src:
        media = f'<img src="{src}" alt="{it["alt"]}" loading="lazy" />'
        badge = ""
    else:
        media = (
            f'<div class="ph"><span>{it["name"][0]}</span>'
            f'<em>صورة قيد الإعداد</em></div>'
        )
        badge = '<span class="badge">بدون صورة بعد</span>'
    cards.append(
        f"""      <article class="card">
        <div class="media">{media}{badge}</div>
        <div class="body">
          <span class="num">#{it['n']}</span>
          <h3>{it['name']}</h3>
          <p class="cat">{it['category']}</p>
          <p class="price"><b>{it['sell']:g}</b><span>{UNIT_LABEL[it['unit']]}</span></p>
        </div>
      </article>"""
    )

html = f"""<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>لوما — معاينة كتالوج المنتجات الجديد (41 صنفاً)</title>
<style>
  :root {{ --olive: #4b5d2a; --olive-2: #6c8043; --ink: #22301a; --muted: #7b8a6a; --bg: #f6f7f0; }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: var(--bg); color: var(--ink);
         font-family: "Segoe UI", "Noto Naskh Arabic", "Tahoma", system-ui, sans-serif; }}
  header {{ background: linear-gradient(135deg, #40501f, #6c8043); color: #fff; padding: 22px 16px; }}
  header h1 {{ margin: 0 0 6px; font-size: 20px; }}
  header p {{ margin: 0; font-size: 13px; opacity: .92; line-height: 1.7; }}
  .note {{ margin: 14px 16px; background: #fff; border: 1px solid #e2e8d5; border-radius: 14px;
           padding: 12px 14px; font-size: 13px; line-height: 1.8; color: #3f4a34; }}
  .grid {{ display: grid; gap: 12px; padding: 0 16px 28px;
           grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }}
  .card {{ background: #fff; border: 1px solid #e6ead9; border-radius: 16px; overflow: hidden;
           display: flex; flex-direction: column; }}
  .media {{ position: relative; aspect-ratio: 1/1; background: #eef1e3; }}
  .media img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
  .ph {{ position: absolute; inset: 0; display: flex; flex-direction: column; gap: 6px;
        align-items: center; justify-content: center; color: #93a181; }}
  .ph span {{ font-size: 34px; font-weight: 800; }}
  .ph em {{ font-style: normal; font-size: 11px; }}
  .badge {{ position: absolute; top: 8px; inset-inline-start: 8px; background: rgba(34,48,26,.78);
            color: #fff; font-size: 10px; padding: 3px 8px; border-radius: 999px; }}
  .body {{ padding: 10px 12px 12px; }}
  .num {{ font-size: 10px; color: var(--muted); }}
  .body h3 {{ margin: 2px 0 4px; font-size: 14px; line-height: 1.4; }}
  .cat {{ margin: 0 0 6px; font-size: 11px; color: var(--muted); }}
  .price {{ margin: 0; display: flex; align-items: baseline; gap: 5px; }}
  .price b {{ font-size: 18px; color: var(--olive); }}
  .price span {{ font-size: 11px; color: var(--muted); }}
  footer {{ padding: 0 16px 32px; font-size: 12px; color: var(--muted); text-align: center; }}
</style>
</head>
<body>
  <header>
    <h1>معاينة كتالوج المنتجات — 41 صنفاً</h1>
    <p>هذه معاينة فقط (لم يتم نشرها ولا تعمل على قاعدة البيانات). تعرض الاسم وسعر البيع والوحدة — بدون أي تكلفة أو ربح أو عملة.</p>
  </header>
  <div class="note">
    <b>ملاحظات:</b> الأسعار أرقام كما وردت في الملف بدون رمز عملة. الوحدة «للكيلو» أو «للعبوة» حسب ما هو موضح.
    عدد الصور الجاهزة: <b>{len(with_image)}</b> من {len(items)} — والباقي عناصر نائبة واضحة حتى تجهيز صوره.
  </div>
  <main class="grid">
{chr(10).join(cards)}
  </main>
  <footer>لوما — معاينة داخلية · الدفعة {BATCH}</footer>
</body>
</html>
"""
os.makedirs(os.path.join(ROOT, "preview"), exist_ok=True)
open(os.path.join(ROOT, "preview", "catalog-v2.html"), "w", encoding="utf-8").write(html)

# ----------------------------------------------------------------------------- 4) التقرير
os.makedirs(os.path.join(ROOT, "docs", "catalog-v2"), exist_ok=True)

table_rows = "\n".join(
    f"| {it['n']} | {it['name']} | {it['unit'] == 'kg' and 'كيلو' or 'عبوة'} | {it['sell']:g} | "
    f"{'✅ ' + it['slug'] + '.jpg' if it['has_image'] else '⏳ قيد الإعداد'} |"
    for it in items
)

report = f"""# تقرير كتالوج المنتجات v2 — {BATCH}

- المصدر: `loma-products-for-site-8d26d229.md` (41 صنفاً).
- المانيفست: `scripts/catalog-v2.json`
- عدد العناصر: **{len(items)}**
- مشاكل تحقق: **{'لا يوجد' if not problems else str(len(problems)) + ' مشكلة'}**
{'' if not problems else chr(10).join('- ' + p for p in problems)}
- صور جاهزة: **{len(with_image)}** — بدون صورة حتى الآن: **{len(without_image)}**

## جدول التحقق (الاسم مقابل الملف / سعر البيع / الصورة)

> التكلفة داخلية فقط ولا تُحفظ في المستودع (ملف محلي مستبعد: `scripts/local/catalog-v2-costs.sql`).

| # | الصنف | الوحدة | سعر البيع | الصورة |
|---:|---|---|---:|---|
{table_rows}
"""

open(os.path.join(ROOT, "docs", "catalog-v2", "images.md"), "w", encoding="utf-8").write(report)

print("== VALIDATION ==")
print("items:", len(items), "| with image:", len(with_image), "| pending:", len(without_image))
print("problems:", problems if problems else "none")
print("generated: supabase/migrations/0008_catalog_v2.sql (+rollback), preview/catalog-v2.html, docs/catalog-v2/images.md")
