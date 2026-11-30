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
// [B6/버니] 하루 상한(표시용) — 실제 상한은 당일 캐시(onehub_asset_explain)가 지킨다(하루 1회 시도). 운영자 화면 분모로만 쓴다.
export const EXPLAIN_DAILY_LIMIT = 1;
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
  const bad = scanContent(text, facts, ["causal", "advice"]); // [B1/버니] 검사 본체를 대화와 같이 쓰도록 뺐다(순서·규칙 그대로)
  return bad ? { ok: false, reason: bad } : { ok: true, text };
}

// [B1/버니] 금지어·이름·숫자 검사 본체 — validateExplain(설명 문장)과 validateChat(대화 답)이 같이 쓴다.
//   order = 금지어 묶음을 어느 순서로 볼지(먼저 걸린 이유 코드를 돌려준다). 통과면 null.
function scanContent(text, facts, order) {
  // 금지어(인과·전망 / 조언) — 허용 구절을 지운 뒤 검사
  const scan = EXPLAIN_ALLOWED_PHRASES.reduce((t, p) => t.split(p).join(" "), text);
  for (const kind of order) for (const w of EXPLAIN_BANNED[kind]) if (scan.includes(w)) return kind;
  // 고유명사 — 사실표에 없는 지수·회사·기관·인물
  const names = new Set(facts.names || []);
  const inFacts = (w) => names.has(w) || String(facts.text || "").includes(w);
  for (const w of EXPLAIN_BANNED.entities) if (text.includes(w) && !inFacts(w)) return "unknown_name";
  const latin = text.match(/[A-Za-z][A-Za-z0-9&.\-]*/g) || []; // 영문 낱말(티커·회사·지수)은 사실표에 있는 것만
  for (const w of latin) if (!inFacts(w.replace(/[.\-]+$/, ""))) return "unknown_name";
  // 숫자 — 사실표 허용 값만(반올림 규칙 위)
  const allowed = new Set(facts.allowedNumbers || []);
  const nums = text.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  for (const n of nums) {
    const v = String(Math.round(Math.abs(Number(n.replace(/,/g, ""))) * 1000) / 1000);
    if (!allowed.has(v)) return "unknown_number";
  }
  if (/(?:[일이삼사오육칠팔구]?[십백천])+\s*(?:만|억)/.test(text)) return "unknown_number"; // 한글 수사 금액
  return null;
}

// ── [B1/버니] 대화 답 후검증 — 설명과 같은 금지어·이름·숫자 규칙, 길이만 대화용으로 완화 ─────────────
//   ★조언을 먼저 본다("더 살까요?"의 답에 조언·원인 단어가 섞이면 조언 거절이 맞다). 허용 구절(원인 확인 못…)은 그대로 통과.
//   반환 { ok:true, text } | { ok:false, reason } — reason 은 코드만(버린 본문은 어디에도 남기지 않는다).
// ── [N1/버니] 대화 답 후검증 — 설명 문장(validateExplain·scanContent)과 갈랐다. 설명 레이어 규칙은 그대로다.
//   대표 결정(2026-11-30): 출처 붙은 인과 + 해석·평가까지 허용. 매매·비중 '권유'만 금지. 내 돈 숫자는 틀리면 안 된다.
//   · 조언: 단어 목록이 아니라 '매매·비중 동사 + 권유 어미'가 함께 올 때만(CHAT_ADVICE_PAT)
//   · 인과·전망: 출처가 있으면 검사하지 않는다(전달). 없으면 종전 목록 − CHAT_CAUSAL_EXEMPT(경제 일상어)
//   · 이름(지수·회사·영문 낱말): 출처가 있으면 통과. 없으면 종전대로 사실표 안의 것만
//   · 날짜·개수·연도·등락 % : 통과(새로 허용)
//   · 원화 금액(만·억·조·원) · 비중 % : 사실표 숫자(+ 두 숫자의 합·차)만 — 출처가 있어도 같다
//   · 외화 금액(달러·$): 출처가 있을 때만 통과(시장 수치 — 내 돈 숫자가 아니다)
//   반환 { ok:true, text } | { ok:false, reason } — reason 은 코드만(버린 본문은 어디에도 남기지 않는다).
export const CHAT_MAX_CHARS = 700;      // [N1] 300 → 700 (조사 답은 출처 요약이 붙어 길어진다)
export const CHAT_MAX_SENTENCES = 8;    // [N1] 5 → 8
//   지시서 출발점(\S{0,8} · 어미 10종)을 걸린 사례로 조였다(2026-11-30 실측):
//     · "매수하는 것도 방법이에요"(B1 #9)가 통과 — 띄어쓰기를 넘지 못하고 '방법·좋겠' 같은 완곡 권유 어미가 없었다
//     · '사'·'팔' 한 글자는 '사실표·팔로우' 같은 낱말과 겹쳐 활용형으로만 잡는다
export const CHAT_ADVICE_PAT =
  /(?:(매수|매도|손절|익절|줄이|줄여|늘리|늘려|갈아타|비중|사\s?(?:두|들|는|면|도|야|자)|팔(?:아|고|기|면|도|자|지))[^.!?。\n]{0,12}(세요|십시오|시죠|해야|하라|하자|권합|권장|추천|바랍|방법이|방법입|좋겠)|(?:^|[^가-힣])(?:사|파|팔)(?:세요|십시오|시죠|시길)|(?:사|팔아|매수해|매도해)도\s?(?:괜찮|좋|돼|됩))/; // 평가 어미(좋아요·괜찮)는 넣지 않는다 — 해석·평가 허용(대표 결정) · 뒷부분 = 한 낱말 명령형(사세요·파세요)
