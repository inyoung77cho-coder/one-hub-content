// [N4] '오늘' — 4대 그래픽 타일: ①주식·나 vs AI(히어로) ②ETF·부동산 ③리포트 ④종합자산 할일.
//   설계 원칙: 텍스트 단락 대신 숫자·막대·배지로 한눈에. 나 vs AI를 첫 화면 최상단 히어로로 승격.
//   데이터는 전부 기존 소스: 원장(lib/ledger) · /api/pwa-dashboard · /api/pwa-pending ·
//   /api/pwa/re/feed · lib/verdictLedger(판단 기록) · /api/today/news. 새로 만든 저장소 없음.
import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/router";
import { getTrader, useTrader } from "../../lib/trader";
import { latestAskingTs } from "../../lib/reAsking"; // [S45 SC-③] 내 단지 호가 7일 경과 알림
import { dedupBy } from "../../lib/useDedup";
import { getLedger as getAssetLedger } from "../../lib/ledger";
import HoldingsNews from "../../components/HoldingsNews";
import ReportTeaser from "../../components/ReportTeaser";
import ReExplore from "../../components/ReExplore";
import AlertSettingsCard from "../../components/AlertSettingsCard";
import { getStoryRegionOverride, REGIONS, getNewRegions, ackNewRegions } from "../../lib/storyRegion";
import { recordSnapshot as recordRegionSnapshot, getRegionDelta } from "../../lib/storyRegionHistory";
import { getHoldings as getEtfHoldings } from "../../lib/etfHoldings";
import { recommendEtfs } from "../../lib/etfRecommend";
import { getTargetClass, computeClassDrift, topDriftMessage } from "../../lib/targetClass"; // [S23 T-2] ETF 조치 근거 통일(자산군 목표)
import { taxFocusOf, currentMonth } from "../../lib/taxCalendar"; // [S23 T-7] 절세 팁을 달력에 연결(DAY% 회전 제거)
import { getTodayCadence } from "../../lib/todayCadence"; // [S23 T-6] 주간·월간·분기 훅
import { getIsOperator } from "../../lib/isOperator"; // [S28-8] 운영자 훅 게이트
import { getEngineImprovement } from "../../lib/engineImprovement"; // [S28-8] 이번 달 개선
import { recordVisit } from "../../lib/visitLog"; // [S23 T-10] 방문일 계기판(스트릭 배지 아님)
import useSwipeTabs from "../../components/shared/useSwipeTabs"; // [S24-5] 페이지 내 좌우 탭 스와이프
import { briefingScript } from "../../lib/briefingScript"; // [S24-9] 오늘 브리핑 대본(화면과 같은 소스)
import BriefingSpeak from "../../components/BriefingSpeak"; // [S24-9] 한국어 읽어주기
import { deriveUrgency, deriveStance } from "../../components/shared/KisHoldingsCard"; // [S20-3] 조치 판정 규칙 재사용(복제 금지)
import { computeAiFreshness } from "../../lib/aiFreshness"; // [S20-3] AI 갱신 상태(AI 탭과 공유)
import { recordSnapshot as recordAssetSnapshot, getDelta as getAssetDelta, getHistory as getAssetHistory, getAssetSeries, getResidenceChange, residenceChangeText, RESIDENCE_ASOF_TEXT } from "../../lib/assetHistory"; // [S20-3/S23 T-4/S24-1] 총자산 전일 대비·곡선(단위 일관)
import Sparkline from "../../components/shared/Sparkline"; // [S23 T-4] 총자산 스파크라인(종합자산과 공용)
import { getSnapshots as getDuelSnapshots } from "../../lib/portfolioDuel"; // [S20-3] 대결 결과 배너 판정용
import { getTodayDecision, getLedger as getVerdictLedger } from "../../lib/verdictLedger"; // [S23 T-1/T-5] 판단 기록·재등장 판정
import { getVerdictScorecard } from "../../lib/verdictStats"; // [S24-8] 성적표 상시 진입 요약
import { recordDecisionWithPrice } from "../../lib/recordDecision"; // [S23 T-1] 가격 확보→기록(추천 카드와 공유)
import { logInterest } from "../../lib/interestLog"; // [S48-2] 할 일 실행 act(10)
import { getAllStockPositions, getAllEtfPositions } from "../../lib/allHoldings"; // [S30-1/4] KIS+직접입력 통합·ETF 판단 대상
import { quoteSrcLabel } from "../../lib/quoteBasis"; // [A4/12-04] 시세 출처·지연 배지
import { markFunnel, checkD7Return } from "../../lib/funnel"; // [S30-8] 가입 깔때기 이정표
import { getLifeStage, getWithdrawInputs, computeWithdrawPlan } from "../../lib/withdrawPlan"; // [S31-4/5] 생애 단계·인출 계획
import dynamic from "next/dynamic";
const WithdrawCard = dynamic(() => import("../../components/WithdrawCard"), { ssr: false }); // [S31-4] 인출 계획(인출 모드만)
import PartnerCard from "../../components/PartnerCard"; // [S31-6] 제휴(보유0·KIS미연동일 때만·계약 전 렌더 안 됨)
import VideoLink from "../../components/VideoLink"; // [S34-6] 막힌 지점 사용법 영상(미발행이면 안 뜸)
import PensionTodayCard from "../../components/PensionTodayCard"; // [S20-PEN E-3] 연금 오늘 할 일(계좌 없으면 안 뜸)
import { cachedJson } from "../../lib/quoteCache"; // [S20-3] /api/pwa-ai-daily 중복 GET dedup
import TraderBadge from "../../components/shared/TraderBadge";
import AppHeader from "../../components/AppHeader";
import SegTabs from "../../components/shared/SegTabs";
import SyncStatus from "../../components/SyncStatus";
import BottomNav from "../../components/BottomNav";
import { useHubV2, SONG_STUDIO_URL } from "../../lib/hubV2"; // [M1-4/허브]
import DataState from "../../components/DataState";
import { saveLastGood, loadLastGood, agoLabel } from "../../lib/lastGood"; // [S33-2] 마지막 값 보존(침묵 금지)
import LastUpdated from "../../components/LastUpdated";
import MarketStatusBadge from "../../components/MarketStatusBadge";
import RotatingPageTitle from "../../components/RotatingPageTitle";
import ShareButton from "../../components/ShareButton";
import FeedbackButton from "../../components/FeedbackButton";
import { getAnnouncements, getLatestEpisodeAnnounce } from "../../lib/reports";

const CAT_KO = { global: "글로벌", macro: "거시", markets: "증시", realestate: "부동산", policy: "정책", affairs: "시사" };
// [사용자 지시] 오늘의 이야기 — 주식/부동산/ETF/기타 카드 구분. Comments.js 카테고리는 전체/주식/ETF/부동산이라
//   "전체"(미지정) 글은 여기서 "기타"로 보여준다.
const STORY_CATS = [["주식", "📈"], ["부동산", "🏠"], ["ETF", "📊"], ["기타", "💬"]];
const pctTxt = (v) => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
const rePct = (v) => (v == null ? "-" : `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}%`);
// [시황 브리핑] 텔레그램 "Today News"/"보유종목 관련 뉴스" 원문 텍스트를 카드용으로 최소 파싱.
//   구조화를 새로 만들지 않고 news_collector.py가 이미 만든 포맷 그대로 줄 단위로 나눈다.
//   원문 뉴스 제목이 스크래핑 단계에서 HTML 엔티티(&quot; 등)로 인코딩된 채 넘어오는 경우가 있어
//   같이 디코딩한다 — React는 일반 텍스트 렌더링에서 엔티티를 자동으로 풀어주지 않는다.
function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
function parseThemedNews(msg) {
  if (!msg) return [];
  const sections = [];
  let cur = null;
  for (const raw of String(msg).split("\n")) {
    const line = raw.trim();
    if (!line || line === "Today News") continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      cur = { theme: line.slice(1, -1), items: [] };
      sections.push(cur);
    } else if (line.startsWith("-") && cur) {
      cur.items.push(decodeHtmlEntities(line.replace(/^-+\s*/, "")));
    }
  }
  return sections;
}
function parsePortfolioNews(msg) {
  if (!msg) return [];
  return String(msg).split("\n").map((l) => l.trim())
    .filter((l) => l && l !== "[보유종목 관련 뉴스]")
    .map((l) => decodeHtmlEntities(l.replace(/^-+\s*/, "")));
}
// 백엔드가 positions를 문자열로 주는 경우가 있어 방어적으로 파싱
function parsePositions(dash) {
  let p = dash?.balance?.positions;
  if (typeof p === "string") { try { p = JSON.parse(p); } catch { p = null; } }
  return Array.isArray(p) ? p : [];
}

