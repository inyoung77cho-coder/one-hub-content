// [ETF Phase4] 데이터 갱신현황 — 수집기별 마지막 실행(성공/실패)·시세/환율/마스터 최신성.
//   /api/pwa/etf/status(onehub-etf collection_log) 를 읽어 정직하게 표시(실패도 노출).
import { useEffect, useState } from "react";
import { cachedJson } from "../lib/quoteCache"; // [D6/문구] 화면 환산 환율(/api/fx/usdkrw) — ETF 상단·원장과 같은 값

const COLLECTOR_KO = {
  daily_price: "해외 ETF 시세(KIS)",
  manual_price: "해외 ETF 시세(수동)",
  domestic_price: "국내 ETF 시세",
  manual_fx: "환율(서버 수집·리포트용)",
  sample_holdings: "샘플 보유",
  etf_master: "ETF 마스터",
};

function ago(ts) {
  if (!ts) return "";
  try {
    const t = new Date(String(ts).replace(" ", "T") + "Z").getTime();
    const d = Math.floor((Date.now() - t) / 86400000);
    if (d <= 0) return "오늘";
    if (d === 1) return "어제";
    return `${d}일 전`;
  } catch (e) { return ""; }
}

// [D6/문구] 수집시각(run_at)은 SQLite datetime('now') = UTC 문자열 → KST 로 바꿔 "MM-DD HH:mm KST" 로 표시(UTC 는 title 에 병기).
function kstStamp(ts) {
  if (!ts) return "";
  const t = new Date(String(ts).replace(" ", "T") + "Z").getTime();
  if (!Number.isFinite(t)) return String(ts).slice(5, 16);
  const k = new Date(t + 9 * 3600000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
}
// [D6/문구] 날짜(YYYY-MM-DD)만 있는 값은 KST 달력 기준으로 며칠 전인지 센다(UTC 자정으로 읽으면 하루 어긋난다).
function agoDate(ymd) {
  const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const k = new Date(Date.now() + 9 * 3600000);
  const d = Math.round((Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000);
  if (d <= 0) return "오늘";
  if (d === 1) return "어제";
  return `${d}일 전`;
}

// [S60/자산] 서버 수집 지연 — 기준일 다음 날부터 서버 조회일까지의 평일 수(날짜는 엔진 기록과 같은 UTC).
//   해외 수집은 토 15:30 → 화 06:30 KST 가 원래 비어 있다. 그 공백은 1영업일로 세어지므로 지연이 아니다.
//   ★기준은 '지금'이 아니라 응답의 server_time 이다 — 서비스워커가 준 옛 응답을 '지연'으로 오판하지 않기 위해서.
const STALE_BIZ_DAYS = 2;
const utcDay = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};
function bizDaysLate(from, to) {
  const a = utcDay(from), b = utcDay(to);
  if (a == null || b == null) return null;
  let n = 0;
  for (let d = a + 86400000; d <= b && n < 99; d += 86400000) { const w = new Date(d).getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}
function staleItems(st) {
  const run = (name) => { const c = (st?.collectors || []).find((x) => x.collector === name); return c && c.status !== "FAIL" ? c.run_at : null; };
  return [["ETF 시세", st?.nav_date], ["해외 시세", run("daily_price")], ["국내 시세", run("domestic_price")]]
    .map(([name, base]) => ({ name, base: String(base || "").slice(0, 10), days: bizDaysLate(base, st?.server_time) }))
    .filter((x) => x.days != null && x.days >= STALE_BIZ_DAYS);
}

// [S60/자산] 환율 수집은 하나인데 엔진이 성공은 manual_fx, 실패는 fx 라는 이름으로 남긴다(kis_collector.collect_fx).
//   두 기록을 한 줄로 합치고 마지막 기록을 따른다 — 마지막이 실패면 실패로 보이고 마지막 성공 시각을 함께 적는다.
function mergeFx(list) {
  const ok = list.find((c) => c.collector === "manual_fx"), bad = list.find((c) => c.collector === "fx");
  const rest = list.filter((c) => c.collector !== "fx" && c.collector !== "sample_holdings");
  if (!bad || (ok && String(ok.run_at) >= String(bad.run_at))) return rest;
  const row = { ...bad, collector: "manual_fx", lastOk: ok?.run_at || null };
  return ok ? rest.map((c) => (c === ok ? row : c)) : [...rest, row];
}

// 응답이 만들어진 지 몇 분 됐나 — 모르면 null.
function ageMinutes(serverTime) {
  const m = String(serverTime || "").match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/);
  return m ? (Date.now() - new Date(`${m[1]}T${m[2]}:00Z`).getTime()) / 60000 : null;
}

export default function EtfDataStatus() {
  const [st, setSt] = useState(null);
  const [err, setErr] = useState(false);
  const [fx, setFx] = useState(null); // [D6/문구] { rate, date, source } — 화면 환산에 실제로 쓰는 환율
  useEffect(() => {
    cachedJson("/api/fx/usdkrw").then((d) => { if (d?.ok) setFx(d); }).catch(() => {});
  }, []);
  useEffect(() => {
    let alive = true, timer = null;
    const load = (again) => fetch("/api/pwa/etf/status")
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (!d || !d.collectors) { if (!again) setErr(true); return; }
        setSt(d);
        // [S60/자산] 서비스워커는 지난 방문 때의 응답을 먼저 준다. 10분 넘은 응답이면 뒤에서 갱신된 것을 한 번 더 읽는다.
        if (!again && ageMinutes(d.server_time) > 10) timer = setTimeout(() => load(true), 2500);
      })
      .catch(() => { if (alive && !again) setErr(true); });
    load(false);
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  if (err) return null;
  const cols = mergeFx(st?.collectors || []);
  const stale = staleItems(st);

  return (
    <section className="eds">
      <div className="eds-h">📡 데이터 갱신현황 <span className="eds-sub">ETF 시세·환율·마스터</span></div>
      {!st ? (
        <div className="eds-load">불러오는 중…</div>
      ) : (
        <>
          {stale.length > 0 && (
            <div className="eds-stale" role="status">⏱ 시세 지연 {Math.max(...stale.map((x) => x.days))}영업일
              <span>{stale.map((x) => `${x.name} ${x.base.slice(5)} 이후 서버 수집 없음`).join(" · ")}</span>
            </div>
          )}
          <div className="eds-top">
            <div className="eds-chip"><span>ETF 시세</span><b>{st.nav_date || "-"}</b><em>{ago(st.nav_date + " 00:00:00")}</em></div>
            <div className="eds-chip"><span>환율</span><b>{fx?.date || "-"}</b><em>{fx?.date ? agoDate(fx.date) : "확인 중"}</em></div>
            <div className="eds-chip"><span>종목 마스터</span><b>{st.master_count?.toLocaleString?.() || st.master_count || "-"}</b><em>종목</em></div>
          </div>
          <div className="eds-list">
            {cols.map((c, i) => (
              <div className={`eds-row ${c.status === "OK" ? "ok" : "fail"}`} key={i}>
                <span className="eds-dot" />
                <span className="eds-nm">{COLLECTOR_KO[c.collector] || c.collector}</span>
                <span className="eds-when" title={c.run_at ? `${String(c.run_at).slice(0, 16)} UTC` : undefined}>{kstStamp(c.run_at)} <em>{ago(c.run_at)}</em></span>
                <span className="eds-st">{c.status === "OK" ? `✓ ${c.rows || 0}건` : "⚠ 실패"}{c.lastOk ? <em className="eds-last"> 마지막 성공 {kstStamp(c.lastOk)}</em> : null}</span>
              </div>
            ))}
          </div>
          {cols.some((c) => c.status !== "OK") && (
            <div className="eds-warn">일부 수집이 실패했습니다 — 실시간 시세는 조회 시 별도 보정되지만, 최신 종가 반영이 지연될 수 있습니다.</div>
          )}
          <div className="eds-note">💱 <b>환율(fx)</b>은 원/달러(USD/KRW) 시세입니다 — 해외 ETF 평가액을 원화로 환산할 때 씁니다.{fx?.rate ? ` 화면 환산값 ${Number(fx.rate).toLocaleString(undefined, { maximumFractionDigits: 2 })}원 · ${fx.date || "기준일 미확인"} 기준${fx.source ? ` · ${fx.source}` : ""}(상단 환율과 같은 값).` : ""}</div>
          <div className="eds-note">시세는 화면 조회 시 실시간 재조회됩니다. ETF 시세 날짜·수집 목록은 서버 수집 기준 · {st.server_time}.</div>
        </>
      )}
      <style jsx>{`
        .eds { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card, 14px); padding: 16px; margin-bottom: 12px; box-shadow: var(--shadow-card); }
        .eds-h { font-size: 0.9rem; font-weight: 700; color: var(--color-ink); }
        .eds-sub { font-size: 0.68rem; font-weight: 700; color: var(--color-ink-3); margin-left: 6px; }
        .eds-load { font-size: 0.8rem; color: var(--color-ink-3); margin-top: 10px; }
        .eds-top { display: flex; gap: 8px; margin-top: 12px; }
        .eds-chip { flex: 1; background: var(--color-card-soft); border-radius: 11px; padding: 9px 10px; text-align: center; }
        .eds-chip span { display: block; font-size: 0.64rem; color: var(--color-ink-3); font-weight: 700; }
        .eds-chip b { display: block; font-size: 0.9rem; font-weight: 800; color: var(--color-ink); font-family: ui-monospace, monospace; margin-top: 2px; }
        .eds-chip em { font-style: normal; font-size: 0.6rem; color: var(--color-ink-3); }
        .eds-list { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; }
        .eds-row { display: flex; align-items: center; gap: 8px; font-size: 0.74rem; padding: 6px 0; }
        .eds-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
        .eds-row.ok .eds-dot { background: var(--color-success); }
        .eds-row.fail .eds-dot { background: var(--color-danger); }
        .eds-nm { flex: 1; color: var(--color-ink); font-weight: 700; }
        .eds-when { color: var(--color-ink-3); font-family: ui-monospace, monospace; font-size: 0.68rem; }
        .eds-when em { font-style: normal; margin-left: 4px; }
        .eds-st { font-weight: 800; font-size: 0.7rem; }
        .eds-row.ok .eds-st { color: var(--color-success); }
        .eds-row.fail .eds-st { color: var(--color-danger); }
        .eds-last { font-style: normal; font-weight: 600; font-size: 0.64rem; color: var(--color-ink-3); }
        .eds-stale { margin-top: 10px; font-size: 0.76rem; font-weight: 800; color: var(--color-warning-ink); background: var(--color-warning-soft); border-radius: 9px; padding: 8px 10px; line-height: 1.5; word-break: keep-all; }
        .eds-stale span { display: block; font-size: 0.68rem; font-weight: 600; }
        .eds-warn { margin-top: 10px; font-size: 0.72rem; color: var(--color-danger); background: var(--color-danger-soft); border-radius: 9px; padding: 8px 10px; line-height: 1.5; word-break: keep-all; }
        .eds-note { margin-top: 10px; font-size: 0.64rem; color: var(--color-ink-3); line-height: 1.5; word-break: keep-all; }
      `}</style>
    </section>
  );
}