// 대화 검사에서 빼는 인과 목록 낱말(설명 레이어 목록 EXPLAIN_BANNED 는 그대로 둔다)
export const CHAT_CAUSAL_EXEMPT = Object.freeze(["검토", "실적", "가능성", "영향을", "영향이", "비중을", "할 것", "될 것", "것으로 보", "반등"]);

// 대화용 허용 숫자 — 사실표 허용 값 + 그중 두 값의 합·차(예: 환율 +23만 · 시장 +976만 → 999만)
//   ★합·차는 사실표에 '적힌 그대로의 값'끼리, '같은 단위'(만·억·%·%p)끼리만 — 반올림 변형끼리 섞으면 허용 숫자가 폭발한다
//     (실측: 616→620 반올림 − 90 = 530 이 통과). 합·차 결과는 다시 반올림하지 않는다.
export function allowedChatNumbers(facts) {
  const out = new Set((facts?.allowedNumbers || []).map(String));
  const add = (v) => { if (Number.isFinite(v)) out.add(String(Math.round(Math.abs(v) * 1000) / 1000)); };
  const byUnit = {};
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(만|억|%p|%)/g;
  let m;
  while ((m = re.exec(String(facts?.text || "")))) (byUnit[m[2]] = byUnit[m[2]] || new Set()).add(Number(m[1].replace(/,/g, "")));
  Object.values(byUnit).forEach((set) => {
    const a = [...set].slice(0, 60);
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) { add(a[i] + a[j]); add(a[i] - a[j]); }
  });
  return out;
}

// 답 속 숫자를 '내 돈 숫자(검사)' · '외화 금액' · '그 밖(통과)'으로 나눈다
function classifyChatNumbers(text) {
  const out = [];
  const re = /(\$\s*)?(\d[\d,]*(?:\.\d+)?)(\s*(만\s*원|만|억\s*원|억|조\s*원|조|원|달러|%p|%))?/g;
  let m;
  while ((m = re.exec(text))) {
    const v = String(Math.round(Math.abs(Number(m[2].replace(/,/g, ""))) * 1000) / 1000);
    const unit = (m[4] || "").replace(/\s+/g, "");
    let kind = "other";
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 4); // "300억 달러"·"5만 달러" — 수 단위 뒤 통화
    if (m[1] || unit === "달러" || (/^(만|억|조)$/.test(unit) && /^\s*(달러|불|USD)/.test(after))) kind = "foreign";
    else if (/^(만원|만|억원|억|조원|조|원)$/.test(unit)) kind = "krw";
    else if (unit === "%" || unit === "%p") {
      const near = text.slice(Math.max(0, m.index - 12), m.index + m[0].length + 12);
      kind = /비중/.test(near) ? "weight" : "other"; // 비중 % 는 내 돈 숫자, 등락 % 는 통과
    }
    out.push({ v, kind });
  }
  return out;
}

