// [S54/자산설명] 설명 레이어 — S50 "오늘 달라진 것"의 사실표를 LLM 이 한두 문장으로 '바꿔 쓰기'만 한다.
//   ★LLM 에게 원인을 추론시키지 않는다. 종목별 뉴스 소스가 없다 — 소스 없이 원인을 물으면 그럴듯한 거짓말이 나온다.
//     LLM 의 일 = 사실표(숫자·이름)를 재배열해 문장으로. "추가 조사 필요"가 많이 남는 것이 정상이다.
//   ★후검증(validateExplain)을 통과한 문장만 쓴다. 하나라도 걸리면 버리고 S50 의 숫자 표시만 남긴다(침묵이 기본값).
//   ★경로: 기존 /api/ops/buddy/chat(research:false — 웹 검색 없음·LLM 1회)을 재사용한다. 화이트리스트를 넓히지 않았고
//     :5005 엔진도 바꾸지 않았다. 엔진이 facts 를 자기 형식으로 걸러 분해 수치를 버리므로 사실표는 topic.fact(문자열)로 보낸다.
//     /buddy/daily 는 쓰지 않는다 — 뉴스·웹 검색을 붙여 '흐름'을 만드는 작업이라 원인 추론 금지와 맞지 않는다.
//   ★운영자만(S54-A). /api/ops 는 ADMIN_ONLY_API — 구독자 경로를 만들지 않는다.
//   ★하루 1회(기기별): 당일 캐시 onehub_asset_explain 에 시도를 먼저 기록하고 부른다 → 같은 날 다시 부르지 않는다
//     (실패·버림·화면 닫힘도 그날은 문장 없이). SYNC_KEYS 미등록(파생값).
//   ★호출 횟수: onehub_asset_explain_calls = { "YYYY-MM-DD": n } (본문 없음 · 최근 30일). 운영자 화면이 읽는다.
//   ★사실표에 보유 수량·평단·계좌·과거 추세를 넣지 않는다. 그날의 분해 숫자와 이름만.
//   ★LLM 본문을 콘솔·서버 로그에 남기지 않는다. 캐시에 저장하는 것은 후검증을 통과한 문장뿐(기기 안).

export const EXPLAIN_CACHE_KEY = "onehub_asset_explain";
export const EXPLAIN_COUNT_KEY = "onehub_asset_explain_calls";
export const EXPLAIN_MAX_CHARS = 120;
export const EXPLAIN_MAX_SENTENCES = 2;

// [S54/자산설명] 금지어 — 한 곳에만 둔다. 늘어날 것이다(걸린 사례를 보고 추가).
export const EXPLAIN_BANNED = {
  // 인과·전망(원인을 말하거나 앞날을 말하는 표현)
  causal: ["때문", "우려", "영향으로", "영향을", "영향이", "전망", "예상", "덕분", "탓", "여파", "기대감", "불안감", "호재", "악재",
    "원인", "이유로", "이유는", "로 인해", "으로 인해", "인한", "할 것", "될 것", "것으로 보", "가능성", "반등", "조정을 받", "차익실현", "실적"],
  // 조언(행동을 권하는 표현)
  advice: ["하세요", "하십시오", "권장", "권합니다", "검토", "매수", "매도", "사세요", "파세요", "추천", "해야", "줄이", "늘리", "비중을", "리밸런싱", "손절", "익절"],
  // 사실표 밖에서 들어오기 쉬운 고유명사(지수·회사·기관·인물). 사실표에 그 이름이 있으면 허용한다.
  entities: ["코스피", "코스닥", "나스닥", "다우", "S&P", "에스앤피", "필라델피아", "반도체지수", "연준", "Fed", "FOMC", "한은", "한국은행",
    "엔비디아", "애플", "마이크로소프트", "테슬라", "마이크론", "인텔", "AMD", "TSMC", "ASML", "브로드컴", "팔란티어",
    "삼성전자", "SK하이닉스", "하이닉스", "LG", "현대차", "파월", "트럼프", "바이든", "옐런", "중국", "일본", "미국채", "국채", "금리", "유가", "달러인덱스"],
};

// [S54/자산설명] 금지어 검사 전에 지우는 허용 구절 — "원인을 모른다"는 정직한 말은 통과시킨다(원인 단정은 계속 막힌다).
export const EXPLAIN_ALLOWED_PHRASES = ["원인 미확인", "원인은 확인하지 못", "원인을 확인하지 못", "원인은 아직 확인하지 못", "추가 조사 필요"];

// ── 숫자 표기 ────────────────────────────────────────────────────────────
const man = (won) => Math.round(Math.abs(Number(won) || 0) / 1e4);
const sgn = (x) => (x > 0 ? "+" : x < 0 ? "−" : "");
export const fmtManKo = (won) => { const m = man(won); return m === 0 ? (won ? `${sgn(won)}1만 미만` : "0만") : `${sgn(won)}${m.toLocaleString("ko-KR")}만`; };

