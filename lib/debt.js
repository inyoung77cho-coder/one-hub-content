// [W1/자산] 부채(담보대출 등) — 순자산 계산에만 쓰는 사용자 입력값.
//   · 저장: 단일 키 onehub_debts + 내부 trader 필터(접미사 _A/_B 금지 — lib/syncManager.js [M3-확장] 패턴).
//     모양: [{ id: "debt-<trader>", trader, debt_uk, updatedAt }] — trader 당 한 건.
//   · 동기화: SYNC_KEYS 에 등록(통값 LWW).
//   · ★lib/ledger.js 만 이 값을 읽어 breakdown.debt_uk / net_uk 를 낸다. total_uk 는 건드리지 않는다
//     (30일 곡선·전일대비가 total_uk 기준 — W1 §2 안 A). 화면은 원장 필드만 읽는다(N1).
//   · 미입력(null)과 0 을 구분한다. 미입력은 '부채 없음'으로 단정하지 않는다(집 규칙).

const KEY = "onehub_debts";

function read() {
  if (typeof window === "undefined") return [];
  try { const a = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}
function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    window.dispatchEvent(new Event("onehub-assets-change")); // 원장 재계산·동기화 트리거
  } catch {}
}

// 억 단위 부채. 미입력이면 null.
export function getDebtUk(trader = "A") {
  const r = read().find((x) => (x.trader || "A") === trader);
  if (!r || r.debt_uk == null) return null;
  const v = Number(r.debt_uk);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

// value: 억 단위 숫자(0 허용). null·"" 은 '미입력으로 되돌리기'.
export function setDebtUk(trader = "A", value) {
  const list = read().filter((x) => (x.trader || "A") !== trader);
  if (value === null || value === undefined || String(value).trim() === "") {
    write(list);
    return { ok: true, cleared: true };
  }
  const v = Number(value);
  if (!Number.isFinite(v) || v < 0) return { ok: false, error: "부채는 0 이상의 숫자(억 단위)로 입력하세요." };
  list.push({ id: `debt-${trader}`, trader, debt_uk: Math.round(v * 100) / 100, updatedAt: Date.now() });
  write(list);
  return { ok: true };
}
