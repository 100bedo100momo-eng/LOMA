import { cache } from 'react';
import { supabaseServer } from './supabase/server';
import {
  DEFAULT_FEATURES,
  DEFAULT_PERMISSIONS,
  parseFeatures,
  parsePermissions,
  type FeatureFlags,
  type PermissionMap,
} from './permissions';
import { parsePrintSettings, type PrintSettings } from './label';

export interface AppSettings {
  permissions: PermissionMap;
  features: FeatureFlags;
  print: PrintSettings;
}

/**
 * إعدادات النظام (الصلاحيات والخصائص) — تُقرأ مرة واحدة لكل طلب.
 * لو الجدول غير متاح لأي سبب، نرجع الافتراضيات بدل تعطيل التطبيق.
 */
export const getSettings = cache(async (): Promise<AppSettings> => {
  try {
    const { data, error } = await supabaseServer.from('app_settings').select('key, value');
    if (error || !data) {
      return {
        permissions: DEFAULT_PERMISSIONS,
        features: DEFAULT_FEATURES,
        print: parsePrintSettings(null),
      };
    }
    const map = new Map<string, unknown>();
    (data as { key: string; value: unknown }[]).forEach((row) => map.set(row.key, row.value));
    return {
      permissions: parsePermissions(map.get('permissions')),
      features: parseFeatures(map.get('features')),
      print: parsePrintSettings(map.get('print')),
    };
  } catch {
    return {
      permissions: DEFAULT_PERMISSIONS,
      features: DEFAULT_FEATURES,
      print: parsePrintSettings(null),
    };
  }
});
