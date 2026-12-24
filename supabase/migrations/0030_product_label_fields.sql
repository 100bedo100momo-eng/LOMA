-- 0030: بيانات الليبل الثابتة لكل منتج (المكونات، نوع العبوة، الوزن).
--
-- إضافة فقط: أعمدة nullable بدون قيمة افتراضية، ولا تُعدّل أي صف موجود.
-- الباركود موجود بالفعل في products.barcode (UNIQUE) ولا يُضاف هنا.
-- الحد الأقصى للأطوال يطابق validation.ts (updateProductLabelSchema).
--
-- ⚠️ لا تُطبَّق على قاعدة الإنتاج قبل موافقة المالك.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS label_ingredients text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS label_pack_type text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS label_weight text;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_label_ingredients_len;
ALTER TABLE public.products ADD CONSTRAINT products_label_ingredients_len
  CHECK (label_ingredients IS NULL OR char_length(label_ingredients) <= 160);

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_label_pack_type_len;
ALTER TABLE public.products ADD CONSTRAINT products_label_pack_type_len
  CHECK (label_pack_type IS NULL OR char_length(label_pack_type) <= 30);

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_label_weight_len;
ALTER TABLE public.products ADD CONSTRAINT products_label_weight_len
  CHECK (label_weight IS NULL OR char_length(label_weight) <= 20);
