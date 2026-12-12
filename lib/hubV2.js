// [M1-4/허브] ONE·HUB 2.0 미리보기 플래그(HUB_V2) — 꺼져 있으면 화면이 지금과 완전히 같다.
//   저장은 '첫 화면'(lib/homeScreen.js)과 같은 방식: localStorage + 변경 이벤트. onehub_ 키라 로그아웃·계정 전환 때 함께 지워진다.
//   고른 적이 없으면 환경변수 NEXT_PUBLIC_HUB_V2_DEFAULT("on" 일 때만 켜짐, 기본 꺼짐)를 따른다.
import { useSyncExternalStore } from "react";

export const HUB_V2_KEY = "onehub_hub_v2";
const EVENT = "onehub-hub-v2-change";
const DEFAULT_ON = process.env.NEXT_PUBLIC_HUB_V2_DEFAULT === "on";
export const SONG_STUDIO_URL = "https://hangot-norae.vercel.app/?from=onehub";

export function getHubV2() {
  if (typeof window === "undefined") return false;
  try {
    const v = localStorage.getItem(HUB_V2_KEY);
    return v == null ? DEFAULT_ON : v === "1";
  } catch { return DEFAULT_ON; }
}

export function setHubV2(on) {
  try { localStorage.setItem(HUB_V2_KEY, on ? "1" : "0"); } catch {}
  try { window.dispatchEvent(new Event(EVENT)); } catch {}
}

function subscribe(cb) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}

// 서버 렌더·하이드레이션은 항상 '꺼짐'으로 그리고, 이후 화면 이동에서는 처음부터 실제 값을 쓴다(탭이 5개→4개로 깜빡이지 않게).
export function useHubV2() {
  return useSyncExternalStore(subscribe, getHubV2, () => false);
}
