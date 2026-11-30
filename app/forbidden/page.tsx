import Link from 'next/link';

/** صفحة «غير مصرّح» — تُعرض إذا حاول مستخدم الوصول لصفحة خارج دورّه */
export default function ForbiddenPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-olive-50 p-6 dark:bg-olive-950">
      <div className="card flex max-w-md flex-col items-center gap-4 p-8 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-100 text-3xl dark:bg-red-900/40">
          🔒
        </div>
        <h1 className="text-2xl font-extrabold text-olive-800 dark:text-olive-50">
          غير مصرّح بالوصول
        </h1>
        <p className="text-sm text-olive-600 dark:text-olive-300">
          هذه الصفحة ليست ضمن صلاحيات حسابك. الصلاحيات تُفرض على مستوى الواجهة
          وقاعدة البيانات معاً.
        </p>
        <Link href="/" className="btn-primary w-full">
          العودة للصفحة الرئيسية
        </Link>
      </div>
    </div>
  );
}
