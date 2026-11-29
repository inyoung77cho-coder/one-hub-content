// [S57-1] 첫 진입(/pwa) 온보딩 판정 — "불확실하면 위저드로 튕기지 않는다".
//   기존 사용자를 위저드로 잘못 보내면 자산이 사라진 것처럼 보이고, 다시 입력하면 서버 자산 위에 중복으로 쌓인다
//   (이 앱이 겪은 이중계상 사고). 신규 사용자가 위저드를 한 번 못 보는 쪽이 덜 나쁘다 — 첫 화면이 빈 상태 안내를 한다(S57-2).
//
//   | 동기화 결과        | 온보딩 기록(로컬·동기화 후) | 자산 흔적(동기화로 받은 자산 키) | 어디로      |
//   | (대기 없음)         | 있음                         | —                                 | 첫 화면     |
//   | ready              | 없음                         | 있음                              | 첫 화면     | ← 이 변경 전에 온보딩한 기존 사용자(서버에 기록이 아직 없음)
//   | ready              | 없음                         | 없음                              | 위저드      | ← 진짜 신규(서버도 비어 있음)
//   | pending(타임아웃)   | 없음                         | —                                 | 첫 화면     | ← 모른다
//   | offline            | 없음                         | —                                 | 첫 화면     | ← 모른다
//
//   ★온보딩 기록 = onehub_profile 또는 onehub_onboarded==="1"(index.js 종전 조건 그대로). onehub_onboarded 만 SYNC_KEYS(통값).
//   ★자산 흔적은 사용자가 직접 넣는 자산 키만 본다. 관심 점수·쿨다운처럼 앱이 저절로 쓰는 키는 신규 사용자에게도 생기므로 증거가 아니다.
//   ★대기는 syncManager.waitForSync(원장과 같은 3.5초 상한). 로컬에 기록이 있으면 기다리지 않는다.
import { waitForSync, ASSET_SYNC_KEYS } from "./syncManager";

export const ONBOARDED_KEY = "onehub_onboarded";
const ASSET_EVIDENCE_KEYS = ASSET_SYNC_KEYS; // syncManager 한 곳(원장 대기와 같은 목록)

export function localOnboarded() {
  if (typeof window === "undefined") return false;
  try {
    return !!window.localStorage.getItem("onehub_profile") || window.localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch { return false; }
}

const nonEmpty = (raw) => {
  if (raw == null) return false;
  const s = String(raw).trim();
  if (!s || s === "null" || s === "[]" || s === "{}" || s === '""') return false;
  return true;
};
export function hasAssetEvidence() {
  if (typeof window === "undefined") return false;
  try { return ASSET_EVIDENCE_KEYS.some((k) => nonEmpty(window.localStorage.getItem(k))); } catch { return false; }
}

// 반환: { to: "home" | "wizard", why } — why 는 판정 근거(검증·디버깅용, 화면에 쓰지 않는다)
export async function decideEntry() {
  if (localOnboarded()) return { to: "home", why: "local" };
  const st = await waitForSync(localOnboarded);
  if (localOnboarded()) return { to: "home", why: "restored" };      // 동기화로 onehub_onboarded 복원
  if (st === "ready") return hasAssetEvidence() ? { to: "home", why: "assets" } : { to: "wizard", why: "new" };
  return { to: "home", why: st || "unknown" };                         // pending·offline 등 = 모른다 → 위저드 아님
}
