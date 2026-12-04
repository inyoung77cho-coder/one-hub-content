// [N1] 자산 원장 — 앱 전체에서 자산 합계를 내는 '유일한' 함수.
//   불변 계약: 어느 화면에서 보든 총자산은 이 함수가 낸 하나의 값이다.
//              어떤 페이지도 자산을 직접 더하지 않는다(표시만 한다).
//
// 소스와 채택 규칙 (자산군마다 '하나'만 채택 — 덧셈은 총액 계산 1회뿐):
//   주식   : 백엔드(KIS 계좌) + 직접입력 리스트(onehub_stock_holdings)
//            └ 서로 다른 계좌라 합산이 정당. 단 같은 종목코드가 양쪽에 있으면 직접입력 제외(중복).
//            └ 리스트가 비었으면 온보딩 추정치(onboard.stock_uk)를 폴백으로 사용.
//   ETF    : lib/etfLive.fetchLiveEtfKrw = 백엔드 등록 포지션(수량×실측종가) + 직접입력 보유 + 환율.
//            └ '대체'다. 여기에 무엇도 더하지 않는다(과거 10.34억 = 5.15 + 5.19 이중합산의 원인).
//            └ [2026-11-29] 단, 연금 스냅샷이 있는 계좌의 직접입력 보유는 ETF 합산에서 제외한다 — 그 금액은
//              이미 pension_uk(서버 연금 스냅샷)에 있어 둘 다 세면 이중계상이다. 제외한 금액은
//              breakdown.etf_ex_pension_uk 와 경고(ETF_IN_PENSION_DEDUP)로 드러낸다.
//            └ onboard.etf_uk 미러는 더 이상 읽지도 쓰지도 않는다.
//   부동산 : 백엔드 평가 우선, 없으면 사용자 입력(onboard.realestate_uk).
//   현금   : 사용자 입력 우선(onboard.cash_uk), 없으면 백엔드 예수금.
//
// 반환: { ok, as_of, total_uk, breakdown{stock_uk,etf_uk,realestate_uk,cash_uk},
//         realty_state, sources{...}, warnings[...] }
import { hasLocalAssets, waitForSync as waitForSyncShared } from "./syncManager"; // [S57-1] 대기 로직은 syncManager 공통 함수(동작 동일)
import { getStockHoldings } from "./stockHoldings";
import { fetchLiveEtfKrw } from "./etfLive";
import { pensionSnapshotAccounts } from "./pensionOverlap"; // [이중계상 차단] 스냅샷이 있는 연금 계좌 판정
import { fetchStockQuotes, holdingValueKrw } from "./stockLive";
import { cachedJson } from "./quoteCache"; // [S20-1] getLedger가 한 화면에서 2회 불려도 동일 GET은 1회만
import { getDebtUk } from "./debt"; // [W1/자산] 부채(순자산 전용) — total_uk 불변

const round2 = (v) => Math.round(Number(v) * 100) / 100;
const uk = (won) => (won == null ? null : round2(Number(won) / 1e8));

function readOnboard() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem("onehub_onboard_assets") || "null"); } catch { return null; }
}

// 직접입력 주식 1건 평가액(원). 해외(USD)는 환율 없이 환산 불가 → 제외(경고로 표면화).
const stockWon = (h) => (h.ccy === "USD" ? null : Number(h.avgPrice) * Number(h.shares));
// 평단 온전성: 원 단위 정수 · 0 초과 · 300만원 이하(국내주식 현실 범위) — 위반 시 총자산에서 제외.
//   [N6] 단, 사용자가 "이 값이 맞습니다"로 확인(verified)했으면 포함한다.
//        범위 규칙은 사람의 확인보다 위에 있지 않다 — 실제로 비싼 종목일 수 있고, 판단은 사람 몫이다.
const saneAvg = (h) => {
  if (h.verified === true) return true;
  const p = Number(h.avgPrice);
  return Number.isFinite(p) && p > 0 && Number.isInteger(p) && p <= 3000000;
};

