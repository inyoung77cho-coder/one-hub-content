// [B1/버니] 첫 화면 버니 — "오늘 달라진 것"(S50) 바로 아래. 운영자 계정에서만 보인다(구독자 공개 안 함).
//   한마디:
//     큰 줄 있는 날 = S54 문장(슬롯에서 옮겨 왔다 — 슬롯은 이제 숫자만 그린다). 호출은 여기 한 곳, 하루 1회(requestExplainOnce).
//       ★캐시된 문장도 표시할 때마다 지금 숫자(사실표)로 다시 검증한다 — 장중에 숫자가 바뀌어 안 맞으면 숨긴다.
//     큰 줄 없는 날 = 규칙 템플릿(lib/bunnyHome.quietLine) — LLM 을 부르지 않는다.
//     실패·버림·미완 = 버니 칸만 비우고 [다시]. 위의 숫자(슬롯·자산군)는 그대로. 가짜 문장을 만들지 않는다.
//       [다시] = 분해를 다시 돌리고 오늘 캐시를 다시 검증한다. 같은 날 설명 LLM 을 두 번 부르지 않는다(하루 1회 유지).
//   하루 한 번: 그날(KST) 처음 열 때만 한마디. 두 번째부터는 회색 접힘 + 정해진 문구.
//   동의: /pwa/buddy 의 동의 상태(lib/buddyStore getConsent)를 그대로 쓴다. 동의 전에는 한 줄 안내만 — 버니 서버 호출 없음.
//   대화: /api/ops/buddy/chat(research:true — [N1] 조사 작업 → /job 폴링) · 답은 validateChat 후검증 · 하루 20회(별도 키).
//     [N1] 출처(최대 3)·근거 꼬리표를 답 아래에 · '버니 판단'이면 '버니 생각:' · 엔진에 닿은 질문만 1회로 센다.
//     ★대화 본문은 이 컴포넌트 메모리에만 — localStorage·서버·콘솔에 남기지 않는다.
//   읽어 주기: 탭 안에서 Audio 요소 하나를 만들고 이후 src 만 바꾼다(iOS). 자동 재생 없음.
//   음성 입력·온보딩 대화는 없다(B2).
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import css from "styled-jsx/css";
import TutorBunny from "./TutorBunny";
import { getIsOperator } from "../lib/isOperator";
import { getConsent, getDay, patchDay, addNote, todayKst, savePendingChat, listPendingChats, removePendingChat } from "../lib/buddyStore"; // [B8/버니] 조사 작업 이어받기(별도 키) // [B3/버니] 오늘의 흐름 읽기·피드백·자료(레코드 모양 그대로)
import { loadFacts } from "../lib/buddyFacts";
import {
  readExplainCache, requestExplainOnce, validateExplain, explainRetriable,
  validateChat, chatReplyFor, CHAT_REPLY_ADVICE, CHAT_ADVICE_Q,
  readChatCount, bumpChatCount, CHAT_DAILY_LIMIT, CHAT_LIMIT_TEXT,
  bumpChatReject, // [N1/버니] 거절 사유 집계(본문 없음)
  allowedNumbersOf, // [B8/버니] 이어받은 작업의 사실표로 후검증 기준 재구성
} from "../lib/assetExplain";
import { BUNNY_TEXT, quietLine, seenToday, markSeen, movementText, buildChatFacts, suggestChips,
  readTodayFlow, flowKey, flowVote, toggleFlowVote, addFlowNote, flowTopicPayload, flowTopicText,
  FLOW_QUIET_TEXT, FLOW_CHIPS } from "../lib/bunnyHome"; // [B3/버니] 흐름 helpers
import { useBuddyRun, errKo, waitJob, jobInFlight, JOB_RESUME_MS } from "../lib/buddyRun"; // [B5/버니] 생성 공용 훅(/pwa/buddy 와 같은 것) · [N1] 대화 조사 작업 기다리기
import { RUN_TEXT } from "../lib/bunnyVoice"; // [B5/버니] 한 인격 — 정리 문구는 /pwa/buddy 와 같은 말
import { getSyncState, SYNC_EVENT } from "../lib/syncManager"; // [B2/버니] 동기화 전에는 묻지 않는다(읽기만)
import { parseAmountKo, fmtAmountKo } from "../lib/parseAmountKo"; // [B2/버니] 금액은 코드로만 읽는다
import { OB_TEXT, onboardPlan, rangeCheck, saveOnboardValue, markOnboarded } from "../lib/bunnyOnboard"; // [B2/버니]

const TEACHER_KEY = "onehub_tutor_teacher"; // S49 선생님 선택을 따른다(buddy.js 와 같은 키, 읽기만)
const AUDIO_START_GUARD_MS = 15000;

// 무음 wav(탭 안에서 재생 권한을 얻는 용도) — buddy.js 와 같은 방식
let _silentUrl = null;
function silentUrl() {
  if (_silentUrl) return _silentUrl;
  const n = 800, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  _silentUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return _silentUrl;
}

