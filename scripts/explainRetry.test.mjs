// [BUNNY-KEY] S54 설명 문장 — 엔진에 닿지 않은 실패는 하루 1회를 쓰지 않는다 · 옛 503 실패 1회 재시도
// 실행: node --import ./scripts/extless-loader.mjs scripts/explainRetry.test.mjs
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = new EventTarget();
const E = await import("../lib/assetExplain.js");
const T = Date.parse("2026-11-29T05:00:00Z"); const DAY = "2026-11-29";
const facts = { text: "반도체 섹터 −2만", names: [], nums: [] };
const res = (status, body) => ({ ok: status === 200, status, json: async () => body });
let calls = 0; const fx = (status, body) => async () => { calls++; return res(status, body); };
const cnt = () => Number(E.readExplainCounts()[DAY]) || 0;

// 1) 키 누락(503 buddy_key_missing) → 실패 기록·횟수 0·10분 뒤 재시도 가능
let r = await E.requestExplainOnce(facts, { now: T, fetcher: fx(503, { error: "buddy_key_missing" }) });
chk("키 누락 → failed·reason=buddy_key_missing", r.status === "failed" && r.reason === "buddy_key_missing");
chk("키 누락 → 횟수 0(되돌림)", cnt() === 0);
chk("10분 전에는 재시도 안 함(캐시)", E.explainRetriable(E.readExplainCache(T + 60000), T + 60000) === false);
r = await E.requestExplainOnce(facts, { now: T + 60000, fetcher: fx(200, { answer: "x" }) });
chk("10분 전 재호출 → 엔진 안 부름", calls === 1 && r.reason === "buddy_key_missing");
chk("10분 뒤 재시도 가능", E.explainRetriable(E.readExplainCache(T + 11 * 60000), T + 11 * 60000) === true);

// 2) 엔진 쪽 실패(503 llm_unavailable) → 하루 1회 소진(종전 규칙), 재시도 안 함
store.clear(); calls = 0;
r = await E.requestExplainOnce(facts, { now: T, fetcher: fx(503, { error: "llm_unavailable" }) });
chk("엔진 503 → failed(http_503)·횟수 1", r.status === "failed" && r.reason === "http_503" && cnt() === 1);
chk("엔진 실패는 재시도 안 함", E.explainRetriable(E.readExplainCache(T + 3600000), T + 3600000) === false);
await E.requestExplainOnce(facts, { now: T + 3600000, fetcher: fx(200, { answer: "x" }) });
chk("같은 날 다시 부르지 않음", calls === 1);

// 3) 옛 기록(at 없음, http_503) → 한 번 재시도, 횟수는 1 그대로(옛 1회를 되돌리고 새로 1)
store.clear(); calls = 0;
localStorage.setItem(E.EXPLAIN_CACHE_KEY, JSON.stringify({ day: DAY, status: "failed", reason: "http_503" }));
localStorage.setItem(E.EXPLAIN_COUNT_KEY, JSON.stringify({ [DAY]: 1 }));
chk("옛 http_503 → 재시도 가능", E.explainRetriable(E.readExplainCache(T), T) === true);
r = await E.requestExplainOnce(facts, { now: T, fetcher: fx(500, { error: "x" }) });
chk("옛 기록 재시도 → 엔진 호출 1·횟수 1", calls === 1 && cnt() === 1);
chk("재시도 결과는 새 형식(다시 반복 안 함)", E.explainRetriable(E.readExplainCache(T + 1000), T + 1000) === false);

// 4) 정상 성공 경로 회귀 — 성공은 재시도 대상 아님
store.clear();
chk("성공/없는 캐시는 재시도 판정 false", E.explainRetriable(null) === false && E.explainRetriable({ day: DAY, status: "ok", text: "a" }) === false);
chk("기존 상수 불변", E.EXPLAIN_COUNT_KEY === "onehub_asset_explain_calls" && E.CHAT_DAILY_LIMIT === 20);

console.log(`\n${P} PASS / ${F} FAIL`);
process.exit(F ? 1 : 0);
