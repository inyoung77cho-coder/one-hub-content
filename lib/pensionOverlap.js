// [이중계상 차단 2026-11-29] 연금 계좌의 '직접 입력 보유'가 총자산에서 두 번 세어지지 않게 하는 판정.
//
// 문제: 연금 화면(/pwa/pension)에는 같은 계좌를 두 경로로 담는다.
//   ① 증권사 화면 붙여넣기 → 서버 스냅샷(연금 엔진 :5003) → 원장 breakdown.pension_uk
//   ② 직접 입력(onehub_etf_holdings / onehub_etf_other, account="퇴직연금"·"개인연금") → lib/etfLive 가
//      ETF 합계(etf_uk)에 더한다.
//   같은 보유를 두 번 담으면 ①과 ②가 함께 더해져 운용자산이 그만큼 부푼다(실측 2.02억).
//
// 규칙: **스냅샷이 있는 계좌**의 직접입력만 ETF 합산에서 뺀다(그 금액은 이미 pension_uk 안에 있다).
//   스냅샷이 없는 계좌의 직접입력은 그대로 ETF 합산에 남긴다 — 빼면 총자산에서 금액이 사라진다.
//   판정이 실패(서버 미도달)하면 아무 계좌도 빼지 않는다(모르면 건드리지 않는다).
import { cachedJson } from "./quoteCache";
import { ACCOUNTS, normalizeAccount } from "./etfHoldings";

// 서버 account_type → 로컬 계좌 라벨(직접입력의 account 값)
const TYPE_TO_ACCOUNT = { DC: "퇴직연금", IRP: "퇴직연금", PENSION_SAVINGS: "개인연금", PERSONAL: "개인연금" };

// 스냅샷이 존재하는 연금 계좌의 로컬 라벨 집합(Set<string>). 없으면 빈 Set.
export async function pensionSnapshotAccounts() {
  const d = await cachedJson(`/api/pwa/pension/accounts`);
  const list = d?.ok && Array.isArray(d.accounts) ? d.accounts : [];
  const covered = new Set();
  await Promise.all(list.map(async (a) => {
    const id = a?.account_id;
    if (!id) return;
    const s = await cachedJson(`/api/pwa/pension/${encodeURIComponent(id)}/snapshot/latest`);
    if (!(s?.ok && s.snapshot)) return;
    // 라벨이 로컬 계좌명과 같으면 그대로, 다르면 계좌 유형으로 맞춘다. '일반'은 절대 넣지 않는다.
    const label = a?.label ? normalizeAccount(a.label) : null;
    if (label && label !== "일반" && ACCOUNTS.includes(label)) covered.add(label);
    const byType = TYPE_TO_ACCOUNT[String(a.account_type || "").toUpperCase()];
    if (byType) covered.add(byType);
  }));
  return covered;
}
