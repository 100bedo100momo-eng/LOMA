/** قائمة تحقق ما قبل الطباعة — تُؤكَّد مرة واحدة لكل متصفح */
export const CHECKLIST_KEY = 'loma.print-checklist.v1';

export const CHECKLIST_ITEMS = [
  { id: 'printer', label: 'اخترت طابعة الليبل (Xprinter) كوجهة الطباعة، لا PDF ولا طابعة أخرى.' },
  { id: 'scale', label: 'المقياس (Scale) = 100% أو Default، وليس Fit to page.' },
  { id: 'paper', label: 'مقاس الورق (Paper size) = نفس مقاس الليبل المعروض في الشاشة (80×60 مم أو 4×5 سم)، وليس A4.' },
  { id: 'margins', label: 'الهوامش (Margins) = None.' },
  { id: 'headers', label: 'رأس وتذييل الصفحة (Headers and footers) مغلقان.' },
  { id: 'background', label: 'Background graphics مفعّل حتى تظهر الأشرطة واللوجو.' },
] as const;

export type ChecklistId = (typeof CHECKLIST_ITEMS)[number]['id'];
export type ChecklistState = Record<ChecklistId, boolean> & { confirmedAt: number };

export function emptyChecklist(): ChecklistState {
  return {
    printer: false,
    scale: false,
    paper: false,
    margins: false,
    headers: false,
    background: false,
    confirmedAt: 0,
  };
}

export function readChecklist(): ChecklistState {
  if (typeof window === 'undefined') return emptyChecklist();
  try {
    const raw = window.localStorage.getItem(CHECKLIST_KEY);
    if (!raw) return emptyChecklist();
    const parsed = JSON.parse(raw) as Partial<ChecklistState>;
    const base = emptyChecklist();
    for (const item of CHECKLIST_ITEMS) base[item.id] = parsed[item.id] === true;
    base.confirmedAt = typeof parsed.confirmedAt === 'number' ? parsed.confirmedAt : 0;
    return base;
  } catch {
    return emptyChecklist();
  }
}

export function saveChecklist(state: ChecklistState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CHECKLIST_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function isChecklistConfirmed(): boolean {
  const state = readChecklist();
  return state.confirmedAt > 0 && CHECKLIST_ITEMS.every((item) => state[item.id]);
}