// [S20-1] 멱등 GET은 quoteCache 로 30초 캐시·동시요청 중복제거(한 틱에 여러 번 불려도 1회).
const getJson = (url) => cachedJson(url);

// [S19-1] 기기 동기화가 끝나기 전에 원장을 확정하지 않는다.
//   _app.js 의 initSync 는 비동기라, 페이지의 getLedger 와 경주한다. 로컬이 비어 있는 첫 로그인에서
//   원장이 먼저 이기면 onboard 값(부동산·현금)이 통째로 빠진 총자산이 화면에 박힌다.
//   기다리는 경우는 딱 하나 — '아직 pending 이고 로컬에도 아무것도 없을 때'. 재방문은 즉시 진행한다.
//   [S57-1] 대기 본체는 syncManager.waitForSync(SYNC_WAIT_MS 3500) 로 옮겼다 — 첫 진입 온보딩 판정도 같은 규칙을 쓴다.
function waitForSync() {
  return waitForSyncShared(() => hasLocalAssets());
}

export async function getLedger(trader = "A", opts = {}) {
  const sources = {};
  const warnings = [];

  // ── 0) [S19-1] 동기화 대기. awaitSync:false 로 명시적으로 끌 수 있다(주기 재조회 등).
  const sync_state = opts.awaitSync === false ? "skipped" : await waitForSync();
  if (sync_state === "pending") warnings.push({
    code: "SYNC_PENDING", name: null,
    message: "다른 기기에서 입력한 자산을 아직 불러오는 중입니다 — 총자산이 실제보다 적을 수 있습니다",
    excluded_from_totals: true,
  });

  // ── 1) 백엔드 원장 — 소스가 둘이고 '단위가 다르다'. 여기서 억(uk)으로 정규화해 한 모양으로 만든다.
  //   1차 /api/assets/total (원 단위): S1.1 계약 엔드포인트.
  //        ★ 이 라우트는 백엔드에 구현된 적이 없다(engine_status_api.py 라우트 24개 중 'assets' 0건, 실측 404).
  //          즉 '죽은' 게 아니라 '없는' 것이다. 살아나면 자동으로 1차가 우선된다.
  //   2차 /api/realestate/v2/total-asset (이미 억 단위): 실제로 살아서 KIS 주식·ETF를 주는 소스.
  //        ★ 구 lib/assetsTotal 은 이 폴백을 갖고 있었는데 원장(N1) 이관 때 내가 빠뜨렸다.
  //          그 결과 KIS 주식 0.09억이 총자산에서 조용히 사라졌다(실측으로 발각).
  const d = await getJson(`/api/assets/total?trader=${trader}`);
  let beUk = null;
  if (d?.ok && d.breakdown) {
    const b = d.breakdown;
    beUk = { stock: uk(b.stock), etf: uk(b.etf), realty: uk(b.realty), cash: uk(b.cash) };
    sources.backend = "assets/total";
  } else {
    const d2 = await getJson(`/api/realestate/v2/total-asset?trader_id=${trader}`);
    const b2 = d2?.breakdown;
    if (b2) {
      const n = (v) => (v == null ? null : round2(Number(v))); // 이미 억 단위 — 다시 나누지 않는다
      beUk = { stock: n(b2.stock_uk), etf: n(b2.etf_uk), realty: n(b2.realestate_uk), cash: n(b2.cash_uk) };
      sources.backend = "realestate/v2/total-asset";
    }
  }
  const beDown = !beUk;
  if (beDown) sources.backend = "none";

  // ── 2) KIS 보유 종목코드(중복 판정용). 못 구하면 중복 판정만 생략.
  const kisCodes = new Set();
  const dash = await getJson(`/api/pwa-dashboard?trader=${trader}`);
  let pos = dash?.balance?.positions;
  if (typeof pos === "string") { try { pos = JSON.parse(pos); } catch { pos = null; } }
  (Array.isArray(pos) ? pos : []).forEach((p) => { if (p?.code) kisCodes.add(String(p.code).toUpperCase()); });
  // [PWA 절삭 수정] dash.balance.total_asset 은 KIS tot_evlu_amt 를 그대로 int() 한 원 단위
  // 정수(auto_trade/main.py:2869) — beUk.stock 은 이 값을 억 단위로 반올림(round2, 백만원
  // 단위 손실)해 만든 값이라, 화면에 "원 단위 정확히" 쓰려면 반올림 전의 이 값을 따로 든다.
  const beStockWon = dash?.balance?.total_asset != null ? Number(dash.balance.total_asset) : null;

  // ── 3) 직접입력 주식 — 중복/이상치 분리
  //   [버그 수정] 종목코드만으로 "KIS와 중복"이라 보고 직접입력분을 총자산에서 제외해왔다.
  //   그런데 같은 종목(예: 삼성전자)을 KIS 연동 계좌와 전혀 다른 증권사(미래에셋 등) 계좌에
  //   각각 보유하는 건 흔하고 정당한 경우다 — 코드만 보면 "실수로 두 번 입력"과 구분이 안 된다.
  //   사용자가 STOCK_BROKERS 중 "한국투자"(KIS의 정식 명칭)나 미지정("기타")을 고른 경우만
  //   같은 계좌를 실수로 또 입력했을 가능성으로 보고 제외하고, 그 외 증권사를 명시적으로
  //   고른 경우는 사용자가 이미 "이건 다른 계좌"라고 밝힌 것이므로 정상적으로 합산한다.
  const AMBIGUOUS_BROKERS = ["한국투자", "기타", "", null, undefined];
  const isAmbiguousBroker = (h) => AMBIGUOUS_BROKERS.includes(h.broker);
  const isKisDup = (h) => h.code && kisCodes.has(String(h.code).toUpperCase()) && isAmbiguousBroker(h);
  const onb = readOnboard() || {};
  const all = getStockHoldings(trader) || [];
  const dup = all.filter(isKisDup);
  const rest = all.filter((h) => !isKisDup(h));
  const bad = rest.filter((h) => !saneAvg(h) && h.ccy !== "USD");
  const good = rest.filter((h) => saneAvg(h) || h.ccy === "USD");

  dup.forEach((h) => warnings.push({
    code: "DUPLICATE_WITH_KIS", name: h.name,
    message: `${h.name}은 증권사 연동에도 있어 합산에서 제외했습니다`, excluded_from_totals: true,
  }));
  // [N6] 평단 오염은 '합산에 쓰이는지'와 무관하게 물어야 한다.
  //   KIS 중복(dup)으로 합산에서 빠진 종목도 평단은 목록·수익률에 그대로 보인다.
  //   dup 을 먼저 걸러 rest 만 검사하면, 중복 종목의 오염 평단은 영원히 질문받지 못한다(실측으로 발견).
  const badAll = all.filter((h) => !saneAvg(h) && h.ccy !== "USD");
  badAll.forEach((h) => {
    const isDup = isKisDup(h);
    warnings.push({
      code: "AVG_PRICE_OUT_OF_RANGE", source: "stock", name: h.name,
      // id·평단을 함께 실어 UI가 '확인/수정'을 물어볼 수 있게 한다(앱이 임의로 고치지 않는다).
      id: h.id, avgPrice: Number(h.avgPrice), shares: Number(h.shares), dup_with_kis: !!isDup,
      message: isDup
        ? `${h.name} 평단(${Number(h.avgPrice).toLocaleString()}원)이 정상 범위를 벗어납니다. 증권사 연동에도 있어 총자산 합산에는 쓰지 않지만, 목록에는 이 값이 그대로 보입니다`
        : `${h.name} 평단(${Number(h.avgPrice).toLocaleString()}원)이 정상 범위를 벗어나 총자산에서 제외했습니다`,
      excluded_from_totals: true,
    });
  });

  // [라이브 평가] 직접입력 주식을 '현재가'로 재평가 → 접속 시마다 자동 갱신(스냅샷 아님).
  //   국내·해외 공통(/api/etf/quote), 해외는 fx로 원화 환산. 라이브 실패 시 저장 평단으로 폴백.
  const { quotes: stQuotes, fxRate: stFx } = await fetchStockQuotes(good);
  let manualWon = 0, manualAny = false, fxSkipped = 0;
  good.forEach((h) => {
    const { won } = holdingValueKrw(h, stQuotes[h.id], stFx);
    if (won == null) { fxSkipped += 1; return; } // 해외 + 라이브·환율 모두 없음
    manualWon += won; manualAny = true;
  });
  if (fxSkipped > 0) warnings.push({
    code: "FX_UNAVAILABLE", name: null,
    message: `해외 주식 ${fxSkipped}건은 현재가·환율 정보가 없어 총자산에서 제외했습니다`, excluded_from_totals: true,
  });

  // [N1] 백엔드 소스가 '둘 다' 없을 때만 경고한다 — 2차가 살아 있으면 KIS 값은 들어온다.
  if (beDown) warnings.push({
    code: "BACKEND_UNAVAILABLE", name: null,
    message: "증권사 연동 자산을 불러오지 못했습니다 — 총자산이 실제보다 적을 수 있습니다",
    excluded_from_totals: true,
  });

  // ── 4) 자산군별 '채택' — beUk 는 위에서 이미 억으로 정규화됐다(여기서 uk() 재적용 금지 = 1억분의 1 사고).
  const beStock = beUk?.stock ?? null;
  const manualUk = manualAny ? uk(manualWon) : null;
  const estStock = onb.stock_uk != null ? Number(onb.stock_uk) : null;
  const manualPart = manualUk != null ? manualUk : (all.length === 0 ? estStock : null);
  const stock_uk = beStock == null && manualPart == null ? null : round2((beStock || 0) + (manualPart || 0));
  // [PWA 절삭 수정] stock_uk(억, 2자리)와 별개로 화면 큰 숫자용 정확한 원 단위 합계.
  //   beStockWon 이 있으면(백엔드 정상 응답) 그걸 쓰고, 없으면 beStock(이미 반올림된 억)을
  //   원으로 환산해 기존과 동일한 근사치로 자연히 폴백한다. 온보딩 추정치(estStock)뿐인
  //   경우는 애초에 추정값이라 "정확한 원"이 없으므로 다루지 않는다(화면이 stock_uk*1e8
  //   근사 표기로 폴백 — 지금까지의 동작 그대로).
  const stock_won = beStockWon == null && !manualAny ? null
    : Math.round((beStockWon != null ? beStockWon : (beStock || 0) * 1e8) + (manualAny ? manualWon : 0));
  sources.stock = manualUk != null ? (beStock != null ? "backend+manual" : "manual")
    : beStock != null ? "backend" : manualPart != null ? "onboard(estimate)" : "none";

  // [S46 R0] 연금(개인연금+퇴직연금) — 서버 연금 엔진(:5003) 가구 합계. 예전엔 assets.js 가 직접 fetch 해
  //   화면에서 더했다(N1 위반). 이제 원장이 한 번 읽고(getJson=cachedJson 30초·중복제거), 화면은 pension_uk 만 읽는다.
  //   ★ total_uk 에는 넣지 않는다(30일 곡선·전일대비가 total 기준으로 쌓여 있음 — S46 §6 결정 대기).
  //   ★ household 'HH-A' 고정은 기존 assets.js 동작을 그대로 옮긴 것(테넌시 문제는 별건 — S46 R0 조사 보고).
  //   응답 분류: 정상(ok+total_value) → 억 환산 / '가구 계좌/스냅샷 없음'(연금 미등록) → null·경고 없음 /
  //   그 외(네트워크·502·형식 이상) → null + PENSION_UNAVAILABLE(운용자산이 조용히 줄지 않게).
  //   ★[2026-11-29] 연금을 ETF 보다 먼저 읽는 이유: 아래 이중계상 차단이 pension_uk 유무에 달려 있다.
  const pen = await getJson(`/api/pwa/pension/household/HH-A/summary`);
  let pension_uk = null;
  if (pen?.ok && pen.total_value != null && Number.isFinite(Number(pen.total_value))) {
    pension_uk = uk(Number(pen.total_value));
    sources.pension = "pension/household";
  } else if (pen && pen.ok === false && pen.error === "가구 계좌/스냅샷 없음") {
    sources.pension = "none";
  } else {
    sources.pension = "unavailable";
    warnings.push({
      code: "PENSION_UNAVAILABLE", source: "pension", name: null,
      message: "연금 잔액을 불러오지 못했습니다 — 운용자산이 실제보다 적을 수 있습니다",
      excluded_from_totals: true,
    });
  }

  // [이중계상 차단 2026-11-29] 연금 계좌에 스냅샷이 있으면 그 계좌의 '직접 입력 보유'는 이미 스냅샷 평가액
  //   (= pension_uk)에 들어 있다. 둘 다 더하면 총자산·운용자산이 그만큼 부푼다(실측: 퇴직연금 4종목 2.02억).
  //   ★스냅샷이 '없는' 연금 계좌의 직접입력은 ETF 합산에 그대로 둔다(빼면 금액이 사라진다).
  //   ★연금 잔액을 못 받았으면(pension_uk=null) 아무것도 빼지 않는다 — 모르면 건드리지 않는다.
  const pensionCovered = pension_uk != null ? await pensionSnapshotAccounts() : new Set();
  const live = await fetchLiveEtfKrw(trader, { excludeAccounts: pensionCovered });
  // [S22-1] 평단이 현재가와 10배 이상 어긋난 ETF 보유 — 총자산·손익에서 제외한 사실을 표면화(주식과 동일 UI).
  (live?.excluded || []).forEach((e) => warnings.push({
    code: "AVG_PRICE_OUT_OF_RANGE", source: "etf", name: e.ticker,
    id: e.id, avgPrice: Number(e.avgPrice), avgCcy: e.avgCcy, shares: Number(e.shares),
    message: `${e.ticker} 평단(${Number(e.avgPrice).toLocaleString()}${e.avgCcy === "USD" ? "$" : "원"})이 현재가와 10배 이상 차이나 총자산·손익에서 제외했습니다`,
    excluded_from_totals: true,
  }));
  // [S24-3] 시세 급변(직전 정상가 대비 3배↑/⅓↓) — 평단이 아니라 '시세' 문제. 확인 전 총자산 제외.
  (live?.suspect || []).forEach((s) => warnings.push({
    code: "SUSPECT_PRICE", source: "etf", name: s.ticker, ticker: s.ticker, id: s.id || s.ticker,
    incoming: s.incoming, last: s.last,
    message: `${s.ticker} 시세가 직전 정상가와 3배 이상 차이나 확인 전까지 총자산에서 제외했습니다`,
    excluded_from_totals: true,
  }));
  // [S37-2] 일부 ETF 시세를 아예 못 받아(평단·급변 문제가 아닌 '시세 없음') 합산에서 빠진 경우.
  //   예전엔 q.price==null 이 흔적 없이 통과해 총자산이 조용히 과소표시됐다. 이제 경고로 올린다.
  if (live?.partial && live?.missing?.length) warnings.push({
    code: "ETF_PRICE_MISSING", source: "etf", name: null, count: live.missing.length,
    // [S46] 어떤 종목인지 화면이 안내할 수 있게 티커를 함께 싣는다(중복 제거). 문구(message)는 그대로.
    tickers: [...new Set(live.missing.map((m) => m && m.ticker).filter(Boolean).map(String))],
    message: `ETF ${live.missing.length}종목의 시세를 받지 못했습니다 — 이 금액은 실제보다 적습니다`,
    excluded_from_totals: true,
  });
  const etf_uk = live?.krw != null ? uk(live.krw) : (beUk?.etf ?? null);
  sources.etf = live?.krw != null ? (live.live ? "live(replace)" : "backend-report") : beUk?.etf != null ? "backend" : "none";
  // [이중계상 차단] 위에서 뺀 금액은 숨기지 않고 breakdown·경고로 드러낸다(연금으로 이미 세어졌다는 사실).
  //   ★excluded_from_totals 는 false — 총자산에서 사라진 게 아니라 연금 쪽에서 한 번 세어진 것이다.
  const etfExPensionKrw = Number(live?.skippedKrw) > 0 ? Number(live.skippedKrw) : 0;
  const etf_ex_pension_uk = etfExPensionKrw > 0 ? uk(etfExPensionKrw) : null;
  if (etfExPensionKrw > 0) {
    const rows = live.skippedPension || [];
    const accts = [...new Set(rows.map((r) => r.account))].filter(Boolean).join("·") || "연금";
    warnings.push({
      code: "ETF_IN_PENSION_DEDUP", source: "etf", name: null,
      count: rows.length, amount_uk: etf_ex_pension_uk, accounts: accts,
      message: `${accts} 직접입력 ${rows.length}건(${Math.round(etfExPensionKrw / 1e4).toLocaleString()}만원)은 연금 잔액에 이미 포함되어 ETF 합산에서 제외했습니다`,
      excluded_from_totals: false,
    });
  }

  // [사용자 지시] 전세(월세) 보증금은 세입자에게 돌려줘야 할 부채성 항목이라 "실제 투자금액"이
  //   아니다. 지금까지는 평가금액(매매가/AVM 기준) 그대로를 총자산에 반영해 갭투자로 보유한
  //   부동산의 투자/실적 금액이 실제보다 커 보였다. "추가 부동산"(투자용) 등록 시 입력한
  //   보증금(realestate.js의 deposit 필드, 원 데이터는 그대로 두고 총자산 계산에서만 차감)을
  //   빼서 순자산 기준으로 만든다. 실거주 대표단지는 보증금 개념이 없어 그대로.
  const realestateGrossUk = beUk?.realty != null ? beUk.realty
    : (onb.realestate_uk != null ? round2(onb.realestate_uk) : null);
  const invProps = (() => {
    if (typeof window === "undefined") return [];
    try { const arr = JSON.parse(localStorage.getItem("onehub_re_properties") || "[]"); return Array.isArray(arr) ? arr : []; } catch { return []; }
  })();
  const depositUk = invProps.reduce((s, p) => s + (Number(p.deposit) || 0), 0);
  const realestate_uk = realestateGrossUk == null ? null : round2(Math.max(0, realestateGrossUk - depositUk));
  // [S23 T-2] 투자용 부동산(순액) — 실거주(대표단지) 분리용. assets.js 가 쓰던 계산을 원장으로 올려
  //   운용자산/실거주를 여기서 한 번만 낸다(두 화면이 같은 필드를 읽게 = N1).
  const invRealtyNetUk = invProps.reduce((s, p) => s + Math.max(0, (Number(p.valueUk) || 0) - (Number(p.deposit) || 0)), 0);
  sources.realestate = realestateGrossUk == null ? "none"
    : (beUk?.realty != null ? "backend" : "onboard") + (depositUk > 0.005 ? "-net_of_deposit" : "");

  const cash_uk = onb.cash_uk != null ? round2(onb.cash_uk)
    : (beUk?.cash != null ? beUk.cash : null);
  sources.cash = onb.cash_uk != null ? "onboard" : (beUk?.cash != null ? "backend" : "none");

  // [S46 R0] 연금은 위(ETF 합산 전)에서 이미 읽었다 — 이중계상 차단 판정과 순서를 맞추기 위해서다.

  // ── 5) 총액 — 앱 전체에서 자산을 더하는 건 여기 한 줄뿐이다.
  const parts = [stock_uk, etf_uk, realestate_uk, cash_uk].filter((v) => v != null);
  const total_uk = parts.length ? round2(parts.reduce((s, v) => s + Number(v), 0)) : null;
  // [S23 T-2] 실거주(못 파는 자산) = 부동산 순액 − 투자용 부동산 순액. 운용자산 = 총자산 − 실거주.
  //   실거주가 없으면 residence=0·operating=total(회귀 없음). 화면은 이 필드만 읽는다(다시 빼지 않는다).
  const residence_uk = realestate_uk != null ? round2(Math.max(0, realestate_uk - invRealtyNetUk)) : null;
  // [S46 R0] 운용자산 재정의 = 총자산 − 실거주 + 연금. 구 정의(총자산 − 실거주)는 operating_ex_pension_uk 로 보존 —
  //   인출 계산기처럼 '연금 월수령'을 따로 더하는 곳이 연금 잔액까지 이중 계산하지 않게.
  const operating_ex_pension_uk = total_uk != null ? round2(Math.max(0, total_uk - (residence_uk || 0))) : null;
  const operating_uk = total_uk != null ? round2(Math.max(0, total_uk - (residence_uk || 0) + (pension_uk || 0))) : null;
  // [W1/자산] 부채·순자산(안 A) — ★total_uk 는 바꾸지 않는다(30일 곡선·전일대비가 total 기준). 새 필드로만 낸다.
  //   debt_uk: 사용자 입력(억). 미입력이면 null(부채 0 으로 단정하지 않는다).
  //   net_uk : 총자산 − 부채. 둘 중 하나라도 모르면 null.
  const debt_uk = getDebtUk(trader);
  const net_uk = total_uk != null && debt_uk != null ? round2(total_uk - debt_uk) : null;
  sources.debt = debt_uk != null ? "user" : "none";

  const ledger = {
    ok: total_uk != null,
    as_of: new Date().toISOString(),
    total_uk,
    // [S46 R0] 운용자산 정의 버전. lib/assetHistory.js 가 정의가 다른 스냅샷끼리 비교하지 않게.
    //   2 = 연금 포함(690f80e). 3 = 연금을 본인 가구만(HH-A 누수 차단) — 2 시절 B·신규 사용자 스냅샷엔
    //   A 의 연금이 들어 있어, 같은 정의로 비교하면 '−5.48억' 거짓 급락이 뜬다.
    operating_def: 3,
    // [S57-3] inv_realestate_uk = 투자용 부동산 순액(평가−보증금, 음수 0) — 위 invRealtyNetUk 를 그대로 내보낸다(필드 추가뿐).
    //   home.js·assets.js 가 같은 식을 각자 돌리던 것을 이 필드로 통일(N1). 값은 반올림하지 않는다(종전 화면 계산과 같은 값).
    // [A1/자산] deposit_uk = 투자 부동산 보증금 합계(억) — 필드 추가뿐(total_uk 불변). assetHistory 가 '부동산 기준이 바뀐 날'을 가리는 지문으로만 쓴다.
    breakdown: { stock_uk, etf_uk, etf_ex_pension_uk, realestate_uk, cash_uk, stock_won, residence_uk, pension_uk, operating_uk, operating_ex_pension_uk, inv_realestate_uk: invRealtyNetUk, deposit_uk: round2(depositUk), debt_uk, net_uk },
    realty_state: realestate_uk != null && realestate_uk > 0 ? "entered" : "none",
    sync_state,
    sources,
    warnings,
  };

  // ── 6) 자기검증 — 총액과 자산군 합이 어긋나면 즉시 드러낸다.
  if (process.env.NODE_ENV === "development" && total_uk != null) {
    // 합산은 위 총액 계산 1회뿐이라, 검증은 별도 누산(forEach)으로 대조한다.
    // stock_won 은 억 단위가 아니라(원 단위 보조 필드) 이 억-단위 합계에서 제외한다.
    let sum = 0;
    [stock_uk, etf_uk, realestate_uk, cash_uk].forEach((v) => { if (v != null) sum += Number(v); });
    console.assert(Math.abs(total_uk - round2(sum)) < 0.01, `[N1] 총액 불일치: total=${total_uk} sum=${round2(sum)}`);
  }
  return ledger;
}
