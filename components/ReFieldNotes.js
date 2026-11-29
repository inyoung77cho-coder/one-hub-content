// [S52] 구독자 부동산 화면 — 내 단지의 '한곳지기 현장 메모' 읽기 전용 타임라인.
//   ★각 줄에 날짜 · 한곳지기 현장 메모 · 미확정을 반드시 함께 보인다(fieldNoteStamp).
//   ★실거래선과 시각적으로 분리한다(점선 테두리·다른 바탕·"실거래 아님" 안내) — lib/reAsking.js 와 같은 원칙.
//   ★추세 참고용 — getLedger() 자산 평가에 넣지 않는다.
//   ★서버(:5002 새 엔드포인트)가 없거나(404) 실패하거나 기록이 없으면 아무것도 그리지 않는다(에러·빈 테두리 없음).
//   단지 이름은 운영자가 입력한 이름과 '같은 문자열'일 때만 연결된다(서버가 단지명 일치 조회).
import { useEffect, useState } from "react";
import { tagLabel, fieldNoteStamp, listFieldNotes } from "../lib/reFieldNotes";

const SHOW = 5;

export default function ReFieldNotes({ complexes = [] }) {
  const [groups, setGroups] = useState(null); // [{ complex, items }]
  const [open, setOpen] = useState({});
  const key = complexes.join("|");

  useEffect(() => {
    let alive = true;
    const names = key ? key.split("|") : [];
    if (!names.length) { setGroups(null); return; }
    Promise.all(names.map(async (cx) => ({ complex: cx, r: await listFieldNotes(cx) })))
      .then((rs) => { if (alive) setGroups(rs.filter((x) => x.r.ok && x.r.items.length).map((x) => ({ complex: x.complex, items: x.r.items }))); })
      .catch(() => { if (alive) setGroups(null); });
    return () => { alive = false; };
  }, [key]);

  if (!groups || !groups.length) return null;

  return (
    <section className="rfn" aria-label="한곳지기 현장 메모">
      <div className="rfn-h">
        <span className="rfn-t">📋 한곳지기 현장 메모</span>
        <span className="rfn-badge">미확정</span>
      </div>
      <p className="rfn-lead">실거래가 아닌 <b>현장 관찰 기록</b>입니다. 추세 참고용이며 시세·자산 평가에 넣지 않습니다.</p>
      {groups.map((g) => {
        const all = open[g.complex];
        const list = all ? g.items : g.items.slice(0, SHOW);
        return (
          <div key={g.complex} className="rfn-g">
            {groups.length > 1 && <div className="rfn-cx">🏠 {g.complex}</div>}
            <ul className="rfn-tl">
              {list.map((x) => (
                <li key={x.id}>
                  <div className="rfn-stamp">{fieldNoteStamp(x.observed_at)}</div>
                  <div className="rfn-note"><span className="rfn-tag">{tagLabel(x.tag)}</span>{x.area ? `${x.area}㎡ · ` : ""}{x.note}</div>
                </li>
              ))}
            </ul>
            {g.items.length > SHOW && (
              <button type="button" className="rfn-more" onClick={() => setOpen((o) => ({ ...o, [g.complex]: !all }))}>
                {all ? "접기" : `이전 기록 ${g.items.length - SHOW}건 더 보기`}
              </button>
            )}
          </div>
        );
      })}
      <style jsx>{`
        .rfn { background: var(--color-card-soft); border: 1.5px dashed var(--color-line); border-radius: var(--radius-card, 16px); padding: 12px 14px; margin: 0 0 12px; }
        .rfn-h { display: flex; align-items: center; gap: 8px; }
        .rfn-t { font-size: var(--fs-4); font-weight: 800; color: var(--color-ink); }
        .rfn-badge { font-size: var(--fs-1); font-weight: 800; color: var(--color-warning-ink); background: var(--color-warning-soft); border-radius: 999px; padding: 1px 8px; }
        .rfn-lead { margin: 4px 0 8px; font-size: var(--fs-1); color: var(--color-ink-2); line-height: 1.5; }
        .rfn-lead b { color: var(--color-ink); }
        .rfn-g + .rfn-g { border-top: 1px solid var(--color-line); margin-top: 8px; padding-top: 8px; }
        .rfn-cx { font-size: var(--fs-2); font-weight: 800; color: var(--color-ink); margin-bottom: 4px; }
        .rfn-tl { list-style: none; margin: 0; padding: 0; }
        .rfn-tl li { padding: 6px 0; }
        .rfn-tl li + li { border-top: 1px solid var(--color-line); }
        .rfn-stamp { font-size: var(--fs-1); font-weight: 700; color: var(--color-ink-2); }
        .rfn-note { font-size: var(--fs-3); color: var(--color-ink); line-height: 1.5; margin-top: 1px; overflow-wrap: anywhere; }
        .rfn-tag { display: inline-block; font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-2); border: 1px solid var(--color-line); border-radius: 6px; padding: 0 6px; margin-right: 6px; background: var(--color-card); }
        .rfn-more { margin-top: 4px; font: inherit; font-size: var(--fs-1); font-weight: 700; color: var(--color-primary); background: none; border: none; padding: 2px 0; cursor: pointer; }
        .rfn-more:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
      `}</style>
    </section>
  );
}
