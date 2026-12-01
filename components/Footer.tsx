/**
 * فوتر لوما — ثابت في أسفل كل صفحة داخلية:
 * "Powered by Bodo" بخط صغير جميل ومميز.
 */
export function Footer() {
  return (
    <footer className="mt-auto w-full border-t border-olive-200/60 bg-white/50 py-4 dark:border-olive-900/60 dark:bg-olive-950/30">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 sm:flex-row">
        <p className="font-serif text-sm italic tracking-wide text-olive-600/80 dark:text-olive-300/70">
          Powered by&nbsp;
          <span className="font-bold not-italic text-olive-700 dark:text-olive-200">Bodo</span>
        </p>
        <p className="text-xs text-olive-500/60 dark:text-olive-400/50">
          نظام لوما — إدارة محل مخللات
        </p>
      </div>
    </footer>
  );
}
