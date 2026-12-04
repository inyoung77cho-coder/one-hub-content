# -*- coding: utf-8 -*-
# daily_report_generator.py - ONE-HUB v1.0
# [S38 DC-2] 앱 게시용 기준본. .github/workflows/daily_publish.yml 이 저장소 체크아웃 루트에서
#   실행(python daily_report_generator.py)해 content/daily 에 쓰고 커밋한다 — 앱(lib/reports.js)이
#   읽는 쪽은 여기다. 판정: v1.0(요약만; 거래 상세·block_count 미포함)으로 auto_trade/ 쪽 v1.2보다
#   정보가 적다. auto_trade/daily_report_generator.py 는 서버 로컬 게시용이며 앱은 그 출력을 읽지 않는다.
# Windows UTF-8 설정
import sys
if sys.platform == "win32":
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

import os
import re
import sqlite3
import argparse
import textwrap
from datetime import date, datetime
from pathlib import Path

# [A5 12-04] anthropic·dotenv 가 없거나 깨져도 템플릿 리포트는 나가야 한다 — 지연·방어 import.
try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception as _e:  # pragma: no cover
    print(f"[WARN] dotenv 사용 불가: {type(_e).__name__}")

JOURNAL_DIR = Path.home() / "one_hub_journals"
# [2026-08-05] 이 스크립트는 GitHub Actions(daily_publish.yml)에서 저장소 체크아웃
# 루트를 cwd로 실행된다 — EC2 서버 전용 절대경로(/home/ubuntu/one-hub-publish/...)를
# 그대로 쓰면 그런 디렉터리가 없는 러너에서 즉시 실패했고(워크플로 "1분 13초 실패"의
# 원인), 설령 만들어져도 워크플로의 "Verify file"·"Commit and push" 단계가 확인하는
# 저장소 상대경로(content/daily/)와 아예 다른 곳에 쓰는 상황이었다.
OUTPUT_DIR  = Path("content/daily")
DB_PATH     = Path.home() / "trading.db"
DISCLAIMER  = "본 리포트는 투자 참고 자료이며 투자 권유가 아닙니다. 모든 투자 결과는 본인 책임입니다."


def _query_db(target_date: str) -> dict:
    # [A5 12-04] db_ok / summary_found / trades 를 더한다 — 템플릿 리포트가 '기본값'을
    #   확인된 수치처럼 쓰지 않도록(집 규칙). 기존 본문 경로의 동작은 그대로.
    result = {"regime": "SIDEWAYS", "heat_score": 50, "heat_grade": "COOL",
              "daily_pnl": 0, "trade_count": 0,
              "db_ok": False, "summary_found": False, "trades": None}
    if not DB_PATH.exists():
        print(f"[WARN] DB 없음 — 기본값 사용")
        return result
    try:
        conn = sqlite3.connect(str(DB_PATH))
        c = conn.cursor()
        c.execute("SELECT regime, daily_pnl, trade_count FROM daily_summary WHERE date LIKE ? ORDER BY id DESC LIMIT 1",
                  (f"{target_date}%",))
        row = c.fetchone()
        if row:
            result["regime"]      = row[0] or "SIDEWAYS"
            result["daily_pnl"]   = int(row[1] or 0)
            result["trade_count"] = int(row[2] or 0)
            result["summary_found"] = True
        result["db_ok"] = True
        try:
            c.execute("SELECT stock, action FROM trades WHERE date LIKE ? ORDER BY id ASC",
                      (f"{target_date}%",))
            result["trades"] = [(r[0] or "?", r[1] or "?") for r in c.fetchall()]
        except Exception as e:
            print(f"[WARN] trades 조회 실패: {e}")
        conn.close()
    except Exception as e:
        print(f"[WARN] DB 조회 실패: {e}")
    hs = result["heat_score"]
    if   hs >= 65: result["heat_grade"] = "HOT"
    elif hs >= 50: result["heat_grade"] = "WARM"
    elif hs >= 35: result["heat_grade"] = "COOL"
    else:          result["heat_grade"] = "COLD"
    return result