// [B2/버니] ledger·status: 첫 화면 원장(무엇이 비었는지 = 무엇을 물을지) · 'ok' | 'empty'(자산 없음) 등.
export default function HomeBunny({ trader, slot, operatingUk, ledger, status }) {
  // ── [B2/버니] 대화 온보딩 상태 ──
  const [syncSt, setSyncSt] = useState(null);
  const [obStarted, setObStarted] = useState(false); // 한 번 시작하면 끝(닫기)까지 이 카드를 유지(저장 뒤 원장이 바뀌어도)
  const [obOff, setObOff] = useState(false);         // [나중에]·[닫기] — 이 화면(메모리)에서만
  useEffect(() => {
    const read = () => { try { setSyncSt(getSyncState()); } catch { setSyncSt(null); } };
    read();
    window.addEventListener(SYNC_EVENT, read);
    return () => window.removeEventListener(SYNC_EVENT, read);
  }, []);
  const [isOp, setIsOp] = useState(null);
  const [consent, setConsent] = useState(null);
  const [first, setFirst] = useState(null);       // 오늘 처음 연 것인지(마운트 때 한 번 정한다)
  const [teacher, setTeacher] = useState("boy");
  const [line, setLine] = useState({ kind: "wait", text: "" }); // wait | s54 | quiet | failed | hidden
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);           // ★메모리에만: [{ who: "me"|"bunny", text, retryQ? }]
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const [talking, setTalking] = useState(false);
  const [audioErr, setAudioErr] = useState(false);
  const factsRef = useRef(null);                  // 펼친 동안 쓰는 buddyFacts(메모리)
  const [stage, setStage] = useState("");         // [N1/버니] 조사 중 말풍선 — 엔진이 주는 stage 그대로
  const aliveRef = useRef(true);                  // [N1/버니] 화면을 떠나면 조사 기다리기를 멈춘다
  useEffect(() => () => { aliveRef.current = false; }, []);
  // [B8/버니] 접힌 상태에서 조사 답이 들어오면 한 번 알린다(작업 레코드는 답을 넣는 순간 지워져 다시 알리지 않는다).
  const [arrived, setArrived] = useState(false);
  const openRef = useRef(false);
  openRef.current = open;
  // [B3/버니] 오늘의 흐름 — /pwa/buddy 가 저장한 그날 결과를 읽기만(생성·LLM 없음). 펼칠 때 다시 읽는다.
  const [flow, setFlow] = useState({ date: "", state: "none", topics: [], feedback: {} });
  const [selFlow, setSelFlow] = useState(null);   // 고른 흐름 순번
  const [flowNote, setFlowNote] = useState("");   // "담았어요" 같은 상태 한 줄(메모리)
  const reloadFlow = useCallback(() => { try { setFlow(readTodayFlow(trader, getDay, todayKst)); } catch { setFlow({ date: "", state: "none", topics: [], feedback: {} }); } }, [trader]);
  useEffect(() => { reloadFlow(); }, [reloadFlow]);
  // [B5/버니] 첫 화면에서도 정리(생성) — /pwa/buddy 와 같은 공용 훅. 누를 때만 시작·동의 전 호출 없음·진행 중이던 작업은 이어받기.
  //   끝나면 buddyStore 에 저장되고 B3 가 그 결과를 읽어 그린다. 하루 1회: 그날 결과가 있으면 버튼을 그리지 않는다.
  const [runDay] = useState(() => todayKst());
  // [B3/버니] 재진입 완료 배지 — 화면을 열 때 기기(buddyStore)에 '이미 시작된' 작업이 남아 있었고, 그 작업이 이번 진입에서 끝나면
  //   '검토가 끝났어요' 한 번. 푸시 권한과 무관(권한 거부 사용자도 다시 열면 안다). 이번 화면에서 새로 시작한 작업은 배지 없음(보고 있었다).
  const [reviewDone, setReviewDone] = useState(false);
  useEffect(() => { if (open) setReviewDone(false); }, [open]); // 펼쳐 봤으면 배지는 끝
  const dailyResumedRef = useRef(undefined);
  if (dailyResumedRef.current === undefined && typeof window !== "undefined") {
    try { dailyResumedRef.current = !!jobInFlight(trader, runDay); } catch { dailyResumedRef.current = false; }
  }
  const run = useBuddyRun({ trader, today: runDay, allowed: isOp === true, consent: !!consent, onDone: () => { reloadFlow(); if (dailyResumedRef.current) { dailyResumedRef.current = false; if (!openRef.current) setReviewDone(true); } } });
  const audioRef = useRef(null);
  const guardRef = useRef(null);

  useEffect(() => {
    let alive = true;
    getIsOperator().then((v) => { if (alive) setIsOp(!!v); }).catch(() => { if (alive) setIsOp(false); });
    setConsent(getConsent());
    setFirst(!seenToday());
    setCount(readChatCount());
    try { const t = localStorage.getItem(TEACHER_KEY); if (t === "boy" || t === "girl") setTeacher(t); } catch {}
    return () => { alive = false; };
  }, []);

  // ── 한마디 ──
  const model = slot ? slot.model : null;
  const facts54 = slot ? slot.facts54 : null;
  const slotKey = slot === undefined ? "u" : slot === null ? "n" : `${facts54 ? facts54.text : ""}|${model?.quiet ? quietLine(model) : ""}`;
  useEffect(() => {
    if (!isOp || !consent || first == null) return;
    let alive = true;
    if (slot === undefined) { setLine({ kind: "wait", text: "" }); return () => { alive = false; }; }
    if (slot === null) { setLine({ kind: "failed", text: "" }); return () => { alive = false; }; }
    if (!facts54) {
      const q = quietLine(model);
      setLine(q ? { kind: "quiet", text: q } : { kind: "failed", text: "" }); // 규칙 템플릿 — LLM 없음
      return () => { alive = false; };
    }
    (async () => {
      // 오늘 캐시가 있으면 그것만(호출 없음). 없으면 '오늘 처음 연 화면'에서만 하루 1회 요청한다.
      let c = readExplainCache();
      if ((!c || explainRetriable(c)) && first) { setLine({ kind: "wait", text: "" }); c = await requestExplainOnce(facts54); } // [BUNNY-KEY] 엔진에 닿지 않은 실패는 다시 시도
      if (!alive) return;
      if (!c || c.status !== "ok") { setLine({ kind: "failed", text: "" }); return; }
      const v = validateExplain(c.text, facts54); // ★표시할 때마다 지금 숫자로 다시 검증
      setLine(v.ok ? { kind: "s54", text: v.text } : { kind: "hidden", text: "" });
    })().catch(() => { if (alive) setLine({ kind: "failed", text: "" }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOp, consent, first, slotKey, retry]);

  // 그날 한마디를 실제로 보여줬을 때만 '봤다'로 적는다(실패한 날은 다음 진입 때 다시 시도할 수 있게).
  useEffect(() => { if (first && (line.kind === "s54" || line.kind === "quiet")) markSeen(); }, [first, line.kind]);

  const again = () => {
    try { window.dispatchEvent(new Event("onehub-assets-change")); } catch {} // 분해·원장 다시(숫자 쪽 갱신)
    setRetry((n) => n + 1);
  };

  // ── 읽어 주기(Audio 하나 재사용 · 탭 안에서만) ──
  const clearGuard = () => { if (guardRef.current) { clearTimeout(guardRef.current); guardRef.current = null; } };
  const stopReading = () => { clearGuard(); setTalking(false); const a = audioRef.current; if (a) { try { a.pause(); } catch {} } };
  const ensureAudio = () => {
    if (audioRef.current) return audioRef.current;
    const a = new Audio(); // ★이 컴포넌트에서 Audio 를 만드는 곳은 여기 한 곳(처음 탭 때 한 번)
    a.preload = "auto";
    a.addEventListener("playing", () => { clearGuard(); setTalking(true); });
    a.addEventListener("pause", () => setTalking(false));
    a.addEventListener("ended", () => setTalking(false));
    a.addEventListener("error", () => { if (a.src && !a.src.startsWith("blob:")) { setAudioErr(true); stopReading(); } });
    audioRef.current = a;
    return a;
  };
  const readAloud = (text) => { // 반드시 탭 핸들러 안에서
    if (!text) return;
    const a = ensureAudio();
    try { a.src = silentUrl(); const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch {}
    setAudioErr(false);
    setTimeout(() => {
      clearGuard();
      guardRef.current = setTimeout(() => { setAudioErr(true); stopReading(); }, AUDIO_START_GUARD_MS);
      a.src = `/api/english/speak?text=${encodeURIComponent(text)}&language=ko`;
      const p = a.play();
      if (p && p.catch) p.catch((e) => { if (e && e.name === "AbortError") return; setAudioErr(true); stopReading(); });
    }, 150);
  };
  useEffect(() => () => { clearGuard(); try { audioRef.current?.pause(); } catch {} }, []);

  // ── 대화 ──
  // [B3/버니] flowT = 흐름 한 건(그 건에 대한 질문). 같은 경로·같은 한도·같은 후검증 — 사실표에 그 건의 글만 더한다.
  const send = useCallback(async (q0, flowT = null) => {
    const q = String(q0 || "").trim().slice(0, 600);
    if (!q || busy) return;
    setInput("");
    const history = msgs.slice(-10).map((m) => ({ role: m.who === "me" ? "me" : "buddy", text: m.text }));
    const push = (...xs) => setMsgs((cur) => [...cur.filter((m) => !m.retryQ), ...xs]);
    if (CHAT_ADVICE_Q.test(q)) { push({ who: "me", text: q }, { who: "bunny", text: CHAT_REPLY_ADVICE, fixed: true }); return; } // 호출 없음
    if (readChatCount() >= CHAT_DAILY_LIMIT) { setCount(readChatCount()); push({ who: "me", text: q }, { who: "bunny", text: CHAT_LIMIT_TEXT, fixed: true }); return; }
    push({ who: "me", text: q });
    setBusy(true);
    try {
      if (!factsRef.current) factsRef.current = (await loadFacts(trader)).facts;
      const movement = movementText(model, operatingUk, facts54);
      // 흐름 질문이면 엔진 topic = 그 건의 저장된 필드 그대로, 검증 사실표 = 내 자산 사실 + 그 건의 글(엔진이 본 것만 허용)
      const chatFacts = flowT
        ? buildChatFacts("", factsRef.current, null, { text: flowTopicText(flowT), names: flowT.related || [] })
        : buildChatFacts(movement, factsRef.current, facts54);
      const topic = flowT ? flowTopicPayload(flowT) : { title: "오늘 자산 움직임 사실표", fact: movement.slice(0, 800) };
      const failMsg = (code) => ({ who: "bunny", text: code === "busy" ? BUNNY_TEXT.chatBusy : code === "llm_unavailable" ? errKo(code) : BUNNY_TEXT.chatFailed, retryQ: q, retryT: flowT });
      setStage("조사 요청 중");
      // [N1/버니] 모든 질문을 조사(research:true)로 — 엔진이 작업(job_id)을 주면 buddyRun.waitJob 으로 기다린다.
      let r, j;
      try {
        r = await fetch("/api/ops/buddy/chat", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ facts: factsRef.current, topic, history, question: q, research: true }),
        });
        j = await r.json().catch(() => null);
      } catch { setMsgs((cur) => [...cur, failMsg("network")]); return; }
      const code = j && typeof j.error === "string" ? j.error : null;
      // ★횟수는 fetch 뒤에 — 엔진이 질문을 받아들였을 때(r.ok)만 1회. 실패(엔진 미도달 PRE_UPSTREAM_ERRORS·엔진 503·busy·네트워크)는
      //   한도를 깎지 않는다(N1-1). 조사 작업이 그 뒤 실패해도 이미 받아들여진 질문이라 1회로 둔다. 폴링·이어받기는 세지 않는다.
      if (!r.ok) { setMsgs((cur) => [...cur, failMsg(code || (r.status === 429 ? "busy" : `http_${r.status}`))]); return; }
      setCount(bumpChatCount());
      if (j && j.job_id) {
        // [B8/버니] 접수 즉시 말풍선 + 작업을 기기에 남긴다(화면을 닫아도 다음 진입 때 이어받기).
        const rec = { id: String(j.job_id), at: new Date().toISOString(), trader, q, facts: { text: chatFacts.text, names: chatFacts.names }, flowT: flowT || null };
        savePendingChat(rec);
        setMsgs((cur) => [...cur, { who: "bunny", text: BUNNY_TEXT.chatAccepted, fixed: true }]);
        await followJob(rec, Date.parse(rec.at));
        return;
      }
      deliver({ q, flowT }, j, chatFacts);
    } catch {
      setMsgs((cur) => [...cur, { who: "bunny", text: BUNNY_TEXT.chatFailed, retryQ: q, retryT: flowT }]);
    } finally { if (aliveRef.current) { setBusy(false); setStage(""); } }
  }, [busy, msgs, trader, model, operatingUk, facts54]); // eslint-disable-line react-hooks/exhaustive-deps

  // [B8/버니] 이어받기 — 마운트 때 한 번. 남아 있는 조사 작업(JOB_RESUME_MS 안)을 차례로 기다려 스레드에 넣는다.
  //   동의 전·운영자 아님이면 호출하지 않는다(종전 규칙). 한도는 세지 않는다(이미 접수 때 1회 셌다).
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!isOp || !consent || !trader || resumedRef.current) return;
    resumedRef.current = true;
    const pend = listPendingChats(trader, JOB_RESUME_MS);
    if (!pend.length) return;
    (async () => {
      setBusy(true);
      try {
        for (const rec of pend) {
          if (!aliveRef.current) return;
          setMsgs((cur) => [...cur, { who: "me", text: rec.q }, { who: "bunny", text: BUNNY_TEXT.chatResumed, fixed: true }]);
          await followJob(rec, Date.parse(rec.at), true);
        }
      } finally { if (aliveRef.current) { setBusy(false); setStage(""); } }
    })();
  }, [isOp, consent, trader]); // eslint-disable-line react-hooks/exhaustive-deps

  // [B8/버니] '아직 보고 있어요' 의 [이어서 확인] — 같은 작업을 새 기다림 창으로 다시 본다(엔진 보관 1시간이 끝이면 job_not_found).
  const resumeOne = async (id) => {
    if (busy) return;
    const rec = listPendingChats(trader).find((x) => x.id === id);
    setMsgs((cur) => cur.filter((m) => m.resumeId !== id));
    if (!rec) { setMsgs((cur) => [...cur, { who: "bunny", text: errKo("job_not_found"), fixed: true }]); return; }
    setBusy(true);
    try { await followJob(rec, Date.now()); } finally { if (aliveRef.current) { setBusy(false); setStage(""); } }
  };

  // [B8/버니] 작업 하나 기다리기 — 끝나면 레코드를 '먼저' 지우고(작업당 1회) 후검증을 거친 답만 넣는다.
  async function followJob(rec, startedAt, resumed = false) { // [B3/버니] resumed = 재진입 때 기기에 남아 있던 작업
    const w = await waitJob(rec.id, { onStage: (s) => setStage(s), alive: () => aliveRef.current, startedAt });
    if (!aliveRef.current) return; // 화면을 떠남 — 레코드는 남겨 다음 진입 때 이어받는다
    if (!w.ok) {
      if (w.error === "cancelled") return;
      if (w.error === "timeout") { // 상한에 닿음 — 작업은 지우지 않는다(이어서 확인 가능)
        setMsgs((cur) => [...cur, { who: "bunny", text: BUNNY_TEXT.chatStill, fixed: true, resumeId: rec.id }]);
        return;
      }
      removePendingChat(rec.id);
      const code = w.error;
      setMsgs((cur) => [...cur, { who: "bunny", text: code === "busy" ? BUNNY_TEXT.chatBusy : code === "job_not_found" ? errKo(code) : BUNNY_TEXT.chatFailed, retryQ: rec.q, retryT: rec.flowT }]);
      if (!openRef.current) setArrived(true);
      return;
    }
    removePendingChat(rec.id);
    const chatFacts = { text: rec.facts.text, names: rec.facts.names, allowedNumbers: allowedNumbersOf(rec.facts.text) };
    deliver(rec, w.result, chatFacts);
    if (resumed && !openRef.current) setReviewDone(true); // [B3/버니] 재진입 완료 배지(작업당 1회 — 레코드는 위에서 지웠다)
  }

  // [N1/버니] 답 넣기 — ★후검증(validateChat)을 통과한 답만. 걸리면 정해진 문장 + 거절 사유 집계(본문 없음).
  function deliver(rec, d, chatFacts) {
    const q = rec.q, flowT = rec.flowT || null;
    if (!openRef.current) setArrived(true); // [B8/버니] 접힌 상태면 한 번 알린다
    if (!d || typeof d.answer !== "string") { setMsgs((cur) => [...cur, { who: "bunny", text: BUNNY_TEXT.chatFailed, retryQ: q, retryT: flowT }]); return; }
    const sources = (Array.isArray(d.sources) ? d.sources : []).filter((s) => s && (s.title || s.url)).slice(0, 3);
    const basis = typeof d.basis === "string" ? d.basis : "";
    const v = validateChat(d.answer, chatFacts, { sources, basis }); // ★후검증 — 걸리면 정해진 문장(버린 답은 어디에도 남기지 않는다)
    if (!v.ok) {
      bumpChatReject(v.reason, trader); // 사유 코드만 센다(본문 없음)
      setMsgs((cur) => [...cur, v.reason === "advice"
        ? { who: "bunny", text: chatReplyFor(v.reason), fixed: true }
        : { who: "bunny", text: chatReplyFor(v.reason), fixed: true, retryQ: q, retryT: flowT }]);
      return;
    }
    // [N1/버니] 조사하고도 못 찾았으면 엔진 답('찾지 못했습니다' + 무엇을 찾아봤는지)을 그대로 보이고 '찾아볼까요?'를 단다.
    //   엔진이 can_research + research_hint 를 준 경우(조사 아닌 응답)도 같은 버튼 — 누르면 그 힌트로 조사 1회(한도 1 소모).
    const notFound = /찾지 못했습니다/.test(v.text);
    const hint = d.can_research && d.research_hint ? String(d.research_hint) : notFound ? q : "";
    setMsgs((cur) => [...cur, {
      who: "bunny", text: (basis === "버니 판단" ? "버니 생각: " : "") + v.text, basis, sources, askQ: hint || "",
    }]);
  }

  if (!isOp) return null; // 운영자 아님(또는 판정 전) — 아예 없음

  // [B2/버니] 온보딩이 먼저 — 동의와 무관(서버로 아무것도 보내지 않는다: LLM 없음·금액은 기기 안 코드).
  //   동기화 pending = 모른다 → 묻지 않고 '불러오는 중'만. offline = 모른다 → 묻지 않는다(종전 버니).
  const plan = ledger && (status === "ok" || status === "empty") ? onboardPlan(ledger.breakdown) : null;
  if (!obOff && (obStarted || (plan && plan.missing.length && syncSt === "ready"))) {
    return <BunnyOnboard plan={plan} teacher={teacher} onStart={() => setObStarted(true)} onClose={() => { setObOff(true); setObStarted(false); }} />;
  }
  if (!obOff && plan && plan.missing.length && syncSt === "pending") {
    return (
      <section className="hb" aria-label="버니">
        <div className="hb-row"><span className="hb-face" aria-hidden="true"><TutorBunny kind={teacher} phase="think" size={34} /></span><p className="hb-t">{OB_TEXT.pending}</p></div>
        <style jsx>{STYLE}</style>
      </section>
    );
  }
  if (status !== "ok") return null; // 자산이 없는 화면에서 온보딩이 아니면 버니 한마디는 없다(말할 숫자가 없다)

  if (!consent) {
    return (
      <section className="hb hb-consent" aria-label="버니">
        <span className="hb-face" aria-hidden="true"><TutorBunny kind={teacher} phase="idle" size={34} /></span>
        <p className="hb-t">{BUNNY_TEXT.consent} <Link href="/pwa/buddy" className="hb-link">동의하러 가기 ›</Link></p>
        <style jsx>{STYLE}</style>
      </section>
    );
  }

  const quietDay = first === false; // 오늘 두 번째 진입 — 회색 접힘
  const shown = line.kind === "s54" || line.kind === "quiet" ? line.text : "";
  const lastBunny = [...msgs].reverse().find((m) => m.who === "bunny");
  const phase = busy || line.kind === "wait" ? "think" : talking ? "speak" : "idle";

  return (
    <section className={`hb${quietDay && !open ? " gray" : ""}${open ? " open" : ""}`} aria-label="버니">
      {!open ? (
        <div className="hb-row">
          <span className="hb-face" aria-hidden="true"><TutorBunny kind={teacher} phase={phase} size={34} /></span>
          <p className="hb-t clamp" aria-live="polite">
            {/* [B3/버니] 접힘에서는 건수만 — 글 첫머리 알약(두 줄 안에 들어간다). 누르면 펼쳐서 목록 */}
            <button type="button" className="hb-pill" onClick={() => { reloadFlow(); setOpen(true); }}>
              {flow.state === "topics" ? `오늘의 흐름 ${flow.topics.length}건` : flow.state === "quiet" ? "오늘의 흐름 없음" : "흐름 정리 전"}
            </button>
            {quietDay ? BUNNY_TEXT.secondVisit
              : shown || (line.kind === "wait" ? "" : line.kind === "hidden" ? BUNNY_TEXT.hidden : BUNNY_TEXT.failed)}
          </p>
          <span className="hb-btns">
            {reviewDone
              ? <button type="button" className="hb-b pri" onClick={() => { setReviewDone(false); setArrived(false); reloadFlow(); setOpen(true); }}>{BUNNY_TEXT.reviewDone} ›</button>
              : arrived && <button type="button" className="hb-b pri" onClick={() => { setArrived(false); setOpen(true); }}>{BUNNY_TEXT.chatArrived} ›</button>}
            <button type="button" className="hb-b pri" onClick={() => { setArrived(false); setOpen(true); }}>말 걸기</button>
            {!quietDay && shown && <button type="button" className="hb-b" onClick={() => readAloud(shown)} aria-label="한마디 읽어 주기">🔊 읽기</button>}
            {!quietDay && (line.kind === "failed" || line.kind === "hidden") && <button type="button" className="hb-b" onClick={again}>다시</button>}
          </span>
        </div>
      ) : (
        <div className="hb-open">
          <div className="hb-hd">
            <span className="hb-face" aria-hidden="true"><TutorBunny kind={teacher} phase={phase} size={34} /></span>
            <b className="hb-name">버니</b>
            <span className="hb-cnt">오늘 대화 {count}/{CHAT_DAILY_LIMIT}</span>
            <button type="button" className="hb-b" onClick={() => setOpen(false)}>접기</button>
          </div>
          {shown && <p className="hb-bub bunny">{shown}</p>}
          {/* [B3/버니] 오늘의 흐름 — 저장된 글 그대로(다시 만들지 않는다). 정리 전이면 /pwa/buddy 로 보내기만(여기서 생성하지 않는다) */}
          <div className="hb-flow">
            <p className="hb-flk">오늘의 흐름</p>
            {flow.state === "none" && (run.gen.state === "run" ? (
              <p className="hb-bub bunny" role="status">{RUN_TEXT.running(run.gen.stage)}</p>
            ) : (<>
              {/* [B5/버니] 그 자리에서 정리 — 사람이 눌러야 시작(자동 시작 없음). 상세·자료 주기는 /pwa/buddy 링크로 */}
              <p className="hb-bub bunny">{RUN_TEXT.ask}{" "}
                <button type="button" className="hb-b pri in" onClick={() => run.generate({ notes: (getDay(trader, runDay) || {}).notes || [] })}>정리하기</button>
              </p>
              {run.gen.state === "failed" && (
                <p className="hb-bub bunny fixed" role="status">{run.gen.error === "facts" ? RUN_TEXT.factsFailed : errKo(run.gen.error)}</p>
              )}
              <p className="hb-fn"><Link href="/pwa/buddy" className="hb-link">버니 화면에서 정리하기 →</Link></p>
            </>))}
            {flow.state === "quiet" && <p className="hb-bub bunny">{FLOW_QUIET_TEXT}</p>}
            {flow.state === "topics" && flow.topics.map((t, i) => {
              const on = selFlow === i;
              const v = flowVote(flow.feedback, t, i);
              return (
                <div key={flowKey(t, i)} className={`hb-fi${on ? " on" : ""}`}>
                  <button type="button" className="hb-ft" aria-expanded={on} onClick={() => { setSelFlow(on ? null : i); setFlowNote(""); }}>{t.title}</button>
                  {on && (<>
                    {t.fact && <p className="hb-ff">{t.fact}</p>}
                    <div className="hb-chips">
                      {FLOW_CHIPS.map((c) => (
                        <button key={c} type="button" className="hb-chip" disabled={busy} onClick={() => send(c, t)}>{c}</button>
                      ))}
                      <button type="button" className="hb-chip" onClick={() => {
                        const r = addFlowNote(trader, flow.date, t, { getDay, addNote });
                        setFlowNote(r.added ? "자료로 담았어요. 다음 정리 때 버니 화면에서 함께 봐요." : "이미 담아 두었어요.");
                      }}>이거 더 알아봐 줘</button>
                    </div>
                    <div className="hb-fb">
                      <span>도움이 됐나요?</span>
                      {/* 👍/👎 만(자유 텍스트 없음) · 다시 누르면 해제 · 기기에만 기록 · 집계는 그리지 않는다(B6) */}
                      <button type="button" className={`hb-vote${v === "up" ? " on" : ""}`} aria-pressed={v === "up"} aria-label="도움이 됐어요"
                        onClick={() => { const fb = toggleFlowVote(trader, flow.date, t, i, "up", { getDay, patchDay }); setFlow((f) => ({ ...f, feedback: fb })); }}>👍</button>
                      <button type="button" className={`hb-vote${v === "down" ? " on" : ""}`} aria-pressed={v === "down"} aria-label="도움이 안 됐어요"
                        onClick={() => { const fb = toggleFlowVote(trader, flow.date, t, i, "down", { getDay, patchDay }); setFlow((f) => ({ ...f, feedback: fb })); }}>👎</button>
                    </div>
                    {flowNote && <p className="hb-fn" role="status">{flowNote}</p>}
                  </>)}
                </div>
              );
            })}
          </div>
          <div className="hb-chips">
            {suggestChips(model).map((c) => (
              <button key={c} type="button" className="hb-chip" disabled={busy} onClick={() => send(c)}>{c}</button>
            ))}
          </div>
          <div className="hb-msgs" aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className="hb-mw">
                <p className={`hb-bub ${m.who}${m.fixed ? " fixed" : ""}`}>
                  {m.text}
                  {m.retryQ && <button type="button" className="hb-b in" onClick={() => send(m.retryQ, m.retryT || null)}>다시</button>}
                  {m.resumeId && <button type="button" className="hb-b in" disabled={busy} onClick={() => resumeOne(m.resumeId)}>{BUNNY_TEXT.chatResumeBtn}</button>}
                </p>
                {/* [N1/버니] 근거 꼬리표 + 출처(최대 3) — 엔진이 준 url 만 링크(PWA 가 url 을 만들거나 고치지 않는다), url 빈 것은 제목만 */}
                {m.who === "bunny" && m.sources && (
                  <p className="hb-src">
                    <span className="hb-tag">{m.sources.length ? (m.basis || "출처") : BUNNY_TEXT.noSource}</span>
                    {m.sources.map((s, k) => (
                      /^https?:\/\//.test(String(s.url || ""))
                        ? <a key={k} href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="hb-sl">{s.title || s.url}</a>
                        : <span key={k} className="hb-sl">{s.title}</span>
                    ))}
                  </p>
                )}
                {m.askQ && (
                  <button type="button" className="hb-chip" disabled={busy} onClick={() => send(m.askQ)}>{BUNNY_TEXT.askResearch}</button>
                )}
              </div>
            ))}
            {busy && <p className="hb-bub bunny wait" role="status">{stage ? `버니가 ${stage}…` : "…"}</p>}
          </div>
          <form className="hb-in" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="버니에게 물어보기" maxLength={600} aria-label="버니에게 물어보기" />
            <button type="submit" className="hb-b pri" disabled={busy || !input.trim()}>보내기</button>
            <button type="button" className="hb-b" disabled={!lastBunny && !shown} onClick={() => readAloud(lastBunny ? lastBunny.text : shown)} aria-label="마지막 답 읽어 주기">🔊</button>
          </form>
          {audioErr && <p className="hb-err">읽어 주기를 시작하지 못했어요.</p>}
        </div>
      )}
      <style jsx>{STYLE}</style>
    </section>
  );
}