// ── 사실표(숫자만 · 그날 것만) ─────────────────────────────────────────────
//   입력은 S50 표시 모델(buildSlotModel 결과)과 운용자산(억). 새로 계산하지 않는다(재배열·표기만).
//   넣는 것 : 운용자산(억) · 변화 합계 · 환율·시장(·종목 고유 합계) · 큰 줄(이름·금액·%p 또는 섹터 묶음 종목) · 기준일
//   빼는 것 : 보유 수량·평단·계좌·평가액·과거 추세·다른 사람 자료 · 분해 못 한(missing) 대상
export function buildExplainFacts(model, operatingUk) {
  if (!model || !model.big || !model.big.length) return null; // 고유·섹터가 기준을 넘지 않은 날 — 설명할 것이 없다
  const lines = [];
  const names = new Set(["환율", "시장", "섹터", "고유", "운용자산", "미국", "국내", "종가", "장중", "기준"]);
  lines.push(`운용자산 ${Number(operatingUk).toFixed(2)}억`);
  lines.push(`오늘 변화 합계 ${fmtManKo(model.total)}`);
  model.minor.forEach((x) => {
    const basis = x.basis ? ` (${x.basis})` : "";
    lines.push(`${x.label} ${fmtManKo(x.amt)}${basis} — 내가 할 일 없음`);
  });
  model.big.forEach((b) => {
    names.add(b.title.replace(/ (고유|섹터)$/, ""));
    const basis = b.basis ? ` (${b.basis})` : "";
    if (b.type === "own") {
      lines.push(`${b.title} ${fmtManKo(b.amt)}, ${sgn(b.pp)}${Math.abs(b.pp).toFixed(1)}%p${basis} — 원인 미확인(추가 조사 필요)`);
    } else {
      (b.members || []).forEach((t) => names.add(t));
      lines.push(`${b.title} ${fmtManKo(b.amt)}${basis} — 영향받은 보유 ${b.members.length}종목: ${b.members.join("·")}`);
    }
  });
  const text = lines.join("\n");
  return { text, names: [...names], allowedNumbers: allowedNumbersOf(text) };
}

// ── 반올림 표기 허용 규칙(문서화) ──────────────────────────────────────────
//   출력 속 숫자 하나하나가 아래 '허용 값' 중 하나와 같아야 한다(쉼표 무시, 부호 무시 — 문장은 "빠졌다/올랐다"로 방향을 말한다).
//   허용 값 = 사실표에 적힌 모든 숫자 그대로
//            + 만원 금액(… 만)의 10만·100만 단위 반올림(예: 616만 → 620, 600) — "약 600만원" 같은 어림 표기
//            + 억 금액의 소수 1자리·정수 반올림(예: 10.77억 → 10.8, 11)
//            + %p 값의 정수 반올림(예: 5.5%p → 6)
//   그 밖의 숫자(사실표에 없는 금액·비율·날짜·개수)는 모두 버린다. 한글 수사로 쓴 금액(예: 육백만, 천만)도 버린다.
export function allowedNumbersOf(text) {
  const out = new Set();
  const add = (v) => { if (Number.isFinite(v)) out.add(String(Math.round(Math.abs(v) * 1000) / 1000)); };
  const re = /(\d[\d,]*(?:\.\d+)?)(\s*(만|억|%p|%))?/g;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const v = Number(m[1].replace(/,/g, ""));
    add(v);
    if (m[3] === "만") { add(Math.round(v / 10) * 10); add(Math.round(v / 100) * 100); }
    if (m[3] === "억") { add(Math.round(v * 10) / 10); add(Math.round(v)); }
    if (m[3] === "%p" || m[3] === "%") add(Math.round(v));
  }
  return [...out];
}

