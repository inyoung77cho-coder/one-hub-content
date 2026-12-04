// [S46 R3] '자산' 첫 화면 선택 — "simple"(/pwa/home, 운용자산 한 숫자) | "full"(/pwa/assets, 종전 화면).
//   기기별 취향이지 자산이 아니므로 lib/syncManager.js 의 SYNC_KEYS 에 넣지 않는다(기기마다 따로).
//   기본 "simple"(2026-11-15 사용자 지시: 앱을 켜면 항상 첫 화면으로). 되돌리기는 설정에서 "full".
//   manifest.json start_url/scope 는 건드리지 않는다 — 전환은 앱 안 리다이렉트(/pwa 진입·'자산' 탭)로만 한다.
export const HOME_SCREEN_KEY = "onehub_home_screen";
export const HOME_SCREEN_EVENT = "onehub-home-screen-change";

export function getHomeScreen() {
  if (typeof window === "undefined") return "simple";
  try { return localStorage.getItem(HOME_SCREEN_KEY) === "full" ? "full" : "simple"; } catch { return "simple"; }
}

export function setHomeScreen(v) {
  const next = v === "simple" ? "simple" : "full";
  try { localStorage.setItem(HOME_SCREEN_KEY, next); } catch {}
  try { window.dispatchEvent(new CustomEvent(HOME_SCREEN_EVENT, { detail: next })); } catch {}
  return next;
}

// 앱 시작·브랜드 버튼이 갈 곳(첫 화면 설정). /pwa 진입(index.js)·onboarding·portfolio 가 쓴다.
export function assetsHref() {
  return getHomeScreen() === "simple" ? "/pwa/home" : "/pwa/assets";
}

// [B2/자산 12-04] 하단 '자산' 탭이 갈 곳 — 탭은 항상 자산 지도를 연다.
//   종전엔 탭도 assetsHref() 를 써서 '간단히' 모드에서 /pwa/home 으로 갔다 → 홈에서 탭을 눌러도 무반응(고장으로 읽힘).
//   '간단히'면 ?full=1 을 붙여 연다(홈의 '전체 자산 화면 보기'와 같은 주소). 앱 시작 첫 화면은 assetsHref() 그대로.
export function assetsTabHref() {
  return getHomeScreen() === "simple" ? "/pwa/assets?full=1" : "/pwa/assets";
}
