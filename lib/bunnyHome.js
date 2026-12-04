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
  chatBusy: "지금은 다른 정리가 돌고 있어요. 잠시 뒤 다시 불러 주세요.", // [N1/버니] 엔진 429 busy(동시 작업 2개 상한)
  askResearch: "이거 찾아볼까요?",                                  // [N1/버니] 못 찾았을 때 다음 행동
  noSource: "출처 없음",                                            // [N1/버니] 출처가 하나도 없을 때 꼬리표(숨기지 않는다)
  chatAccepted: "확인해 볼게요. 정리되면 다시 알려드릴게요.",          // [B8/버니] 접수(job_id 받음) 즉시
  chatResumed: "아까 물어보신 것, 이어서 확인하고 있어요.",            // [B8/버니] 다시 열었을 때 이어받기
  chatStill: "아직 보고 있어요. 조금 뒤 이어서 확인할게요.",           // [B8/버니] 기다림 상한(POLL_MAX_MS)에 닿음 — 작업은 지우지 않는다
  chatResumeBtn: "이어서 확인",                                     // [B8/버니]
  chatArrived: "버니 답이 도착했어요",
  reviewDone: "검토가 끝났어요",                                    // [B3/버니] 앱을 다시 열었을 때 기기에 남은 작업이 끝나 있으면(푸시 권한과 무관)                               // [B8/버니] 접힌 상태에서 답이 들어왔을 때(작업당 1회)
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
export function buildChatFacts(movement, buddyFacts, facts54, extra = null) { // [B3/버니] extra = { text, names } — 흐름 한 건의 글(그 건 질문일 때)
  const text = [movement, buddyFactsText(buddyFacts), extra && extra.text].filter(Boolean).join("\n");
  const names = new Set(["환율", "시장", "섹터", "고유", "운용자산", "총자산", "미국", "국내", "종가", "장중", "기준", "주식", "ETF", "부동산", "현금", "연금", "버니"]);
  (facts54?.names || []).forEach((n) => names.add(n));
  (buddyFacts?.holdings || []).forEach((h) => h?.name && names.add(h.name));
  (extra?.names || []).forEach((n) => n && names.add(String(n)));
  return { text, names: [...names], allowedNumbers: allowedNumbersOf(text) };
}

// 제안 질문 3개 — 사실표 안에서 답할 수 있는 것만(움직인 이름 · 환율·시장 · 자산 비중).
export function suggestChips(model) {
  const big = model?.big?.[0];
  const first = big ? `${big.title.replace(/ (고유|섹터)$/, "")}${big.type === "sector" ? " 쪽이" : "이"} 왜 움직였어요?` : "오늘은 왜 이렇게 움직였어요?";
  const hasFx = (model?.minor || []).some((x) => x.key === "fx");
  return [first, hasFx ? "환율 영향은 얼마예요?" : "시장 영향은 얼마예요?", "내 자산 비중은 어때요?"];
}

// ── [B3/버니] 오늘의 흐름 — /pwa/buddy 가 저장한 그날 결과를 '읽기만' 한다(길 A · 생성·LLM 호출 없음) ─────────
//   읽기: lib/buddyStore.getDay(trader, todayKst()) — 레코드 { date, head_uk, result, notes[], feedback{}, at } 그대로.
//   ★레코드 모양을 바꾸지 않는다. notes[] 는 기존 addNote({text,url}) 로만 넣고, feedback{} 는 patchDay 로 그 객체만 채운다.
//   ★기기 전용(buddyStore 주석) — 서버로 보내지 않는다. 피드백 집계를 화면에 그리지 않는다(B6).
export const FLOW_MAX = 4;                                   // /pwa/buddy 와 같게(대표 결정 대기 §8-3 제안값)
export const FLOW_QUIET_TEXT = "오늘은 따로 짚을 흐름이 없습니다."; // pages/pwa/buddy.js:314·364 기존 문구 그대로
export const FLOW_NONE_TEXT = "오늘의 흐름은 아직 정리 전이에요.";
export const FLOW_NOTE_ASK = "더 알아봐 줘";
// 흐름 한 건에 대한 제안 질문 — 사실표(그 건의 무슨 일·연결 + 내 자산 사실) 안에서 답할 수 있는 것만.
//   ★'어떻게 할까'·'왜'처럼 거절 문장으로 끝날 질문은 권하지 않는다.
export const FLOW_CHIPS = Object.freeze(["이게 무슨 뜻이에요?", "내 자산과 어떻게 연결돼요?", "관련된 내 비중은 얼마예요?"]);

