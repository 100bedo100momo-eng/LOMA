import type { Metadata } from 'next';
import PublicOrderPage from '@/components/PublicOrderSite';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'اطلب من لوما — مخللات طازة',
  description: 'اختار أصناف المخللات اللي تعجبك، حدّد الكميات، وابعت طلبك في دقيقة — توصيل أو استلام من المحل.',
  robots: { index: true, follow: true },
};

/**
 * صفحة الطلبات الخارجية — عامة بلا تسجيل دخول.
 * لا يوجد عميل Supabase للسيرفر هنا حتى تبقى الصفحة عامة تماماً؛
 * كل القراءة والكتابة تمرّ عبر دوال RPC مخصّصة للزوار (0027).
 */
export default function PublicOrderRoute() {
  return <PublicOrderPage />;
}
