// [S51-1] 버니 기기 저장 — 서버(:5005)는 아무것도 저장하지 않는다(S51 §5).
//   onehub_buddy_consent          : { agreed: true, at: ISO } — 동의 전에는 어떤 것도 서버로 보내지 않는다.
//   onehub_buddy_days_<trader>    : [{ date, head_uk, result, notes[], feedback{}, at }] — 최근 30일.
//   기기 간 동기화는 하지 않는다(lib/syncManager.js 수정 금지).
const CONSENT_KEY = "onehub_buddy_consent";
const daysKey = (trader) => `onehub_buddy_days_${trader}`;
export const KEEP_DAYS = 30; // [B3/버니] 동의 화면 보관 기간 표기에 쓴다(export 만 추가)

const read = (k, fb) => {
  if (typeof window === "undefined") return fb;
  try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v ?? fb; } catch { return fb; }
};
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

// KST 기준 오늘 날짜(YYYY-MM-DD).
export function todayKst(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function getConsent() {
  const c = read(CONSENT_KEY, null);
  return c && c.agreed === true ? c : null;
}
export function setConsent() { const c = { agreed: true, at: new Date().toISOString() }; write(CONSENT_KEY, c); return c; }
export function revokeConsent() { try { localStorage.removeItem(CONSENT_KEY); } catch {} }

// 30일보다 오래된 기록을 지운다(날짜 문자열 비교 — YYYY-MM-DD).
export function pruneDays(list, today = todayKst()) {
  const cut = new Date(Date.parse(today + "T00:00:00Z") - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  return (Array.isArray(list) ? list : []).filter((d) => d && typeof d.date === "string" && d.date > cut)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function listDays(trader) { return pruneDays(read(daysKey(trader), [])); }
export function getDay(trader, date = todayKst()) { return listDays(trader).find((d) => d.date === date) || null; }

// 그날 기록을 부분 갱신(없으면 만든다).
export function patchDay(trader, date, patch) {
  const list = listDays(trader);
  const i = list.findIndex((d) => d.date === date);
  const cur = i >= 0 ? list[i] : { date, notes: [], feedback: {} };
  const next = { ...cur, ...patch, date };
  if (i >= 0) list[i] = next; else list.push(next);
  write(daysKey(trader), pruneDays(list));
  return next;
}

// 결과 저장 — 화면 표시용 result 전체와, 나중 채점용 요약(topics 의 view·confidence·basis·watch).
export function saveResult(trader, date, headUk, result) {
  const topics = (result?.topics || []).map((t) => ({
    id: t.id, title: t.title, related: t.related, view: t.view, confidence: t.confidence, watch: t.watch, basis: t.basis,
  }));
  return patchDay(trader, date, { head_uk: headUk ?? null, result, topics, at: new Date().toISOString() });
}

export function addNote(trader, date, note) {
  const d = getDay(trader, date) || { notes: [] };
  const notes = [...(d.notes || []), { text: String(note.text || "").slice(0, 1500), url: String(note.url || "").slice(0, 400) }].slice(-10);
  return patchDay(trader, date, { notes });
}
export function removeNote(trader, date, idx) {
  const d = getDay(trader, date) || { notes: [] };
  return patchDay(trader, date, { notes: (d.notes || []).filter((_, i) => i !== idx) });
}

// ── [B8/버니] 대화 조사 작업(job) 이어받기 — 기기 안 · 별도 키(기존 onehub_buddy_days_* 레코드 모양은 그대로) ──
//   onehub_buddy_chat_jobs : [{ id, at, trader, q, facts:{text,names}, flowT|null }] — 접수된(답을 아직 못 넣은) 조사 작업.
//   ★답이 스레드에 들어가면(또는 실패가 확정되면) 지운다 → 같은 작업으로 두 번 알리지 않는다(작업당 1회).
//   ★facts 는 그때 후검증에 쓴 사실표(기기 안 숫자) — 이어받을 때 같은 기준으로 validateChat 하기 위해 둔다.
//   ★서버로 보내지 않는다 · SYNC_KEYS 미등록(syncManager 수정 금지). JOB_MAX_KEEP_MS 지난 것은 읽을 때 버린다.
const CHAT_JOBS_KEY = "onehub_buddy_chat_jobs";
export const CHAT_JOB_KEEP_MS = 60 * 60 * 1000; // 엔진 보관 1시간 — 그보다 오래된 작업은 엔진에도 없다(엔진 buddy.py JOB_TTL_SEC=3600 과 같은 값)
const CHAT_JOB_MAX = 5;
function readChatJobs(now = Date.now()) {
  const a = read(CHAT_JOBS_KEY, []);
  return (Array.isArray(a) ? a : []).filter((x) => x && x.id && now - Date.parse(x.at) < CHAT_JOB_KEEP_MS);
}
export function savePendingChat(rec) {
  const list = readChatJobs().filter((x) => x.id !== rec.id);
  list.push({ id: String(rec.id), at: rec.at || new Date().toISOString(), trader: rec.trader || "A", q: String(rec.q || "").slice(0, 600),
    facts: { text: String(rec.facts?.text || ""), names: Array.isArray(rec.facts?.names) ? rec.facts.names : [] }, flowT: rec.flowT || null });
  write(CHAT_JOBS_KEY, list.slice(-CHAT_JOB_MAX));
}
export function listPendingChats(trader, maxAgeMs = CHAT_JOB_KEEP_MS, now = Date.now()) {
  return readChatJobs(now).filter((x) => (x.trader || "A") === trader && now - Date.parse(x.at) < maxAgeMs);
}
export function removePendingChat(id) {
  const all = read(CHAT_JOBS_KEY, []);
  write(CHAT_JOBS_KEY, (Array.isArray(all) ? all : []).filter((x) => x && x.id !== id));
}

// ── [B6/버니] 흐름 정리(/api/ops/buddy/daily) 호출 횟수 — 기기 안 · 본문 없음 · 최근 30일 ──
//   모양은 assetExplain.js 의 두 카운터(onehub_asset_explain_calls·onehub_bunny_chat_calls)와 같다: { "YYYY-MM-DD"(KST): n }.
//   여기 둔 이유: 세는 대상이 버니 흐름 정리(buddyRun → daily)라 그 기록(onehub_buddy_days_*)과 같은 모듈이 자연스럽고,
//   assetExplain.js 는 S54 설명 레이어(+B1 대화)라 무관한 카운터를 늘리지 않는다. trader 별로 나누지 않는다(기존 두 카운터와 같게).
//   ★서버로 보내지 않는다 · SYNC_KEYS 미등록(syncManager 수정 금지) · 30일 넘은 날짜는 올릴 때 지운다.
export const DAILY_COUNT_KEY = "onehub_buddy_daily_calls";
export function readDailyCounts() { return read(DAILY_COUNT_KEY, {}) || {}; }
export function bumpDailyCount(now = new Date()) {
  const day = todayKst(now);
  const m = { ...readDailyCounts() };
  m[day] = (Number(m[day]) || 0) + 1;
  const keep = todayKst(new Date(now.getTime() - 29 * 86400000));
  Object.keys(m).forEach((d) => { if (d < keep) delete m[d]; });
  write(DAILY_COUNT_KEY, m);
  return m[day];
}
