// [C8/board-admin 목록화] 단위 테스트 — lib/boardAdminList.js (고정 데이터, 네트워크 호출 없음)
// 실행: node scripts/boardAdminList.test.mjs
import {
  PAGE_SIZE, kstDate, kstShort, inDateRange, filterNews, paginate, bulkTargets, runSequential, BULK_DELETE_ENABLED,
} from "../lib/boardAdminList.js";

let P = 0, F = 0;
const chk = (n, c, x) => { console.log((c ? "PASS " : "FAIL ") + n + (c || x === undefined ? "" : "  → " + JSON.stringify(x))); c ? P++ : F++; };

// 고정 데이터: 뉴스 150건(최근순) — 그중 94건 draft, 46건 published, 10건 hidden. 날짜는 11-05 ~ 12-04 UTC.
const news = Array.from({ length: 150 }, (_, i) => {
  const id = 1000 - i;
  const day = 4 - Math.floor(i / 5); // 하루 5건
  const d = new Date(Date.UTC(2026, 11, day, 3, 0, 0)); // 12-04 03:00Z 부터 거꾸로
  return { id, headline: `뉴스 ${id}`, category: "markets",
    status: i < 94 ? "draft" : i < 140 ? "published" : "hidden",
    created_at: d.toISOString() };
});
const drafts = news.filter((n) => n.status === "draft");

// 1) 페이지네이션 25건 — 150건 → 6페이지
const pg1 = paginate(news, 1);
chk("PAGE_SIZE = 25", PAGE_SIZE === 25);
chk("150건 → 6페이지", pg1.pages === 6 && pg1.total === 150, pg1.pages);
chk("1페이지 25건", pg1.items.length === 25);
chk("6페이지 25건·마지막 id", paginate(news, 6).items.length === 25 && paginate(news, 6).items[24].id === 851);
chk("범위 밖 페이지 99 → 6 으로 맞춤", paginate(news, 99).page === 6);
chk("0/NaN 페이지 → 1", paginate(news, 0).page === 1 && paginate(news, "x").page === 1);
chk("빈 목록 → 1페이지·0건", paginate([], 1).pages === 1 && paginate([], 1).items.length === 0);
chk("94건 → 4페이지(마지막 19건)", paginate(drafts, 4).pages === 4 && paginate(drafts, 4).items.length === 19);

// 2) 보기 필터
chk("전체 150", filterNews({ news, drafts, view: "all" }).length === 150);
chk("초안만 = drafts 목록 94", filterNews({ news, drafts, view: "draft" }).length === 94);
chk("게시됨 46", filterNews({ news, drafts, view: "published" }).length === 46);
chk("내림 10", filterNews({ news, drafts, view: "hidden" }).length === 10);
chk("status 없음은 published 로 취급", filterNews({ news: [{ id: 1 }], drafts, view: "published" }).length === 1);
// 초안 목록이 실패/로딩이면 0건으로 바꾸지 않고 null
chk("초안 로딩중(null) → null", filterNews({ news, drafts: null, view: "draft" }) === null);
chk("초안 실패({error}) → null", filterNews({ news, drafts: { error: "x" }, view: "draft" }) === null);
chk("뉴스 로딩중 → null", filterNews({ news: null, drafts, view: "all" }) === null);

// 3) 날짜(KST) — 12-04 03:00Z = 12-04 12:00 KST, 15:30Z = 다음날 00:30 KST
chk("kstDate UTC 오전 → 같은 날", kstDate("2026-12-04T03:00:00Z") === "2026-12-04");
chk("kstDate UTC 15:30 → 다음날", kstDate("2026-12-03T15:30:00+00:00") === "2026-12-04");
chk("kstDate 시간대 없는 값은 UTC 로 본다", kstDate("2026-12-03T15:30:00") === "2026-12-04");
chk("kstDate 빈 값 → ''", kstDate("") === "" && kstDate(null) === "");
chk("kstDate 해석 불가 → 앞 10자", kstDate("not-a-date-x") === "not-a-date");
chk("kstShort", kstShort("2026-12-04T03:05:00Z") === "12-04 12:05");
chk("범위 없음 → 통과", inDateRange("", "", ""));
chk("범위 있고 날짜 모름 → 제외(단정 안 함)", !inDateRange("", "2026-12-01", ""));
chk("from 포함", inDateRange("2026-12-01T03:00:00Z", "2026-12-01", "2026-12-01"));
chk("to 초과 제외", !inDateRange("2026-12-02T03:00:00Z", "", "2026-12-01"));
const last3 = filterNews({ news, drafts, view: "all", from: "2026-12-02", to: "2026-12-04" });
chk("12-02~12-04 → 15건", last3.length === 15, last3.length);
chk("초안만 + 날짜 범위 결합", filterNews({ news, drafts, view: "draft", from: "2026-12-04", to: "2026-12-04" }).length === 5);
chk("from > to → 0건", filterNews({ news, drafts, view: "all", from: "2026-12-04", to: "2026-12-01" }).length === 0);

// 4) 일괄 대상 — 이미 그 상태인 건 빼고, 목록에 없는 선택 id 는 빼고
const firstTenDrafts = drafts.slice(0, 10).map((d) => d.id);
chk("초안 10건 → 게시 대상 10", bulkTargets(drafts, firstTenDrafts, "published").length === 10);
chk("게시된 것 섞이면 게시 대상에서 제외", bulkTargets(news, [...firstTenDrafts, 906], "published").length === 10);
chk("내리기 대상에 draft 포함(정리 = hidden)", bulkTargets(news, firstTenDrafts, "hidden").length === 10);
chk("이미 hidden 은 내리기 대상 제외", bulkTargets(news, [851, 852], "hidden").length === 0);
chk("목록 밖 id 는 무시", bulkTargets(drafts, [1, 2, 3], "published").length === 0);

// 5) 순차 실행 — 가짜 fn(네트워크 없음). 순서 보장·동시 실행 없음·실패가 나머지를 막지 않음
const calls = []; let inflight = 0, maxInflight = 0; const prog = [];
const fake = async (id) => {
  inflight++; maxInflight = Math.max(maxInflight, inflight); calls.push(id);
  await new Promise((r) => setTimeout(r, 2));
  inflight--;
  if (id === firstTenDrafts[3]) return { ok: false, error: "뉴스엔진 500" };
  if (id === firstTenDrafts[7]) throw new Error("boom");
  return { ok: true };
};
const res = await runSequential(firstTenDrafts, fake, (d, t) => prog.push(`${d}/${t}`));
chk("10건 모두 호출(순서 유지)", JSON.stringify(calls) === JSON.stringify(firstTenDrafts));
chk("동시 실행 1건 이하(순차)", maxInflight === 1, maxInflight);
chk("성공 8 · 실패 2", res.ok.length === 8 && res.failed.length === 2, res);
chk("실패 사유 보존", res.failed[0].error === "뉴스엔진 500" && res.failed[1].error === "boom");
chk("진행 표시 1/10 … 10/10", prog[0] === "1/10" && prog[9] === "10/10" && prog.length === 10);
chk("빈 대상 → 호출 0", (await runSequential([], fake)).ok.length === 0);

// 6) 일괄 삭제 기본 비활성
chk("BULK_DELETE_ENABLED === false", BULK_DELETE_ENABLED === false);

console.log(`\n${P} PASS · ${F} FAIL`);
process.exit(F ? 1 : 0);