def _read_journal(target_date: str) -> str:
    path = JOURNAL_DIR / f"{target_date}.md"
    if not path.exists():
        print(f"[WARN] 저널 없음: {path} — stub 생성 모드")
        return ""
    with open(path, encoding="utf-8-sig") as f:
        return f.read()


def _extract_section(md: str, heading: str) -> str:
    pattern = rf"##\s+{re.escape(heading)}(.*?)(?=\n##\s|\Z)"
    m = re.search(pattern, md, re.DOTALL | re.IGNORECASE)
    return m.group(1).strip() if m else "_내용 없음_"


def _parse_journal(md: str) -> dict:
    return {
        "market":    _extract_section(md, "1. 시장 상황"),
        "judgment":  _extract_section(md, "2. 오늘의 판단"),
        "entry":     _extract_section(md, "3. 진입 근거"),
        "stop":      _extract_section(md, "4. 손절 이유"),
        "good":      _extract_section(md, "5. 잘한 점"),
        "mistakes":  _extract_section(md, "6. 실수"),
        "tomorrow":  _extract_section(md, "7. 내일 전략"),
        "ai_review": _extract_section(md, "9. AI 평가"),
        "stock_rev": _extract_section(md, "10. 종목별 리뷰"),
    }


_PCT_PATTERN = re.compile(r"[+-]?\d+\.?\d*\s*%")
_FORBIDDEN   = [re.compile(r"(지금\s*바로\s*매수|무조건\s*오른다|확실한\s*수익)", re.IGNORECASE)]


def _sanitize(text: str) -> str:
    def replace_pct(m):
        val = float(m.group(0).replace("%", "").strip())
        if val > 0.3:    return "▲ 상승"
        elif val < -0.3: return "▼ 하락"
        return "➖ 보합"
    text = _PCT_PATTERN.sub(replace_pct, text)
    for pat in _FORBIDDEN:
        text = pat.sub("[편집됨]", text)
    return text


NO_INSIGHT = "AI 인사이트 없음"


class _NoApiKey(RuntimeError):
    pass


def _api_fail_reason(e: Exception) -> str:
    """사유 한 줄 — 예외 클래스명과 HTTP 상태만(요청·키 내용은 싣지 않는다)."""
    if isinstance(e, _NoApiKey):
        return "CLAUDE_API_KEY 미설정"
    status = getattr(e, "status_code", None)
    return f"Claude API 실패({type(e).__name__}{' ' + str(status) if status else ''})"


def _generate_insight_safe(target_date: str, db: dict, sections: dict):
    """(insight 또는 None, 실패 사유 또는 None). 어떤 예외도 밖으로 내보내지 않는다."""
    try:
        return _generate_insight(target_date, db, sections), None
    except Exception as e:
        print(f"[WARN] Claude API 호출 실패: {e}")
        return None, _api_fail_reason(e)


def _generate_insight(target_date: str, db: dict, sections: dict) -> str:
    # [A5 12-04] 실패 시 그럴듯한 기본 문장을 인사이트처럼 넣지 않는다 — 예외를 올려
    #   _generate_insight_safe 가 'AI 인사이트 없음' + 사유로 바꾼다.
    api_key = os.getenv("CLAUDE_API_KEY") or os.getenv("ANTHROPIC_API_KEY")
    if not api_key:
        raise _NoApiKey("CLAUDE_API_KEY 미설정")

    market_snippet  = sections.get("market",   "")[:400]
    mistake_snippet = sections.get("mistakes", "")[:300]
    good_snippet    = sections.get("good",     "")[:300]

    prompt = f"""당신은 ONE-HUB의 AI 투자 코치입니다.
오늘의 운영 데이터를 분석하고 핵심 인사이트를 한 줄로 작성해주세요.

날짜: {target_date}
Regime: {db['regime']} | Heat: {db['heat_score']}/100 ({db['heat_grade']})
매매 건수: {db['trade_count']}건
결과: {'수익' if db['daily_pnl'] > 0 else '손실' if db['daily_pnl'] < 0 else '보합'}

시장 요약: {market_snippet}
잘한 점: {good_snippet}
실수: {mistake_snippet}

규칙:
- 반드시 한 문장, 100자 이내
- 수익/손실 금액이나 % 포함 절대 금지
- 오늘의 시장·판단·학습 중 가장 중요한 교훈 1가지
- 직장인 투자자가 공감할 수 있는 실용적 언어

인사이트 한 줄만 출력하세요 (따옴표 없이):"""

    import anthropic
    client  = anthropic.Anthropic(api_key=api_key)
    message = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=150,
        messages=[{"role": "user", "content": prompt}]
    )
    raw = message.content[0].text.strip().strip('"\'「」')
    if not raw:
        raise ValueError("빈 응답")
    if len(raw) > 100:
        raw = raw[:97] + "..."
    print(f"[INSIGHT] {raw}")
    return raw


