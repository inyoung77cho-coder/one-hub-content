// 설정 페이지 — 일반 뷰 / 운영자 뷰 분리 (워크오더 v10 §5⑤)
//   일반 사용자: 알림 · 테마 · 계정 · 연동
//   운영자(A/B 토글 소유자): 시스템 상태 · Token · Scheduler · Circuit Breaker · 버전
//   색상은 디자인 토큰(var(--…))만 사용. 다크모드는 <html data-theme> 단일 소스.
import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import BottomNav from "../../components/BottomNav";
import { setTraderGlobal } from "../../lib/trader";
import QuickAddSheet from "../../components/shared/QuickAddSheet";
import PartnerCard from "../../components/PartnerCard"; // [S31-6] 증권 계좌 개설 제휴
import VideoLink from "../../components/VideoLink"; // [S34-6] 사용법 영상 모아보기
import { VIDEOS, isKnownVideo } from "../../lib/videos";
import { APP_VERSION, BUILD_STAMP } from "../../lib/version";
import { logout } from "../../lib/session";
import ExitScreen from "../../components/ExitScreen";
import FeedbackButton from "../../components/FeedbackButton";
import { getHomeScreen, setHomeScreen } from "../../lib/homeScreen"; // [S46 R3] '자산' 첫 화면 선택(기기별·동기화 안 함)
import { getPrefs as getPersonalizePrefs, setPrefs as setPersonalizePrefs, EXPLAIN_LINE } from "../../lib/personalize"; // [S55] 성향 반영(기기별·동기화 안 함)
import { useHubV2, setHubV2 } from "../../lib/hubV2"; // [M1-4/허브] 2.0 미리보기(4탭)
import DebtEditor from "../../components/DebtEditor"; // [W1/자산] 부채 입력(순자산 전용)

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = typeof window !== "undefined" ? window.atob(base64) : "";
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

const mmss = (s) => {
  if (s == null || s < 0) return "-";
  const m = Math.floor(s / 60), sec = s % 60;
  return `${m}:${String(sec).padStart(2, "0")}`;
};

// [S38 DA-3] 매매봇 '가동' 은 프로세스 상태를 '확인했을 때만' 표시한다.
//   엔드포인트 생존(st.ok)만으로 가동을 띄우면, API 서버는 살아 있고 매매봇(onehub.service)은
//   죽은 상태에서도 '가동'으로 오인한다(ST-02). 확인하지 못한 상태는 '확인 안 됨'으로 떨어뜨린다(fail-closed).
//   봇 상태 소스: engine_status_api.get_systemd_status() → { is_active:bool, status:"running"|"stopped" }.
//   PWA 응답이 평탄화했거나 engine/systemd 아래 중첩됐을 수 있어 알려진 위치를 모두 본다(서버 쪽은 수정하지 않음).
//   A 테넌트 기준. B에서 '확인 안 됨'은 정상 동작으로 본다(A/B 운영 응답 계약 미확정).
function engineState(st) {
  // 응답 자체가 없음(프록시 미도달/실패) → 확인 안 됨
  if (!st || st.ok === false || st.reachable === false) {
    return { state: "unknown", label: "확인 안 됨", color: "var(--color-ink-3)", hint: "엔진 상태 응답을 받지 못했습니다." };
  }
  const sys = st.engine || st.systemd || st;
  const status = sys.status || st.status || null;
  // [S38 C-01] status:"error" 는 상태 조회 자체가 실패한 것(get_systemd_status 예외 경로: is_active:false·status:"error").
  //   '중단됨'으로 단정하지 않는다 — 조회 실패는 '확인 안 됨'이다(조회 오류를 확인된 중단으로 바꾸지 않는다).
  if (status === "error") {
    return { state: "unknown", label: "확인 안 됨", color: "var(--color-ink-3)", hint: "봇 프로세스 상태 조회가 실패했습니다(중단 여부 확인 불가)." };
  }
  let running;
  if (status === "running") running = true;
  else if (status === "stopped") running = false;            // 확인된 중단만 '중단됨'
  else if (typeof sys.is_active === "boolean") running = sys.is_active;
  else if (typeof st.is_active === "boolean") running = st.is_active;
  if (running === true) return { state: "up", label: "가동 중", color: "var(--color-success)", hint: "" };
  if (running === false) return { state: "down", label: "중단됨", color: "var(--color-danger)", hint: "" };
  // [S38 DA-3 라이브확인] 응답은 왔지만 매매봇 프로세스 상태 필드(is_active/status)가 없다
  //   (라이브 /api/pwa/engine-status 가 aimode·is_analyzing·regime 만 주고 봇 프로세스 상태는 안 준다).
  //   가동으로 올리지 않는다. 서버가 봇 프로세스 상태를 제공하면 자동으로 '가동 중/중단됨'이 된다.
  return { state: "unknown", label: "확인 안 됨", color: "var(--color-ink-3)", hint: "엔진 응답에 매매봇 프로세스 상태 필드가 없어 가동 여부를 확인하지 못했습니다(서버 상태 미제공 — 봇이 멈췄다는 뜻은 아님)." };
}

