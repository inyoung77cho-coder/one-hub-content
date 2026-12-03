// [기기 동기화] PC↔모바일 자산 입력을 네트워크로 정합.
//   설계(v2): 앱 로드 시 원격 상태를 pull → 로컬과 '키 단위 병합'(union) → 반영, 로컬 변경 시 debounce push.
//   백엔드(/api/user/state) 미배포/오프라인이면 조용히 로컬만 사용(기존 동작, 회귀 없음).
//
//   ★v2 변경 이유(버그 수정): 구버전은 "모바일 우선" 규칙이라
//     · 모바일은 PC가 쓴 원격을 절대 받지 않고(mobileWinsBlock) 자기 로컬만 덮어씀 → 두 기기가 영영 다름
//     · 새 기기(빈 로컬)로 로그인하면 빈 payload 를 서버에 push → 기존 데이터 소실
//   v2는 기기 우선순위를 없애고, 키 단위로 합친다:
//     · 양쪽에 있고 값이 다른 키 → 더 최근에 갱신된 쪽(updatedAt) 채택(LWW)
//     · 한쪽에만 있는 키 → 그대로 보존(union) → 서로 다른 기기에서 입력한 항목도 합쳐짐
//     · '빈 로컬'은 절대 원격을 덮어쓰지 않음(소실 방지)
import { getTrader } from "./trader";
import { RECORD_SYNC_KEYS, TOMB_KEY, mergeTombstones, mergeRecordArray } from "./recordSync";

// 동기화 대상 localStorage 키(자산 입력 관련만)
const SYNC_KEYS = [
  "onehub_onboard_assets",
  "onehub_etf_holdings",
  "onehub_stock_holdings",
  "onehub_re_my_property",
  "onehub_re_my",
  "onehub_re_scope",
  "onehub_re_budget",
  "onehub_re_jeonse",
  "onehub_re_properties",   // [S37-5] 투자용 부동산(보증금 차감) — ledger.js:220 이 읽어 총자산에 반영. 미동기화 시 기기 바꾸면 보증금 차감이 사라져 총자산이 달라졌다.
  "onehub_pension_contrib",
  "onehub_etf_acct_filter",
  "onehub_etf_last_acct",
  "onehub_asset_history_A", // [S22-3] 총자산 일별 곡선(trader A) — 기기 변경·캐시 삭제에도 곡선 보존(해자)
  "onehub_asset_history_B", // [S22-3] 총자산 일별 곡선(trader B)
  "onehub_visit_days_A",    // [S23 T-10] 방문일·판단 기록일 계기판(trader A) — 주간 리포트가 읽음
  "onehub_visit_days_B",    // [S23 T-10] 방문일·판단 기록일 계기판(trader B)
  "onehub_funnel_A",        // [S30-8] 가입 깔때기 이정표(trader A) — 서버 user_state 로 올라가 운영자가 봄
  "onehub_funnel_B",        // [S30-8] 가입 깔때기 이정표(trader B)
  "onehub_life_stage",      // [S31-4] 생애 단계(축적/전환/인출) — 오늘 화면·인출 계획이 읽음
  "onehub_withdraw",        // [S31-4/5] 인출 입력(월 생활비·연금·배당) — 기기 간 동기화
  "onehub_tokens_A",        // [S24-12] 활동 토큰(trader A) — 현금 가치 없음, gameWallet 과 분리
  "onehub_tokens_B",        // [S24-12] 활동 토큰(trader B)
  "onehub_vocab_A",         // [S25-7] 내 단어장(trader A) — 폰에서 담고 PC에서 복습
  "onehub_vocab_B",         // [S25-7] 내 단어장(trader B)
  "onehub_target_class",    // [S22-4] 자산군(주식·ETF·부동산·현금) 목표 배분 — 이탈 판정 기준
  "onehub_target_alloc",    // [2026-08-22] ETF 목표 배분(리밸런싱 기준) — 기기 간 미동기화였음
  "onehub_etf_realized",    // [2026-08-22] ETF 실현손익 기록(손익통산 계산용) — 기기 간 미동기화였음
  "onehub_etf_other",       // [2026-08-23] 기타 금융자산(펀드·디폴트옵션 등 티커 없는 보유)
  "onehub_duel_base",       // [2026-08-23] 포트폴리오 대결 — 시작 시점 기준(KIS 실보유 또는 1500만원)
  "onehub_duel_decisions",  // [2026-08-23] 포트폴리오 대결 — 매수/매도 수용·거부 결정 로그
  "onehub_duel_snapshots",  // [2026-08-23] 포트폴리오 대결 — 일별 마크투마켓 스냅샷(차트용)
  // [M3-확장] 계정 데이터 추가 서버화 — 모두 단일 키(내부 항목별 trader 필터)라 안전.
  "onehub_ai_vs_me",       // 나 vs AI 판단 기록(verdictLedger)
  "onehub_game_seed",      // 가상 대결 게임 지갑(gameWallet)
  "onehub_rec_scores",     // 추천 종목 점수 기록
  "onehub_rec_seen",       // 추천 열람 기록
  "onehub_onboarded",       // [S57-1] 온보딩 완료 표시("1") — 스칼라라 통값 LWW. 재로그인·새 기기에서 위저드로 튕기지 않게. ★onehub_profile 은 넣지 않는다
  "onehub_interest_scores", // [S53] 기기별 관심 점수(레코드 병합 — RECORD_SYNC_KEYS). ★onehub_interest(events 원시 로그)·onehub_device_id 는 넣지 않는다
  "onehub_echo_state",      // [S51] 요즘 안 보신 것 — 노출 횟수·그만 보기(단일 키 + 내부 trader). 기기를 바꿔도 끈 항목 유지
  "onehub_debts",           // [W1/자산] 부채(순자산 계산용) — 단일 키 + 내부 trader(lib/debt.js). ledger 가 debt_uk·net_uk 로 낸다(total_uk 불변)
  "onehub_re_report_notes", // [S47-4] 리포트 요점(운영자 개인 기록) — user_state 테넌트별 저장·기기 간 유지. ledger 미반영
  TOMB_KEY,                // [C-4 1단계] 삭제 로그(레코드 단위 병합의 tombstone) — 기기 간 삭제 반영에 필요
];
const META = "onehub_sync_meta";

