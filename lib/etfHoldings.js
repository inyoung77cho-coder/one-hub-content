// [내 ETF] 사용자가 직접 입력한 ETF 매수/매도를 관리하는 클라이언트 원장.
//   백엔드(5003) 포지션과 별개로, 신규 매수/매도를 즉시 반영하고 시세를 자동 갱신한다.
//   저장(localStorage onehub_etf_holdings): [{ id, ticker, market, shares, avgPrice, avgCcy, account, broker, ts, trader,
//     buyDate(취득일), acqFx(취득시 USD→KRW 환율·S45 SA-2·양도차익 취득원가 전용) }]
//   - 매수: 같은 티커면 수량 합산 + 평단가 가중평균 / 신규면 추가
//   - 매도: 수량 차감(0이면 제거)
import { markDeleted } from "./recordSync"; // [C-4] 삭제 시 tombstone(기기 간 삭제 반영)

const KEY = "onehub_etf_holdings";

function read() {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}

// [계좌 세분화] 레거시 "연금" 보유는 "개인연금(연금저축)"으로 승격(하위호환).
export function normalizeAccount(a) {
  if (a === "연금") return "개인연금";
  return ACCOUNTS.includes(a) ? a : "일반";
}

// [A접두어 정본 2026-11-29] 증권사 자산현황이 쓰는 'A133690'(A+6자리) 표기는 저장·조회의 정본에서
//   접두어를 떼고 6자리(133690)로 통일한다. A가 남아 있으면 ① 미국 티커로 오분류(market:"us")되고
//   ② 통화가 USD로 굳어 평가액이 '평단이상치'로 빠지고 ③ 시세 조회가 빗나간다(실측: 퇴직연금 4종목).
const KR_A_CODE = /^A(\d{6})$/i;
const KR_CODE = /^\d{6}$/;

// 표기 정본 — A접두어 제거 + 대문자. 저장·시세 조회·목록 매칭이 모두 이 함수를 쓴다.
export function bareTicker(ticker) {
  const tk = String(ticker || "").trim().toUpperCase();
  const m = tk.match(KR_A_CODE);
  return m ? m[1] : tk;
}
// 6자리 숫자 = 한국 종목코드(미국 티커에 숫자코드는 없다).
export function isKrCode(ticker) { return KR_CODE.test(bareTicker(ticker)); }

// 시장 판별 — 6자리 숫자는 국내, 그 외는 명시값 우선. A접두어는 떼고 판단한다.
export function inferMarket(ticker, market) {
  const tk = bareTicker(ticker);
  if (KR_CODE.test(tk)) return "kr";
  if (market === "us" || market === "kr") return market;
  return /^\d+$/.test(tk) ? "kr" : "us";
}

// 레코드 통화 — 국내코드는 원화 거래라 USD일 수 없다(예전 기본값 USD로 저장된 레코드 교정).
//   ★평단 숫자(avgPrice)는 건드리지 않는다. 해석하는 통화만 바로잡는다.
function holdingCcy(h) {
  const mkt = inferMarket(h?.ticker, h?.market);
  if (mkt === "kr") return "KRW";
  return h?.avgCcy === "KRW" ? "KRW" : "USD";
}

// 레거시 레코드 정본화 — A접두어 제거 · 시장 재판별 · 통화 정합. 값(수량·평단)은 절대 바꾸지 않는다.
export function normalizeHolding(h) {
  return { ...h, ticker: bareTicker(h.ticker), market: inferMarket(h.ticker, h.market), avgCcy: holdingCcy(h), account: normalizeAccount(h.account || "일반") };
}

export function getHoldings(trader = "A") {
  return read()
    .filter((h) => (h.trader || "A") === trader)
    .map(normalizeHolding);
}

// [S4·계좌 세분화] 계좌 유형 — 세제·한도가 다름. 연금은 개인연금(연금저축)/퇴직연금(IRP)으로 분리.
export const ACCOUNTS = ["일반", "개인연금", "퇴직연금", "ISA"];

