// [S46 R1/R2] 새 첫 화면 — 큰 숫자 하나(운용자산) + 세 줄(주식·ETF·부동산) + 접힌 세 줄(연금·현금·실거주).
//   /pwa/assets(종전 화면)는 그대로 공존한다. 전환은 설정 '첫 화면'(lib/homeScreen.js)으로만.
//   ★ 이 페이지는 자산을 더하지 않는다(N1). 숫자는 전부 lib/ledger.js 의 breakdown 에서 읽는다.
//     [S57-3] 투자용 부동산 순액은 원장 breakdown.inv_realestate_uk 를 읽는다(없을 때만 아래 로컬 계산으로 폴백).
//     (종전 메모) 투자용 부동산 순액(invRealtyUk) — 원장이 아직 이 필드를 내보내지 않아 assets.js:146 과
//     '같은 식'을 여기서도 계산한다(두 곳에서 따로 계산되는 상태 — 원장 승격은 다음 작업 후보).
//   ★ 퍼센트·도넛·목표배분·오늘의 한 수·AI 조언·보유 목록은 넣지 않는다(각 상세 화면에 그대로 있음).
//   ★ 숫자가 불완전하면(excluded_from_totals 경고) 큰 숫자 바로 아래에서 원장 message 그대로 말한다.
import { useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";
import { getTrader, useTrader } from "../../lib/trader";
import { getLedger } from "../../lib/ledger";
import { retrySync, SYNC_EVENT } from "../../lib/syncManager"; // [S58/자산] [다시 시도]가 받아오기도 다시 · 받아오기 성공 시 다시 읽기
import { recordSnapshot, getDelta, getHistory, snapOpExPension } from "../../lib/assetHistory"; // [S57-2] getHistory = 연결 안 될 때 '마지막 확인 값'
import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import LastUpdated from "../../components/LastUpdated";
import { logInterest } from "../../lib/interestLog"; // [S48-2] 자산군 줄 탭(tap 1) — 화면 변화 없음
import TodayChangesSlot, { SLOT_MAX_BIG_ROWS } from "../../components/TodayChangesSlot"; // [S50] 오늘 달라진 것(분해 표시만)
import EchoSlot from "../../components/EchoSlot"; // [S51] 요즘 안 보신 것(반향실 안전장치)
import HomeBunny from "../../components/HomeBunny"; // [B1/버니] S50 아래 버니(운영자만) — S54 문장은 슬롯에서 여기로 옮겼다
import { getWeeklyExpand, onRecheck, EXPAND_NOTE } from "../../lib/personalize"; // [S55-B] 접힌 줄 하나 펼치기(주 1회·14일 잠금)

const uk = (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : `${Number(v).toFixed(2)}억`);
const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const dvUk = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}억`;
const dCls = (v) => (v > 0.004 ? "up" : v < -0.004 ? "down" : "flat");

// 경고 우선순위 — '가장 큰 영향 하나'를 고르는 순서(숫자 전체가 흔들리는 것 → 일부 종목 하나).
//   목록에 없는 코드는 맨 뒤. 문구는 새로 쓰지 않고 원장 message 를 그대로 쓴다.
const WARN_ORDER = [
  "BACKEND_UNAVAILABLE", "SYNC_PENDING", "PENSION_UNAVAILABLE", "ETF_PRICE_MISSING",
  "SUSPECT_PRICE", "AVG_PRICE_OUT_OF_RANGE", "FX_UNAVAILABLE", "DUPLICATE_WITH_KIS",
];
const warnRank = (c) => { const i = WARN_ORDER.indexOf(c); return i < 0 ? WARN_ORDER.length : i; };

// [S46 사용자 지시] 시세를 못 받은 ETF — 현재가를 직접 확인할 외부 시세 페이지.
//   국내 종목코드(숫자 6자리, 2024년부터 쓰는 영문 섞인 신규 코드 예: 0080G0 포함) → 네이버 증권, 그 외 → Yahoo Finance.
const KR_CODE = /^[0-9][0-9A-Z]{5}$/;
function quoteLink(tk) {
  const t = String(tk || "").trim().toUpperCase();
  return KR_CODE.test(t)
    ? { href: `https://finance.naver.com/item/main.naver?code=${encodeURIComponent(t)}`, site: "네이버 증권" }
    : { href: `https://finance.yahoo.com/quote/${encodeURIComponent(t)}`, site: "Yahoo Finance" };
}

