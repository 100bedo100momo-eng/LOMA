#!/bin/sh
# ============================================================================
# سكربت التركيب على Vercel — يدعم الحالتين:
#  1) نشر من GitHub (المستودع خاص/عام): الكود موجود بالفعل في المجلد → تثبيت الحزم فقط.
#  2) نشر قديم بملفات صغيرة (bootstrap): لا يوجد كود → نسحبه من GitHub.
# ============================================================================
set -e

if [ -f package.json ]; then
  echo "LOMA: source already present — installing dependencies"
  npm install
  exit 0
fi

echo "LOMA: no source in workspace — trying to fetch from GitHub"
BRANCH="${LOMA_BRANCH:-arena/56a20b31-loma}"
if [ -n "$LOMA_GIT_TOKEN" ]; then
  git clone --depth 1 --branch "$BRANCH" \
    "https://x-access-token:${LOMA_GIT_TOKEN}@github.com/100bedo100momo-eng/LOMA.git" /tmp/loma-src
else
  git clone --depth 1 --branch "$BRANCH" \
    "https://github.com/100bedo100momo-eng/LOMA.git" /tmp/loma-src
fi
rm -rf ./* ./.next
cp -a /tmp/loma-src/. .
npm install
