// [B5/버니] 오늘의 흐름 '생성' 공용 모듈 — pages/pwa/buddy.js 에 있던 로직을 그대로 옮겼다(동작·문구·상수 값 동일).
//   쓰는 곳: /pwa/buddy(종전 그대로) · 첫 화면 HomeBunny([정리하기]).
//   옮긴 것: 사실표 계산(calcFacts) · /api/ops/buddy/daily 작업 시작(generate) · /api/ops/buddy/job 폴링(poll)
//            · 진행 중 작업 이어받기(JOB_RESUME_MS) · 에러 코드 → 한글 문구 표(ERR_KO) · POLL_MS·POLL_MAX_MS·JOB_RESUME_MS.
//   ★동의 전에는 호출하지 않는다(consent 가 없으면 generate·이어받기 모두 하지 않음 — 종전 규칙).
//   ★자동으로 시작하지 않는다 — generate 는 사람이 누를 때만. 이어받기는 '이미 시작된' 작업만.
//   ★동시 시작 방지: 그날 레코드의 job 필드(buddyStore — 종전부터 쓰던 필드)에 진행 중 작업이 있으면 새로 시작하지 않고
//     그 작업을 이어받는다(첫 화면과 /pwa/buddy, 또는 두 탭). 레코드 모양은 바꾸지 않는다.
//   ★서버는 아무것도 저장하지 않는다. 결과는 buddyStore.saveResult 로 기기에만(종전 그대로).
import { useCallback, useEffect, useRef, useState } from "react";
import { loadFacts } from "./buddyFacts";
import { getDay, saveResult, patchDay, bumpDailyCount } from "./buddyStore";
import { PRE_UPSTREAM_ERRORS } from "./assetExplain"; // [BUNNY-KEY] 엔진 미도달 오류 목록(한 곳) // [B6/버니] bumpDailyCount — 흐름 정리 호출 횟수

export const POLL_MS = 3000;
// [B8/버니] 상한 6분 → 45분. 없애지 않는다(무한 폴링은 비용). 엔진 보관 1시간 > JOB_RESUME_MS 50분 > POLL_MAX_MS 45분.
//   처음 POLL_FAST_FOR_MS 동안만 3초, 그 뒤엔 POLL_SLOW_MS 간격으로 줄여 긴 조사에서 호출 수를 아낀다.
export const POLL_MAX_MS = 45 * 60 * 1000;
export const POLL_FAST_FOR_MS = 2 * 60 * 1000;
export const POLL_SLOW_MS = 10000;
export const JOB_RESUME_MS = 50 * 60 * 1000; // 엔진은 작업 결과를 1시간 보관 — 그보다 짧게만 이어 받는다
export const pollDelay = (elapsedMs) => (elapsedMs < POLL_FAST_FOR_MS ? POLL_MS : POLL_SLOW_MS);

export const ERR_KO = {
  // [BUNNY-KEY] 앱(Vercel)에 엔진 연결 키가 없다 — 몇 번 눌러도 같다. 운영자가 할 일을 문구에 적는다.
  buddy_key_missing: "앱 서버(Vercel)에 버니 엔진 연결 키가 없어 정리를 시작하지 못했습니다. Vercel 프로젝트 설정 → Environment Variables 에 ENGLISH_ADMIN_KEY(엔진 서버와 같은 값)를 넣고 다시 배포해야 합니다. 다시 눌러도 같은 오류가 납니다.",
  buddy_disabled: "엔진 쪽 키가 설정되지 않았습니다.",
  unauthorized: "엔진이 연결 키를 거부했습니다.",
  forbidden: "운영자 계정만 쓸 수 있습니다.",
  llm_unavailable: "AI 모델을 쓸 수 없는 상태입니다.",
  llm_failed: "버니가 정리하지 못했습니다.",
  busy: "다른 정리가 진행 중입니다. 잠시 후 다시 눌러 주세요.",
  cancelled: "화면을 닫아 기다리기를 멈췄습니다.", // [N1/버니] waitJob 이 alive()=false 로 끝난 경우
  proxy_failed: "엔진에 연결하지 못했습니다.",
  job_not_found: "진행 중이던 작업을 찾지 못했습니다(엔진 재시작 등).",
  timeout: "정리가 너무 오래 걸려 멈췄습니다.",
  network: "네트워크 연결이 끊겼습니다.",
};
export const errKo = (c) => ERR_KO[c] || `알 수 없는 오류(${c || "?"})`;
// [BUNNY-KEY] 프록시가 엔진에 보내기 전에 돌려주는 오류 — 엔진 호출이 없었다(횟수에 넣지 않는다). 목록은 assetExplain 한 곳.
const PRE_UPSTREAM = PRE_UPSTREAM_ERRORS;

