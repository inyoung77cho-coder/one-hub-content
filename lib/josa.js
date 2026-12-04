// [D1/문구] 한국어 조사 선택 — 마지막 글자의 받침 유무로 이/가·을/를·은/는·과/와·으로/로 를 고른다.
//   josa("부동산", "이", "가") → "부동산이",  josa("ETF", "이", "가") → "ETF가"(영문은 읽는 소리 기준 근사).
//   한글·영문·숫자 외(기호 등)면 판단 불가 → "이(가)" 대신 두 형태 중 뒤의 것(받침 없음 형)을 쓴다.

// 영문 끝 글자 → 받침 여부(읽는 소리 근사: L·M·N·R 은 받침, 나머지는 모음 끝으로 읽힌다).
const EN_BATCHIM = new Set(["l", "m", "n", "r"]);
// 숫자 끝 글자(일·이·삼·사·오·육·칠·팔·구·영) → 받침 여부.
const DIGIT_BATCHIM = { 0: true, 1: true, 2: false, 3: true, 4: false, 5: false, 6: true, 7: true, 8: true, 9: false };
// 받침이 ㄹ 인지(으로/로 구분용).
const DIGIT_RIEUL = { 1: true, 7: true, 8: true };

function lastInfo(word) {
  const s = String(word == null ? "" : word).replace(/[\s)\]}"'’”.,!?%]+$/u, "");
  if (!s) return null;
  const ch = s[s.length - 1];
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return { batchim: jong !== 0, rieul: jong === 8 };
  }
  if (/[0-9]/.test(ch)) return { batchim: DIGIT_BATCHIM[ch], rieul: !!DIGIT_RIEUL[ch] };
  if (/[a-zA-Z]/.test(ch)) { const c = ch.toLowerCase(); return { batchim: EN_BATCHIM.has(c), rieul: c === "l" }; }
  return null;
}

// withBatchim: 받침 있을 때 조사(이·을·은·과·으로), withoutBatchim: 없을 때(가·를·는·와·로).
export function josa(word, withBatchim, withoutBatchim) {
  const w = String(word == null ? "" : word);
  const info = lastInfo(w);
  if (!info) return w + withoutBatchim;
  if (withBatchim === "으로") return w + (info.batchim && !info.rieul ? "으로" : "로");
  return w + (info.batchim ? withBatchim : withoutBatchim);
}

export default josa;
