// [B2/버니] 금액 파싱 단위 테스트 — lib/parseAmountKo.js
// 실행: node scripts/parseAmountKo.test.mjs
//   ★지시서 §3 표의 네 줄(1억 7천 · 17000만 · 일억칠천만원쯤 · 1.7)을 그대로 포함한다.
import { parseAmountKo, fmtAmountKo, SKIP_RE } from "../lib/parseAmountKo.js";

let P = 0, F = 0;
const chk = (n, c, x) => { console.log((c ? "PASS " : "FAIL ") + n + (c || x === undefined ? "" : "  → " + JSON.stringify(x))); c ? P++ : F++; };
const uk = (t, want) => { const r = parseAmountKo(t); chk(`"${t}" → ${want}억`, r.ok && r.uk === want, r); };
const no = (t, reason) => { const r = parseAmountKo(t); chk(`"${t}" → ${reason}`, !r.ok && r.reason === reason, r); };

// ── 지시서 §3 표 ──
uk("1억 7천", 1.7);
uk("17000만", 1.7);
uk("일억칠천만원쯤", 1.7);
no("1.7", "no_unit");                 // 단위 없음 — 1.7억으로 추측하지 않는다

// ── 대화에서 나올 말투 ──
uk("한 1억 7천쯤", 1.7);
uk("1억7천만", 1.7);
uk("1억 7,000만", 1.7);
uk("1.7억", 1.7);
uk("1.7억 정도요", 1.7);
uk("대략 3억원이에요", 3);
uk("1억이에요", 1);                    // '이'를 2로 읽지 않는다
uk("이억", 2);
uk("삼억 오천", 3.5);
uk("오천만", 0.5);
uk("5천만원", 0.5);
uk("천만원", 0.1);
uk("백만원", 0.01);
uk("2,500만원쯤", 0.25);
uk("1억 7천 5백", 1.75);               // 1억 + 7,500만
uk("1억 5천 5백만", 1.55);
uk("1.5천만", 0.15);
uk("삼십억", 30);
uk("십억", 10);
uk("10조", 100000);                    // 파싱은 한다 — 범위 검사는 대화 쪽(되묻기)
uk("일조 이천억", 12000);
uk("17000000원", 0.17);
uk("17,000,000 원", 0.17);
uk("5만3천", 0.0005);                  // 5만 + 3천원 = 53,000원 → 억 4자리 반올림
// ── 추측하지 않는 것 ──
no("1700", "no_unit");
no("7천", "no_unit");                  // 7천원? 7천만? — 되묻는다
no("1,700", "no_unit");
no("2억에서 3억", "unparsed");          // 금액이 둘
no("억", "unparsed");
no("주식이요", "unparsed");
no("모르겠어요", "skip");
no("잘 모르겠어요", "skip");
no("건너뛸게요", "skip");
no("없어요", "skip");
no("나중에 할게요", "skip");
no("0억", "zero");
// ── 표기 ──
chk("표기 1.7억", fmtAmountKo(170000000) === "1.7억", fmtAmountKo(170000000));
chk("표기 1.755억 → 1.76억(1억 7,550만)", fmtAmountKo(175500000) === "1.76억(1억 7,550만)", fmtAmountKo(175500000));
chk("표기 7,000만", fmtAmountKo(70000000) === "7,000만", fmtAmountKo(70000000));
chk("표기 10조", fmtAmountKo(1e13) === "10조", fmtAmountKo(1e13));
chk("표기 1조 2,000억", fmtAmountKo(1.2e12) === "1조 2,000억", fmtAmountKo(1.2e12));
chk("건너뛰기 정규식", SKIP_RE.test("패스") && !SKIP_RE.test("1억"));

console.log(`\n${P} PASS · ${F} FAIL`);
if (F) process.exit(1);
