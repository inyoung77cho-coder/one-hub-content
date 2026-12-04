// [D2·D3/문구] 연금 화면 표시용 문구 — 엔진(etf/pension) 응답의 개발 용어·어색한 말을 화면에서만 바꾼다.
//   엔진 값은 그대로 둔다(저장 키·카드 id 불변). 표시 직전에만 통과시킨다.

// 스냅샷 source 코드 → 사람이 읽는 말. 모르는 코드는 그대로(추정 문구로 바꾸지 않는다).
const SOURCE_LABEL = { PASTE: "증권사 화면 붙여넣기" };
export function pensionSourceLabel(src) {
  if (src == null || src === "") return "";
  return SOURCE_LABEL[String(src).toUpperCase()] || String(src);
}

// 기준일이 오늘(KST)보다 STALE_DAYS 일 이상 지났으면 true. 날짜를 못 읽으면 false(모르는 걸 '오래됨'으로 단정하지 않는다).
export const STALE_DAYS = 3;
export function pensionDaysOld(baseDate, now = Date.now()) {
  const m = String(baseDate || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const k = new Date(now + 9 * 3600000); // KST 오늘
  const today = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  return Math.round((today - base) / 86400000);
}
export function pensionIsStale(baseDate, now = Date.now()) {
  const d = pensionDaysOld(baseDate, now);
  return d != null && d >= STALE_DAYS;
}

// 진단 카드 문구 — 뜻이 통하는 말로(원화화 → 원화·헤지 자산, 동료 대비 → 상위 가입자 대비).
const COPY_FIX = [
  [/원화화\(헤지\+원화자산\)/g, "원화·헤지 자산"],
  [/원화화/g, "원화·헤지 자산"],
  [/동료 대비/g, "상위 가입자 대비"],
];
export function pensionCopy(text) {
  if (typeof text !== "string") return text;
  return COPY_FIX.reduce((s, [re, to]) => s.replace(re, to), text);
}