// [N1/버니] 작업(job) 하나를 끝날 때까지 기다린다 — 아래 훅의 poll 과 같은 규칙(POLL_MS 간격 · POLL_MAX_MS 상한 ·
//   일시적 네트워크 끊김은 다음 주기에 다시). 대화 조사(chat research:true)가 쓴다. 저장은 하지 않는다(부르는 쪽 몫).
//   alive() 가 false 가 되면(화면을 닫음) 조용히 멈춘다. 반환 { ok:true, result } | { ok:false, error }.
//   [B8/버니] startedAt = 작업 접수 시각(ms) — 이어받기에서도 상한을 '접수부터' 센다(다시 열 때마다 45분이 새로 늘지 않게).
export async function waitJob(jobId, { onStage, alive = () => true, startedAt = Date.now() } = {}) {
  const t0 = startedAt;
  while (alive()) {
    if (Date.now() - t0 > POLL_MAX_MS) return { ok: false, error: "timeout" };
    await new Promise((r) => setTimeout(r, pollDelay(Date.now() - t0)));
    if (!alive()) break;
    let r, j;
    try {
      r = await fetch(`/api/ops/buddy/job?id=${jobId}`);
      j = await r.json().catch(() => ({}));
    } catch (e) { continue; }
    if (!r.ok) return { ok: false, error: j?.error || `http_${r.status}` };
    if (j.state === "running") { if (onStage) onStage(j.stage || "정리 중"); continue; }
    if (j.state === "done" && j.result) return { ok: true, result: j.result };
    return { ok: false, error: j.error || "llm_failed" };
  }
  return { ok: false, error: "cancelled" };
}

// 그날 진행 중인(이어받을 수 있는) 작업 — 결과가 아직 없고 JOB_RESUME_MS 안에 시작된 것. 없으면 null.
export function jobInFlight(trader, today, now = Date.now()) {
  const d = getDay(trader, today);
  return d?.job?.id && !d?.result && now - Date.parse(d.job.at) < JOB_RESUME_MS ? d.job : null;
}

