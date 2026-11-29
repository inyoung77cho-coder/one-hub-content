// [S58/자산] 받아오기 실패 뒤 덮어쓰기 차단 · 재시도 합류 · 보류 편집 우선 — 단위 검증(가짜 window/localStorage/fetch).
// 실행: node --import ./scripts/extless-loader.mjs scripts/syncPending.test.mjs
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 가짜 브라우저 ──
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
const win = new EventTarget();
win.navigator = { userAgent: "test" };
win.localStorage = globalThis.localStorage;
globalThis.window = win;
const doc = new EventTarget(); doc.visibilityState = "visible";
globalThis.document = doc;

// ── 가짜 서버(통째 교체 — account_api.py post_user_state 와 같은 규칙) ──
let server = null;          // { device, updatedAt, payload }
let mode = "down";          // down | up
const posts = [];
globalThis.fetch = async (url, init = {}) => {
  const m = (init.method || "GET").toUpperCase();
  if (mode === "down") throw new TypeError("network");
  if (m === "POST") {
    const b = JSON.parse(init.body);
    posts.push(Object.keys(b.payload));
    if (server && Number(server.updatedAt) > Number(b.updatedAt)) return new Response(JSON.stringify({ ok: true, skipped: "stale" }));
    server = { device: b.device, updatedAt: b.updatedAt, payload: b.payload };
    return new Response(JSON.stringify({ ok: true }));
  }
  return new Response(JSON.stringify(server ? { ok: true, ...server } : { ok: true, payload: null }));
};

const S = await import("../lib/syncManager.js");

// 기기1 이 이미 올려 둔 서버 자료(집 2채)
const T0 = Date.now() - 60000;
server = { device: "pc", updatedAt: T0, payload: {
  onehub_re_my_property: JSON.stringify({ name: "가상아파트", pyeong: 84, buyUk: 6 }),
  onehub_re_properties: JSON.stringify([{ id: 1, name: "가상전세", valueUk: 8, deposit: 5 }]),
  onehub_onboard_assets: JSON.stringify({ realestate_uk: 14, cash_uk: 0.1 }),
} };

// 1) 기기2 — 받아오기 실패(offline) 상태에서 편집
const cleanup = await S.initSync("u9000005");
chk("받아오기 실패 → 상태 offline", S.getSyncState() === "offline");
localStorage.setItem("onehub_onboard_assets", JSON.stringify({ cash_uk: 0.3 }));
window.dispatchEvent(new Event("onehub-assets-change"));
await sleep(1800); // schedulePush 지연(1.5초)보다 길게
chk("offline 중 편집 → POST 없음", posts.length === 0);
chk("보류 표시 pending_pull", S.getPushError() === "pending_pull");
const meta = JSON.parse(localStorage.getItem("onehub_sync_meta") || "{}");
chk("pendingAt 기록", Number(meta.pendingAt) > T0);
chk("서버 집 2채 키 유지", !!server.payload.onehub_re_my_property && !!server.payload.onehub_re_properties);

// 2) 연결 회복 → 재시도 → 합류
mode = "up";
let readyFired = 0; window.addEventListener(S.SYNC_EVENT, () => { readyFired += 1; });
const st = await S.retrySync();
chk("재시도 → ready", st === "ready" && S.getSyncState() === "ready" && readyFired === 1);
chk("기기2 로컬에 집 2채 들어옴", !!localStorage.getItem("onehub_re_my_property") && !!localStorage.getItem("onehub_re_properties"));
// 3) 보류 편집(0.3, 더 나중) 이 원격(0.1) 을 이긴다
chk("보류 편집 우선(현금 0.3 유지)", JSON.parse(localStorage.getItem("onehub_onboard_assets")).cash_uk === 0.3);
await sleep(1800);
chk("묶음 키 칸 단위 합치기(부동산 14 유지 + 현금 0.3)", (() => { const o = JSON.parse(localStorage.getItem("onehub_onboard_assets")); return o.realestate_uk === 14 && o.cash_uk === 0.3; })());
chk("합류 후 POST 1회", posts.length === 1);
chk("서버 묶음에 셋 다(집 2채 + 현금 0.3)", !!server.payload.onehub_re_my_property && !!server.payload.onehub_re_properties
  && JSON.parse(server.payload.onehub_onboard_assets).cash_uk === 0.3 && JSON.parse(server.payload.onehub_onboard_assets).realestate_uk === 14);
chk("보류 표시 해소", S.getPushError() === null);
chk("pendingAt 정리", !JSON.parse(localStorage.getItem("onehub_sync_meta")).pendingAt);

// 4) 정상(ready) 편집 → 종전대로 1.5초 뒤 업로드
localStorage.setItem("onehub_re_budget", "5");
window.dispatchEvent(new Event("onehub-assets-change"));
await sleep(1800);
chk("ready 편집 → POST 1회 추가(회귀 없음)", posts.length === 2 && posts[1].includes("onehub_re_budget"));

// 5) ready 면 retrySync 는 아무것도 하지 않는다
const before = posts.length;
await S.retrySync();
chk("ready 에서 retrySync 무동작", S.getSyncState() === "ready" && posts.length === before && readyFired === 1);

// 6) 순수 함수 — 칸 단위 합치기 규칙
chk("mergePendingFields: 로컬 null 칸은 서버 값 유지", S.mergePendingFields(JSON.stringify({ cash_uk: 0.3, stock_uk: null }), JSON.stringify({ stock_uk: 2, realestate_uk: 14 })) === JSON.stringify({ stock_uk: 2, realestate_uk: 14, cash_uk: 0.3 }));
chk("mergePendingFields: 깨진 값이면 로컬 그대로", S.mergePendingFields("x", "{}") === "x");

cleanup();
console.log(`\n${P} PASS / ${F} FAIL`);
process.exit(F ? 1 : 0);
