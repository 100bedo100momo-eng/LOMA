'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * آلة حاسبة بدائية — جمع/طرح/ضرب/قسمة فقط.
 *
 *  • زر أيقونة في الشريط العلوي يفتح/يغلق الآلة.
 *  • اختصار F12 من الكيبورد (يعمل حتى لو المتصفح كان بيفتح أدوات المطوّر).
 *  • نافذة صغيرة قابلة للسحب حتى يفضل الكاشير شايف باقي الصفحة.
 *  • الحساب تنفيذ فوري (steps متتالية) زي الآلات البسيطة: 2 + 3 × 4 = 20.
 */

type Op = '+' | '-' | '×' | '÷';

const OP_TO_SIGN: Record<Op, string> = { '+': '+', '-': '-', '×': '*', '÷': '/' };

/** عرض رقم بشكل نظيف بلا أصفار زائدة أو أخطاء عشرية */
function fmt(value: number): string {
  if (!Number.isFinite(value)) return 'خطأ';
  const rounded = Math.round((value + Number.EPSILON) * 1e10) / 1e10;
  if (Object.is(rounded, -0)) return '0';
  return String(rounded);
}

/** حساب نتيجتين + العملية — التنفيذ الوحيد المسموح */
function apply(a: number, op: Op, b: number): number | null {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '×':
      return a * b;
    case '÷':
      return b === 0 ? null : a / b;
  }
}

const POS_KEY = 'loma-calc-pos';
const OPEN_KEY = 'loma-calc-open';

