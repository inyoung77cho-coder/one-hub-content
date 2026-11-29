// [B2/버니] 한국어 금액 파싱 — 코드로만 한다(LLM 응답에서 숫자를 꺼내 쓰지 않는다).
//   반환: { ok: true, won, uk }               — 원·억(소수 4자리, 만원 단위까지 보존)
//         { ok: false, reason }               — "skip"(모르겠어요·건너뛸게요) · "no_unit"(1.7·1700·7천처럼 단위가 없어 추측 불가)
//                                               · "unparsed"(금액을 못 찾음·두 개 이상) · "zero"
//   ★추측하지 않는다: 단위(조·억·만·원)가 하나도 없으면 no_unit 으로 되묻는다. "1.7"을 1.7억으로 읽지 않는다.
//   ★"1억 7천"처럼 큰 단위 뒤에 단위 없는 꼬리가 오면 바로 아래 큰 단위로 읽는다(억→만, 조→억, 만→원) — 한국어 관용.
//   ★범위 검사(상한·하한)는 여기서 하지 않는다 — 대화 쪽이 상수(lib/bunnyOnboard.js)로 보고 되묻는다. 값을 보정하지 않는다.
//
//   지원 표현(단위 테스트 scratch/tb2.mjs 와 같은 목록):
//     1.7억 · 1억 7천 · 1억7천만 · 1억 7,000만 · 17000만 · 1억 7천 5백 · 3억원 · 5천만원 · 7,000만 · 2,500만원쯤
//     일억칠천만원쯤 · 삼억 · 오천만 · 삼십억 · 십억 · 일조 이천억 · 10조 · 1.5천만 · 17000000원
//     앞뒤 말(한·약·대략·쯤·정도·가량·이에요·있어요…)은 무시. 쉼표·공백 무시.
const KDIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
const SMALL = { 십: 10, 백: 100, 천: 1000 };
const BIG = { 조: 1e12, 억: 1e8, 만: 1e4 };
const BIG_ORDER = ["조", "억", "만"];
const NEXT_LOWER = { 조: 1e8, 억: 1e4, 만: 1 };
const UNIT_CH = /[십백천만억조]/;
export const SKIP_RE = /(모르|몰라|모름|글쎄|건너|패스|스킵|skip|나중에|없어|없음|없습니다|없네|안 ?할래)/i;

// 문장에서 금액 덩어리(run)를 뽑는다. 숫자·쉼표·점·단위·(단위가 뒤따르는) 한글 숫자만 남기고 나머지는 경계.
//   한글 숫자는 바로 뒤(공백 무시)에 단위가 와야 숫자로 본다 — "1억이에요"의 '이'를 2로 읽지 않게.
function extractRuns(text) {
  const s = String(text || "");
  const runs = []; let cur = ""; let wonAfter = [];
  const nextNonSpace = (i) => { for (let j = i + 1; j < s.length; j++) if (s[j] !== " ") return s[j]; return ""; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/[0-9.,]/.test(ch) || UNIT_CH.test(ch)) { cur += ch; continue; }
    if (KDIGIT[ch] != null && UNIT_CH.test(nextNonSpace(i))) { cur += ch; continue; }
    if (ch === " " && cur) continue; // 덩어리 안 공백은 무시("1억 7천")
    if (cur) { runs.push(cur); wonAfter.push(ch === "원" || (ch === " " && nextNonSpace(i) === "원")); cur = ""; }
  }
  if (cur) { runs.push(cur); wonAfter.push(false); }
  const out = [];
  runs.forEach((r, i) => {
    const t = r.replace(/,/g, "").replace(/^\.+|\.+$/g, "");
    if (/[0-9]/.test(t) || Object.keys(KDIGIT).some((d) => t.includes(d)) || /[십백천만억조]/.test(t)) {
      if (/^[만억조]+$/.test(t)) return; // 큰 단위만("만", "억") — 금액 아님. "천만"·"십억"처럼 작은 단위로 시작하면 1로 읽는다
      out.push({ t, won: wonAfter[i] });
    }
  });
  return out;
}

