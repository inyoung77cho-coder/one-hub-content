// [S51] "요즘 안 보신 것" — 반향실 안전장치의 판정·상태(화면 없음, 순수 로직 + 저장).
//   관심 기반 수집은 많이 보는 것을 더 보게 만든다. 이 모듈은 '구조적으로 중요한데 최근 안 본 것' 한 줄을 고른다.
//
//   후보 = 두 축을 동시에 만족:
//     축1 관심 하위 — 최근 ECHO_UNSEEN_DAYS(14)일 동안 그 대상(또는 그 대상의 자산군 화면)에
//                     act·detail·dwell·tap 신호가 0회. (lib/interestLog.js 의 events 를 읽기만 한다)
//     축2 구조적 중요 — ECHO_IMPORTANCE: 운용자산 비중 5%↑ / 목표배분 이탈 10%p↑ / 누적손실 20%↑
//   ★ 일간 금액을 기준으로 쓰지 않는다(S50 과 같은 항목을 두 번 띄우게 된다).
//   ★ 점수·순위를 화면에 내지 않는다 — 화면 문구는 관찰된 사실(비중·이탈·손실·안 본 기간)만.
//   ★ 잔소리 방지(ECHO_GUARD): 같은 항목 14일 쿨다운 / 3번 띄웠는데 안 누르면 영구 중단 / 직접 '그만 보기'.
//     (S51 은 interestLog 에 ignored(−2)를 기록하지 않는다 — 무시가 점수를 깎아 더 자주 뜨는 고리를 만들지 않는다)
//   ★ 주기 = 주 1회(ECHO_PERIOD_DAYS). 판정한 날 하루 동안은 같은 결과를 보여 준다.
//   ★ 행동 기록이 ECHO_MIN_HISTORY_DAYS(14)일 미만이면 판정 자체를 하지 않는다(슬롯 없음).
//   ★[S53] 다른 기기에서 본 흔적(interestLog.getOtherDeviceScores — 기기별 점수 레코드 합, 28일 이내)도 '봤다'로 본다.
//     그 대상(또는 그 자산군 화면)의 다른 기기 합산 점수가 양수면 후보에서 뺀다. 점수엔 날짜가 없어서
//     14일 판정·"N주간" 문구·무시 횟수는 이 기기 events 그대로 쓰고, 다른 기기 점수는 '빼는 쪽'으로만 쓴다(더 조용해질 뿐).
//
//   상태 저장: localStorage `onehub_echo_state` 단일 키 + 내부 trader 필터(접미사 _A/_B 없음). SYNC_KEYS 등록.
//     { v:1, items:[{trader,id,shows,ignored,lastShown,checked,off:{day,reason}|null}], judged:[{trader,day,id|null,quiet}] }
//     off.reason: "user"(그만 보기) | "ignored"(3번 무시) — 첫 화면에서만 치운 것. 주간 리포트가 이 목록을 읽을 수 있다.
import { INTEREST_KEY, WINDOW_DAYS, dayStr, dayStart } from "./interestLog";
import { getTargetClass, computeClassDrift } from "./targetClass";

// [S51] 중요도 신호 — 한 곳에만 둔다.
export const ECHO_IMPORTANCE = {
  weightMin:   0.05,   // 운용자산 내 비중 5% 이상
  driftMinPp:  10,     // 목표 배분 이탈 10%p 이상
  lossMinPct:  20,     // 누적 손실 20% 이상
};
// [S51] 잔소리 방지 — 한 곳에만 둔다.
export const ECHO_GUARD = {
  cooldownDays:  14,   // 같은 항목은 14일 안에 다시 띄우지 않음
  maxShows:      3,    // 3번 띄웠는데 안 누르면 그 항목은 영구 중단
};
export const ECHO_PERIOD_DAYS = 7;         // 주 1회 판정
export const ECHO_UNSEEN_DAYS = 14;        // 관심 하위 = 최근 14일 신호 0회
export const ECHO_MIN_HISTORY_DAYS = 14;   // 행동 기록 14일 미만이면 슬롯 없음
export const ECHO_KEY = "onehub_echo_state";

const DAY = 86400000;
const ENGAGED = new Set(["act", "detail", "dwell", "tap"]);
// 탭 이동 경로 = S46 첫 화면·S50 과 같은 경로. 현금·실거주는 들어갈 화면이 없어 후보에서 뺀다.
export const CLASS_META = {
  stock: { label: "주식", icon: "📈", href: "/pwa?tab=portfolio" },
  etf: { label: "ETF", icon: "💹", href: "/pwa/etf" },
  realestate: { label: "부동산", icon: "🏠", href: "/pwa/realestate" },
  pension: { label: "연금", icon: "🏦", href: "/pwa/pension" },
};

