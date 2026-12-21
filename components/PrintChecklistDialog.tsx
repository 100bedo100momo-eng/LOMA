'use client';

import { useEffect, useState } from 'react';
import {
  CHECKLIST_ITEMS,
  emptyChecklist,
  readChecklist,
  saveChecklist,
  type ChecklistId,
  type ChecklistState,
} from '@/lib/print-checklist';

/**
 * قائمة تحقق ورق الطباعة. المتصفح لا يستطيع قراءة Scale/Paper/Margins،
 * لذلك يؤكدها المشغّل مرة واحدة لكل متصفح، وتبقى قابلة للفتح من الإعدادات.
 */
export function PrintChecklistDialog({
  open,
  onClose,
  onConfirmed,
  title = 'قبل أول طباعة — اضبط نافذة الطباعة',
}: {
  open: boolean;
  onClose: () => void;
  onConfirmed?: () => void;
  title?: string;
}) {
  const [state, setState] = useState<ChecklistState>(emptyChecklist);

  useEffect(() => {
    if (!open) return;
    const saved = readChecklist();
    setState(saved.confirmedAt > 0 ? saved : emptyChecklist());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const allChecked = CHECKLIST_ITEMS.every((item) => state[item.id]);

  const confirm = () => {
    const next = { ...state, confirmedAt: Date.now() };
    saveChecklist(next);
    setState(next);
    onConfirmed?.();
    onClose();
  };

  return (
    <div className="print-check-overlay" role="presentation" onMouseDown={onClose}>
      <div
        className="print-check-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-check-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="print-check-head">
          <div>
            <span className="label-brand">LOMA / PRINT CHECK</span>
            <h2 id="print-check-title">{title}</h2>
            <p>
              هذه القيم لا يمكن قراءتها من JavaScript. أكّدها مرة واحدة، وستُحفظ في هذا المتصفح.
              لو تغيّر مقاس الورق أو الطابعة، افتحها من إعدادات الطباعة.
            </p>
          </div>
          <button type="button" className="print-check-close" onClick={onClose} aria-label="إغلاق">
            ✕
          </button>
        </div>

        <ul className="print-check-list">
          {CHECKLIST_ITEMS.map((item) => (
            <li key={item.id}>
              <label>
                <input
                  type="checkbox"
                  checked={state[item.id as ChecklistId]}
                  onChange={(e) =>
                    setState((prev) => ({ ...prev, [item.id]: e.target.checked }))
                  }
                />
                <span>{item.label}</span>
              </label>
            </li>
          ))}
        </ul>

        <div className="print-check-foot">
          <p>
            بعد التأكيد: لو ظهرت المعاينة بمقاس A4 أو فيه هوامش، أغلق النافذة وارجع لـ
            <strong> Printer properties → Preferences </strong>
            واضبط stock الورق. لا تستخدم Fit to page.
          </p>
          <div>
            <button type="button" className="label-btn" onClick={onClose}>
              إلغاء
            </button>
            <button type="button" className="label-print" onClick={confirm} disabled={!allChecked}>
              ✅ تأكيد والطباعة
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