// 오늘(KST) 흐름 — { date, state: "none"|"quiet"|"topics", topics[], feedback{} }
export function readTodayFlow(trader, getDay, todayKstFn) {
  const date = todayKstFn();
  const d = getDay(trader, date);
  const r = d && d.result;
  if (!r) return { date, state: "none", topics: [], feedback: {} };
  const topics = Array.isArray(r.topics) ? r.topics.slice(0, FLOW_MAX) : [];
  return { date, state: r.quiet || !topics.length ? "quiet" : "topics", topics, feedback: (d.feedback && typeof d.feedback === "object") ? d.feedback : {} };
}

// 피드백 키 — 엔진이 붙인 topic.id("t-YYYYMMDD-N", 날짜 포함 → 날이 바뀌어도 겹치지 않음). 없으면 "i<순번>".
//   같은 날 '다시 정리'하면 같은 id 가 다른 흐름에 다시 쓰일 수 있어, 값에 제목을 함께 둔다 — 제목이 다르면 그 기록은 이 건 것이 아니다.
export function flowKey(t, i) { return t && t.id ? String(t.id) : `i${i}`; }
export function flowVote(feedback, t, i) {
  const v = feedback && feedback[flowKey(t, i)];
  return v && v.title === String(t?.title || "") && (v.v === "up" || v.v === "down") ? v.v : null;
}
// 👍/👎 기록·해제(같은 것을 다시 누르면 지운다). 값 = { v, title, at } — 자유 텍스트 없음.
export function toggleFlowVote(trader, date, t, i, v, { getDay, patchDay }) {
  const d = getDay(trader, date) || {};
  const fb = { ...((d.feedback && typeof d.feedback === "object") ? d.feedback : {}) };
  const k = flowKey(t, i);
  if (flowVote(fb, t, i) === v) delete fb[k];
  else fb[k] = { v, title: String(t?.title || "").slice(0, 120), at: new Date().toISOString() };
  return patchDay(trader, date, { feedback: fb }).feedback || fb;
}
// "더 알아봐 줘" — 기존 notes[] 모양 { text, url } 그대로, 텍스트 앞에 그 건의 제목. 같은 것이 이미 있으면 다시 넣지 않는다.
export function flowNoteText(t) { return `[오늘의 흐름] ${String(t?.title || "").slice(0, 200)} — ${FLOW_NOTE_ASK}`; }
export function addFlowNote(trader, date, t, { getDay, addNote }) {
  const text = flowNoteText(t);
  const d = getDay(trader, date);
  if ((d?.notes || []).some((n) => n && n.text === text)) return { added: false, notes: d.notes };
  const out = addNote(trader, date, { text, url: "" });
  return { added: true, notes: out.notes || [] };
}
// 흐름 한 건 질문용 — 엔진 topic(저장된 필드 그대로)과 검증용 글(그 건의 글 전부).
export function flowTopicPayload(t) {
  const o = {};
  ["title", "fact", "link", "view", "counter", "watch"].forEach((k) => { if (t && t[k]) o[k] = String(t[k]).slice(0, 800); });
  return o;
}
export function flowTopicText(t) {
  const p = flowTopicPayload(t);
  return [p.title, p.fact, p.link, p.view, p.counter, p.watch, ...(Array.isArray(t?.related) ? t.related : [])].filter(Boolean).join("\n");
}
