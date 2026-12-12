// lib/assetHistory.js
// 총자산 일별 스냅샷 — 브라우저(localStorage)에 하루 1건 기록.
//
// 왜 클라이언트인가: 총자산(getLedger)은 백엔드 계좌 + 사용자 입력(onboard localStorage)을
//   합쳐 클라에서 계산된다. 서버는 사용자별 '총자산'을 알지 못한다(자산 원장 계약 N1).
//   그래서 서버 크론이 아니라, 앱을 열 때 그 시점의 총자산을 브라우저에 적립한다.
//   → 주식엔진을 건드리지 않고, 오늘부터 곧바로 추세가 쌓인다.
//
// 저장 형태(trader별): [{ date:'2026-07-23', total, stock, etf, realty, cash }, ...] (오름차순, 최근 90일)
// total/breakdown 단위: 억(uk). getLedger 반환과 동일.

import { sendHubSnapshot } from "./hubSnapshot"; // [M1-5/허브]

const MAX_DAYS = 90;
// [A1/자산] 부동산 값 정의 버전. 정의가 또 바뀌면 v2 로 올린다(올린 첫날은 부동산 델타 null).
const REALTY_DEF = "inv_net_v1";
const KEY = (tr) => `onehub_asset_history_${tr || 'A'}`;

