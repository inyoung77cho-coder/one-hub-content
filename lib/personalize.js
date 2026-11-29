// [S55] 성향 반영 — 관심 점수(S48·S53)로 '순서·펼침'을 아주 조금만 바꾼다.
//   ★첫 화면 3줄(주식·ETF·부동산) 순서는 바꾸지 않는다(지시서 §1, 위치 기억). 여기엔 그 기능이 없다.
//   적용 지점은 세 곳뿐:
//     A  S50 큰 줄 동점 타이브레이커 — 금액 차이가 큰 쪽의 S50_TIE_RATIO 이내일 때만 관심 높은 쪽이 위(components/TodayChangesSlot.js)
//     B  첫 화면 접힌 줄(연금·현금) 중 하나만 펼치기 — 비중 EXPAND_MIN_WEIGHT 이상 · 점수 > 0 · 실거주 제외(pages/pwa/home.js)
//     C  ETF '내 ETF' 목록 정렬 — 설정에서 켜는 옵션 · 기본 꺼짐 · 순서만 바꾼다(pages/pwa/etf.js)
//   ★잠금: 이 기기의 관심 기록이 MIN_HISTORY_DAYS(14)일 미만이면 A·B·C 전부 동작하지 않는다(종전 화면 그대로).
//     기록 일수는 S51 과 같은 기준(echoGuard.historyDays — 이 기기 events 의 가장 오래된 날 ~ 오늘).
//   ★재평가 주 1회: 판단에 쓰는 점수는 '이번 주(월요일 시작) 첫 평가 때의 합산 점수(getMergedInterestScores)' 스냅숏.
//     주중에는 점수가 바뀌어도 순서·펼침이 바뀌지 않는다. 기기마다 같은 달력 주 경계를 쓴다(기기 간 엇갈림 최소화).
//   ★점수는 화면에 숫자로 보여주지 않는다(S48). 설명은 행동 사실로만("최근 자주 보신 항목").
//   ★설정·스냅숏은 기기별 — lib/syncManager.js SYNC_KEYS 에 넣지 않는다(취향은 기기마다, 판단 근거인 점수는 S53 이 이미 동기화).
//   ★lib/interestLog.js · lib/echoGuard.js 는 읽기만 한다.
import { getMergedInterestScores, dayStart } from "./interestLog";
import { historyDays, readInterestEvents } from "./echoGuard";
import { getTrader } from "./trader";
import { getSyncState, SYNC_EVENT } from "./syncManager"; // 읽기만(수정 금지 영역)

// ── 상수(한 곳) ─────────────────────────────────────────────────────────
export const S50_TIE_RATIO = 0.10;       // A: 금액 차이가 더 큰 쪽의 10% 이내면 동점
export const EXPAND_MIN_WEIGHT = 0.10;   // B: 운용자산 대비 비중 10% 이상만 펼침
export const MIN_HISTORY_DAYS = 14;      // 잠금: 관심 기록 14일 미만이면 개인화 없음
export const REEVAL = "weekly";          // 재평가 주기 = 달력 주(월요일 시작) 1회
export const SWAP_MIN_RATIO = 1.25;      // B: 지난주 펼친 줄을 바꾸려면 새 후보 점수가 1.25배 이상이고
export const SWAP_MIN_GAP = 3;           //    차이가 3(상세 화면 한 번 = 3) 이상일 때만 — 근소한 차이로 바뀌지 않게
export const EXPANDABLE = Object.freeze(["pension", "cash"]); // B 후보(★실거주 제외 — 못 파는 자산, 판단 대상 아님)

export const PREFS_KEY = "onehub_personalize";            // { off: bool, listSort: bool } — 기기별
export const SNAP_KEY = "onehub_personalize_snap";        // { trader, week, scores, expand, prevExpand } — 기기별
export const PREFS_EVENT = "onehub-personalize-change";
// 화면이 다시 판정해야 하는 신호: 설정 변경 · 동기화 완료(다른 기기 점수가 막 들어왔을 수 있다)
export const RECHECK_EVENTS = Object.freeze([PREFS_EVENT, SYNC_EVENT]);
export function onRecheck(fn) {
  if (typeof window === "undefined") return () => {};
  RECHECK_EVENTS.forEach((t) => window.addEventListener(t, fn));
  return () => RECHECK_EVENTS.forEach((t) => window.removeEventListener(t, fn));
}
export const EXPLAIN_LINE = "최근 4주간 어떤 자산을 열어보셨는지로 순서를 정합니다";
export const EXPAND_NOTE = "최근 자주 보신 항목";

