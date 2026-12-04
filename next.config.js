/** @type {import('next').NextConfig} */

// 도메인 분리(2026-07-26): 홈페이지=www.one-hub.kr, PWA=app.one-hub.kr.
//  · app 으로 들어온 '마케팅' 경로(홈/스토리/주간/보드 등) → www 로 이동(주소 일관성).
//  · app 전용(/pwa·/login·/api·/_next·정적파일)은 app 유지 — PWA·카카오 로그인 콜백이
//    app 기준으로 등록돼 있어 이동하면 안 된다.
//  · www 로 들어온 앱 경로(/pwa·/login·/api/auth) → app 으로 되돌림
//    (세션 쿠키·OAuth 콜백이 app 도메인 기준이라 www 에서 열면 로그인 루프).
// ⚠️ 이 리다이렉트는 www 가 실제로 뜬 뒤 배포해야 한다(먼저 배포하면 홈이 없는 www 로 튕김).
const APP_HOST = "app.one-hub.kr";
const WWW_HOST = "www.one-hub.kr";
const hostIs = (value) => [{ type: "host", value }];

// [D4/문구] 빌드 스탬프 — 배포마다 커밋 SHA(7자리)·빌드 시각(KST, MM-DD HH:mm)을 주입한다.
//   Vercel 은 VERCEL_GIT_COMMIT_SHA 를 준다. 로컬은 git rev-parse. 둘 다 없으면 빈 값 → 화면은 "dev".
function buildSha() {
  const v = process.env.VERCEL_GIT_COMMIT_SHA;
  if (v) return String(v).slice(0, 7);
  try { return require("child_process").execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
  catch { return ""; }
}
function buildTimeKst() {
  const k = new Date(Date.now() + 9 * 3600000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`;
}

const nextConfig = {
  reactStrictMode: true,
  // 시각은 첫 로드에서 한 번만 정한다(빌드 워커마다 다시 계산되면 서버·클라 번들 값이 1분 어긋날 수 있다).
  env: { NEXT_PUBLIC_BUILD_SHA: buildSha(), NEXT_PUBLIC_BUILD_TIME: process.env.NEXT_PUBLIC_BUILD_TIME || (process.env.NEXT_PUBLIC_BUILD_TIME = buildTimeKst()) },
  async redirects() {
    return [
      // app → www : 루트 홈
      { source: "/", has: hostIs(APP_HOST), destination: `https://${WWW_HOST}/`, permanent: false },
      // app → www : 마케팅 경로 전부. pwa·api·login·_next·확장자파일은 제외(app 유지).
      {
        source: "/:path((?!pwa$|pwa/|api/|login$|login/|_next/|.*\\.).*)",
        has: hostIs(APP_HOST),
        destination: `https://${WWW_HOST}/:path`,
        permanent: false,
      },
      // www → app : 앱 경로는 app 으로 되돌림
      { source: "/pwa", has: hostIs(WWW_HOST), destination: `https://${APP_HOST}/pwa`, permanent: false },
      { source: "/pwa/:path*", has: hostIs(WWW_HOST), destination: `https://${APP_HOST}/pwa/:path*`, permanent: false },
      { source: "/login", has: hostIs(WWW_HOST), destination: `https://${APP_HOST}/login`, permanent: false },
      { source: "/login/:path*", has: hostIs(WWW_HOST), destination: `https://${APP_HOST}/login/:path*`, permanent: false },
      { source: "/api/auth/:path*", has: hostIs(WWW_HOST), destination: `https://${APP_HOST}/api/auth/:path*`, permanent: false },
    ];
  },
};

module.exports = nextConfig;
