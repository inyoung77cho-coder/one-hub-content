// [B6/버니] 운영자 화면 '버니' 탭의 집계 — 순수 함수(읽기만). 기기 안 기록만 쓰고 서버로 보내지 않는다.
//   ★횟수만 — 금액 추정 없음 · 비율(%) 없음 · 적중률·점수·배지 없음(B4 의 선).
//   ★대화 본문·설명 문장 본문을 읽지도 보여주지도 않는다(카운터에는 본문이 없다).
//   ★피드백은 '도움이 됐나'(👍/👎)이지 '맞았나'가 아니다. 집계는 운영자에게만.
import { flowVote } from "./bunnyHome";

export const USAGE_DAYS = 30;
// KST 날짜 — assetExplain.kstDay·buddyStore.todayKst 와 같은 기준(자정 초기화)
export const kstDate = (ms = Date.now()) => new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
const keepFrom = (now) => kstDate(now - (USAGE_DAYS - 1) * 86400000);

// 오늘 — { explain, chat, flow } (없으면 0)
export function usageToday({ explain = {}, chat = {}, flow = {} }, now = Date.now()) {
  const d = kstDate(now);
  return { explain: Number(explain[d]) || 0, chat: Number(chat[d]) || 0, flow: Number(flow[d]) || 0 };
}

// 최근 30일 — 하나라도 호출이 있는 날만, 최신 순 [{ date, explain, chat, flow }]. 30일 밖 날짜는 버린다(보관 연장 없음).
export function usageRows({ explain = {}, chat = {}, flow = {} }, now = Date.now()) {
  const from = keepFrom(now), to = kstDate(now);
  const dates = new Set([...Object.keys(explain), ...Object.keys(chat), ...Object.keys(flow)]);
  return [...dates].filter((d) => d >= from && d <= to).sort().reverse()
    .map((date) => ({ date, explain: Number(explain[date]) || 0, chat: Number(chat[date]) || 0, flow: Number(flow[date]) || 0 }))
    .filter((r) => r.explain + r.chat + r.flow > 0);
}

// 버니가 말한 것 — 결과가 있는 날만(기록 없는 날은 건너뜀), 최신 순.
//   [{ date, quiet, titles: [{ title, vote }] }] — vote 는 그 건의 👍/👎(없으면 null)
export function saidDays(days, now = Date.now()) {
  const from = keepFrom(now);
  return (Array.isArray(days) ? days : [])
    .filter((d) => d && d.result && typeof d.date === "string" && d.date >= from)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((d) => {
      const topics = Array.isArray(d.result.topics) ? d.result.topics : [];
      return {
        date: d.date,
        quiet: !!d.result.quiet || topics.length === 0,
        titles: topics.map((t, i) => ({ title: String(t?.title || ""), vote: flowVote(d.feedback, t, i) })),
      };
    });
}

// 피드백 — 분모 = 최근 30일 결과에 실제로 있던 흐름 건수(전체), 평가한 건 = 그 중 👍/👎 가 붙은 건.
//   제목이 바뀐(같은 날 다시 정리해 다른 흐름이 된) 옛 표는 flowVote 가 무시하므로 세지 않는다.
export function feedbackSummary(days, now = Date.now()) {
  let up = 0, down = 0, total = 0;
  const downs = [];
  saidDays(days, now).forEach((d) => d.titles.forEach((t) => {
    total += 1;
    if (t.vote === "up") up += 1;
    else if (t.vote === "down") { down += 1; downs.push({ date: d.date, title: t.title }); }
  }));
  return { up, down, rated: up + down, total, downs };
}
