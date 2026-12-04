// [A4/12-04 지시 5] 등락률 기준 — 앱이 저장한 전일 종가(시세 스냅샷) 기준으로 계산하고,
//   시세 소스의 prevClose 와 3% 넘게 어긋나면 '급변' 판정을 보류하고 `시세 기준 불일치` 로 알린다.
//   사고(12-04): Yahoo range=5d 의 chartPreviousClose(=5거래일 전 종가)를 전일 종가로 써서
//     SK하이닉스 −6.3%(1,337,000→1,253,000)가 +12.9%(1,110,000 기준)로 뒤집혀 급변 오탐 2건.
//   저장: onehub_quote_snap = { "<mkt>:<TICKER>": [{ d:거래일, price, source, asOf }] } (종목당 최근 7거래일).
//   ★집 규칙: 저장된 전일 종가가 없으면 등락률을 단정하지 않는다(null = 표시 보류). API prevClose 로 대신하지 않는다.
const KEY = "onehub_quote_snap";
const KEEP = 7;
export const BASIS_GAP_LIMIT = 0.03; // 저장 전일 종가 vs 소스 prevClose 괴리 한도(3%)

const pos = (x) => (Number(x) > 0 ? Number(x) : null);
function kstDay() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
function keyOf(ticker, mkt) { return `${String(mkt || "").toLowerCase()}:${String(ticker || "").trim().toUpperCase()}`; }
function readAll() { if (typeof window === "undefined") return {}; try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } }
function writeAll(o) { if (typeof window === "undefined") return; try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }

// 순수 함수(단위 검증 대상) — 스냅샷 목록에서 거래일 tradeDate 이전의 마지막 값.
export function prevFromSnaps(snaps, tradeDate) {
  const list = (Array.isArray(snaps) ? snaps : []).filter((s) => s && s.d && s.d < tradeDate && pos(s.price));
  if (!list.length) return null;
  list.sort((a, b) => (a.d < b.d ? -1 : 1));
  return list[list.length - 1];
}

// 순수 함수 — 스냅샷 목록에 (거래일 d) 값을 덮어쓴다(같은 거래일은 마지막 값 = 장 마감 후 보면 종가).
export function upsertSnap(snaps, entry) {
  const rest = (Array.isArray(snaps) ? snaps : []).filter((s) => s && s.d !== entry.d);
  return [...rest, entry].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-KEEP);
}

// 순수 함수 — 등락률·판정 보류 여부.
//   반환 { changePct, basis:"saved"|null, savedPrev, apiPrevClose, gapPct, mismatch }
//   · savedPrev 없음 → changePct null(표시 보류), mismatch false(비교 대상 없음).
//   · apiPrevClose 가 savedPrev 와 3% 넘게 다름 → mismatch true(급변 판정 보류 — 호출측이 change_1d 를 비운다).
export function computeBasis({ price, savedPrev, apiPrevClose, limit = BASIS_GAP_LIMIT }) {
  const p = pos(price), sp = pos(savedPrev), ap = pos(apiPrevClose);
  if (!p || !sp) return { changePct: null, basis: null, savedPrev: sp, apiPrevClose: ap, gapPct: null, mismatch: false };
  const changePct = (p / sp - 1) * 100;
  const gap = ap ? ap / sp - 1 : null;
  return { changePct, basis: "saved", savedPrev: sp, apiPrevClose: ap, gapPct: gap == null ? null : gap * 100, mismatch: gap != null && Math.abs(gap) - limit > 1e-9 }; // 부동소수 오차로 정확히 3% 가 보류되지 않게
}

// 시세 1건을 받으면: (1) 저장 전일 종가를 먼저 읽고 (2) 오늘 거래일 값을 source·asOf 와 함께 기록한 뒤 (3) 판정.
//   q: { price, prevClose, date, source, asOf }
export function applyQuoteBasis(ticker, mkt, q) {
  if (!q || !pos(q.price)) return null;
  if (!String(ticker || "").trim()) return computeBasis({ price: q.price, savedPrev: null, apiPrevClose: q.prevClose }); // 종목 키 없음 → 기록·판정 안 함
  const k = keyOf(ticker, mkt);
  const all = readAll();
  const d = q.date || kstDay();
  const prev = prevFromSnaps(all[k], d);
  all[k] = upsertSnap(all[k], { d, price: Number(q.price), source: q.source || null, asOf: q.asOf || new Date().toISOString() });
  writeAll(all);
  return computeBasis({ price: q.price, savedPrev: prev?.price, apiPrevClose: q.prevClose });
}

// 기록만(평가액 경로 — 등락 판정 없음). etfLive 가 쓴다.
export function recordQuoteSnap(ticker, mkt, q) {
  if (!q || !pos(q.price)) return;
  if (!String(ticker || "").trim()) return;
  const k = keyOf(ticker, mkt);
  const all = readAll();
  all[k] = upsertSnap(all[k], { d: q.date || kstDay(), price: Number(q.price), source: q.source || null, asOf: q.asOf || new Date().toISOString() });
  writeAll(all);
}

// 출처 배지 문구 — 화면이 숫자 옆에 붙인다. Yahoo 국내·해외 무료 시세는 지연, Stooq 는 종가(EOD).
export function quoteSrcLabel(source) {
  const s = String(source || "").toLowerCase();
  if (!s) return null;
  if (s.startsWith("yahoo")) return "yahoo · 15분 지연";
  if (s.startsWith("stooq")) return "stooq · 종가 기준";
  if (s === "kis") return null; // 증권사 실시간 — 배지 없음
  return s;
}
