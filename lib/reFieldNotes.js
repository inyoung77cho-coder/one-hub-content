// [S52] 부동산 현장 메모 — :5002 re_field_notes(append-only) 클라 헬퍼.
//   ★태그 코드 ↔ 화면 이름 매핑은 여기 한 곳에만 둔다(서버·DB 는 영문 코드만 저장).
//   ★책임 문구(날짜·한곳지기 현장 메모·미확정)는 앱이 붙인다 — S47 SpotOpPanel 의 spotStamp 와 같은 문구.
//   ★현장 메모는 추세 참고용 관찰 기록이다. lib/ledger.js getLedger() 자산 평가에 절대 넣지 않는다.
//   ★리포트 요점(onehub_re_report_notes, 운영자 전용)을 여기에 넣지 않는다 — 공용이 되면 발행처 자료 재배포가 된다.
//   ★수정·삭제 API 는 없다. '숨기기'(void)만 있다 — 기록은 서버에 남는다. 화면에 "삭제"라고 쓰지 않는다.
//   ★백엔드가 아직 없거나(404) 실패하면 조용히 빈 결과 — 지어내지 않는다(배포 순서상 실제로 일어난다).
import { SPOT_BY, spotStamp } from "../components/input/SpotOpPanel";

export const FIELD_NOTE_TAGS = [
  { code: "price", label: "호가" },
  { code: "supply", label: "매물 수" },
  { code: "jeonse", label: "전세" },
  { code: "rebuild", label: "재건축" },
  { code: "other", label: "기타" },
];
const TAG_LABEL = Object.fromEntries(FIELD_NOTE_TAGS.map((t) => [t.code, t.label]));
export const tagLabel = (code) => TAG_LABEL[code] || "기타";
export const NOTE_MAX = 500;
export const FIELD_NOTE_BY = SPOT_BY;            // "한곳지기 현장 메모"
export const fieldNoteStamp = (observedAt) => spotStamp(observedAt); // "YYYY-MM-DD 확인 · 한곳지기 현장 메모 · 미확정"

// 관찰일 = 오늘(KST). 과거 날짜 입력은 이번 범위가 아니다.
export function todayKst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// 목록 — 실패하면 { ok:false } (호출측이 조용히 숨긴다)
export async function listFieldNotes(complex) {
  try {
    const q = complex ? `?complex=${encodeURIComponent(complex)}` : "";
    const r = await fetch(`/api/input/re-notes${q}`);
    if (!r.ok) return { ok: false, status: r.status };
    const d = await r.json();
    if (!d || d.ok !== true || !Array.isArray(d.items)) return { ok: false, status: r.status };
    return { ok: true, items: d.items };
  } catch { return { ok: false, status: 0 }; }
}

// 기록(운영자) — 서버가 created_at·author 를 채운다. 여기서 보내지 않는다.
export async function addFieldNote({ complex, area, tag, note }) {
  try {
    const r = await fetch(`/api/input/re-notes`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ complex, area: area || null, tag, note, observed_at: todayKst() }),
    });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && d.ok === true, status: r.status, item: d.item, error: d.detail || d.error };
  } catch { return { ok: false, status: 0 }; }
}

// 숨기기(운영자) — voided_at 만 설정. 기록은 남는다.
export async function voidFieldNote(id) {
  try {
    const r = await fetch(`/api/input/re-notes-void`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
    });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && d.ok === true, status: r.status };
  } catch { return { ok: false, status: 0 }; }
}
