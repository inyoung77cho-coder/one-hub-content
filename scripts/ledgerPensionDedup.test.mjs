// [2026-11-29] 원장(lib/ledger) 이중합산 차단 통합 검증 — 총자산·운용자산이 연금 보유를 한 번만 센다.
// 실행: node --import ./scripts/extless-loader.mjs scripts/ledgerPensionDedup.test.mjs
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = new EventTarget();

// 자산: 일반 069500 1만주×30,000원 = 3.0억 / 퇴직연금 133690 1,000주×12,000원 = 0.12억 / 현금 0.5억
store.set("onehub_etf_holdings", JSON.stringify([
  { id: "069500-KRW-일반--A", ticker: "069500", market: "kr", shares: 10000, avgPrice: 29000, avgCcy: "KRW", account: "일반", broker: "", trader: "A", ts: 1, updatedAt: 1 },
  { id: "133690-KRW-퇴직연금-미래에셋-A", ticker: "133690", market: "kr", shares: 1000, avgPrice: 10000, avgCcy: "KRW", account: "퇴직연금", broker: "미래에셋", trader: "A", ts: 1, updatedAt: 1 },
]));
store.set("onehub_onboard_assets", JSON.stringify({ cash_uk: 0.5 }));

const PRICES = { "069500": 30000, "133690": 12000 };
const PENSION_TOTAL = 548000000; // 5.48억
let pensionHasSnapshot = true;   // 두 계좌 모두 스냅샷 있는 상태로 시작
const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
globalThis.fetch = async (u) => {
  const url = String(u);
  if (url.includes("/api/assets/total")) return json({ ok: true, breakdown: { stock: 0, etf: 0, realty: 0, cash: 0 } });
  if (url.includes("/api/pwa-dashboard")) return json({ ok: true, balance: { positions: [], total_asset: 0 } });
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
  if (url.includes("/snapshot/latest")) return json({ ok: true, snapshot: pensionHasSnapshot ? { total_value: 1 } : null });
  if (url.includes("/api/pwa/pension/household/HH-A/summary")) {
    return pensionHasSnapshot ? json({ ok: true, total_value: PENSION_TOTAL }) : json({ ok: false, error: "가구 계좌/스냅샷 없음" });
  }
  return json({ ok: false });
};

const { getLedger } = await import("../lib/ledger.js");
const { clearQuoteCache } = await import("../lib/quoteCache.js");

// ── 1) 스냅샷 있음 — ETF에서 퇴직연금 몫을 빼고 연금으로 한 번만 센다 ──
const L = await getLedger("A", { awaitSync: false });
const b = L.breakdown || {};
chk(`ETF 합계 = 일반 몫만(3.0억) — 실제 ${b.etf_uk}`, b.etf_uk === 3);
chk(`뺀 금액을 breakdown 에 드러냄(0.12억) — 실제 ${b.etf_ex_pension_uk}`, b.etf_ex_pension_uk === 0.12);
chk(`연금(5.48억) — 실제 ${b.pension_uk}`, b.pension_uk === 5.48);
chk(`총자산 3.5억(3.0+0.5) — 실제 ${L.total_uk}`, L.total_uk === 3.5);
chk(`운용자산 8.98억(3.5+5.48) — 실제 ${b.operating_uk}`, b.operating_uk === 8.98);
const w = (L.warnings || []).find((x) => x.code === "ETF_IN_PENSION_DEDUP");
chk("경고 ETF_IN_PENSION_DEDUP 있음", !!w);
chk("경고는 '누락'이 아니라 설명(excluded_from_totals=false)", w && w.excluded_from_totals === false);
chk("경고 문구에 계좌·금액", w && w.message.includes("퇴직연금") && w.message.includes("1,200만원"));
chk("ETF = 일반(3.0) + 제외분(0.12) = 3.12 — 보유 전액이 한쪽에만 있다", Math.abs(b.etf_uk + b.etf_ex_pension_uk - 3.12) < 1e-9);

// ── 2) 연금 스냅샷이 없을 때 — 빼지 않는다(금액 사라짐 방지) ──
pensionHasSnapshot = false;
clearQuoteCache();
const L2 = await getLedger("A", { awaitSync: false });
const b2 = L2.breakdown || {};
chk(`스냅샷 없음 → ETF 합계 3.12억 — 실제 ${b2.etf_uk}`, b2.etf_uk === 3.12);
chk("스냅샷 없음 → 뺀 금액 없음", b2.etf_ex_pension_uk == null);
chk("스냅샷 없음 → 연금 없음(경고 없이 none)", b2.pension_uk == null && L2.sources.pension === "none");
chk(`총자산 3.62억 — 실제 ${L2.total_uk}`, L2.total_uk === 3.62);
chk("연금 보유가 총자산에서 사라지지 않았다", L2.total_uk > L.total_uk);

// ── 3) 추세 델타 — 기준이 바뀐 첫날은 '손실'로 말하지 않는다 ──
const AH = await import("../lib/assetHistory.js");
store.set("onehub_asset_history_A", JSON.stringify([
  { date: "2026-11-27", total: 3.62, etf: 3.12, operating: 9.1, pension: 5.48, cash: 0.5, opdef: 3 }, // 제거 전 기준
  { date: "2026-11-28", total: 3.5, etf: 3.0, operating: 8.98, pension: 5.48, cash: 0.5, opdef: 3, dedup: 1 }, // 제거 적용
]));
const dlt = AH.getDelta("A");
chk("기준이 바뀐 첫날: 총자산·ETF 델타 없음(거짓 급락 금지)", dlt && dlt.total == null && dlt.etf == null);
chk("현금처럼 기준과 무관한 항목은 델타 유지(0)", dlt && dlt.cash === 0);
store.set("onehub_asset_history_A", JSON.stringify([
  { date: "2026-11-28", total: 3.5, etf: 3.0, operating: 8.98, pension: 5.48, opdef: 3, dedup: 1 },
  { date: "2026-11-29", total: 3.55, etf: 3.05, operating: 9.03, pension: 5.48, opdef: 3, dedup: 1 },
]));
const dlt2 = AH.getDelta("A");
chk("다음 날(양쪽 모두 적용): 델타 정상 계산", dlt2 && Math.abs(dlt2.total - 0.05) < 1e-9 && Math.abs(dlt2.etf - 0.05) < 1e-9);

console.log(`\n${P} passed, ${F} failed`);
process.exit(F ? 1 : 0);