// 매수 기록. avgPrice는 매수 단가(통화 avgCcy). 같은 티커+통화+계좌+증권사면 가중평균.
export function buyEtf({ ticker, market, shares, avgPrice, avgCcy = "USD", account = "일반", broker = "", buyDate = "", trader = "A" }) {
  const tk = bareTicker(ticker); // [A접두어 정본] A133690 → 133690 으로 저장
  const qty = Number(shares);
  const px = Number(avgPrice);
  const acct = ACCOUNTS.includes(account) ? account : "일반";
  const brk = String(broker || "").trim();
  if (!tk || !(qty > 0) || !(px > 0)) return { ok: false, error: "티커·수량·단가를 정확히 입력하세요." };
  const mkt = inferMarket(tk, market);
  const ccy = mkt === "kr" ? "KRW" : (avgCcy === "KRW" ? "KRW" : "USD"); // 국내코드=원화
  const list = read();
  // 증권사가 다르면 별도 보유로 관리(연금/ISA가 증권사별로 나뉘므로)
  const idx = list.findIndex((h) => bareTicker(h.ticker) === tk && (h.trader || "A") === trader && holdingCcy(h) === ccy && (h.account || "일반") === acct && (h.broker || "") === brk);
  if (idx >= 0) {
    const cur = list[idx];
    const totalShares = cur.shares + qty;
    cur.avgPrice = Math.round(((cur.avgPrice * cur.shares + px * qty) / totalShares) * 1e4) / 1e4;
    cur.shares = Math.round(totalShares * 1e6) / 1e6;
    cur.ticker = tk;   // [A접두어 정본] 레거시 A표기 레코드도 합칠 때 정본으로 바꾼다
    cur.market = mkt;
    cur.avgCcy = ccy;
    if (buyDate && (!cur.buyDate || buyDate < cur.buyDate)) cur.buyDate = buyDate;
    cur.updatedAt = Date.now(); // [C-4] 레코드 갱신 시각(기기 간 LWW 기준)
  } else {
    list.push({ id: `${tk}-${ccy}-${acct}-${brk}-${trader}`, ticker: tk, market: mkt, shares: qty, avgPrice: px, avgCcy: ccy, account: acct, broker: brk, buyDate: buyDate || "", ts: Date.now(), updatedAt: Date.now(), trader });
  }
  write(list);
  return { ok: true };
}

// [W1/자산] 일괄입력 전용 '교체' — 같은 키(티커+통화+계좌+증권사+trader)의 레코드를 파일 값으로 덮어쓴다.
//   buyEtf 는 가중평균 '누적'이라 같은 파일을 두 번 올리면 수량이 두 배가 됐다(실측 지적). 잔고 파일은
//   '그 시점의 보유 상태'이므로 더하지 않고 바꾼다. 같은 키 레코드가 여럿이면 하나로 정리한다.
//   ★취득일·취득환율(buyDate·acqFx)·확인표시(verified)는 사용자가 따로 넣은 값이라 유지한다.
export function replaceEtfHolding({ ticker, market, shares, avgPrice, avgCcy = "USD", account = "일반", broker = "", trader = "A" }) {
  const tk = bareTicker(ticker);
  const qty = Number(shares);
  const px = Number(avgPrice);
  const acct = ACCOUNTS.includes(account) ? account : "일반";
  const brk = String(broker || "").trim();
  if (!tk || !(qty > 0) || !(px > 0)) return { ok: false, error: "티커·수량·단가를 정확히 입력하세요." };
  const mkt = inferMarket(tk, market);
  const ccy = mkt === "kr" ? "KRW" : (avgCcy === "KRW" ? "KRW" : "USD");
  const list = read();
  const same = (h) => bareTicker(h.ticker) === tk && (h.trader || "A") === trader && holdingCcy(h) === ccy && (h.account || "일반") === acct && (h.broker || "") === brk;
  const olds = list.filter(same);
  const keep = olds[0] || null;
  const rec = {
    ...(keep || {}),
    id: keep?.id || `${tk}-${ccy}-${acct}-${brk}-${trader}`,
    ticker: tk, market: mkt, shares: Math.round(qty * 1e6) / 1e6, avgPrice: px, avgCcy: ccy,
    account: acct, broker: brk, trader, ts: keep?.ts || Date.now(), updatedAt: Date.now(),
  };
  if (keep && Number(keep.avgPrice) !== px) delete rec.verified; // 평단이 바뀌면 확인을 다시 받는다
  const next = list.filter((h) => !same(h));
  next.push(rec);
  write(next);
  olds.slice(1).forEach((h) => h.id != null && h.id !== rec.id && markDeleted(KEY, h.id)); // 중복 레코드 정리
  return { ok: true, replaced: olds.length > 0 };
}