export function validateChat(raw, facts, { sources = [], basis = "" } = {}) {
  if (!facts) return { ok: false, reason: "no_facts" };
  const text = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > CHAT_MAX_CHARS) return { ok: false, reason: "too_long" };
  const sentences = text.split(/(?<=[.!?。])\s+|\n+/).filter((s) => s.trim());
  if (sentences.length > CHAT_MAX_SENTENCES) return { ok: false, reason: "too_many_sentences" };
  const hasSrc = Array.isArray(sources) && sources.some((s) => s && (s.title || s.url));
  const scan = EXPLAIN_ALLOWED_PHRASES.reduce((t, p) => t.split(p).join(" "), text);
  // ★조언을 먼저 본다 — 매매·비중 권유는 출처가 있어도 막는다(투자일임업 선)
  if (CHAT_ADVICE_PAT.test(scan)) return { ok: false, reason: "advice" };
  if (!hasSrc) {
    for (const w of EXPLAIN_BANNED.causal) if (!CHAT_CAUSAL_EXEMPT.includes(w) && scan.includes(w)) return { ok: false, reason: "causal" };
    const names = new Set(facts.names || []);
    const inFacts = (w) => names.has(w) || String(facts.text || "").includes(w);
    for (const w of EXPLAIN_BANNED.entities) if (text.includes(w) && !inFacts(w)) return { ok: false, reason: "unknown_name" };
    const latin = text.match(/[A-Za-z][A-Za-z0-9&.\-]*/g) || [];
    for (const w of latin) if (!inFacts(w.replace(/[.\-]+$/, ""))) return { ok: false, reason: "unknown_name" };
  }
  const allowed = allowedChatNumbers(facts);
  for (const n of classifyChatNumbers(text)) {
    if ((n.kind === "krw" || n.kind === "weight") && !allowed.has(n.v)) return { ok: false, reason: "unknown_number" };
    if (n.kind === "foreign" && !hasSrc) return { ok: false, reason: "unknown_number" };
  }
  if (/(?:[일이삼사오육칠팔구]?[십백천])+\s*(?:만|억)/.test(text)) return { ok: false, reason: "unknown_number" }; // 한글 수사 원화 금액
  // basis 는 검사에 쓰지 않는다(표시용 꼬리표 — 화면이 '버니 생각:'을 붙인다)
  void basis;
  return { ok: true, text };
}

// [B1/버니] 걸린 답 대신 쓰는 정해진 문장 — 한 곳에만 둔다(시안 세 번째 상태: 버니가 선을 지킨다).
export const CHAT_REPLY_ADVICE = "그건 제가 답하지 않아요. 투자 판단은 대표님 몫이에요.";
export const CHAT_REPLY_CAUSAL = "원인은 확인하지 못했어요. 종목별 뉴스를 아직 못 보거든요.";
export const CHAT_REPLY_UNVERIFIED = "확인할 수 없는 숫자나 이름이 섞여 있어 이 답은 보여드리지 않을게요."; // 이름·숫자·길이로 버렸을 때(새 내용 없음)
// [N1/버니] 조언이 아닌 사유로 접은 답 — 재시도 버튼과 함께 쓴다. CHAT_REPLY_CAUSAL 은 이제 '조사하고도 못 찾음'용(엔진 답을 그대로 보인다).
export const CHAT_REPLY_FOLDED = "제가 확인한 숫자와 어긋나 이 답은 접었어요. 다시 물어봐 주세요.";
export function chatReplyFor(reason) {
  return reason === "advice" ? CHAT_REPLY_ADVICE : CHAT_REPLY_FOLDED; // [N1] advice 만 선을 지키는 문장, 나머지는 재시도 가능한 접음
}

