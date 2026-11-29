// [S50] "오늘 달라진 것" 슬롯 — S49 분해(lib/decompose.js)의 결과를 첫 화면에 '표시만' 한다.
//   ★ 계산하지 않는다: 조각·금액·묶음은 전부 getDailyDecomposition() 반환값 그대로. 자산 합산도 하지 않는다
//     (기준 금액에 쓰는 운용자산은 첫 화면이 getLedger() 에서 읽은 operating_uk 를 prop 으로 받는다).
//   ★ 요인마다 표시 규칙이 다르다:
//     고유·섹터 = 기준(운용자산 × SLOT_THRESHOLD_RATIO)을 넘으면 큰 줄(금액 절대값 큰 순, 최대 SLOT_MAX_BIG_ROWS)
//     시장·환율 = 항상 작은 줄(탭 없음) — 매일 크게 움직이지만 할 일이 없다
//   ★ 기준일: 각 줄에 그 줄이 쓴 종가의 실제 날짜(decompose 의 to = /api/etf/history closes 마지막 date).
//     오늘 날짜를 찍지 않는다. 그 날짜가 아직 장 중이면 '장중', 마감 직후 1시간은 '기준', 그 뒤·지난 날은 '종가'.
//   ★ 원인 설명을 쓰지 않는다(LLM 은 S54). '추가 조사 필요'까지만. 부동산·연금·현금은 넣지 않는다.
//   ★ 분해 실패(ok:false)·로딩·운용자산 미확인이면 슬롯을 그리지 않는다(빈 테두리·에러 없음).
import { useEffect, useState } from "react";
import Link from "next/link";
import { getDailyDecomposition } from "../lib/decompose";
import { fetchLiveEtfKrw } from "../lib/etfLive";
import { getAllStockPositions } from "../lib/allHoldings";
import { getIsOperator } from "../lib/isOperator"; // [S54/자산설명] 운영자만(S54-A)
import { buildExplainFacts, validateExplain, readExplainCache, requestExplainOnce } from "../lib/assetExplain"; // [S54/자산설명] 사실표→문장(후검증)
import { tieBreak, targetScore, getWeeklyScores, onRecheck } from "../lib/personalize"; // [S55-A] 금액이 비슷할 때만 관심 높은 쪽이 위

// [S50] 표시 기준 — 운용자산 대비 비율. 상수 한 곳에만 둔다.
export const SLOT_THRESHOLD_RATIO = 0.002;   // 운용자산의 0.2%
export const SLOT_MAX_BIG_ROWS = 2;          // 큰 줄 최대 개수

// 섹터 벤치마크 티커 → 화면 이름(표시용 이름표일 뿐 — 매핑 판단은 decompose.js 의 BENCH 한 곳).
const SECTOR_LABEL = { SMH: "반도체", IGV: "소프트웨어", QQQM: "나스닥100" };
const MARKET_LABEL = { spx: "미국", kospi: "국내" };