// ── [B2/버니] 대화로 온보딩 — 한 번에 하나 · 확인 후 저장 · 건너뛰기 · 위저드 공존 · LLM 없음 ──────────────
//   대화 말풍선은 이 컴포넌트 메모리에만. 저장은 lib/bunnyOnboard.saveOnboardValue(추정치 층 한 필드)뿐.
//   건너뛰기 = SKIP_RE(모르겠어요·건너뛸게요·없어요…) 또는 [모르겠어요] · 되묻기 = 단위 없음·못 읽음·범위 밖(아래 submit).
function BunnyOnboard({ plan, teacher, onStart, onClose }) {
  // 시작할 때의 계획을 고정한다(저장 뒤 원장이 다시 읽혀도 질문 순서가 바뀌지 않게).
  const [p0] = useState(plan || { have: [], missing: [], etfMissing: false });
  const fresh = !p0.have.length;              // 아무것도 없음 = 처음부터
  const [phase, setPhase] = useState(fresh ? "intro" : "resume"); // intro | resume | ask | confirm | done
  const [idx, setIdx] = useState(0);
  const [pending, setPending] = useState(null); // { won, uk } — 확인 전(★저장하지 않음)
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [saved, setSaved] = useState(0);
  const [limitHit] = useState(() => readChatCount() >= CHAT_DAILY_LIMIT); // B1 과 같은 카운터 — 온보딩은 LLM 을 안 쓰므로 막지 않고 위저드만 권한다
  useEffect(() => { onStart(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const step = p0.missing[idx];
  const say = (...xs) => setMsgs((m) => [...m, ...xs.map((t) => ({ who: "bunny", text: t }))]);
  const me = (t) => setMsgs((m) => [...m, { who: "me", text: t }]);
  const begin = () => { setPhase("ask"); say(p0.missing[0].ask); };
  const next = (savedNow) => {
    const n = idx + 1;
    if (n < p0.missing.length) { setIdx(n); setPhase("ask"); say(p0.missing[n].ask); return; }
    const total = saved + (savedNow ? 1 : 0);
    if (total > 0) markOnboarded(); // ★하나라도 저장했을 때만
    setPhase("done");
    say(total > 0 ? OB_TEXT.doneSaved : OB_TEXT.doneNone);
  };
  const skip = (t) => { if (t) me(t); say(OB_TEXT.skip); next(false); };
  const submit = (t0) => {
    const t = String(t0 || "").trim();
    if (!t) return;
    setInput("");
    me(t);
    const r = parseAmountKo(t);
    if (!r.ok) {
      if (r.reason === "skip") { say(OB_TEXT.skip); next(false); return; }
      say(r.reason === "no_unit" ? OB_TEXT.noUnit : OB_TEXT.unparsed);
      return;
    }
    const rc = rangeCheck(r.uk);
    if (rc === "too_big") { say(OB_TEXT.tooBig(fmtAmountKo(r.won))); return; }   // 보정하지 않고 되묻는다
    if (rc === "too_small") { say(OB_TEXT.tooSmall(fmtAmountKo(r.won))); return; }
    setPending(r); setPhase("confirm");
    say(OB_TEXT.confirm(fmtAmountKo(r.won)));                                       // 템플릿 — LLM 없음
  };
  const yes = () => {
    if (!pending || !step) return;
    me("네");
    const ok = saveOnboardValue(step.key, pending.uk);                              // ★[네] 뒤에만 저장
    setPending(null);
    if (!ok) { say("저장하지 못했어요. 직접 입력으로 넣어 주시겠어요?"); setPhase("ask"); return; }
    setSaved((n) => n + 1);
    if (step.key === "realestate") say(OB_TEXT.realestateNote);
    next(true);
  };
  const fix = () => { me("고칠게요"); setPending(null); setPhase("ask"); say(OB_TEXT.fix); };
  const haveTxt = p0.have.map((h) => `${h.label} ${fmtAmountKo(Math.round(h.uk * 1e8))}`).join(", ");
  const missTxt = p0.missing.map((s) => s.label).join("·");
  return (
    <section className="hb open ob" aria-label="버니 — 처음 설정">
      <div className="hb-open">
        <div className="hb-hd">
          <span className="hb-face" aria-hidden="true"><TutorBunny kind={teacher} phase="idle" size={34} /></span>
          <b className="hb-name">버니</b>
          <span className="hb-cnt">처음 설정</span>
          <button type="button" className="hb-b" onClick={onClose}>{phase === "done" ? "닫기" : "나중에"}</button>
        </div>
        {phase === "intro" && (<>
          <p className="hb-bub bunny">{OB_TEXT.hello}</p>
          <p className="hb-bub bunny">{OB_TEXT.connect}</p>
          <div className="hb-chips">
            <Link href="/pwa/connect" className="hb-chip">계좌 연결</Link>
            <button type="button" className="hb-chip" onClick={begin}>금액으로 할게요</button>
            <Link href="/pwa/onboarding" className="hb-chip">직접 입력할게요</Link>
          </div>
        </>)}
        {phase === "resume" && (<>
          <p className="hb-bub bunny">{OB_TEXT.resumeHave(haveTxt)} {OB_TEXT.resumeAsk(missTxt)}</p>
          <div className="hb-chips">
            <button type="button" className="hb-chip" onClick={begin}>네</button>
            <button type="button" className="hb-chip" onClick={onClose}>나중에</button>
            <Link href="/pwa/onboarding" className="hb-chip">직접 입력할게요</Link>
          </div>
        </>)}
        {(phase === "intro" || phase === "resume") && p0.etfMissing && (
          <p className="hb-bub bunny">{OB_TEXT.etf} <Link href="/pwa/etf" className="hb-link">ETF 화면 ›</Link></p>
        )}
        {(phase === "intro" || phase === "resume") && limitHit && (
          <p className="hb-bub bunny">{OB_TEXT.limit} <Link href="/pwa/onboarding" className="hb-link">직접 입력 ›</Link></p>
        )}
        <div className="hb-msgs" aria-live="polite">
          {msgs.map((m, i) => <p key={i} className={`hb-bub ${m.who}`}>{m.text}</p>)}
        </div>
        {phase === "confirm" && (
          <div className="hb-chips">
            <button type="button" className="hb-chip" onClick={yes}>네</button>
            <button type="button" className="hb-chip" onClick={fix}>고칠게요</button>
          </div>
        )}
        {phase === "ask" && (<>
          <form className="hb-in" onSubmit={(e) => { e.preventDefault(); submit(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="예: 1억 7천" maxLength={60} aria-label={step ? step.ask : "금액"} />
            <button type="submit" className="hb-b pri" disabled={!input.trim()}>보내기</button>
          </form>
          <div className="hb-chips">
            <button type="button" className="hb-chip" onClick={() => skip("모르겠어요")}>모르겠어요</button>
            <Link href="/pwa/onboarding" className="hb-chip">직접 입력할게요</Link>
          </div>
        </>)}
        {phase === "done" && p0.etfMissing && (
          <p className="hb-bub bunny">{OB_TEXT.etf} <Link href="/pwa/etf" className="hb-link">ETF 화면 ›</Link></p>
        )}
      </div>
      <style jsx>{STYLE}</style>
    </section>
  );
}

const STYLE = css`
  .hb { margin: 0 0 12px; background: var(--color-card); border: 1px solid var(--ob); border-radius: var(--radius-sm); padding: 6px 10px; color: var(--color-ink); }
  .hb.gray { border-color: var(--color-line); background: var(--color-card-soft); }
  .hb.gray .hb-t { color: var(--color-ink-3); }
  .hb-row { display: flex; align-items: center; gap: 8px; }
  .hb-face { flex-shrink: 0; width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; }
  .hb-t { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-2); line-height: 1.4; color: var(--ob-ink); overflow-wrap: anywhere; }
  .hb-t.clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .hb-consent { display: flex; align-items: center; gap: 8px; }
  .hb :global(.hb-link) { color: var(--ob); font-weight: 800; text-decoration: none; white-space: nowrap; }
  .hb-btns { flex-shrink: 0; display: flex; flex-direction: column; gap: 3px; }
  .hb-b { font: inherit; font-size: var(--fs-1); font-weight: 800; line-height: 1.2; padding: 3px 9px; border-radius: var(--radius-pill); border: 1px solid var(--ob); background: var(--color-card); color: var(--ob-ink); cursor: pointer; white-space: nowrap; }
  .hb-b.pri { background: var(--ob); border-color: var(--ob); color: var(--color-on-primary, #fff); }
  .hb-b:disabled { opacity: 0.5; cursor: default; }
  .hb-b:focus-visible, .hb-chip:focus-visible { outline: 2px solid var(--ob); outline-offset: 1px; }
  .hb.gray .hb-b { border-color: var(--color-line); color: var(--color-ink-2); background: var(--color-card); }
  .hb.gray .hb-b.pri { background: var(--color-ink-3); border-color: var(--color-ink-3); color: var(--color-card); }
  .hb-b.in { margin-left: 6px; }
  .hb-open { display: flex; flex-direction: column; gap: 6px; }
  .hb-hd { display: flex; align-items: center; gap: 8px; }
  .hb-name { font-size: var(--fs-3); color: var(--ob-ink); }
  .hb-cnt { margin-left: auto; font-size: var(--fs-1); color: var(--color-ink-3); font-variant-numeric: tabular-nums; }
  .hb-chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .hb-chip { font: inherit; font-size: var(--fs-1); font-weight: 700; padding: 4px 10px; border-radius: var(--radius-pill); border: 1px solid var(--ob); background: var(--ob-soft); color: var(--ob-ink); cursor: pointer; }
  .hb-chip:disabled { opacity: 0.5; }
  /* [B3/버니] 오늘의 흐름 */
  .hb-pill { font: inherit; font-size: var(--fs-1); font-weight: 800; line-height: 1.3; padding: 0 7px; margin-right: 6px; border-radius: var(--radius-pill); border: none; background: var(--ob-soft); color: var(--ob-ink); cursor: pointer; vertical-align: 1px; }
  .hb.gray .hb-pill { background: var(--color-card); color: var(--color-ink-2); }
  .hb-pill:focus-visible, .hb-ft:focus-visible, .hb-vote:focus-visible { outline: 2px solid var(--ob); outline-offset: 1px; }
  .hb-flow { display: flex; flex-direction: column; gap: 5px; }
  .hb-flk { margin: 2px 0 0; font-size: var(--fs-1); font-weight: 900; color: var(--color-ink-2); }
  .hb-fi { border: 1px solid var(--color-line); border-radius: var(--radius-sm); padding: 6px 9px; display: flex; flex-direction: column; gap: 6px; }
  .hb-fi.on { border-color: var(--ob); }
  .hb-ft { font: inherit; font-size: var(--fs-2); font-weight: 800; text-align: left; color: var(--color-ink); background: none; border: none; padding: 0; cursor: pointer; overflow-wrap: anywhere; }
  .hb-ff { margin: 0; font-size: var(--fs-2); line-height: 1.5; color: var(--color-ink-2); overflow-wrap: anywhere; }
  .hb-fb { display: flex; align-items: center; gap: 6px; font-size: var(--fs-1); color: var(--color-ink-3); }
  .hb-vote { font: inherit; font-size: var(--fs-3); line-height: 1; padding: 3px 8px; border-radius: var(--radius-pill); border: 1px solid var(--color-line); background: var(--color-card); cursor: pointer; }
  .hb-vote.on { border-color: var(--ob); background: var(--ob-soft); }
  .hb-fn { margin: 0; font-size: var(--fs-1); color: var(--ob-ink); }
  .hb :global(a.hb-chip) { text-decoration: none; display: inline-block; } /* [B2/버니] 링크 칩(계좌 연결·직접 입력) */
  .hb-msgs { display: flex; flex-direction: column; gap: 5px; }
  .hb-mw { display: flex; flex-direction: column; gap: 3px; } /* [N1/버니] 말풍선 + 출처 줄 묶음 */
  .hb-src { align-self: flex-start; max-width: 88%; margin: 0; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: var(--fs-1); line-height: 1.4; color: var(--color-ink-3); }
  .hb-tag { flex: none; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--color-line); background: var(--color-card-soft); color: var(--color-ink-2); font-weight: 700; }
  .hb-sl { overflow-wrap: anywhere; color: var(--color-ink-3); }
  a.hb-sl { color: var(--color-primary); text-decoration: underline; }
  .hb-mw > .hb-chip { align-self: flex-start; }
  .hb-bub { margin: 0; max-width: 88%; padding: 6px 10px; border-radius: 12px; font-size: var(--fs-2); line-height: 1.45; overflow-wrap: anywhere; }
  .hb-bub.bunny { align-self: flex-start; background: var(--ob-soft); color: var(--ob-ink); }
  .hb-bub.bunny.fixed { border: 1px dashed var(--ob); }
  .hb-bub.me { align-self: flex-end; background: var(--color-card-soft); color: var(--color-ink); }
  .hb-bub.wait { color: var(--color-ink-3); }
  .hb-in { display: flex; gap: 5px; align-items: center; }
  .hb-in input { flex: 1; min-width: 0; font: inherit; font-size: var(--fs-3); padding: 6px 10px; border: 1px solid var(--color-line); border-radius: var(--radius-pill); background: var(--color-card); color: var(--color-ink); }
  .hb-in input:focus-visible { outline: 2px solid var(--ob); outline-offset: 0; }
  .hb-err { margin: 0; font-size: var(--fs-1); color: var(--color-warning-ink); }
`;
