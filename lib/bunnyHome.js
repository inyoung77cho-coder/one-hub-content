// [B1/버니] 첫 화면 버니 — 문구·규칙 템플릿·하루 한 번 표시 상태·대화 사실표(순수 함수 + 작은 저장).
//   ★숫자는 기기가 그린다. 버니의 규칙 템플릿 한마디에는 숫자를 넣지 않는다 — 바로 위 S50 슬롯이 같은 숫자를
//     이미 그리고 있어 같은 말이 두 번 나온다(B1 §3 중복 금지). 템플릿은 byFactor 금액으로 '어느 쪽이 컸는지'만 고른다.
//   ★LLM 을 부르지 않는다(이 파일). 큰 줄 없는 날의 한마디는 여기 템플릿만 쓴다.
//   ★표시 상태(onehub_bunny_home_seen)는 기기별 — lib/syncManager.js SYNC_KEYS 에 넣지 않는다.
//   ★대화 본문은 여기 없다(컴포넌트 메모리에만).
import { allowedNumbersOf, fmtManKo } from "./assetExplain";

// ── 문구(한 곳) ─────────────────────────────────────────────────────────
export const BUNNY_TEXT = Object.freeze({
  secondVisit: "오늘 이야기는 아침에 드렸어요. 궁금한 거 있으면 불러 주세요.",
  consent: "버니와 이야기하려면 처음 한 번 동의가 필요해요.",
  failed: "오늘 한마디를 준비하지 못했어요.",
  hidden: "숫자가 바뀌어서 아침 한마디는 접어 뒀어요.",
  chatFailed: "답을 받지 못했어요.",
});
// 큰 줄(종목 고유·섹터)이 없는 날의 한마디 — 규칙 템플릿(LLM 없음). 어느 쪽이 컸는지만 고른다(숫자는 슬롯이 그린다).
export const BUNNY_QUIET = Object.freeze({
  both: "오늘은 환율과 시장 움직임이 대부분이에요. 종목 자체 움직임은 기준 아래예요.",
  market: "오늘은 시장 움직임이 대부분이에요. 종목 자체 움직임은 기준 아래예요.",
  fx: "오늘은 환율 움직임이 대부분이에요. 종목 자체 움직임은 기준 아래예요.",
});
export const QUIET_DOMINANT_RATIO = 2 / 3; // 한쪽이 환율+시장의 2/3 이상이면 그쪽만 말한다

// 큰 줄 없는 날 한마디(model = S50 buildSlotModel 결과). 큰 줄이 있으면 null(그날은 S54 문장 몫).
export function quietLine(model) {
  if (!model || !model.quiet) return null;
  const fxItem = (model.minor || []).find((x) => x.key === "fx");
  const mkItem = (model.minor || []).find((x) => x.key === "market");
  const fx = Math.abs(Number(fxItem?.amt) || 0), mk = Math.abs(Number(mkItem?.amt) || 0);
  if (!fxItem) return BUNNY_QUIET.market;               // 미국 보유 없음 → 환율 줄 자체가 없다
  const sum = fx + mk;
  if (!(sum > 0)) return BUNNY_QUIET.both;
  if (mk / sum >= QUIET_DOMINANT_RATIO) return BUNNY_QUIET.market;
  if (fx / sum >= QUIET_DOMINANT_RATIO) return BUNNY_QUIET.fx;
  return BUNNY_QUIET.both;
}

// ── 하루 한 번(KST) ─────────────────────────────────────────────────────
//   lib/visitLog.js kstToday() 와 같은 방식(UTC+9 후 날짜 문자열).
export const BUNNY_SEEN_KEY = "onehub_bunny_home_seen"; // "YYYY-MM-DD" — 그날 한마디를 보여준 날
export function kstToday(now = Date.now()) { return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10); }
export function seenToday(now = Date.now()) {
  if (typeof window === "undefined") return false;
  try { return localStorage.getItem(BUNNY_SEEN_KEY) === kstToday(now); } catch { return false; }
}
export function markSeen(now = Date.now()) {
  try { localStorage.setItem(BUNNY_SEEN_KEY, kstToday(now)); } catch {}
}