// 금액 표시(만 단위). 0 근처도 실제 부호로 — '변화 없음'으로 뭉개지 않는다.
export function fmtMan(x, unit = "만") {
  const v = Number(x) || 0;
  const m = Math.round(Math.abs(v) / 1e4);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  if (m === 0) return v === 0 ? `0${unit}` : `${sign}1${unit} 미만`;
  return `${sign}${m.toLocaleString("ko-KR")}${unit}`;
}
const fmtPp = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(Number(x) || 0).toFixed(1)}%p`;

// 시장 현지 날짜·시각
function localParts(tz, now) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(now)).reduce((o, x) => ((o[x.type] = x.value), o), {});
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const SESSION = { // 현지 정규장(분)
  spx: { tz: "America/New_York", open: 9 * 60 + 30, close: 16 * 60 },
  kospi: { tz: "Asia/Seoul", open: 9 * 60, close: 15 * 60 + 30 },
};
// 기준일 배지 — date 는 실제 종가 날짜(YYYY-MM-DD). 오늘 날짜를 만들어 넣지 않는다.
export function basisLabel(market, date, now = Date.now()) {
  if (!date || !SESSION[market]) return null;
  const s = SESSION[market];
  const loc = localParts(s.tz, now);
  const md = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  let kind = "종가";
  // 당일 날짜: 장 중이면 '장중', 마감 직후 1시간은 확정 여부를 단정하지 않고 '기준', 그 뒤는 '종가'.
  //   (분해 시계열 당일 캐시는 KST 07시 이전 생성분이 07시에 만료 — 미국 마감 16시 ET 뒤 1시간+ 이후 다시 받는다)
  if (date >= loc.date) kind = loc.min < s.close ? "장중" : loc.min < s.close + 60 ? "기준" : "종가";
  return `${MARKET_LABEL[market]} ${md} ${kind}`;
}

// 표시 모델 — decompose 결과를 줄로 나누기만 한다(새 수치 계산 없음, 비교·정렬만).
// [S55-A] interest = 이번 주 관심 점수(lib/personalize.getWeeklyScores) | null. null 이면 종전과 완전히 같다.
export function buildSlotModel(r, operatingUk, names = {}, interest = null) {
  if (!r || !r.ok || !(Number(operatingUk) > 0)) return null;
  const withAmt = (r.items || []).filter((it) => it.amountBy);
  if (!withAmt.length) return null;
  const threshold = Number(operatingUk) * 1e8 * SLOT_THRESHOLD_RATIO;
  const cands = [
    ...withAmt.map((it) => ({
      type: "own", key: `own:${it.target}`, amt: it.amountBy.own, pp: it.own, kind: it.kind, target: it.target,
      title: `${names[it.target] || it.target} 고유`, market: it.marketIndex, date: it.to,
      href: it.kind === "stock" ? "/pwa?tab=portfolio" : "/pwa/etf",
    })),
    ...(r.sectorGroups || []).map((g) => ({
      type: "sector", key: `sec:${g.bench}`, amt: g.amount, members: g.members,
      title: `${SECTOR_LABEL[g.bench] || g.bench} 섹터`, market: "spx", date: g.to, href: "/pwa/etf",
    })),
  ];
  // 금액 절대값 큰 순(S50 규칙 그대로). [S55-A] 점수가 있으면 이웃 두 줄의 금액 차이가 S50_TIE_RATIO 이내일 때만
  //   관심 높은 쪽을 한 칸 위로(그다음 SLOT_MAX_BIG_ROWS 로 자른다). 차이가 뚜렷하면 금액이 이긴다.
  const sorted = cands.filter((c) => Math.abs(c.amt) >= threshold)
    .sort((a, b) => Math.abs(b.amt) - Math.abs(a.amt));
  const scoreOf = interest ? (c) => (c.type === "own" ? targetScore(interest, c.kind, c.target) : Math.max(0, ...(c.members || []).map((t) => targetScore(interest, null, t)))) : null;
  const big = tieBreak(sorted, scoreOf).slice(0, SLOT_MAX_BIG_ROWS);
  // 시장별 기준일(분해된 대상의 실제 종가 날짜)
  const asOf = r.asOf || {};
  const mkts = ["spx", "kospi"].filter((k) => asOf[k]); // 미국 → 국내 순
  const hasUs = withAmt.some((it) => it.marketIndex === "spx");
  const minor = [
    ...(hasUs ? [{ key: "fx", icon: "💱", label: "환율", amt: r.byFactor.fx, markets: ["spx"] }] : []),
    { key: "market", icon: "📉", label: "시장", amt: r.byFactor.market, markets: mkts },
  ];
  // 큰 줄에 고유가 하나도 없으면 고유 합계를 작은 줄로 알린다(금액은 decompose 의 byFactor 그대로).
  const ownBelow = !big.some((b) => b.type === "own");
  if (big.length && ownBelow) minor.push({ key: "own", icon: "🎯", label: "종목 고유", amt: r.byFactor.own, markets: mkts });
  // 분해하지 못한 것 — 이유를 그대로, 같은 이유끼리 묶는다.
  const byReason = new Map();
  (r.missing || []).forEach((m) => {
    const k = m.reason || "이유 미상";
    if (!byReason.has(k)) byReason.set(k, []);
    byReason.get(k).push(names[m.target] || m.target);
  });
  const missing = [...byReason.entries()].map(([reason, targets]) => ({ reason, targets }));
  return {
    threshold, big, minor, missing, asOf,
    quiet: big.length === 0,
    total: r.totalDelta, fxMarket: (hasUs ? r.byFactor.fx : 0) + r.byFactor.market,
  };
}

// onBigRows(n): [S51] 하루 메시지 예산 — 첫 화면이 S50 큰 줄 수를 알아야 S51 을 띄울지 정한다.
//   분해가 끝나야(성공·실패 모두) 부른다. 실패·슬롯 없음 = 0. 표시 동작은 바뀌지 않는다.
export default function TodayChangesSlot({ trader, operatingUk, onBigRows }) {
  const [res, setRes] = useState(null);       // { r, names } | null(로딩·실패)
  const [done, setDone] = useState(false);    // [S51] 분해 시도 완료 여부(예산 판정용)
  const [now, setNow] = useState(() => Date.now());
  const [missOpen, setMissOpen] = useState(false); // 분해 못 한 것 펼침(사용자가 눌렀을 때만 — 그때만 높이가 늘어난다)

  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (alive) setDone(false); // [S51] 다시 계산하는 동안은 큰 줄 수를 모름 → 부모가 S51 판정을 미룬다
      try {
        const [etfLive, stockPositions] = await Promise.all([
          fetchLiveEtfKrw(trader).catch(() => null),
          getAllStockPositions(trader).catch(() => []),
        ]);
        const r = await getDailyDecomposition({ etfLive, stockPositions });
        const names = {};
        (stockPositions || []).forEach((p) => { if (p?.code && p?.name) names[String(p.code).toUpperCase()] = p.name; });
        if (alive) { setRes(r && r.ok ? { r, names } : null); setNow(Date.now()); setDone(true); }
      } catch {
        if (alive) { setRes(null); setDone(true); } // 실패 → 슬롯 없음(조용히)
      }
    };
    run();
    const onChange = () => run();
    window.addEventListener("onehub-assets-change", onChange);
    return () => { alive = false; window.removeEventListener("onehub-assets-change", onChange); };
  }, [trader]);

  // [S55-A] 이번 주 관심 점수(끔·14일 미만·서버 렌더면 null = 종전). 설정을 바꾸면 즉시 다시 읽는다.
  const [interest, setInterest] = useState(null);
  useEffect(() => {
    const read = () => { try { setInterest(getWeeklyScores(trader)); } catch { setInterest(null); } };
    read();
    return onRecheck(read); // 설정 변경 · 동기화 완료 때 다시 읽는다
  }, [trader]);
  const m = res ? buildSlotModel(res.r, operatingUk, res.names, interest) : null;
  const bigCount = m ? m.big.length : 0;
  // [S54/자산설명] 운영자에게만, 고유·섹터 큰 줄이 있는 날에만, 하루 1회 — 사실표를 문장으로(후검증 통과분만).
  //   기존 표시는 그대로 두고 문장을 '덧붙인다'. 문장이 없어도(버림·실패·대기) 화면은 완전하다.
  //   캐시된 문장도 표시할 때마다 지금 숫자로 다시 검증한다(장중에 숫자가 바뀌면 숨긴다).
  const [say, setSay] = useState(null);
  const factsText = m && m.big.length && Number(operatingUk) > 0 ? (() => {
    const withBasis = { ...m,
      big: m.big.map((b) => ({ ...b, basis: basisLabel(b.market, b.date, now) })),
      minor: m.minor.map((x) => ({ ...x, basis: x.markets.map((k) => basisLabel(k, m.asOf[k], now)).filter(Boolean).join(" · ") })) };
    return buildExplainFacts(withBasis, operatingUk);
  })() : null;
  const factsKey = factsText ? factsText.text : "";
  useEffect(() => {
    let alive = true;
    setSay(null);
    if (!factsText) return () => { alive = false; };
    getIsOperator().then(async (isOp) => {
      if (!isOp || !alive) return;
      const c = readExplainCache() || await requestExplainOnce(factsText);
      if (!alive || !c || c.status !== "ok") return;
      const v = validateExplain(c.text, factsText);
      if (v.ok) setSay(v.text);
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factsKey]);
  useEffect(() => { if (onBigRows) onBigRows(done ? bigCount : null); }, [done, bigCount, onBigRows]);
  if (!m) return null;

  // [S50 높이 기준] 슬롯 전체 ≤ 자산군 세 줄 카드(최악: 큰 줄 2 + 작은 줄). 그래서
  //   큰 줄 = 두 줄(이름·금액 / 기준일·%p·추가 조사 필요 또는 종목 목록), 설명 문장 없음.
  //   시장·환율 = 금액은 따로(합치지 않음) 한 줄에 나란히 + 기준일 한 줄.
  //   분해 못 한 것 = 제목 줄 오른쪽 요약 버튼(숨기지 않음) — 누르면 제목 아래에 이유 원문을 펼친다(그때만 길어짐).
  const missN = m.missing.reduce((s, g) => s + g.targets.length, 0);
  const minorBasis = ["spx", "kospi"].map((k) => basisLabel(k, m.asOf[k], now)).filter(Boolean).join(" · ");
  return (
    <section className="tcs" aria-label="오늘 달라진 것">
      <div className="tcs-hd">
        <span className="tcs-tt">오늘 달라진 것</span><span className="tcs-ln" aria-hidden="true" />
        {missN > 0 && (
          <button type="button" className="tcs-needs" aria-expanded={missOpen} aria-controls="tcs-nd" onClick={() => setMissOpen((v) => !v)}>
            ⚠ {missN}종목 추가 조사 필요 <span aria-hidden="true">{missOpen ? "▴" : "▾"}</span>
          </button>
        )}
      </div>
      {missN > 0 && missOpen && (
        <div id="tcs-nd" className="tcs-nd">
          {m.missing.map((g) => (
            <p key={g.reason}><b>{g.targets.join(" · ")}</b><br />{g.reason}</p>
          ))}
        </div>
      )}

      {say && <p className="tcs-say"><span className="tcs-say-k">버니 요약</span>{say}</p>}

      <div className="tcs-box">
        {m.big.map((b) => {
          const basis = basisLabel(b.market, b.date, now);
          const sub = b.type === "own" ? `${fmtPp(b.pp)} · 추가 조사 필요` : `${b.members.length}종목 · ${b.members.join(" · ")}`;
          return (
            <Link key={b.key} href={b.href} className="tcs-big" aria-label={`${b.title} ${fmtMan(b.amt)}. ${basis || ""}. ${b.type === "own" ? `${fmtPp(b.pp)}, 시장·섹터로 설명되지 않는 움직임, 추가 조사 필요` : `영향받은 보유 ${sub}`}`}>
              <span className="tcs-top">
                <b className="tcs-name u-1line">{b.title}</b>
                <span className={`tcs-amt ${b.amt < 0 ? "dn" : "up"}`}>{fmtMan(b.amt)}</span>
              </span>
              <span className="tcs-sub">{basis && <span className="tcs-asof">{basis}</span>}{sub}</span>
            </Link>
          );
        })}

        {m.quiet && (
          <div className="tcs-quiet" role="status">
            <b>오늘은 내 종목 이야기가 없습니다</b>
            <p>움직인 {fmtMan(m.total, "만원")} 중 환율과 시장이 {fmtMan(m.fxMarket, "만원")}입니다.<br />종목 고유·섹터 움직임은 기준({fmtMan(m.threshold, "만원").replace(/^\+/, "")}) 아래입니다.</p>
          </div>
        )}

        <div className="tcs-minor">
          <div className="tcs-mr">
            <span className="tcs-amts">
              {m.minor.map((x) => (
                <span key={x.key} className="tcs-mi"><span aria-hidden="true">{x.icon} </span>{x.label} <b>{fmtMan(x.amt)}</b></span>
              ))}
            </span>
            <span className="tcs-todo">내가 할 일은 없습니다</span>
          </div>
          <div className="tcs-cap u-1line">{minorBasis}{m.big.length && !m.big.some((b) => b.type === "own") ? " · 고유 움직임은 기준 아래" : ""}</div>
        </div>
      </div>

      <style jsx>{`
        .tcs { margin: 2px 0 12px; }
        .tcs-hd { display: flex; align-items: center; gap: 8px; margin: 0 0 5px; min-height: 18px; }
        .tcs-tt { font-size: var(--fs-2); font-weight: 900; color: var(--color-ink-2); white-space: nowrap; }
        .tcs-ln { flex: 1; height: 1px; background: var(--color-line); }
        .tcs-needs { flex-shrink: 0; font: inherit; font-size: var(--fs-1); font-weight: 800; color: var(--color-warning-ink); background: var(--color-warning-soft); border: none; border-radius: var(--radius-pill); padding: 1px 8px; white-space: nowrap; cursor: pointer; }
        .tcs-needs:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
        .tcs-nd { background: var(--color-warning-soft); border-radius: var(--radius-sm); padding: 7px 12px; margin: 0 0 5px; }
        .tcs-nd p { margin: 0; font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.5; overflow-wrap: anywhere; }
        .tcs-nd p + p { margin-top: 5px; }
        .tcs-nd b { color: var(--color-warning-ink); font-weight: 800; }
        .tcs-say { margin: 0 0 5px; font-size: var(--fs-2); line-height: 1.45; color: var(--color-ink); overflow-wrap: anywhere; }
        .tcs-say-k { font-size: var(--fs-1); font-weight: 800; color: var(--ob-ink); background: var(--ob-soft); border-radius: 4px; padding: 0 5px; margin-right: 6px; }
        .tcs-box { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-sm); overflow: hidden; }
        .tcs :global(.tcs-big) { display: block; border-left: 3px solid var(--color-warning); padding: 5px 12px; color: var(--color-ink); text-decoration: none; }
        .tcs :global(.tcs-big + .tcs-big) { border-top: 1px solid var(--color-line); }
        .tcs :global(.tcs-big:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: -2px; }
        .tcs :global(.tcs-big:active) { background: var(--color-card-soft); }
        .tcs-top { display: flex; align-items: baseline; gap: 8px; line-height: 1.25; }
        .tcs-name { flex: 1; min-width: 0; font-size: var(--fs-3); font-weight: 800; }
        .tcs-amt { font-size: var(--fs-4); font-weight: 900; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .tcs-amt.dn { color: var(--color-danger); }
        .tcs-amt.up { color: var(--color-success-ink); }
        .tcs-sub { display: block; margin-top: 1px; font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
        .tcs-asof { font-weight: 700; color: var(--color-ink); background: var(--color-card-soft); padding: 0 5px; border-radius: 4px; margin-right: 5px; }
        .tcs-quiet { background: var(--color-success-soft); padding: 7px 12px; }
        .tcs-quiet b { display: block; font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); line-height: 1.3; }
        .tcs-quiet p { margin: 1px 0 0; font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.4; font-variant-numeric: tabular-nums; }
        .tcs-minor { background: var(--color-card-soft); padding: 5px 12px; border-top: 1px solid var(--color-line); }
        .tcs-box > .tcs-minor:first-child { border-top: none; }
        .tcs-mr { display: flex; align-items: baseline; gap: 8px; line-height: 1.3; }
        .tcs-amts { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; column-gap: 10px; font-size: var(--fs-2); color: var(--color-ink-2); }
        .tcs-mi b { font-weight: 800; font-variant-numeric: tabular-nums; color: var(--color-ink); white-space: nowrap; }
        .tcs-todo { font-size: var(--fs-1); color: var(--color-ink-2); white-space: nowrap; }
        .tcs-cap { font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.3; margin-top: 1px; }
      `}</style>
    </section>
  );
}
