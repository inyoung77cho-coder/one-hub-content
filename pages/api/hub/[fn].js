// [M1-3/허브] 허브 엔진(onehub-hub, :5006) 프록시 — pages/api/pwa/etf/[fn].js 와 같은 화이트리스트 방식.
//   · 로그인은 middleware(PROTECTED_API_PREFIXES '/api/hub/')가 먼저 막고, 여기서 x-oh-tenant 로 한 번 더 확인한다.
//   · 키(HUB_API_KEY)는 서버에서만 붙인다. 응답·로그에 남기지 않는다.
//   · 누구의 데이터인지는 서버가 정한 테넌트를 X-Hub-User 로 넘긴다(클라가 보낸 trader 는 버린다).
//   · 주문·매매·계좌 변경 경로는 만들지 않는다.
import { requireTenant } from "../../../lib/reqTenant";

const ENDPOINTS = {
  health: { method: "GET", path: () => "/health" },
  today: { method: "GET", path: () => "/api/v2/today" },
  snapshot: { method: "GET", path: () => "/api/v2/snapshot" },
  trend: { method: "GET", path: () => "/api/v2/trend", query: ["metric", "from"] },
  timeline: { method: "GET", path: () => "/api/v2/timeline", query: ["pillar"] },
  metrics: { method: "POST", path: () => "/internal/metrics" }, // [M1-5] 하루 한 줄 스냅샷
  notes: { method: "POST", path: () => "/api/v2/notes" },
  // 확정·거절은 웹 세션에서만 한다. id 는 숫자만 — 경로에 다른 문자가 섞이지 않게.
  "activity-confirm": { method: "POST", path: (q) => (/^\d{1,12}$/.test(String(q.id || "")) ? `/api/v2/activity/${q.id}/confirm` : null) },
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ep = Object.prototype.hasOwnProperty.call(ENDPOINTS, req.query.fn) ? ENDPOINTS[req.query.fn] : null;
  if (!ep) return res.status(404).json({ ok: false, error: "unknown endpoint" });
  const tenant = requireTenant(req, res);
  if (!tenant) return;
  if (req.method !== ep.method) {
    res.setHeader("Allow", ep.method);
    return res.status(405).json({ ok: false, error: "method not allowed" });
  }
  const path = ep.path(req.query);
  if (!path) return res.status(400).json({ ok: false, error: "bad request" });
  const base = (process.env.HUB_BASE_URL || "").replace(/\/+$/, "");
  if (!base) return res.status(503).json({ ok: false, error: "hub not configured" });

  const q = new URLSearchParams();
  for (const k of ep.query || []) if (typeof req.query[k] === "string" && req.query[k]) q.set(k, req.query[k]);
  const isPost = ep.method === "POST";
  try {
    const r = await fetch(`${base}${path}${q.size ? `?${q}` : ""}`, {
      method: ep.method,
      headers: {
        "X-API-Key": process.env.HUB_API_KEY || "",
        "X-Hub-User": tenant,
        ...(isPost ? { "Content-Type": "application/json" } : {}),
      },
      ...(isPost ? { body: JSON.stringify(req.body || {}) } : {}),
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.json();
    return res.status(r.status).json(data);
  } catch {
    // 오류 원문에는 내부 주소가 들어갈 수 있어 그대로 내보내지 않는다.
    return res.status(502).json({ ok: false, error: "hub unreachable" });
  }
}
