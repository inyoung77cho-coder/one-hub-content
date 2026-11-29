// [B6/버니] 흐름 정리 카운터 · 운영자 버니 탭 집계 — 단위 검증
// 실행: node --import ./scripts/extless-loader.mjs scripts/buddyUsage.test.mjs
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = new EventTarget();

const B = await import("../lib/buddyStore.js");
const U = await import("../lib/buddyUsage.js");
const E = await import("../lib/assetExplain.js");

// ── 카운터(B6-1) ──
const T = Date.parse("2026-11-29T05:00:00Z"); // KST 14:00
chk("키 이름", B.DAILY_COUNT_KEY === "onehub_buddy_daily_calls");
B.bumpDailyCount(new Date(T)); B.bumpDailyCount(new Date(T));
chk("같은 날 2회 → 2", B.readDailyCounts()["2026-11-29"] === 2);
// KST 자정: UTC 14:59 = KST 23:59(29일) · UTC 15:00 = KST 00:00(30일)
B.bumpDailyCount(new Date(Date.parse("2026-11-29T14:59:00Z")));
B.bumpDailyCount(new Date(Date.parse("2026-11-29T15:00:00Z")));
const c = B.readDailyCounts();
chk("KST 23:59 는 29일, 00:00 은 30일", c["2026-11-29"] === 3 && c["2026-11-30"] === 1);
// 30일 정리 — 오래된 날짜를 넣고 다시 올리면 사라진다
localStorage.setItem(B.DAILY_COUNT_KEY, JSON.stringify({ "2026-10-01": 5, "2026-10-31": 1, "2026-11-29": 3 }));
B.bumpDailyCount(new Date(T));
const c2 = B.readDailyCounts();
chk("30일 밖(10-01·10-30 이전) 삭제, 10-31 유지", !("2026-10-01" in c2) && c2["2026-10-31"] === 1 && c2["2026-11-29"] === 4);
chk("기존 상수 그대로(CHAT 20·키)", E.CHAT_DAILY_LIMIT === 20 && E.CHAT_COUNT_KEY === "onehub_bunny_chat_calls" && E.EXPLAIN_COUNT_KEY === "onehub_asset_explain_calls");

// ── 오늘·30일 ──
const src = { explain: { "2026-11-29": 1, "2026-10-01": 9 }, chat: { "2026-11-29": 7, "2026-11-20": 3 }, flow: { "2026-11-29": 1, "2026-11-25": 0 } };
const today = U.usageToday(src, T);
chk("오늘 1/7/1", today.explain === 1 && today.chat === 7 && today.flow === 1);
const rows = U.usageRows(src, T);
chk("30일 표: 호출 있는 날만·최신순·30일 밖 제외", rows.length === 2 && rows[0].date === "2026-11-29" && rows[1].date === "2026-11-20" && !rows.some((r) => r.date === "2026-10-01" || r.date === "2026-11-25"));
chk("세 종류 구분", rows[0].explain === 1 && rows[0].chat === 7 && rows[0].flow === 1 && rows[1].chat === 3 && rows[1].flow === 0);

// ── 버니가 말한 것 · 피드백 ──
const tp = (id, title) => ({ id, title });
const days = [
  { date: "2026-11-27", result: { topics: [tp("t-1", "가"), tp("t-2", "나")] }, feedback: { "t-1": { v: "up", title: "가" }, "t-2": { v: "down", title: "나" } } },
  { date: "2026-11-28", result: { topics: [], quiet: true } },
  { date: "2026-11-26", notes: [{ text: "x" }] },                        // 결과 없음 → 건너뜀
  { date: "2026-11-29", result: { topics: [tp("t-3", "다"), tp("t-4", "라"), tp("t-5", "마")] },
    feedback: { "t-3": { v: "down", title: "다" }, "t-4": { v: "up", title: "옛 제목" } } }, // t-4 는 제목이 바뀐 옛 표 → 무시
];
const said = U.saidDays(days, T);
chk("결과 있는 날만(3일)·최신순", said.length === 3 && said[0].date === "2026-11-29" && said[2].date === "2026-11-27");
chk("quiet → quiet 표시", said[1].quiet === true);
chk("제목·표 연결", said[0].titles[0].title === "다" && said[0].titles[0].vote === "down" && said[0].titles[1].vote === null);
const fb = U.feedbackSummary(days, T);
chk("피드백 👍1 👎2 · 평가 3 / 전체 5", fb.up === 1 && fb.down === 2 && fb.rated === 3 && fb.total === 5);
chk("👎 제목 목록", fb.downs.map((x) => x.title).join(",") === "다,나");
chk("비율 필드 없음", !Object.keys(fb).some((k) => /pct|ratio|percent|^rate$/i.test(k)));

console.log(`\n${P} PASS / ${F} FAIL`);
process.exit(F ? 1 : 0);
