/**
 * اختبارات الليبل — 80×60 مم و4×5 سم (40×50 مم)، الاتجاهين، الدوران، والـpreflight.
 * تشغيل: npm run test:label
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LABEL_ORIENTATION,
  LABEL_ORIGIN,
  LABEL_SLOGAN,
  DEFAULT_LABEL_SIZE,
  DEFAULT_PRINTER_PROFILE,
  SECOND_LABEL_SIZE,
  buildLabelLayout,
  labelDimensions,
  dotsForMm,
  makeTsplBitmap,
  makeZpl,
  parsePrintSettings,
  preflightPrint,
  type LabelData,
  type LabelOrientation,
  type LabelSize,
} from './label';
import { barcodeBars } from './label-render';
import { buildPrintBlobHtml } from './label-job';
import { labelJobSchema } from './label-schema';
import { updateProductLabelSchema } from './validation';

const DATA: LabelData = {
  productName: 'مخلل خيار بلدي مقرمش',
  packType: 'جرة',
  weight: '500 جم',
  lot: 'LT-2612-07',
  productionDate: '2026-12-01',
  expiryDate: '2027-06-01',
  ingredients: 'خيار، ماء، ملح، خل، ثوم، شطة، كزبرة خضراء، بهارات طبيعية',
  barcode: '6224000000001',
};

const SIZES: LabelSize[] = [DEFAULT_LABEL_SIZE, SECOND_LABEL_SIZE];
// الاتجاه ثابت (landscape) — لا نختبر portrait لأنه لم يعد مستخدمًا في أي مسار
const ORIENTATIONS: LabelOrientation[] = [LABEL_ORIENTATION];

function layoutFor(size: LabelSize, orientation: LabelOrientation) {
  const dims = labelDimensions(size, orientation);
  return { dims, layout: buildLabelLayout(dims.widthMm, dims.heightMm, DATA, orientation) };
}

describe('buildLabelLayout — المقاسات والاتجاهات', () => {
  for (const size of SIZES) {
    for (const orientation of ORIENTATIONS) {
      const tag = `${size.widthMm}×${size.heightMm} ${orientation}`;

      it(`${tag}: لا يوجد أي عنصر خارج الإطار ولا تحذير overflow`, () => {
        const { layout } = layoutFor(size, orientation);
        expect(layout.overflow).toEqual([]);
        const rects = [
          ['header', layout.header],
          ['logo', layout.logo],
          ['qr', layout.qr],
          ['name', layout.name],
          ['pack', layout.pack],
          ['lot', layout.lot],
          ['dates', layout.dates.rect],
          ['ingredients', layout.ingredients],
          ['barcode', layout.barcode.rect],
          ['strip', layout.strip.rect],
        ] as const;
        for (const [id, r] of rects) {
          expect(r.x, `${id}.x`).toBeGreaterThanOrEqual(-0.01);
          expect(r.y, `${id}.y`).toBeGreaterThanOrEqual(-0.01);
          expect(r.x + r.w, `${id} right`).toBeLessThanOrEqual(layout.widthMm + 0.01);
          expect(r.y + r.h, `${id} bottom`).toBeLessThanOrEqual(layout.heightMm + 0.01);
        }
      });

      it(`${tag}: الخطوط لا تقل عن 1.55 مم`, () => {
        const { layout } = layoutFor(size, orientation);
        const fonts = [
          layout.brand.fontMm,
          layout.name.fontMm,
          layout.pack.fontMm,
          layout.lot.fontMm,
          layout.dates.fontMm,
          layout.ingredients.fontMm,
          layout.barcode.fontMm,
        ];
        for (const f of fonts) expect(f).toBeGreaterThanOrEqual(1.55);
      });

      it(`${tag}: الباركود والـQR سليمان`, () => {
        const { layout } = layoutFor(size, orientation);
        const parsed = barcodeBars(layout.barcode.value);
        expect(parsed).not.toBeNull();
        expect(layout.barcode.bars.h).toBeGreaterThanOrEqual(5);
        expect(layout.barcode.bars.w).toBeGreaterThan(0);
        // مربع QR مربع وبحجم قابل للقراءة
        expect(layout.qr.w).toBeCloseTo(layout.qr.h, 1);
        expect(layout.qr.w).toBeGreaterThanOrEqual(6.5);
        // الباركود داخل الإطار ولا يتقاطع مع المكونات
        expect(layout.ingredients.y + layout.ingredients.h).toBeLessThanOrEqual(layout.barcode.rect.y + 0.01);
      });

      it(`${tag}: العنصر الأول (الشريط) عند 0,0 بلا هوامش`, () => {
        const { layout } = layoutFor(size, orientation);
        expect(layout.header.x).toBe(0);
        expect(layout.header.y).toBe(0);
        expect(layout.header.w).toBe(layout.widthMm);
      });
    }
  }
});

describe('صفحة الطباعة — المقاس بالمليمتر وبلا هوامش', () => {
  const baseJob = (size: LabelSize, orientation: LabelOrientation, rotate180: boolean) => {
    const dims = labelDimensions(size, orientation);
    return labelJobSchema.parse({
      version: 1,
      id: 'test-job-0001',
      kind: 'label',
      createdAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      copies: 1,
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      orientation,
      data: DATA,
      png: 'data:image/png;base64,iVBORw0KGgo=',
      printer: { ...DEFAULT_PRINTER_PROFILE, rotate180 },
    });
  };

  for (const size of SIZES) {
    for (const orientation of ORIENTATIONS) {
      it(`${size.widthMm}×${size.heightMm} ${orientation}: .print-page بالحجم الدقيق بلا padding/margin/min-height`, () => {
        const job = baseJob(size, orientation, false);
        const html = buildPrintBlobHtml(job);
        const dims = labelDimensions(size, orientation);
        expect(html).toContain(`@page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }`);
        expect(html).toContain(`.print-page { position: relative; width: ${dims.widthMm}mm; height: ${dims.heightMm}mm;`);
        expect(html).not.toMatch(/min-height/);
        expect(html).not.toMatch(/54mm|86mm/);
        expect(html).not.toMatch(/rotate\(180deg\)/);
      });
    }
  }

  it('rotate180 مفعّل: التدوير على .print-page فقط ومركز الصفحة', () => {
    const html = buildPrintBlobHtml(baseJob(DEFAULT_LABEL_SIZE, 'portrait', true));
    expect(html).toContain('transform: rotate(180deg); transform-origin: center center;');
  });

  it('print.css: لا يوجد @page ثابت ولا min-height في وضع الطباعة', () => {
    const css = readFileSync(join(process.cwd(), 'app/labels/print/print.css'), 'utf8');
    expect(css).not.toMatch(/@page\s*\{\s*size:\s*54mm/);
    expect(css).not.toMatch(/size:\s*\d+mm\s+\d+mm/);
    const printBlock = css.slice(css.indexOf('@media print'));
    expect(printBlock).toMatch(/html,\s*body,\s*\.labels-print-body,\s*\.print-shell\s*\{\s*min-height:\s*0/);
    expect(css).toMatch(/\.print-page\[data-rotate='180'\]\s*\{\s*transform:\s*rotate\(180deg\)/);
  });
});

describe('أوامر الطابعة', () => {
  const layout80x60 = layoutFor(DEFAULT_LABEL_SIZE, 'portrait').layout;

  it('ZPL عند 203DPI: 80×60 بالطول = ^PW640 / ^LL480', () => {
    const zpl = makeZpl(layout80x60, { ...DEFAULT_PRINTER_PROFILE, dpi: 203 });
    expect(zpl).toContain('^PW640');
    expect(zpl).toContain('^LL480');
    expect(zpl).not.toContain('^POI');
  });

  it('ZPL عند 300DPI: 80×60 بالطول = ^PW945 / ^LL709', () => {
    const zpl = makeZpl(layout80x60, { ...DEFAULT_PRINTER_PROFILE, dpi: 300 });
    expect(zpl).toContain('^PW945');
    expect(zpl).toContain('^LL709');
  });

  it('rotate180 يضيف ^POI في ZPL', () => {
    const zpl = makeZpl(layout80x60, { ...DEFAULT_PRINTER_PROFILE, dpi: 203, rotate180: true });
    expect(zpl).toContain('^POI');
  });
});

describe('إعدادات الطباعة — الافتراضي والترحيل', () => {
  it('الافتراضي الجديد 80×60 والثاني 4×5 سم، بدون 54×86', () => {
    const s = parsePrintSettings({});
    expect(s.defaultSizeId).toBe(DEFAULT_LABEL_SIZE.id);
    expect(s.sizes.map((x) => `${x.widthMm}x${x.heightMm}`)).toEqual(['80x60', '40x50']);
    expect(s.printer.printableWidthMm).toBe(80);
    expect(s.printer.rotate180).toBe(false);
  });

  it('54×86 لا يُضاف تلقائيًا ولا يُفرض', () => {
    const s = parsePrintSettings({
      defaultSizeId: 'label-40x50',
      sizes: [{ id: 'label-40x50', name: '4×5 سم', widthMm: 40, heightMm: 50 }],
    });
    expect(s.sizes.some((x) => x.widthMm === 54)).toBe(false);
    expect(s.defaultSizeId).toBe('label-40x50');
  });

  it('الإعدادات القديمة بافتراضي 54x86 تُرحَّل إلى 80×60', () => {
    const s = parsePrintSettings({
      defaultSizeId: '54x86',
      sizes: [{ id: '54x86', name: '54×86 مم', widthMm: 54, heightMm: 86 }],
    });
    expect(s.defaultSizeId).toBe(DEFAULT_LABEL_SIZE.id);
    expect(s.sizes.some((x) => x.id === DEFAULT_LABEL_SIZE.id)).toBe(true);
  });
});

describe('preflight — منع الطباعة المقطوعة', () => {
  const ok = {
    jobWidthMm: 80,
    jobHeightMm: 60,
    savedWidthMm: 80,
    savedHeightMm: 60,
    savedOrientation: 'portrait' as const,
    dirty: false,
    offsetXMm: 0,
    offsetYMm: 0,
    printableWidthMm: 80,
    overflow: [],
  };

  it('لا يمنع عند تطابق كل شيء', () => {
    expect(preflightPrint(ok).blockers).toEqual([]);
  });

  it('يمنع عند عدم تطابق المقاس المحفوظ', () => {
    const r = preflightPrint({ ...ok, jobWidthMm: 40, jobHeightMm: 50 });
    expect(r.blockers.length).toBeGreaterThan(0);
  });

  it('يمنع عند إزاحة خارج الحد الآمن', () => {
    expect(preflightPrint({ ...ok, offsetXMm: 9 }).blockers.length).toBeGreaterThan(0);
    expect(preflightPrint({ ...ok, offsetYMm: -6 }).blockers.length).toBeGreaterThan(0);
  });

  it('يمنع عندما يكون عرض الليبل أكبر من الرأس', () => {
    const r = preflightPrint({ ...ok, printableWidthMm: 54 });
    expect(r.blockers.some((b) => b.includes('عرض رأس الطباعة'))).toBe(true);
  });
});

describe('مسار الجسر — TSPL BITMAP بالمقاس الحقيقي', () => {
  // 40×50 بالعرض = 50×40 مم — نفس الليبل 4×5 سم مقلوبًا
  const landscape40x50 = labelDimensions(SECOND_LABEL_SIZE, 'landscape');

  for (const dpi of [203, 300] as const) {
    it(`50×40 مم عند ${dpi}DPI: SIZE وBITMAP بالأبعاد الصحيحة بدون تحجيم`, () => {
      const layout = buildLabelLayout(landscape40x50.widthMm, landscape40x50.heightMm, DATA, 'landscape');
      const widthPx = dotsForMm(landscape40x50.widthMm, dpi);
      const heightPx = dotsForMm(landscape40x50.heightMm, dpi);
      const bitmap = { widthPx, heightPx, bytes: new Uint8Array(Math.ceil(widthPx / 8) * heightPx) };
      const tspl = makeTsplBitmap(layout, { ...DEFAULT_PRINTER_PROFILE, dpi }, bitmap, 1);
      expect(tspl).toContain('SIZE 50.0 mm,40.0 mm');
      expect(tspl).toContain(`BITMAP 0,0,${Math.ceil(widthPx / 8)},${heightPx},0,`);
      expect(tspl).toContain('REFERENCE 0,0');
      expect(tspl).toContain('DIRECTION 0');
      // 50 مم بالضبط = عدد النقاط ÷ (dpi/25.4) — لا تقريب مرئي
      expect(Math.abs(widthPx / (dpi / 25.4) - 50)).toBeLessThan(0.2);
    });
  }

  it('الإزاحة تدخل في REFERENCE (معايرة الإزاحة تعمل في مسار الجسر)', () => {
    const layout = buildLabelLayout(80, 60, DATA, 'portrait');
    const bitmap = { widthPx: 640, heightPx: 480, bytes: new Uint8Array(80 * 480) };
    const tspl = makeTsplBitmap(layout, { ...DEFAULT_PRINTER_PROFILE, dpi: 203, offsetXMm: 1, offsetYMm: -0.5 }, bitmap, 1);
    expect(tspl).toContain('REFERENCE 8,-3'); // ceil(-0.5*8) = -3، نفس منطق makeTspl
  });

  it('rotate180 يضبط DIRECTION 1 في TSPL BITMAP', () => {
    const layout = buildLabelLayout(80, 60, DATA, 'portrait');
    const bitmap = { widthPx: 640, heightPx: 480, bytes: new Uint8Array(80 * 480) };
    const tspl = makeTsplBitmap(layout, { ...DEFAULT_PRINTER_PROFILE, dpi: 203, rotate180: true }, bitmap, 1);
    expect(tspl).toContain('DIRECTION 1');
  });
});


describe('الاتجاه الثابت والإعدادات المحفوظة', () => {
  it('الاتجاه الثابت = landscape، و80×60 يعطي 60 عرض × 80 طول', () => {
    expect(LABEL_ORIENTATION).toBe('landscape');
    const dims = labelDimensions(DEFAULT_LABEL_SIZE, LABEL_ORIENTATION);
    expect(dims).toEqual({ widthMm: 60, heightMm: 80 });
    const small = labelDimensions(SECOND_LABEL_SIZE, LABEL_ORIENTATION);
    expect(small).toEqual({ widthMm: 50, heightMm: 40 });
  });

  it('أي اتجاه محفوظ قديم يُتجاهل ويبقى landscape، والمقاسات والإزاحات لا تتغير', () => {
    const s = parsePrintSettings({
      orientation: 'portrait',
      defaultSizeId: 'label-40x50',
      sizes: [{ id: 'label-40x50', name: '4×5 سم', widthMm: 40, heightMm: 50 }],
      printer: { ...DEFAULT_PRINTER_PROFILE, offsetXMm: 1.5, offsetYMm: -0.5, dpi: 300 },
    });
    expect(s.orientation).toBe('landscape');
    expect(s.sizes[0]).toMatchObject({ widthMm: 40, heightMm: 50 });
    expect(s.printer.offsetXMm).toBe(1.5);
    expect(s.printer.offsetYMm).toBe(-0.5);
    expect(s.printer.dpi).toBe(300);
  });
});

describe('العنوان والشعار الثابتان', () => {
  it('النصوص الثابتة موجودة بالضبط كما اتفق عليها', () => {
    expect(LABEL_ORIGIN.title).toBe('إنتاج لوما');
    expect(LABEL_ORIGIN.address).toBe(
      'مدينة العبور - الحي الأول - سنتر الشريف - شارع البريد - خلف سنتر العبور'
    );
    expect(LABEL_SLOGAN).toBe('إنتاج لوما للمواد الغذائية الفاخرة');
  });

  for (const size of SIZES) {
    it(`${size.widthMm}×${size.heightMm}: العنوان والشعار داخل الإطار وخطوطهم ≥ 1.55 مم`, () => {
      const { layout } = layoutFor(size, LABEL_ORIENTATION);
      expect(layout.overflow).toEqual([]);
      expect(layout.originTitle.text).toBe(LABEL_ORIGIN.title);
      expect(layout.originAddress.text).toBe(LABEL_ORIGIN.address);
      expect(layout.slogan.text).toBe(LABEL_SLOGAN);
      for (const box of [layout.originTitle, layout.originAddress, layout.slogan]) {
        expect(box.fontMm).toBeGreaterThanOrEqual(1.55);
        expect(box.y + box.h).toBeLessThanOrEqual(layout.heightMm + 0.01);
        expect(box.x + box.w).toBeLessThanOrEqual(layout.widthMm + 0.01);
      }
      // العنوان فوق الباركود ولا يتقاطع معه
      expect(layout.originAddress.y + layout.originAddress.h).toBeLessThanOrEqual(
        layout.barcode.rect.y + 0.01
      );
      // الشعار داخل شريط الهيدر
      expect(layout.slogan.y + layout.slogan.h).toBeLessThanOrEqual(layout.header.h + 0.01);
    });
  }

  it('ZPL يحمل العنوان والشعار كنص (نفس الليبل في الطباعة الخام)', () => {
    const { layout } = layoutFor(SECOND_LABEL_SIZE, LABEL_ORIENTATION);
    const zpl = makeZpl(layout, { ...DEFAULT_PRINTER_PROFILE, dpi: 203 });
    expect(zpl).toContain(LABEL_ORIGIN.address);
    expect(zpl).toContain(LABEL_ORIGIN.title);
    expect(zpl).toContain(LABEL_SLOGAN);
  });
});

describe('بيانات المنتج — التحقق قبل الحفظ', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it('يقبل بيانات صحيحة ويرفض باركود غير رقمي', () => {
    expect(updateProductLabelSchema.safeParse({ product_id: id, barcode: '6224000000001' }).success).toBe(true);
    expect(updateProductLabelSchema.safeParse({ product_id: id, barcode: 'ABC12345' }).success).toBe(false);
    expect(updateProductLabelSchema.safeParse({ product_id: id, barcode: '' }).success).toBe(true);
  });

  it('ينظف أحرف التحكم ويضغط المسافات', () => {
    const r = updateProductLabelSchema.safeParse({
      product_id: id,
      label_ingredients: 'خيار\u0000   ماء\n ملح',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.label_ingredients).toBe('خيار ماء ملح');
  });

  it('يرفض نصًا أطول من الحد (المكونات 160، العبوة 30، الوزن 20)', () => {
    expect(
      updateProductLabelSchema.safeParse({ product_id: id, label_ingredients: 'أ'.repeat(161) }).success
    ).toBe(false);
    expect(updateProductLabelSchema.safeParse({ product_id: id, label_pack_type: 'ب'.repeat(31) }).success).toBe(false);
    expect(updateProductLabelSchema.safeParse({ product_id: id, label_weight: 'ج'.repeat(21) }).success).toBe(false);
  });

  it('يرفض معرّف منتج غير UUID', () => {
    expect(updateProductLabelSchema.safeParse({ product_id: 'x', barcode: '' }).success).toBe(false);
  });
});
