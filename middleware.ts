import { NextResponse, type NextRequest } from 'next/server';

/**
 * يضع مسار الطلب الحالي في هيدر حتى يستطيع الـ Layout الداخلي (Server Component)
 * فحص صلاحية الصفحة قبل عرضها — الحماية على السيرفر وليست في الواجهة فقط.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set('x-loma-path', request.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|css|js|txt)$).*)'],
};