// ── 대화 사실표 ─────────────────────────────────────────────────────────
// 오늘 움직임 사실(엔진 topic.fact 로 보낸다). 큰 줄 있는 날은 S54 사실표 그대로, 없는 날은 같은 형식으로 합계·환율·시장만.
export function movementText(model, operatingUk, facts54) {
  if (facts54 && facts54.text) return facts54.text;
  if (!model || !(Number(operatingUk) > 0)) return "";
  const lines = [`운용자산 ${Number(operatingUk).toFixed(2)}억`, `오늘 변화 합계 ${fmtManKo(model.total)}`];
  (model.minor || []).forEach((x) => lines.push(`${x.label} ${fmtManKo(x.amt)} — 내가 할 일 없음`));
  lines.push("종목 고유·섹터 움직임은 기준 아래");
  return lines.join("\n");
}

// buddyFacts.buildFacts 결과를 검증용 글로 옮긴다(엔진이 보는 숫자 = 검증이 허용하는 숫자). 새로 계산하지 않는다.
const CLASS_KO = { stock: "주식", etf: "ETF", realestate: "부동산", cash: "현금", pension: "연금" };
export function buddyFactsText(f) {
  if (!f) return "";
  const out = [];
  if (f.head_uk != null) out.push(`${f.head_label || "운용자산"} ${f.head_uk}억`);
  if (f.delta && f.delta.head_uk != null) {
    out.push(`직전 대비 ${f.delta.head_uk}억`);
    Object.entries(f.delta.by_class || {}).forEach(([k, v]) => { if (v != null) out.push(`${CLASS_KO[k] || k} 직전 대비 ${v}억`); });
  }
  Object.entries(f.weights || {}).forEach(([k, v]) => { if (v != null) out.push(`${k} ${v}%`); });
  (f.holdings || []).forEach((h) => {
    const p = [h.chg_1d_pct != null ? `당일 ${h.chg_1d_pct}%` : null, h.ret_pct != null ? `수익률 ${h.ret_pct}%` : null, h.weight_pct != null ? `비중 ${h.weight_pct}%` : null].filter(Boolean);
    out.push(`${h.name}${p.length ? `: ${p.join(", ")}` : ""}`);
  });
  (f.events || []).forEach((e) => { if (e.type === "stop_breached") out.push(`${e.name} 손절선 이탈`); });
  return out.join("\n");
}

// 대화 답 검증용 사실표 { text, names, allowedNumbers } — 엔진에 보낸 것(topic + facts)만 허용한다.
export function buildChatFacts(movement, buddyFacts, facts54) {
  const text = [movement, buddyFactsText(buddyFacts)].filter(Boolean).join("\n");
  const names = new Set(["환율", "시장", "섹터", "고유", "운용자산", "총자산", "미국", "국내", "종가", "장중", "기준", "주식", "ETF", "부동산", "현금", "연금", "버니"]);
  (facts54?.names || []).forEach((n) => names.add(n));
  (buddyFacts?.holdings || []).forEach((h) => h?.name && names.add(h.name));
  return { text, names: [...names], allowedNumbers: allowedNumbersOf(text) };
}

// 제안 질문 3개 — 사실표 안에서 답할 수 있는 것만(움직인 이름 · 환율·시장 · 자산 비중).
export function suggestChips(model) {
  const big = model?.big?.[0];
  const first = big ? `${big.title.replace(/ (고유|섹터)$/, "")}${big.type === "sector" ? " 쪽이" : "이"} 왜 움직였어요?` : "오늘은 왜 이렇게 움직였어요?";
  const hasFx = (model?.minor || []).some((x) => x.key === "fx");
  return [first, hasFx ? "환율 영향은 얼마예요?" : "시장 영향은 얼마예요?", "내 자산 비중은 어때요?"];
}
