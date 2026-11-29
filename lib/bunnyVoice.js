// [B5/버니] 한 인격 — 버니가 하는 말을 한곳에서 본다. ★새 문구를 만들지 않았다: 이미 있던 문구를 모으기만 했다.
//   정의가 원래 있던 모듈에 그대로 남아 있는 것은 여기서 다시 내보낸다(그 모듈을 쓰던 코드가 그대로 돌게).
//   얼굴은 components/TutorBunny.js 하나를 buddy.js·tutor.js·HomeBunny.js 가 같이 쓴다(종전부터).
//
//   ★맥락은 섞지 않는다 — 같은 인격이지 같은 대화가 아니다.
//     · 자산(첫 화면·/pwa/buddy): 아래 자산 문구만. 영어 교정·어학 문구를 쓰지 않는다.
//     · 어학(/pwa/tutor·/pwa/english): 어학 문구는 그 화면(pages/pwa/tutor.js — 다른 창, 수정 금지)에 있다. 자산 숫자를 말하지 않는다.
//   이 파일은 자산 쪽 버니 문구 목록이다. 어학 쪽 문구를 여기로 끌어오지 않는다.

export const BUNNY_NAME = "버니";

// 오늘의 흐름 정리(생성) — pages/pwa/buddy.js 화면 문구와 같은 말(그 화면 JSX 는 바꾸지 않았다)
export const RUN_TEXT = Object.freeze({
  ask: "오늘의 흐름을 정리해 드릴까요?",                                   // buddy.js 화면의 정리 전 문구
  running: (stage) => `버니가 정리하고 있어요 · ${stage || "정리 중"}`,     // buddy.js 화면의 진행 문구
  factsFailed: "사실표를 만들지 못해 버니에게 보내지 않았습니다.",             // buddy.js 화면의 사실표 실패 문구
});

// 정리 실패 문구(에러 코드 → 한글) — lib/buddyRun.js(종전 buddy.js 의 표를 옮긴 것)
export { ERR_KO, errKo } from "./buddyRun";
// 대화 거절·한도 — lib/assetExplain.js(B1)
export { CHAT_REPLY_ADVICE, CHAT_REPLY_CAUSAL, CHAT_REPLY_UNVERIFIED, CHAT_LIMIT_TEXT } from "./assetExplain";
// 첫 화면 한마디·규칙 템플릿·오늘의 흐름 — lib/bunnyHome.js(B1·B3)
export { BUNNY_TEXT, BUNNY_QUIET, FLOW_QUIET_TEXT, FLOW_NONE_TEXT } from "./bunnyHome";
// 대화 온보딩 — lib/bunnyOnboard.js(B2)
export { OB_TEXT } from "./bunnyOnboard";
