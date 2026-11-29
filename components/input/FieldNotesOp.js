// [S52] 운영자 현장 메모 입력 + 쌓인 기록 — /pwa/operator '현장 메모' 탭(S47 시안 그대로).
//   단지(최근 단지 기본) · 무엇을 봤나(태그 5) · 관찰 내용 · [기록] · 앱이 붙이는 문구 미리보기 · 타임라인(최신 위) · 숨기기.
//   ★append-only — 수정 UI 없음. 오타는 새 기록으로. '삭제'가 아니라 '숨기기'(서버에 남는다).
//   ★쓰기·숨김은 서버(프록시 S47-1 + :5002 X-Operator-Key)가 운영자만 허용한다. 화면 숨김에 의존하지 않는다.
//   ★기존 신고가 입력(SpotOpPanel·/api/re/spot)과 공존한다 — 저장소가 다르다(re_field_notes vs spot_price).
import { useCallback, useEffect, useState } from "react";
import { FIELD_NOTE_TAGS, NOTE_MAX, FIELD_NOTE_BY, tagLabel, fieldNoteStamp, todayKst, listFieldNotes, addFieldNote, voidFieldNote } from "../../lib/reFieldNotes";

export default function FieldNotesOp() {
  const [items, setItems] = useState(null);     // null=불러오는 중 | [] | [...]
  const [down, setDown] = useState(false);      // 서버(:5002 새 엔드포인트) 미배포·실패
  const [complex, setComplex] = useState("");
  const [area, setArea] = useState("");
  const [tag, setTag] = useState("price");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmId, setConfirmId] = useState(null);

  const load = useCallback(async () => {
    const r = await listFieldNotes(null);
    if (!r.ok) { setDown(true); setItems([]); return; }
    setDown(false); setItems(r.items);
    // 최근 단지 기본 선택 — 비어 있을 때만 채운다(입력 중인 값은 덮지 않는다)
    setComplex((cur) => cur || (r.items[0] && r.items[0].complex) || "");
  }, []);
  useEffect(() => { load(); }, [load]);

  const recent = Array.from(new Set((items || []).map((x) => x.complex))).slice(0, 6);

  const save = async () => {
    const cx = complex.trim(), nt = note.trim();
    if (!cx || !nt) { setMsg("단지와 관찰 내용을 입력하세요"); return; }
    setBusy(true); setMsg("");
    const r = await addFieldNote({ complex: cx, area: area.trim(), tag, note: nt });
    setBusy(false);
    // ★다시 불러오지 않는다 — 서비스워커가 /api GET 을 stale-while-revalidate 로 캐시해(sw.js, 수정 금지) 방금 쓴 기록이 빠진
    //   옛 목록이 온다. 서버가 돌려준 item 을 바로 목록에 넣는다(목록 정렬 = 관찰일 내림차순, 같은 날은 최신 id 위).
    if (r.ok) {
      setNote(""); setMsg("기록했습니다");
      if (r.item) setItems((prev) => [r.item, ...(prev || []).filter((x) => x.id !== r.item.id)].sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at)) || b.id - a.id));
    }
    else if (r.status === 403) setMsg("운영자만 기록할 수 있습니다");
    else if (r.status === 404 || r.status === 502 || r.status === 0) setMsg("현장 메모 서버가 아직 준비되지 않았습니다(백엔드 배포 전)");
    else setMsg(`기록하지 못했습니다${r.error ? ` — ${r.error}` : ""}`);
  };

  const hide = async (id) => {
    setConfirmId(null);
    const r = await voidFieldNote(id);
    setMsg(r.ok ? "숨겼습니다 — 구독자 화면에서 빠지고 기록은 서버에 남습니다" : "숨기지 못했습니다");
    if (r.ok) setItems((prev) => (prev || []).filter((x) => x.id !== id)); // 다시 불러오지 않는다(위와 같은 이유)
  };

  return (
    <section>
      <div className="sh"><b>새 메모</b><span className="scope pub">👁 구독자에게 보임</span></div>
      <div className="box pub">
        <label className="fl">단지
          <input value={complex} onChange={(e) => setComplex(e.target.value)} placeholder="예: 시범삼성" list="fn-recent" maxLength={60} />
          <datalist id="fn-recent">{recent.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="fl">평형(선택)
          <input value={area} onChange={(e) => setArea(e.target.value)} placeholder="예: 84" maxLength={12} inputMode="decimal" />
        </label>
        <div className="fl" role="group" aria-label="무엇을 봤나">무엇을 봤나
          <div className="chips">
            {FIELD_NOTE_TAGS.map((t) => (
              <button key={t.code} type="button" className={`chip${tag === t.code ? " on" : ""}`} aria-pressed={tag === t.code} onClick={() => setTag(t.code)}>{t.label}</button>
            ))}
          </div>
        </div>
        <label className="fl">관찰 내용
          <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))} rows={3} placeholder="예: 84㎡ 호가 2건 내려감. 급매 아님" />
          <span className="cnt">{note.length}/{NOTE_MAX}</span>
        </label>
        <button type="button" className="btn" onClick={save} disabled={busy}>{busy ? "기록 중…" : "기록"}</button>
        <div className="auto">앱이 자동으로 붙입니다 —<br /><b>{fieldNoteStamp(todayKst())}</b></div>
        {msg && <p className="msg" role="status">{msg}</p>}
      </div>

      <div className="sh"><b>쌓인 기록</b><span className="scope priv">수정 불가 · 추가만</span></div>
      {down ? (
        <p className="sub">현장 메모 서버가 아직 준비되지 않았습니다(:5002 배포 전). 배포되면 여기에 쌓입니다.</p>
      ) : items === null ? (
        <p className="sub">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="sub">아직 기록이 없습니다.</p>
      ) : (
        <ul className="tl">
          {items.map((x) => (
            <li key={x.id} className="ev">
              <div className="d">{x.observed_at} · {x.complex}{x.area ? ` ${x.area}㎡` : ""}</div>
              <div className="t">{x.note}</div>
              <div className="m">
                {tagLabel(x.tag)} · {FIELD_NOTE_BY.replace(" 현장 메모", "")}
                {confirmId === x.id ? (
                  <span className="cf">
                    구독자 화면에서 숨길까요? 기록은 남습니다.
                    <button type="button" className="lnk warn" onClick={() => hide(x.id)}>숨기기</button>
                    <button type="button" className="lnk" onClick={() => setConfirmId(null)}>취소</button>
                  </span>
                ) : (
                  <button type="button" className="lnk" onClick={() => setConfirmId(x.id)}>숨기기</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="dnote">덮어쓰지 않습니다. 이 시계열이 곧 추세입니다 — 고칠 내용은 새 기록으로 남겨 주세요.</p>

      <style jsx>{`
        .sh { display: flex; align-items: center; gap: 7px; margin: 4px 0 7px; flex-wrap: wrap; }
        .sh b { font-size: var(--fs-4); font-weight: 900; }
        .scope { font-size: var(--fs-1); font-weight: 800; padding: 2px 7px; border-radius: 6px; }
        .scope.pub { background: var(--color-primary-soft); color: var(--color-primary); }
        .scope.priv { background: var(--color-card-soft); color: var(--color-ink-2); border: 1px solid var(--color-line); }
        .box { background: var(--color-card); border: 1.5px solid var(--color-primary); border-radius: var(--radius-lg, 14px); padding: 13px 14px; margin-bottom: 12px; }
        .fl { display: block; font-size: var(--fs-1); font-weight: 700; color: var(--color-ink-2); margin-bottom: 9px; position: relative; }
        .fl input, .fl textarea { display: block; width: 100%; box-sizing: border-box; margin-top: 4px; padding: 9px 11px; border: 1px solid var(--color-line); border-radius: 10px; font-size: 15px; font-family: inherit; background: var(--color-card-soft); color: var(--color-ink); resize: vertical; }
        .cnt { position: absolute; right: 8px; bottom: 6px; font-size: 10px; color: var(--color-ink-2); font-weight: 600; }
        .chips { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 5px; }
        .chip { font: inherit; font-size: var(--fs-2); font-weight: 700; padding: 6px 11px; border-radius: 20px; background: var(--color-card-soft); border: 1px solid var(--color-line); color: var(--color-ink-2); cursor: pointer; }
        .chip.on { background: var(--color-primary); border-color: var(--color-primary); color: var(--color-on-primary, #fff); }
        .chip:focus-visible, .btn:focus-visible, .lnk:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
        .btn { display: block; width: 100%; background: var(--color-primary); color: var(--color-on-primary, #fff); font: inherit; font-size: var(--fs-4); font-weight: 800; border: 0; border-radius: 12px; padding: 12px; cursor: pointer; }
        .btn:disabled { opacity: .6; }
        .auto { font-size: var(--fs-1); color: var(--color-ink-2); margin-top: 7px; line-height: 1.5; background: var(--color-card-soft); border-radius: 8px; padding: 7px 9px; }
        .auto b { color: var(--color-ink); }
        .msg { font-size: var(--fs-2); color: var(--color-ink); margin: 8px 0 0; }
        .sub { font-size: var(--fs-2); color: var(--color-ink-2); margin: 4px 0 10px; line-height: 1.5; }
        .tl { list-style: none; margin: 6px 0 0; padding: 0 0 0 16px; position: relative; }
        .tl::before { content: ""; position: absolute; left: 4px; top: 6px; bottom: 6px; width: 2px; background: var(--color-line); }
        .ev { position: relative; margin-bottom: 11px; }
        .ev::before { content: ""; position: absolute; left: -15px; top: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--color-primary); border: 2px solid var(--color-bg); }
        .d { font-size: var(--fs-1); font-weight: 800; color: var(--color-ink-2); }
        .t { font-size: var(--fs-3); margin-top: 1px; line-height: 1.5; overflow-wrap: anywhere; color: var(--color-ink); }
        .m { font-size: var(--fs-1); color: var(--color-ink-2); margin-top: 2px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .lnk { font: inherit; font-size: var(--fs-1); font-weight: 700; color: var(--color-ink-2); background: none; border: 1px solid var(--color-line); border-radius: 6px; padding: 1px 7px; cursor: pointer; }
        .lnk.warn { color: var(--color-warning-ink); border-color: var(--color-warning); }
        .cf { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; color: var(--color-ink); }
        .dnote { font-size: var(--fs-1); color: var(--color-ink-2); margin: 6px 0 14px; line-height: 1.55; }
      `}</style>
    </section>
  );
}