const DAY = 86400000;

// ── 설정 ────────────────────────────────────────────────────────────────
export function getPrefs() {
  const d = { off: false, listSort: false }; // ★C 기본 꺼짐
  if (typeof window === "undefined") return d;
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    return { off: !!(p && p.off), listSort: !!(p && p.listSort) };
  } catch { return d; }
}
export function setPrefs(patch) {
  const next = { ...getPrefs(), ...(patch || {}) };
  const clean = { off: !!next.off, listSort: !!next.listSort };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(clean)); } catch {}
  try { window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: clean })); } catch {}
  return clean;
}

// ── 주 경계(월요일 시작, 현지 자정) ─────────────────────────────────────
export function weekKey(now = Date.now()) {
  const d = new Date(dayStart(now));
  const dow = (d.getDay() + 6) % 7; // 월=0 … 일=6
  d.setDate(d.getDate() - dow);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ── 잠금 판정(순수) ─────────────────────────────────────────────────────
export function isUnlocked(events, trader, now = Date.now()) {
  return historyDays(events, trader, now) >= MIN_HISTORY_DAYS;
}

// ── 주간 스냅숏 ─────────────────────────────────────────────────────────
function readSnap() {
  try { const s = JSON.parse(localStorage.getItem(SNAP_KEY) || "null"); return s && typeof s === "object" ? s : null; } catch { return null; }
}
function writeSnap(s) { try { localStorage.setItem(SNAP_KEY, JSON.stringify(s)); } catch {} }

// 이번 주 판단 점수. 개인화를 쓰지 않는 경우(끔·잠금·서버 렌더)는 null → 호출 쪽은 종전 동작.
//   opts.now·opts.events·opts.merged 는 검증용 주입.
export function getWeeklyScores(trader, opts = {}) {
  if (typeof window === "undefined") return null;
  if (getPrefs().off) return null;
  const tr = trader || getTrader();
  const now = opts.now ?? Date.now();
  const events = opts.events ?? readInterestEvents();
  if (!isUnlocked(events, tr, now)) return null;
  const week = weekKey(now);
  const snap = readSnap();
  if (snap && snap.trader === tr && snap.week === week && snap.scores && typeof snap.scores === "object") return snap.scores;
  // ★스냅숏은 동기화가 끝난(ready) 뒤에만 만든다 — 그 전에 굳히면 다른 기기 점수(S53)가 한 주 내내 빠진다.
  //   pending = 아직 모름 → 개인화 없음(종전). offline = 지난 동기화 때 받은 레코드로 계산만 하고 굳히지 않는다(다음 ready 때 굳힘).
  const st = opts.syncState ?? (() => { try { return getSyncState(); } catch { return "pending"; } })();
  if (st === "pending") return null;
  const scores = opts.merged ?? getMergedInterestScores(tr);
  if (st !== "ready") return scores;
  // 지난주 펼친 줄은 다음 주 교체 판단(명확히 높을 때만)에 쓰려고 넘겨 둔다.
  const prevExpand = snap && snap.trader === tr ? (snap.week === week ? snap.prevExpand ?? null : snap.expand ?? null) : null;
  writeSnap({ trader: tr, week, scores, expand: undefined, prevExpand });
  return scores;
}

// ── 점수 읽기(순수) ─────────────────────────────────────────────────────
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// 자산군 점수 = 자산군 화면(class:<k>) + 그 자산군 대상들(<k>:*)
export function classScore(scores, cls) {
  if (!scores) return 0;
  let s = n(scores[`class:${cls}`]);
  const pre = `${cls}:`;
  for (const [k, v] of Object.entries(scores)) if (k.startsWith(pre)) s += n(v);
  return s;
}
// 대상 점수(종목·ETF) — kind 를 모르면 stock·etf 둘 다 본다(같은 코드가 두 번 잡히지 않게 큰 쪽)
export function targetScore(scores, kind, target) {
  if (!scores || target == null) return 0;
  const t = String(target).toUpperCase();
  const pick = (k) => {
    let best = 0;
    for (const [key, v] of Object.entries(scores)) if (key.toUpperCase() === `${k}:${t}`.toUpperCase()) best = Math.max(best, n(v));
    return best;
  };
  return kind ? pick(kind) : Math.max(pick("stock"), pick("etf"));
}

// ── A: 동점 타이브레이커(순수) ──────────────────────────────────────────
//   items 는 이미 '금액 절대값 큰 순'. 이웃한 두 줄의 차이가 큰 쪽의 S50_TIE_RATIO 이내이고
//   아래 줄의 관심 점수가 '더 높을 때만' 한 칸 바꾼다(한 번 훑기 — 금액 순서를 크게 흔들지 않는다).
//   scoreOf(item) 가 없거나 scores 가 null 이면 그대로 돌려준다.
export function tieBreak(items, scoreOf) {
  const a = (items || []).slice();
  if (!scoreOf) return a;
  for (let i = 0; i + 1 < a.length; i++) {
    const x = Math.abs(n(a[i].amt)), y = Math.abs(n(a[i + 1].amt));
    const big = Math.max(x, y);
    if (!(big > 0) || x - y > big * S50_TIE_RATIO) continue;
    if (scoreOf(a[i + 1]) > scoreOf(a[i])) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; i++; } // 바꾼 줄은 다시 비교하지 않는다
  }
  return a;
}

