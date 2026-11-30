// pages/api/ops/news.js — 운영자 전용: 뉴스 엔진(onehub-news, :5004) 게시물 조회/생성/수정.
//   미들웨어가 /api/ops/* 를 admin 강제(비-admin 403). pages/api/ops/board.js(부동산)와 동일 패턴.
//   GET  ?status=draft|published|hidden(선택) → 관리용 목록(전 상태 노출, /today/news는 published만)
//   POST { id, ...patch }                    → 수정(category/headline/summary_md/importance/pinned/status)
//   POST { category, headline, summary_md, importance, pinned, status } (id 없음) → 새 뉴스 생성
//   [2026-12-01] 텔레그램 봇 없이 웹에서 뉴스를 바로 등록할 수 있게 생성 경로를 추가.
//     엔진이 POST /admin/news(생성)를 아직 지원하지 않으면 4xx/5xx 를 그대로 삼키지 않고
//     운영자가 원인을 알 수 있는 문장으로 돌려준다(화면은 그대로 두면 엔진 지원 후 바로 동작).
import { verifySession, SESSION_COOKIE } from "../../../lib/auth";
import { tenantFromSession } from "../../../lib/tenant";

const NEWS_API = process.env.NEWS_API_URL || "http://54.180.54.132:5004";
const NEWS_ADMIN_TOKEN = process.env.NEWS_ADMIN_TOKEN || "";

// pages/pwa/board-admin.js 의 NEWS_CATEGORIES 와 같은 목록 — 오타·임의 카테고리가 엔진에 들어가지 않게 서버에서도 검사.
const NEWS_CATEGORIES = ["markets", "realestate", "etf", "onehub_ai", "global", "macro", "policy", "affairs"];
const NEWS_STATUSES = ["draft", "published", "hidden"];
const HEADLINE_MAX = 200;

function parseCookies(header) {
  const out = {};
  (header || "").split(";").forEach((p) => {
    const i = p.indexOf("=");
    if (i > -1) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  return out;
}

async function requireAdmin(req, res) {
  const session = await verifySession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  const t = session ? tenantFromSession(session) : null;
  if (!t || t.role !== "admin") { res.status(403).json({ ok: false, error: "forbidden" }); return null; }
  return t;
}

// 새 뉴스 입력값 정리 — 화면(폼)과 API 양쪽에서 같은 규칙을 쓰도록 한 곳에 모은다.
function normalizeNewNews(body) {
  const b = body || {};
  const category = String(b.category || "").trim();
  const headline = String(b.headline || "").trim();
  const summary_md = String(b.summary_md || "").trim();
  const importanceRaw = Number(b.importance);
  const importance = Number.isFinite(importanceRaw) ? Math.min(5, Math.max(1, Math.round(importanceRaw))) : 3;
  const status = NEWS_STATUSES.includes(b.status) ? b.status : "published";

  if (!NEWS_CATEGORIES.includes(category)) return { error: "섹션(카테고리)을 골라 주세요." };
  if (!headline) return { error: "헤드라인을 입력해 주세요." };
  if (headline.length > HEADLINE_MAX) return { error: `헤드라인은 ${HEADLINE_MAX}자 이내로 입력해 주세요.` };

  return {
    item: {
      category,
      headline,
      summary_md,
      importance,
      pinned: !!b.pinned,
      status,
    },
  };
}

export default async function handler(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const hdr = { "Content-Type": "application/json", "X-Admin-Token": NEWS_ADMIN_TOKEN };

  try {
    if (req.method === "GET") {
      // [2026-08-16] 50건 고정이라 게시량이 많아지면 탭 숫자가 그 지점에서 멈춘 것처럼 보였음
      //   (실제로는 최신순으로 계속 갱신되고 있었음 — 오래된 항목이 창 밖으로 밀려날 뿐).
      //   백엔드 한도(200)에 여유를 두고 150으로 상향.
      const status = (req.query.status || "").toString();
      const qs = status ? `?status=${encodeURIComponent(status)}&limit=150` : "?limit=150";
      const r = await fetch(`${NEWS_API}/admin/news${qs}`, { headers: hdr, signal: AbortSignal.timeout(8000) });
      const body = await r.json().catch(() => null);
      if (!r.ok) return res.status(200).json({ ok: false, error: `뉴스엔진 ${r.status}: ${body?.detail || "알 수 없는 오류"}` });
      return res.status(200).json({ ok: true, items: Array.isArray(body) ? body : [] });
    }

    if (req.method === "POST") {
      const { id, ...patch } = req.body || {};

      // ── 생성: id 가 없으면 새 뉴스. 텔레그램 봇 대신 웹에서 바로 등록하는 경로.
      if (!id) {
        const { item, error } = normalizeNewNews(patch);
        if (error) return res.status(200).json({ ok: false, error });

        const r = await fetch(`${NEWS_API}/admin/news`, {
          method: "POST", headers: hdr, body: JSON.stringify(item), signal: AbortSignal.timeout(8000),
        });
        const d = await r.json().catch(() => null);
        if (!r.ok) {
          // 404/405 = 엔진에 생성 엔드포인트가 아직 없다(현재 엔진은 GET /admin/news, POST /admin/news/{id} 만 제공).
          //   405 를 "저장 실패"로 뭉뚱그리면 운영자가 입력을 의심하며 같은 화면을 반복하게 된다 — 원인을 문장으로 남긴다.
          if (r.status === 404 || r.status === 405 || r.status === 501) {
            return res.status(200).json({
              ok: false,
              error: `뉴스 엔진이 새 뉴스 생성 API를 지원하지 않습니다(HTTP ${r.status} · POST /admin/news). `
                + "onehub-news 엔진에 생성 엔드포인트가 추가되면 이 화면에서 그대로 등록됩니다. "
                + "그때까지는 아래 목록의 초안을 수정·게시하는 방법만 쓸 수 있습니다.",
            });
          }
          return res.status(200).json({ ok: false, error: `뉴스엔진 ${r.status}: ${d?.detail || d?.error || "등록 실패"}` });
        }
        return res.status(200).json({ ok: true, item: d });
      }

      // ── 수정: 기존 경로 그대로.
      const r = await fetch(`${NEWS_API}/admin/news/${encodeURIComponent(id)}`, {
        method: "POST", headers: hdr, body: JSON.stringify(patch), signal: AbortSignal.timeout(8000),
      });
      const d = await r.json().catch(() => ({ ok: false }));
      if (!r.ok) return res.status(200).json({ ok: false, error: d?.detail || "저장 실패" });
      // pages/pwa/today.js는 CSR(useEffect+fetch)라 별도 재검증 불필요 — 클라가 다음 로드에서 최신값을 받는다.
      return res.status(200).json({ ok: true, item: d });
    }

    return res.status(405).json({ ok: false, error: "method not allowed" });
  } catch (e) {
    return res.status(200).json({ ok: false, error: String(e) });
  }
}
