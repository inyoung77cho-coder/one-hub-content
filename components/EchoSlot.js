// [S51] "요즘 안 보신 것" 슬롯 — 판정은 lib/echoGuard.js, 여기서는 표시만.
//   ★ 점수·순위 숫자 없음. 관찰된 사실(비중·목표 대비·누적 손익·안 본 기간)만. 조언("줄이세요") 없음.
//   ★ 한 번에 한 줄. 예산(budgetOk)은 첫 화면(home.js)이 S50 큰 줄 수로 정해 넘긴다.
//   ★ 행동 기록 14일 미만·이번 주 판정일 아님·예산 초과면 아무것도 그리지 않는다(빈 문구도 없음).
//   ★ 줄 탭 = Link(상세로 이동 → interestLog 가 detail 을 남겨 다음 판정에서 자연히 빠짐).
//     '이 항목 그만 보기' = 링크 밖의 별도 button(전파 차단). div onClick 없음.
import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchLiveEtfKrw } from "../lib/etfLive";
import { getAllStockPositions } from "../lib/allHoldings";
import { cachedJson } from "../lib/quoteCache";
import { buildCandidates, judgeEcho, dismissEcho, readEchoState, writeEchoState, readInterestEvents } from "../lib/echoGuard";
import { getOtherDeviceScores } from "../lib/interestLog"; // [S53] 다른 기기 합산 점수(28일 이내 기기 레코드)

const fmtUk = (v) => `${Number(v).toFixed(2)}억`;
const sgn = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
// 관찰된 사실 문구(최대 두 개) — 비중 → 목표 대비 → 누적 손익 순
export function factsOf(c) {
  const f = [];
  if (c.reasons.includes("weight")) f.push(<>운용자산의 <b>{Math.round(c.weight * 100)}%</b></>);
  if (c.reasons.includes("drift")) f.push(<>목표 대비 <b>{sgn(c.drift)}{Math.abs(c.drift)}%p</b></>);
  if (c.reasons.includes("loss")) f.push(<>누적 <b>{sgn(c.lossPct)}{Math.abs(c.lossPct).toFixed(1)}%</b></>);
  return f.slice(0, 2);
}

export default function EchoSlot({ trader, ledger, budgetOk }) {
  const [view, setView] = useState(null); // { mode, item }

  useEffect(() => {
    if (!ledger || !ledger.ok) { setView(null); return; }
    let alive = true;
    (async () => {
      try {
        const [etfLive, etfReport, stockPositions] = await Promise.all([
          fetchLiveEtfKrw(trader).catch(() => null),
          cachedJson(`/api/pwa/etf/report?trader=${trader}`).catch(() => null), // etfLive 와 같은 URL(캐시 공유) — 서버 손익률
          getAllStockPositions(trader).catch(() => []),
        ]);
        const cands = buildCandidates({ ledger, etfLive, etfReport, stockPositions });
        const r = judgeEcho({ state: readEchoState(), cands, events: readInterestEvents(), trader, budgetOk, remoteScores: getOtherDeviceScores(trader) });
        if (r.changed) writeEchoState(r.state);
        if (alive) setView(r.mode === "none" ? null : { mode: r.mode, item: r.item });
      } catch {
        if (alive) setView(null);
      }
    })();
    return () => { alive = false; };
  }, [trader, ledger, budgetOk]);

  if (!view) return null;

  const onDismiss = (e) => {
    e.preventDefault(); e.stopPropagation();
    try { writeEchoState(dismissEcho(readEchoState(), trader, view.item.id)); } catch {}
    setView(null);
  };

  const c = view.item;
  const amt = c ? (c.amountUk != null ? c.amountUk : c.amountWon / 1e8) : null;
  return (
    <section className="ecs" aria-label="요즘 안 보신 것">
      <div className="ecs-hd"><span className="ecs-tt">요즘 안 보신 것</span><span className="ecs-ln" aria-hidden="true" /></div>
      {view.mode === "quiet" ? (
        <div className="ecs-quiet" role="status">
          <b>놓치고 있는 것이 없습니다</b>
          <p>최근 2주 동안 비중 5% 이상 자산을 모두 한 번씩 보셨습니다.</p>
        </div>
      ) : (
        <div className="ecs-row">
          <Link href={c.href} className="ecs-main">
            <span className="ecs-tp">
              <b className="u-1line"><span aria-hidden="true">{c.icon} </span>{c.label} <span className="ecs-amt">{fmtUk(amt)}</span></b>
              <span className="ecs-ar" aria-hidden="true">›</span>
            </span>
            <span className="ecs-fact">
              {factsOf(c).map((f, i) => <span key={i}>{i > 0 ? " · " : ""}{f}</span>)}인데 <b>{c.unseen}</b> 열어보지 않으셨습니다
            </span>
          </Link>
          <button type="button" className="ecs-off" onClick={onDismiss}>이 항목 그만 보기</button>
        </div>
      )}
      <style jsx>{`
        .ecs { margin: 4px 0 12px; }
        .ecs-hd { display: flex; align-items: center; gap: 9px; margin: 6px 0 8px; }
        .ecs-tt { font-size: var(--fs-2); font-weight: 900; color: var(--color-ink-2); white-space: nowrap; }
        .ecs-ln { flex: 1; height: 1px; background: var(--color-line); }
        .ecs-row { background: var(--ob-soft); border-left: 3px solid var(--ob); border-radius: var(--radius-sm); padding: 9px 13px 9px; }
        .ecs :global(.ecs-main) { display: block; color: var(--color-ink); text-decoration: none; border-radius: 6px; }
        .ecs :global(.ecs-main:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; }
        .ecs-tp { display: flex; align-items: baseline; gap: 7px; }
        .ecs-tp b { flex: 1; min-width: 0; font-size: var(--fs-3); font-weight: 800; }
        .ecs-amt { font-variant-numeric: tabular-nums; }
        .ecs-ar { color: var(--ob-ink); font-size: var(--fs-3); }
        .ecs-fact { display: block; font-size: var(--fs-1); color: var(--ob-ink); line-height: 1.5; margin-top: 1px; }
        .ecs-fact :global(b) { color: var(--color-ink); font-weight: 800; font-variant-numeric: tabular-nums; }
        .ecs-off { margin-top: 5px; font: inherit; font-size: var(--fs-1); font-weight: 700; color: var(--color-ink-2); background: var(--color-card); border: 1px solid var(--color-line); border-radius: 6px; padding: 2px 8px; cursor: pointer; }
        .ecs-off:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
        .ecs-quiet { background: var(--color-success-soft); border-radius: var(--radius-sm); padding: 11px 14px; }
        .ecs-quiet b { display: block; font-size: var(--fs-3); font-weight: 800; color: var(--color-ink); margin-bottom: 2px; }
        .ecs-quiet p { margin: 0; font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.5; }
      `}</style>
    </section>
  );
}