const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
function dayStartOf(ds) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ds || ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
}
// 두 날짜 문자열 사이 일수(현지 자정 기준, DST 안전하게 반올림)
export function daysBetween(a, b) { return Math.round((dayStartOf(b) - dayStartOf(a)) / DAY); }

// ── interestLog 읽기(수정하지 않는다) ─────────────────────────────────────
export function readInterestEvents() {
  if (typeof window === "undefined") return [];
  try { const s = JSON.parse(localStorage.getItem(INTEREST_KEY) || "null"); return Array.isArray(s?.events) ? s.events : []; }
  catch { return []; }
}
// 이 trader 의 기록 일수(가장 오래된 기록일 ~ 오늘). 기록 없으면 0.
export function historyDays(events, trader, now = Date.now()) {
  let oldest = Infinity;
  for (const e of events || []) if (e && e.trader === trader && Number.isFinite(e.ts)) oldest = Math.min(oldest, e.ts);
  return oldest === Infinity ? 0 : Math.round((dayStart(now) - oldest) / DAY);
}
// 후보를 '봤다'로 인정하는 이벤트: 그 대상 자체, 또는 그 대상의 자산군 화면.
function matches(e, c) {
  if (c.kind === "class") return (e.kind === "class" && e.target === c.classKey) || e.kind === c.classKey;
  return (e.kind === c.kind && String(e.target).toUpperCase() === c.target) || (e.kind === "class" && e.target === c.classKey);
}
// 마지막으로 본 날(ms, 현지 자정) — 없으면 null
export function lastSeenTs(events, trader, c) {
  let last = null;
  for (const e of events || []) {
    if (!e || e.trader !== trader || !ENGAGED.has(e.sig) || !matches(e, c)) continue;
    if (last == null || e.ts > last) last = e.ts;
  }
  return last;
}

// ── 후보 만들기 — 금액·비중은 이미 계산된 값을 그대로 받는다(자산 합산 없음) ──────────────
//   ledger: getLedger() 결과 · etfLive: fetchLiveEtfKrw() 결과(byTicker) · etfReport: /api/pwa/etf/report(서버 손익률)
//   stockPositions: allHoldings.getAllStockPositions() 결과 · target: getTargetClass()
export function buildCandidates({ ledger, etfLive, etfReport, stockPositions, target } = {}) {
  const bd = ledger?.breakdown || {};
  const opUk = num(bd.operating_uk);
  if (!(opUk > 0)) return [];
  const opWon = opUk * 1e8;
  const residence = num(bd.residence_uk) || 0;
  // 목표 배분 이탈 — targetClass.computeClassDrift 재사용(today.js 와 같은 운용 breakdown: 실거주 제외)
  const opClass = {
    stock: num(bd.stock_uk) || 0,
    etf: num(bd.etf_uk) || 0,
    realestate: Math.max(0, (num(bd.realestate_uk) || 0) - residence),
    cash: num(bd.cash_uk) || 0,
  };
  const drift = computeClassDrift(opClass, target === undefined ? getTargetClass() : target) || [];
  const driftOf = (k) => { const d = drift.find((x) => x.key === k); return d ? d.drift : null; };
  const out = [];
  const classUk = { stock: opClass.stock, etf: opClass.etf, realestate: opClass.realestate, pension: num(bd.pension_uk) };
  Object.entries(CLASS_META).forEach(([k, meta]) => {
    const uk = classUk[k];
    if (!(uk > 0)) return;
    out.push({ id: `class:${k}`, kind: "class", target: k, classKey: k, label: meta.label, icon: meta.icon, href: meta.href,
      amountUk: uk, weight: uk / opUk, drift: driftOf(k), lossPct: null });
  });
  // ETF 종목 — 금액은 etfLive 가 합산에 넣은 종목별 평가액, 손익률은 서버 report 값(없으면 null)
  const rep = new Map(((etfReport && etfReport.positions) || []).map((p) => [String(p.ticker || "").toUpperCase(), p]));
  Object.entries(etfLive?.byTicker || {}).forEach(([tk, krw]) => {
    const t = String(tk).toUpperCase(); const v = Number(krw) || 0;
    if (!(v > 0)) return;
    const p = rep.get(t);
    out.push({ id: `etf:${t}`, kind: "etf", target: t, classKey: "etf", label: t, icon: "💹", href: "/pwa/etf",
      amountWon: v, weight: v / opWon, drift: null, lossPct: p && num(p.total_pnl_pct) != null ? num(p.total_pnl_pct) : null });
  });
  // 국내 주식 — 포지션의 수량×현재가(S50 과 같은 금액), 손익률은 포지션 값
  const st = new Map();
  (stockPositions || []).forEach((p) => {
    const code = String(p?.code || "").toUpperCase();
    if (!code || (p.ccy && p.ccy !== "KRW")) return;
    const v = Number(p.qty) > 0 && Number(p.current_price) > 0 ? Number(p.qty) * Number(p.current_price) : 0;
    if (!(v > 0)) return;
    const prev = st.get(code);
    st.set(code, { name: p.name || prev?.name || code, v: (prev?.v || 0) + v, loss: num(p.pnl_rate) ?? prev?.loss ?? null });
  });
  st.forEach((s, code) => out.push({ id: `stock:${code}`, kind: "stock", target: code, classKey: "stock", label: s.name, icon: "📈",
    href: "/pwa?tab=portfolio", amountWon: s.v, weight: s.v / opWon, drift: null, lossPct: s.loss }));
  // 축2 표시
  out.forEach((c) => {
    c.reasons = [];
    if (c.weight >= ECHO_IMPORTANCE.weightMin) c.reasons.push("weight");
    if (c.drift != null && Math.abs(c.drift) >= ECHO_IMPORTANCE.driftMinPp) c.reasons.push("drift");
    if (c.lossPct != null && c.lossPct <= -ECHO_IMPORTANCE.lossMinPct) c.reasons.push("loss");
    c.important = c.reasons.length > 0;
  });
  return out;
}