// [S58/자산] 받아오기 제한·재시도 간격 — 숫자는 여기 한 곳.
//   EVAL F-02: 6초에 끊긴 뒤 재시도가 없어, 느린 통신의 새 기기는 서버 자료를 영영 못 받고
//   그 상태의 편집이 서버 묶음(서버는 통째 교체 — account_api.py post_user_state)을 덮어썼다.
export const SYNC_PULL_TIMEOUT_MS = 10000;
export const SYNC_RETRY_STEPS_MS = Object.freeze([10000, 30000, 60000]); // 이후 마지막 값 간격으로 반복
// [S58/자산] 여러 칸을 한 값으로 묶은 키 — 보류 편집을 합칠 때만 '칸 단위'로 합친다(서버 칸 위에 로컬에서 값이 있는 칸만 덮어쓰기).
//   서버 자료를 못 받은 기기는 이 키를 빈 객체에서 시작해 {cash_uk} 처럼 일부 칸만 만든다. 통값으로 이기면 다른 기기의 칸(예: realestate_uk)이 지워진다.
//   보류가 없으면(평소) 종전 통값 LWW 그대로 — mergePayloads 규칙은 바꾸지 않는다.
const PENDING_FIELD_MERGE_KEYS = Object.freeze(["onehub_onboard_assets"]);
export function mergePendingFields(localStr, remoteStr) {
  let l, r;
  try { l = JSON.parse(localStr); r = JSON.parse(remoteStr); } catch { return localStr; }
  if (!l || !r || typeof l !== "object" || typeof r !== "object" || Array.isArray(l) || Array.isArray(r)) return localStr;
  const out = { ...r };
  Object.keys(l).forEach((k) => { if (l[k] != null) out[k] = l[k]; });
  return JSON.stringify(out);
}

