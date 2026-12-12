// [M1-5/허브] 하루 한 줄 — getLedger() 가 이미 계산한 값을 허브 metrics_daily 로 '복사'만 한다(새 계산 없음).
//   왜 서버 크론이 아닌가: 총자산은 기기(localStorage) 입력까지 합쳐 브라우저에서만 계산된다(lib/assetHistory.js 머리 주석).
//   그래서 recordSnapshot() 이 하루치를 남길 때 같은 값을 보낸다. 앱을 열지 않은 날은 행이 없다 — 지어내지 않는다.
//   2.0 미리보기(HUB_V2)를 켠 사람만 보낸다. 실패해도 화면에는 영향이 없고 다음에 다시 보낸다.
import { getHubV2 } from "./hubV2";

// 일부 자산을 못 받아 합계가 실제보다 작은 순간 — 추세에 거짓 급락을 남기지 않도록 순자산을 보내지 않는다.
const INCOMPLETE = new Set(["SYNC_PENDING", "BACKEND_UNAVAILABLE", "ETF_PRICE_MISSING", "FX_UNAVAILABLE", "SUSPECT_PRICE"]);
const GAP_MS = 10 * 60 * 1000;
const KEY = (trader) => `onehub_hub_sent_${trader || "A"}`;

const known = (v) => v != null && Number.isFinite(Number(v));

// 단위는 원장과 같은 '억'. 모르는 값은 행을 만들지 않는다(0 으로 바꾸지 않는다).
//   net_worth = 홈 화면 큰 숫자(운용자산, 실거주·연금 제외). 원장에 월 현금흐름 필드는 없어 보내지 않는다.
export function metricRows(date, ledger) {
  if (!ledger || !ledger.ok) return [];
  const b = ledger.breakdown || {};
  const partial = (ledger.warnings || []).some((w) => w && INCOMPLETE.has(w.code));
  return [
    ["net_worth", partial ? null : b.operating_ex_pension_uk],
    ["pension", b.pension_uk],
    ["liabilities", b.debt_uk],
  ].filter(([, v]) => known(v)).map(([metric, v]) => ({ date, metric, value: Number(v), source: "ledger" }));
}

export async function sendHubSnapshot(trader, date, ledger) {
  if (typeof window === "undefined" || !getHubV2()) return;
  const rows = metricRows(date, ledger);
  if (!rows.length) return;
  const sig = JSON.stringify(rows);
  try {
    const last = JSON.parse(localStorage.getItem(KEY(trader)) || "{}");
    if (last.sig === sig || (last.date === date && Date.now() - last.at < GAP_MS)) return;
    const r = await fetch(`/api/hub/metrics?trader=${encodeURIComponent(trader || "A")}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: sig,
    });
    if (r.ok) localStorage.setItem(KEY(trader), JSON.stringify({ date, at: Date.now(), sig }));
  } catch { /* 추세는 부가 기능 — 다음 기록 때 다시 보낸다 */ }
}