// ── 상태 ────────────────────────────────────────────────────────────────
export function emptyState() { return { v: 1, items: [], judged: [] }; }
export function readEchoState() {
  if (typeof window === "undefined") return emptyState();
  try {
    const s = JSON.parse(localStorage.getItem(ECHO_KEY) || "null");
    if (!s || typeof s !== "object") return emptyState();
    return { v: 1, items: Array.isArray(s.items) ? s.items : [], judged: Array.isArray(s.judged) ? s.judged : [] };
  } catch { return emptyState(); }
}
// 저장 + 기기 동기화 예약(syncManager 는 onehub-assets-change 에서 push 한다). 상태가 바뀔 때만 부른다(주 1회·그만 보기).
export function writeEchoState(s) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(ECHO_KEY, JSON.stringify(s)); } catch {}
  try { window.dispatchEvent(new Event("onehub-assets-change")); } catch {}
}
const itemOf = (s, trader, id) => s.items.find((x) => x.trader === trader && x.id === id);
function upsertItem(s, trader, id) {
  let it = itemOf(s, trader, id);
  if (!it) { it = { trader, id, shows: 0, ignored: 0, lastShown: null, checked: true, off: null }; s.items.push(it); }
  return it;
}

// "N주간" / "최근 4주간" — 기록 없으면 관측 창(최근 28일 또는 기록 일수)만큼만 말한다(단정 금지).
export function unseenPhrase(lastTs, histDays, now = Date.now()) {
  if (lastTs != null) {
    const d = Math.round((dayStart(now) - lastTs) / DAY);
    return d >= 14 ? `${Math.floor(d / 7)}주간` : `${d}일간`;
  }
  const win = Math.min(WINDOW_DAYS, histDays);
  return win >= 28 ? "최근 4주간" : `최근 ${win}일간`;
}

// ── 판정 ────────────────────────────────────────────────────────────────
//   반환 { mode: "none"|"item"|"quiet", item?, state, changed }
//   none = 그리지 않음(기록 부족·이번 주 아님·예산 초과·전부 쿨다운/중단).
// [S53] 다른 기기 합산 점수에서 이 후보(또는 그 자산군 화면)를 본 흔적이 있는가(양수).
export function seenElsewhere(remoteScores, c) {
  const rs = remoteScores || {};
  const pos = (k) => Number(rs[k]) > 0;
  if (c.kind === "class") return pos(`class:${c.classKey}`) || Object.keys(rs).some((k) => k.startsWith(`${c.classKey}:`) && pos(k));
  return pos(`${c.kind}:${c.target}`) || pos(`class:${c.classKey}`);
}