def _pnl_emoji(pnl: int) -> str:
    if pnl > 0:   return "📈"
    elif pnl < 0: return "📉"
    return "➖"


def _build_front_matter(target_date: str, db: dict, insight: str,
                        template: bool = False, journal_ok: bool = True,
                        insight_ok: bool = True) -> str:
    safe_insight = insight.replace('"', '\\"')
    if template:
        # [A5 12-04] 템플릿 리포트: 확인 못 한 값은 기본값(SIDEWAYS·0건·Heat 50) 대신 미확인으로 쓴다.
        known   = db.get("summary_found", False)
        regime  = db["regime"] if known else "UNKNOWN"
        tc      = str(db["trade_count"]) if known else '"-"'
        emoji   = _pnl_emoji(db["daily_pnl"]) if known else "-"
        tags_inline = ", ".join(f'"{t}"' for t in ["자동매매", "ONE-HUB", "템플릿리포트", regime])
        return (
            "---\n"
            f'title: "ONE-HUB 운영일지 {target_date}"\n'
            f'date: "{target_date}"\n'
            f'slug: "daily-{target_date}"\n'
            f'category: "daily"\n'
            f'regime: "{regime}"\n'
            f'pnl_emoji: "{emoji}"\n'
            f'trade_count: {tc}\n'
            f'tags: [{tags_inline}]\n'
            f'insight: "{safe_insight}"\n'
            f'report_mode: "template"\n'
            f'journal: "{"ok" if journal_ok else "missing"}"\n'
            f'ai_insight: {"true" if insight_ok else "false"}\n'
            f'published: true\n'
            "---"
        )

    tags_list   = ["자동매매", "AI투자", "ONE-HUB", db["regime"]]
    tags_inline = ", ".join(f'"{t}"' for t in tags_list)
    emoji       = _pnl_emoji(db["daily_pnl"])

    return (
        "---\n"
        f'title: "ONE-HUB 운영일지 {target_date}"\n'
        f'date: "{target_date}"\n'
        f'slug: "daily-{target_date}"\n'
        f'category: "daily"\n'
        f'regime: "{db["regime"]}"\n'
        f'heat_score: {db["heat_score"]}\n'
        f'heat_grade: "{db["heat_grade"]}"\n'
        f'pnl_emoji: "{emoji}"\n'
        f'trade_count: {db["trade_count"]}\n'
        f'tags: [{tags_inline}]\n'
        f'insight: "{safe_insight}"\n'
        f'published: true\n'
        "---"
    )