function kstToday() {
  // 브라우저 로컬 시간대에 무관하게 KST 기준 'YYYY-MM-DD' (하루 1건 판정용)
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function read(trader) {
  try {
    const raw = localStorage.getItem(KEY(trader));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function write(trader, list) {
  try {
    localStorage.setItem(KEY(trader), JSON.stringify(list.slice(-MAX_DAYS)));
  } catch (e) { /* 저장 실패는 조용히 무시 — 추세는 부가기능 */ }
}

// 앱이 총자산을 계산한 직후 호출. 오늘치가 있으면 최신값으로 갱신(장중 변동 반영), 없으면 추가.
export function recordSnapshot(trader, ledger) {
  if (!ledger || !ledger.ok || ledger.total_uk == null) return;
  const b = ledger.breakdown || {};
  const snap = {
    date: kstToday(),
    total: num(ledger.total_uk),
    stock: num(b.stock_uk),
    etf: num(b.etf_uk),
    realty: num(b.realestate_uk),
    cash: num(b.cash_uk),
    // [S23 T-2] 운용자산(실거주 제외)·실거주 — 오늘 화면이 '운용 전일 대비'를 시세 갱신과 섞지 않게.
    operating: num(b.operating_uk),
    residence: num(b.residence_uk),
    // [S46 R0] 운용자산 정의 버전 — 2부터 연금 포함. 이 필드가 없는 과거 스냅샷은 1(연금 제외).
    pension: num(b.pension_uk),
    opdef: Number(ledger.operating_def) || 1,
    // [2026-11-29 이중계상 차단] 연금/ETF 중복 제거가 적용된 스냅샷인지. 적용 첫날은 총자산이 그만큼
    //   줄어드는데, 이걸 '전일 대비 손실'로 읽으면 거짓이다 → 기준이 다른 두 날의 델타는 내지 않는다(getDelta).
    dedup: (ledger.warnings || []).some((w) => w && w.code === "ETF_IN_PENSION_DEDUP") ? 1 : 0,
    // [A1/자산 12-04] 부동산 기준 지문 — 부동산 값은 '평가 − 전세보증금(순액)' 정의라 보증금 입력이 바뀌면
    //   시세와 무관하게 값이 움직인다(12-04 '−5.20억' = 기준 변화 폭). 정의 버전·보증금 합계를 함께 적고,
    //   둘 중 하나라도 다른 날끼리는 부동산 델타를 내지 않는다(getDelta). 값 자체는 그대로 기록한다.
    realtyInv: num(b.inv_realestate_uk),        // 투자 부동산 순액 — 자산 지도 '부동산(투자)' 행과 같은 기준
    realtyDef: REALTY_DEF,
    depositUk: num(b.deposit_uk),
  };
  if (snap.total == null) return;
  const list = read(trader);
  const i = list.findIndex((x) => x.date === snap.date);
  // [S46] 연금 응답이 없던 순간의 운용자산은 연금만큼 작다(PENSION_UNAVAILABLE). 그대로 적으면 다음 날
  //   '+연금' 거짓 급등이 뜬다 → 운용/연금 칸은 같은 날 앞서 받은 정상값을 유지하고, 없으면 비운다(null → 총자산 폴백).
  const penDown = (ledger.warnings || []).some((w) => w && w.code === "PENSION_UNAVAILABLE");
  if (penDown) {
    const prev = i >= 0 && list[i].opdef === snap.opdef ? list[i] : null;
    snap.operating = prev ? prev.operating ?? null : null;
    snap.pension = prev ? prev.pension ?? null : null;
  }
  if (i >= 0) list[i] = snap;
  else list.push(snap);
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  write(trader, list);
  sendHubSnapshot(trader, snap.date, ledger); // [M1-5/허브] 같은 값을 허브 추세로 복사(2.0 미리보기를 켠 경우만)
}

export function getHistory(trader) {
  return read(trader);
}

// [S24-1] 곡선용 '단위가 일관된' 시계열. operating 필드는 S23 TA(2026-09-02)에 추가돼, 그 전 스냅샷엔
//   없다. operating 과 total 을 섞어 그리면 실거주 있는 계정에서 하루 만에 82% 급락한 것처럼 보인다.
//   → 혼합 방지 가드를 '데이터를 만드는 쪽'에 둔다(Sparkline 은 받은 배열만 그림).
//   useOperating(=실거주 있음)이면 operating 이 채워진 구간만, 아니면 total(항상 있음) 전체.
// [S46 R0] 운용자산 정의가 바뀌었다(연금 포함). 옛 정의 점과 섞으면 곡선에 +연금만큼 계단이 생기므로
//   마지막 스냅샷과 같은 정의(opdef)의 점만 잇는다. 이 필드 없는 과거 스냅샷 = 1.
const opdefOf = (h) => Number(h && h.opdef) || 1;
export function getAssetSeries(trader, useOperating) {
  const list = read(trader);
  if (useOperating) {
    // [A2/자산 12-05] 곡선도 머리 숫자와 같은 기준 — 운용자산(연금 제외). 연금 제외 값은 opdef 1·2 어느 정의에서도
    //   같은 뜻이라 정의가 다른 점끼리 이어도 계단이 생기지 않는다. 연금 칸이 빈 날(모름)은 점을 찍지 않는다.
    return list.map(snapOpExPension).filter((v) => v != null);
  }
  return list.filter((h) => h.total != null).map((h) => h.total);
}

// [A2/자산 12-05] 스냅샷 한 점의 '운용자산(연금 제외)'. opdef≥2 면 operating − pension, 1 이면 operating 그대로.
//   연금 칸이 비어 있으면(연금 응답 없던 날) 모른다 → null. 호출부는 null 이면 총자산으로 폴백하고 라벨에 밝힌다.
export function snapOpExPension(h) {
  if (!h || h.operating == null) return null;
  if (opdefOf(h) >= 2) return h.pension == null ? null : h.operating - h.pension;
  return h.operating;
}

// [S63/자산] 실거주 평가가 크게(5%↑) 바뀐 가장 최근 날 — 총자산이 왜 움직였는지 '설명'하는 용도로만 읽는다.
//   ★델타·곡선 규칙(getDelta·getAssetSeries)과 무관하다. 손익으로 쓰지 말 것.
//   앞뒤 날의 보증금·정의 지문이 다르거나 없으면 basisSame=false — 시세가 아니라 기준이 바뀐 것일 수 있다고 화면이 밝힌다.
//   반환 { date, prevDate, prev, cur, diff, basisSame } | null(최근 withinDays 일 안에 없음)
export function getResidenceChange(trader, { minRatio = 0.05, withinDays = 7 } = {}) {
  const list = read(trader).filter((h) => h && h.date && h.residence != null);
  const since = new Date(Date.parse(kstToday() + "T00:00:00Z") - withinDays * 86400000).toISOString().slice(0, 10);
  for (let i = list.length - 1; i > 0 && list[i].date >= since; i--) {
    const a = list[i - 1], b = list[i];
    if (!(a.residence > 0.005) || Math.abs(b.residence - a.residence) / a.residence < minRatio) continue;
    const basisSame = b.realtyDef != null && b.realtyDef === a.realtyDef && a.depositUk != null && b.depositUk != null
      && Math.abs(b.depositUk - a.depositUk) < 0.005;
    return { date: b.date, prevDate: a.date, prev: a.residence, cur: b.residence, diff: b.residence - a.residence, basisSame };
  }
  return null;
}
// 홈(오늘)·자산 지도가 같은 문구를 쓰도록 한 곳에서 만든다.
export function residenceChangeText(c) {
  if (!c) return null;
  const n = (v) => `${v.toFixed(2)}억`;
  return `🔑 실거주 평가 ${n(c.prev)} → ${n(c.cur)} (${c.diff >= 0 ? "+" : "−"}${n(Math.abs(c.diff))}) · ${c.date.slice(5)} 기록부터${c.basisSame ? "" : " · 보증금 등 계산 기준도 함께 바뀌었을 수 있음"}`;
}
// [S63/자산] 실거주 평가의 '가격 기준일'은 원장·엔진 응답 어디에도 없다(엔진 updated_at 은 조회 시각). 지어내지 않는다.
export const RESIDENCE_ASOF_TEXT = "평가 기준일 미확인";

// 오늘(마지막) vs 직전 '다른 날' 스냅샷의 차이. 데이터가 2일 미만이면 null.
export function getDelta(trader) {
  const list = read(trader);
  if (list.length < 2) return null;
  const today = list[list.length - 1];
  const prev = list[list.length - 2];
  const d = (k) => (today[k] != null && prev[k] != null ? today[k] - prev[k] : null);
  // [S23 T-4] 실제 경과일수 — '3일 전 대비'를 '어제 대비'로 오인하지 않게.
  const daysBetween = (() => {
    try {
      const a = new Date(prev.date + "T00:00:00Z").getTime();
      const b = new Date(today.date + "T00:00:00Z").getTime();
      return Math.max(1, Math.round((b - a) / 86400000));
    } catch (e) { return 1; }
  })();
  // [2026-11-29 이중계상 차단] 중복 제거 적용 전후는 '세는 기준'이 다르다 — 첫날 총자산이 제거분만큼
  //   줄어드는데 그걸 손실로 보이면 거짓말이 된다. 기준이 다른 두 날의 금액 델타는 내지 않는다(자가 해소:
  //   다음 날부터 양쪽 모두 dedup=1 이라 정상 계산). 수량이 아니라 표시 규칙만 멈춘다.
  const sameBasis = (!!today.dedup) === (!!prev.dedup);
  // [A1/자산 12-04] 부동산은 정의·보증금 합계가 같은 날끼리만 뺀다. 지문이 없는 과거 스냅샷과는 비교하지 않는다
  //   (모르면 빼지 않는다). 보증금은 둘 다 기록돼 있어야 하고 0.005억 이내로 같아야 한다.
  const realtySame = sameBasis
    && today.realtyDef != null && today.realtyDef === prev.realtyDef
    && today.depositUk != null && prev.depositUk != null
    && Math.abs(today.depositUk - prev.depositUk) < 0.005;
  const dOp = sameBasis && opdefOf(today) === opdefOf(prev) ? d('operating') : null;
  const dPen = d('pension');
  return {
    prevDate: prev.date,
    days: daysBetween,
    total: sameBasis ? d('total') : null,
    stock: d('stock'),
    etf: sameBasis ? d('etf') : null,
    realty: realtySame ? d('realty') : null,
    realtyInv: realtySame ? d('realtyInv') : null,   // [A1/자산] 투자 부동산 순액 델타(자산 지도 부동산(투자) 행·요약카드용)
    cash: d('cash'),
    // [S46 R0] 정의가 다른 날끼리는 운용 델타를 내지 않는다(적용 첫날 '+연금' 거짓 급등 방지).
    //   null 이면 화면은 기존 규칙대로 총자산 델타로 폴백하고 '· 총자산 기준'을 붙인다.
    operating: dOp,
    // [A2/자산 12-05] 머리 숫자 = 운용자산(연금·실거주 제외 — 대표 결정 12-05). opdef≥2 스냅샷의 operating 엔
    //   연금이 들어 있으므로 연금 델타를 빼고, opdef 1(연금 제외 정의)은 그대로. 하나라도 모르면 null(→ 총자산 폴백·라벨).
    operatingExPension: dOp == null ? null : (opdefOf(today) >= 2 ? (dPen == null ? null : dOp - dPen) : dOp),
    pension: dPen,
    residence: realtySame ? d('residence') : null,   // [A1/자산] 실거주 = 부동산 순액 − 투자 순액 → 같은 기준 가드
  };
}