// 큰 단위 없는 조각("7천", "1.7", "칠천오백", "삼십", "1천5백") → 수. 못 읽으면 null.
function parseSmall(seg) {
  if (!seg) return null;
  if (/^\d+(\.\d+)?$/.test(seg)) return Number(seg);
  let total = 0, cur = null, i = 0, any = false;
  while (i < seg.length) {
    const m = /^\d+(\.\d+)?/.exec(seg.slice(i));
    if (m) { if (cur != null) return null; cur = Number(m[0]); i += m[0].length; any = true; continue; }
    const ch = seg[i];
    if (KDIGIT[ch] != null) { if (cur != null) return null; cur = KDIGIT[ch]; i++; any = true; continue; }
    if (SMALL[ch]) { total += (cur == null ? 1 : cur) * SMALL[ch]; cur = null; i++; any = true; continue; }
    return null;
  }
  if (!any) return null;
  return total + (cur || 0);
}

export function parseAmountKo(text) {
  const raw = String(text == null ? "" : text).trim();
  const runs = extractRuns(raw);
  if (!runs.length) return { ok: false, reason: SKIP_RE.test(raw) ? "skip" : "unparsed" };
  if (runs.length > 1) return { ok: false, reason: "unparsed" }; // 금액이 둘 이상 — 어느 것인지 추측하지 않는다
  const { t, won: wonUnit } = runs[0];
  // 큰 단위로 자른다
  const parts = []; let rest = t; let lastBig = null;
  const re = /^([^조억만]*)([조억만])/;
  let m;
  while ((m = re.exec(rest))) {
    const u = m[2];
    if (lastBig && BIG_ORDER.indexOf(u) <= BIG_ORDER.indexOf(lastBig)) return { ok: false, reason: "unparsed" }; // 억 뒤에 또 억 등
    const v = parseSmall(m[1]); // 빈 조각("1억만"의 만 앞) = null → 못 읽음
    if (v == null) return { ok: false, reason: "unparsed" };
    parts.push(v * BIG[u]); lastBig = u; rest = rest.slice(m[0].length);
  }
  if (rest) {
    const v = parseSmall(rest);
    if (v == null) return { ok: false, reason: "unparsed" };
    if (lastBig) parts.push(v * NEXT_LOWER[lastBig]);          // "1억 7천" → 7천 '만'
    else if (wonUnit) parts.push(v);                            // "17000000원" — 원이라고 말했다
    else return { ok: false, reason: "no_unit" };               // "1.7" · "1700" · "7천" — 단위를 추측하지 않는다
  }
  const won = Math.round(parts.reduce((s, x) => s + x, 0));
  if (!(won > 0)) return { ok: false, reason: "zero" };
  return { ok: true, won, uk: Math.round((won / 1e8) * 1e4) / 1e4 };
}

// 확인 질문용 표기 — 1억 이상은 "1.7억"(소수 둘째 자리까지, 끝 0 제거) + 만 단위 꼬리가 있으면 괄호로 원문 단위,
//   1억 미만은 "7,000만". 숫자는 파싱 결과 그대로(반올림 표기만).
export function fmtAmountKo(won) {
  const w = Math.round(Number(won) || 0);
  if (w >= 1e12) { // 1조 이상 — "10조" · "1조 2,000억"(되묻기 문구용)
    const jo = Math.floor(w / 1e12), eok = Math.round((w % 1e12) / 1e8);
    return `${jo.toLocaleString("ko-KR")}조${eok ? ` ${eok.toLocaleString("ko-KR")}억` : ""}`;
  }
  if (w >= 1e8) {
    const short = `${Math.round(w / 1e6) / 100}억`; // 정수 반올림(부동소수점 1.755→1.75 방지)
    if (w % 1e6 === 0) return short;                                   // 1.7억처럼 소수 둘째 자리로 정확
    const eok = Math.floor(w / 1e8), man = Math.round((w % 1e8) / 1e4);
    return `${short}(${eok.toLocaleString("ko-KR")}억${man ? ` ${man.toLocaleString("ko-KR")}만` : ""})`; // 반올림이 끼면 원래 값도
  }
  if (w >= 1e4 && w % 1e4 === 0) return `${(w / 1e4).toLocaleString("ko-KR")}만`;
  return `${w.toLocaleString("ko-KR")}원`;
}
