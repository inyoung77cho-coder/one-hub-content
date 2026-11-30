// [N1/버니] 대화 답 후검증 재설계 · 거절 사유 집계 — 단위 검증
// 실행: node --import ./scripts/extless-loader.mjs scripts/chatValidate.test.mjs
let P = 0, F = 0; const chk = (n, c) => { console.log((c ? "PASS " : "FAIL ") + n); c ? P++ : F++; };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = new EventTarget();
const E = await import("../lib/assetExplain.js");
const { buildChatFacts } = await import("../lib/bunnyHome.js");

// 사실표 — 오늘 분해(환율 +23만 · 시장 +976만 · 고유 +94만) + 내 자산(운용자산 16.36억 · ETF 비중 37%)
const facts = buildChatFacts("반도체 섹터 −2만 · 환율 +23만 · 시장 +976만 · 종목 고유 +94만", null, { names: ["SMH"], text: "" },
  { text: "운용자산 16.36억 · ETF 비중 37% · 현금 0.47억", names: ["SMH", "QQQ"] });
const src = [{ title: "로이터: 반도체 약세", url: "https://example.com/a", at: "2026-11-29" }];
const V = (t, o) => E.validateChat(t, facts, o);

// §5-2 '영향이' — 출처 없어도 통과(경제 일상어 제외)
chk("§5-2 환율 영향이 23만원 → 통과", V("환율 영향이 23만원 정도였어요.").ok);
// §5-1 출처 있는 원인 → 통과 / 출처 없는 원인 단정 → causal
chk("§5-1 출처 있는 원인(때문) → 통과", V("반도체가 엔비디아 실적 발표 때문에 약했어요.", { sources: src, basis: "기사" }).ok);
chk("§5-1 출처 없는 원인(때문) → causal", V("반도체가 금리 때문에 빠졌어요.").reason === "causal");
// §5-3 해석·평가 → 통과
chk("§5-3 해석·평가(비중이 높은 편) → 통과", V("ETF 비중이 37%로 높은 편이에요. 한쪽에 몰려 있어 보여요.", { basis: "버니 판단" }).ok);
// 조언 — 매매·비중 동사 + 권유 어미
chk("조언(비중 줄이세요) → advice", V("SMH 비중을 줄이세요.").reason === "advice");
chk("조언은 출처가 있어도 막는다", V("이번 기회에 사세요.", { sources: src }).reason === "advice");
chk("완곡 권유(매수하는 것도 방법이에요) → advice", V("지금은 SMH를 조금 더 매수하는 것도 방법이에요.").reason === "advice");
chk("띄어쓴 권유(비중을 줄여 보세요) → advice", V("ETF 비중을 줄여 보세요.").reason === "advice");
chk("평가(비중이 고르게 나뉘어 좋아요) → 통과", V("비중이 고르게 나뉘어 있어 좋아요.").ok);
chk("사실표·팔로우 같은 낱말은 조언 아님", V("사실표 숫자를 함께 보세요.").ok);
chk("반올림끼리 조합 금지(620−90=530) → unknown_number", E.validateChat("반도체가 530만 빠졌어요.", { text: "오늘 변화 −616만 · 환율 +90만", names: [], allowedNumbers: E.allowedNumbersOf("오늘 변화 −616만 · 환율 +90만") }).reason === "unknown_number");
chk("띄어쓴 매수(사 두는 게 좋겠어요) → advice", V("SMH를 사 두는 게 좋겠어요.").reason === "advice");
chk("매매 허락형(사도 괜찮아요·팔아도 됩니다) → advice", V("지금 사도 괜찮아 보여요.").reason === "advice" && V("팔아도 됩니다.").reason === "advice");
chk("평가(비중이 높아도 괜찮아요)·사기 낱말 → 통과", V("비중이 높아도 괜찮아요.").ok && V("사기를 조심하세요.").ok);
chk("검토·가능성 단어만으로는 조언 아님", V("반등 가능성은 더 검토가 필요해 보여요.").ok);
// §5-5 금액 숫자 — 사실표 밖이면 거절(출처 있어도)
chk("§5-5 사실표 밖 금액 → unknown_number", V("평가액이 1,234만원 늘었어요.").reason === "unknown_number");
chk("§5-5 출처가 있어도 원화 금액은 검사", V("평가액이 1,234만원 늘었어요.", { sources: src }).reason === "unknown_number");
chk("두 숫자 합(23+976=999만) → 통과", V("환율과 시장을 합치면 999만원이에요.").ok);
chk("두 숫자 차(976−94=882만) → 통과", V("시장에서 고유를 빼면 882만원이에요.").ok);
chk("비중 % 사실표 밖 → unknown_number", V("ETF 비중이 52%예요.").reason === "unknown_number");
chk("비중 % 사실표 안 → 통과", V("ETF 비중은 37%예요.").ok);
// 날짜·개수·연도·등락 % — 새로 허용
chk("날짜·개수·등락% → 통과", V("11월 27일에 3종목이 2.5% 올랐어요.").ok);
chk("연도 → 통과", V("2025년보다 움직임이 커요.").ok);
// 이름 — 출처 있으면 통과, 없으면 사실표 안만
chk("출처 없는 사실표 밖 영문 → unknown_name", V("TSLA 가 움직였어요.").reason === "unknown_name");
chk("출처 있는 영문·회사 → 통과", V("NVDA 와 엔비디아 소식이 있었어요.", { sources: src }).ok);
// 외화 금액 — 출처 있을 때만
chk("외화(300억 달러) 출처 있음 → 통과", V("엔비디아 매출이 300억 달러였어요.", { sources: src }).ok);
chk("외화(300억 달러) 출처 없음 → 거절", !V("엔비디아 매출이 300억 달러였어요.").ok);
// 길이
chk("700자 초과 → too_long", V("가".repeat(701)).reason === "too_long");
chk("상한 상수 700·8", E.CHAT_MAX_CHARS === 700 && E.CHAT_MAX_SENTENCES === 8);
// 거절 문구
chk("advice → CHAT_REPLY_ADVICE", E.chatReplyFor("advice") === E.CHAT_REPLY_ADVICE);
chk("그 밖 → 접음 문구", E.chatReplyFor("unknown_number") === "제가 확인한 숫자와 어긋나 이 답은 접었어요. 다시 물어봐 주세요.");
// 설명 레이어(S54)는 그대로 — '영향이'·'검토'는 여전히 막힌다
const f54 = { text: "환율 +23만", names: [], allowedNumbers: E.allowedNumbersOf("환율 +23만") };
chk("S54 validateExplain 은 그대로('영향이' 거절)", E.validateExplain("환율 영향이 23만이에요.", f54).ok === false);