export default function Settings() {
  const router = useRouter();
  // [S34-6] 발행된 사용법 영상만(미발행이면 빈 배열 → 목록 안 뜸)
  const usageVideos = Object.keys(VIDEOS).filter((id) => VIDEOS[id].series === "usage" && isKnownVideo(id));
  const [health, setHealth] = useState(null);
  const [tokenSec, setTokenSec] = useState(null);
  const [theme, setTheme] = useState("light");
  const [allowZoom, setAllowZoom] = useState(false); // [S24-4] 화면 확대 허용(핀치 탈출구)
  const [homeScreen, setHomeScreenState] = useState("simple"); // [S46 R3] simple=/pwa/home(기본) · full=/pwa/assets
  const [pz, setPz] = useState({ off: false, listSort: false }); // [S55] 성향 반영 설정(기본: 반영 켜짐 · 목록 정렬 꺼짐)
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const [trader, setTrader] = useState("A");
  const [opsView, setOpsView] = useState(false); // 운영자 뷰 표시 여부
  const hubV2 = useHubV2(); // [M1-4/허브]
  const [editAsset, setEditAsset] = useState(null); // [S3.5] 온보딩 항목별 빠른 편집 시트
  const [traderStat, setTraderStat] = useState({}); // [v11 #18] 트레이더 A/B 엔진 상태 (기존 engine-status 재사용)
  const [ops, setOps] = useState(null);   // [§3-9 #18] /api/ops/traders (매수/차단/에러/채널/자율)
  const [usage, setUsage] = useState(null); // [§3-9 #19] /api/ops/usage (KIS/Claude/서버 비용)
  const [me, setMe] = useState(null); // [NI-5] 로그인 사용자 등급(tier/role) — 운영자 탭 분기·베타 배지
  const [exiting, setExiting] = useState(false); // [OS-1] 로그아웃 시 1.1초 작별 화면 표시
  const [infoTab, setInfoTab] = useState("info"); // [OS-2] 좌 "나의 정보" / 우 "내 설정변경"
  const [fb, setFb] = useState(null); // [NI-6] 피드백 대시보드(admin 전용)
  const [fbFilter, setFbFilter] = useState("all"); // [NI-6] 카테고리 필터
  const tick = useRef(null);

  // [NI-6] 피드백 목록 로딩(admin만 — 서버가 /api/ops 강제). 상태변경 후 재조회.
  const loadFeedback = useCallback(async () => {
    try {
      const r = await fetch("/api/ops/feedback");
      if (!r.ok) return;
      const d = await r.json();
      if (d && d.ok) setFb(d);
    } catch {}
  }, []);
  const setFbStatus = useCallback(async (id, status) => {
    try {
      await fetch("/api/ops/feedback", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
      loadFeedback();
    } catch {}
  }, [loadFeedback]);

  const loadHealth = useCallback(async () => {
    try {
      const r = await fetch("/api/health/status");
      const d = await r.json();
      if (d.services) {
        setHealth(d);
        const t = (d.tokens || []).find((x) => x.trader_id === "A");
        if (t) setTokenSec(t.remaining_sec);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try { setTheme(localStorage.getItem("onehub_theme") || "light"); } catch {}
    try { setAllowZoom(localStorage.getItem("onehub_allow_zoom") === "1"); } catch {}
    setHomeScreenState(getHomeScreen());
    setPz(getPersonalizePrefs());
    try { setTrader(localStorage.getItem("onehub_trader") || "A"); } catch {}
    try { setOpsView(localStorage.getItem("onehub_ops_view") === "1"); } catch {}
    loadHealth();
    ["A", "B"].forEach((t) => {
      fetch(`/api/pwa-engine-status?trader=${t}`)
        .then((r) => r.json())
        .then((d) => { if (d && d.ok) setTraderStat((prev) => ({ ...prev, [t]: d })); })
        .catch(() => {});
    });
    // [§3-9 #18] 트레이더 운영 상세(매수/차단/에러/채널/자율) — 미구현 시 graceful null 유지
    fetch("/api/ops/traders")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && Array.isArray(d.traders)) setOps(d.traders); })
      .catch(() => {});
    // [§3-9 #19] 사용금액·리소스(KIS/Claude/서버 월 비용) — 미구현 시 graceful null 유지
    fetch("/api/ops/usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && d.ok) setUsage(d); })
      .catch(() => {});
    // [NI-5] 로그인 사용자 등급 로딩(운영자 탭 분기·베타 배지)
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => { if (d && d.authenticated) setMe(d); })
      .catch(() => {});
    // [NI-6] 피드백 목록(admin만 로드됨 — 비-admin은 403 무시)
    loadFeedback();
    if (typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window) {
      navigator.serviceWorker.getRegistration().then((reg) =>
        reg?.pushManager.getSubscription().then((s) => setPushOn(!!s))).catch(() => {});
    }
    const onTrader = (e) => setTrader(e?.detail === "B" ? "B" : "A"); // [§3-8] 홈 등에서 전환 시 동기화
    window.addEventListener("onehub-trader-change", onTrader);
    const id = setInterval(loadHealth, 30000);
    return () => { clearInterval(id); window.removeEventListener("onehub-trader-change", onTrader); };
  }, [loadHealth]);

  // 토큰 남은시간 1초 카운트다운
  useEffect(() => {
    if (tokenSec == null) return;
    tick.current = setInterval(() => setTokenSec((s) => (s == null ? s : Math.max(0, s - 1))), 1000);
    return () => clearInterval(tick.current);
  }, [tokenSec == null]);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    try { localStorage.setItem("onehub_theme", next); } catch {}
    // [v10 UI] <html data-theme> 단일 소스 동기화
    try { window.dispatchEvent(new Event("onehub-theme-change")); } catch {}
  };

  const chooseTrader = (t) => {
    setTrader(t);
    setTraderGlobal(t); // [§3-8] 전 페이지 즉시 반영(브로드캐스트)
  };

  const toggleOps = () => {
    const next = !opsView;
    setOpsView(next);
    try { localStorage.setItem("onehub_ops_view", next ? "1" : "0"); } catch {}
  };

  const togglePush = async () => {
    setPushBusy(true); setPushMsg("");
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("이 브라우저는 푸시를 지원하지 않습니다.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (pushOn && existing) {
        await fetch("/api/push-unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: existing.endpoint }) }).catch(() => {});
        await existing.unsubscribe();
        setPushOn(false); setPushMsg("알림을 껐습니다.");
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") throw new Error("알림 권한이 거부되었습니다.");
        const keyRes = await fetch("/api/push-vapid-key");
        const keyData = await keyRes.json();
        if (!keyData.ok || !keyData.key) throw new Error("VAPID 키 조회 실패");
        const sub = existing || await reg.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(keyData.key) });
        const j = sub.toJSON();
        const res = await fetch("/api/push-subscribe", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trader, endpoint: j.endpoint, keys: j.keys }) });
        const d = await res.json();
        if (!d.ok) throw new Error(d.error || "구독 등록 실패");
        setPushOn(true); setPushMsg("알림을 켰습니다.");
      }
    } catch (e) { setPushMsg(String(e.message || e)); }
    finally { setPushBusy(false); }
  };

  const dark = theme === "dark";
  const svcOk = (s) => s === "active";
  const items = health ? [
    { k: "KIS", ok: (health.kis?.A?.ok) === true, v: health.kis?.A?.ok ? "연결됨" : "오류" },
    { k: "Token", ok: (tokenSec ?? 0) > 0, v: mmss(tokenSec) },
    { k: "Scheduler", ok: health.scheduler?.status === "running", v: health.scheduler?.status || "-" },
    { k: "DB", ok: health.database?.status === "ok", v: health.database?.status || "-" },
    { k: "Telegram", ok: health.telegram?.status === "connected", v: health.telegram?.status || "-" },
    { k: "AI Engine", ok: svcOk(health.services?.["onehub.service"]), v: svcOk(health.services?.["onehub.service"]) ? "running" : "stopped" },
  ] : [];
  const cb = health?.circuit_state;
  // 미상은 위험(빨강)이 아니라 중립 회색 (§5③ 시맨틱 원칙)
  const cbColor = cb === "OPEN" ? "var(--color-danger)" : cb === "HALF_OPEN" ? "var(--color-warning)" : cb ? "var(--color-success)" : "var(--color-ink-3)";
  const teleConnected = health?.telegram?.status === "connected";

  // [NI-5] 등급은 서버 세션 기준(프론트 조작 불가 — 운영자 API도 서버에서 admin 검증).
  const isAdmin = me?.user?.role === "admin";
  const showOps = opsView && isAdmin; // 운영자 뷰는 admin만
  // TODO(P3): tier==='free'/'premium' 페이월 분기는 이 등급 위에 얹는다. 지금은 결제·유료 잠금 없음(전원 beta 무료).

  return (
    <div className="m pwa-shell">
      {/* [사용자 지시] 상위 메뉴는 고정하고 그 아래 내용만 스크롤 */}
      <div className="sticky-hdr">
        {/* [OS-2] 다른 페이지와 동일한 상단 메뉴바 — ONE·HUB 로고 + 검색 + 피드백 */}
        <header className="hd">
          <button type="button" className="hd-logo" onClick={() => router.push("/pwa/today")} aria-label="오늘">ONE<span className="hd-dot">·</span>HUB</button>
          <div className="hd-ic">
            <button type="button" className="hd-search" onClick={() => router.push("/pwa?tab=analyze")} aria-label="AI 종목 검색" title="AI 종목 검색">🔍</button>
            <FeedbackButton variant="icon" screenOverride={(typeof window !== "undefined" && sessionStorage.getItem("onehub_prev_path")) || undefined} />
          </div>
        </header>
        <h1 className="hd-title">⚙️ 설정</h1>

        {/* 뷰 전환 세그먼트 — 일반 / 운영자 (운영자 탭은 admin 전용) */}
        {isAdmin && (
          <div className="seg">
            <button className={!showOps ? "on" : ""} onClick={() => showOps && toggleOps()}>일반</button>
            <button className={showOps ? "on" : ""} onClick={() => !showOps && toggleOps()}>운영자</button>
          </div>
        )}

        {/* [사용자 지시] 상위 메뉴 고정 범위에 포함되도록 삼항 밖으로 — 다른 페이지의 보유/추천
            탭과 동일한 위치의 메뉴 요소. */}
        {!showOps && (
          <div className="itab">
            <button className={infoTab === "info" ? "on" : ""} onClick={() => setInfoTab("info")}>나의 정보</button>
            <button className={infoTab === "settings" ? "on" : ""} onClick={() => setInfoTab("settings")}>내 설정 변경</button>
          </div>
        )}
      </div>

      {/* [NI-5-d] 베타 테스터 배지 — 정식 출시 후에도 무료 */}
      {me && !isAdmin && (
        <div style={{ margin: "12px 0 12px", padding: "10px 12px", borderRadius: 10, background: "rgba(99,102,241,0.12)", color: "var(--color-ink, #1e293b)", fontSize: "0.78rem", fontWeight: 700, textAlign: "center" }}>
          🧪 베타 테스터 · 정식 출시 후에도 무료로 이용하실 수 있어요
        </div>
      )}

      {!showOps ? (
        <>
          {infoTab === "info" && (
            <div className="card idcard">
              <div className="idrow">
                {me?.user?.picture ? (
                  <img className="idpic" src={me.user.picture} alt="프로필 사진" />
                ) : (
                  <div className="idpic idpic-ph">🙂</div>
                )}
                <div className="idmeta">
                  <div className="idnick">{me?.user?.nickname || "닉네임 없음"}</div>
                  <div className="idbeta">{isAdmin ? "운영자" : "베타 테스터"}</div>
                </div>
              </div>
              <div className="idline"><span className="idl">카카오톡 ID</span><span className="idv mono">{me?.user?.id || "-"}</span></div>
              <div className="idline"><span className="idl">One-hub ID</span><span className="idv mono">{me?.user?.uid ?? "-"}</span></div>
              <div className="idline"><span className="idl">이용 등급</span><span className="idv">{me?.user?.tier || "beta"}{me?.user?.lifetimeFree ? " · 평생 무료" : ""}</span></div>
              <div className="hint">프로필 사진은 카카오 계정 사진을 그대로 표시합니다.</div>
            </div>
          )}

          {infoTab !== "settings" ? null : (
          <>
          {/* ── 일반 뷰: 알림 · 테마 · 계정 · 연동 ── */}
          {/* 알림 */}
          <div className="card">
            <div className="k">알림 설정</div>
            <div className="row">
              <span className="l">Web Push 알림</span>
              <button className={`sw ${pushOn ? "on" : ""}`} disabled={pushBusy} onClick={togglePush} aria-label="푸시 토글"><span className="knob" /></button>
            </div>
            {pushMsg && <div className="msg">{pushMsg}</div>}
            <div className="hint">매매신호·리포트를 폰 푸시로도 받습니다.</div>
            {/* [S30-7] 주간 리포트가 왜 아직 안 오는지 — 빈 상태를 설명(판단이 쌓여야 시작). */}
            <div className="hint">📅 주간 리포트는 <b>판단 기록이 쌓이면 월요일 아침</b>에 보내드립니다.</div>
          </div>

          {/* 테마 */}
          <div className="card">
            <div className="k">테마</div>
            <div className="row">
              <span className="l">{dark ? "다크 모드" : "라이트 모드"}</span>
              <button className="tbtn" onClick={toggleTheme}>{dark ? "☀️ 라이트로" : "🌙 다크로"}</button>
            </div>
            {/* [S24-4] 핀치 확대 탈출구(WCAG 1.4.4) — 켜면 두 손가락 확대가 되살아난다. */}
            <div className="row" style={{ marginTop: 12, borderTop: "1px solid var(--color-line)", paddingTop: 12 }}>
              <span className="l">화면 확대 허용</span>
              <button className="tbtn" onClick={() => {
                const next = !allowZoom; setAllowZoom(next);
                try { localStorage.setItem("onehub_allow_zoom", next ? "1" : "0"); } catch (e) {}
                try { window.dispatchEvent(new Event("onehub-zoom-change")); } catch (e) {}
              }}>{allowZoom ? "켜짐" : "꺼짐"}</button>
            </div>
            <div className="hint">기본은 앱처럼 확대를 막습니다. 글자를 크게 보려면 켜세요(OS 글자 크기 설정은 항상 반영됩니다).</div>
          </div>

          {/* [S46 R3] 앱 시작·'자산' 탭의 첫 화면 — 기기별 취향(동기화 안 함). 기본 '간단히'(사용자 지시). */}
          <div className="card">
            <div className="k">첫 화면</div>
            <div className="row">
              <span className="l">앱을 켜거나 자산 탭을 누르면</span>
              <div className="tt" role="group" aria-label="자산 첫 화면">
                <button className={homeScreen === "simple" ? "on" : ""} aria-pressed={homeScreen === "simple"} onClick={() => setHomeScreenState(setHomeScreen("simple"))}>간단히</button>
                <button className={homeScreen === "full" ? "on" : ""} aria-pressed={homeScreen === "full"} onClick={() => setHomeScreenState(setHomeScreen("full"))}>전체</button>
              </div>
            </div>
            <div className="hint">간단히: 운용자산 숫자 하나와 자산군 몇 줄만. 전체: 지금까지의 자산 화면. 이 기기에만 적용됩니다.</div>
            {homeScreen === "simple" && <div className="hint"><Link href="/pwa/home" style={{ color: "var(--color-primary)", fontWeight: 700 }}>간단한 첫 화면 열기 ›</Link></div>}
          </div>

          {/* [M1-4/허브] 2.0 미리보기 — 켠 기기·계정에서만 4탭. 끄면 바로 지금 화면으로 돌아온다. */}
          <div className="card">
            <div className="k">ONE·HUB 2.0 미리보기</div>
            <div className="row">
              <span className="l">아래 메뉴를 4개로 보기 {hubV2 ? "켜짐" : "꺼짐"}</span>
              <button className={`sw ${hubV2 ? "on" : ""}`} role="switch" aria-checked={hubV2} aria-label="ONE·HUB 2.0 미리보기"
                onClick={() => setHubV2(!hubV2)}><span className="knob" /></button>
            </div>
            <div className="hint">아래 메뉴가 오늘 · 자산 · 창작 · 루틴으로 바뀝니다. 나머지 화면은 아래 '더보기'에서 엽니다. 이 기기에만 적용됩니다.</div>
          </div>
          {hubV2 && (
            <div className="card">
              <div className="k">더보기</div>
              {[["이야기", "/pwa/story"], ["현장경제(듣는 경제)", "/pwa/english"], ["오늘의 대결", "/pwa?tab=report&sec=vs"], ...(isAdmin ? [["운영자", "/pwa/operator"]] : [])].map(([l, href], i) => (
                <div className="row" key={href} style={i ? { marginTop: 8 } : undefined}>
                  <span className="l">{l}</span>
                  <button className="tbtn" onClick={() => router.push(href)}>열기</button>
                </div>
              ))}
            </div>
          )}

          {/* [S55] 성향 반영 — 설명 한 줄 + 끌 수 있게(원칙 6). 기기별 취향이라 동기화하지 않는다. */}
          <div className="card">
            <div className="k">성향 반영</div>
            <div className="row">
              <span className="l">성향 반영 {pz.off ? "꺼짐" : "켜짐"}</span>
              <button className={`sw ${pz.off ? "" : "on"}`} role="switch" aria-checked={!pz.off} aria-label={pz.off ? "성향 반영 켜기" : "성향 반영 끄기"}
                onClick={() => setPz(setPersonalizePrefs({ off: !pz.off }))}><span className="knob" /></button>
            </div>
            <div className="hint">{EXPLAIN_LINE}. 끄면 첫 화면·오늘 달라진 것·ETF 목록이 모두 기본 순서로 한 번에 돌아갑니다.</div>
            <div className="row" style={{ marginTop: 12, borderTop: "1px solid var(--color-line)", paddingTop: 12 }}>
              <span className="l">자주 보는 항목을 위로</span>
              <button className={`sw ${pz.listSort && !pz.off ? "on" : ""}`} role="switch" aria-checked={pz.listSort && !pz.off} aria-label="자주 보는 항목을 위로" disabled={pz.off}
                onClick={() => setPz(setPersonalizePrefs({ listSort: !pz.listSort }))}><span className="knob" /></button>
            </div>
            <div className="hint">ETF 화면 '내 ETF' 목록의 순서만 바꿉니다(기본 꺼짐). 금액·비중은 그대로입니다. 이 기기에만 적용됩니다.</div>
          </div>

          {/* 계정 */}
          <div className="card">
            <div className="k">계정</div>
            <div className="row">
              <span className="l">지금 보는 계좌</span>
              <div className="tt">
                <button className={trader === "A" ? "on" : ""} onClick={() => chooseTrader("A")}>A</button>
                <button className={trader === "B" ? "on" : ""} onClick={() => chooseTrader("B")}>B</button>
              </div>
            </div>
            <div className="hint">화면의 모든 자산·주문이 선택한 계좌 기준으로 표시됩니다. B를 선택하면 상단에 표시가 나타납니다.</div>
            <div className="row" style={{ marginTop: 12, borderTop: "1px solid var(--color-line)", paddingTop: 12 }}>
              <span className="l">로그아웃</span>
              <button className="tbtn" onClick={() => setExiting(true)}>로그아웃</button>
              {exiting && <ExitScreen onDone={logout} />}
            </div>
            <div className="hint">로그아웃하면 이 기기에 저장된 내 자산·게임·설정이 함께 지워집니다(공용 기기 보호).</div>
          </div>

          {/* [S3.5] 온보딩 항목별 편집 — 전체 재입력 폐기, 항목마다 독립 수정(동일 빠른입력 폼 재사용) */}
          <div className="card">
            <div className="k">온보딩 · 자산 편집</div>
            <div className="row">
              <span className="l">투자 성향</span>
              <button className="tbtn" onClick={() => router.push("/pwa/onboarding")}>수정</button>
            </div>
            {[["stock", "보유 주식"], ["etf", "보유 ETF"], ["realestate", "부동산"], ["cash", "현금"]].map(([k, l]) => (
              <div className="row" key={k} style={{ marginTop: 8 }}>
                <span className="l">{l}</span>
                <button className="tbtn" onClick={() => setEditAsset(k)}>수정</button>
              </div>
            ))}
            <DebtEditor trader={trader} />
            <div className="hint">항목별로 독립 편집합니다. 투자 성향을 바꾸면 목표 비중(AI자산 리밸런싱)이 자동 재파생됩니다.</div>
          </div>

          {/* [H2/X7] 도움말 — 용어사전·온보딩 재실행. 전문용어를 배울 곳이 없던 문제 해소. */}
          <div className="card">
            <div className="k">도움말</div>
            <div className="row">
              <span className="l">용어사전</span>
              <button className="tbtn" onClick={() => router.push("/pwa/glossary")}>열기</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="l">온보딩 다시 하기</span>
              <button className="tbtn" onClick={() => router.push("/pwa/onboarding")}>시작</button>
            </div>
            <div className="hint">어려운 용어는 용어사전에서 쉬운 말로 확인할 수 있어요. 화면 곳곳의 ⓘ도 같은 설명을 보여줍니다.</div>
            {/* [S34-6] 사용법 영상 모아보기 — 발행된 것만(미발행이면 이 목록 자체가 안 뜸) */}
            {usageVideos.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <span className="l" style={{ display: "block", marginBottom: 6 }}>사용법 영상</span>
                {usageVideos.map((id) => <div key={id}><VideoLink id={id} /></div>)}
              </div>
            )}
            {/* [V1] 빌드 스탬프 — 지금 보는 화면이 최신 배포인지 확인용 */}
            <div className="row" style={{ marginTop: 8 }}>
              <span className="l">버전</span>
              <span className="l" style={{ color: "var(--color-ink-3)", fontVariantNumeric: "tabular-nums" }}>{APP_VERSION} · {BUILD_STAMP}</span>
            </div>
          </div>

          {/* 연동 */}
          <div className="card">
            <div className="k">연동</div>
            <div className="row">
              <span className="l">텔레그램</span>
              {/* [D5/문구] 텔레그램 계정 동결(12-04 확인) — 봇 상태(health)와 무관하게 받는 쪽이 끊겼다. '연결됨' 표기 금지. */}
              <span className="badge" style={{ color: "var(--color-warning)", borderColor: "var(--color-warning)" }}>연결 안 됨(계정 동결)</span>
            </div>
            <div className="hint">매매신호와 리포트는 Discord 채널로 보냅니다(보내기 전용). 텔레그램은 계정이 동결돼 받을 수 없습니다. 승인·주문은 앱에서 하세요.</div>
            {/* [S31-6] 증권 계좌 개설 제휴 — 계약 전에는 렌더 안 됨(active:false) */}
            <PartnerCard place="settings" />
          </div>

          {/* 약관 · 개인정보 · 면책 — 정식 페이지 열람 + 동의 항목 관리 */}
          <div className="card">
            <div className="k">약관 · 개인정보 · 면책</div>
            <div className="row">
              <span className="l">이용약관</span>
              <button className="tbtn" onClick={() => router.push("/terms")}>보기</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="l">개인정보 처리방침</span>
              <button className="tbtn" onClick={() => router.push("/privacy")}>보기</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="l">투자 유의사항 · 면책 고지</span>
              <button className="tbtn" onClick={() => router.push("/disclaimer")}>보기</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="l">동의 항목 관리(마케팅 수신 등)</span>
              <button className="tbtn" onClick={() => router.push("/pwa/consent?next=/pwa/settings")}>관리</button>
            </div>
            <div className="hint">모든 정보는 참고용이며 투자자문이 아닙니다. 마케팅 정보 수신은 동의 항목 관리에서 언제든 켜고 끌 수 있어요.</div>
          </div>
          </>
          )}
        </>
      ) : (
        <>
          {/* ── 운영자 뷰: 시스템 상태 · Token · Scheduler · Circuit Breaker · 버전 ── */}
          <div className="opsnote">운영자 전용 · 시스템 상태 및 엔진 진단</div>

          {/* [NI-6] 피드백 대시보드 — 지인 의견을 한 곳에서(화면·사람·카테고리·상태) */}
          <div className="card">
            <div className="k">💬 피드백 {fb && <span className="rt">· 총 {fb.total} · 미확인 {fb.unread}</span>}</div>
            {!fb || !Array.isArray(fb.items) ? (
              <div className="hint">불러오는 중…</div>
            ) : fb.items.length === 0 ? (
              <div className="hint">아직 피드백이 없습니다. 지인이 앱 화면의 💬 버튼으로 남기면 여기에 누가·어디서·뭐라고 정리됩니다.</div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "6px 0 10px" }}>
                  {[["all", "전체"], ["bug", "🔴버그"], ["inconvenience", "🟡불편"], ["suggestion", "💡제안"], ["praise", "💚칭찬"]].map(([k, l]) => (
                    <button key={k} onClick={() => setFbFilter(k)}
                      style={{ padding: "5px 10px", borderRadius: 14, border: fbFilter === k ? "1.5px solid #4f46e5" : "1px solid var(--color-line,#e2e8f0)", background: fbFilter === k ? "rgba(79,70,229,0.1)" : "transparent", color: "var(--color-ink)", fontSize: "0.72rem", fontWeight: fbFilter === k ? 800 : 500, cursor: "pointer" }}>
                      {l}{k !== "all" && fb.counts[k] ? ` ${fb.counts[k]}` : ""}
                    </button>
                  ))}
                </div>
                {fb.items.filter((x) => fbFilter === "all" || x.category === fbFilter).map((x) => {
                  const em = { bug: "🔴", inconvenience: "🟡", suggestion: "💡", praise: "💚" }[x.category] || "·";
                  const mini = { padding: "4px 10px", borderRadius: 8, border: "1px solid var(--color-line,#e2e8f0)", background: "transparent", color: "var(--color-ink)", fontSize: "0.7rem", fontWeight: 700, cursor: "pointer" };
                  return (
                    <div key={x.id} style={{ borderTop: "1px solid var(--color-line,#eef2f7)", padding: "9px 0" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--color-ink-3)" }}>
                        {em} <b>{x.nickname}</b> · {x.screen} · {new Date(x.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        {x.status !== "new" && <span style={{ marginLeft: 6, color: x.status === "done" ? "#16a34a" : "#2563eb" }}>· {x.status === "done" ? "완료" : "확인"}</span>}
                      </div>
                      <div style={{ fontSize: "0.85rem", margin: "3px 0 6px", color: "var(--color-ink)", whiteSpace: "pre-wrap" }}>{x.message}</div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {x.status === "new" && <button style={mini} onClick={() => setFbStatus(x.id, "reviewed")}>확인</button>}
                        {x.status !== "done" && <button style={mini} onClick={() => setFbStatus(x.id, "done")}>완료</button>}
                        <a style={{ ...mini, textDecoration: "none" }} href={x.url} target="_blank" rel="noreferrer">원문 ↗</a>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* System Health */}
          <div className="card">
            <div className="k">시스템 상태 {health && <span className="rt">· {health.timestamp}</span>}</div>
            {!health && <div className="none">불러오는 중…</div>}
            {health && (
              <>
                <div className="grid">
                  {items.map((it) => (
                    <div className="hi" key={it.k}>
                      <span className="dot" style={{ background: it.ok ? "var(--color-success)" : "var(--color-danger)" }} />
                      <div className="hi-m"><span className="hi-k">{it.k}</span><span className="hi-v">{it.v}</span></div>
                    </div>
                  ))}
                </div>
                <div className="cbrow">
                  <span>Circuit Breaker</span>
                  <span className="cb" style={{ color: cbColor, borderColor: cbColor }}>{cb || "측정 준비 중"}</span>
                </div>
                <Link href="/pwa/system-health" className="detail">상세 로그·이벤트 →</Link>
              </>
            )}
          </div>

          {/* 보드 관리 — 부동산 신규 정보·리포트 수정/삭제(운영자 전용) */}
          <div className="card">
            <div className="k">보드 관리 · 부동산 신규 정보 / 리포트</div>
            <p style={{ fontSize: "0.8rem", color: "#64748B", margin: "6px 0 10px", lineHeight: 1.6 }}>
              보드에 게시된 수집 정보와 리포트를 수정하거나 내립니다.
            </p>
            <Link href="/pwa/board-admin" className="detail">보드 관리 열기 →</Link>
          </div>

          {/* [S47-6] 콘텐츠 운영(/pwa/operator) 진입 — 결정 4: 설정 > 운영자 뷰 안에 숨긴다(showOps = admin 만).
              이력: [2026-08-10] 신고가·속보 입력(InputSheet 운영자 모드)이 화면 어디서도 연결이 안 돼 있던 걸
              발견해 여기 연결했었다. S47 에서 그 입력 패널을 components/input/SpotOpPanel.js 로 떼어
              /pwa/operator '현장 메모' 탭으로 옮겼다 — 이 링크가 그 유일한 진입점이다. 지우면 다시 고아가 된다.
              시스템 진단 항목(위 시스템 상태·Token·Scheduler·Circuit Breaker·버전, 보드 관리)은 옮기지 않는다. */}
          <div className="card">
            <div className="k">콘텐츠 운영 · 현장 메모 / 리포트 요점 / 사용자 니즈</div>
            <p style={{ fontSize: "0.8rem", color: "#64748B", margin: "6px 0 10px", lineHeight: 1.6 }}>
              신고가·속보 입력(현장 메모), 주간 리포트 요점, 사용자 니즈 집계를 한 화면에서 다룹니다.
            </p>
            <Link href="/pwa/operator" className="detail">콘텐츠 운영 열기 →</Link>
          </div>

          {/* [v11 #18 / §3-9] 트레이더 A/B 관리 — engine-status + /api/ops/traders(있으면) 병합 */}
          <div className="card">
            <div className="k">트레이더 관리 · A / B</div>
            {["A", "B"].map((t) => {
              const st = traderStat[t];
              const tok = (health?.tokens || []).find((x) => x.trader_id === t);
              const op = Array.isArray(ops) ? ops.find((x) => String(x.id).toUpperCase() === t) : null;
              const eng = engineState(st); // [S38 DA-3] 가동/중단/확인 안 됨 — st.ok 단독 판단 금지
              // 채널 연동: ops.channels 우선, 없으면 텔레그램은 시스템 상태로 추정, 카톡은 미연동 기본
              const tg = op?.channels?.tg ?? "off"; // [D5/문구] 계정 동결 — 봇 health 로 '연동' 추정하지 않는다
              const kakao = op?.channels?.kakao ?? "off";
              const chBadge = (label, state) => {
                const on = state === "on", pending = state === "pending";
                const c = on ? "var(--color-success)" : pending ? "var(--color-warning-ink)" : "var(--color-ink-3)";
                const bg = on ? "var(--color-success-soft)" : pending ? "var(--color-warning-soft)" : "var(--color-card-soft)";
                return (
                  <span key={label} style={{ fontSize: "0.66rem", fontWeight: 700, padding: "2px 8px", borderRadius: 7, background: bg, color: c }}>
                    {label} {on ? "연동" : pending ? "대기" : "미연동"}
                  </span>
                );
              };
              return (
                <div key={t} style={{ padding: "10px 0", borderTop: t === "B" ? "1px solid var(--color-line)" : "none" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontWeight: 800, fontSize: "0.9rem", display: "flex", alignItems: "center" }}>
                      <span className="dot" style={{ width: 8, height: 8, borderRadius: "50%", marginRight: 6, background: eng.color }} />
                      Trader {t}
                    </span>
                    <span style={{ fontSize: "0.7rem", fontWeight: 700, padding: "2px 9px", borderRadius: 8, background: (op?.autonomous ?? st?.aimode) ? "var(--color-primary-soft)" : "var(--color-card-soft)", color: (op?.autonomous ?? st?.aimode) ? "var(--color-primary)" : "var(--color-ink-3)" }}>
                      자율모드 {(op?.autonomous ?? st?.aimode) ? "ON" : "OFF"}
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8, fontSize: "0.74rem", color: "var(--color-ink-2)" }}>
                    <div title={eng.hint || undefined}>엔진 <b style={{ color: eng.color }}>{eng.label}</b></div>
                    <div>레짐 <b style={{ color: "var(--color-ink)" }}>{st?.regime_current ?? "-"}</b></div>
                    <div>오늘 매수 <b style={{ color: "var(--color-ink)" }}>{op?.buys ?? "-"}건</b></div>
                    <div>오늘 차단 <b style={{ color: "var(--color-ink)" }}>{op?.blocks ?? "-"}건</b></div>
                    <div>에러 <b style={{ color: (op?.errors ?? 0) > 0 ? "var(--color-danger)" : "var(--color-ink)" }}>{op?.errors ?? "-"}건</b></div>
                    <div>토큰 <b style={{ color: "var(--color-ink)", fontFamily: "ui-monospace, monospace" }}>{tok ? mmss(tok.remaining_sec) : "-"}</b></div>
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    {chBadge("텔레그램", tg)}
                    {chBadge("카카오톡", kakao)}
                  </div>
                  {/* [S7.7] Trader B 카카오 OAuth CTA — 미연동 시 연결 버튼 직접 노출 */}
                  {t === "B" && kakao !== "on" && (
                    <button className="kakao-cta" onClick={() => { window.location.href = "/api/oauth/kakao/start?trader=B"; }}>
                      💬 Trader B 카카오 연결 · 친구 앱 OAuth →
                    </button>
                  )}
                </div>
              );
            })}
            {!ops && <div className="hint">매수/차단/에러 건수는 운영 집계 API(/api/ops/traders) 신설 후 실시간 표기됩니다. 현재는 엔진 가동 상태만 표시합니다.</div>}
          </div>

          {/* [v11 #19 / §3-9] 사용금액 · 리소스 — /api/ops/usage(있으면) + 실측 토큰 */}
          <div className="card">
            <div className="k">💳 사용금액 · 리소스 {usage?.month && <span className="rt">· {usage.month}</span>}</div>
            {usage ? (
              <>
                <div className="usage-total">
                  이번 달 사용금액
                  <b>₩{Number(usage.month_total ?? 0).toLocaleString("ko-KR")}</b>
                </div>
                <div className="ubreak">
                  <div className="ub"><span>KIS</span><b>{usage.kis?.quota_pct != null ? `무료한도 ${usage.kis.quota_pct}%` : "무료한도 내"}</b></div>
                  <div className="ub"><span>Claude API</span><b>₩{Number(usage.claude?.cost ?? 0).toLocaleString("ko-KR")}</b></div>
                  <div className="ub"><span>서버</span><b>₩{Number(usage.server?.cost ?? 0).toLocaleString("ko-KR")}</b></div>
                </div>
                {usage.kis?.calls != null && <div className="hint">KIS 호출 {Number(usage.kis.calls).toLocaleString("ko-KR")}회 · 무료한도 내 운영 중</div>}
              </>
            ) : (
              <>
                <div className="row"><span className="l">서버</span><span style={{ fontWeight: 700 }}>Lightsail · ap-northeast-2</span></div>
                {["A", "B"].map((t) => {
                  const tok = (health?.tokens || []).find((x) => x.trader_id === t);
                  return (
                    <div className="row" style={{ marginTop: 8 }} key={t}>
                      <span className="l">KIS 토큰 {t}</span>
                      <span style={{ fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>{tok ? mmss(tok.remaining_sec) : "-"}</span>
                    </div>
                  );
                })}
                <div className="hint">⚠️ 이번 달 사용금액(KIS 호출량 · Claude API 비용 · 서버 비용)은 아직 계측(호출 카운터/토큰 로깅) API가 없어 표기하지 않습니다. /api/ops/usage 신설 후 자동 표기됩니다.</div>
              </>
            )}
          </div>

          {/* 버전 */}
          <div className="card">
            <div className="k">버전 정보</div>
            <div className="row"><span className="l">APP_VERSION</span><span className="ver">{health?.app_version || "…"}</span></div>
          </div>
        </>
      )}

      <style jsx>{`
        .m { max-width: 480px; margin: 0 auto; min-height: 100vh; background: var(--color-bg); padding: 0 14px var(--nav-clearance-fab); font-family: var(--font-sans); color: var(--color-ink); }
        /* [사용자 지시] 상위 메뉴 고정 — 헤더뿐 아니라 타이틀·세그먼트·탭까지 하나의 블록으로 */
        .sticky-hdr { position: sticky; top: 0; z-index: 140; background: var(--color-bg); margin: 0 -14px; padding: 0 14px 4px; }
        .hd { display: flex; align-items: center; justify-content: space-between; background: var(--color-bg); padding: calc(env(safe-area-inset-top, 0px) + 10px) 4px 12px; }
        .hd-logo { font-weight: 800; font-size: var(--fs-6); letter-spacing: -.5px; color: var(--color-ink); font-family: var(--font-sans); background: none; border: none; padding: 0; cursor: pointer; }
        .hd-dot { color: var(--color-success); }
        .hd-ic { display: flex; align-items: center; gap: 8px; }
        .hd-search { width: 34px; height: 34px; border-radius: 50%; background: var(--color-card); border: none; display: grid; place-items: center; font-size: var(--fs-5); cursor: pointer; box-shadow: var(--shadow-card); }
        .hd-title { font-size: var(--fs-5); font-weight: 800; margin: 6px 2px 12px; }
        .seg { display: flex; gap: 3px; background: var(--color-card-soft); border: 1px solid var(--color-line); padding: 3px; border-radius: var(--radius-pill); margin-bottom: 12px; }
        .seg button { flex: 1; padding: 8px 0; border: none; background: none; border-radius: var(--radius-pill); font-family: var(--font-sans); font-size: var(--fs-3); font-weight: 700; color: var(--color-ink-2); cursor: pointer; }
        .seg button.on { background: var(--color-card); color: var(--color-primary); box-shadow: var(--shadow-card); }
        .itab { display: flex; gap: 3px; background: var(--color-card-soft); border: 1px solid var(--color-line); padding: 3px; border-radius: var(--radius-pill); margin-bottom: 12px; }
        .itab button { flex: 1; padding: 8px 0; border: none; background: none; border-radius: var(--radius-pill); font-family: var(--font-sans); font-size: var(--fs-3); font-weight: 700; color: var(--color-ink-2); cursor: pointer; }
        .itab button.on { background: var(--color-card); color: var(--color-primary); box-shadow: var(--shadow-card); }
        .idrow { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
        .idpic { width: 52px; height: 52px; border-radius: 50%; object-fit: cover; background: var(--color-card-soft); }
        .idpic-ph { display: grid; place-items: center; font-size: var(--fs-7); }
        .idmeta { display: flex; flex-direction: column; gap: 2px; }
        .idnick { font-size: var(--fs-5); font-weight: 800; color: var(--color-ink); }
        .idbeta { font-size: var(--fs-2); font-weight: 700; color: var(--color-ink-3); }
        .idline { display: flex; align-items: center; justify-content: space-between; padding: 9px 0; border-top: 1px solid var(--color-line); }
        .idl { font-size: var(--fs-3); color: var(--color-ink-2); }
        .idv { font-size: var(--fs-4); font-weight: 700; color: var(--color-ink); }
        .mono { font-family: ui-monospace, monospace; }
        .opsnote { font-size: var(--fs-2); color: var(--color-ink-3); margin: -2px 2px 10px; }
        .card { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card); padding: 16px; margin-bottom: 12px; box-shadow: var(--shadow-card); }
        .k { font-size: var(--fs-2); font-weight: 700; color: var(--color-ink-2); margin-bottom: 12px; } .rt { font-weight: 400; font-size: var(--fs-1); }
        .none { color: var(--color-ink-3); font-size: var(--fs-4); }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .hi { display: flex; align-items: center; gap: 8px; }
        .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
        .hi-m { display: flex; flex-direction: column; } .hi-k { font-size: var(--fs-1); color: var(--color-ink-2); } .hi-v { font-size: var(--fs-4); font-weight: 700; }
        .cbrow { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--color-line); font-size: var(--fs-3); }
        .cb { font-size: var(--fs-2); font-weight: 800; border: 1px solid; border-radius: var(--radius-sm); padding: 3px 10px; }
        .detail { display: block; margin-top: 12px; text-align: center; font-size: var(--fs-2); color: var(--color-primary); text-decoration: none; font-weight: 700; }
        .row { display: flex; align-items: center; justify-content: space-between; }
        .l { font-size: var(--fs-4); } .ver { font-family: ui-monospace, monospace; font-weight: 700; color: var(--color-primary); }
        .hint { font-size: var(--fs-2); color: var(--color-ink-3); margin-top: 10px; }
        .msg { font-size: var(--fs-2); color: var(--color-success); margin-top: 8px; }
        .badge { font-size: var(--fs-2); font-weight: 800; border: 1px solid; border-radius: var(--radius-sm); padding: 3px 10px; }
        .sw { width: 46px; height: 26px; border-radius: var(--radius-md); border: none; background: var(--color-line); position: relative; transition: background .2s; padding: 0; cursor: pointer; }
        .sw.on { background: var(--color-primary); } .sw:disabled { opacity: 0.6; }
        .knob { position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: var(--color-on-primary); transition: left .2s; }
        .sw.on .knob { left: 23px; }
        .tbtn { background: none; border: 1px solid var(--color-line); border-radius: var(--radius-sm); padding: 6px 12px; font-size: var(--fs-3); font-weight: 700; cursor: pointer; color: inherit; }
        .tt { display: flex; gap: 3px; background: var(--color-card-soft); padding: 3px; border-radius: var(--radius-pill); }
        .tt button { border: none; background: none; color: var(--color-ink-2); padding: 5px 14px; border-radius: var(--radius-pill); cursor: pointer; font-weight: 700; font-size: var(--fs-3); }
        .tt button.on { background: var(--color-primary); color: var(--color-on-primary); }
        .usage-total { display: flex; align-items: baseline; justify-content: space-between; font-size: var(--fs-3); color: var(--color-ink-2); font-weight: 700; padding-bottom: 12px; border-bottom: 1px solid var(--color-line); }
        .usage-total b { font-size: var(--fs-6); font-weight: 800; color: var(--color-ink); font-family: var(--font-display, var(--font-sans)); }
        .ubreak { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-top: 12px; }
        .ub { display: flex; flex-direction: column; gap: 3px; background: var(--color-card-soft); border-radius: var(--radius-sm); padding: 8px 10px; }
        .ub span { font-size: var(--fs-1); color: var(--color-ink-3); font-weight: 700; } .ub b { font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); }
        /* [S7.7] 카카오 B 연결 CTA */
        .kakao-cta { width: 100%; margin-top: 10px; border: none; border-radius: var(--radius-sm); padding: 10px 0; font-size: var(--fs-2); font-weight: 800; color: var(--color-ink); background: var(--color-warning); cursor: pointer; font-family: var(--font-sans); }
      `}</style>
      <style jsx global>{`body { background: var(--color-bg); margin: 0; }`}</style>
      {editAsset && <QuickAddSheet initialAsset={editAsset} onClose={() => setEditAsset(null)} />}
      <BottomNav active="settings" />
    </div>
  );
}