// [S19-1] 동기화 상태 공개 — 화면이 '아직 원격 데이터가 안 왔다'를 알 수 있어야 한다.
//   pending: 최초 pull 진행 중 / ready: 병합 완료 / offline: 백엔드 미도달(로컬만 사용)
//   ★ initSync 의 모든 종료 경로에서 반드시 확정하고 1회 발화한다(try/finally 로 보장).
//     이 확정을 놓치면 원장이 3.5초를 기다렸다가 매번 SYNC_PENDING 으로 떨어진다.
//   문제의 실체(2026-08-30 실측): 로그인 직후 로컬이 비어 있는 상태에서 getLedger 가 먼저 돌아
//     총자산 10.64억(부동산 미입력)로 확정 → 수 초 뒤 39.44억으로 바뀌었다. 새 기기 첫 로그인마다 재현.
export const SYNC_EVENT = "onehub-sync-ready";
let _syncState = "pending";
export function getSyncState() { return _syncState; }
// [S27] push(로컬→서버 저장) 실패를 화면이 알 수 있게 공개. 지금까진 catch{} 로 조용히 죽었다.
//   null=정상 / "offline"=네트워크 실패 / "server"=서버가 저장 거부(HTTP 오류·ok:false).
//   [S58/자산] "pending_pull"=아직 서버 자료를 받아오지 못해 올리지 않고 이 기기에만 보류 중.
//   이 값이 있으면 "이 기기에만 저장됨"을 고지해 다른 기기·리포트에 반영 안 됨을 사용자가 인지한다.
export const SYNC_PUSH_EVENT = "onehub-sync-push";
let _pushError = null;
export function getPushError() { return _pushError; }
function setPushError(err) {
  if (_pushError === err) return;
  _pushError = err;
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new CustomEvent(SYNC_PUSH_EVENT, { detail: { error: err } })); }
  catch { try { window.dispatchEvent(new Event(SYNC_PUSH_EVENT)); } catch {} }
}
// 로컬에 이미 자산 데이터가 있으면(재방문) 원격을 기다릴 이유가 없다 — 첫 화면 체감 속도 회귀 방지.
// [S57] '재방문 증거' = 사용자가 직접 넣는 자산 키만(화이트리스트). 앱이 저절로 쓰는 동기화 키
//   (방문 기록·깔때기·토큰·관심 점수·쿨다운·온보딩 표시·삭제 로그 …)까지 세면, 갓 로그인한 빈 기기도 앱이 켜지자마자
//   '로컬에 자산 있음'이 되어 원장이 동기화를 기다리지 않고 빈 총자산을 확정했다(S19-1 대기 무력화 — 실측).
//   lib/onboardState.js(첫 진입 판정)도 같은 목록을 쓴다. 원장이 읽는 자산 입력 키 + 대표 단지.
export const ASSET_SYNC_KEYS = ["onehub_onboard_assets", "onehub_stock_holdings", "onehub_etf_holdings", "onehub_etf_other", "onehub_re_properties", "onehub_re_my_property"];
export function hasLocalAssets() {
  if (typeof window === "undefined") return false;
  return ASSET_SYNC_KEYS.some((k) => { try { return localStorage.getItem(k) != null; } catch { return false; } });
}
function settleSync(state) {
  _syncState = state;
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { state } })); }
  catch { try { window.dispatchEvent(new Event(SYNC_EVENT)); } catch {} }
}

