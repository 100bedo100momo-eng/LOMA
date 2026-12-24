/**
 * مخططات zod لبيانات الليبل ومهمة الطباعة وملف الطابعة.
 * تُستخدم على السيرفر (Server Action) وفي المتصفح (التحقق قبل الطباعة).
 */
import { z } from 'zod';
import {
  DEFAULT_LABEL_SIZE,
  DEFAULT_PRINTER_PROFILE,
  type LabelDpi,
  type LabelOrientation,
  type PrinterProfile,
} from './label';

export const labelOrientationSchema = z.enum(['portrait', 'landscape']);

export const labelDpiSchema = z.union([z.literal(203), z.literal(300)]);

export const printerProfileSchema = z.object({
  printerName: z.string().trim().max(80).default(''),
  model: z.string().trim().max(80).default(''),
  dpi: labelDpiSchema.default(203),
  commandLanguage: z.enum(['tspl', 'zpl', 'raster']).default('raster'),
  mediaType: z.enum(['direct-thermal', 'thermal-transfer']).default('direct-thermal'),
  sensorType: z.enum(['gap', 'black-mark', 'continuous']).default('gap'),
  darkness: z.coerce.number().int().min(0).max(15).default(8),
  speed: z.coerce.number().int().min(1).max(6).default(4),
  offsetXMm: z.coerce.number().min(-20).max(20).default(0),
  offsetYMm: z.coerce.number().min(-20).max(20).default(0),
  gapMm: z.coerce.number().min(0).max(10).default(2),
  printableWidthMm: z.coerce.number().min(10).max(300).default(80),
  rawBridgeEnabled: z.boolean().default(false),
  rotate180: z.boolean().default(false),
  bridgeUrl: z
    .string()
    .trim()
    .max(120)
    .regex(/^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?\/?$/i, 'عنوان الجسر يجب أن يكون محليًا')
    .default(DEFAULT_PRINTER_PROFILE.bridgeUrl),
});

export const labelDataSchema = z.object({
  productName: z.string().trim().max(120).default(''),
  packType: z.string().trim().max(30).default(''),
  weight: z.string().trim().max(20).default(''),
  lot: z.string().trim().max(40).default(''),
  productionDate: z.string().trim().max(20).default(''),
  expiryDate: z.string().trim().max(20).default(''),
  ingredients: z.string().trim().max(160).default(''),
  barcode: z
    .string()
    .trim()
    .max(20)
    .regex(/^\d{8,20}$/, 'الباركود لازم أرقام فقط (8–20 رقمًا)')
    .or(z.literal('')),
});

export const labelJobSchema = z
  .object({
    version: z.literal(1),
    id: z.string().regex(/^[a-z0-9-]{8,64}$/),
    kind: z.enum(['label', 'doctor', 'ruler', 'barcode', 'html']),
    createdAt: z.number().int().positive(),
    expiresAt: z.number().int().positive(),
    copies: z.number().int().min(1).max(50),
    widthMm: z.number().min(10).max(300),
    heightMm: z.number().min(10).max(300),
    orientation: labelOrientationSchema,
    data: labelDataSchema.optional(),
    value: z.string().trim().max(40).optional(),
    /** لقطة PNG جاهزة (data URL) — تُعاد استخدامها مباشرة وتسمح بالطباعة أوفلاين */
    png: z
      .string()
      .regex(/^data:image\/png;base64,/, 'لقطة الطباعة يجب أن تكون PNG')
      .max(4_000_000)
      .optional(),
    /** لقطة من ملف الطابعة وقت إنشاء المهمة */
    printer: printerProfileSchema,
  })
  .superRefine((job, ctx) => {
    if (job.kind === 'label' && !job.data) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'بيانات الليبل مطلوبة', path: ['data'] });
    }
    if (job.expiresAt <= job.createdAt) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'مهمة منتهية', path: ['expiresAt'] });
    }
  });

export type LabelJobParsed = z.infer<typeof labelJobSchema>;

export function normalizePrinterProfile(raw: unknown): PrinterProfile {
  const parsed = printerProfileSchema.safeParse(raw);
  const value = parsed.success ? parsed.data : printerProfileSchema.parse({});
  return {
    ...value,
    dpi: value.dpi as LabelDpi,
    commandLanguage: value.commandLanguage,
    mediaType: value.mediaType,
    sensorType: value.sensorType,
  };
}

/** مقاس افتراضي للتحقق فقط — يُستخدم لو وصلت المهمة بلا مقاس */
export const fallbackSize = {
  widthMm: DEFAULT_LABEL_SIZE.widthMm,
  heightMm: DEFAULT_LABEL_SIZE.heightMm,
} as const;

export function orientationFromUnknown(value: unknown): LabelOrientation {
  return value === 'landscape' ? 'landscape' : 'portrait';
}
