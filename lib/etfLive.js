// [D1] ETF 페이지와 동일한 로직으로 '실시간 ETF 평가액(원)'을 계산하는 공용 헬퍼.
//   대시보드가 ETF 페이지 방문 여부와 무관하게 항상 최신 ETF 금액을 반영하도록 한다.
//   구성: 백엔드 등록 포지션(수량×실측종가) + 내 보유(localStorage) 합. 실측 시세가 하나도
//   없으면 백엔드 평가액(value_krw)으로 폴백한다(= etf.js 히어로와 동일 규칙).
import { getHoldings, inferMarket, getOtherAssets, saneEtfAvg, normalizeAccount } from "./etfHoldings";
import { guardPrice } from "./priceGuard"; // [S24-3] 직전 정상가 대비 급변 차단(시세 온전성)
import { cachedJson } from "./quoteCache"; // [S20-1] 30초 캐시 + 동시요청 중복제거
import { recordQuoteSnap } from "./quoteBasis"; // [A4/12-04] 시세 스냅샷 source·asOf

export async function fetchLiveEtfKrw(trader = "A", { excludeAccounts = null } = {}) {
  // 1) 백엔드 리포트(등록 포지션 + 평가/원가 폴백)
  const report = await cachedJson(`/api/pwa/etf/report?trader=${trader}`);
  const positions = (report?.positions || []).filter((p) => !p.error);
  const summary = report?.summary || null;
  // 2) 내 보유(localStorage)
  const holdings = getHoldings(trader);
  // [2026-08-23] 티커 없는 펀드·디폴트옵션 등(기타 금융자산) — 별도 버킷이라 이중계상 위험 없음.
  const otherAssets = getOtherAssets(trader);
  // [이중계상 차단 2026-11-29] excludeAccounts = '증권사 스냅샷이 있는 연금 계좌'.
  //   그 계좌로 직접 입력한 ETF·기금 보유는 스냅샷 평가액(=원장 pension_uk)에 이미 들어 있다.
  //   여기서 또 더하면 총자산·운용자산이 그만큼 부푼다(실측: 퇴직연금 직접입력 4종목 2.02억).
  //   ★스냅샷이 '없는' 연금 계좌의 직접입력은 그대로 합산한다(빼면 금액이 사라진다 — lib/pensionOverlap).
  const skip = excludeAccounts instanceof Set ? excludeAccounts : new Set(excludeAccounts || []);
  const isSkipped = (account) => skip.size > 0 && skip.has(normalizeAccount(account || "일반"));
  const skippedPension = []; // 합산에서 뺐지만 목록에서 사라지지 않는 금액(원)
  const keptOther = otherAssets.filter((o) => !isSkipped(o.account));
  const otherSum = keptOther.reduce((s, o) => s + (Number(o.valueKrw) || 0), 0);
  if (!positions.length && !holdings.length && !otherAssets.length) {
    return { krw: summary?.value_krw ?? null, live: false };
  }
  // 3) 오늘 환율
  const fx = await cachedJson(`/api/fx/usdkrw`);
  const fxRate = fx?.ok ? fx.rate : (report?.as_of?.fx || null);
  // 4) 티커별 실측 종가(공개 소스) — [S20-1] 시장별 배치 1회 + 캐시. 배치 실패 시 개별 폴백.
  const tickers = [...new Set([
    ...positions.map((p) => p.ticker),
    ...holdings.map((h) => h.ticker),
  ].filter(Boolean))];
  const quotes = {};
  const byMkt = {};
  tickers.forEach((tk) => {
    const ref = positions.find((p) => p.ticker === tk) || holdings.find((h) => h.ticker === tk);
    const mkt = inferMarket(tk, ref?.market);
    (byMkt[mkt] = byMkt[mkt] || []).push(tk);
  });
  await Promise.all(Object.entries(byMkt).map(async ([mkt, tks]) => {
    const d = await cachedJson(`/api/etf/quote?tickers=${encodeURIComponent(tks.join(","))}&market=${mkt}`);
    if (d?.ok && d.quotes) {
      tks.forEach((tk) => {
        const raw = d.quotes[String(tk).toUpperCase()] || d.quotes[tk];
        if (raw && Number(raw.price) > 0) quotes[tk] = { price: raw.price, currency: raw.currency, date: raw.date, source: raw.source || null, asOf: raw.asOf || null };
      });
      // [S21-7] 배치에서 빠진 종목만 개별 재조회(부분 실패 방지).
      const miss = tks.filter((tk) => !quotes[tk]);
      if (miss.length) await Promise.all(miss.map(async (tk) => {
        const one = await cachedJson(`/api/etf/quote?ticker=${encodeURIComponent(tk)}&market=${mkt}`);
        if (one?.ok) quotes[tk] = { price: one.price, currency: one.currency, date: one.date, source: one.source || null, asOf: one.asOf || null };
      }));
    } else {
      // 폴백: 배치 자체 실패 시 전체 개별 조회
      await Promise.all(tks.map(async (tk) => {
        const one = await cachedJson(`/api/etf/quote?ticker=${encodeURIComponent(tk)}&market=${mkt}`);
        if (one?.ok) quotes[tk] = { price: one.price, currency: one.currency, date: one.date, source: one.source || null, asOf: one.asOf || null };
      }));
    }
  }));
  // [A4/12-04] 시세 스냅샷에 source·asOf 를 남긴다(시세 기준 불일치 재발 시 소스 교체 시점 추적). 평가·합산 규칙은 불변.
  Object.entries(byMkt).forEach(([mkt, tks]) => tks.forEach((tk) => { try { recordQuoteSnap(tk, mkt, quotes[tk]); } catch (e) {} }));
  const quoteMeta = {}; Object.entries(quotes).forEach(([tk, q]) => { quoteMeta[tk] = { source: q.source || null, asOf: q.asOf || null }; });
  const toKrw = (v, ccy) => (ccy === "KRW" ? v : fxRate ? v * fxRate : null);
  // 5) 실시간 합산 = (수량 아는 등록 포지션) + (내 보유) + (기타 금융자산, 평가금액 수동값)
  //   [S22-1] 내 보유 중 평단이 현재가와 10배 이상 어긋난 종목은 레코드가 오염됐을 수 있어
  //     (수량 자릿수 오류가 겹치면 평가액이 폭주) 확인 전까지 합산에서 제외하고 excluded 로 알린다.
  let sum = otherSum, any = otherSum > 0;
  const excluded = [];
  const suspect = []; // [S24-3] 직전 정상가 대비 급변(시세 문제) — 합산 제외
  const byTicker = {}; // [S49] 합산에 실제로 들어간 종목별 원화 평가액(추가 필드 — 합계·규칙 불변). lib/decompose.js 가 금액 가중에 쓴다.
  const missing = []; // [S37-2] 시세를 못 받아 합산에서 빠진 종목(예전엔 흔적 없이 사라져 총자산이 과소표시됐음)
  positions.forEach((p) => {
    const qty = p.qty ?? p.shares ?? p.quantity ?? null;
    if (!(qty > 0)) return;                    // 평가 대상 아님(수량 없음) → 누락 아님
    const q = quotes[p.ticker];
    if (q?.price == null) { missing.push({ ticker: p.ticker }); return; } // [S37-2] 시세 못 받음
    const g = guardPrice(p.ticker, q.price);
    if (g.suspect) { suspect.push({ ticker: p.ticker, incoming: g.incoming, last: g.last }); return; }
    const px = toKrw(q.price, q.currency);
    if (px == null) { missing.push({ ticker: p.ticker }); return; }       // [S37-2] 환율 없어 원화 환산 불가
    sum += qty * px; any = true;
    byTicker[p.ticker] = (byTicker[p.ticker] || 0) + qty * px; // [S49]
  });
  holdings.forEach((h) => {
    const q = quotes[h.ticker];
    if (q?.price == null) { missing.push({ id: h.id, ticker: h.ticker }); return; } // [S37-2] 시세 못 받음
    const g = guardPrice(h.ticker, q.price);
    if (g.suspect) { suspect.push({ id: h.id, ticker: h.ticker, incoming: g.incoming, last: g.last }); return; }
    const curKrw = toKrw(q.price, q.currency);
    if (curKrw == null) { missing.push({ id: h.id, ticker: h.ticker }); return; }   // [S37-2] 환율 없어 환산 불가
    if (!saneEtfAvg(h, curKrw, fxRate)) {
      excluded.push({ id: h.id, ticker: h.ticker, avgPrice: Number(h.avgPrice), avgCcy: h.avgCcy, shares: h.shares, account: h.account });
      return;
    }
    // [이중계상 차단] 연금 스냅샷에 이미 포함된 계좌의 보유 — 평가액은 알지만 ETF 합계에는 넣지 않는다.
    if (isSkipped(h.account)) { skippedPension.push({ id: h.id, ticker: h.ticker, account: normalizeAccount(h.account || "일반"), valueKrw: curKrw * h.shares }); return; }
    sum += curKrw * h.shares; any = true;
    byTicker[h.ticker] = (byTicker[h.ticker] || 0) + curKrw * h.shares; // [S49]
  });
  // 기타 금융자산(펀드·디폴트옵션) 중 연금 스냅샷에 포함된 것도 같은 규칙으로 뺀다.
  otherAssets.filter((o) => isSkipped(o.account)).forEach((o) => {
    skippedPension.push({ id: o.id, ticker: o.name, account: normalizeAccount(o.account || "일반"), valueKrw: Number(o.valueKrw) || 0 });
  });
  const skippedKrw = skippedPension.reduce((s, x) => s + (Number(x.valueKrw) || 0), 0);
  // [C-1 2026-09-26] 평가 상태 계약을 명확히 한다. ★partial=false 를 '모든 보유 평가 완료'와 동일시하지 말 것 —
  //   시세 못받음(missing)·평단 오염 제외(excluded)·시세 급변 의심(suspect)은 서로 다른 사유이며,
  //   partial 은 그중 'missing'만 반영한다. '전부 신뢰값으로 합산됐는가'는 fully_evaluated 로 판정한다.
  //   source: 평가 기준 — live(실측 종가) / backend_summary(백엔드 요약 폴백·라이브 아님) / none.
  const fully_evaluated = missing.length === 0 && excluded.length === 0 && suspect.length === 0;
  // [S37-2] 일부만 실패해도 live:true 유지하되 partial:true 를 함께 낸다(부분 실패를 전체 실패로 바꾸지 않음).
  // [이중계상 차단] 합산에서 뺀 연금 보유는 '실패'가 아니라 '다른 곳에서 이미 센 금액'이다 — partial 에 넣지 않고
  //   skippedPension/skippedKrw 로 따로 실어 화면이 이유를 설명할 수 있게 한다.
  if (any) return { krw: sum, live: true, source: "live", partial: missing.length > 0, fully_evaluated, missing, excluded, suspect, byTicker, skippedPension, skippedKrw, quoteMeta };
  // 합산 대상이 연금 보유뿐이었던 경우(등록 포지션 0) — ETF 합계는 0이 맞다. 백엔드 요약으로 되돌리면
  //   방금 뺀 연금 보유가 다시 들어온다.
  if (skippedPension.length && !positions.length) return { krw: sum, live: true, source: "live", partial: missing.length > 0, fully_evaluated, missing, excluded, suspect, byTicker, skippedPension, skippedKrw, quoteMeta };
  // 폴백: 실측 시세를 하나도 못 얻어 백엔드 요약값 사용 → 라이브 아님·완전평가 단정 못함(fully_evaluated=false).
  if (summary?.value_krw != null) return { krw: summary.value_krw, live: false, source: "backend_summary", partial: false, fully_evaluated: false, missing, excluded, suspect, skippedPension, skippedKrw };
  return { krw: null, live: false, source: "none", partial: false, fully_evaluated: false, missing, excluded, suspect, skippedPension, skippedKrw };
}
