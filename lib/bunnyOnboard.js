// [B2/버니] 대화로 온보딩 — 문구·범위 상수·묻는 순서·저장(추정치 층만).
//   ★버니가 쓰는 키는 두 개뿐: onehub_onboard_assets({ stock_uk, etf_uk, realestate_uk, cash_uk } — pages/pwa/onboarding.js:156-160
//     과 같은 키·필드) 와 onehub_onboarded("1", :154). 새 키를 만들지 않는다.
//   ★보유 목록 키(onehub_stock_holdings · onehub_etf_holdings · onehub_re_properties · onehub_etf_other · onehub_pension_contrib)는
//     읽지도 쓰지도 않는다 — 추정치 층과 섞이면 같은 자산이 두 번 더해진다(10.34억 = 5.15 + 5.19 사고).
//   ★확인([네]) 뒤에만 저장한다. 저장은 그 필드 하나만 바꾸고 나머지 필드(위저드·다른 화면이 쓴 값)는 그대로 둔다.
//   ★ETF 는 묻지 않는다(2026-11-29 대표 결정): 원장(lib/ledger.js)이 onboard.etf_uk 를 읽지 않아 저장해도 화면·총자산에
//     안 나온다. 대신 ETF 화면에서 종목을 넣도록 안내만 한다.
//   ★부동산 추정치는 원장에서 '실거주'로 잡힌다(투자용 등록이 없으면 순액 전부 실거주 — ledger.js residence_uk). 그래서
//     첫 화면 '부동산(투자용)' 줄이 아니라 실거주 줄에 보이고 운용자산에서는 빠진다. 위저드와 같은 동작이다.
//   ★LLM 을 부르지 않는다 — 질문·확인·되묻기 모두 템플릿, 금액은 lib/parseAmountKo(코드).

export const OB_ASSETS_KEY = "onehub_onboard_assets";
export const OB_DONE_KEY = "onehub_onboarded";

// 범위 — 밖이면 저장하지 않고 되묻는다(보정하지 않는다). 상수 한 곳.
export const OB_MIN_UK = 0.01;   // 100만원 미만은 단위 착오일 가능성(7천원 등)
export const OB_MAX_UK = 500;    // 500억 초과는 단위 착오일 가능성(10조 등)

// 묻는 순서 — 한 번에 하나. (ETF 제외 — 위 ★)
export const OB_STEPS = Object.freeze([
  { key: "stock", label: "주식", ask: "주식은 대략 얼마나 되세요?" },
  { key: "realestate", label: "부동산", ask: "부동산은요? 사시는 집까지 합쳐 대략 얼마인지요." },
]);

export const OB_TEXT = Object.freeze({
  hello: "안녕하세요, 버니예요. 먼저 두 가지만 여쭐게요 — 주식, 부동산.",
  connect: "증권사 계좌를 연결하실 수 있나요? 어려우시면 대략 금액만 말씀해 주셔도 돼요.",
  resumeHave: (items) => `예전에 적어두신 게 있네요 — ${items}.`,
  resumeAsk: (missing) => `${missing}만 비어 있는데 지금 채울까요?`,
  confirm: (amt) => `${amt}으로 적을까요?`,
  skip: "괜찮아요, 건너뛸게요.",
  noUnit: "숫자로 적어 주시겠어요? 예: 1.7억",
  unparsed: "금액을 하나만 숫자로 적어 주시겠어요? 예: 1.7억 · 5,000만",
  tooBig: (amt) => `${amt}은 흔하지 않은 금액이라 다시 여쭐게요. 맞으시면 직접 입력으로 넣어 주세요. 아니면 숫자로 다시 적어 주세요.`,
  tooSmall: (amt) => `${amt}은 너무 작아서 단위가 다른지 다시 여쭐게요. 예: 1.7억 · 5,000만`,
  fix: "다시 말씀해 주세요.",
  etf: "ETF 는 종목을 넣어야 금액이 계산돼요. ETF 화면에서 추가하실 수 있어요.",
  realestateNote: "부동산은 따로 투자용으로 등록하시기 전까지 실거주로 잡혀서 운용자산에서는 빠져요.",
  doneSaved: "다 됐어요. 첫 화면에서 보실 수 있어요. 나중에 바꾸시려면 설정에서 언제든지요.",
  doneNone: "괜찮아요, 나중에 언제든 채울 수 있어요.",
  pending: "자산을 불러오는 중이에요. 다 불러온 뒤에 여쭐게요.",
  limit: "지금은 직접 입력으로 하실까요?",
});

const isNum = (v) => v != null && v !== "" && Number.isFinite(Number(v));

// 무엇을 물을지 — 원장 breakdown 기준(화면에 보이는 값). 값이 있으면 묻지 않는다(위저드·계좌·직접 입력 어디서 왔든).
//   반환 { have: [{key,label,uk}], missing: [{key,label,ask}], etfMissing }
export function onboardPlan(breakdown) {
  const b = breakdown || {};
  const have = [], missing = [];
  OB_STEPS.forEach((s) => {
    const v = s.key === "stock" ? b.stock_uk : b.realestate_uk;
    if (isNum(v) && Number(v) > 0) have.push({ key: s.key, label: s.label, uk: Number(v) }); else missing.push(s);
  });
  return { have, missing, etfMissing: !(isNum(b.etf_uk) && Number(b.etf_uk) > 0) };
}

// 범위 검사(순수) — "ok" | "too_big" | "too_small"
export function rangeCheck(uk) {
  if (!(Number(uk) >= OB_MIN_UK)) return "too_small";
  if (Number(uk) > OB_MAX_UK) return "too_big";
  return "ok";
}

// 저장 — 확인된 값 하나만, 그 필드만. 다른 필드·다른 키는 건드리지 않는다.
export function saveOnboardValue(key, uk) {
  if (typeof window === "undefined") return false;
  const field = { stock: "stock_uk", realestate: "realestate_uk" }[key];
  if (!field || !isNum(uk)) return false;
  let cur = {};
  try { const v = JSON.parse(localStorage.getItem(OB_ASSETS_KEY) || "null"); if (v && typeof v === "object" && !Array.isArray(v)) cur = v; } catch {}
  const next = { stock_uk: null, etf_uk: null, realestate_uk: null, cash_uk: null, ...cur, [field]: Number(uk) };
  try { localStorage.setItem(OB_ASSETS_KEY, JSON.stringify(next)); } catch { return false; }
  try { window.dispatchEvent(new Event("onehub-assets-change")); } catch {} // 원장 다시 읽기 + 동기화 push(syncManager 가 듣는다)
  return true;
}

// 하나라도 저장했을 때만 부른다.
export function markOnboarded() {
  try { localStorage.setItem(OB_DONE_KEY, "1"); } catch {}
  try { window.dispatchEvent(new Event("onehub-assets-change")); } catch {}
}
