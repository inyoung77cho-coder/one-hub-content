// [W1/자산] 부채 입력 — 설정 > 온보딩·자산 편집 카드의 한 줄.
//   값은 lib/debt.js(단일 키 + 내부 trader)에 저장되고, 원장(getLedger)이 debt_uk·net_uk 로만 반영한다.
//   ★여기서 자산을 더하거나 빼지 않는다(N1). 미입력과 0 을 구분한다.
import { useEffect, useState } from "react";
import { getDebtUk, setDebtUk } from "../lib/debt";

export default function DebtEditor({ trader = "A" }) {
  const [cur, setCur] = useState(null);     // 저장된 값(억) | null(미입력)
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => { setCur(getDebtUk(trader)); setOpen(false); setMsg(""); }, [trader]);

  const start = () => { setVal(cur != null ? String(cur) : ""); setMsg(""); setOpen(true); };
  const save = () => {
    const r = setDebtUk(trader, val);
    if (!r.ok) { setMsg(r.error || "저장하지 못했습니다"); return; }
    setCur(getDebtUk(trader)); setOpen(false); setMsg("");
  };

  return (
    <div className="debt">
      <div className="row-d">
        <span className="l">부채(대출)</span>
        <span className="v">{cur == null ? "미입력" : `${cur.toLocaleString(undefined, { maximumFractionDigits: 2 })}억`}</span>
        {!open && <button className="tbtn" onClick={start}>{cur == null ? "입력" : "수정"}</button>}
      </div>
      {open && (
        <div className="ed">
          <input type="number" inputMode="decimal" min="0" step="0.01" value={val} placeholder="억 단위 (예: 1.8)"
            onChange={(e) => setVal(e.target.value)} aria-label="부채 금액(억 단위)" />
          <button className="tbtn" onClick={save}>저장</button>
          <button className="tbtn ghost" onClick={() => { setOpen(false); setMsg(""); }}>취소</button>
          {cur != null && <button className="tbtn ghost" onClick={() => { setDebtUk(trader, null); setCur(null); setOpen(false); }}>지우기</button>}
        </div>
      )}
      {msg && <div className="err" role="alert">{msg}</div>}
      <div className="hint-d">순자산(총자산 − 부채) 계산에만 씁니다. 총자산·전일대비 곡선은 그대로입니다.</div>
      <style jsx>{`
        .debt { margin-top: 8px; }
        .row-d { display: flex; align-items: center; gap: 8px; }
        .l { flex: 1; font-size: var(--fs-3); color: var(--color-ink); }
        .v { font-size: var(--fs-2); color: var(--color-ink-2); font-variant-numeric: tabular-nums; }
        .ed { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
        .ed input { flex: 1; min-width: 120px; padding: 8px 10px; border: 1px solid var(--color-line); border-radius: var(--radius-sm); background: var(--color-card); color: var(--color-ink); font: inherit; }
        .tbtn { border: 1px solid var(--color-line); background: var(--color-card); color: var(--color-primary); border-radius: var(--radius-sm); padding: 6px 10px; font: inherit; font-size: var(--fs-2); font-weight: 700; cursor: pointer; }
        .tbtn.ghost { color: var(--color-ink-3); }
        .err { margin-top: 6px; font-size: var(--fs-1); color: var(--color-danger); }
        .hint-d { margin-top: 4px; font-size: var(--fs-1); color: var(--color-ink-3); }
      `}</style>
    </div>
  );
}