// 매도 기록. 보유 수량에서 차감(계좌 지정 시 해당 계좌 우선). 초과 매도는 0으로 정리.
export function sellEtf({ ticker, shares, account, trader = "A" }) {
  const tk = bareTicker(ticker);
  const qty = Number(shares);
  if (!tk || !(qty > 0)) return { ok: false, error: "티커·수량을 정확히 입력하세요." };
  let list = read();
  const holds = list.filter((h) => bareTicker(h.ticker) === tk && (h.trader || "A") === trader
    && (!account || (h.account || "일반") === account));
  if (!holds.length) return { ok: false, error: "보유 중이 아닌 종목입니다." };
  let remain = qty;
  for (const h of holds) {
    if (remain <= 0) break;
    const cut = Math.min(h.shares, remain);
    h.shares = Math.round((h.shares - cut) * 1e6) / 1e6;
    h.updatedAt = Date.now(); // [C-4] 수량 변경 반영
    remain -= cut;
  }
  const removedIds = list.filter((h) => !(h.shares > 0)).map((h) => h.id); // [C-4] 0주가 된 레코드
  list = list.filter((h) => h.shares > 0);
  write(list);
  removedIds.forEach((id) => id != null && markDeleted(KEY, id)); // [C-4] 매도 완료분 삭제 로그
  return { ok: true, sold: qty - remain, short: remain };
}

// 티커 전량 삭제(계좌 지정 시 해당 계좌만)
export function removeEtf({ ticker, account, trader = "A" }) {
  const tk = bareTicker(ticker);
  const before = read();
  const match = (h) => bareTicker(h.ticker) === tk && (h.trader || "A") === trader && (!account || (h.account || "일반") === account);
  const removedIds = before.filter(match).map((h) => h.id); // [C-4] 삭제 대상 id
  write(before.filter((h) => !match(h)));
  removedIds.forEach((id) => id != null && markDeleted(KEY, id));
  return { ok: true };
}

// [S22-1] 평단 온전성(ETF) — 주식의 saneAvg(고정 300만 상한)과 달리 ETF는 종목가 편차가 커
//   '현재가 대비 배수'로 본다(ManualHoldingsCard 규칙과 동일: 현재가의 10배 초과 또는 1/10 미만).
//   액면분할 전 가격이나 총매입액을 평단 칸에 넣은 오염을 잡는다. 앱은 고치지 않고 묻는다(N6).
//   avgPrice 는 avgCcy(USD/KRW) 단위 → 현재가와 같은 통화(원)로 맞춰 비교.
export function etfAvgKrw(h, fxRate = null) {
  const a = Number(h?.avgPrice);
  if (!(a > 0) || !Number.isFinite(a)) return null;
  return h?.avgCcy === "USD" ? (fxRate ? a * fxRate : null) : a;
}
// curKrw = 1주당 현재가(원). 시세를 모르면(null) 판정 보류=정상 취급(임의 제외 금지).
export function saneEtfAvg(h, curKrw, fxRate = null) {
  if (h?.verified === true) return true;
  const a = Number(h?.avgPrice);
  if (!(a > 0) || !Number.isFinite(a)) return false; // 0·음수·NaN 은 명백한 오류
  const ak = etfAvgKrw(h, fxRate);
  const c = Number(curKrw);
  if (!(ak > 0) || !(c > 0)) return true;             // 환율·시세 없으면 판정 보류
  const r = ak / c;
  return r <= 10 && r >= 0.1;
}

// [S22-1] "이 값이 맞습니다" — 사용자가 확인. 이후 파생계산에 포함하고 다시 묻지 않는다.
export function verifyEtfAvg({ id, trader = "A" }) {
  const list = read();
  const h = list.find((x) => x.id === id && (x.trader || "A") === trader);
  if (!h) return { ok: false, error: "종목을 찾을 수 없습니다." };
  h.verified = true;
  h.verifiedAt = Date.now();
  h.updatedAt = Date.now();
  write(list);
  return { ok: true };
}
// [S45 SA-2] 취득 정보 수정 — 취득일(buyDate 재사용: 이미 매수일로 쓰이는 필드)과
//   취득시 환율(acqFx, 신설)을 제자리에서 설정한다. 해외(USD) 양도차익 계산의 취득원가에 쓰인다.
//   ★ 평가액 표시는 여전히 '오늘 환율'(etfAvgKrw)을 쓴다 — acqFx 는 양도차익 '취득원가' 전용(두 용도 분리).
//   ★ undefined 는 "건드리지 않음", "" 또는 null 은 "지우기". 기존 레코드에 두 필드가 없어도 안전.
export function updateEtfAcq({ id, buyDate = undefined, acqFx = undefined, trader = "A" }) {
  const list = read();
  const h = list.find((x) => x.id === id && (x.trader || "A") === trader);
  if (!h) return { ok: false, error: "종목을 찾을 수 없습니다." };
  if (buyDate !== undefined) {
    const d = String(buyDate || "").trim();
    h.buyDate = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
  }
  if (acqFx !== undefined) {
    const f = Number(acqFx);
    h.acqFx = acqFx === null || acqFx === "" || !(f > 0) ? null : Math.round(f * 100) / 100;
  }
  h.updatedAt = Date.now();
  write(list);
  return { ok: true };
}