def _build_template(target_date: str, db: dict, insight_line: str, journal_ok: bool) -> str:
    """[A5 12-04] 일지 없음(또는 AI 실패)에도 발행되는 템플릿 리포트 — 수치·보유·스케줄만.
    확인 못 한 값은 '확인 불가'로 쓰고 기본값을 사실처럼 쓰지 않는다(집 규칙)."""
    UNK = "확인 불가"
    db_ok, known = db.get("db_ok", False), db.get("summary_found", False)
    pnl = db["daily_pnl"]

    notices = []
    if not journal_ok:
        notices.append("> ⚠️ **일지 수집 실패** — 오늘 운영일지(EC2)를 가져오지 못해 "
                       "수치·보유·스케줄만 담은 템플릿 리포트로 게시합니다.")
    if not db_ok:
        notices.append("> ⚠️ **매매 DB 수집 실패** — trading.db 를 가져오지 못해 수치를 확인하지 못했습니다.")
    notice_block = ("\n>\n".join(notices) + "\n\n---\n\n") if notices else ""

    if known:
        regime_v = db["regime"]
        trades_v = f"{db['trade_count']}건"
        result_v = f"{_pnl_emoji(pnl)} {'수익권' if pnl > 0 else '손실권' if pnl < 0 else '보합'}"
        summary_note = ""
    else:
        regime_v = trades_v = result_v = UNK
        summary_note = ("\n*해당 날짜 집계(daily_summary)가 DB에 없습니다 — 장 마감 집계 전이거나 휴장일일 수 있습니다.*\n"
                        if db_ok else "")

    trades = db.get("trades")
    if trades is None:
        trade_lines = f"- 체결 기록: {UNK}"
    elif not trades:
        trade_lines = "- 체결 기록: 이 날짜 체결 없음(DB 기준)"
    else:
        trade_lines = "\n".join(f"- {stock} · {action}" for stock, action in trades)

    return f"""## ONE-HUB Insight

> {insight_line}

---

{notice_block}## 오늘의 수치

| 항목 | 상태 |
|------|------|
| Market Regime | {regime_v} |
| 매매 건수 | {trades_v} |
| 오늘 결과 | {result_v} |
{summary_note}
---

## 체결·보유

{trade_lines}

- 보유 현황: 이 생성 경로(GitHub Actions)는 계좌 보유를 조회하지 않습니다 — 앱 자산 화면에서 확인하세요.

---

## 스케줄

- 국내 정규장 09:00–15:30 (KST). 휴장일 여부는 이 리포트에서 확인하지 않았습니다.
- 정본 일간 리포트는 EC2 가 거래일 16:40 에 자동 업로드합니다. 이 파일은 수동 실행(GitHub Actions)으로 만든 템플릿 리포트입니다.

---

<sub>{DISCLAIMER}<br>ONE-HUB 템플릿 리포트 | {datetime.now().strftime('%Y-%m-%d %H:%M')} 자동 생성</sub>"""


def _build_body(target_date: str, db: dict, sections: dict, insight: str) -> str:
    pnl    = db["daily_pnl"]
    regime = db["regime"]
    regime_emoji = {"BULL": "🟢", "BEAR": "🔴", "SIDEWAYS": "🟡"}.get(regime, "⚪")
    emoji  = _pnl_emoji(pnl)

    def s(key): return _sanitize(sections.get(key, "_내용 없음_"))

    return f"""## ONE-HUB Insight

> **{insight}**

---

## 오늘의 시장

{s('market')}

---

## AI 매매 판단

{s('judgment')}

| 항목 | 상태 |
|------|------|
| Regime | {regime_emoji} {regime} |
| Heat Score | {db['heat_score']}/100 ({db['heat_grade']}) |
| 오늘 결과 | {emoji} {'수익권' if pnl > 0 else '손실권' if pnl < 0 else '보합'} |
| 매매 건수 | {db['trade_count']}건 |

---

## 체결 내역

{s('entry')}

---

## 실패 분석 (핵심)

{s('mistakes')}

{s('stop')}

---

## 잘한 판단

{s('good')}

---

## 내일 시나리오

{s('tomorrow')}

---

## AI 평가

{s('ai_review')}

---

## 종목별 리뷰

{s('stock_rev')}

---

## ONE-HUB Insight (다시보기)

> **{insight}**

*#ONE-HUB #자동매매 #AI투자 #{regime}*

---

<sub>{DISCLAIMER}<br>ONE-HUB v7.0 | {datetime.now().strftime('%Y-%m-%d %H:%M')} 자동 생성</sub>"""


def _write_gh_outputs(**kv) -> None:
    """GitHub Actions step output(있을 때만). 값은 한 줄로 — 비밀값은 싣지 않는다."""
    path = os.getenv("GITHUB_OUTPUT")
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as f:
            for k, v in kv.items():
                f.write(f"{k}={str(v).replace(chr(10), ' ').replace(chr(13), ' ')}\n")
    except Exception as e:
        print(f"[WARN] GITHUB_OUTPUT 기록 실패: {type(e).__name__}")