// allowed: 운영자 확인 결과 · consent: 동의 여부 · onDone(result, saved): 결과 저장 뒤 화면 갱신
export function useBuddyRun({ trader, today, allowed, consent, onDone }) {
  const [factsState, setFactsState] = useState("idle"); // idle|load|ok|error
  const [facts, setFacts] = useState(null);
  const [gen, setGen] = useState({ state: "idle", stage: "", error: "" }); // idle|run|done|failed
  const pollRef = useRef(0); // 폴링 세대 — 새 생성·언마운트 시 이전 폴링 중단
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => () => { pollRef.current += 1; }, []);

  // 사실표 — 기기 안에서만 계산(동의와 무관하게 화면 표시용으로 계산하되, 서버 전송은 동의 후에만)
  const calcFacts = useCallback(async () => {
    if (!trader) return null;
    setFactsState("load");
    try {
      const { facts: f } = await loadFacts(trader);
      setFacts(f);
      setFactsState(f.head_uk == null ? "error" : "ok");
      return f;
    } catch (e) {
      setFactsState("error");
      return null;
    }
  }, [trader]);

  // ── 작업 폴링 ──
  const poll = useCallback(async (jobId, headUk) => {
    const gen0 = ++pollRef.current;
    const t0 = Date.now();
    while (gen0 === pollRef.current) {
      if (Date.now() - t0 > POLL_MAX_MS) { setGen({ state: "failed", stage: "", error: "timeout" }); patchDay(trader, today, { job: null }); return; }
      await new Promise((r) => setTimeout(r, pollDelay(Date.now() - t0))); // [B8/버니] 2분 뒤부터 10초 간격
      if (gen0 !== pollRef.current) return;
      let r, j;
      try {
        r = await fetch(`/api/ops/buddy/job?id=${jobId}`);
        j = await r.json().catch(() => ({}));
      } catch (e) { continue; } // 일시적 네트워크 끊김은 다음 주기에 다시
      if (!r.ok) { setGen({ state: "failed", stage: "", error: j?.error || `http_${r.status}` }); patchDay(trader, today, { job: null }); return; }
      if (j.state === "running") { setGen({ state: "run", stage: j.stage || "정리 중", error: "" }); continue; }
      if (j.state === "done" && j.result) {
        const saved = saveResult(trader, today, headUk, j.result);
        patchDay(trader, today, { job: null });
        if (onDoneRef.current) onDoneRef.current(j.result, saved);
        setGen({ state: "done", stage: "", error: "" });
        return;
      }
      setGen({ state: "failed", stage: "", error: j.error || "llm_failed" }); patchDay(trader, today, { job: null });
      return;
    }
  }, [trader, today]);

  // 진행 중이던 작업 이어 받기(화면을 떠났다 돌아온 경우)
  useEffect(() => {
    if (!allowed || !consent || !trader) return;
    const d = getDay(trader, today);
    if (d?.job?.id && !d?.result && Date.now() - Date.parse(d.job.at) < JOB_RESUME_MS) {
      setGen({ state: "run", stage: "정리 중", error: "" });
      poll(d.job.id, d.job.head_uk ?? null);
    }
  }, [allowed, consent, trader, today, poll]);

  // 생성 — 사람이 누를 때만. before() = 화면별 준비(예: 읽어 주기 멈춤).
  const generate = async ({ notes = [], before } = {}) => {
    if (!consent || gen.state === "run") return;
    // [B5] 다른 화면·탭이 이미 시작한 작업이 있으면 새로 시작하지 않고 그 작업을 이어받는다(동시 시작 방지)
    const live = jobInFlight(trader, today);
    if (live) { setGen({ state: "run", stage: "정리 중", error: "" }); poll(live.id, live.head_uk ?? null); return; }
    if (before) before();
    setGen({ state: "run", stage: "사실표 계산 중", error: "" });
    const f = (await calcFacts()) || facts;
    if (!f) { setGen({ state: "failed", stage: "", error: "facts" }); return; }
    let r, j;
    // [B6/버니] daily 호출 1회를 센다 — 실패(네트워크·busy·LLM 실패)도 센다(호출은 일어났다).
    //   진행 중 작업 이어받기·job 폴링은 daily 호출이 아니라 세지 않는다. 실패 뒤 사람이 다시 누르면 새 호출이라 1 더 센다.
    //   [BUNNY-KEY] 단, 프록시가 엔진에 보내기 전에 거절한 경우(키 미설정·권한 없음 등)는 엔진 호출이 없었으므로 세지 않는다.
    try {
      r = await fetch("/api/ops/buddy/daily", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: today, facts: f, my_notes: notes, prior: [] }),
      });
      j = await r.json().catch(() => ({}));
    } catch (e) { bumpDailyCount(); setGen({ state: "failed", stage: "", error: "network" }); return; } // 닿았는지 모른다 — 센다
    if (!PRE_UPSTREAM.has(j?.error)) bumpDailyCount();
    if (!r.ok || !j.job_id) { setGen({ state: "failed", stage: "", error: j?.error || `http_${r.status}` }); return; }
    patchDay(trader, today, { job: { id: j.job_id, at: new Date().toISOString(), head_uk: f.head_uk } });
    setGen({ state: "run", stage: "뉴스 수집 중", error: "" });
    poll(j.job_id, f.head_uk);
  };

  // 진행 중 폴링 멈춤(동의 철회 등)
  const cancel = () => { pollRef.current += 1; };

  return { facts, factsState, calcFacts, gen, setGen, generate, cancel };
}
