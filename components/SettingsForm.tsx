'use client';

import { useState } from 'react';
import {
  FEATURE_DEFS,
  PERMISSION_DEFS,
  type ConfigurableRole,
  type FeatureFlags,
  type PermKey,
  type PermissionMap,
} from '@/lib/permissions';
import { saveSettingsAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';
import { Notice, SubmitButton } from '@/components/ui';

const ROLE_LABEL: Record<ConfigurableRole, string> = {
  seller: 'البائع / الكاشير',
  storekeeper: 'أمين المخزن',
};

const ROLE_EMOJI: Record<ConfigurableRole, string> = {
  seller: '🧑‍💼',
  storekeeper: '📦',
};

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${
        checked ? 'bg-olive-600' : 'bg-olive-200 dark:bg-olive-800'
      }`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
          checked ? 'right-0.5' : 'right-[22px]'
        }`}
      />
    </button>
  );
}

/**
 * نموذج إعدادات المالك: صلاحيات كل دور + خصائص النظام.
 * الحفظ يمر عبر Server Action يفحص الدور، وقاعدة البيانات تفحصه مرة أخرى.
 */
export function SettingsForm({
  initialPermissions,
  initialFeatures,
}: {
  initialPermissions: PermissionMap;
  initialFeatures: FeatureFlags;
}) {
  const [permissions, setPermissions] = useState<PermissionMap>(initialPermissions);
  const [features, setFeatures] = useState<FeatureFlags>(initialFeatures);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [saving, setSaving] = useState(false);

  const togglePerm = (role: ConfigurableRole, key: PermKey, value: boolean) => {
    setSaved('');
    setPermissions((prev) => ({ ...prev, [role]: { ...prev[role], [key]: value } }));
  };

  const setAll = (role: ConfigurableRole, value: boolean) => {
    setSaved('');
    setPermissions((prev) => {
      const next = { ...prev[role] };
      PERMISSION_DEFS.forEach(({ key }) => {
        next[key] = value;
      });
      // تغيير كلمة المرور تبقى متاحة دائماً حتى لا يُقفل الحساب
      next.password = true;
      return { ...prev, [role]: next };
    });
  };

  const save = async () => {
    setError('');
    setSaved('');
    setSaving(true);
    try {
      await saveSettingsAction({ permissions, features });
      setSaved('تم حفظ الإعدادات — التغييرات سارية فوراً على جميع المستخدمين.');
    } catch (e) {
      setError(e instanceof ActionError ? e.message : 'فشل حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {error && <Notice type="error">{error}</Notice>}
      {saved && <Notice type="success">{saved}</Notice>}

      <div className="grid gap-4 lg:grid-cols-2">
        {(Object.keys(ROLE_LABEL) as ConfigurableRole[]).map((role) => {
          const enabledCount = PERMISSION_DEFS.filter(({ key }) => permissions[role][key]).length;
          return (
            <div key={role} className="card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-olive-800 dark:text-olive-50">
                    {ROLE_EMOJI[role]} {ROLE_LABEL[role]}
                  </h2>
                  <p className="text-[11px] text-olive-500 dark:text-olive-400">
                    {enabledCount} من {PERMISSION_DEFS.length} صلاحية مفعّلة
                  </p>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setAll(role, true)}
                    className="rounded-lg border border-olive-200 px-2 py-1 text-[11px] font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200"
                  >
                    تفعيل الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setAll(role, false)}
                    className="rounded-lg border border-olive-200 px-2 py-1 text-[11px] font-semibold text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200"
                  >
                    الحد الأدنى
                  </button>
                </div>
              </div>

              <ul className="flex flex-col divide-y divide-olive-100 dark:divide-olive-900/60">
                {PERMISSION_DEFS.map((perm) => (
                  <li key={perm.key} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-olive-800 dark:text-olive-100">
                        {perm.emoji} {perm.label}
                      </p>
                      <p className="truncate text-[11px] text-olive-500 dark:text-olive-400">{perm.hint}</p>
                    </div>
                    <Switch
                      checked={permissions[role][perm.key]}
                      onChange={(value) => togglePerm(role, perm.key, value)}
                      label={`${perm.label} — ${ROLE_LABEL[role]}`}
                    />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <div className="card p-4">
        <h2 className="mb-3 text-sm font-bold text-olive-800 dark:text-olive-50">⚙️ خصائص النظام</h2>
        <ul className="flex flex-col divide-y divide-olive-100 dark:divide-olive-900/60">
          {FEATURE_DEFS.map((feature) => (
            <li key={feature.key} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-olive-800 dark:text-olive-100">
                  {feature.emoji} {feature.label}
                </p>
                <p className="text-[11px] text-olive-500 dark:text-olive-400">{feature.hint}</p>
              </div>
              <Switch
                checked={features[feature.key]}
                onChange={(value) => {
                  setSaved('');
                  setFeatures((prev) => ({ ...prev, [feature.key]: value }));
                }}
                label={feature.label}
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-olive-500 dark:text-olive-400">
          المالك يملك كل الصلاحيات دائماً — الإعدادات تُطبَّق على البائع وأمين المخزن.
        </p>
        <SubmitButton loading={saving} onClick={save} type="button">
          حفظ الإعدادات
        </SubmitButton>
      </div>
    </div>
  );
}