// [S57-1] 동기화 대기 공통 — lib/ledger.js(원장 확정)와 lib/onboardState.js(첫 진입 판정)가 같이 쓴다.
//   기다리는 경우는 '아직 pending 이고 skipIf() 가 거짓일 때'뿐. 상한 SYNC_WAIT_MS 가 지나면 "pending" 으로 끝낸다.
//   반환: getSyncState() 값("ready"|"offline"|...) · skipIf 참이면 "local" · 타임아웃이면 "pending".
export const SYNC_WAIT_MS = 3500;
export function waitForSync(skipIf) {
  if (typeof window === "undefined") return Promise.resolve("ready");
  let st;
  try { st = getSyncState(); } catch { return Promise.resolve("ready"); }
  if (st !== "pending") return Promise.resolve(st);
  try { if (skipIf && skipIf()) return Promise.resolve("local"); } catch {}
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return; done = true;
      clearTimeout(t);
      try { window.removeEventListener(SYNC_EVENT, onReady); } catch {}
      resolve(v);
    };
    const onReady = () => finish(getSyncState());
    const t = setTimeout(() => finish("pending"), SYNC_WAIT_MS);
    try { window.addEventListener(SYNC_EVENT, onReady); } catch { finish("pending"); }
  });
}

function deviceType() {
  if (typeof window === "undefined") return "pc";
  try {
    const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone;
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(window.navigator.userAgent || "");
    // standalone(설치형)은 PC에서도 참일 수 있으므로 UA 로 최종 판정(라벨 용도).
    return mobileUA ? "mobile" : (standalone ? "app" : "pc");
  } catch { return "pc"; }
}

function readPayload() {
  const p = {};
  SYNC_KEYS.forEach((k) => { try { const v = localStorage.getItem(k); if (v != null) p[k] = v; } catch {} });
  return p;
}
function applyPayload(p) {
  let changed = false;
  Object.keys(p || {}).forEach((k) => {
    if (!SYNC_KEYS.includes(k)) return;
    try { const cur = localStorage.getItem(k); if (typeof p[k] === "string" && cur !== p[k]) { localStorage.setItem(k, p[k]); changed = true; } } catch {}
  });
  return changed;
}
function readMeta() { try { return JSON.parse(localStorage.getItem(META) || "null") || {}; } catch { return {}; } }
function writeMeta(m) { try { localStorage.setItem(META, JSON.stringify(m)); } catch {} }

function isEmptyPayload(p) { return !p || Object.keys(p).length === 0; }

// 키 단위 병합. 반환: { merged, changedVsLocal, changedVsRemote }
//   remoteWinsConflicts=true 면 값이 충돌하는 키에서 원격 채택, 아니면 로컬 채택.
//   [C-4 1단계] 배열형 고위험 키(RECORD_SYNC_KEYS)는 '통값 LWW' 가 아니라 '레코드(id) 단위'로 합친다:
//     · 두 기기가 서로 다른 레코드를 각각 추가 → 둘 다 보존(union, 손실1 해소)
//     · 삭제는 tombstone 로그(TOMB_KEY)로 반영 → 지운 레코드가 되살아나지 않음(손실2 해소)
//     스칼라/설정 키는 종전대로 통값 LWW(회귀 없음).
//   (export: 순수함수라 병합 테스트에 사용 — scripts/recordSync.merge.test.mjs / syncMerge.loss.test.mjs)
export function mergePayloads(local, remote, remoteWinsConflicts) {
  local = local || {}; remote = remote || {};
  // 삭제 로그를 먼저 합친다(레코드 병합이 이 결과를 참조). TTL 지난 tombstone 은 여기서 청소.
  const mergedTombs = mergeTombstones(local[TOMB_KEY], remote[TOMB_KEY]);
  const mergedTombsStr = JSON.stringify(mergedTombs);
  const merged = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  let changedVsLocal = false;   // 병합 결과가 로컬과 다른가(로컬 반영 필요)
  let changedVsRemote = false;  // 병합 결과가 원격과 다른가(서버 push 필요)
  keys.forEach((k) => {
    const inL = Object.prototype.hasOwnProperty.call(local, k);
    const inR = Object.prototype.hasOwnProperty.call(remote, k);
    let val;
    if (k === TOMB_KEY) {
      val = mergedTombsStr;       // 합친 삭제 로그(양 기기 union·TTL 청소)
    } else if (RECORD_SYNC_KEYS[k]) {
      // 레코드 단위 병합. 결과는 정규 JSON 문자열(파싱→병합→직렬화)이라 무변경 시 원본과 동일.
      const arr = mergeRecordArray(inL ? local[k] : [], inR ? remote[k] : [], mergedTombs[k] || {}, remoteWinsConflicts);
      val = JSON.stringify(arr);
    } else if (inL && inR) {
      val = local[k] === remote[k] ? local[k] : (remoteWinsConflicts ? remote[k] : local[k]);
    } else if (inR) {
      val = remote[k];            // 서버에만 있는 키 → 채택(다른 기기 입력분)
    } else {
      val = local[k];             // 로컬에만 있는 키 → 보존
    }
    merged[k] = val;
    if (!inL || local[k] !== val) changedVsLocal = true;
    if (!inR || remote[k] !== val) changedVsRemote = true;
  });
  return { merged, changedVsLocal, changedVsRemote };
}

