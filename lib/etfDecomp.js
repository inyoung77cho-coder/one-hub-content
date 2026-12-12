// lib/etfDecomp.js — [S59/자산] ETF 화면(/pwa/etf)의 총손익·수익분해를 한 기준으로 계산한다.
//   예전에는 상단 큰 숫자만 실시간 종가·환율이고 분해·결론·점수·종목행은 서버 스냅샷이라
//   같은 화면에 총손익이 두 개였다(12-08 실측 괴리 1,031만 원). 이제 화면은 이 결과만 읽는다.
//
//   ★순수 함수다. 원장(lib/ledger.js)·네트워크·저장소에 접근하지 않는다.
//   ★취득원화는 서버 krw_cost 를 그대로 쓴다(다시 계산하면 반올림 차이로 또 다른 총손익이 생긴다).
//   ★취득환율이 없으면 자체수익·환차·손익을 만들지 않는다(null). 오늘 환율 대입 금지.
//
// 입력
//   positions : /api/pwa/etf/report 의 positions (avg_price·qty·krw_cost·cur_price·cur_fx·mode·currency)
//   quotes    : { TICKER: { price, currency, date } }  실측 종가
//   fxRate    : 오늘 USD/KRW (없으면 null)
// 반환
//   source : "live"     실측 종가가 하나 이상 있다(없는 종목만 서버 종가 × 같은 환율)
//            "snapshot" 실측 종가가 하나도 없다 → 전부 서버 종가·서버 환율
//   rows   : { TICKER: { priceSource, price, qty, valueKrw, costKrw, pnlKrw, self, fx, cross, total } }  (비율은 %)
//   sum    : { valueKrw, costKrw, pnlKrw, self, fx, cross, total, noCostValueKrw, noCostCount }
//            valueKrw 는 취득원화를 아는 종목만. 모르는 종목의 평가액은 noCostValueKrw 로 따로 준다.
//   dates  : 실측 종가 날짜 { from, to } · stalePrice : 실측 종가가 없어 서버 종가를 쓴 티커

const pos = (v) => { const n = Number(v); return v != null && Number.isFinite(n) && n > 0 ? n : null; };
const key = (t) => String(t || "").toUpperCase();
const ccyOf = (p) => (key(p.currency || "USD") === "KRW" ? "KRW" : "USD");

// 이 종목에 쓸 수 있는 실측 종가인가 — 통화가 다르면 다른 상품의 시세일 수 있으므로 쓰지 않는다.
function usableQuote(p, quotes, fxRate) {
  const q = quotes?.[p.ticker] || quotes?.[key(p.ticker)];
  if (!q || !pos(q.price) || key(q.currency) !== ccyOf(p)) return null;
  if (ccyOf(p) === "USD" && !pos(fxRate)) return null;
  return q;
}

export function decomp({ positions, quotes, fxRate }) {
  const list = (positions || []).filter((p) => p && !p.error && p.ticker);
  const live = list.some((p) => usableQuote(p, quotes, fxRate));
  const rows = {};
  const stalePrice = [];
  const dates = [];
  const acc = { value: 0, cost: 0, self: 0, fx: 0, cross: 0, n: 0 };
  let noCostValueKrw = 0, noCostCount = 0;

  for (const p of list) {
    const isKrw = ccyOf(p) === "KRW";
    const q = live ? usableQuote(p, quotes, fxRate) : null;
    const price = q ? pos(q.price) : pos(p.cur_price);
    // 한 화면에는 환율도 하나 — 실시간이면 오늘 환율, 스냅샷이면 서버 환율.
    const curFx = isKrw ? 1 : live ? (pos(fxRate) ?? pos(p.cur_fx)) : (pos(p.cur_fx) ?? pos(fxRate));
    const qty = pos(p.qty), avg = pos(p.avg_price);
    if (q) { if (q.date) dates.push(q.date); } else if (live) stalePrice.push(p.ticker);

    const row = { priceSource: q ? "live" : "server", price, qty, valueKrw: null, costKrw: null, pnlKrw: null, self: null, fx: null, cross: null, total: null };
    rows[key(p.ticker)] = row;
    if (!price || !qty || !curFx) continue;
    row.valueKrw = qty * price * curFx;

    const cost = p.mode === "full" ? pos(p.krw_cost) : null; // usd_only = 취득환율 미입력
    if (!cost || !avg) { noCostValueKrw += row.valueKrw; noCostCount += 1; continue; }
    const buyFx = cost / (avg * qty); // 저장된 취득원화에서 되돌린 취득환율(매수 기록이 여러 건이면 가중평균)
    const self = (price - avg) * qty * buyFx;
    const fx = avg * qty * (curFx - buyFx);
    const pnl = row.valueKrw - cost;
    const cross = pnl - self - fx;
    Object.assign(row, { costKrw: cost, pnlKrw: pnl, self: (100 * self) / cost, fx: (100 * fx) / cost, cross: (100 * cross) / cost, total: (100 * pnl) / cost });
    acc.value += row.valueKrw; acc.cost += cost; acc.self += self; acc.fx += fx; acc.cross += cross; acc.n += 1;
  }

  const share = (x) => (acc.cost > 0 ? (100 * x) / acc.cost : null);
  dates.sort();
  return {
    source: live ? "live" : "snapshot",
    rows,
    sum: {
      valueKrw: acc.n ? acc.value : null, costKrw: acc.n ? acc.cost : null, pnlKrw: acc.n ? acc.value - acc.cost : null,
      self: share(acc.self), fx: share(acc.fx), cross: share(acc.cross), total: share(acc.value - acc.cost),
      noCostValueKrw, noCostCount,
    },
    dates: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    stalePrice,
  };
}