export function judgeEcho({ state, cands, events, trader, now = Date.now(), budgetOk, remoteScores = {} }) {
  const s = JSON.parse(JSON.stringify(state || emptyState()));
  const today = dayStr(now);
  const hist = historyDays(events, trader, now);
  if (hist < ECHO_MIN_HISTORY_DAYS) return { mode: "none", why: "history", state: s, changed: false };
  const byId = new Map(cands.map((c) => [c.id, c]));
  const seenSince = (c, ds) => { const t = lastSeenTs(events, trader, c); return t != null && t >= dayStartOf(ds); };
  const view = (c) => ({ ...c, unseen: unseenPhrase(lastSeenTs(events, trader, c), hist, now) });

  // 오늘 이미 판정 → 같은 결과(예산·끔·오늘 봄이면 숨김). 노출 횟수는 다시 세지 않는다.
  const j = s.judged.find((x) => x.trader === trader);
  if (j && j.day === today) {
    if (!budgetOk) return { mode: "none", why: "budget", state: s, changed: false };
    if (j.quiet) return { mode: "quiet", state: s, changed: false };
    const c = j.id ? byId.get(j.id) : null;
    const it = j.id ? itemOf(s, trader, j.id) : null;
    if (!c || it?.off || seenSince(c, today) || seenElsewhere(remoteScores, c)) return { mode: "none", why: "resolved", state: s, changed: false };
    return { mode: "item", item: view(c), state: s, changed: false };
  }
  if (j && daysBetween(j.day, today) < ECHO_PERIOD_DAYS) return { mode: "none", why: "period", state: s, changed: false };
  if (!budgetOk) return { mode: "none", why: "budget", state: s, changed: false }; // 판정을 하루 미룬다(기록 안 함)

  // 지난 노출의 무시 여부 정리 — 노출 뒤 한 번이라도 봤으면 무시 0으로, 아니면 +1. maxShows 번 무시면 영구 중단.
  s.items.filter((x) => x.trader === trader && !x.checked && x.lastShown && !x.off).forEach((x) => {
    const c = byId.get(x.id) || { id: x.id, kind: x.id.split(":")[0], target: x.id.split(":").slice(1).join(":"), classKey: x.id.startsWith("class:") ? x.id.slice(6) : x.id.startsWith("etf:") ? "etf" : "stock" };
    if (seenSince(c, x.lastShown)) x.ignored = 0; else x.ignored = (x.ignored || 0) + 1;
    x.checked = true;
    if (x.ignored >= ECHO_GUARD.maxShows) x.off = { day: today, reason: "ignored" };
  });

  const unseenCut = dayStart(now) - (ECHO_UNSEEN_DAYS - 1) * DAY; // 오늘 포함 최근 14일
  const importantUnseen = cands.filter((c) => c.important && !((lastSeenTs(events, trader, c) ?? -Infinity) >= unseenCut));
  const eligible = importantUnseen.filter((c) => {
    if (seenElsewhere(remoteScores, c)) return false; // [S53] 다른 기기에서 봤다
    const it = itemOf(s, trader, c.id);
    if (it?.off) return false;
    if (it?.lastShown && daysBetween(it.lastShown, today) < ECHO_GUARD.cooldownDays) return false;
    return true;
  }).sort((a, b) => b.weight - a.weight);

  const pick = eligible[0] || null;
  // 조용할 때 = 중요한 것을 최근 14일 안에 전부 봤을 때만. (쿨다운·중단으로만 비었으면 '다 봤다'가 거짓이라 그리지 않는다)
  const quiet = !pick && importantUnseen.length === 0;
  s.judged = s.judged.filter((x) => x.trader !== trader);
  s.judged.push({ trader, day: today, id: pick ? pick.id : null, quiet });
  if (pick) {
    const it = upsertItem(s, trader, pick.id);
    it.shows = (it.shows || 0) + 1; it.lastShown = today; it.checked = false;
  }
  if (pick) return { mode: "item", item: view(pick), state: s, changed: true };
  return { mode: quiet ? "quiet" : "none", why: quiet ? undefined : "suppressed", state: s, changed: true };
}

// "이 항목 그만 보기" — 영구 중단(reason "user"). 주간 리포트가 off 목록을 읽을 수 있게 남긴다.
export function dismissEcho(state, trader, id, now = Date.now()) {
  const s = JSON.parse(JSON.stringify(state || emptyState()));
  const it = upsertItem(s, trader, id);
  it.off = { day: dayStr(now), reason: "user" };
  return s;
}