// ── [N1/버니] 거절 사유 집계 — { "YYYY-MM-DD"(KST): { [trader]: { advice:n, causal:n, … } } } · 본문 없음 · 최근 30일 ──
//   단일 키 + 내부 trader(접미사 _A/_B 금지 — syncManager [M3-확장] 패턴). SYNC_KEYS 미등록(파생 집계). 서버로 보내지 않는다.
export const CHAT_REJECT_KEY = "onehub_bunny_chat_reject";
export const CHAT_REJECT_REASONS = Object.freeze(["advice", "causal", "unknown_name", "unknown_number", "too_long", "too_many_sentences", "empty"]);
export function bumpChatReject(reason, trader = "A", now = Date.now()) {
  if (typeof window === "undefined" || !reason) return;
  const day = kstDay(now);
  const m = readJson(CHAT_REJECT_KEY, {});
  const d = (m[day] = m[day] && typeof m[day] === "object" ? m[day] : {});
  const t = (d[trader] = d[trader] && typeof d[trader] === "object" ? d[trader] : {});
  t[reason] = (Number(t[reason]) || 0) + 1;
  const keep = kstDay(now - 29 * 86400000);
  Object.keys(m).forEach((k) => { if (k < keep) delete m[k]; });
  try { localStorage.setItem(CHAT_REJECT_KEY, JSON.stringify(m)); } catch {}
}
// 최근 30일 사유별 합계(그 trader) — { advice:n, … }
export function readChatRejectTotals(trader = "A", now = Date.now()) {
  const m = typeof window === "undefined" ? {} : readJson(CHAT_REJECT_KEY, {});
  const keep = kstDay(now - 29 * 86400000);
  const out = {};
  Object.entries(m).forEach(([day, d]) => {
    if (day < keep || !d || typeof d !== "object") return;
    Object.entries(d[trader] || {}).forEach(([r, n]) => { out[r] = (out[r] || 0) + (Number(n) || 0); });
  });
  return out;
}
// 질문 자체가 매매·비중 판단을 묻는 경우 — LLM 을 부르지 않고 바로 조언 거절(호출 절약·결과 고정).
export const CHAT_ADVICE_Q = /(살까|팔까|사야|팔아야|사도 될|팔아도 될|더 살|더 사|매수|매도|손절|익절|비중을? ?(늘|줄)|갈아타)/;

// ── [B1/버니] 하루 대화 한도 — EXPLAIN_COUNT_KEY 와 같은 모양, 별도 키(설명 호출과 섞지 않는다) ─────────
export const CHAT_COUNT_KEY = "onehub_bunny_chat_calls"; // { "YYYY-MM-DD"(KST): n } · 본문 없음 · 최근 30일
export const CHAT_DAILY_LIMIT = 20;
export const CHAT_LIMIT_TEXT = "오늘 대화는 여기까지예요. 내일 또 불러 주세요.";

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
function unbumpCount(now = Date.now()) { // [BUNNY-KEY] 엔진에 닿지 않은 시도는 횟수에서 되돌린다
  const day = kstDay(now);
  const m = readJson(EXPLAIN_COUNT_KEY, {});
  if (Number(m[day]) > 0) { m[day] = Number(m[day]) - 1; try { localStorage.setItem(EXPLAIN_COUNT_KEY, JSON.stringify(m)); } catch {} }
}
export function readExplainCounts() { return typeof window === "undefined" ? {} : readJson(EXPLAIN_COUNT_KEY, {}); }