def generate(target_date: str, dry_run: bool = False) -> str:
    print(f"\n{'='*60}")
    print(f"[ONE-HUB] daily_report_generator 실행: {target_date}")
    print(f"{'='*60}")

    print("[1/5] DB 데이터 조회 중...")
    db = _query_db(target_date)
    print(f"      Regime={db['regime']}, Heat={db['heat_score']}, "
          f"PnL={'▲' if db['daily_pnl'] > 0 else '▼' if db['daily_pnl'] < 0 else '➖'}, "
          f"Trades={db['trade_count']}")

    print("[2/5] 저널 파일 읽기...")
    try:
        raw_md = _read_journal(target_date)
    except Exception as e:
        print(f"[WARN] 저널 읽기 실패: {type(e).__name__} — 템플릿 리포트로 진행")
        raw_md = ""
    sections   = _parse_journal(raw_md) if raw_md else {}
    journal_ok = bool(raw_md)
    print(f"      저널 길이: {len(raw_md):,}자")

    print("[3/5] Claude API — ONE-HUB Insight 생성 중...")
    insight, insight_reason = _generate_insight_safe(target_date, db, sections)
    insight_ok = insight is not None
    if insight_ok:
        insight_fm = insight_line = insight
    else:
        # [A5 12-04] AI 실패는 '발행 실패'로 번지지 않는다 — 본문에 'AI 인사이트 없음'과 사유를 명시.
        insight_fm   = NO_INSIGHT
        insight_line = f"{NO_INSIGHT} — {insight_reason}"
        print(f"[WARN] {insight_line}")

    print("[4/5] 웹용 Markdown 조립 중...")
    template = not journal_ok
    body = None
    if not template:
        try:
            body = _build_body(target_date, db, sections, insight_line)
        except Exception as e:
            print(f"[WARN] 본문 조립 실패: {type(e).__name__} — 템플릿 리포트로 대체")
            template = True
    if template:
        body = _build_template(target_date, db, insight_line, journal_ok)
    front_matter = _build_front_matter(target_date, db, insight_fm, template=template,
                                       journal_ok=journal_ok, insight_ok=insight_ok)
    full_md      = f"{front_matter}\n\n{body}\n"
    mode = "template" if template else "full"
    print(f"      mode={mode} journal={'ok' if journal_ok else 'missing'} "
          f"insight={'ok' if insight_ok else 'missing'}")
    _write_gh_outputs(mode=mode,
                      journal="ok" if journal_ok else "missing",
                      insight="ok" if insight_ok else "missing",
                      insight_reason=insight_reason or "")

    if dry_run:
        print("[5/5] DRY-RUN — content/daily 저장 건너뜀")
        # [A5 12-04] dry_run 도 결과물을 남겨 Verify 가 '파일 없음 = 실패'를 그대로 판정하게 한다.
        preview_dir = os.getenv("DAILY_PREVIEW_DIR")
        if preview_dir:
            p = Path(preview_dir)
            p.mkdir(parents=True, exist_ok=True)
            (p / f"{target_date}.md").write_text(full_md, encoding="utf-8")
            print(f"      미리보기 저장: {p / f'{target_date}.md'}")
        print("\n" + "-"*40)
        for line in full_md.splitlines()[:30]:
            print(line)
    else:
        print("[5/5] 파일 저장 중...")
        out_dir = OUTPUT_DIR
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"{target_date}.md"
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(full_md)
        print(f"\n✅ 저장 완료: {out_path}")
        print(f"   크기: {len(full_md):,}자 | {len(full_md.encode('utf-8')):,} bytes")

    return full_md


def _validate_date(s: str) -> str:
    try:
        datetime.strptime(s, "%Y-%m-%d")
        return s
    except ValueError:
        raise argparse.ArgumentTypeError(f"날짜 형식 오류: {s}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ONE-HUB Daily Report Generator")
    parser.add_argument("--date", "-d", type=_validate_date,
                        default=date.today().isoformat())
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        generate(target_date=args.date, dry_run=args.dry_run)
    except KeyboardInterrupt:
        print("\n[중단]")
        sys.exit(0)
    except Exception as e:
        print(f"\n[ERROR] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