let applying = false;   // 원격 반영 중에는 push 억제(에코 루프 방지)
let pushTimer = null;

// [S58/자산] 받아오기가 끝나지 않은 상태의 편집 — 올리지 않고 '보류'만 남긴다.
//   pendingAt = 마지막 보류 편집 시각. updatedAt(마지막으로 서버와 맞춘 시각)의 뜻은 바꾸지 않는다.
//   병합 때 로컬 시각을 max(updatedAt, pendingAt) 로 봐서, 오프라인 중 고친 값이 옛 원격값에 지지 않게 한다.
function markPending() {
  const m = readMeta();
  writeMeta({ ...m, pendingAt: Date.now() });
  setPushError("pending_pull");
}

async function pushLocal(trader) {
  // [S58/자산] ★받아오기(ready) 전에는 절대 올리지 않는다 — 서버는 묶음을 통째로 바꾸므로,
  //   서버 자료를 못 받은 기기의 일부 묶음이 다른 기기 자산을 지운다(EVAL F-02). 예약된 타이머가 상태 전환 사이에 터져도 여기서 막힌다.
  if (_syncState !== "ready") { markPending(); return; }
  const device = deviceType();
  const payload = readPayload();
  if (isEmptyPayload(payload)) return;   // ★빈 로컬로 서버를 덮어쓰지 않음(소실 방지)
  const updatedAt = Date.now();
  writeMeta({ updatedAt, device });
  try {
    const r = await fetch(`/api/user/state?trader=${encodeURIComponent(trader)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device, updatedAt, payload }),
    });
    // [S27] HTTP 오류(fetch 는 4xx/5xx 에 reject 안 함) + 프록시가 {ok:false} 준 경우까지 실패로 잡는다.
    let ok = r.ok;
    if (ok) { try { const d = await r.json(); if (d && d.ok === false) ok = false; } catch {} }
    setPushError(ok ? null : "server");
  } catch {
    setPushError("offline");
  }
}
function schedulePush(trader) {
  if (typeof window === "undefined") return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => pushLocal(trader), 1500);
}

// [S58/자산] 원격 pull + 키 단위 병합 1회. 반환: "ready" | "offline". 상태 확정(settleSync)은 부르는 쪽이 한다.
//   gen 이 바뀌면(trader 변경·정리) 결과를 반영하지 않는다.
let _gen = 0;
async function pullOnce(trader, gen) {
  const device = deviceType();
  let settled = "ready";           // [S19-1] catch 로 빠지면 offline 으로 내린다
  try {
    // [S19-1] 응답이 영영 안 오면 화면이 계속 기다린다 — 제한 시간에 끊고 로컬로 진행한다(S58: 6초 → SYNC_PULL_TIMEOUT_MS, 이후 재시도).
    let _sig;
    try { _sig = AbortSignal.timeout(SYNC_PULL_TIMEOUT_MS); } catch { _sig = undefined; }
    const r = await fetch(`/api/user/state?trader=${encodeURIComponent(trader)}`, { signal: _sig });
    const d = await r.json().catch(() => ({}));
    if (gen !== _gen) return "stale"; // [S58/자산] 그 사이 trader 가 바뀌었다 — 반영하지 않는다
    const remotePayload = d && d.ok && d.payload && typeof d.payload === "object" ? d.payload : null;
    const remoteUpdatedAt = Number(d && d.updatedAt) || 0;
    let localPayload = readPayload();
    let touchedPending = false; // [S58/자산] 칸 단위 합치기로 로컬이 바뀌었나(화면 갱신용)
    const localMeta = readMeta();
    // [S58/자산] 보류 편집(pendingAt)이 있으면 그 시각까지 로컬이 최신이다.
    const localUpdatedAt = Math.max(Number(localMeta.updatedAt) || 0, Number(localMeta.pendingAt) || 0);
    const hadPending = Number(localMeta.pendingAt) > 0;
    // [S58/자산] 보류 편집이 있으면 묶음 키는 칸 단위로 먼저 합쳐 로컬에 둔다(이후 병합에서 로컬이 이기므로 합친 값이 남는다).
    if (hadPending && remotePayload && r.ok && d && d.ok === true) {
      applying = true;
      PENDING_FIELD_MERGE_KEYS.forEach((k) => {
        if (typeof localPayload[k] !== "string" || typeof remotePayload[k] !== "string") return;
        const m = mergePendingFields(localPayload[k], remotePayload[k]);
        if (m !== localPayload[k]) { try { localStorage.setItem(k, m); touchedPending = true; } catch {} }
      });
      applying = false;
      if (touchedPending) localPayload = readPayload();
    }

    const remoteHasData = remotePayload && (remoteUpdatedAt > 0 || !isEmptyPayload(remotePayload));
    // [S57-1] 서버에 '닿았는지'를 따로 본다. 프록시는 백엔드 실패도 200 {ok:false} 로 돌려주는데, 종전엔 이것을
    //   '원격 비어 있음'으로 읽어 ready 로 확정하고 로컬을 올렸다(장애 중 재로그인 = 신규로 오판 + 덮어쓰기 위험).
    //   서버 응답이 ok:true(신규 사용자는 ok:true·payload:null)가 아니면 '도달 못 함' = offline, 업로드도 하지 않는다.
    const reached = r.ok && d && d.ok === true;

    if (!reached) {
      settled = "offline";
    } else if (remoteHasData) {
      // 충돌 키는 더 최근에 갱신된 쪽 채택(기기 우선순위 없음 = LWW). 동률이면 로컬 유지.
      const remoteWinsConflicts = remoteUpdatedAt > localUpdatedAt;
      const { merged, changedVsLocal, changedVsRemote } = mergePayloads(localPayload, remotePayload, remoteWinsConflicts);

      if (changedVsLocal) {
        applying = true;
        const changed = applyPayload(merged);
        applying = false;
        // 병합 결과가 원격 시각 이상으로 최신임을 반영(원격을 그대로 받은 경우 원격 시각 유지).
        writeMeta({ updatedAt: Math.max(localUpdatedAt, remoteUpdatedAt) || Date.now(), device });
        if (changed || touchedPending) window.dispatchEvent(new Event("onehub-assets-change"));
      } else {
        writeMeta({ updatedAt: Math.max(localUpdatedAt, remoteUpdatedAt) || localUpdatedAt, device });
      }

      // 로컬에만 있던/로컬이 이긴 키가 있으면 서버에 병합분 반영(다른 기기가 받도록).
      // [S58/자산] 업로드는 상태가 ready 로 확정된 뒤에 실행된다(schedulePush 1.5초 지연 + pushLocal 가드).
      if (changedVsRemote && !isEmptyPayload(merged)) schedulePush(trader);
      else if (hadPending) setPushError(null); // 보류분이 이미 서버와 같다 — 보류 해소
    } else {
      // 원격 없음/비어있음 → 로컬이 비어있지 않을 때만 초기 업로드(빈 로컬 업로드 금지).
      if (!isEmptyPayload(localPayload)) schedulePush(trader);
      else if (hadPending) setPushError(null);
    }
  } catch {
    // 오프라인/백엔드 미배포 — 로컬만(회귀 없음)
    settled = "offline";
  }
  return settled;
}

// ── [S58/자산] 받아오기 재시도 ──
//   offline 으로 끝나면 SYNC_RETRY_STEPS_MS 간격으로 다시 받아온다. 화면이 보일 때만, online 이벤트면 즉시.
//   성공하면 그때 비로소 ready 로 확정 → 보류 편집이 병합되어 올라간다.
let _trader = null;
let _pulling = false;
let _retryTimer = null;
let _retryIdx = 0;
function clearRetry() { clearTimeout(_retryTimer); _retryTimer = null; }
function scheduleRetry() {
  if (typeof window === "undefined") return;
  clearRetry();
  const steps = SYNC_RETRY_STEPS_MS;
  const wait = steps[Math.min(_retryIdx, steps.length - 1)];
  _retryIdx += 1;
  _retryTimer = setTimeout(() => {
    _retryTimer = null;
    // 숨은 탭에서는 돌리지 않는다 — 다시 보일 때(visibilitychange) 이어서 한다.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    retrySync();
  }, wait);
}
// [S58/자산] ready 가 된 뒤에도 보류 표시가 남아 있으면(받아오는 사이의 편집·병합 직후 화면 갱신 이벤트) 한 번 올린다.
//   pushLocal 이 성공하면 meta 를 새로 써 pendingAt 이 지워지고 보류 표시도 풀린다.
function flushPendingAfterReady(trader) {
  if (Number(readMeta().pendingAt) > 0 && !isEmptyPayload(readPayload())) schedulePush(trader);
}
// 외부(홈 [다시 시도] 등)에서도 부른다. ready 면 아무것도 하지 않는다. 반환: 이번 시도 결과 상태.
export async function retrySync() {
  if (typeof window === "undefined" || !_trader) return getSyncState();
  if (_syncState === "ready" || _pulling) return _syncState;
  _pulling = true;
  const gen = _gen;
  let st;
  try { st = await pullOnce(_trader, gen); } finally { _pulling = false; }
  if (gen !== _gen || st === "stale") return _syncState;
  if (st === "ready") {
    clearRetry(); _retryIdx = 0;
    settleSync("ready");   // offline → ready 로 바뀔 때만 발화(실패가 이어지는 동안은 이미 offline — 다시 발화하지 않는다)
    flushPendingAfterReady(_trader);
  } else if (!_retryTimer) {
    scheduleRetry();
  }
  return _syncState;
}

// 원격 pull + 키 단위 병합. 반환: 정리 함수
export async function initSync(traderArg) {
  if (typeof window === "undefined") return () => {};
  const trader = traderArg || getTrader();
  const gen = ++_gen;
  _trader = trader; clearRetry(); _retryIdx = 0;
  _pulling = true;
  let settled;
  try { settled = await pullOnce(trader, gen); }
  catch { settled = "offline"; }
  finally {
    _pulling = false;
    // [S19-1] 성공·원격없음·예외 어느 경로로 끝나든 여기서 반드시 확정·발화한다.
    if (gen === _gen && settled !== "stale") settleSync(settled);
  }
  if (gen === _gen && settled === "offline") scheduleRetry();
  if (gen === _gen && settled === "ready") flushPendingAfterReady(trader);

  // [S58/자산] 편집 → ready 면 업로드 예약, 아니면 보류만(서버를 덮어쓰지 않는다).
  const onChange = () => {
    if (applying) return;
    if (_syncState === "ready") schedulePush(trader); else markPending();
  };
  const onOnline = () => { if (_syncState !== "ready") { _retryIdx = 0; retrySync(); } };
  const onVisible = () => { if (document.visibilityState === "visible" && _syncState !== "ready" && !_retryTimer) retrySync(); };
  window.addEventListener("onehub-assets-change", onChange);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("onehub-assets-change", onChange);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    if (gen === _gen) { clearRetry(); _gen += 1; } // 진행 중 결과는 버리게
  };
}