// ── 후검증 — 출력을 믿지 않는다 ──────────────────────────────────────────
//   반환 { ok:true, text } | { ok:false, reason } — reason 은 코드만(본문을 남기지 않기 위해).
export function validateExplain(raw, facts) {
  if (!facts) return { ok: false, reason: "no_facts" };
  const text = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "empty" };
  // 길이·문장 수
  if (text.length > EXPLAIN_MAX_CHARS) return { ok: false, reason: "too_long" };
  const sentences = text.split(/(?<=[.!?。])\s+|\n+/).filter((s) => s.trim());
  if (sentences.length > EXPLAIN_MAX_SENTENCES) return { ok: false, reason: "too_many_sentences" };
  // 금지어(인과·전망 / 조언) — 허용 구절을 지운 뒤 검사
  const scan = EXPLAIN_ALLOWED_PHRASES.reduce((t, p) => t.split(p).join(" "), text);
  for (const w of EXPLAIN_BANNED.causal) if (scan.includes(w)) return { ok: false, reason: "causal" };
  for (const w of EXPLAIN_BANNED.advice) if (scan.includes(w)) return { ok: false, reason: "advice" };
  // 고유명사 — 사실표에 없는 지수·회사·기관·인물
  const names = new Set(facts.names || []);
  const inFacts = (w) => names.has(w) || String(facts.text || "").includes(w);
  for (const w of EXPLAIN_BANNED.entities) if (text.includes(w) && !inFacts(w)) return { ok: false, reason: "unknown_name" };
  const latin = text.match(/[A-Za-z][A-Za-z0-9&.\-]*/g) || []; // 영문 낱말(티커·회사·지수)은 사실표에 있는 것만
  for (const w of latin) if (!inFacts(w.replace(/[.\-]+$/, ""))) return { ok: false, reason: "unknown_name" };
  // 숫자 — 사실표 허용 값만(반올림 규칙 위)
  const allowed = new Set(facts.allowedNumbers || []);
  const nums = text.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  for (const n of nums) {
    const v = String(Math.round(Math.abs(Number(n.replace(/,/g, ""))) * 1000) / 1000);
    if (!allowed.has(v)) return { ok: false, reason: "unknown_number" };
  }
  if (/(?:[일이삼사오육칠팔구]?[십백천])+\s*(?:만|억)/.test(text)) return { ok: false, reason: "unknown_number" }; // 한글 수사 금액
  return { ok: true, text };
}

// ── 질문(엔진 chat 의 question, 600자 이내) ─────────────────────────────────
export const EXPLAIN_QUESTION =
  "아래 '지금 이야기하는 주제'의 fact(오늘 자산 움직임 사실표)를 한국어 한두 문장(120자 이내)으로 바꿔 써라. " +
  "규칙: 1) 사실표에 있는 숫자와 이름만 쓴다. 새 숫자·새 이름(지수·회사·사람)을 만들지 않는다. " +
  "2) 원인·이유·전망·예상을 쓰지 않는다('때문','우려','영향','전망','예상' 금지). 원인 미확인은 '추가 조사 필요'로만 말한다. " +
  "3) 사거나 팔거나 비중을 바꾸라는 말을 하지 않는다. 4) 해석·의견을 붙이지 않는다. " +
  "answer 에 그 문장만 쓰고 can_research 는 false 로 둔다.";

// ── 당일 캐시 · 호출 횟수(기기 안 · 본문은 통과 문장만) ──────────────────────
const kstDay = (now = Date.now()) => new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
export { kstDay as explainDay };
function readJson(k, d) { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch { return d; } }
export function readExplainCache(now = Date.now()) {
  if (typeof window === "undefined") return null;
  const c = readJson(EXPLAIN_CACHE_KEY, null);
  return c && c.day === kstDay(now) ? c : null;
}
function writeExplainCache(c) { try { localStorage.setItem(EXPLAIN_CACHE_KEY, JSON.stringify(c)); } catch {} }
function bumpCount(now = Date.now()) {
  const day = kstDay(now);
  const m = readJson(EXPLAIN_COUNT_KEY, {});
  m[day] = (Number(m[day]) || 0) + 1;
  const keep = kstDay(now - 29 * 86400000);
  Object.keys(m).forEach((d) => { if (d < keep) delete m[d]; });
  try { localStorage.setItem(EXPLAIN_COUNT_KEY, JSON.stringify(m)); } catch {}
}
export function readExplainCounts() { return typeof window === "undefined" ? {} : readJson(EXPLAIN_COUNT_KEY, {}); }

// 하루 1회 요청. 이미 오늘 시도했으면 부르지 않고 캐시만 돌려준다.
//   오늘 첫 시도: 캐시에 pending 을 먼저 쓰고(중복 호출 차단) → chat 1회 → 후검증 → ok|rejected|failed 기록.
//   fetcher 는 테스트용(기본 = 실제 프록시).
export async function requestExplainOnce(facts, { now = Date.now(), fetcher } = {}) {
  if (!facts) return { status: "skip" };
  const cached = readExplainCache(now);
  if (cached) return cached;
  const day = kstDay(now);
  writeExplainCache({ day, status: "pending" });
  bumpCount(now);
  const call = fetcher || ((body) => fetch("/api/ops/buddy/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  let result;
  try {
    const r = await call({ facts: {}, topic: { title: "오늘 자산 움직임 사실표", fact: facts.text.slice(0, 800) }, history: [], question: EXPLAIN_QUESTION, research: false });
    const d = r && r.ok ? await r.json().catch(() => null) : null;
    if (!d || typeof d.answer !== "string") result = { day, status: "failed", reason: `http_${r ? r.status : 0}` };
    else {
      const v = validateExplain(d.answer, facts);
      result = v.ok ? { day, status: "ok", text: v.text } : { day, status: "rejected", reason: v.reason }; // 버린 본문은 저장하지 않는다
    }
  } catch { result = { day, status: "failed", reason: "network" }; }
  writeExplainCache(result);
  return result;
}
