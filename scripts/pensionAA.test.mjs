// [2026-11-29] 퇴직연금 A접두어 · 연금/ETF 이중합산 회귀 검증.
// 실행: node --import ./scripts/extless-loader.mjs scripts/pensionAA.test.mjs
//   실제 모듈(lib/etfHoldings · lib/etfLive · lib/pensionOverlap)을 쓰고, 네트워크만 스텁한다.
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };

// ── 브라우저 스텁 ──
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = new EventTarget();

// ── 네트워크 스텁(시세·환율·ETF 리포트·연금 계좌/스냅샷) ──
const PRICES = { 133690: 12000, "069500": 30000, "360750": 15000 }; // 모두 국내(원화)
const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.includes("/api/pwa/etf/report")) return json({ ok: true, positions: [], summary: null });
  if (url.includes("/api/fx/usdkrw")) return json({ ok: true, rate: 1450 });
  if (url.includes("/api/etf/quote")) {
    const batch = url.match(/tickers=([^&]+)/);
    const list = (batch ? decodeURIComponent(batch[1]) : decodeURIComponent((url.match(/ticker=([^&]+)/) || [])[1] || "")).split(",").map((t) => t.trim().toUpperCase());
    if (!batch) return json(PRICES[list[0]] ? { ok: true, price: PRICES[list[0]], currency: "KRW" } : { ok: false });
    const quotes = {};
    list.forEach((k) => { if (PRICES[k]) quotes[k] = { price: PRICES[k], currency: "KRW" }; });
    return json({ ok: true, quotes });
  }
  if (url.includes("/api/pwa/pension/accounts")) {
    return json({ ok: true, accounts: [
      { account_id: "A-PEN-01", label: "개인연금", account_type: "PENSION_SAVINGS" },
      { account_id: "A-DC-01", label: "퇴직연금", account_type: "DC" },
    ] });
  }
  if (url.includes("/api/pwa/pension/A-PEN-01/snapshot/latest")) return json({ ok: true, snapshot: { total_value: 1 } });
  if (url.includes("/api/pwa/pension/A-DC-01/snapshot/latest")) return json({ ok: true, snapshot: null }); // DC 는 스냅샷 없음
  return json({ ok: false });
};

const H = await import("../lib/etfHoldings.js");
const L = await import("../lib/etfLive.js");
const O = await import("../lib/pensionOverlap.js");

// ── 1) A접두어 표기 정본 ──
chk("bareTicker('A133690') → '133690'", H.bareTicker("A133690") === "133690");
chk("bareTicker(' a133690 ') → '133690'", H.bareTicker(" a133690 ") === "133690");
chk("bareTicker('SCHD') 그대로", H.bareTicker("SCHD") === "SCHD");
chk("inferMarket('A133690') → kr", H.inferMarket("A133690") === "kr");
chk("inferMarket('133690','us') → kr (숫자코드는 국내)", H.inferMarket("133690", "us") === "kr");
chk("inferMarket('A133690','us') → kr", H.inferMarket("A133690", "us") === "kr");
chk("inferMarket('SCHD') → us", H.inferMarket("SCHD") === "us");
chk("inferMarket('SCHD','us') → us", H.inferMarket("SCHD", "us") === "us");

// ── 2) 레거시 레코드 정본화(값은 그대로, 표기만 교정) ──
const nh = H.normalizeHolding({ ticker: "A133690", market: "us", avgCcy: "USD", avgPrice: 9800, shares: 10, account: "퇴직연금" });
chk("정본화: ticker·시장·통화 교정", nh.ticker === "133690" && nh.market === "kr" && nh.avgCcy === "KRW");
chk("정본화: 수량·평단 숫자는 불변", nh.shares === 10 && nh.avgPrice === 9800);
chk("정본화: 계좌 유지", nh.account === "퇴직연금");