// [S22-1] "평단 수정" — 사용자가 준 값이 곧 평단(가중평균 재계산 아님). 통화는 기존 avgCcy 유지.
export function updateEtfAvg({ id, avgPrice, trader = "A" }) {
  const px = Number(avgPrice);
  if (!(px > 0)) return { ok: false, error: "평단을 정확히 입력하세요." };
  const list = read();
  const h = list.find((x) => x.id === id && (x.trader || "A") === trader);
  if (!h) return { ok: false, error: "종목을 찾을 수 없습니다." };
  h.avgPrice = (holdingCcy(h) === "USD") ? Math.round(px * 1e4) / 1e4 : Math.round(px);
  h.verified = true; // 사람이 직접 고친 값 → 다시 묻지 않는다
  h.verifiedAt = Date.now();
  h.updatedAt = Date.now();
  write(list);
  return { ok: true };
}

// ── 등록 ETF(백엔드 포지션) 수량 보관 ──
//   백엔드가 수량을 안 내려줄 때, 사용자가 입력한 수량으로 실측 종가 기반 평가액을 재계산한다.
const QKEY = "onehub_etf_pos_qty";
function readQ() {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(localStorage.getItem(QKEY) || "{}"); } catch { return {}; }
}
export function getPosQtyMap(trader = "A") {
  const m = readQ();
  const out = {};
  Object.keys(m).forEach((k) => { if (k.startsWith(`${trader}:`)) out[k.slice(trader.length + 1)] = m[k]; });
  return out;
}
export function setPosQty(ticker, qty, trader = "A") {
  const tk = String(ticker || "").trim().toUpperCase();
  if (!tk) return;
  const m = readQ();
  const k = `${trader}:${tk}`;
  const n = Number(qty);
  if (n > 0) m[k] = n; else delete m[k];
  try { localStorage.setItem(QKEY, JSON.stringify(m)); } catch {}
}