export function Calculator() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  /** الرقم المعروض حالياً (نص لأنه يُكتب رقم رقم) */
  const [entry, setEntry] = useState('0');
  /** هل بدأ المستخدم كتابة رقم جديد بعد العملية أو بعد = */
  const [typing, setTyping] = useState(false);
  /** القيمة المتراكمة */
  const [acc, setAcc] = useState<number | null>(null);
  /** العملية المنتظرة */
  const [op, setOp] = useState<Op | null>(null);
  /** السطر الصغير اللي فوق: العملية الجارية */
  const [trail, setTrail] = useState('');
  /** رسالة خطأ مؤقتة (قسمة على صفر) */
  const [error, setError] = useState('');
  /** وميض للنتيجة بعد = */
  const [flash, setFlash] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragOffset = useRef({ x: 0, y: 0 });

  /** استرجاع الحالة من التخزين بعد التركيب (تفادي اختلاف SSR) */
  useEffect(() => {
    setMounted(true);
    try {
      const savedPos = localStorage.getItem(POS_KEY);
      if (savedPos) {
        const p = JSON.parse(savedPos) as { x: number; y: number };
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) setPos(p);
      }
      if (sessionStorage.getItem(OPEN_KEY) === '1') setOpen(true);
    } catch {
      /* التخزين غير متاح — نكمل بالقيم الافتراضية */
    }
  }, []);

  /** الموضع الافتراضي: أعلى يسار الشاشة تحت الشريط، بعيد عن أزرار الكاشير */
  const position = pos ?? { x: 16, y: 88 };

  useEffect(() => {
    if (!open) return;
    try {
      sessionStorage.setItem(OPEN_KEY, '1');
    } catch {
      /* تجاهل */
    }
    // تركيز اللوحة حتى تعمل أرقام الكيبورد فوراً
    const id = window.setTimeout(() => panelRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open]);

  const close = useCallback(() => {
    setOpen((v) => {
      if (v) {
        try {
          sessionStorage.setItem(OPEN_KEY, '0');
        } catch {
          /* تجاهل */
        }
      }
      return !v;
    });
  }, []);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem(OPEN_KEY, next ? '1' : '0');
      } catch {
        /* تجاهل */
      }
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setEntry('0');
    setAcc(null);
    setOp(null);
    setTrail('');
    setTyping(false);
    setError('');
  }, []);

  // ===== العمليات =====
  /** كتابة رقم — يبدأ إدخالاً جديداً بعد العملية أو بعد = */
  const digit = useCallback(
    (d: string) => {
      setError('');
      const prev = entry;
      if (!typing) {
        // إدخال جديد تماماً
        setEntry(d);
        setTyping(true);
        return;
      }
      if (prev === '0') {
        setEntry(d);
        return;
      }
      if (prev.replace('-', '').replace('.', '').length >= 12) return;
      setEntry(prev + d);
    },
    [entry, typing]
  );

  const dot = useCallback(() => {
    setError('');
    if (!typing) {
      setEntry('0.');
      setTyping(true);
      return;
    }
    if (entry.includes('.')) return;
    setEntry(`${entry}.`);
  }, [entry, typing]);

  const backspace = useCallback(() => {
    setError('');
    if (!typing) {
      setEntry('0');
      return;
    }
    const next = entry.slice(0, -1);
    setEntry(next === '' || next === '-' ? '0' : next);
  }, [entry, typing]);

  const toggleSign = useCallback(() => {
    setError('');
    setEntry((prev) => (prev === '0' ? '0' : prev.startsWith('-') ? prev.slice(1) : `-${prev}`));
  }, []);

  /** اختيار عملية: يحسب ما قبله إن كان هناك رقم مكتوب، ثم ينتظر الرقم التالي */
  const chooseOp = useCallback(
    (nextOp: Op) => {
      setError('');
      const current = Number(entry) || 0;

      // هناك عملية جارية + المستخدم كتب رقماً جديداً → نفّذها فوراً
      if (acc !== null && op !== null && typing) {
        const result = apply(acc, op, current);
        if (result === null) {
          setError('مش ممكن القسمة على صفر');
          setEntry('0');
          setAcc(null);
          setOp(null);
          setTrail('');
          setTyping(false);
          return;
        }
        setAcc(result);
        setEntry(fmt(result));
        setTrail(`${fmt(result)} ${nextOp}`);
        setOp(nextOp);
        setTyping(false);
        return;
      }

      // أول عملية: القيمة الحالية تُصبح المتراكم
      // أو تغيير العملية قبل كتابة رقم جديد: نستبدلها فقط
      const base = acc !== null ? acc : current;
      setAcc(base);
      setTrail(`${fmt(base)} ${nextOp}`);
      setOp(nextOp);
      setTyping(false);
    },
    [acc, entry, op, typing]
  );

  /** علامة = : تُنهي العملية الجارية وتضع الناتج في الشاشة */
  const equals = useCallback(() => {
    setError('');
    if (acc === null || op === null) {
      setTrail('');
      setTyping(false);
      return;
    }
    const current = Number(entry) || 0;
    const result = apply(acc, op, current);
    if (result === null) {
      setError('مش ممكن القسمة على صفر');
      setEntry('0');
      setAcc(null);
      setOp(null);
      setTrail('');
      setTyping(false);
      return;
    }
    setTrail(`${fmt(acc)} ${op} ${fmt(current)} =`);
    setEntry(fmt(result));
    setAcc(null);
    setOp(null);
    setTyping(false);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 260);
  }, [acc, entry, op]);

  // ===== الكيبورد =====
  useEffect(() => {
    const isEditable = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // F12 يفتح/يقفل الآلة في أي مكان — ونمنع فتح أدوات المتصفح
      // Shift+F12 يبقى للمتصفح (أدوات المطوّر) لمن يحتاجها
      if (e.key === 'F12' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        setOpen((prev) => {
          const next = !prev;
          try {
            sessionStorage.setItem(OPEN_KEY, next ? '1' : '0');
          } catch {
            /* تجاهل */
          }
          return next;
        });
        return;
      }

      if (!open) return;

      const inPanel = panelRef.current?.contains(e.target as Node) ?? false;
      // لا نخطف الكتابة من حقول الصفحة الأخرى
      if (!inPanel && isEditable(e.target)) return;

      const key = e.key;

      // Escape يقفل الآلة فقط لو التركيز جوّاها — حتى لا يقفل نافذة أخرى مفتوحة
      if (key === 'Escape') {
        const active = document.activeElement;
        const inside = panelRef.current?.contains(active ?? null) ?? false;
        if (inside || active === document.body) {
          e.preventDefault();
          close();
        }
        return;
      }
      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        digit(key);
        return;
      }
      switch (key) {
        case '.':
        case ',':
          e.preventDefault();
          dot();
          return;
        case '+':
          e.preventDefault();
          chooseOp('+');
          return;
        case '-':
          e.preventDefault();
          chooseOp('-');
          return;
        case '*':
        case 'x':
        case 'X':
          e.preventDefault();
          chooseOp('×');
          return;
        case '/':
          e.preventDefault();
          chooseOp('÷');
          return;
        case '=':
        case 'Enter':
          e.preventDefault();
          equals();
          return;
        case 'Backspace':
          e.preventDefault();
          backspace();
          return;
        case 'Delete':
        case 'c':
        case 'C':
          e.preventDefault();
          clearAll();
          return;
        case 'n':
        case 'N':
          e.preventDefault();
          toggleSign();
          return;
        default:
        // مفاتيح أخرى (Tab ونحوه) تعمل طبيعياً
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, digit, dot, chooseOp, equals, backspace, clearAll, toggleSign, close]);

  // ===== السحب =====
  const startDrag = (e: React.PointerEvent) => {
    // نتجاهل الضغط على الأزرار داخل الرأس
    if ((e.target as HTMLElement).closest('button')) return;
    dragOffset.current = { x: e.clientX - position.x, y: e.clientY - position.y };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const width = panelRef.current?.offsetWidth ?? 272;
      const height = panelRef.current?.offsetHeight ?? 380;
      const x = Math.min(Math.max(e.clientX - dragOffset.current.x, 4), window.innerWidth - width - 4);
      const y = Math.min(Math.max(e.clientY - dragOffset.current.y, 4), window.innerHeight - height - 4);
      setPos({ x, y });
    };
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragging]);

  useEffect(() => {
    if (!mounted || !pos) return;
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(pos));
    } catch {
      /* تجاهل */
    }
  }, [mounted, pos]);

  // ضبط الموضع عند تغيير حجم الشاشة
  useEffect(() => {
    if (!mounted) return;
    const onResize = () => {
      setPos((p) => {
        if (!p) return p;
        const width = panelRef.current?.offsetWidth ?? 272;
        const height = panelRef.current?.offsetHeight ?? 380;
        return {
          x: Math.min(p.x, Math.max(4, window.innerWidth - width - 4)),
          y: Math.min(p.y, Math.max(4, window.innerHeight - height - 4)),
        };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mounted]);

  const display = entry === '' ? '0' : entry;

  return (
    <>
      {/* زر الشريط العلوي */}
      <button
        type="button"
        onClick={toggle}
        aria-label="آلة حاسبة"
        aria-pressed={open}
        title="آلة حاسبة — اختصار F12"
        className={`no-print rounded-xl border px-2 py-1.5 transition ${
          open
            ? 'border-olive-600 bg-olive-600 text-white'
            : 'border-olive-200 text-olive-700 hover:bg-olive-100 dark:border-olive-800 dark:text-olive-200 dark:hover:bg-olive-900/50'
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="2" width="16" height="20" rx="2" />
          <path d="M8 6h8M8 11h2M12 11h2M16 11h.01M8 15h2M12 15h2M16 15h.01M8 19h6" />
        </svg>
      </button>

      {/* النافذة المنبثقة */}
      {open && mounted && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="آلة حاسبة"
          aria-modal="false"
          tabIndex={-1}
          dir="rtl"
          style={{ left: position.x, top: position.y }}
          className="no-print fixed z-[70] w-[264px] select-none overflow-hidden rounded-2xl border border-olive-200 bg-white shadow-2xl outline-none dark:border-olive-800 dark:bg-olive-950"
        >
          {/* الرأس — مقبض السحب */}
          <div
            onPointerDown={startDrag}
            className={`flex items-center justify-between gap-2 border-b border-olive-100 bg-olive-50 px-2.5 py-1.5 dark:border-olive-900 dark:bg-olive-900/40 ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-olive-500" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M8 6h.01M8 12h.01M8 18h.01M16 6h.01M16 12h.01M16 18h.01" />
              </svg>
              <span className="text-[11px] font-extrabold text-olive-700 dark:text-olive-200">آلة حاسبة</span>
              <kbd className="rounded bg-white px-1 py-px text-[9px] font-bold text-olive-400 shadow-sm dark:bg-olive-800 dark:text-olive-300">
                F12
              </kbd>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={clearAll}
                title="تصفير الكل (C)"
                className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-olive-500 hover:bg-olive-100 dark:hover:bg-olive-800"
              >
                مسح
              </button>
              <button
                type="button"
                onClick={close}
                aria-label="إغلاق"
                title="إغلاق (Esc)"
                className="rounded-md px-1.5 py-0.5 text-sm leading-none text-olive-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30"
              >
                ✕
              </button>
            </div>
          </div>

          {/* الشاشة */}
          <div className="px-3 pb-2 pt-2.5">
            <div className="flex h-4 items-center justify-end overflow-hidden text-[10px] font-semibold text-olive-400" dir="ltr">
              <span className="truncate">{error ? '' : trail}&nbsp;</span>
            </div>
            <div
              className={`flex min-h-[42px] items-center justify-end overflow-hidden rounded-lg tabular-nums transition-colors ${
                flash ? 'bg-olive-100 dark:bg-olive-800/60' : ''
              }`}
              dir="ltr"
            >
              <span
                className={`truncate px-1 text-right font-extrabold leading-tight ${
                  error
                    ? 'text-[13px] text-red-500'
                    : display.replace('-', '').replace('.', '').length > 9
                      ? 'text-2xl'
                      : 'text-[30px]'
                } text-olive-900 dark:text-olive-50`}
                title={display}
              >
                {error || display}
              </span>
            </div>
          </div>

          {/* الأزرار */}
          <div className="grid grid-cols-4 gap-1.5 p-2 pt-0" dir="ltr">
            <CalcKey label="C" tone="warn" onClick={clearAll} />
            <CalcKey label="±" tone="muted" onClick={toggleSign} />
            <CalcKey label="⌫" tone="muted" onClick={backspace} />
            <CalcKey label="÷" tone="op" onClick={() => chooseOp('÷')} active={op === '÷'} />

            <CalcKey label="7" onClick={() => digit('7')} />
            <CalcKey label="8" onClick={() => digit('8')} />
            <CalcKey label="9" onClick={() => digit('9')} />
            <CalcKey label="×" tone="op" onClick={() => chooseOp('×')} active={op === '×'} />

            <CalcKey label="4" onClick={() => digit('4')} />
            <CalcKey label="5" onClick={() => digit('5')} />
            <CalcKey label="6" onClick={() => digit('6')} />
            <CalcKey label="−" tone="op" onClick={() => chooseOp('-')} active={op === '-'} />

            <CalcKey label="1" onClick={() => digit('1')} />
            <CalcKey label="2" onClick={() => digit('2')} />
            <CalcKey label="3" onClick={() => digit('3')} />
            <CalcKey label="+" tone="op" onClick={() => chooseOp('+')} active={op === '+'} />

            <CalcKey label="0" className="col-span-2" onClick={() => digit('0')} />
            <CalcKey label="." onClick={dot} />
            <CalcKey label="=" tone="equals" onClick={equals} />
          </div>

          <p className="border-t border-olive-100 px-2.5 py-1.5 text-center text-[9px] leading-tight text-olive-400 dark:border-olive-900">
            اسحبها من الرأس · Esc للإغلاق · Shift+F12 لأدوات المتصفح
          </p>
        </div>
      )}
    </>
  );
}

/** زر واحد في اللوحة */
function CalcKey({
  label,
  onClick,
  tone = 'num',
  active = false,
  className = '',
}: {
  label: string;
  onClick: () => void;
  tone?: 'num' | 'op' | 'equals' | 'warn' | 'muted';
  active?: boolean;
  className?: string;
}) {
  const toneClass =
    tone === 'equals'
      ? 'bg-olive-600 text-white hover:bg-olive-700 active:bg-olive-800'
      : tone === 'op'
        ? active
          ? 'bg-olive-500 text-white shadow-inner'
          : 'bg-olive-100 text-olive-800 hover:bg-olive-200 dark:bg-olive-800/70 dark:text-olive-50 dark:hover:bg-olive-700'
        : tone === 'warn'
          ? 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-300 dark:hover:bg-red-900/50'
          : tone === 'muted'
            ? 'bg-olive-50 text-olive-500 hover:bg-olive-100 dark:bg-olive-900/40 dark:text-olive-300 dark:hover:bg-olive-800/60'
            : 'bg-white text-olive-900 shadow-sm ring-1 ring-olive-200 hover:bg-olive-50 dark:bg-olive-900/30 dark:text-olive-50 dark:ring-olive-800 dark:hover:bg-olive-800/50';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-10 rounded-lg text-base font-extrabold tabular-nums transition active:scale-[0.97] ${toneClass} ${className}`}
    >
      {label}
    </button>
  );
}
