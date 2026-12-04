export const APP_VERSION = 'v10.2';
export const ENGINE_VERSION = 'v9.4';
export const LAST_UPDATED = '2026-08-09';
// [V1→D4/문구] 배포 스탬프 — 빌드 시 next.config.js 가 주입한 커밋 SHA·배포시각(KST). 설정 화면에 표기해 최신 반영 여부 확인.
//   예) '2782fc3 · 12-04 21:10'. 주입 값이 없으면(로컬 dev 등) 'dev' — 모르는 SHA 를 지어내지 않는다.
export const BUILD_SHA = process.env.NEXT_PUBLIC_BUILD_SHA || '';
export const BUILD_TIME = process.env.NEXT_PUBLIC_BUILD_TIME || '';
export const BUILD_STAMP = BUILD_SHA ? (BUILD_TIME ? `${BUILD_SHA} · ${BUILD_TIME}` : BUILD_SHA) : 'dev';