// ── 3) 매수 병합 — A표기 레거시와 6자리 신규가 '같은 종목'으로 합쳐진다(중복 레코드 금지) ──
store.set("onehub_etf_holdings", JSON.stringify([
  { id: "A133690-USD-퇴직연금--A", ticker: "A133690", market: "us", shares: 10, avgPrice: 10000, avgCcy: "USD", account: "퇴직연금", broker: "", trader: "A", ts: 1, updatedAt: 1 },
]));
H.buyEtf({ ticker: "133690", shares: 10, avgPrice: 11000, account: "퇴직연금", trader: "A" });
const afterBuy = JSON.parse(store.get("onehub_etf_holdings"));
chk("병합: 레코드 1건(중복 생성 없음)", afterBuy.length === 1);
chk("병합: 정본 티커·수량 20·평단 10,500·통화 KRW",
  afterBuy[0].ticker === "133690" && afterBuy[0].shares === 20 && afterBuy[0].avgPrice === 10500 && afterBuy[0].avgCcy === "KRW");

// ── 4) 연금 스냅샷이 있는 계좌만 '이중합산 제외' 대상 ──
const covered = await O.pensionSnapshotAccounts();
chk("스냅샷 있는 '개인연금'만 포함", covered.has("개인연금") && !covered.has("퇴직연금") && covered.size === 1);

// ── 5) ETF 합산 — 연금 스냅샷 계좌 보유는 빠지고, 없는 계좌 보유는 남는다 ──
store.set("onehub_etf_holdings", JSON.stringify([
  { id: "133690-KRW-퇴직연금-미래에셋-A", ticker: "133690", market: "kr", shares: 10, avgPrice: 10000, avgCcy: "KRW", account: "퇴직연금", broker: "미래에셋", trader: "A", ts: Date.now(), updatedAt: Date.now() },
  { id: "069500-KRW-일반--A", ticker: "069500", market: "kr", shares: 10, avgPrice: 29000, avgCcy: "KRW", account: "일반", broker: "", trader: "A", ts: Date.now(), updatedAt: Date.now() },
]));
const all = await L.fetchLiveEtfKrw("A");
chk("제외 없음: 퇴직연금+일반 전액 합산(420,000)", all.krw === 420000 && !all.skippedKrw);
const dedup = await L.fetchLiveEtfKrw("A", { excludeAccounts: new Set(["퇴직연금"]) });
chk("제외: 퇴직연금 몫(120,000)이 빠진 300,000", dedup.krw === 300000);
chk("제외: 뺀 금액·계좌를 숨기지 않고 보고", dedup.skippedKrw === 120000 && dedup.skippedPension.length === 1 && dedup.skippedPension[0].account === "퇴직연금");
chk("제외는 '평가 실패(partial)'가 아니다", dedup.partial === false);

// 기타 금융자산(펀드)도 같은 규칙
store.set("onehub_etf_other", JSON.stringify([
  { id: "o1", name: "디폴트옵션", account: "퇴직연금", valueKrw: 5000000, kind: "fund", trader: "A", ts: Date.now(), updatedAt: Date.now() },
]));
const withFund = await L.fetchLiveEtfKrw("A", { excludeAccounts: new Set(["퇴직연금"]) });
chk("펀드도 제외: 300,000 유지", withFund.krw === 300000);
chk("펀드 제외 금액 합산 보고(5,120,000)", withFund.skippedKrw === 5120000);
store.delete("onehub_etf_other");

// 합산 대상이 연금뿐이면 ETF 합계는 0 (백엔드 요약으로 되돌리지 않는다)
H.buyEtf({ ticker: "360750", shares: 1, avgPrice: 14000, account: "퇴직연금", broker: "미래에셋", trader: "B" });
const onlyPension = await L.fetchLiveEtfKrw("B", { excludeAccounts: new Set(["퇴직연금"]) });
chk("연금 보유뿐 → ETF 합계 0·live", onlyPension.krw === 0 && onlyPension.live === true);

// ── 6) 스냅샷 계좌가 없으면 아무것도 빼지 않는다(금액 사라짐 방지) ──
const noneCovered = await L.fetchLiveEtfKrw("A", { excludeAccounts: new Set() });
chk("제외 계좌 없음 → 전액 합산", noneCovered.krw === 420000 && !noneCovered.skippedKrw);

console.log(`\n${P} passed, ${F} failed`);
process.exit(F ? 1 : 0);