// [S46 R1] assets.js:146 과 같은 식 — 투자용 부동산 순액(평가 − 보증금, 음수 0).
function readInvRealtyUk() {
  try {
    const rp = JSON.parse(localStorage.getItem("onehub_re_properties") || "null");
    const arr = Array.isArray(rp) ? rp : [];
    return arr.reduce((s, p) => s + Math.max(0, (Number(p.valueUk) || 0) - (Number(p.deposit) || 0)), 0);
  } catch { return 0; }
}

export default function HomeSimplePage() {
  const [trader] = useTrader();
  const [L, setL] = useState(null);           // 원장
  const [status, setStatus] = useState("loading");
  const [delta, setDelta] = useState(null);
  const [invRealtyUk, setInvRealtyUk] = useState(0);
  const [at, setAt] = useState(null);
  const hasData = useRef(false);
  const [s50Big, setS50Big] = useState(null); // [S51] S50 큰 줄 수(분해 완료 전 null)
  const [prefTick, setPrefTick] = useState(0); // [S55] 성향 설정이 바뀌면 다시 판정
  const [slotFacts, setSlotFacts] = useState(undefined); // [B1/버니] S50 슬롯이 올려준 { model, facts54, now } | null(실패) | undefined(계산 중)
  const [expandKey, setExpandKey] = useState(null); // [S55-B] 펼칠 접힌 줄(연금|현금|null). null = 종전(전부 접힘)

  const load = useCallback(() => {
    const tr = getTrader();
    setInvRealtyUk(readInvRealtyUk());
    getLedger(tr, { awaitSync: !hasData.current })
      .catch(() => ({ ok: false }))
      .then((a) => {
        setL(a); setAt(new Date());
        // [S57-2] 원장이 자산을 하나도 못 찾았으면(ok:false 인데 sync_state 가 있음) 'empty' — 무엇 때문인지는 sync_state 로 말한다.
        //   예외(getLedger 자체 실패)만 'error'.
        setStatus(a && a.ok ? "ok" : (a && a.sync_state ? "empty" : "error"));
        // [W1/자산] 동기화가 끝나지 않은(pending) 원장은 부분합이다 — 곡선에 남기지 않는다(다음 조회에서 기록).
        if (a && a.ok && a.sync_state !== "pending") {
          hasData.current = true;
          recordSnapshot(tr, a);   // 다른 화면과 같은 전일대비 경로(같은 날은 병합)
          setDelta(getDelta(tr));
        }
      });
  }, []);

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener("onehub-trader-change", onChange);
    window.addEventListener("onehub-assets-change", onChange);
    window.addEventListener(SYNC_EVENT, onChange); // [S58/자산] 재시도로 ready 가 되면 '연결되지 않았습니다'를 바로 걷는다
    const id = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      load();
    }, 60000);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("onehub-trader-change", onChange);
      window.removeEventListener("onehub-assets-change", onChange);
      window.removeEventListener(SYNC_EVENT, onChange);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, trader]);

  const bd = (L && L.breakdown) || {};
  const opUk = num(bd.operating_uk);
  // [A2/자산 12-05] 머리 숫자 = 운용자산(연금·실거주 제외) — 대표 결정(16.40억 아님, 11.53억). 원장 필드를 그대로 읽는다.
  //   opUk(연금 포함)는 아래 슬롯·버니·주간 확장 판단이 쓰던 값이라 그대로 둔다(머리 숫자만 바꾼다).
  const headUk = num(bd.operating_ex_pension_uk);
  const penUk = num(bd.pension_uk);
  // [W1/자산] 첫 진입 — 로딩 중이거나 동기화 대기(pending) 원장이면 합계·자산군 숫자를 숨긴다(0·부분합 금지).
  const hideNums = status === "loading" || (L && L.sync_state === "pending");
  // [W1/자산] 부채·순자산 — 원장 필드만 읽는다(여기서 빼지 않는다). 부채 미입력·0 이면 블록 자체를 숨긴다.
  const debtUk = num(bd.debt_uk);
  const netUk = num(bd.net_uk);
  const totalUk = L ? num(L.total_uk) : null;
  const showNet = !hideNums && status === "ok" && debtUk != null && debtUk > 0.005 && netUk != null && totalUk != null;
  // [S57-2] 빈 상태 구분용 — 원장이 준 sync_state(pending|offline|ready|local|skipped) 와 마지막 스냅샷(연결 안 될 때만 씀)
  const syncState = (L && L.sync_state) || null;
  const lastSnap = status === "empty" && syncState === "offline" ? (() => { try { const h = getHistory(getTrader()); return h && h.length ? h[h.length - 1] : null; } catch { return null; } })() : null;
  const residenceUk = num(bd.residence_uk);
  const hasResidence = residenceUk != null && residenceUk > 0.005;

  // 전일 대비 — 기존 delta.operating 경로 재사용. 정의가 바뀐 첫날 등 운용 델타가 없으면 총자산 델타로
  //   폴백하고 그 사실을 라벨에 밝힌다(assets.js·today.js 와 같은 규칙).
  //   [A2/자산 12-05] 머리 숫자와 같은 기준 — 운용자산(연금 제외) 델타. 없으면 총자산 델타로 폴백하고 라벨에 밝힌다.
  const dv = delta ? (delta.operatingExPension ?? delta.total ?? null) : null;
  const basis = delta && delta.operatingExPension == null && dv != null ? " · 총자산 기준" : "";

  const warns = ((L && L.warnings) || [])
    .filter((w) => w && w.excluded_from_totals === true)
    .sort((a, b) => warnRank(a.code) - warnRank(b.code));
  // ETF 시세 누락 종목(원장이 실어 준 티커). 경고가 맨 위가 아니어도 안내는 보여준다.
  const etfMissing = [...new Set(warns.filter((w) => w.code === "ETF_PRICE_MISSING").flatMap((w) => (Array.isArray(w.tickers) ? w.tickers : [])))];

  // R2 — 탭 시 이동은 assets.js summaryCards 의 href 를 그대로 쓴다(새 상세 화면 없음).
  const mainRows = [
    { key: "stock", icon: "📈", label: "주식", val: num(bd.stock_uk), href: "/pwa?tab=portfolio" },
    { key: "etf", icon: "💹", label: "ETF", val: num(bd.etf_uk), href: "/pwa/etf" },
    { key: "realestate", icon: "🏠", label: "부동산", val: bd.realestate_uk != null ? (bd.inv_realestate_uk != null ? Number(bd.inv_realestate_uk) : invRealtyUk) : null, href: "/pwa/realestate" }, // [S57-3] 원장 값 우선
  ];
  const subRows = [
    { key: "pension", icon: "🏦", label: "연금", val: num(bd.pension_uk), href: "/pwa/pension", note: "별도" }, // [A2/자산 12-04] 총자산(연금 제외)에 넣지 않는 별도 항목
    { key: "cash", icon: "💵", label: "현금", val: num(bd.cash_uk), href: null },
    ...(hasResidence ? [{ key: "residence", icon: "🔑", label: "실거주", val: residenceUk, href: null, note: "배분 계산 제외" }] : []),
  ];

  // [S55-B] 접힌 줄 중 하나만 — 비중 10%↑ · 이번 주 관심 > 0 · 실거주 제외(lib/personalize 한 곳). 클라이언트에서만 판정.
  //   ★메시지가 아니라 숫자다(S51 예산 밖). 줄 수는 그대로, 그 줄만 큰 글씨 + 행동 사실 한 마디(점수 숫자 없음).
  const expandSig = subRows.map((r) => `${r.key}:${r.val ?? ""}`).join("|");
  useEffect(() => {
    if (status !== "ok") { setExpandKey(null); return; }
    try { setExpandKey(getWeeklyExpand(trader, subRows, opUk)); } catch { setExpandKey(null); }
  }, [status, trader, opUk, expandSig, prefTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    return onRecheck(() => setPrefTick((t) => t + 1)); // 설정 변경 · 동기화 완료 때 다시 판정
  }, []);

  const RowInner = ({ r, chevron }) => (
    <>
      <span className="hm-ic" aria-hidden="true">{r.icon}</span>
      <span className="hm-lbl">{r.label}</span>
      {r.note && <span className="hm-note">{r.note}</span>}
      <span className="hm-val u-1line">{hideNums ? <span className="hm-wait-s" aria-busy="true">…</span> : uk(r.val)}</span>
      {chevron && <span className="hm-chev" aria-hidden="true">›</span>}
    </>
  );

  return (
    <div className="hm">
      <div className="sticky-hdr"><AppHeader /></div>

      <section className="hm-hero" aria-live="polite">
        <div className="hm-k">운용자산</div>
        {status === "empty" ? (
          // [S57-2] 자산을 못 찾았을 때 — sync_state 로 구분해 말한다. ★동기화가 안 끝났는데 '자산 없음'으로 단정하지 않는다.
          //   경고 문구(SYNC_PENDING·BACKEND_UNAVAILABLE)는 아래 hm-warn 이 원장 message 를 그대로 보여 준다(새로 쓰지 않음).
          syncState === "pending" ? (
            <div className="hm-big" aria-busy="true"><span className="hm-wait">불러오는 중</span></div>
          ) : syncState === "offline" ? (
            <div className="hm-empty">
              <div className="hm-ek">연결되지 않았습니다</div>
              {lastSnap && <div className="hm-elast">마지막 확인 {lastSnap.date} · {uk(snapOpExPension(lastSnap) ?? lastSnap.total)}</div>}
              <button type="button" className="hm-retry" onClick={() => { retrySync(); load(); }}>다시 시도</button>
            </div>
          ) : (
            <div className="hm-empty">
              <div className="hm-ek">아직 자산을 등록하지 않으셨습니다</div>
              <div className="hm-eact">
                <Link href="/pwa/onboarding" className="hm-ebtn">처음 설정하기 ›</Link>
                <Link href="/pwa/input" className="hm-ebtn sub">자산 직접 입력 ›</Link>
              </div>
            </div>
          )
        ) : (
        <div className="hm-big" aria-busy={status === "loading"}>
          {hideNums || headUk == null && status === "loading" ? <span className="hm-wait">불러오는 중</span> : uk(headUk)}
        </div>
        )}
        {warns.length > 0 && (
          <p className="hm-warn" role="status">⚠ {warns[0].message}{warns.length > 1 ? ` 외 ${warns.length - 1}건` : ""}</p>
        )}
        {etfMissing.length > 0 && (
          <details className="hm-guide">
            <summary>시세를 못 받은 ETF {etfMissing.length}종목 확인하기</summary>
            <p className="hm-guide-p">앱의 시세 조회에서 아래 종목의 현재가를 받지 못해 ETF 금액에서 빠졌습니다. 현재가는 링크에서 직접 확인할 수 있고, 종목코드(티커)를 잘못 입력했다면 ETF 화면에서 고칠 수 있습니다.</p>
            <ul className="hm-guide-l">
              {etfMissing.map((tk) => {
                const q = quoteLink(tk);
                return (
                  <li key={tk}>
                    <b>{tk}</b>
                    <a href={q.href} target="_blank" rel="noopener noreferrer">{q.site}에서 현재가 보기 ↗</a>
                  </li>
                );
              })}
            </ul>
            <Link href="/pwa/etf" className="hm-guide-fix">ETF 화면에서 보유 종목 확인·수정 ›</Link>
          </details>
        )}
        {status === "error" && (
          <p className="hm-warn" role="status">⚠ 자산 원장을 불러오지 못했습니다. <button type="button" className="hm-retry" onClick={load}>다시 시도</button></p>
        )}
        {dv != null && (
          <div className="hm-delta">
            <span className={`hm-dchip ${dCls(dv)}`}>{dv >= 0 ? "▲" : "▼"} {dvUk(Math.abs(dv) < 0.005 ? 0 : dv)}</span>
            <span className="hm-dlbl">{delta.days > 1 ? `${delta.days}일 전 대비` : "어제 대비"}{basis}</span>
          </div>
        )}
        {(hasResidence || (penUk != null && penUk > 0.005)) && <div className="hm-ex">{[hasResidence ? `실거주 ${uk(residenceUk)}` : null, penUk != null && penUk > 0.005 ? `연금 ${uk(penUk)}` : null].filter(Boolean).join(" · ")} 제외</div>}{/* [A2/자산 12-05] 머리 숫자에서 뺀 것을 밝힌다 */}
        {showNet && (
          <dl className="hm-net" aria-label="총자산·부채·순자산">
            <div><dt>총자산</dt><dd>{uk(totalUk)}</dd></div>
            <div><dt>부채</dt><dd className="neg">−{uk(debtUk)}</dd></div>
            <div><dt>순자산</dt><dd className="b">{uk(netUk)}</dd></div>
          </dl>
        )}
        {at && <div className="hm-fresh"><LastUpdated timestamp={at} onRefresh={load} absolute /></div>}
      </section>

      <nav className="hm-card" aria-label="자산군">
        {mainRows.map((r) => (
          <Link key={r.key} href={r.href} className="hm-row tap" onClick={() => logInterest("tap", "class", r.key)}>
            <RowInner r={r} chevron />
          </Link>
        ))}
      </nav>

      {status === "ok" && <TodayChangesSlot trader={trader} operatingUk={opUk} onBigRows={setS50Big} onFacts={setSlotFacts} />}
      {/* [B1/버니] '오늘 달라진 것' 바로 아래(결정 5). 운영자가 아니면 아무것도 그리지 않는다. 숫자는 위 슬롯이 그린다. */}
      {(status === "ok" || status === "empty") && <HomeBunny trader={trader} slot={slotFacts} operatingUk={opUk} ledger={L} status={status} />}{/* [B2/버니] 자산이 없을 때(empty)도 — 대화 온보딩. 동기화 전에는 묻지 않는다 */}
      {/* [S51] 하루 메시지 예산 = S50 큰 줄 수 + S51 노출 수 ≤ 2(SLOT_MAX_BIG_ROWS). S50 이 끝나기 전·큰 줄 2개인 날엔 띄우지 않는다. */}
      {status === "ok" && s50Big != null && <EchoSlot trader={trader} ledger={L} budgetOk={s50Big + 1 <= SLOT_MAX_BIG_ROWS} />}

      <div className="hm-card sub">
        {subRows.map((r) => {
          const ex = r.key === expandKey; // [S55-B] 펼친 줄 = 'sm' 을 떼고 행동 사실 한 마디
          const rr = ex ? { ...r, note: EXPAND_NOTE } : r;
          const cls = `hm-row${r.href ? " tap" : ""}${ex ? " ex" : " sm"}`;
          return r.href ? (
            <Link key={r.key} href={r.href} className={cls} onClick={() => logInterest("tap", "class", r.key)}>
              <RowInner r={rr} chevron />
            </Link>
          ) : (
            <div key={r.key} className={cls}><RowInner r={rr} /></div>
          );
        })}
      </div>

      <Link href="/pwa/assets?full=1" className="hm-all">전체 자산 화면 보기 ›</Link>{/* [S56-1] ?full=1 = 첫 화면 가드 통과(종전 화면) */}

      <BottomNav active="assets" />

      <style jsx>{`
        .hm { max-width: 480px; margin: 0 auto; padding: 0 16px var(--nav-clearance-fab); font-family: var(--font-sans); color: var(--color-ink); min-height: 100vh; background: var(--color-bg); }
        .sticky-hdr { position: sticky; top: 0; z-index: 140; background: var(--color-bg); margin: 0 -16px; padding: 0 16px; }
        .hm-hero { text-align: center; padding: 28px 0 22px; }
        .hm-k { font-size: var(--fs-3); font-weight: 700; color: var(--color-ink-2); }
        .hm-big { font-size: clamp(44px, 17vw, 66px); font-weight: 900; letter-spacing: -3.5px; line-height: 1.08; font-variant-numeric: tabular-nums; color: var(--color-ink); white-space: nowrap; margin: 4px 0 6px; }
        .hm-wait { font-size: var(--fs-6); font-weight: 700; letter-spacing: 0; color: var(--color-ink-3); }
        .hm-empty { margin: 10px auto 8px; max-width: 340px; }
        .hm-ek { font-size: var(--fs-6); font-weight: 800; color: var(--color-ink); line-height: 1.35; }
        .hm-elast { margin-top: 6px; font-size: var(--fs-2); color: var(--color-ink-2); font-variant-numeric: tabular-nums; }
        .hm-empty .hm-retry { margin-top: 8px; font-size: var(--fs-3); }
        .hm-eact { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-top: 12px; }
        .hm :global(.hm-ebtn) { display: inline-block; padding: 10px 16px; border-radius: var(--radius-pill); background: var(--color-primary); color: var(--color-on-primary, #fff); font-size: var(--fs-3); font-weight: 800; text-decoration: none; }
        .hm :global(.hm-ebtn.sub) { background: var(--color-card); color: var(--color-primary); border: 1px solid var(--color-line); }
        .hm :global(.hm-ebtn:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; }
        .hm-warn { margin: 2px auto 8px; max-width: 360px; font-size: var(--fs-2); line-height: 1.5; font-weight: 700; color: var(--color-warning-ink); background: var(--color-warning-soft); border-radius: var(--radius-pill); padding: 6px 12px; overflow-wrap: anywhere; }
        .hm-guide { margin: 0 auto 10px; max-width: 360px; text-align: left; font-size: var(--fs-2); color: var(--color-ink-2); background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-sm); padding: 8px 12px; }
        .hm-guide summary { cursor: pointer; font-weight: 800; color: var(--color-primary); list-style-position: inside; }
        .hm-guide-p { margin: 8px 0 6px; line-height: 1.55; }
        .hm-guide-l { list-style: none; margin: 0 0 8px; padding: 0; }
        .hm-guide-l li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-top: 1px solid var(--color-line); }
        .hm-guide-l b { color: var(--color-ink); font-variant-numeric: tabular-nums; }
        .hm-guide-l a { color: var(--color-primary); font-weight: 700; text-decoration: none; white-space: nowrap; }
        .hm :global(.hm-guide-fix) { display: inline-block; font-weight: 800; color: var(--color-primary); text-decoration: none; padding: 2px 0; }
        .hm-retry { border: none; background: none; color: var(--color-primary); font: inherit; font-weight: 800; cursor: pointer; padding: 0; }
        .hm-delta { display: flex; justify-content: center; align-items: baseline; gap: 6px; flex-wrap: wrap; }
        .hm-dchip { font-size: var(--fs-4); font-weight: 800; font-variant-numeric: tabular-nums; }
        .hm-dchip.up { color: var(--color-success-ink); }
        .hm-dchip.down { color: var(--color-danger); }
        .hm-dchip.flat { color: var(--color-ink-2); }
        .hm-dlbl { font-size: var(--fs-2); color: var(--color-ink-3); }
        .hm-net { display: flex; justify-content: center; gap: 14px; margin: 8px auto 0; max-width: 360px; font-variant-numeric: tabular-nums; }
        .hm-net div { text-align: center; }
        .hm-net dt { font-size: var(--fs-1); color: var(--color-ink-3); }
        .hm-net dd { margin: 0; font-size: var(--fs-3); font-weight: 700; color: var(--color-ink-2); }
        .hm-net dd.neg { color: var(--color-danger); }
        .hm-net dd.b { font-weight: 900; color: var(--color-ink); }
        .hm-card :global(.hm-wait-s) { color: var(--color-ink-3); font-weight: 700; }
        .hm-ex { margin-top: 4px; font-size: var(--fs-2); color: var(--color-ink-3); }
        .hm-fresh { margin-top: 6px; display: flex; justify-content: center; font-size: var(--fs-1); color: var(--color-ink-3); }
        .hm-card { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card); box-shadow: var(--shadow-card); margin-bottom: 12px; overflow: hidden; }
        .hm-card.sub { background: var(--color-card-soft); box-shadow: none; }
        .hm-card :global(.hm-row) { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 0 18px; color: var(--color-ink); text-decoration: none; }
        .hm-card :global(.hm-row + .hm-row) { border-top: 1px solid var(--color-line); }
        .hm-card :global(.hm-row.sm) { min-height: 46px; }
        .hm-card :global(.hm-row.ex) { background: var(--color-card); } /* [S55-B] 펼친 줄 — 기본 줄 크기(56px), 줄 수는 그대로 */
        .hm-card :global(.hm-row.tap:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: -2px; }
        .hm-card :global(.hm-row.tap:active) { background: var(--color-card-soft); }
        .hm-card :global(.hm-ic) { font-size: var(--fs-5); width: 22px; text-align: center; flex-shrink: 0; }
        .hm-card :global(.hm-lbl) { font-size: var(--fs-5); font-weight: 800; flex-shrink: 0; }
        .hm-card :global(.hm-row.sm .hm-lbl) { font-size: var(--fs-4); font-weight: 700; color: var(--color-ink-2); }
        .hm-card :global(.hm-note) { font-size: var(--fs-1); color: var(--color-ink-3); white-space: nowrap; }
        .hm-card :global(.hm-val) { margin-left: auto; min-width: 0; font-size: var(--fs-5); font-weight: 800; font-variant-numeric: tabular-nums; text-align: right; }
        .hm-card :global(.hm-row.sm .hm-val) { font-size: var(--fs-4); font-weight: 700; color: var(--color-ink-2); }
        .hm-card :global(.hm-chev) { color: var(--color-ink-3); font-size: var(--fs-6); line-height: 1; flex-shrink: 0; }
        .hm :global(.hm-all) { display: block; text-align: center; margin: 4px 0 8px; padding: 12px; font-size: var(--fs-3); font-weight: 700; color: var(--color-primary); text-decoration: none; }
      `}</style>
      <style jsx global>{`body { background: var(--color-bg); margin: 0; }`}</style>
    </div>
  );
}