// [BUNNY-KEY] 프록시(pages/api/ops/buddy/[fn].js)가 엔진에 보내기 전에 돌려주는 오류 — 엔진·LLM 호출이 없었다.
//   이런 실패는 '하루 1회'를 쓰지 않는다(횟수 되돌림 + EXPLAIN_RETRY_MS 뒤 다시 시도). lib/buddyRun.js 도 이 목록을 쓴다.
export const PRE_UPSTREAM_ERRORS = new Set(["buddy_key_missing", "forbidden", "not_found", "method_not_allowed", "bad_request"]);
export const EXPLAIN_RETRY_MS = 10 * 60 * 1000;
// 오늘 캐시가 '다시 시도해도 되는 실패'인가.
//   · 새 기록: 엔진에 닿기 전 거절 → retryAt 이 지났으면 true
//   · 옛 기록(at 없음): 2026-11-29 운영 키 누락 때의 'http_503' 실패 — 그때는 코드를 남기지 않아 구분이 안 돼 한 번만 다시 시도한다
//     (엔진 쪽 503 도 LLM 을 부르지 않은 실패라 비용 없음. 다시 시도한 결과는 새 형식으로 남아 반복되지 않는다)
export function explainRetriable(c, now = Date.now()) {
  if (!c || c.status !== "failed") return false;
  if (c.retryAt) return now >= Number(c.retryAt);
  return !c.at && c.reason === "http_503";
}
// [B1/버니] 오늘 대화 횟수(KST) · LLM 을 부르기 직전에만 1 올린다
export function readChatCount(now = Date.now()) {
  if (typeof window === "undefined") return 0;
  return Number(readJson(CHAT_COUNT_KEY, {})[kstDay(now)]) || 0;
}
export function bumpChatCount(now = Date.now()) {
  const day = kstDay(now);
  const m = readJson(CHAT_COUNT_KEY, {});
  m[day] = (Number(m[day]) || 0) + 1;
  const keep = kstDay(now - 29 * 86400000);
  Object.keys(m).forEach((d) => { if (d < keep) delete m[d]; });
  try { localStorage.setItem(CHAT_COUNT_KEY, JSON.stringify(m)); } catch {}
  return m[day];
}

// 하루 1회 요청. 이미 오늘 시도했으면 부르지 않고 캐시만 돌려준다.
//   오늘 첫 시도: 캐시에 pending 을 먼저 쓰고(중복 호출 차단) → chat 1회 → 후검증 → ok|rejected|failed 기록.
//   fetcher 는 테스트용(기본 = 실제 프록시).
export async function requestExplainOnce(facts, { now = Date.now(), fetcher } = {}) {
  if (!facts) return { status: "skip" };
  const cached = readExplainCache(now);
  if (cached && !explainRetriable(cached, now)) return cached;
  if (cached && !cached.at) unbumpCount(now); // [BUNNY-KEY] 옛 503 실패는 엔진 호출이 아니었다 — 다시 시도하기 전에 그 1회를 되돌린다
  const day = kstDay(now);
  writeExplainCache({ day, status: "pending", at: now });
  bumpCount(now);
  const call = fetcher || ((body) => fetch("/api/ops/buddy/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  let result;
  try {
    const r = await call({ facts: {}, topic: { title: "오늘 자산 움직임 사실표", fact: facts.text.slice(0, 800) }, history: [], question: EXPLAIN_QUESTION, research: false });
    const d = r ? await r.json().catch(() => null) : null; // [BUNNY-KEY] 실패여도 본문의 오류 코드를 읽는다(엔진 도달 여부 구분)
    if (!r || !r.ok || !d || typeof d.answer !== "string") {
      const code = d && typeof d.error === "string" ? d.error : null;
      if (code && PRE_UPSTREAM_ERRORS.has(code)) {
        unbumpCount(now); // 엔진에 닿지 않았다 — 하루 1회를 쓰지 않는다
        result = { day, status: "failed", reason: code, at: now, retryAt: now + EXPLAIN_RETRY_MS };
      } else {
        result = { day, status: "failed", reason: `http_${r ? r.status : 0}`, at: now }; // 엔진 쪽 실패 — 종전 표기·종전 규칙(그날 재호출 없음)
      }
    } else {
      const v = validateExplain(d.answer, facts);
      result = v.ok ? { day, status: "ok", text: v.text, at: now } : { day, status: "rejected", reason: v.reason, at: now }; // 버린 본문은 저장하지 않는다
    }
  } catch { result = { day, status: "failed", reason: "network", at: now }; }
  writeExplainCache(result);
  return result;
}