export default function TodayPage({ announcements = [] }) {
  const router = useRouter();
  const [trader] = useTrader();
  const hubV2 = useHubV2(); // [M1-4/허브]
  const [dash, setDash] = useState(null);
  const [allPos, setAllPos] = useState(null); // [S30-1] KIS + 직접입력 통합 보유(비동기 — 로드 전엔 KIS만 폴백)
  const [etfPos, setEtfPos] = useState([]); // [S30-4] ETF 보유(판단 대상) — 당일 급변
  const [lifeStage, setLifeStage] = useState("accumulate"); // [S31-4] 생애 단계(인출 모드면 상단이 바뀜)
  useEffect(() => { try { setLifeStage(getLifeStage()); } catch (e) {} }, []);
  const [pend, setPend] = useState(null);
  const [feed, setFeed] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [myComplex, setMyComplex] = useState("");
  const [reMyProp, setReMyProp] = useState(null); // [이관] 오늘의 부동산 스크리너용 내 단지 상세(전체 객체)
  const [reAskStale, setReAskStale] = useState(false); // [S45 SC-③] 내 단지 호가 기록 7일 경과
  const [status, setStatus] = useState("loading");
  const [at, setAt] = useState(null);
  const [aiDaily, setAiDaily] = useState(null); // [S20-3] 오늘 vs 전일 AI 판단 diff(AI 탭과 동일 소스)
  const [engine, setEngine] = useState(null); // [S28-8] 엔진 개선 훅용(운영자·승인대기·이번달개선)
  useEffect(() => {
    let alive = true;
    (async () => {
      const tr = (() => { try { return getTrader(); } catch (e) { return "A"; } })();
      const isOp = await getIsOperator().catch(() => false);
      let pendingCount = 0;
      if (isOp) {
        try { const d = await fetch("/api/pwa/proposals").then((r) => r.json()); pendingCount = ((d && d.proposals) || []).filter((p) => p.status === "pending").length; } catch (e) {}
      }
      const improvement = await getEngineImprovement(tr).catch(() => null);
      if (alive) setEngine({ isOperator: isOp, pendingCount, improvement });
    })();
    return () => { alive = false; };
  }, []);
  const [assetDelta, setAssetDelta] = useState(null); // [S20-3] 총자산 전일 대비(lib/assetHistory)
  const [notis, setNotis] = useState([]); // [알림] 텔레그램/리포트 알림 피드
  const [opNotes, setOpNotes] = useState([]); // [알림] OneHub 신고가(spot_price)
  const [reBrief, setReBrief] = useState(null); // [사용자 지시] 내 부동산 vs 지역 대장단지 가격 비교(re/briefing 재사용)
  const reBriefLoadedRef = useRef(false); // [S21-1] 부동산 탭 진입 시 1회만 briefing 로드
  const [storyComments, setStoryComments] = useState([]); // [사용자 지시] 오늘의 이야기 — 카테고리별(주식/부동산/ETF/기타) 미리보기
  const [regionDelta, setRegionDelta] = useState(null); // [이야기 탭] 지역별 이야기 건수 증감(참석자 추적 불가 — 건수로 대체, 확인 완료)
  const [newRegions, setNewRegions] = useState([]); // [이야기 탭] REGIONS에 새로 추가된 동(로컬 "본 목록" 대비)
  const [news, setNews] = useState(null); // [뉴스 통합] 오늘의 뉴스 — 부모가 한 번 fetch 해 카테고리별로 나눠 쓴다
  const [newsStale, setNewsStale] = useState(null); // [S33-2] 마지막 값 표시 중이면 그 시각(ts)
  const [newsFailed, setNewsFailed] = useState(false); // [S33-2] 못 받아왔고 마지막 값도 없음 → 자리표시자
  const [brief, setBrief] = useState(null); // [시황 브리핑] 텔레그램 "ONE-HUB Market Brief"와 같은 스냅샷 — 대결 탭 카드용
  const [briefOpen, setBriefOpen] = useState(false); // [시황 브리핑] 전체 지표 더보기 토글
  const [newsBrief, setNewsBrief] = useState(null); // [시황 브리핑] 텔레그램 "Today News"/"보유종목 관련 뉴스" 원문 스냅샷
  const [newsOpen, setNewsOpen] = useState(false); // ETF·부동산 타일 뉴스 더보기
  // [2026-08-05] 뉴스 상세는 useState가 아니라 URL(?news=id)에서 파생 — history에 진짜 항목이
  //   쌓이므로 뒤로가기를 누르면 페이지를 벗어나지 않고 팝업만 닫히고 스크롤 위치가 그대로 남는다.
  //   (예전엔 순수 React state라 back을 누르면 "오늘" 페이지 자체를 벗어났다.)
  const newsDetail = router.query.news && Array.isArray(news)
    ? news.find((n) => String(n.id) === String(router.query.news)) || null
    : null;
  const openNewsDetail = (n) => {
    router.push({ pathname: router.pathname, query: { ...router.query, news: n.id } }, undefined, { shallow: true, scroll: false });
  };
  const closeNewsDetail = () => {
    if (router.query.news) router.back();
  };
  const [view, setView] = useState(0); // [OS-2] 0=자산 1=부동산 2=ETF 3=이야기
  // [S23 T-3] 화면을 URL(?v=)에 싣는다 — 공유·새로고침·딥링크 유지. 뉴스 모달(?news=)과 같은 쿼리에 공존.
  const V_NAMES = ["assets", "re", "etf", "story"];
  const vToIdx = (v) => { const i = V_NAMES.indexOf(String(v || "")); return i >= 0 ? i : 0; };
  useEffect(() => {
    if (!router.isReady) return; // [검증 교훈] isReady 전 query 는 빈값 → 딥링크 튕김 방지
    setView(vToIdx(router.query.v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady, router.query.v]);
  // [S45 SB] 세그먼트 배지(버블)를 탭하면 그 화면의 '할 일 목록'으로 스크롤한다 —
  //   숫자만 보이고 뭘 해야 하는지 안 보이던 문제. 배지가 가리키는 실제 목록으로 데려간다.
  //   자산(0)=주식 할 일 카드, 부동산(1)=신고가(관심단지) 카드. 스와이프 전환은 스크롤하지 않는다.
  const stockTodoRef = useRef(null);
  const reNotesRef = useRef(null);
  const goView = (i, scrollToTodo = false) => {
    // [S24-5 함정6] 탭 전환은 router.replace — push 를 쓰면 뒤로가기를 여러 번 눌러야 페이지를 벗어난다.
    //   뉴스 모달(?news=)만 push 를 유지(openNewsDetail).
    setView(i);
    router.replace({ pathname: router.pathname, query: { ...router.query, v: V_NAMES[i] } }, undefined, { shallow: true, scroll: false });
    if (scrollToTodo) {
      const ref = i === 0 ? stockTodoRef : i === 1 ? reNotesRef : null;
      if (ref) setTimeout(() => { try { ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 60);
    }
  };
  const swipe = useSwipeTabs({ index: view, count: 4, onChange: goView });
  // [ETF] 오늘의 ETF — 주간 상승률 최고(국내/해외) 실데이터(movers). ETF 뷰 진입 시 1회 로드.
  const [etfMovers, setEtfMovers] = useState(null);
  useEffect(() => {
    if (view !== 2 || etfMovers != null) return;
    let alive = true;
    fetch(`/api/pwa/etf/movers?trader=${getTrader()}`).then((r) => r.json())
      .then((d) => { if (alive) setEtfMovers(d && !d.error ? d : {}); })
      .catch(() => { if (alive) setEtfMovers({}); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const load = useCallback(() => {
    const tr = getTrader();
    try { markFunnel("signup", tr); checkD7Return(tr); } catch (e) {} // [S30-8] 첫 로드=가입 관문 + 7일 재방문
    setStatus((s) => (dash ? "stale" : "loading"));
    let myProp = null;
    try { myProp = JSON.parse(localStorage.getItem("onehub_re_my_property") || "null"); setMyComplex(myProp?.name || ""); setReMyProp(myProp || null); } catch (e) {}
    // [S45 SC-③] 내 단지가 있는데 호가 기록이 7일 넘게 비었으면 '시세 갱신' 한 줄을 띄운다(주간 주기).
    try {
      const hasComplex = !!(myProp && myProp.name);
      const last = latestAskingTs(tr);
      setReAskStale(hasComplex && (last == null || (Date.now() - last) > 7 * 86400000));
    } catch (e) { setReAskStale(false); }
    Promise.all([
      cachedJson(`/api/pwa-dashboard?trader=${tr}`), // [S21-5] 오늘/AI 탭 공유 URL → 중복 GET dedup
      fetch(`/api/pwa-pending?trader=${tr}`).then((r) => r.json()).catch(() => null),
      getAssetLedger(tr).catch(() => null),
    ]).then(([d, p, L]) => {
      // [S33-2] 성공하면 저장, 못 받았으면 마지막 값으로 복원 — 빈 화면 대신 마지막 값을 보여준다.
      //   (전역 배너가 "마지막으로 확인한 값" 이라고 이미 말한다.) 실패를 0/빈값으로 위장하지 않는다.
      let dd = d, LL = L, fresh = !!(d || L);
      if (dd) saveLastGood("dash", dd); else { const lg = loadLastGood("dash"); if (lg) dd = lg.data; }
      if (LL) saveLastGood("ledger", LL); else { const lg = loadLastGood("ledger"); if (lg) LL = lg.data; }
      setDash(dd); setPend(p); setLedger(LL); setAt(new Date()); // [S23 T-8] re/feed 는 부동산 화면 지연 로드로 이동
      // 새 값이 하나라도 오면 ok. 새 값은 없지만 마지막 값이 있으면 stale(이전 데이터 표시). 둘 다 없으면 error.
      setStatus(fresh ? "ok" : (dd || LL) ? "stale" : "error");
      // [S30-1/2] KIS + 직접입력 통합(직접입력 시세·등락은 여기서 채움). dash 를 넘겨 요청 중복 방지.
      getAllStockPositions(tr, { dash: dd }).then((ap) => {
        setAllPos(ap);
        try { if ((ap || []).some((p) => p.code)) markFunnel("first_holding", tr); } catch (e) {} // [S30-8] KIS·직접입력 보유 관문
      }).catch(() => {});
      // [S30-4] ETF 보유도 판단 대상(당일 급변). ETF 시세는 자체 배치(주식과 같은 /api/etf/quote 캐시 공유).
      getAllEtfPositions(tr).then((ep) => { setEtfPos(ep); try { if ((ep || []).length) markFunnel("first_holding", tr); } catch (e) {} }).catch(() => {});
      // [S20-3] 총자산이 유효할 때만 오늘치 스냅샷 적립 후 전일 대비 계산(assets.js 와 동일 규칙).
      if (L && L.ok && L.total_uk != null) { recordAssetSnapshot(tr, L); setAssetDelta(getAssetDelta(tr)); }
    });
    // [S20-3] 상단 3행 요약 중 'AI 변화 한 줄' — AI 탭(index.js)과 같은 URL이라 캐시를 공유한다.
    cachedJson(`/api/pwa-ai-daily?trader=${tr}`).then((d) => { if (d && d.ok) setAiDaily(d); }).catch(() => {});
    fetch(`/api/notifications?trader=${tr}`).then((r) => r.json())
      .then((n) => { if (n?.ok && Array.isArray(n.items)) setNotis(dedupBy(n.items, (x) => x.id ?? `${x.title || ""}|${x.body || ""}|${x.sent_at || x.created_at || ""}`)); }).catch(() => {});
    // [S33-2] 뉴스: 성공→저장 / 실패→마지막 값+"N시간 전 기준" / 마지막 값도 없으면→자리표시자.
    //   cachedJson 은 미도달 시 null 을 준다(throw 안 함). ★setNews([]) 로 '못 받아옴'을 '뉴스 없음'으로 위장하지 않는다.
    const restoreNews = () => {
      const lg = loadLastGood("news");
      if (lg && Array.isArray(lg.data)) { setNews(lg.data); setNewsStale(lg.ts); setNewsFailed(false); }
      else { setNews(null); setNewsFailed(true); }
    };
    cachedJson(`/api/today/news`) // [S21-5] HoldingsNews 와 같은 URL → 중복 GET dedup
      .then((d) => {
        if (Array.isArray(d?.items)) { setNews(d.items); setNewsStale(null); setNewsFailed(false); saveLastGood("news", d.items); }
        else restoreNews();
      })
      .catch(restoreNews);
    fetch(`/api/pwa-market-brief`).then((r) => r.json())
      .then((d) => { if (d?.ok && d.brief) setBrief(d.brief); }).catch(() => {});
    fetch(`/api/pwa-today-news-brief`).then((r) => r.json())
      .then((d) => { if (d?.ok && d.brief) setNewsBrief(d.brief); }).catch(() => {});
    // [S23 T-8] re/feed·re-spot(부동산)·comments·story-region-stats(이야기)는 기본 화면에서 안 쓰이므로
    //   각 화면 활성 시(초기 ?v= 진입 포함) 지연 로드한다(loadReData·loadStoryData). 여기선 로컬 계산만.
    setNewRegions(getNewRegions());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dash]);

  // [S23 T-8] 부동산 화면 데이터 — re/feed(대장 대비), re-spot(운영자 신고가). 화면 활성 시 1회.
  const reDataLoadedRef = useRef(false);
  const loadReData = useCallback(() => {
    fetch(`/api/pwa/re/feed`).then((r) => r.json()).then((f) => setFeed(f)).catch(() => {});
    let myProp = null;
    try { myProp = JSON.parse(localStorage.getItem("onehub_re_my_property") || "null"); } catch (e) {}
    if (myProp?.name) fetch(`/api/input/re-spot?complex_name=${encodeURIComponent(myProp.name)}`).then((r) => r.json())
      .then((s) => { if (s?.ok && Array.isArray(s.items)) setOpNotes(s.items); }).catch(() => {});
  }, []);
  // [S23 T-8] 이야기 화면 데이터 — comments, story-region-stats. 화면 활성 시 1회.
  const storyLoadedRef = useRef(false);
  const loadStoryData = useCallback(() => {
    const region = getStoryRegionOverride() || Object.values(REGIONS)[0][0];
    fetch(`/api/comments?date=${encodeURIComponent(region)}`).then((r) => r.json())
      .then((d) => { if (Array.isArray(d?.comments)) setStoryComments(d.comments); }).catch(() => {});
    fetch(`/api/story-region-stats`).then((r) => r.json())
      .then((d) => { if (!d?.ok || !d.counts) return; recordRegionSnapshot(d.counts); setRegionDelta(getRegionDelta()); }).catch(() => {});
  }, []);

  useEffect(() => {
    try { recordVisit(getTrader()); } catch (e) {} // [S23 T-10] 오늘 접속 기록(주간 리포트 계기판)
    load();
    const on = () => { reBriefLoadedRef.current = false; reDataLoadedRef.current = false; storyLoadedRef.current = false; load(); }; // [S21-1/S23 T-8] 자산 변경 시 지연 데이터도 재로드 허용
    window.addEventListener("onehub-trader-change", on);
    window.addEventListener("onehub-assets-change", on);
    return () => {
      window.removeEventListener("onehub-trader-change", on);
      window.removeEventListener("onehub-assets-change", on);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // [S21-1] 부동산 브리핑 지연 로드 — 부동산 탭(view===1) 진입 시 1회만 호출한다.
  //   내 단지 법정동으로 region 을 잡아 briefing, 그 값으로 reBrief/reHeadline/myLeaderGapPct 채움.
  const loadReBrief = useCallback(() => {
    let myProp = null;
    try { myProp = JSON.parse(localStorage.getItem("onehub_re_my_property") || "null"); } catch (e) {}
    const loadBriefing = (region) =>
      fetch(`/api/pwa/re/briefing${region ? `?region=${encodeURIComponent(region)}` : ""}`).then((r) => r.json())
        .then((b) => { if (b && !b.error) setReBrief(b); }).catch(() => {});
    if (myProp?.name) {
      fetch(`/api/pwa/re/complexAreas?complex=${encodeURIComponent(myProp.name)}`).then((r) => r.json())
        .then((d) => loadBriefing(d?.법정동 || null))
        .catch(() => loadBriefing(null));
    } else {
      loadBriefing(null);
    }
  }, []);
  useEffect(() => {
    // [S23 T-8] 조건은 '탭을 눌렀을 때'가 아니라 '해당 화면이 활성일 때' — ?v=re/story 직접 진입도 포함.
    if (view === 1) {
      if (!reBriefLoadedRef.current) { reBriefLoadedRef.current = true; loadReBrief(); }
      if (!reDataLoadedRef.current) { reDataLoadedRef.current = true; loadReData(); }
    }
    if (view === 3 && !storyLoadedRef.current) { storyLoadedRef.current = true; loadStoryData(); }
  }, [view, loadReBrief, loadReData, loadStoryData]);

  const dismissNewRegions = useCallback((e) => {
    e.stopPropagation();
    ackNewRegions();
    setNewRegions([]);
  }, []);

  // [S30-1] 통합 보유(KIS+직접입력) 로드 후엔 그걸, 로드 전엔 KIS만 폴백(KIS 사용자 무깜빡·무회귀).
  const positions = allPos != null ? allPos : parsePositions(dash);
  const pendItems = pend?.ok ? (pend.items ?? []) : [];
  // [S30-1] 직접입력·ETF 임을 배지로 — "내가 넣은 게 여기 있구나". KIS 는 배지 없음(기본).
  const srcBadge = (src) => src === "manual" ? <span className="sc-src">직접입력</span> : src === "etf" ? <span className="sc-src etf">ETF</span> : null;
  // [A4/12-04] 시세 출처 배지(yahoo · 15분 지연 등) — KIS 실시간이 아닌 값 옆에 붙인다. 시세 기준 불일치 = 급변 판정 보류 목록.
  const quoteBadge = (p) => { const l = p && p.source !== "kis" ? quoteSrcLabel(p.quote_source) : null; return l ? <span className="src-badge">{l}</span> : null; };
  const basisMismatch = [...positions, ...etfPos].filter((p) => p && p._basisMismatch)
    .filter((p, i, arr) => arr.findIndex((x) => x.code === p.code) === i);

  // ── 결정 대기: 승인 대기 + 손절선 임박(주식 · 나 vs AI 도메인의 액션 항목)
  const nearStop = positions.filter((p) => {
    const sl = Number(p.stop_loss) || 0, cur = Number(p.current_price) || 0;
    return sl > 0 && cur > 0 && cur <= sl * 1.02;
  });

  const bd = ledger?.breakdown || {};
  const ukTxt = (v) => (v == null || !Number.isFinite(Number(v)) ? null : `${Number(v).toFixed(1)}억`);

  // [사용자 지시] 내 부동산 가격 평균 변동 — 이미 받아오던 feed(실거래 피드)에서 내 단지만 추출.
  //   평형별 상세 비교는 이 페이지의 데이터로는 어려워(부동산 페이지 전용 API 필요) 링크로 안내.
  const myFeedEntry = myComplex ? (feed?.feed || []).find((f) => f.단지명 === myComplex) || null : null;
  const myLeaderGapPct = myFeedEntry?.거래금액_억 && reBrief?.leader_price
    ? (Number(myFeedEntry.거래금액_억) / Number(reBrief.leader_price)) * 100
    : null;

  // ── 뉴스: 카테고리로 뷰 배분(대결=증시, 부동산=부동산, ETF=글로벌/거시/정책)
  const allNews = news || [];
  const stockNews = allNews.filter((n) => n.category === "markets").slice(0, 6);
  const realestateNews = allNews.filter((n) => n.category === "realestate").slice(0, 8);
  const etfNews = allNews.filter((n) => ["global", "macro", "policy"].includes(n.category)).slice(0, 8);

  // ── 오늘(KST) 날짜 문자열 — 아래 헤드라인 계산과 criticalNotis 필터 둘 다에서 씀.
  const kd = new Date(Date.now() + 9 * 3600 * 1000);
  const todayStr = `${kd.getUTCFullYear()}-${String(kd.getUTCMonth() + 1).padStart(2, "0")}-${String(kd.getUTCDate()).padStart(2, "0")}`;

  // ══ [S20-3] 오늘 탭 상단 3행 요약 — ①총자산 ②오늘 조치할 종목 ③AI 변화 한 줄 ══
  //   설계 목적(사용자 정의): "자산의 처분 유무를 확인하고 현재 자산을 이해하는 관문."
  // ── 행1: 총자산 전일 대비(assets.js 와 같은 표기 규칙을 로컬에 소량 복제 — import 금지 지시)
  const dvUk = (v) => (v == null ? null : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}억`);
  const dCls = (v) => (v == null ? "" : v > 0.004 ? "up" : v < -0.004 ? "dn" : "flat");
  const totalUk = ledger?.total_uk != null && Number.isFinite(Number(ledger.total_uk)) ? Number(ledger.total_uk) : null;
  // [S23 T-2] 운용자산 위계 — assets.js(S22-7)와 같은 규칙. 계산은 lib/ledger.js 필드를 읽기만 한다(다시 빼지 않음).
  const residenceUk = bd.residence_uk != null ? Number(bd.residence_uk) : null;
  const hasResidence = residenceUk != null && residenceUk > 0.005;
  const operatingUk = bd.operating_uk != null ? Number(bd.operating_uk) : totalUk;
  // [A2/자산 12-05] 1행 큰 숫자 = 운용자산(연금·실거주 제외) — 홈·자산 지도와 같은 원장 필드(대표 결정 12-05).
  //   실거주가 없으면 operating_ex_pension_uk = total_uk. 필드가 없으면(구 원장) 실거주 있는 계정은 숫자를 비운다(합산 금지).
  const headUk = bd.operating_ex_pension_uk != null ? Number(bd.operating_ex_pension_uk) : (hasResidence ? null : totalUk);
  // [S46 R0] 인출 계산기 기준 자산 — operating_uk 에 연금 잔액이 들어갔지만, 인출 계산은 '연금 월수령'을
  //   따로 받는다. 잔액까지 넣으면 이중 계산이라 원장의 구 정의(연금 제외) 필드를 그대로 읽는다.
  const withdrawBaseUk = hasResidence
    ? (bd.operating_ex_pension_uk != null ? Number(bd.operating_ex_pension_uk) : operatingUk)
    : totalUk;
  // [S24-1] 전일 대비 — 운용 델타 우선, 없으면(구 스냅샷) 총자산 델타로 폴백하되 라벨에 기준을 밝힌다.
  const headDelta = hasResidence ? (assetDelta?.operatingExPension ?? assetDelta?.total ?? null) : (assetDelta?.total ?? null); // [A2/자산 12-05] 머리 숫자와 같은 기준
  const headDeltaBasis = (hasResidence && assetDelta?.operatingExPension == null && headDelta != null) ? " · 총자산 기준" : "";
  const residenceChg = hasResidence ? residenceChangeText(getResidenceChange(trader)) : null; // [S63/자산] 실거주 급변 설명(값·델타 불변)
  const realtyDelta = assetDelta?.residence ?? assetDelta?.realty ?? null; // 부동산(실거주) 시세 갱신 — 별도 줄
  // ── 행2: 오늘 조치할 종목 — 목표가 도달/손절 근접만(deriveUrgency rank<=2), 최대 3개
  const actionStocks = positions
    .filter((p) => deriveUrgency(p).rank <= 2)
    .sort((a, b) => deriveUrgency(a).rank - deriveUrgency(b).rank)
    .slice(0, 3);
  // [D8/문구] 같은 이름 종목이 둘 이상(계좌·입력 경로가 다른 동일 종목)이면 증권사·수량을 붙여 구분한다 — 같은 문장 2건 방지.
  const actionNameCnt = actionStocks.reduce((m, p) => { m[p.name] = (m[p.name] || 0) + 1; return m; }, {});
  const actionName = (p) => actionNameCnt[p.name] > 1 ? `${p.name} · ${[p.broker || null, Number(p.qty) > 0 ? `${Number(p.qty).toLocaleString()}주` : null].filter(Boolean).join(" ") || "수량 미입력"}` : p.name;
  // [S23 T-3] 세그먼트 배지 — 자산=조치 종목, 부동산=신고가(지연 로드 후), ETF=배지 없음, 이야기=새 소식. 0이면 렌더 안 함.
  const segBadges = [actionStocks.length, opNotes.length, 0, (newRegions?.length || 0)];
  // 조치 근거 1줄 — KisHoldingsCard 와 동일한 목표가 잔여/손절 근접 계산.
  const actionReason = (p) => {
    const cur = Number(p.current_price) || 0, tgt = Number(p.target) || 0, sl = Number(p.stop_loss) || 0;
    const u = deriveUrgency(p);
    if (u.rank === 0 && sl > 0 && cur > 0) return `손절선까지 ${((sl / cur - 1) * 100).toFixed(1)}%`;
    if (u.rank === 1 && tgt > 0 && cur > 0) return `목표가까지 +${((tgt / cur - 1) * 100).toFixed(1)}%`;
    if (p.change_1d != null) { const d = Number(p.change_1d); return `당일 ${d >= 0 ? "+" : ""}${d.toFixed(1)}% 급변`; } // [S35-1] 반올림 누락 수정(소수점 15자리 넘침)
    return deriveStance(p).reason;
  };
  // 조치가 없을 때도 근거와 함께 — '손절선 최근접 −X.X%'(KisHoldingsCard toStop 과 동일 부호).
  const toStops = positions
    .map((p) => { const sl = Number(p.stop_loss) || 0, cur = Number(p.current_price) || 0; return sl > 0 && cur > 0 ? (sl / cur - 1) * 100 : null; })
    .filter((x) => x != null);
  const nearestToStop = toStops.length ? Math.max(...toStops) : null;
  // 자산군 확장 — ETF 리밸런싱 이탈(보유가 있고 규칙기반 갭이 잡힐 때만), 부동산 대장 대비 포지션.
  const etfHoldingsCnt = getEtfHoldings(trader).length;
  // [S23 T-2 #4] ETF 조치 근거를 assets.js '오늘의 한 수'와 같은 소스로 통일 — 자산군 목표(onehub_target_class)
  //   이탈. 두 화면이 다른 목표(ETF 내부배분 vs 자산군배분)로 다른 말을 하던 것을 하나로.
  const opClass = {
    stock: bd.stock_uk != null ? Number(bd.stock_uk) : 0,
    etf: bd.etf_uk != null ? Number(bd.etf_uk) : 0,
    realestate: Math.max(0, (bd.realestate_uk != null ? Number(bd.realestate_uk) : 0) - (residenceUk || 0)),
    cash: bd.cash_uk != null ? Number(bd.cash_uk) : 0,
  };
  let etfRebalMsg = null;
  try {
    const classMsg = topDriftMessage(computeClassDrift(opClass, getTargetClass(), bd.operating_ex_pension_uk)); // [A3/자산] 자산 지도와 같은 분모
    if (classMsg && classMsg.tone === "warn") etfRebalMsg = classMsg.text;
  } catch (e) {}
  // [S23 T-6] 주간·월간·분기 훅 — 발동한 날에만 카드 1장. 기존 소스만 사용, 데이터 없으면 빈 배열.
  // [S31-5] 인출기면 커버율·지속연수를 월초 훅으로(월 1회). 축적기엔 withdraw=null(회귀 없음).
  const withdrawCadence = (() => {
    if (lifeStage !== "withdraw") return null;
    try {
      const w = getWithdrawInputs();
      const plan = computeWithdrawPlan({ operatingUk: withdrawBaseUk != null ? withdrawBaseUk : totalUk, monthlyExpense: Number(w.expense) || 0, monthlyPension: Number(w.pension) || 0, monthlyDividend: Number(w.dividend) || 0 });
      return { stage: "withdraw", coverRate: plan.coverRate, years: plan.years };
    } catch (e) { return null; }
  })();
  const cadenceHooks = (() => { try { return getTodayCadence({ trader, opClass, engine, withdraw: withdrawCadence }); } catch (e) { return []; } })();
  // ── 행3: AI 변화 한 줄(AI 탭과 동일 규칙 — lib/aiFreshness)
  const aiFreshness = computeAiFreshness(aiDaily, dash);
  // ── 대결 결과 배너 — 오늘 스냅샷이 찍힌 날에만 노출(없으면 렌더 안 함).
  const duelSnaps = getDuelSnapshots(trader);
  const duelResultToday = duelSnaps.length > 0 && duelSnaps[duelSnaps.length - 1].date === todayStr;
  // ── '봇이 보낸 뉴스' 정직한 날짜 — 배치 날짜가 오늘이 아니면 '오늘 신규 없음 · 최근 {날짜}'.
  const botNewsStale = newsBrief?.date && newsBrief.date !== todayStr;

  // [사용자 지시] 대결 탭 이외 탭들도 맨 위 카드가 비어 보이지 않도록 — 그날 가장 중요한 항목 한 줄
  //   요약. 우선순위 폭포: 내 보유 관련 실제 변동 → 그 외 실제 이벤트(신고가·저평가) → 배경 정보(지역
  //   시황) → 마지막 안내 문구. "내 것"이 있으면 항상 최우선(가장 개인적으로 의미 있는 정보이므로).
  const reHeadline = myFeedEntry?.변동률 != null
    ? `🏠 ${myComplex} 최근 실거래 ${myFeedEntry.거래금액_억}억 · 직전 대비 ${rePct(myFeedEntry.변동률)}`
    : opNotes.length > 0
    ? `🏢 ${opNotes[0].complex_name}${opNotes[0].price_manwon ? ` ${(opNotes[0].price_manwon / 10000).toFixed(2)}억` : ""} 신고가 발생`
    : reBrief?.under?.length > 0
    ? `📉 ${reBrief.under[0].단지명} 지역 대비 +${Number(reBrief.under[0].gap).toFixed(1)}% 저평가`
    : reBrief?.leader
    ? `🏠 지역 대장 ${reBrief.leader}${reBrief.leader_price != null ? ` ${Number(reBrief.leader_price).toFixed(2)}억` : ""} · 분기 ${rePct(reBrief.chg_q)}`
    : "오늘의 부동산 뉴스와 신고가를 아래에서 확인하세요.";
  // [사용자 지시] ETF 헤드라인 — 보유 중인 ETF 티커가 언급된 뉴스를 최우선으로.
  const myEtfTickers = getEtfHoldings(trader).map((h) => String(h.ticker || "").trim()).filter((t) => t.length >= 2);
  const myEtfNews = myEtfTickers.length > 0
    ? allNews.find((n) => myEtfTickers.some((tk) => `${n.headline || ""} ${n.summary_md || ""}`.includes(tk)))
    : null;
  // [사용자 지시] global/macro/policy로 분류된 뉴스엔 ETF와 무관한 지정학·시사 기사가 많이 섞여
  //   있어, 그대로 1순위 대체로 쓰면 "ETF 관련"이라 보기 어려운 헤드라인이 뜬다. 지수·환율·금리 등
  //   ETF 가격에 실제로 연동되는 키워드가 있는 것만 2순위로 인정하고, 그마저 없으면 평가액(실데이터)
  //   기반 안내로 대체 — 무관한 뉴스를 "ETF 정보"인 것처럼 보여주지 않는다.
  const ETF_KW = /코스피|코스닥|나스닥|S&P|다우|지수|금리|환율|달러|연준|Fed|금값|국채|증시/i;
  const etfRelNews = etfNews.find((n) => ETF_KW.test(`${n.headline || ""} ${n.summary_md || ""}`));
  const etfHeadline = myEtfNews
    ? `📌 보유 ETF 관련 · ${myEtfNews.headline}`
    : etfRelNews
    ? `📰 ${etfRelNews.headline}`
    : ukTxt(bd.etf_uk)
    ? `📊 ETF 평가 ${ukTxt(bd.etf_uk)} · 오늘은 보유 ETF 관련 특이 뉴스가 없어요.`
    : "오늘은 특별한 ETF 관련 이슈가 없어요 — 평소 배분을 유지하세요.";
  const storySorted = [...storyComments].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  // ts는 클라 시각(ms) — KST 자정 이후분만 "오늘"로 센다(todayStr은 위에서 이미 계산).
  const isToday = (c) => {
    const kd2 = new Date((c.ts || 0) + 9 * 3600 * 1000);
    return `${kd2.getUTCFullYear()}-${String(kd2.getUTCMonth() + 1).padStart(2, "0")}-${String(kd2.getUTCDate()).padStart(2, "0")}` === todayStr;
  };
  const storyTodayList = storySorted.filter(isToday);
  // [사용자 지시] "가장 중요하거나 재미있는" 댓글 — 좋아요 등 참여 데이터가 없어 가장 가까운 대리
  //   지표로 "오늘 중 가장 긴(내용이 실린) 글"을 쓴다. 오늘 글이 없으면 최근 글로 대체.
  const storyPick = storyTodayList.length > 0
    ? [...storyTodayList].sort((a, b) => String(b.text || "").length - String(a.text || "").length)[0]
    : storySorted[0] || null;
  const storyHeadline = storyPick
    ? storyTodayList.length > 0
      ? `💬 오늘 ${storyTodayList.length}개의 새 이야기 · "${String(storyPick.text || "").slice(0, 28)}${String(storyPick.text || "").length > 28 ? "…" : ""}"`
      : `💬 최근 이야기 "${String(storyPick.text || "").slice(0, 28)}${String(storyPick.text || "").length > 28 ? "…" : ""}"`
    : "아직 등록된 동네 이야기가 없어요 — 첫 이야기를 남겨보세요.";

  // ── 오늘 중요 알림(매매·손절·서킷 등) — 히어로에 접어 넣는다. OneHub 신고가·루틴 알림은 제외.
  const RT = /오늘 해야 하는 것|전략 성과|최근 30일|Report|리포트|브리핑|Morning|Evening|Started|Status/i;
  const IMP = /매수|매도|체결|손절|익절|승인|신호|차단|자율|서킷|circuit|오류|error|급등|급락|주문|대결|승부|채점|OPEN|CLOSED/i;
  const criticalNotis = notis.filter((n) => {
    const ts = String(n.sent_at || n.created_at || "");
    const txt = `${n.title || ""} ${n.noti_type || ""} ${n.body || ""}`;
    const isCrit = /critical|important/i.test(n.noti_type || "");
    const isRoutine = RT.test(n.title || "");
    return ts.startsWith(todayStr) && (isCrit || IMP.test(txt)) && !isRoutine;
  }).slice(0, 3);

  // ── [사용자 지시] "오늘의 대결" 탭 카드3 — 주식 관련 할일 체크리스트(손절임박·AI매수제안·중요알림).
  //   체크 상태는 오늘 날짜(todayStr) 키로 저장 — 자정 넘어가면 다른 키가 되어 자동 초기화된다.
  //   (체크는 "확인함" 표시일 뿐, 실제 포트폴리오 위험이 해소된 게 아니므로 매일 새로 보여줘야 안전)
  // [S23 T-1/T-5] '할 일' = 판단을 요구하는 주식 항목만. 각 행에서 그 자리에서 매도/보유/관망을 기록한다.
  //   손절 임박·승인 대기가 판단 대상. 뉴스는 '읽을 거리'로 분리(아래), 알림은 정보 행으로 남긴다.
  const RETRIGGER_DROP_PCT = -4; // 어제 판단 이후 이만큼 더 빠지면 '판단 재검토'로 다시 올린다(하드코딩 상수 단일화)
  // [S30-2] 당일 급변(deriveUrgency rank 2 = change_1d ≥ 임계) — 손절선·목표가가 없어도 시세만으로 판정.
  //   ★사슬이 여기서 켜진다: 직접입력 종목이 급변하면 3버튼 판단 목록에 오르고, [보유]/[관망]이 원장에 쌓인다.
  //   KIS·직접입력 동일 적용(경계 없이 전부 동일). nearStop(손절)·pendItems(AI) 와 code 로 중복 제거됨(todoStock).
  const spikeActionable = positions
    .filter((p) => p.code && deriveUrgency(p).rank === 2)
    .slice(0, 5)
    .map((p) => {
      const cur = Number(p.current_price) || 0;
      const day = Number(p.change_1d);
      return {
        kind: "stock", code: p.code, name: p.name, entry: cur > 0 ? cur : null, source: p.source,
        title: `${p.name}${Number.isFinite(day) ? ` ${pctTxt(day)}` : ""}`,
        sub: `당일 ${day >= 0 ? "급등" : "급락"} ${Math.abs(day || 0).toFixed(1)}% — 점검 필요${quoteSrcLabel(p.quote_source) && p.source !== "kis" ? ` · ${quoteSrcLabel(p.quote_source)}` : ""}`,
      };
    });
  // [S30-4] ETF 판단 — 손절/목표 대신 '당일 급변'(rank 2)을 주 신호로. 배분 이탈은 오늘 조치의 ETF 리밸런싱 링크로 안내(중복 규칙 안 만듦).
  const etfActionable = etfPos
    .filter((p) => p.code && deriveUrgency(p).rank === 2)
    .slice(0, 3)
    .map((p) => {
      const day = Number(p.change_1d);
      return {
        kind: "stock", code: p.code, name: p.name, entry: Number(p.current_price) || null, source: "etf",
        title: `${p.name}${Number.isFinite(day) ? ` ${pctTxt(day)}` : ""}`,
        sub: `당일 ${day >= 0 ? "급등" : "급락"} ${Math.abs(day || 0).toFixed(1)}% — 비중 점검${quoteSrcLabel(p.quote_source) && p.source !== "kis" ? ` · ${quoteSrcLabel(p.quote_source)}` : ""}`,
      };
    });
  const stockActionable = [
    ...etfActionable,
    ...nearStop.slice(0, 3).map((p, i) => {
      const sl = Number(p.stop_loss) || 0;
      const cur = Number(p.current_price) || 0;
      const breached = sl > 0 && cur > 0 && cur < sl;
      const distPct = sl > 0 && cur > 0 ? (cur / sl - 1) * 100 : null;
      return {
        kind: "stock", code: p.code, name: p.name, entry: cur > 0 ? cur : null, source: p.source,
        title: `${p.name} ${pctTxt(p.pnl_rate)}`,
        sub: breached ? `손절선 ${sl.toLocaleString()}원 이탈 — 매도 검토 필요` : (distPct != null ? `손절선까지 ${Math.abs(distPct).toFixed(1)}% 남음` : "손절 근접"),
      };
    }),
    ...spikeActionable,
    ...pendItems.slice(0, 3).map((p) => ({
      kind: "stock", code: p.code, name: p.name || p.stock || p.code, entry: null, source: "kis",
      title: p.name || p.stock || p.code,
      sub: p.reason || "AI 매수 제안 — 매수/관망 판단",
    })),
  ];
  // 오늘 이미 판단한 종목은 목록에서 제외(getTodayDecision).
  const notDecidedTodos = stockActionable.filter((t) => !t.code || !getTodayDecision(t.code, trader));
  // 어제 판단 후 임계 이상 추가 하락한 종목은 '판단 재검토'로 다시 올린다(원장 entry 대비 현재가). 다른 앱이 못 하는 화면.
  const recheckTodos = (() => {
    try {
      const led = getVerdictLedger(trader) || [];
      const byCode = {};
      led.forEach((e) => { if (e.code && (!byCode[e.code] || e.ts > byCode[e.code].ts)) byCode[e.code] = e; });
      const out = [];
      positions.forEach((p) => {
        const prev = byCode[p.code];
        if (!prev || !(Number(prev.entry) > 0) || getTodayDecision(p.code, trader)) return;
        const cur = Number(p.current_price) || 0;
        if (!(cur > 0)) return;
        const chg = (cur / Number(prev.entry) - 1) * 100;
        if (chg <= RETRIGGER_DROP_PCT) out.push({
          kind: "stock", code: p.code, name: p.name, entry: cur, recheck: true,
          title: `${p.name} 판단 재검토`,
          sub: `${prev.decision === "take" ? "보유" : "관망"} 판단 · 이후 ${chg.toFixed(1)}% 추가 하락`,
        });
      });
      return out;
    } catch (e) { return []; }
  })();
  const todoStock = [...notDecidedTodos, ...recheckTodos].filter((t, i, arr) => arr.findIndex((x) => x.code && x.code === t.code) === i);
  const todoNoti = criticalNotis.map((n, i) => ({ kind: "noti", key: `noti-${n.id ?? i}`, title: n.title || n.message || "알림" }));

  // [S23 T-1] 이번 세션 즉시 피드백('✓ 기록됨 · HH:MM')·인라인 오류(alert 금지).
  const [recorded, setRecorded] = useState({}); // code → { decision, at }
  const [decErr, setDecErr] = useState({});     // code → 메시지
  const [readOpen, setReadOpen] = useState(false); // [S24-6] 읽을 거리(뉴스 3장 통합) 기본 접힘
  // choice: 'sell'|'hold'|'pass'. 원장 스키마는 take/pass 2값 — 보유=take, 매도·관망=pass(둘 다 미보유,
  //   하락하면 정답으로 채점). 눌린 라벨은 UI 피드백용으로 따로 보관한다.
  const recordTodo = async (item, choice) => {
    if (!item.code) return;
    const decision = choice === "hold" ? "take" : "pass";
    setDecErr((m) => { const n = { ...m }; delete n[item.code]; return n; });
    try {
      await recordDecisionWithPrice({ code: item.code, name: item.name, decision, trader, source: "today", priceHint: item.entry });
      logInterest("act", item.source === "etf" ? "etf" : "stock", item.code, trader); // [S48-2] 기록 성공 후에만(예외 시 catch 로 빠짐)
      const now = new Date();
      setRecorded((m) => ({ ...m, [item.code]: { label: choice, at: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` } }));
    } catch (e) {
      setDecErr((m) => ({ ...m, [item.code]: "기록 실패 — 잠시 후 다시 시도해 주세요" }));
    }
  };
  const recordedCount = Object.keys(recorded).length;
  // [S23 T-1] 비판단 행(부동산 관심단지·이야기)용 '확인함' 토글 — 세션 전용(onehub_today_check localStorage 제거:
  //   날짜별 키가 무한 누적되고 정리 코드가 없던 문제 해소). 판단 원장과 무관한 단순 표시.
  const [checked, setChecked] = useState(() => new Set());
  const toggleCheck = (key) => setChecked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  // [S23 T-5] 할 일 0건이 '좋은 상태'임을 근거와 함께 말한다 — 손절선 최근접 거리(%).
  const nearestStopPct = (() => {
    let best = null;
    positions.forEach((p) => { const sl = Number(p.stop_loss) || 0; const cur = Number(p.current_price) || 0; if (sl > 0 && cur > 0) { const d = (cur / sl - 1) * 100; if (best == null || d < best) best = d; } });
    return best;
  })();
  // [S24-7] 조치가 없어도 매일 바뀌는 진짜 콘텐츠 = 내 과거 판단의 경과. 최근 판단 3건의 이후 수익률.
  const priceByCode = (() => { const m = {}; positions.forEach((p) => { if (p.code) m[String(p.code)] = Number(p.current_price) || 0; }); return m; })();
  const verdictProgress = (() => {
    let led = [];
    try { led = getVerdictLedger(trader) || []; } catch (e) {}
    return led
      .filter((e) => e.code && Number(e.entry) > 0)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .slice(0, 3)
      .map((e) => {
        const cur = priceByCode[String(e.code)] || null;
        const ret = cur > 0 ? (cur / Number(e.entry) - 1) * 100 : null;
        const days = Math.max(0, Math.floor((Date.now() - (e.ts || Date.now())) / 86400000));
        const mature = days >= 3;
        const correct = ret == null ? null : (e.decision === "pass" ? ret < 0 : ret >= 0);
        return { code: e.code, name: e.name || e.code, decision: e.decision, ret, days, mature, correct, backfilled: !!e.entry_backfilled };
      });
  })();
  // [S24-7] 판단 기록이 아예 없을 때 — 손절선 최근접 3종목(관망 버튼용).
  const observeStocks = [...positions]
    .filter((p) => p.code && Number(p.current_price) > 0 && !getTodayDecision(p.code, trader))
    .map((p) => { const sl = Number(p.stop_loss) || 0; const cur = Number(p.current_price) || 0; return { p, dist: sl > 0 ? (cur / sl - 1) * 100 : 999 }; })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 3)
    .map((x) => ({ code: x.p.code, name: x.p.name, entry: Number(x.p.current_price) || null, dist: x.dist }));
  // [S28-8] 최종 폴백 = AI 의 최근 판단 경과(조치·내 판단 경과 둘 다 없을 때). 매일 바뀌는 재료.
  const aiYesterday = (() => {
    const chg = (aiDaily && aiDaily.changes) || [];
    const acts = chg.filter((c) => c && (c.type === "action" || c.type === "new") && (c.name || c.stock || c.code)).slice(0, 3);
    if (!acts.length) return null;
    return { date: aiDaily && aiDaily.today_date, items: acts };
  })();
  // [S24-9] 오늘 브리핑 대본 — 화면과 같은 값(운용자산·조치·판단 경과)으로. S24-1 이후라 숫자 정합.
  const briefScript = (() => {
    try {
      const d = new Date();
      return briefingScript({
        dateLabel: `${d.getMonth() + 1}월 ${d.getDate()}일`,
        headUk, hasResidence, deltaUk: headDelta,
        todoCount: todoStock.length,
        positionCount: positions.length,
        progress: verdictProgress,
        aiLine: aiFreshness && typeof aiFreshness.line === "string" ? aiFreshness.line : null,
      });
    } catch (e) { return ""; }
  })();

  return (
    <div className="td" onTouchStart={swipe.onTouchStart} onTouchMove={swipe.onTouchMove} onTouchEnd={swipe.onTouchEnd}>
      {/* [사용자 지시] 상위 메뉴는 고정하고 그 아래 내용만 스크롤 */}
      <div className="sticky-hdr">
        <AppHeader />

        {/* [S23 T-3] 4칸 세그먼트 탭 — 네 화면이 다 보이고, 현재 위치를 알고, 바로 오간다. URL(?v=)에 실린다. */}
        <div className="td-titlewrap">
          <SegTabs
            items={[
              { key: "asset", label: "자산", badge: segBadges[0] },
              { key: "re", label: "부동산", badge: segBadges[1] },
              { key: "etf", label: "ETF", badge: segBadges[2] },
              { key: "story", label: "이야기", badge: segBadges[3] },
            ]}
            index={view}
            onChange={(i) => goView(i, (segBadges[i] || 0) > 0)}
            ariaLabel="오늘 화면"
          />
        </div>
      </div>
      {/* [사용자 지시] KRX/NXT 장운영 배지는 "오늘의 대결"(주식) 탭에서만 — 부동산/ETF/이야기엔 불필요 */}
      <div className="td-market">{view === 0 && <MarketStatusBadge />}{at && <span className="td-fresh3"><LastUpdated timestamp={at} onRefresh={load} /></span>}</div>

      <SyncStatus />
      <DataState status={status} hasData={!!dash || !!ledger} onRetry={load} skeletonLines={4} skeletonBlock>

        {/* ══ "오늘의 대결" — 카드1(대결) · 카드2(주식 뉴스) · 카드3(주식 할일) 3장으로 통일 ══ */}
        {view === 0 && (<div className="td-v0">
        {/* [S31-4] 인출기 — 이번 달 인출 계획을 맨 위(order 0). 축적기 사용자에겐 안 뜸(회귀 없음). */}
        {lifeStage === "withdraw" && (
          <div style={{ order: 0 }}><WithdrawCard operatingUk={withdrawBaseUk != null ? withdrawBaseUk : (totalUk != null ? totalUk : null)} /></div>
        )}
        {/* [2026-09-27] 증권계좌 미연동(KIS 잔고 0)일 때 — 첫 사용자 연결 안내(연동·붙여넣기·직접입력). 연결되면 자동으로 사라짐. */}
        {positions.length === 0 && (
          <a href="/pwa/connect" style={{ order: 0, display: "flex", alignItems: "center", gap: 10, textDecoration: "none",
            background: "var(--color-card)", border: "1px solid var(--color-primary)", borderRadius: "var(--radius-card, 14px)",
            color: "var(--color-ink)", padding: 14, marginBottom: 12, boxShadow: "var(--shadow-card)" }}>
            <span style={{ fontSize: 22 }}>🔗</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: "block", fontSize: "var(--fs-3)" }}>증권계좌 연결하기</b>
              <span style={{ fontSize: "var(--fs-1)", color: "var(--color-ink-3)", wordBreak: "keep-all" }}>주식·ETF·연금을 자동으로 불러오세요 · 연동/붙여넣기/직접입력</span>
            </span>
            <span style={{ color: "var(--color-primary)", fontSize: 20 }}>›</span>
          </a>
        )}
        {/* [S31-6] 보유 0건(KIS 미연동+직접입력 없음)일 때만 제휴 자리 — 계약 전엔 렌더 안 됨. AI 판단 화면 아님. */}
        {positions.length === 0 && (
          <div style={{ order: 2 }}><PartnerCard place="today" compact /></div>
        )}
        {/* [S24-6] 화면 위계 — flex order 로 재배치(JSX 이동 없이): ①요약 ②판단 ③주기훅 ④읽을거리. */}
        {/* [S23 T-6] 주기 훅 — 발동한 날에만(월/월초/분기초/11월) 카드 1장. 매일은 안 뜬다. */}
        {cadenceHooks.some((h) => !h.compact) && (
          <section className="card td-cadence" style={{ order: 3 }}>
            {cadenceHooks.filter((h) => !h.compact).map((h) => (
              <button type="button" className="tc-row" key={h.key} onClick={() => router.push(h.href)}>
                <span className="tc-ic">{h.icon}</span>
                <span className="tc-body"><b className="tc-t">{h.title}</b><span className="tc-s">{h.text}</span></span>
                <span className="tc-arrow">›</span>
              </button>
            ))}
          </section>
        )}
        {/* [D13/문구] 복습 표현 — 카드 대신 맨 아래 한 줄 배지(접힘). 적체는 '별도 정리 대상'으로만 표시, 지우지 않는다. */}
        {cadenceHooks.filter((h) => h.compact).map((h) => (
          <button type="button" className="td-compact-hook" style={{ order: 6 }} key={h.key} onClick={() => router.push(h.href)}>
            {h.icon} 복습할 표현 <b>{h.count}</b>개{h.backlog ? <span className="td-backlog"> · 적체 — 별도 정리 대상</span> : null} ›
          </button>
        ))}
        {/* [S20-3] 카드0 — 오늘 1화면 요약 3행: ①총자산 ②오늘 조치할 종목 ③AI 변화. 최상단 고정. */}
        <section className="card td-sum" style={{ order: 1 }}>
          {/* 행1 — [S23 T-2] 운용자산(실거주 제외) + 운용 전일 대비 + 마지막 갱신. 실거주 없으면 총자산. */}
          <div className="tds-row tds-asset">
            <span className="tds-k">{hasResidence ? "운용자산" : "총자산"}</span>
            {headUk != null ? (
              <b className="tds-total">{headUk.toFixed(2)}억</b>
            ) : (
              <b className="tds-total tds-muted">불러오는 중…</b>
            )}
            {headDelta != null ? (
              <span className={`tds-dchip ${dCls(headDelta)}`}>{headDelta >= 0 ? "▲" : "▼"} {dvUk(headDelta)} <i>{assetDelta?.days > 1 ? `${assetDelta.days}일 전 대비` : "어제 대비"}{headDeltaBasis}</i></span>
            ) : headUk != null ? (
              <span className="tds-dnew">오늘부터 기록 — 내일부터 전일 대비 표시</span>
            ) : null}
            {/* [S24-1] 30일 곡선 — 단위 일관 시계열(operating/total 혼합 금지). 2건 미만이면 '기록 중 N일째'. */}
            {(() => {
              const s = getAssetSeries(trader, hasResidence).slice(-30);
              if (s.length >= 2) return <Sparkline data={s} className="tds-spark" />;
              const n = getAssetHistory(trader).length;
              return n >= 1 ? <span className="tds-dnew">기록 중 · {n}일째</span> : null;
            })()}
            {at && <span className="tds-fresh"><LastUpdated timestamp={at} onRefresh={load} /></span>}
          </div>
          {/* [S24-9] 오늘 요약 한국어로 들려주기 — 출퇴근·운전 중. 버튼 탭에서만 재생(iOS), MediaSession. */}
          {briefScript && (
            <div className="tds-speakrow">
              <BriefingSpeak script={briefScript} />
              {/* [S25-10] 각 페이지를 통합한 하루 한 클립 */}
              <button type="button" className="tds-cliplink" onClick={() => router.push("/pwa/clip")}>🎧 오늘 브리핑 전체 듣기 →</button>
            </div>
          )}
          {/* [S23 T-2] 총자산·실거주는 작은 줄로(assets.js 와 같은 문구·기호). 시세 갱신은 판단 성과와 분리. */}
          {hasResidence && (
            <div className="tds-subtotals">
              <span>총자산 {totalUk != null ? totalUk.toFixed(2) : "-"}억</span>
              <span>🔑 실거주 {residenceUk.toFixed(2)}억 · 못 파는 자산 · {RESIDENCE_ASOF_TEXT}</span>
              {/* [S63/자산] 실거주 값은 직접 입력·실거래 대표가·매수가 중 하나라 '실거래 반영'이라고 단정하지 않는다. */}
              {realtyDelta != null && Math.abs(realtyDelta) > 0.004 && (
                <span className="tds-realty-upd">부동산 평가 변동 {realtyDelta >= 0 ? "+" : "−"}{Math.abs(realtyDelta).toFixed(2)}억</span>
              )}
            </div>
          )}
          {residenceChg && <div className="tds-note" data-testid="residence-chg">{residenceChg}</div>}

          {/* 행2 — 오늘 조치할 종목(목표가 도달/손절 근접) */}
          <div className="tds-row tds-act">
            <span className="tds-k">오늘 조치</span>
            <div className="tds-actbody">
              {actionStocks.length > 0 ? (
                actionStocks.map((p, i) => {
                  const u = deriveUrgency(p), st = deriveStance(p);
                  return (
                    <button type="button" className="tds-actrow" key={`${p.code || ""}-${i}`} onClick={() => router.push("/pwa?tab=portfolio")}>
                      <span className="tds-badge" style={{ color: u.color, borderColor: u.color }}>{u.badge}</span>
                      <span className="tds-nm">{srcBadge(p.source)}{actionName(p)}</span>
                      <span className="tds-stance" style={{ color: st.color }}>{st.label}</span>
                      <span className="tds-reason">{actionReason(p)}{quoteBadge(p)}</span>
                    </button>
                  );
                })
              ) : (
                <div className="tds-none">
                  {positions.length > 0
                    ? `${positions.length}종목 모두 유지 구간${nearestToStop != null ? ` · 손절선 최근접 ${nearestToStop.toFixed(1)}%` : ""}`
                    : /* [S30-7] 직접 입력 사용자에게 '증권사 연동' 은 틀린 말 — 빠른 입력으로 안내 */
                      (<button type="button" className="tds-emptylink" onClick={() => router.push("/pwa/input")}>보유 종목을 넣으면 매일 조치할 것을 알려드립니다 → 빠른 입력</button>)}
                </div>
              )}
              {/* [A4/12-04] 저장 전일 종가와 시세 소스 전일가가 3% 넘게 어긋난 종목 — '급변' 판정 대신 경고만 */}
              {basisMismatch.length > 0 && (
                <div className="tds-basiswarn" role="status">
                  ⚠ 시세 기준 불일치 · {basisMismatch.map((p) => `${p.name}${p._changeSaved != null ? ` ${p._changeSaved >= 0 ? "+" : "−"}${Math.abs(p._changeSaved).toFixed(1)}%(저장 전일가 기준)` : ""}`).join(", ")} — 시세 소스 전일가와 3% 넘게 달라 급변 판정을 보류했습니다
                </div>
              )}
              {/* 자산군 확장 — ETF 리밸런싱 · 부동산 대장 대비(주식만이 아닌 3축 통합) */}
              <div className="tds-more">
                {etfRebalMsg ? (
                  <button type="button" className="tds-morerow" onClick={() => router.push("/pwa/etf?etf=rec")}>
                    <span className="tds-mk">📊 배분</span><span className="tds-mv">{etfRebalMsg}</span>
                  </button>
                ) : (
                  <button type="button" className="tds-morerow" onClick={() => router.push("/pwa/etf?etf=rec")}>
                    <span className="tds-mk">📊 ETF</span><span className="tds-mv tds-link">리밸런싱 확인 →</span>
                  </button>
                )}
                {myFeedEntry && myLeaderGapPct != null ? (
                  <button type="button" className="tds-morerow" onClick={() => router.push("/pwa/realestate")}>
                    <span className="tds-mk">🏠 부동산</span><span className="tds-mv">{myComplex} 대장 대비 {myLeaderGapPct.toFixed(1)}% 수준</span>
                  </button>
                ) : (
                  <button type="button" className="tds-morerow" onClick={() => router.push("/pwa/realestate")}>
                    <span className="tds-mk">🏠 부동산</span><span className="tds-mv tds-link">내 단지 포지션 →</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 행3 — 어제 대비 AI 변화 한 줄 */}
          {aiFreshness.hasData && (
            <div className={`tds-row tds-ai ${aiFreshness.stale ? "stale" : "ok"}`}>
              <span className="tds-k">AI 변화</span>
              <span className="tds-aitext">
                {aiFreshness.stale
                  ? <>오늘 새 매수 판단 없음{aiFreshness.analysisDate ? <> · 최근 분석 <b>{aiFreshness.analysisLabel}</b></> : null}</>
                  : <>오늘 분석 완료{aiFreshness.diffs.length > 0 ? <> · {aiFreshness.diffs.join(" · ")}</> : null}</>}
              </span>
            </div>
          )}
        </section>

        {/* [S20-3] 대결 카드는 AI 탭으로 이동. 결과가 나온 날만 배너 한 줄로(테두리 없는 한 줄 — 카드 아님). */}
        {duelResultToday && (
          <button type="button" className="td-duel-banner" style={{ order: 4 }} onClick={() => router.push("/pwa?tab=report&sec=vs")}>
            🏆 오늘의 <b>나 vs AI</b> 대결 결과가 나왔어요 · AI 탭에서 보기 →
          </button>
        )}

        {/* [S24-6] 읽을 거리 — 시황·봇 뉴스·주식 뉴스 3장을 한 묶음으로. 기본 접힘, 헤더에 건수만(삭제 아님·접기). */}
        <button type="button" className="card td-readhead td-demote" style={{ order: 5 }} onClick={() => setReadOpen((o) => !o)}>
          <span className="td-readhead-t">📰 읽을 거리</span>
          {(() => { const n = (stockNews?.length || 0) + (brief ? 1 : 0) + (newsBrief ? 1 : 0); return n > 0 ? <span className="td-readhead-n">오늘 {n}건</span> : null; })()}
          {/* [S33-2] 실패를 '없음'으로 위장하지 않는다 — 마지막 값이면 시각 꼬리표, 못 받았으면 그대로 말한다. */}
          {newsStale && <span className="td-readhead-stale">{agoLabel(newsStale)}</span>}
          {newsFailed && <span className="td-readhead-stale">지금 불러오지 못함</span>}
          <span className="td-readhead-x">{readOpen ? "접기 ▲" : "펼치기 ▼"}</span>
        </button>
        {readOpen && (<div style={{ order: 5 }}>
        {newsFailed && (
          <section className="card"><div className="td-readfail">읽을 거리를 지금 불러오지 못했습니다 — 잠시 후 다시 시도합니다. <button type="button" className="td-readfail-btn" onClick={load}>다시 시도</button></div></section>
        )}

        {/* 카드1.5 — 시황 브리핑. 텔레그램 "ONE-HUB Market Brief"와 같은 스냅샷을
            /api/pwa-market-brief로 받아 압축 요약. 데이터가 아직 없으면(신규 배포 직후 등)
            그냥 안 보여준다 — 빈 카드보다 정직한 생략이 낫다. */}
        {brief && (
          <section className="card mb">
            <div className="sn-h">📡 오늘 시황 브리핑{brief.date ? ` · ${brief.date}` : ""}</div>
            <div className="mb-badges">
              {brief.heat_grade && (
                <span className={`mb-badge mb-heat-${String(brief.heat_grade).toLowerCase()}`}>
                  Heat {brief.heat_score != null ? Math.round(brief.heat_score) : "-"} · {brief.heat_grade}
                </span>
              )}
              {brief.fg_rating && <span className="mb-badge">Fear&amp;Greed {brief.fg_score != null ? Math.round(brief.fg_score) : "-"} · {brief.fg_rating}</span>}
            </div>
            <div className="tile-2col">
              <div className="mini-stat">
                <div className="mini-body">
                  <div className="mini-t">Nasdaq</div>
                  <div className={`mini-s ${(brief.nasdaq_chg ?? 0) > 0 ? "up" : (brief.nasdaq_chg ?? 0) < 0 ? "dn" : ""}`}>
                    {brief.nasdaq_price ?? "-"} ({pctTxt(brief.nasdaq_chg ?? 0)})
                  </div>
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-body">
                  <div className="mini-t">SOX</div>
                  <div className={`mini-s ${(brief.sox_chg ?? 0) > 0 ? "up" : (brief.sox_chg ?? 0) < 0 ? "dn" : ""}`}>
                    {brief.sox_price ?? "-"} ({pctTxt(brief.sox_chg ?? 0)})
                  </div>
                </div>
              </div>
            </div>
            {briefOpen && (
              <div className="sn-sub">
                <div className="sn-sub-h">전체 지표</div>
                <div className="mb-grid">
                  <div>S&amp;P500 {brief.sp500_price ?? "-"} ({pctTxt(brief.sp500_chg ?? 0)})</div>
                  <div>VIX {brief.vix ?? "-"}</div>
                  <div>DXY {brief.dxy_price ?? "-"} ({pctTxt(brief.dxy_chg ?? 0)})</div>
                  <div>WTI ${brief.wti ?? "-"}</div>
                  <div>Gold ${brief.gold ?? "-"}</div>
                  <div>Copper ${brief.copper_price ?? "-"} ({pctTxt(brief.copper_chg ?? 0)})</div>
                  <div>USD/KRW {brief.usdkrw ?? "-"}</div>
                  <div>US10Y {brief.us10y ?? "-"}%</div>
                  <div>YieldCurve {brief.yc_spread ?? "-"}%{brief.yc_inverted ? " (INVERTED)" : ""}</div>
                </div>
              </div>
            )}
            <button type="button" className="tile-more" onClick={() => setBriefOpen((v) => !v)}>
              {briefOpen ? "접기 ▲" : "전체 지표 더보기 →"}
            </button>
          </section>
        )}

        {/* 카드1.6 — 텔레그램 "Today News"/"보유종목 관련 뉴스" 원문 스냅샷.
            아래 카드2(주식 뉴스)와는 다른 소스(onehub-news 서비스)라 헷갈리지 않도록 별도 카드로 분리. */}
        {newsBrief && (parseThemedNews(newsBrief.news_msg).length > 0 || parsePortfolioNews(newsBrief.portfolio_news_msg).length > 0) && (
          <section className="card mb">
            {/* [S20-3] 항목이 실제로는 며칠 전 것일 수 있어, 배치 날짜가 오늘이 아니면 정직하게 표기. */}
            <div className="sn-h">🗞 봇이 보낸 뉴스{newsBrief.date ? (botNewsStale ? ` · 오늘 신규 없음 · 최근 ${newsBrief.date}` : ` · 오늘(${newsBrief.date})`) : ""}</div>
            {parsePortfolioNews(newsBrief.portfolio_news_msg).length > 0 && (
              <div className="mb-news-block">
                <div className="sn-sub-h">보유 종목 관련</div>
                {parsePortfolioNews(newsBrief.portfolio_news_msg).map((line, i) => (
                  <div key={i} className="mb-news-row">{line}</div>
                ))}
              </div>
            )}
            {parseThemedNews(newsBrief.news_msg).map((sec) => (
              <div key={sec.theme} className="mb-news-block">
                <div className="sn-sub-h">{sec.theme}</div>
                {sec.items.map((line, i) => (
                  <div key={i} className="mb-news-row">{line}</div>
                ))}
              </div>
            ))}
          </section>
        )}

        {/* 카드2 — 주식 뉴스(보유 종목 관련 + 주요 뉴스 통합) */}
        <section className="card sn">
          <div className="sn-h">주식 뉴스</div>
          <HoldingsNews trader={trader} onOpenNews={openNewsDetail} bare />
          {stockNews.length > 0 ? (
            <div className="sn-sub">
              <div className="sn-sub-h">주요 뉴스</div>
              {stockNews.slice(0, 4).map((n) => (
                <button className="tile-news-row" key={n.id} onClick={() => openNewsDetail(n)}>
                  <span className="tile-news-t">{n.headline}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="tile-empty">오늘 새로 올라온 증시 뉴스가 없어요.</div>
          )}
        </section>
        </div>)}

        {/* 카드3 — 오늘의 할 일 · 주식 [S23 T-1] 각 행에서 바로 매도/보유/관망을 기록(페이지 안 떠남). */}
        {/* [S24-6] 이 앱의 유일한 차별점 — 다섯 장 중 하나만 시각적으로 들어올린다(promote). */}
        <section className="card sc td-promote" style={{ order: 2 }} ref={stockTodoRef}>
          <div className="sc-h">오늘의 할 일 · 주식</div>
          {todoStock.length === 0 && todoNoti.length === 0 ? (
            /* [S24-7] 조용한 날에도 판단 카드는 비어 있지 않다. 우선순위 폭포: 경과 → 관찰 → 안내. */
            <div className="sc-quiet">
              {verdictProgress.length > 0 ? (
                <>
                  <div className="sc-empty">오늘은 손댈 게 없습니다{positions.length > 0 ? ` · ${positions.length}종목 모두 유지 구간` : ""}{nearestStopPct != null ? ` · 손절선 최근접 ${nearestStopPct.toFixed(1)}%` : ""}</div>
                  <div className="sc-prog-h">내 판단, 그 뒤로</div>
                  {verdictProgress.map((v) => (
                    <div className="sc-prog-row" key={v.code}>
                      <span className="sc-prog-nm">{v.days}일 전 {v.decision === "take" ? "보유" : "관망"} 판단 · {v.name}{v.backfilled && <i className="sc-prog-est"> (진입가 추정)</i>}</span>
                      <span className={`sc-prog-ret ${v.ret == null ? "" : v.ret >= 0 ? "up" : "dn"}`}>
                        {v.ret == null ? "집계 중" : `${v.ret >= 0 ? "+" : ""}${v.ret.toFixed(1)}%`}
                        {v.mature && v.correct != null ? (v.correct ? " ✓" : " ✗") : (v.ret != null ? " · 진행 중" : "")}
                      </span>
                    </div>
                  ))}
                </>
              ) : observeStocks.length > 0 ? (
                <>
                  <div className="sc-empty">오늘 조치할 종목은 없습니다 · {positions.length}종목 모두 유지 구간</div>
                  <div className="sc-prog-h">가장 가까운 종목을 관망으로 남겨두면 나중에 성적표에 잡힙니다</div>
                  {observeStocks.map((o) => {
                    const rec = recorded[o.code];
                    return (
                      <div className="sc-drow" key={o.code}>
                        <div className="sc-dbody"><span className="sc-t">{o.name}</span><span className="sc-s">손절선까지 {Math.abs(o.dist).toFixed(1)}%</span></div>
                        {rec ? <span className="sc-recorded">✓ 관망 기록됨 · {rec.at}</span> : (
                          <div className="sc-decbtns"><button type="button" className="sc-decb pass" onClick={() => recordTodo({ code: o.code, name: o.name, entry: o.entry }, "pass")}>관망</button></div>
                        )}
                      </div>
                    );
                  })}
                  <div className="sc-note-quiet">기록하지 않아도 됩니다.</div>
                </>
              ) : aiYesterday ? (
                <>
                  <div className="sc-empty">오늘 손댈 종목은 없습니다{aiYesterday.date ? ` · AI 최근 분석 ${aiYesterday.date}` : ""}</div>
                  <div className="sc-prog-h">AI는 최근 이렇게 판단했습니다</div>
                  {aiYesterday.items.map((c, i) => {
                    const ACT = { BUY: "매수", SELL: "매도", HOLD: "관망" };
                    return (
                      <div className="sc-prog-row" key={i}>
                        <span className="sc-prog-nm">{c.name || c.stock || c.code}</span>
                        <span className="sc-prog-ret">{c.type === "new" ? "신규 " : ""}{ACT[c.action] || c.action || "판단"}</span>
                      </div>
                    );
                  })}
                  <div className="sc-note-quiet">자세한 근거는 AI 페이지에서 볼 수 있어요.</div>
                </>
              ) : positions.length > 0 ? (
                <div className="sc-empty">오늘은 특별히 할 일이 없어요</div>
              ) : (
                /* [S30-7] 직접 입력이든 KIS든 — 보유를 넣으면 조치가 올라온다. '증권사 연동' 전제 제거. */
                <>
                  <button type="button" className="sc-empty sc-emptylink" onClick={() => router.push("/pwa/input")}>보유 종목을 넣으면 매일 조치·판단이 여기 올라옵니다 → 빠른 입력</button>
                  {/* [S34-6] S33 '다음 걸음' 아래 한 줄(미발행이면 안 뜸) */}
                  <VideoLink id="u2" label="종목을 직접 넣는 방법 (2분)" />
                </>
              )}
            </div>
          ) : (
            <div className="sc-list">
              {todoStock.map((t) => {
                const rec = recorded[t.code];
                return (
                  <div className={`sc-drow ${t.recheck ? "recheck" : ""}`} key={t.code}>
                    <div className="sc-dbody">
                      <span className="sc-t">{srcBadge(t.source)}{t.title}</span>
                      {t.sub && <span className="sc-s">{t.sub}</span>}
                      {decErr[t.code] && <span className="sc-err">{decErr[t.code]}</span>}
                    </div>
                    {rec ? (
                      <span className="sc-recorded">✓ {(t.source === "etf" ? { sell: "비중 줄임", hold: "유지" } : { sell: "매도", hold: "보유" })[rec.label] || "관망"} 기록됨 · {rec.at}</span>
                    ) : (
                      <div className="sc-decbtns">
                        {/* [S30-4] ETF 는 [비중 줄임][유지][관망], 주식은 [매도][보유][관망] — 저장은 동일(take/pass) */}
                        <button type="button" className="sc-decb sell" onClick={() => recordTodo(t, "sell")}>{t.source === "etf" ? "비중 줄임" : "매도"}</button>
                        <button type="button" className="sc-decb hold" onClick={() => recordTodo(t, "hold")}>{t.source === "etf" ? "유지" : "보유"}</button>
                        <button type="button" className="sc-decb pass" onClick={() => recordTodo(t, "pass")}>관망</button>
                      </div>
                    )}
                  </div>
                );
              })}
              {todoNoti.map((t) => (
                <div className="sc-drow noti" key={t.key}>
                  <div className="sc-dbody"><span className="sc-t">🔔 {t.title}</span></div>
                </div>
              ))}
            </div>
          )}
          {/* [S24-8] 성적표 상시 진입 — 기록 유무와 무관하게 항상 한 줄. 닭·달걀 문제 해소. */}
          {(() => {
            let vs = null; try { vs = getVerdictScorecard(trader); } catch (e) {}
            const total = vs ? vs.total : 0;
            let txt;
            if (recordedCount > 0) txt = `오늘 ${recordedCount}건 기록 · 내 판단 성적표 →`;
            else if (total === 0) txt = "아직 판단 기록이 없습니다 · 성적표가 어떤 화면인지 보기 →";
            else if (vs && vs.scored < 30) txt = `내 판단 ${total}건 · ${Math.max(0, 30 - vs.scored)}건 더 쌓이면 승률을 판정합니다 · 성적표 →`;
            else txt = `내 판단 ${total}건${vs && vs.winRate != null ? ` · 승률 ${vs.winRate}%` : ""} · 성적표 →`;
            return <button type="button" className="sc-record-link" onClick={() => router.push("/pwa/record")}>{txt}</button>;
          })()}
        </section>
        </div>)}

        {/* ══ "오늘의 부동산" — [사용자 지시] 4카드: 내부동산·지역비교 / 신고가 공지 / 뉴스 / 오늘 할일(관심단지) ══ */}
        {view === 1 && (<>
          {/* [S45 SC-③] 내 단지 호가 기록이 7일 넘게 비었을 때 한 줄(주간 주기). 탭하면 기록 화면으로. */}
          {reAskStale && (
            <button type="button" className="td-duel-banner" onClick={() => { try { localStorage.setItem("onehub_re_tab", "scenario"); } catch (e) {} router.push("/pwa/realestate"); }}>
              📝 내 단지 매물 호가를 한 주에 한 번 기록해 두면 추세가 보입니다 · 지금 기록 →
            </button>
          )}
          {/* 카드1 — 내 부동산 및 지역 가격 비교 현황 */}
          <section className="card tile">
            <div className="tile-h">🏠 내 부동산 · 지역 비교</div>
            <p className="tile-headline">{reHeadline}</p>
            <button className="mini-stat mini-stat-full" onClick={() => router.push("/pwa/realestate")}>
              <span className="mini-ic re">🏠</span>
              <span className="mini-body">
                <span className="mini-t">{myComplex || "부동산 홈"}</span>
                <span className="mini-s">{myComplex ? "내 단지 상세·시세 보기" : "관심 단지를 등록하면 시세를 비교합니다"}</span>
              </span>
              <span className="mini-go">→</span>
            </button>
            {/* [사용자 지시] 내 단지 실거래 변동 — feed(실거래 피드)에서 내 단지 최근 거래만 뽑아 표시 */}
            {myFeedEntry && (
              <div className="tile-spot">
                {myComplex} 최근 실거래 <b>{myFeedEntry.거래금액_억}억</b>{myFeedEntry.거래일 ? ` · ${String(myFeedEntry.거래일).slice(5)}` : ""}
                {myFeedEntry.변동률 != null && <> · 직전 대비 <b className={myFeedEntry.변동률 >= 0 ? "up" : "dn"}>{rePct(myFeedEntry.변동률)}</b></>}
                {myLeaderGapPct != null && <> · 대장 대비 <b>{myLeaderGapPct.toFixed(1)}% 수준</b></>}
              </div>
            )}
            {reBrief && !reBrief.error && (
              <div className="tile-spot">
                지역 대장 <b>{reBrief.leader}</b>{reBrief.leader_price != null ? ` ${Number(reBrief.leader_price).toFixed(2)}억` : ""}
                {" · "}분기 <b className={reBrief.chg_q >= 0 ? "up" : "dn"}>{rePct(reBrief.chg_q)}</b>{" · "}연간 <b className={reBrief.chg_yr >= 0 ? "up" : "dn"}>{rePct(reBrief.chg_yr)}</b>
              </div>
            )}
            {myComplex && (
              <div className="tile-empty">평형별 상세 비교는 부동산 페이지에서 확인하세요.</div>
            )}
          </section>

          {/* 카드2 — 신고가 공지 */}
          {opNotes.length > 0 && (
            <section className="card tile" ref={reNotesRef}>
              <div className="tile-h">🏢 신고가 공지</div>
              <div className="tile-news">
                {opNotes.slice(0, 4).map((o, i) => (
                  <button className="tile-news-row" key={o.id || i} onClick={() => router.push("/pwa/realestate")}>
                    <span className="tile-news-t">
                      {o.complex_name}{o.area_m2 ? ` · ${Math.round(Number(o.area_m2) / 3.3058)}평` : ""}{o.price_manwon ? ` · ${(o.price_manwon / 10000).toFixed(2)}억` : ""}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 카드3 — 부동산 뉴스 */}
          <section className="card tile">
            <div className="tile-h">📰 부동산 뉴스</div>
            {realestateNews.length > 0 ? (
              <div className="tile-news">
                {(newsOpen ? realestateNews : realestateNews.slice(0, 4)).map((n) => (
                  <button className="tile-news-row" key={n.id} onClick={() => openNewsDetail(n)}>
                    <span className={`tile-news-cat c-${n.category}`}>{CAT_KO[n.category] || "뉴스"}</span>
                    <span className="tile-news-t">{n.headline}</span>
                  </button>
                ))}
                {realestateNews.length > 4 && (
                  <button className="tile-more" onClick={() => setNewsOpen((v) => !v)}>{newsOpen ? "접기" : `+${realestateNews.length - 4}건 더보기`}</button>
                )}
              </div>
            ) : (
              <div className="tile-empty">오늘 새로 올라온 부동산 뉴스가 없어요.</div>
            )}
            <ReportTeaser />
          </section>

          {/* 카드4 — 오늘의 할 일: 관심(저평가) 단지. [사용자 지시] 체크박스로 확인 후 취소선 */}
          <section className="card sc">
            <div className="sc-h">✅ 오늘의 할 일 · 부동산</div>
            {reBrief?.under?.length > 0 ? (
              <div className="sc-list">
                {reBrief.under.slice(0, 3).map((u, i) => {
                  const key = `re-${u.단지명 || i}`;
                  const done = checked.has(key);
                  return (
                    <div className={`sc-row ${done ? "done" : ""}`} key={key}>
                      <button type="button" className="sc-check" onClick={() => toggleCheck(key)} aria-label={done ? "완료 취소" : "완료 표시"}>{done ? "✓" : ""}</button>
                      <button type="button" className="sc-body" onClick={() => router.push("/pwa/realestate")}>
                        <span className="sc-t">{u.단지명}</span>
                        <span className="sc-s">+{Number(u.gap).toFixed(1)}% 저평가</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="sc-empty">오늘은 새로 확인할 관심 단지 정보가 없어요.</div>
            )}
          </section>

          {/* [이관] 투자 스크리너 + ONE Score 랭킹 + 거시 환경(부동산 페이지 → 오늘) */}
          <ReExplore myProp={reMyProp} onRegister={() => router.push("/pwa/realestate")} />

          {/* [이관] 관심단지 저평가 알림 */}
          <AlertSettingsCard />

          {/* [이관] 내 세금 계산기 링크 */}
          <a className="re-tax-nav" href="/pwa/tax">
            <span className="re-tax-ic">💰</span>
            <span className="re-tax-body">
              <span className="re-tax-t">내 세금</span>
              <span className="re-tax-s">공시가격으로 재산세·종부세 추정 계산</span>
            </span>
            <span className="re-tax-go">→</span>
          </a>

          {/* [이관] 협력업체 매물 등록 */}
          <a href="/partners/realestate" className="re-partner-cta">
            <span className="rpc-l"><span className="rpc-ic">🤝</span><span><b>협력업체 매물 등록</b><span className="rpc-sub">중개·시행사이신가요? 매물 정보를 등록하세요</span></span></span>
            <span className="rpc-arrow">→</span>
          </a>
        </>)}

        {/* ══ "오늘의 ETF" — 글로벌·거시·정책 뉴스 + 관련 할일 ══ */}
        {view === 2 && (
          <section className="card tile">
            <div className="tile-h">📊 오늘의 ETF</div>
            <p className="tile-headline">{etfHeadline}</p>
            <button className="mini-stat mini-stat-full" onClick={() => router.push("/pwa/etf")}>
              <span className="mini-ic etf">📊</span>
              <span className="mini-body">
                <span className="mini-t">ETF 홈</span>
                <span className="mini-s">{ukTxt(bd.etf_uk) ? `평가 ${ukTxt(bd.etf_uk)} · 리밸런싱 확인` : "국내/해외 배분 보기"}</span>
              </span>
              <span className="mini-go">→</span>
            </button>

            {etfNews.length > 0 ? (
              <div className="tile-news">
                <div className="tile-news-h">글로벌 · 거시 · 정책 뉴스</div>
                {(newsOpen ? etfNews : etfNews.slice(0, 4)).map((n) => (
                  <button className="tile-news-row" key={n.id} onClick={() => openNewsDetail(n)}>
                    <span className={`tile-news-cat c-${n.category}`}>{CAT_KO[n.category] || "뉴스"}</span>
                    <span className="tile-news-t">{n.headline}</span>
                    {/* [사용자 지시] 뉴스/정보 업데이트에는 날짜 기입 */}
                    {n.created_at && <span className="tile-news-date">{String(n.created_at).slice(5, 10)}</span>}
                  </button>
                ))}
                {etfNews.length > 4 && (
                  <button className="tile-more" onClick={() => setNewsOpen((v) => !v)}>{newsOpen ? "접기" : `+${etfNews.length - 4}건 더보기`}</button>
                )}
              </div>
            ) : (
              <div className="tile-empty">오늘 새로 올라온 ETF 관련 뉴스가 없어요.</div>
            )}
          </section>
        )}

        {/* [S20-PEN E-3] 연금 오늘 할 일 — ETF 그룹에 포함(계좌 없으면 안 뜸). ?focus=pension 시 스크롤. */}
        {view === 2 && <PensionTodayCard />}

        {/* 카드1.5 — [ETF Phase3] 오늘의 ETF 한 수: 하루 한 종목 추천(규칙기반 회전) + 절세 팁 */}
        {view === 2 && (() => {
          const DAY = Math.floor(Date.now() / 86400000);
          let pick = null;
          try {
            const target = JSON.parse(localStorage.getItem("onehub_target_alloc") || "null");
            const recs = recommendEtfs({ holdings: getEtfHoldings(), positions: [], target, overlap: null });
            if (recs.length) pick = recs[DAY % recs.length];
          } catch (e) {}
          // [S23 T-7] DAY% 회전 삭제 → 세금 달력(taxCalendar). 이 달에 해당 항목이 없으면 카드 미렌더.
          const taxFocus2 = taxFocusOf(currentMonth());
          // 내 숫자(실현 기반 — 평단과 무관해 S22-1 이상치의 영향을 받지 않음: 안전).
          let taxNum = null;
          try {
            const realized = JSON.parse(localStorage.getItem("onehub_etf_realized") || "[]");
            const yr = String(new Date().getFullYear());
            const net = (Array.isArray(realized) ? realized : []).filter((r) => String(r.date || "").startsWith(yr)).reduce((s, r) => s + (Number(r.gainKrw) || 0), 0);
            taxNum = { net, remain: Math.max(0, 2500000 - Math.max(0, net)) };
          } catch (e) {}
          const mv = etfMovers && (etfMovers.domestic || etfMovers.overseas) ? etfMovers : null;
          const mvRow = (label, m) => m ? (
            <button type="button" className="etf1-mv" onClick={() => router.push("/pwa/etf")}>
              <span className="etf1-mv-k">{label}</span>
              <span className="etf1-mv-nm">{m.name}</span>
              <span className={`etf1-mv-pct ${m.pct >= 0 ? "up" : "dn"}`}>{m.pct >= 0 ? "+" : ""}{m.pct}%</span>
            </button>
          ) : null;
          return (
            <section className="card sc">
              {/* [S23 T-7] 'DAY% 회전'을 '오늘의'라고 부르지 않는다 — 규칙 기반 순환 안내로 정직하게. */}
              <div className="sc-h">🎯 ETF 한 수 <span style={{ fontWeight: 600, fontSize: "0.66rem", color: "var(--color-ink-3)" }}>규칙 기반 안내</span></div>
              {mv && (
                <div className="etf1-movers">
                  <div className="etf1-mv-h">🔥 이번 주 상승률 최고 <span>최근 7일 · 실거래 종가</span></div>
                  {mvRow("국내", mv.domestic)}
                  {mvRow("해외", mv.overseas)}
                </div>
              )}
              {pick ? (
                <div className="etf1-reco">
                  <div className="etf1-nm">📌 {pick.name}</div>
                  <div className="etf1-why">{pick.reasonRule}</div>
                </div>
              ) : (
                <div className="sc-empty">보유·목표배분을 입력하면 규칙 기반 후보 한 종목이 표시돼요.</div>
              )}
              {/* [S23 T-7] 절세는 세금 달력 — 이 달에 해당 항목이 있을 때만. 내 실현 숫자를 함께(있으면). */}
              {taxFocus2 && (
                <div className="etf1-tax">🗓️ <b>{taxFocus2.title}</b> · {taxFocus2.desc}
                  {taxNum && <div className="etf1-taxnum">올해 실현 {taxNum.net.toLocaleString()}원 · 연 250만 공제 남은 <b>{taxNum.remain.toLocaleString()}원</b></div>}
                </div>
              )}
              <button className="tile-more" onClick={() => router.push("/pwa/etf?etf=rec")}>추천·절세 자세히 보기 →</button>
              <div className="etf1-disc">규칙기반 참고 정보 · 투자자문/특정종목 권유 아님.</div>
            </section>
          );
        })()}

        {/* 카드2 — [S23 T-5] 기사를 읽는 건 '할 일'이 아니다 → '읽을 거리'로 분리(판단 요구 없음). */}
        {view === 2 && (() => {
          const reads = [myEtfNews, ...etfNews].filter(Boolean).filter((n, i, arr) => arr.findIndex((x) => x.id === n.id) === i).slice(0, 3);
          return (
            <section className="card sc">
              <div className="sc-h">📰 읽을 거리 · ETF</div>
              {reads.length > 0 ? (
                <div className="sc-list">
                  {reads.map((n) => (
                    <button type="button" className="sc-readrow" key={`etf-${n.id}`} onClick={() => openNewsDetail(n)}>
                      <span className="sc-t">{n.headline}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="sc-empty">오늘 새 ETF 관련 소식이 없어요.</div>
              )}
              <button className="tile-more" onClick={() => router.push("/pwa/etf")}>ETF 리밸런싱 확인하러 가기 →</button>
            </section>
          );
        })()}

        {/* ══ 새 지역 추가 안내 — [확인 완료] REGIONS(lib/storyRegion.js)에 늘어난 동을 로컬 "본 목록" 대비로 감지 ══ */}
        {view === 3 && newRegions.length > 0 && (
          <section className="card tile story-newregion">
            <div className="tile-h">🆕 새로운 지역이 추가됐어요</div>
            <p className="tile-headline">{newRegions.join(", ")} 이야기를 이제 이곳에서 볼 수 있어요.</p>
            <button className="tile-more" onClick={dismissNewRegions}>확인했어요</button>
          </section>
        )}

        {/* ══ "오늘의 이야기" — [사용자 지시] 주식/부동산/ETF/기타로 나눠 카드 작성 ══ */}
        {/* [S23 T-9] 이야기 요약 한 장 — 4개 카테고리 카드 통합. 비었을 때 안내는 한 번만.
            지역별 증감 카드는 /pwa/story 로 이관(여기선 미표시, 스냅샷 적립은 loadStoryData 에서 계속). */}
        {view === 3 && (() => {
          const total = storyComments.length;
          const cnt = (c) => storyComments.filter((x) => x.category === c).length;
          const rep = total > 0 ? storyComments[storyComments.length - 1] : null;
          return (
            <section className="card tile" onClick={() => router.push("/pwa/story")} role="button" tabIndex={0}>
              <div className="tile-h">💬 오늘의 이야기 {total > 0 && <span className="story-cat-n">{total}건</span>}</div>
              {total > 0 ? (
                <>
                  <p className="tile-sub">주식 {cnt("주식")} · 부동산 {cnt("부동산")} · ETF {cnt("ETF")}</p>
                  {rep && (
                    <div className="story-cat-row" style={{ marginTop: 8 }}>
                      <span className="story-cat-nick">{rep.nick}</span>
                      <span className="story-cat-text">{rep.text}</span>
                    </div>
                  )}
                </>
              ) : (
                <p className="tile-headline">{storyHeadline}</p>
              )}
            </section>
          );
        })()}

        {/* ══ Youtube/단톡방 업데이트 공지 — [확인 완료] content/announcements/*.md,
             관리자가 직접 커밋(content/daily와 동일 패턴, 새 백엔드 없음) ══ */}
        {/* [S29-11] 공지 = 회차 발행(getStaticProps 폴백). 둘 다 없으면 카드 자체를 숨긴다(빈 공지 카드 금지). */}
        {view === 3 && announcements.length > 0 && (
          <section className="card tile">
            <div className="tile-h">📢 업데이트 공지</div>
            <div className="story-cat-list">
              {announcements.map((a) => (
                a.url ? (
                  <a className="story-announce-row" key={a.date + a.title} href={a.url} target={a.url.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer">
                    <span className="mini-ic">{a.icon}</span>
                    <span className="mini-body">
                      <span className="mini-t">{a.title}</span>
                      {a.body && <span className="mini-s">{a.body}</span>}
                    </span>
                  </a>
                ) : (
                  <div className="story-announce-row" key={a.date + a.title}>
                    <span className="mini-ic">{a.icon}</span>
                    <span className="mini-body">
                      <span className="mini-t">{a.title}</span>
                      {a.body && <span className="mini-s">{a.body}</span>}
                    </span>
                  </div>
                )
              ))}
            </div>
          </section>
        )}

      </DataState>

      {/* [M1-4/허브] 2.0 미리보기를 켠 경우만 — 한곳노래로 가는 한 줄 */}
      {hubV2 && (
        <a href={SONG_STUDIO_URL} target="_blank" rel="noopener noreferrer"
          style={{ display: "flex", alignItems: "center", minHeight: 44, padding: "0 4px", color: "var(--color-primary)", fontSize: "var(--fs-3)", fontWeight: 700, textDecoration: "none" }}>
          🎨 한곳노래 창작실 열기 ›
        </a>
      )}

      {newsDetail && (
        <div className="td-modal-bg" onClick={closeNewsDetail}>
          <div className="td-modal" onClick={(e) => e.stopPropagation()}>
            <button className="td-modal-close" onClick={closeNewsDetail} aria-label="닫기">✕</button>
            <span className={`tile-news-cat c-${newsDetail.category}`}>{CAT_KO[newsDetail.category] || "뉴스"}</span>
            <h3 className="td-modal-h">{newsDetail.headline}</h3>
            <div className="td-modal-meta">{newsDetail.source_label || "OneHub 제공"}{newsDetail.created_at ? ` · ${String(newsDetail.created_at).slice(0, 10)}` : ""}</div>
            <div className="td-modal-body">
              {String(newsDetail.summary_md || "").split("\n").map((l, i) => l.trim() && <p key={i}>{l.replace(/^\s*[-*]\s*/, "")}</p>)}
            </div>
            <div className="td-modal-share"><ShareButton title={newsDetail.headline} text={newsDetail.headline} url="https://one-hub-content.vercel.app/pwa/today" /></div>
          </div>
        </div>
      )}

      <BottomNav active="today" />

      <style jsx>{`
        .td { max-width: 480px; margin: 0 auto; padding: 0 14px var(--nav-clearance-fab); font-family: var(--font-sans); color: var(--color-ink); min-height: 100vh; background: var(--color-bg); }
        /* [사용자 지시] 상위 메뉴 고정 */
        .sticky-hdr { position: sticky; top: 0; z-index: 140; background: var(--color-bg); margin: 0 -14px; padding: 0 14px; }
        .td-hd { display: flex; align-items: center; justify-content: space-between; padding: calc(env(safe-area-inset-top, 0px) + 12px) 2px 10px; }
        .td-logo { font-weight: 800; font-size: var(--fs-6); letter-spacing: -.5px; color: var(--color-ink); background: none; border: none; padding: 0; cursor: pointer; font-family: var(--font-sans); }
        .td-dot { color: var(--color-success); }
        .td-ic { display: flex; align-items: center; gap: 8px; }
        .td-search { width: 34px; height: 34px; border-radius: 50%; background: var(--color-card); border: none; display: grid; place-items: center; font-size: var(--fs-5); cursor: pointer; box-shadow: var(--shadow-card); }
        .td-titlewrap { display: flex; align-items: center; gap: 8px; margin: 6px 2px 6px; }
        /* [S26-5] td-seg → 공용 SegTabs 로 이관(정본). 죽은 규칙 제거. */
        .td-market { display: flex; align-items: center; gap: 10px; background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-md); padding: 8px 12px; margin: 0 2px 14px; box-shadow: var(--shadow-card); }
        .td-fresh3 { margin-left: auto; }
        .card { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card, 14px); padding: 16px; margin-bottom: 12px; box-shadow: var(--shadow-card); }

        /* ══ [S20-3] 카드0: 오늘 1화면 요약 3행 ══ */
        .td-sum { padding: 14px 14px 12px; display: flex; flex-direction: column; gap: 10px; }
        .tds-row { display: flex; align-items: flex-start; gap: 8px; }
        .tds-row + .tds-row { padding-top: 10px; border-top: 1px solid var(--color-line); }
        .tds-k { flex-shrink: 0; width: 52px; font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-3); padding-top: 3px; letter-spacing: -.2px; }
        .tds-asset { align-items: baseline; flex-wrap: wrap; }
        .tds-total { font-size: var(--fs-7); font-weight: 800; color: var(--color-ink); font-variant-numeric: tabular-nums; letter-spacing: -.5px; }
        .tds-total.tds-muted { font-size: var(--fs-4); color: var(--color-ink-3); font-weight: 700; }
        .tds-dchip { font-size: var(--fs-2); font-weight: 800; padding: 2px 8px; border-radius: 999px; font-variant-numeric: tabular-nums; }
        .tds-dchip i { font-style: normal; font-weight: 600; opacity: .8; }
        .tds-dchip.up { background: var(--color-success-soft, rgba(14,158,106,.12)); color: var(--color-success); }
        .tds-dchip.dn { background: var(--color-danger-soft, rgba(229,72,77,.12)); color: var(--color-danger); }
        .tds-dchip.flat { background: var(--color-card-soft, rgba(0,0,0,.04)); color: var(--color-ink-3); }
        .tds-dnew { font-size: var(--fs-1); color: var(--color-ink-3); }
        .tds-fresh { margin-left: auto; font-size: var(--fs-1); }
        .tds-subtotals { display: flex; gap: 12px; flex-wrap: wrap; margin: 2px 0 2px; font-size: var(--fs-2); color: var(--color-ink-3); }
        .tds-note { font-size: var(--fs-1); line-height: 1.5; color: var(--color-ink-2); background: var(--color-card-soft); border-radius: var(--radius-sm); padding: 7px 10px; margin: 6px 0; word-break: keep-all; }
        .tds-subtotals .tds-realty-upd { color: var(--color-ink-2); font-weight: 600; }
        .tds-spark { margin-left: 6px; }
        /* [S24-6] view0 카드 위계 — flex order 로 재배치, 판단만 승격·나머지 약화 */
        .td-v0 { display: flex; flex-direction: column; }
        .td-promote { border: 1.5px solid var(--color-primary); box-shadow: 0 10px 28px rgba(10,22,44,0.14); }
        .td-demote { box-shadow: none; }
        .td-readhead { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; padding: 12px 14px; font-family: var(--font-sans); cursor: pointer; }
        .td-readhead-t { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); }
        .td-readhead-n { font-size: var(--fs-2); font-weight: 700; color: var(--color-ink-3); }
        .td-readhead-stale { font-size: var(--fs-1); font-weight: 700; color: var(--color-warning-ink, var(--color-warning)); background: var(--color-warning-soft); border-radius: var(--radius-sm); padding: 2px 7px; }
        .td-readfail { font-size: var(--fs-2); color: var(--color-ink-2); line-height: 1.5; word-break: keep-all; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .td-readfail-btn { border: 1px solid var(--color-line); background: var(--color-card); color: var(--color-primary); border-radius: var(--radius-sm); padding: 5px 11px; font-size: var(--fs-1); font-weight: 700; font-family: var(--font-sans); cursor: pointer; }
        .td-readhead-x { margin-left: auto; font-size: var(--fs-2); color: var(--color-ink-3); }
        /* [S23 T-6] 주기 훅 카드 */
        .td-cadence { border-left: 3px solid var(--color-primary); padding: 6px 12px; }
        .td-compact-hook { align-self: flex-start; border: 1px solid var(--color-line); background: var(--color-card); color: var(--color-ink-2); border-radius: 999px; padding: 5px 12px; font-size: var(--fs-1); cursor: pointer; font-family: var(--font-sans); }
        .td-backlog { color: var(--color-warning-ink, var(--color-warning)); }
        .tc-row { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: none; border: none; padding: 8px 2px; cursor: pointer; font-family: var(--font-sans); }
        .tc-ic { flex: none; font-size: var(--fs-6); }
        .tc-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .tc-t { font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); }
        .tc-s { font-size: var(--fs-2); color: var(--color-ink-2); word-break: keep-all; }
        .tc-arrow { flex: none; color: var(--color-ink-3); font-size: var(--fs-6); }
        .etf1-taxnum { margin-top: 6px; font-size: var(--fs-2); color: var(--color-ink-2); font-variant-numeric: tabular-nums; }
        .tds-speakrow { margin: 6px 0 2px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .tds-cliplink { border: none; background: none; color: var(--color-primary); font-size: var(--fs-2); font-weight: 700; font-family: var(--font-sans); cursor: pointer; padding: 0; }
        .tds-actbody { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
        .tds-actrow { display: flex; align-items: center; gap: 6px; width: 100%; background: none; border: none; padding: 0; cursor: pointer; font-family: var(--font-sans); text-align: left; }
        .tds-badge { flex-shrink: 0; font-size: var(--fs-1); font-weight: 800; border: 1px solid; border-radius: 999px; padding: 1px 6px; }
        .tds-nm { flex-shrink: 0; font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tds-stance { flex-shrink: 0; font-size: var(--fs-2); font-weight: 700; }
        .tds-reason { margin-left: auto; font-size: var(--fs-1); color: var(--color-ink-3); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; max-width: 100%; } /* [S35-3] 규칙A+B */
        .tds-none { font-size: var(--fs-2); color: var(--color-ink-2); line-height: 1.5; word-break: keep-all; }
        .tds-emptylink { border: none; background: none; color: var(--color-primary); font-size: var(--fs-2); font-weight: 700; text-align: left; padding: 0; cursor: pointer; font-family: var(--font-sans); line-height: 1.5; word-break: keep-all; }
        .tds-more { display: flex; flex-direction: column; gap: 4px; margin-top: 2px; padding-top: 8px; border-top: 1px dashed var(--color-line); }
        .tds-morerow { display: flex; align-items: center; gap: 8px; width: 100%; background: none; border: none; padding: 0; cursor: pointer; font-family: var(--font-sans); text-align: left; }
        .tds-mk { flex-shrink: 0; font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-2); width: 62px; }
        .tds-mv { font-size: var(--fs-2); color: var(--color-ink-2); line-height: 1.45; word-break: keep-all; }
        .tds-mv.tds-link { color: var(--color-primary); font-weight: 700; }
        .tds-ai .tds-aitext { font-size: var(--fs-2); color: var(--color-ink); line-height: 1.5; word-break: keep-all; }
        .tds-ai .tds-aitext b { color: var(--color-ink); }
        .tds-ai.stale .tds-aitext { color: var(--color-ink-2); }
        .tds-ai .tds-k::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--color-success); margin-right: 4px; vertical-align: middle; }
        .tds-ai.stale .tds-k::before { background: var(--color-ink-3); }

        /* [S20-3] 대결 결과 배너(결과 나온 날만) */
        .td-duel-banner { display: block; width: 100%; text-align: left; background: var(--color-primary-soft, rgba(60,110,240,.1)); color: var(--color-primary); border: 1px solid var(--color-primary-soft, transparent); border-radius: var(--radius-md); padding: 11px 14px; margin-bottom: 12px; font-size: var(--fs-3); font-weight: 600; cursor: pointer; font-family: var(--font-sans); }
        .td-duel-banner b { font-weight: 800; }

        .td-modal-bg { position: fixed; inset: 0; z-index: 300; background: rgba(10,15,25,.5); display: flex; align-items: flex-end; justify-content: center; }
        .td-modal { position: relative; width: 100%; max-width: 480px; max-height: 78vh; overflow-y: auto; background: var(--color-card); border-radius: var(--radius-card) 18px 0 0; padding: 22px 20px calc(env(safe-area-inset-bottom, 0px) + 22px); }
        .td-modal-close { position: absolute; top: 14px; right: 14px; width: 30px; height: 30px; border-radius: 50%; border: none; background: var(--color-card-soft, var(--color-line)); color: var(--color-ink-2); font-size: var(--fs-4); cursor: pointer; }
        .td-modal-h { font-size: var(--fs-5); font-weight: 800; color: var(--color-ink); line-height: 1.4; margin: 10px 40px 6px 0; word-break: keep-all; }
        .td-modal-meta { font-size: var(--fs-2); color: var(--color-ink-3); margin-bottom: 14px; }
        .td-modal-body { font-size: var(--fs-4); color: var(--color-ink-2); line-height: 1.7; word-break: keep-all; display: flex; flex-direction: column; gap: 8px; }
        .td-modal-share { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--color-line); display: flex; justify-content: flex-end; }

        .up { color: var(--color-success); } .dn { color: var(--purple, var(--color-danger)); }

        /* ══ 카드1.5: 시황 브리핑 ══ */
        .mb-badges { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
        .mb-badge { font-size: var(--fs-1); font-weight: 800; padding: 4px 9px; border-radius: 999px; background: var(--color-card-soft); color: var(--color-ink-2); white-space: nowrap; }
        .mb-heat-hot { background: var(--color-danger-soft, #FDECEE); color: var(--color-danger); }
        .mb-heat-warm { background: var(--color-warning-soft); color: var(--color-warning-ink, var(--color-warning)); }
        .mb-heat-cool { background: var(--color-primary-soft, var(--color-card-soft)); color: var(--color-primary); }
        .mb-heat-cold { background: var(--color-card-soft); color: var(--color-ink-3); }
        .mb-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; font-size: var(--fs-2); color: var(--color-ink-2); margin-bottom: 6px; font-variant-numeric: tabular-nums; }
        .mb-news-block { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--color-line); }
        .mb-news-block:first-child { margin-top: 0; padding-top: 0; border-top: none; }
        .mb-news-row { font-size: var(--fs-2); color: var(--color-ink); line-height: 1.55; word-break: keep-all; padding: 3px 0; }

        /* ══ 카드2: 주식 뉴스 ══ */
        .sn-h { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); margin-bottom: 8px; }
        .sn-sub { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--color-line); }
        .sn-sub-h { font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-3); text-transform: uppercase; letter-spacing: .04em; margin-bottom: 6px; }

        /* ══ 카드3: 오늘의 할 일 · 주식(체크리스트, 매일 자정 초기화) ══ */
        .sc-h { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); margin-bottom: 10px; }
        .sc-empty { font-size: var(--fs-3); color: var(--color-ink-2); padding: 6px 2px; word-break: keep-all; }
        .sc-emptylink { display: block; width: 100%; border: none; background: none; color: var(--color-primary); font-weight: 700; text-align: left; cursor: pointer; font-family: var(--font-sans); }
        /* [S23 T-1] 판단 기록 행 */
        .sc-drow { display: flex; align-items: center; gap: 10px; padding: 9px 2px; border-bottom: 1px solid var(--color-line); }
        .sc-drow:last-child { border-bottom: none; }
        .sc-drow.recheck { background: var(--color-warning-soft, transparent); border-radius: var(--radius-sm); padding: 9px 8px; }
        .sc-dbody { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .sc-decbtns { flex: none; display: flex; gap: 5px; }
        .sc-decb { border: 1px solid var(--color-line); background: var(--color-card); border-radius: var(--radius-sm); padding: 6px 10px; font-size: var(--fs-2); font-weight: 700; font-family: var(--font-sans); cursor: pointer; color: var(--color-ink-2); }
        .sc-decb.sell { border-color: var(--color-danger); color: var(--color-danger); }
        .sc-decb.hold { border-color: var(--color-primary); color: var(--color-primary); }
        .sc-recorded { flex: none; font-size: var(--fs-2); font-weight: 700; color: var(--color-success, #16a34a); }
        .sc-err { font-size: var(--fs-1); color: var(--color-danger, #dc2626); }
        .sc-record-link { width: 100%; margin-top: 10px; border: none; background: none; text-align: left; font-size: var(--fs-2); font-weight: 700; color: var(--color-primary); cursor: pointer; font-family: var(--font-sans); padding: 4px 2px; }
        .sc-readrow { display: block; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--color-line); padding: 9px 2px; cursor: pointer; font-family: var(--font-sans); }
        .sc-readrow:last-child { border-bottom: none; }
        /* [S24-7] 조용한 날 — 내 판단 경과 / 오늘의 관찰 */
        .sc-prog-h { font-size: var(--fs-2); font-weight: 700; color: var(--color-ink-3); margin: 10px 0 6px; word-break: keep-all; }
        .sc-prog-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--fs-3); padding: 5px 0; border-bottom: 1px solid var(--color-line); }
        .sc-prog-row:last-child { border-bottom: none; }
        .sc-prog-nm { color: var(--color-ink-2); }
        .sc-prog-est { font-style: normal; font-size: var(--fs-1); color: var(--color-ink-3); }
        .sc-prog-ret { font-variant-numeric: tabular-nums; font-weight: 700; flex: none; }
        .sc-prog-ret.up { color: var(--color-success, #16a34a); }
        .sc-prog-ret.dn { color: var(--color-danger, #dc2626); }
        .sc-note-quiet { font-size: var(--fs-1); color: var(--color-ink-3); margin-top: 8px; }
        .etf1-reco { background: var(--color-primary-soft); border-radius: var(--radius-sm); padding: 12px 13px; margin-bottom: 10px; }
        .etf1-nm { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); }
        .etf1-why { font-size: var(--fs-2); color: var(--color-ink-2); line-height: 1.5; margin-top: 5px; word-break: keep-all; }
        .etf1-tax { font-size: var(--fs-2); color: var(--color-ink-2); line-height: 1.55; padding: 10px 12px; background: var(--color-card-soft); border-radius: var(--radius-sm); word-break: keep-all; }
        .etf1-tax b { color: var(--color-primary); }
        .etf1-disc { font-size: var(--fs-1); color: var(--color-ink-3); margin-top: 6px; }
        .etf1-movers { margin-bottom: 12px; }
        .etf1-mv-h { font-size: var(--fs-2); font-weight: 800; color: var(--color-ink); margin-bottom: 7px; }
        .etf1-mv-h span { font-size: var(--fs-1); font-weight: 600; color: var(--color-ink-3); margin-left: 5px; }
        .etf1-mv { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: var(--color-card-soft); border: none; border-radius: var(--radius-sm); padding: 9px 11px; margin-bottom: 6px; cursor: pointer; font-family: var(--font-sans); }
        .etf1-mv-k { flex-shrink: 0; font-size: var(--fs-1); font-weight: 800; color: var(--color-on-primary); background: var(--color-ink-3); border-radius: var(--radius-sm); padding: 2px 6px; }
        .etf1-mv-nm { flex: 1; min-width: 0; font-size: var(--fs-2); font-weight: 700; color: var(--color-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .etf1-mv-pct { flex-shrink: 0; font-size: var(--fs-3); font-weight: 800; font-family: ui-monospace, monospace; }
        .etf1-mv-pct.up { color: var(--color-danger); } .etf1-mv-pct.dn { color: var(--color-primary); }
        .sc-list { display: flex; flex-direction: column; }
        .sc-row { display: flex; align-items: flex-start; gap: 10px; padding: 9px 2px; border-bottom: 1px solid var(--color-line); }
        .sc-row:last-child { border-bottom: none; }
        .sc-check { flex: none; width: 22px; height: 22px; margin-top: 1px; border-radius: var(--radius-sm); border: 1.5px solid var(--color-line); background: var(--color-card-soft); color: var(--color-on-primary); font-size: var(--fs-3); font-weight: 900; display: grid; place-items: center; cursor: pointer; }
        .sc-row.done .sc-check { background: var(--color-success); border-color: var(--color-success); }
        .sc-body { flex: 1; min-width: 0; text-align: left; background: none; border: none; padding: 0; display: flex; flex-direction: column; gap: 2px; cursor: pointer; font-family: var(--font-sans); }
        .sc-t { font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); }
        .sc-src { display: inline-block; font-size: var(--fs-1); font-weight: 700; color: var(--color-primary); background: var(--color-primary-soft); border-radius: var(--radius-sm); padding: 1px 6px; margin-right: 6px; vertical-align: middle; }
        .src-badge { display: inline-block; margin-left: 6px; font-size: 10px; font-weight: 600; color: var(--color-ink-3); background: var(--color-card-soft); border-radius: var(--radius-sm); padding: 0 5px; vertical-align: middle; } /* [A4] 시세 출처·지연 */
        .tds-basiswarn { margin-top: 6px; font-size: var(--fs-1); color: var(--color-warning-ink, var(--color-warning)); background: var(--color-warning-soft); border-radius: var(--radius-sm); padding: 6px 8px; line-height: 1.5; word-break: keep-all; } /* [A4] 시세 기준 불일치 */
        .sc-src.etf { color: var(--color-warning-ink, var(--color-warning)); background: var(--color-warning-soft, var(--color-card-soft)); }
        .tds-nm .sc-src { font-size: 10px; padding: 0 5px; margin-right: 4px; }
        .sc-s { font-size: var(--fs-2); color: var(--color-ink-2); word-break: keep-all; line-height: 1.4; }
        .sc-row.done .sc-t, .sc-row.done .sc-s { text-decoration: line-through; color: var(--color-ink-3); }

        /* ══ 타일 공통 ══ */
        .tile-h { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); margin-bottom: 12px; }
        /* [사용자 지시] 대결 탭 외 나머지 탭도 맨 위가 비어 보이지 않도록 — 오늘의 핵심 한 줄 */
        .tile-headline { font-size: var(--fs-3); color: var(--color-ink-2); line-height: 1.5; word-break: keep-all; margin: -6px 0 12px; }
        .tile-2col { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
        .mini-stat { display: flex; align-items: center; gap: 8px; text-align: left; padding: 12px 10px; border-radius: var(--radius-md); background: var(--color-card-soft, var(--color-bg)); border: 1px solid var(--color-line); cursor: pointer; font-family: var(--font-sans); min-height: 64px; }
        .mini-stat-full { width: 100%; margin-bottom: 12px; }
        .tile-empty { font-size: var(--fs-3); color: var(--color-ink-3); padding: 10px 2px; }
        .story-cat { cursor: pointer; }
        .story-cat-n { font-size: var(--fs-1); font-weight: 700; color: var(--color-ink-3); margin-left: 4px; }
        .story-cat-list { display: flex; flex-direction: column; gap: 6px; }
        .story-cat-row { display: flex; gap: 7px; align-items: baseline; font-size: var(--fs-2); }
        .story-cat-nick { flex: none; font-weight: 800; color: var(--color-ink-2); }
        .story-cat-text { flex: 1; min-width: 0; color: var(--color-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .story-delta-up { flex: none; font-size: var(--fs-2); font-weight: 800; color: var(--color-success); }
        .story-delta-down { flex: none; font-size: var(--fs-2); font-weight: 800; color: var(--color-danger); }
        .tile-sub { font-size: var(--fs-1); color: var(--color-ink-3); margin: 4px 0 0; }
        .story-newregion { background: var(--color-primary-soft, var(--color-card-soft)); }
        .story-announce-row { display: flex; align-items: flex-start; gap: 8px; padding: 8px 2px; text-decoration: none; color: inherit; font-family: var(--font-sans); }
        .mini-ic { flex: none; font-size: var(--fs-6); width: 26px; text-align: center; }
        .mini-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .mini-t { font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); }
        .mini-s { font-size: var(--fs-1); font-weight: 600; color: var(--color-ink-2); word-break: keep-all; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
        .mini-go { flex: none; font-size: var(--fs-2); font-weight: 800; color: var(--color-primary); }
        .tile-spot { font-size: var(--fs-2); font-weight: 700; color: var(--color-warning-ink, var(--color-warning)); background: var(--color-warning-soft); border-radius: var(--radius-sm); padding: 8px 10px; margin-bottom: 10px; word-break: keep-all; }
        .tile-news { margin-bottom: 6px; }
        .tile-news-h { font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-3); text-transform: uppercase; letter-spacing: .04em; margin-bottom: 6px; }
        .tile-news-row { display: flex; align-items: baseline; gap: 7px; width: 100%; text-align: left; padding: 6px 2px; background: none; border: none; cursor: pointer; font-family: var(--font-sans); }
        .tile-news-cat { flex: none; font-size: var(--fs-1); font-weight: 800; padding: 2px 6px; border-radius: 999px; background: var(--color-card-soft, var(--color-line)); color: var(--color-ink-2); white-space: nowrap; }
        .tile-news-cat.c-global { background: #EEF2FF; color: #4F5BD5; }
        .tile-news-cat.c-macro { background: #EAF1FF; color: #2F6BFF; }
        .tile-news-cat.c-realestate { background: #FFF6E5; color: #B45309; }
        .tile-news-cat.c-policy { background: #F6EEFF; color: #7A4CE0; }
        .tile-news-t { font-size: var(--fs-2); color: var(--color-ink); line-height: 1.4; word-break: keep-all; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; }
        .tile-news-date { flex: none; font-size: var(--fs-1); color: var(--color-ink-3); }
        .tile-more { width: 100%; margin-top: 4px; border: none; background: none; color: var(--color-primary); font-size: var(--fs-2); font-weight: 800; cursor: pointer; padding: 4px 2px; text-align: left; font-family: var(--font-sans); }

        /* [이관] 내 세금 링크 */
        .re-tax-nav { display: flex; align-items: center; gap: 14px; background: linear-gradient(135deg, var(--color-primary-soft), var(--color-card)); border: 1px solid var(--color-line, #E8EEF7); border-radius: var(--radius-card); box-shadow: var(--shadow-card); padding: 20px; margin-bottom: 12px; text-decoration: none; }
        .re-tax-ic { font-size: var(--fs-8); flex: none; }
        .re-tax-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
        .re-tax-t { font-size: var(--fs-5); font-weight: 800; color: var(--color-ink, #12213B); }
        .re-tax-s { font-size: var(--fs-3); color: var(--color-ink-2, #64748B); }
        .re-tax-go { font-size: var(--fs-6); font-weight: 800; color: var(--color-primary, #2F6BFF); flex: none; }
        /* [이관] 협력업체 매물 CTA */
        .re-partner-cta { display: flex; align-items: center; justify-content: space-between; gap: 10px; text-decoration: none; background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card, 14px); padding: 14px 16px; margin: 4px 0 14px; box-shadow: var(--shadow-card); }
        .re-partner-cta .rpc-l { display: flex; align-items: center; gap: 10px; }
        .re-partner-cta .rpc-ic { font-size: var(--fs-6); }
        .re-partner-cta b { display: block; color: var(--color-ink); font-size: var(--fs-4); }
        .re-partner-cta .rpc-sub { display: block; color: var(--color-muted); font-size: var(--fs-2); margin-top: 2px; }
        .re-partner-cta .rpc-arrow { color: var(--color-primary); font-weight: 700; }

        /* ══ 종합자산 · 할일 ══ */
      `}</style>
      <style jsx global>{`body { background: var(--color-bg); margin: 0; }`}</style>
    </div>
  );
}

// [이야기 탭 공지] content/announcements/*.md — 관리자가 파일을 커밋하면 노출(가짜 공지 없음).
export async function getStaticProps() {
  // [S29-11] 공지 파일이 없으면 최신 회차를 공지로(회차 발행이 곧 공지). 둘 다 없으면 빈 배열 → 카드 자체를 숨긴다.
  let announcements = getAnnouncements(5);
  if (announcements.length === 0) {
    const ep = getLatestEpisodeAnnounce();
    if (ep) announcements = [ep];
  }
  return { props: { announcements }, revalidate: 300 };
}

