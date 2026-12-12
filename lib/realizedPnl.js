// lib/realizedPnl.js — [S62/자산] ETF 확정 실현손익 기록(연도별 손익통산·양도세 추적).
//   한 건 = 한 매도. 숫자는 사용자가 넣은 값과 그 값의 계산뿐이다 — 앱이 실현손익을 추정해 만들지 않는다.
//   ★미실현 손익(서버 tax 응답)은 여기서 읽지도 더하지도 않는다. 총자산(lib/ledger.js)과도 무관하다.
//
// 한 건의 모양
//   { id, ticker, sellDate, date, qty, sellPrice, sellFx, buyPrice, buyFx, feeKrw, gainKrw, src, memo }
//   date 는 sellDate 와 같은 값 — 오늘 화면(pages/pwa/today.js)과 옛 기록({id,ticker,gainKrw,date})이 이 이름을 쓴다.
//   src : "calc"(수량×단가×환율로 계산) | "input"(금액 직접 입력). 없으면 옛 기록 = 직접 입력.
//   연도는 저장하지 않고 매도일에서 읽는다(두 값이 어긋나는 일이 없게).
export const REALIZED_KEY = "onehub_etf_realized";
export const FIRST_YEAR = 2024;

const num = (v) => { if (v == null || String(v).trim() === "") return null; const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const isPos = (n) => Number.isFinite(n) && n > 0;

export const sellDateOf = (r) => String(r?.sellDate || r?.date || "").slice(0, 10);
export const yearOf = (r) => { const m = sellDateOf(r).match(/^(\d{4})-\d{2}-\d{2}$/); return m ? Number(m[1]) : null; };

function validDate(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// 수량 × (매도단가×매도환율 − 취득단가×취득환율) − 필요경비. 하나라도 없으면 null(추정 금지).
export function calcGain({ qty, sellPrice, sellFx, buyPrice, buyFx, feeKrw }) {
  const [q, sp, sf, bp, bf] = [qty, sellPrice, sellFx, buyPrice, buyFx].map(num);
  const fee = num(feeKrw) ?? 0;
  if (![q, sp, sf, bp, bf].every(isPos) || !Number.isFinite(fee) || fee < 0) return null;
  return Math.round(q * (sp * sf - bp * bf) - fee);
}

const BASIS = [["qty", "수량"], ["sellPrice", "매도단가"], ["sellFx", "매도환율"], ["buyPrice", "취득단가"], ["buyFx", "취득환율"]];

// 입력칸(문자열) → 기록 한 건. { item } 또는 { error }.
//   gainMan(만원)이 있으면 그 값이 우선이고, 없으면 근거 다섯 칸이 모두 있어야 한다.
export function buildItem(form, { today, id }) {
  const ticker = String(form.ticker || "").trim().toUpperCase();
  if (!ticker) return { error: "종목을 입력해 주세요." };
  if (!validDate(form.sellDate)) return { error: "매도일을 입력해 주세요." };
  if (form.sellDate > today) return { error: "매도일이 오늘보다 뒤입니다." };
  const vals = {};
  for (const [k, label] of BASIS) {
    const n = num(form[k]);
    if (n !== null && !isPos(n)) return { error: `${label}은(는) 0보다 큰 숫자여야 합니다.` };
    vals[k] = n;
  }
  const fee = num(form.feeKrw);
  if (fee !== null && !(Number.isFinite(fee) && fee >= 0)) return { error: "필요경비는 0 이상의 숫자여야 합니다." };
  const direct = num(form.gainMan);
  if (direct !== null && !Number.isFinite(direct)) return { error: "실현손익은 숫자여야 합니다." };
  const missing = BASIS.filter(([k]) => vals[k] === null).map(([, l]) => l);
  if (direct === null && missing.length) return { error: `${missing.join("·")} 값이 없습니다. 모르면 실현손익(만원)을 직접 넣어 주세요.` };
  const gainKrw = direct !== null ? Math.round(direct * 10000) : calcGain({ ...vals, feeKrw: fee });
  const item = { id, ticker, sellDate: form.sellDate, date: form.sellDate, gainKrw, src: direct !== null ? "input" : "calc" };
  for (const [k] of BASIS) if (vals[k] !== null) item[k] = vals[k];
  if (fee !== null) item.feeKrw = fee;
  const memo = String(form.memo || "").trim().slice(0, 100);
  if (memo) item.memo = memo;
  return { item };
}

// 한 해 요약. rule = { deductionWon, rate } (data/tax_rules.json). 기록이 없으면 null — '0원'과 '기록 없음'은 다르다.
export function yearSummary(list, year, rule) {
  const items = (list || []).filter((r) => yearOf(r) === year && Number.isFinite(Number(r.gainKrw)))
    .sort((a, b) => sellDateOf(b).localeCompare(sellDateOf(a)));
  if (!items.length) return null;
  const net = items.reduce((s, r) => s + Number(r.gainKrw), 0);
  const used = Math.min(rule.deductionWon, Math.max(0, net));
  return { year, items, net, used, remain: rule.deductionWon - used, tax: Math.round(Math.max(0, net - rule.deductionWon) * rule.rate) };
}

// 고를 수 있는 연도 — 기본(2024~올해) + 기록이 있는 해 + 사용자가 추가한 해. 최근이 앞.
export function yearOptions(list, thisYear, extra = []) {
  const s = new Set([...extra, ...(list || []).map(yearOf).filter(Boolean)]);
  for (let y = FIRST_YEAR; y <= thisYear; y++) s.add(y);
  return [...s].sort((a, b) => b - a);
}

// 저장소 읽기 — 값이 깨져 있으면 null 을 준다(빈 목록으로 착각하고 덮어쓰지 않게).
export function readRealized() {
  try {
    const v = JSON.parse(localStorage.getItem(REALIZED_KEY) || "[]");
    return Array.isArray(v) ? v : null;
  } catch { return null; }
}
// 저장 직전에 다시 읽어 고친다 — 화면을 연 뒤 동기화로 들어온 기록을 옛 목록으로 덮어쓰지 않는다. 반환: 새 목록 또는 null(실패).
export function updateRealized(fn) {
  const cur = readRealized();
  if (!cur) return null;
  const next = fn(cur);
  try { localStorage.setItem(REALIZED_KEY, JSON.stringify(next)); return next; } catch { return null; }
}