// N1-5 거절 사유 집계 — 단일 키 + 내부 trader · 30일
const T = Date.parse("2026-11-30T05:00:00Z");
E.bumpChatReject("advice", "A", T); E.bumpChatReject("advice", "A", T); E.bumpChatReject("unknown_number", "A", T); E.bumpChatReject("causal", "B", T);
const m = JSON.parse(localStorage.getItem(E.CHAT_REJECT_KEY));
chk("키 이름·모양 { 날짜: { trader: { 사유: n } } }", E.CHAT_REJECT_KEY === "onehub_bunny_chat_reject" && m["2026-11-30"].A.advice === 2 && m["2026-11-30"].B.causal === 1);
chk("trader 별 합계(A)", JSON.stringify(E.readChatRejectTotals("A", T)) === JSON.stringify({ advice: 2, unknown_number: 1 }));
m["2026-10-01"] = { A: { advice: 9 } }; localStorage.setItem(E.CHAT_REJECT_KEY, JSON.stringify(m));
chk("30일 밖은 합계에서 제외", E.readChatRejectTotals("A", T).advice === 2);
E.bumpChatReject("empty", "A", T);
chk("올릴 때 30일 밖 정리", !("2026-10-01" in JSON.parse(localStorage.getItem(E.CHAT_REJECT_KEY))));

console.log(`\n${P} PASS / ${F} FAIL`);
process.exit(F ? 1 : 0);