// ── B: 펼칠 줄 하나(순수) ───────────────────────────────────────────────
//   rows: [{ key, val }] · operatingUk: 운용자산(원장 값) · prevKey: 지난주 펼친 줄
//   후보 = EXPANDABLE · 비중 ≥ EXPAND_MIN_WEIGHT · 점수 > 0. 점수 최고 하나. 지난주 것이 아직 후보면
//   새 후보가 '명확히' 높을 때만(SWAP_MIN_RATIO·SWAP_MIN_GAP) 바꾼다. 없으면 null(전부 접힘 = 종전).
export function chooseExpand(scores, rows, operatingUk, prevKey = null) {
  if (!scores || !(n(operatingUk) > 0)) return null;
  const cands = (rows || [])
    .filter((r) => r && EXPANDABLE.includes(r.key) && r.val != null && n(r.val) / n(operatingUk) >= EXPAND_MIN_WEIGHT)
    .map((r) => ({ key: r.key, s: classScore(scores, r.key) }))
    .filter((c) => c.s > 0);
  if (!cands.length) return null;
  const best = cands.reduce((m, c) => (c.s > m.s ? c : m), cands[0]);
  const prev = prevKey ? cands.find((c) => c.key === prevKey) : null;
  if (prev && best.key !== prev.key && !(best.s >= prev.s * SWAP_MIN_RATIO && best.s - prev.s >= SWAP_MIN_GAP)) return prev.key;
  return best.key;
}

// 첫 화면용: 이번 주 펼칠 줄(주중 고정). 이번 주에 처음 정한 값을 저장해 두고 그대로 쓴다.
//   단 그 줄이 지금 후보 조건(비중·점수)을 잃었으면 펼치지 않는다(다른 줄로 바꾸지도 않는다 — 다음 주 재평가).
export function getWeeklyExpand(trader, rows, operatingUk, opts = {}) {
  const scores = getWeeklyScores(trader, opts);
  if (!scores) return null;
  const snap = readSnap();
  const tr = trader || getTrader();
  if (!snap || snap.trader !== tr || snap.week !== weekKey(opts.now ?? Date.now())) {
    // 아직 굳히지 않은 주(offline) — 지난주 것을 기준으로 계산만(저장 안 함)
    return chooseExpand(scores, rows, operatingUk, snap && snap.trader === tr ? snap.expand ?? null : null);
  }
  if (snap.decided !== true) {
    // 운용자산을 아직 모르면(로딩) 정하지 않는다 — 다음 렌더에 다시.
    if (!(n(operatingUk) > 0)) return null;
    const key = chooseExpand(scores, rows, operatingUk, snap.prevExpand ?? null);
    writeSnap({ ...snap, expand: key, decided: true });
    return key;
  }
  const still = snap.expand ? chooseExpand(scores, (rows || []).filter((r) => r.key === snap.expand), operatingUk) : null;
  return still === snap.expand ? snap.expand : null;
}

// ── C: 목록 정렬(순수) ──────────────────────────────────────────────────
//   점수 높은 순, 같으면 원래 순서(안정 정렬). 점수 전부 0 이하면 원래 순서 그대로.
export function sortByInterest(list, scoreOf) {
  const a = (list || []).map((x, i) => ({ x, i, s: n(scoreOf(x)) }));
  if (!a.some((e) => e.s > 0)) return (list || []).slice();
  return a.sort((p, q) => q.s - p.s || p.i - q.i).map((e) => e.x);
}

// C 를 쓸지: 끔·잠금이면 null, 켜져 있으면 이번 주 점수
export function getListSortScores(trader, opts = {}) {
  const p = getPrefs();
  if (p.off || !p.listSort) return null;
  return getWeeklyScores(trader, opts);
}
