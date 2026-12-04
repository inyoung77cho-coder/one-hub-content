// [C8/board-admin 목록화] 관리 목록의 순수 로직 — 필터·날짜 범위·페이지·일괄 실행.
//   pages/pwa/board-admin.js 가 쓴다. 화면 없이 node 로 단위 확인할 수 있게 React 와 분리했다
//   (scripts/boardAdminList.test.mjs).
//   ★정리는 status=hidden(내리기)로 한다 — 엔진(onehub-news)에 삭제 API 가 없고, 삭제는 대표님 결정(12-04 지침 §G-③).

export const PAGE_SIZE = 25;

// 뉴스 보기 필터. draft 는 엔진 ?status=draft 별도 목록을 쓰고(최근 150건 창 밖 초안도 포함),
//   나머지는 최근 목록(news)에서 status 로 거른다.
export const NEWS_VIEWS = [
  ["all", "전체"],
  ["draft", "초안만"],
  ["published", "게시됨"],
  ["hidden", "내림"],
];

// 엔진 created_at(UTC ISO) → 한국 날짜 "YYYY-MM-DD". 해석 못 하면 문자열 앞 10자(그것도 없으면 "").
//   날짜 범위 필터와 카드 표시가 같은 기준(KST)을 쓰게 한 곳에 둔다.
export function kstDate(iso) {
  const s = String(iso || "");
  if (!s) return "";
  // 시간대 표기가 없으면 엔진 관례(UTC)로 본다.
  const hasTz = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  const t = Date.parse(hasTz || s.length <= 10 ? s : s + "Z");
  if (!Number.isFinite(t)) return s.slice(0, 10);
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// "MM-DD HH:mm"(KST) — 요약 카드용. 해석 실패 시 원문 앞 16자.
export function kstShort(iso) {
  const s = String(iso || "");
  if (!s) return "";
  const hasTz = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  const t = Date.parse(hasTz || s.length <= 10 ? s : s + "Z");
  if (!Number.isFinite(t)) return s.slice(0, 16).replace("T", " ");
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ");
}

// 날짜 범위(포함). from/to 는 "YYYY-MM-DD" 또는 빈 값(제한 없음). 날짜를 모르는 항목은
//   범위가 지정되면 뺀다(모르는 날짜를 범위 안이라고 단정하지 않는다).
export function inDateRange(iso, from, to) {
  if (!from && !to) return true;
  const d = kstDate(iso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

// 보기 + 날짜 범위로 거른다. drafts 가 배열이 아니면(불러오는 중/실패) null 을 돌려
//   화면이 '0건'이 아니라 로딩/실패를 그리게 한다.
export function filterNews({ news, drafts, view, from, to, dateKey = "created_at" }) {
  let src;
  if (view === "draft") src = Array.isArray(drafts) ? drafts : null;
  else src = Array.isArray(news) ? news : null;
  if (!src) return null;
  if (view === "published" || view === "hidden") src = src.filter((it) => (it.status || "published") === view);
  return src.filter((it) => inDateRange(it[dateKey], from, to));
}

// 페이지 자르기. page 는 1부터, 범위를 벗어나면 끝 쪽으로 맞춘다.
export function paginate(items, page, size = PAGE_SIZE) {
  const list = Array.isArray(items) ? items : [];
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, Math.floor(Number(page) || 1)), pages);
  return { page: p, pages, total: list.length, items: list.slice((p - 1) * size, p * size) };
}

// 일괄 대상 — 선택된 id 중 현재 목록에 있고, 바꿀 필요가 있는(이미 그 상태가 아닌) 것만.
export function bulkTargets(items, selectedIds, nextStatus) {
  const sel = new Set(selectedIds || []);
  return (Array.isArray(items) ? items : [])
    .filter((it) => sel.has(it.id) && (it.status || "published") !== nextStatus)
    .map((it) => it.id);
}

// 순차 실행 — 엔진에 일괄 상태 변경 API 가 없어서 개별 POST 를 하나씩 보낸다(동시 폭주 없이).
//   fn(id) 는 { ok, error } 를 돌려준다(throw 해도 실패로 센다). 한 건 실패가 나머지를 막지 않는다.
export async function runSequential(ids, fn, onProgress) {
  const ok = [];
  const failed = [];
  const list = Array.isArray(ids) ? ids : [];
  for (let i = 0; i < list.length; i++) {
    const id = list[i];
    try {
      const r = await fn(id);
      if (r && r.ok) ok.push(id);
      else failed.push({ id, error: (r && r.error) || "실패" });
    } catch (e) {
      failed.push({ id, error: String((e && e.message) || e) });
    }
    if (onProgress) onProgress(i + 1, list.length);
  }
  return { ok, failed };
}

// 일괄 삭제는 기본 비활성 — 대표님이 무엇을 지울지 정하기 전까지 꺼 둔다(지침 §G-③).
//   엔진(onehub-news)에도 삭제 API 가 없다. 켜려면 엔진 API 와 확인 다이얼로그를 함께 만든 뒤 바꾼다.
export const BULK_DELETE_ENABLED = false;
