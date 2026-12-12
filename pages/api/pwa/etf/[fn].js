// ONE-HUB v10 — ETF 엔진(onehub-etf.service, port 5003) 프록시
// 기존 ENGINE_API_URL 패턴 계승. 프로덕션(Vercel)은 ETF_API_URL 환경변수로 실백엔드 지정.
// ⚠️ 5003은 AWS Security Group 인바운드가 열려야 Vercel에서 도달 가능(P7 배포 전 SG 개방 필요).
//    로컬 개발은 SSH 터널(localhost:5003) + ETF_API_URL=http://localhost:5003 로 테스트.
// fallback = 프로덕션(Lightsail 54.180:5003)과 일치. 실제 배포는 Vercel env ETF_API_URL로 지정됨(추적검증 2026-07-09: report 요청이 54.180으로 도달).
// (구 기본값 3.36.171.171은 별개 구/스테이징 박스 → 정리대상. fallback으로 두면 EC2 폐기 시 ETF 깨짐)
import { requireTenant } from "../../../../lib/reqTenant";
const ETF_API = process.env.ETF_API_URL || "http://54.180.54.132:5003";

const ENDPOINTS = { report: "report", tax: "tax", overlap: "overlap", positions: "positions", rebalance: "rebalance", status: "status", movers: "movers" };

export default async function handler(req, res) {
  // [S61/자산] 저장 직후 재조회에 HTTP 캐시가 끼지 않게 GET·PUT·오류 응답 모두 저장 금지.
  res.setHeader("Cache-Control", "no-store");
  const fn = ENDPOINTS[req.query.fn];
  if (!fn) return res.status(404).json({ error: "unknown endpoint" });
  const trader = requireTenant(req, res); // [S47 후속] x-oh-tenant 만 신뢰(쿼리·A 기본값 금지)
  if (!trader) return;
  // [B1 12-04] 쓰기는 positions PUT 하나뿐 — 엔진 PUT /api/etf/positions(UPDATE 전용, INSERT 없음).
  //   id·buy_price·buy_fx_rate·buy_date 만 넘긴다(quantity·ticker 는 보내지 않음 → 수량 2배 위험 차단).
  const isPut = req.method === "PUT";
  if (req.method !== "GET" && !(isPut && fn === "positions")) {
    res.setHeader("Allow", fn === "positions" ? "GET, PUT" : "GET");
    return res.status(405).json({ error: "method not allowed" });
  }
  let body;
  if (isPut) {
    const b = req.body || {};
    body = { id: b.id };
    for (const k of ["buy_price", "buy_fx_rate", "buy_date"]) if (b[k] !== undefined && b[k] !== "") body[k] = b[k];
  }
  try {
    const resp = await fetch(`${ETF_API}/api/etf/${fn}?trader=${encodeURIComponent(trader)}`, {
      method: isPut ? "PUT" : "GET",
      headers: { "X-API-Key": process.env.ETF_API_KEY || "", ...(isPut ? { "Content-Type": "application/json" } : {}) },
      ...(isPut ? { body: JSON.stringify(body) } : {}),
    });
    // 엔진이 아직 PUT 라우트 배포 전이면 Flask 가 HTML 405 를 준다 → JSON 파싱 실패를 '미배포'로 구분.
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch {
      if (isPut && resp.status === 405) return res.status(501).json({ error: "ETF 엔진에 포지션 수정 라우트가 아직 배포되지 않았습니다" });
      throw new Error(`ETF 응답 해석 실패(HTTP ${resp.status})`);
    }
    res.status(resp.status).json(data);
  } catch (e) {
    res.status(500).json({ error: e.message, hint: "ETF 서비스(5003) 도달 실패 — SG/터널 확인" });
  }
}