// ── [2026-08-23] 기타 금융자산(펀드·디폴트옵션 등 티커 없는 자산) ──
//   퇴직연금 DC형은 대부분 증권사 펀드/디폴트옵션 포트폴리오라 KRX 티커가 없다 —
//   위 buyEtf() 의 티커 기반 모델에 안 맞는다. 이름 + 평가금액만 수동 기록한다
//   (부동산 페이지의 "추가 보유 부동산"과 동일한 패턴). 시세 자동갱신·섹터분석·
//   손익통산 등은 대상이 아니다(애초에 그런 데이터가 없다) — 종합자산 합계에만 반영.
const OKEY = "onehub_etf_other";
function readOther() {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(OKEY) || "[]"); } catch { return []; }
}
function writeOther(list) {
  try { localStorage.setItem(OKEY, JSON.stringify(list)); } catch {}
}
// [ETF 재구성 Phase1] 기타자산 종류 — etf/fund/bond/cash. 없으면 'fund'로 간주(하위호환).
export const OTHER_KINDS = ["etf", "fund", "bond", "cash"];
function normKind(kind, isCash) {
  if (OTHER_KINDS.includes(kind)) return kind;
  return isCash ? "cash" : "fund";
}
export function getOtherAssets(trader = "A") {
  return readOther()
    .filter((o) => (o.trader || "A") === trader)
    .map((o) => ({ ...o, account: normalizeAccount(o.account || "일반"), kind: normKind(o.kind, o.isCash) }));
}
export function addOtherAsset({ name, account = "일반", valueKrw, costKrw, isCash = false, kind, trader = "A" }) {
  const nm = String(name || "").trim();
  const val = Number(valueKrw);
  if (!nm || !(val >= 0)) return { ok: false, error: "이름·평가금액을 정확히 입력하세요." };
  const acct = ACCOUNTS.includes(account) ? account : "일반";
  const k = normKind(kind, isCash);
  const list = readOther();
  list.push({
    id: `other-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: nm, account: acct, valueKrw: val, isCash: k === "cash" || !!isCash, kind: k,
    costKrw: costKrw != null && Number(costKrw) > 0 ? Number(costKrw) : null,
    ts: Date.now(), updatedAt: Date.now(), trader, // [C-4] 갱신 시각
  });
  writeOther(list);
  return { ok: true };
}
// [W1/자산] 일괄입력 전용 — 같은 이름+계좌+trader 의 기타자산이 있으면 평가액·원가를 '교체'(누적 금지).
export function upsertOtherAsset({ name, account = "일반", valueKrw, costKrw, isCash = false, kind, trader = "A" }) {
  const nm = String(name || "").trim();
  const val = Number(valueKrw);
  if (!nm || !(val >= 0)) return { ok: false, error: "이름·평가금액을 정확히 입력하세요." };
  const acct = ACCOUNTS.includes(account) ? account : "일반";
  const list = readOther();
  const idx = list.findIndex((o) => (o.trader || "A") === trader && String(o.name || "").trim() === nm && normalizeAccount(o.account || "일반") === acct);
  if (idx < 0) return { ...addOtherAsset({ name: nm, account: acct, valueKrw: val, costKrw, isCash, kind, trader }), replaced: false };
  const k = normKind(kind, isCash);
  list[idx] = {
    ...list[idx], valueKrw: val, kind: k, isCash: k === "cash" || !!isCash,
    costKrw: costKrw != null && Number(costKrw) > 0 ? Number(costKrw) : null,
    updatedAt: Date.now(),
  };
  writeOther(list);
  return { ok: true, replaced: true };
}

// [ETF 재구성 Phase1] 기타자산 값 갱신(평가액·이름·계좌·종류). 부분 패치 병합.
export function updateOtherAsset(id, patch = {}, trader = "A") {
  const list = readOther();
  const idx = list.findIndex((o) => o.id === id && (o.trader || "A") === trader);
  if (idx < 0) return { ok: false, error: "대상을 찾을 수 없습니다." };
  const cur = list[idx];
  const next = { ...cur };
  if (patch.name != null) { const nm = String(patch.name).trim(); if (nm) next.name = nm; }
  if (patch.account != null && ACCOUNTS.includes(patch.account)) next.account = patch.account;
  if (patch.valueKrw != null) { const v = Number(patch.valueKrw); if (v >= 0) next.valueKrw = v; }
  if (patch.kind != null) { next.kind = normKind(patch.kind, patch.isCash); next.isCash = next.kind === "cash"; }
  else if (patch.isCash != null) { next.isCash = !!patch.isCash; }
  next.updatedAt = Date.now(); // [C-4] 갱신 시각
  list[idx] = next;
  writeOther(list);
  return { ok: true };
}
// [ETF 재구성 Phase1] 매도/인출 — 평가액을 amountKrw 만큼 차감(0 하한). 0 이하가 되면 레코드 제거.
export function sellOtherAsset(id, amountKrw, trader = "A") {
  const amt = Number(amountKrw);
  if (!(amt > 0)) return { ok: false, error: "차감 금액을 정확히 입력하세요." };
  const list = readOther();
  const idx = list.findIndex((o) => o.id === id && (o.trader || "A") === trader);
  if (idx < 0) return { ok: false, error: "대상을 찾을 수 없습니다." };
  const remain = Math.max(0, (Number(list[idx].valueKrw) || 0) - amt);
  if (remain <= 0) {
    writeOther(list.filter((_, i) => i !== idx));
    markDeleted(OKEY, id); // [C-4] 전량 인출 → 삭제 로그
    return { ok: true, removed: true };
  }
  list[idx] = { ...list[idx], valueKrw: remain, updatedAt: Date.now() };
  writeOther(list);
  return { ok: true, removed: false, remain };
}
export function removeOtherAsset({ id, trader = "A" }) {
  const before = readOther();
  const target = before.find((o) => o.id === id && (o.trader || "A") === trader);
  writeOther(before.filter((o) => !(o.id === id && (o.trader || "A") === trader)));
  if (target) markDeleted(OKEY, id); // [C-4] 삭제 로그
  return { ok: true };
}
