import { test } from "node:test";
import assert from "node:assert/strict";
import {
  localDate, localTime, daysBetween, shiftDate, weekStart, weekday, shiftMonth, monthWeeks, volume, fmtVol, modeOf, measure, fmtMeasure, fmtSet, totalReps, bestSet, historyOf, weeklyTrend, monthlyTrend, hints,
  todayBlock, sessionAt, visibleExercises, lastEntryId, toLogText, parseLogText, defaultDoc, newExercise, slugId, removeExercise, restoreExercise,
  renameExercise, findByName, sameNameGroups, mergeSameNames, mergeExercise, chestBack, splitChestBack, setStep, stepOf, DEFAULT_STEP, ParseError,
  DEFAULT_DAYS, LEGACY_DAYS, ANY_NAME, HYBRID_NAME, setAnyDay, setHybrid, setCheck, setBand, setDone, DONE_SET, lastDone, stalestFirst, dayName, nextDay, nextAfter, setRoutine, setRunDay, sessionDay, todayDay, setRun, addDay, renameDay, moveDay, removeDay,
} from "../src/logic.ts";
import type { SetRec, Doc, HistItem, Session } from "../src/logic.ts";

// ---------- 도우미 ----------

const S = (s: string): SetRec[] => s.split(" ").map(tok => {
  const [kg, reps] = tok.split("x").map(Number);
  return { kg, reps };
});
const H = (...items: [string, string][]): HistItem[] => items.map(([date, sets]) => ({ date, sets: S(sets) })); // 최신 우선
const TODAY = "2026-09-08";

// ---------- 날짜·시각 ----------

test("localDate: 자정 30분은 그날(UTC였다면 전날); localTime HH:MM", () => {
  assert.equal(localDate(new Date(2026, 8, 7, 0, 30)), "2026-09-07");
  assert.equal(localTime(new Date(2026, 8, 7, 18, 5)), "18:05");
});
test("daysBetween / shiftDate / weekStart(월요일) / weekday", () => {
  assert.equal(daysBetween("2026-09-07", "2026-09-27"), 20);
  assert.equal(shiftDate("2026-08-30", 3), "2026-09-02");
  assert.equal(weekStart("2026-09-08"), "2026-09-07"); // 화 → 월
  assert.equal(weekStart("2026-09-07"), "2026-09-07"); // 월
  assert.equal(weekStart("2026-09-13"), "2026-09-07"); // 일 → 같은 주 월
  assert.equal(weekday("2026-09-08"), "화");
});

test("shiftMonth / monthWeeks: 월요일 시작 주, 앞뒤 달 칸 포함, 해 넘김", () => {
  assert.equal(shiftMonth("2026-10", 1), "2026-11");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  const oct = monthWeeks("2026-10"); // 10/1 목요일
  assert.equal(oct.length, 5);
  assert.deepEqual([oct[0][0], oct[0][3], oct[4][6]], ["2026-09-28", "2026-10-01", "2026-11-01"]);
  assert.ok(oct.every(w => w.length === 7));
  const jun = monthWeeks("2026-06"); // 6/1 월요일
  assert.deepEqual([jun[0][0], jun[jun.length - 1][6]], ["2026-06-01", "2026-07-05"]);
  assert.equal(monthWeeks("2026-02").length, 5); // 2/1 일요일 → 1/26 주부터
});

// ---------- 세트 요약·추세 ----------

test("volume: kg×횟수 합(소수 둘째 자리) / fmtVol 천 단위 쉼표 / bestSet: 무게 우선, 같으면 횟수", () => {
  assert.equal(volume(S("35x12 35x12 35x12 35x12")), 1680);
  assert.equal(volume(S("27.5x12 2.5x5")), 342.5);
  assert.equal(volume([]), 0);
  assert.equal(fmtVol(1680), "1,680");
  assert.equal(fmtVol(342.5), "342.5");
  assert.deepEqual(bestSet(S("40x8 42.5x5 42.5x6")), { kg: 42.5, reps: 6 });
  assert.equal(bestSet([]), null);
});
test("weeklyTrend: 주별 최고 총량·최고 세트·세션 수, 최신 주부터, 기록 있는 주만", () => {
  const hist = H(["2026-09-08", "62.5x8 62.5x7"], ["2026-09-03", "60x8 60x8"], ["2026-09-01", "60x6 60x6"], ["2026-08-20", "57.5x8"]);
  const w = weeklyTrend(hist);
  assert.deepEqual(w.map(p => [p.label, p.total, p.best, p.sessions]), [
    ["9/7~9/13", 937.5, { kg: 62.5, reps: 8 }, 1],
    ["8/31~9/6", 960, { kg: 60, reps: 8 }, 2],
    ["8/17~8/23", 460, { kg: 57.5, reps: 8 }, 1],
  ]);
  assert.equal(weeklyTrend(hist, 2).length, 2);
});
test("monthlyTrend: 월별", () => {
  const hist = H(["2026-09-08", "62.5x8"], ["2026-09-01", "60x6"], ["2026-08-20", "57.5x8"], ["2026-06-01", "50x5"]);
  assert.deepEqual(monthlyTrend(hist).map(p => [p.label, p.total, p.sessions]), [["2026년 9월", 500, 2], ["2026년 8월", 460, 1], ["2026년 6월", 250, 1]]);
});
test("hints: 공백·같은 총량 연속·직전 총량 변화(횟수만 늘어도 잡힘). 숫자 제안은 없음", () => {
  assert.deepEqual(hints([], null, TODAY), []);
  assert.deepEqual(hints(H(["2026-08-20", "60x8"]), "2026-08-20", TODAY), ["19일 만의 운동"]);
  const streak = H(["2026-09-05", "60x8 60x8"], ["2026-09-03", "60x8 60x8"], ["2026-09-01", "60x8 60x8"], ["2026-08-28", "57.5x8"]);
  assert.deepEqual(hints(streak, "2026-09-05", TODAY), ["총량 960 kg로 3세션 연속 (9/1부터)"]);
  const reps = H(["2026-09-05", "35x12 35x12 35x12 35x12"], ["2026-09-03", "35x12 35x12 35x12 35x11"]);
  assert.deepEqual(hints(reps, "2026-09-05", TODAY), ["직전 총량 1,680 kg, 그 전 1,645 kg (+35 kg)"]);
  assert.deepEqual(hints(H(["2026-09-05", "55x5"], ["2026-09-03", "60x8"]), "2026-09-05", TODAY), ["직전 총량 275 kg, 그 전 480 kg (-205 kg)"]);
  for (const h of hints(streak, "2026-08-01", TODAY)) assert.ok(!/다음|목표/.test(h));
});
test("무게 칸: setStep·stepOf, 기본값이면 줄 없음, step 줄 왕복(종목 줄 바로 뒤)", () => {
  const doc = defaultDoc("2026-10-01T10:00:00+09:00");
  assert.equal(stepOf(doc.exercises[0]), DEFAULT_STEP);
  assert.equal(setStep(doc, "squat", 5), true);
  assert.equal(setStep(doc, "bench", 1), true);
  assert.equal(setStep(doc, "nope", 5), false);
  assert.equal(setStep(doc, "squat", 0), false);
  assert.equal(stepOf(doc.exercises[0]), 5);
  doc.exercises[1].hidden = true;
  doc.sessions = [{ date: "2026-10-01", time: "18:00", entries: [{ id: "bench", sets: S("40x8") }] }];
  const text = toLogText(doc);
  assert.ok(text.includes("\n%% ex squat 스쿼트 %%\n%% step squat 5 %%\n%% hidden bench 벤치 %%\n%% step bench 1 %%\n%% ex row 바벨로우 %%\n"));
  assert.deepEqual(parseLogText(text), doc);
  assert.equal(setStep(doc, "squat", DEFAULT_STEP), true);
  assert.ok(!("step" in doc.exercises[0]) && !toLogText(doc).includes("step squat"));
  // 이름을 바꿔도 칸은 유지
  setStep(doc, "row", 5); renameExercise(doc, "row", "바벨 로우");
  assert.deepEqual(parseLogText(toLogText(doc)).exercises.find(e => e.id === "row"), { id: "row", name: "바벨 로우", hidden: false, step: 5 });
});
// ---------- 루틴·러닝 ----------

/** 기본 분할(가슴·등 d1 / 하체 d2 / 어깨·팔 d3). 가슴·등: bench, row / 하체: squat / 어깨·팔: ohp. deadlift·pullup은 루틴 밖. */
function routineDoc(): Doc {
  const doc = defaultDoc("2026-10-20T10:00:00+09:00");
  setRoutine(doc, "bench", "d1");
  setRoutine(doc, "row", "d1");
  setRoutine(doc, "squat", "d2");
  setRoutine(doc, "ohp", "d3");
  return doc;
}

test("stalestFirst: 한 번도 안 한 종목 먼저, 그다음 오래된 순, 같으면 파일 순서; 기준 날짜 이후 기록은 안 봄", () => {
  const doc = defaultDoc("x"); // squat bench row deadlift ohp pullup
  doc.sessions = [
    { date: "2026-11-01", time: null, entries: [{ id: "squat", sets: S("60x5") }, { id: "row", sets: S("40x8") }] },
    { date: "2026-11-03", time: null, entries: [{ id: "bench", sets: S("40x8") }] },
    { date: "2026-11-05", time: null, entries: [{ id: "squat", sets: S("60x5") }] },
    { date: "2026-11-11", time: null, entries: [{ id: "row", sets: S("40x8") }] }, // 오늘
  ];
  assert.equal(lastDone(doc, "squat", "2026-11-11"), "2026-11-05");
  assert.equal(lastDone(doc, "row", "2026-11-11"), "2026-11-01"); // 오늘 기록은 빼고
  assert.equal(lastDone(doc, "ohp", "2026-11-11"), null);
  const order = (ids: string[]) => stalestFirst(doc, doc.exercises.filter(e => ids.includes(e.id)), "2026-11-11").map(e => e.id);
  assert.deepEqual(order(["squat", "bench", "row", "ohp", "pullup"]), ["ohp", "pullup", "row", "bench", "squat"]);
  assert.deepEqual(stalestFirst(doc, [], "2026-11-11"), []);
  assert.deepEqual(doc.exercises.map(e => e.id), ["squat", "bench", "row", "deadlift", "ohp", "pullup"]); // 원본 순서는 그대로
});
test("기타·종합(anyday): 루틴 날과 함께 쓰지 않음, 순환에 끼지 않음, 줄 왕복, 형식 거부", () => {
  const doc = routineDoc(); // bench·row d1, squat d2, ohp d3
  assert.equal(ANY_NAME, "기타·종합");
  assert.equal(setAnyDay(doc, "nope", true), false);
  assert.equal(setAnyDay(doc, "deadlift", true), true);
  assert.equal(setAnyDay(doc, "row", true), true); // 루틴에 있던 종목을 옮기면 루틴 지정이 풀림
  const row = doc.exercises.find(e => e.id === "row")!;
  assert.deepEqual([row.any, row.routine], [true, undefined]);
  // 기타·종합만 한 날은 어느 루틴 날도 아니라 순서에 영향 없음
  doc.sessions = [
    { date: "2026-11-08", time: null, entries: [{ id: "bench", sets: S("60x8") }] },
    { date: "2026-11-09", time: null, entries: [{ id: "deadlift", sets: S("80x5 80x5") }] },
  ];
  assert.equal(sessionDay(doc, doc.sessions[1]), null);
  assert.equal(todayDay(doc, "2026-11-11"), "d2");
  // 가슴·등 + 데드리프트를 같이 해도 그날은 가슴·등
  assert.equal(sessionDay(doc, { date: "x", time: null, entries: [{ id: "deadlift", sets: S("80x5 80x5 80x5") }, { id: "bench", sets: S("60x8") }] }), "d1");
  const text = toLogText(doc);
  assert.ok(text.includes("\n%% ex row 바벨로우 %%\n%% anyday row %%\n%% ex deadlift 데드리프트 %%\n%% anyday deadlift %%\n"));
  assert.deepEqual(parseLogText(text), doc);
  // 다시 루틴 날로 옮기면 기타·종합에서 빠짐
  assert.equal(setRoutine(doc, "row", "d3"), true);
  assert.deepEqual([row.any, row.routine], [undefined, "d3"]);
  assert.equal(setAnyDay(doc, "deadlift", false), true);
  assert.ok(!toLogText(doc).includes("anyday"));
  rejects(HEAD + "%% anyday bench %%\n", 3, /anyday 줄 형식/);
  rejects(HEAD + "%% anyday squat x %%\n", 3, /anyday 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% anyday squat %%\n", 4, /기록보다 앞/);
  assert.equal(parseLogText(HEAD + "%% routine squat d1 %%\n%% anyday squat %%\n").exercises[0].routine, undefined);
});
test("하이브리드(hybrid): 루틴 날·기타·종합과 함께 쓰지 않음, 순환에 끼지 않음, 줄 왕복, 형식 거부", () => {
  const doc = routineDoc(); // bench·row d1, squat d2, ohp d3
  assert.equal(HYBRID_NAME, "하이브리드");
  assert.equal(setHybrid(doc, "nope", true), false);
  assert.equal(setAnyDay(doc, "deadlift", true), true);
  assert.equal(setHybrid(doc, "deadlift", true), true); // 기타·종합에서 옮기면 기타·종합이 풀림
  assert.equal(setHybrid(doc, "row", true), true);      // 루틴에 있던 종목을 옮기면 루틴 지정이 풀림
  const row = doc.exercises.find(e => e.id === "row")!;
  const dl = doc.exercises.find(e => e.id === "deadlift")!;
  assert.deepEqual([row.hybrid, row.routine, dl.hybrid, dl.any], [true, undefined, true, undefined]);
  // 하이브리드만 한 날은 어느 루틴 날도 아니라 순서에 영향 없음
  doc.sessions = [
    { date: "2026-11-08", time: null, entries: [{ id: "bench", sets: S("60x8") }] },
    { date: "2026-11-09", time: null, entries: [{ id: "deadlift", sets: S("0x1") }] },
  ];
  assert.equal(sessionDay(doc, doc.sessions[1]), null);
  assert.equal(todayDay(doc, "2026-11-11"), "d2");
  const text = toLogText(doc);
  assert.ok(text.includes("\n%% ex row 바벨로우 %%\n%% hybrid row %%\n%% ex deadlift 데드리프트 %%\n%% hybrid deadlift %%\n"));
  assert.ok(!text.includes("anyday"));
  assert.deepEqual(parseLogText(text), doc);
  // 기타·종합이나 루틴 날로 옮기면 하이브리드에서 빠짐
  assert.equal(setAnyDay(doc, "deadlift", true), true);
  assert.deepEqual([dl.hybrid, dl.any], [undefined, true]);
  assert.equal(setRoutine(doc, "row", "d3"), true);
  assert.deepEqual([row.hybrid, row.routine], [undefined, "d3"]);
  assert.ok(!toLogText(doc).includes("hybrid"));
  rejects(HEAD + "%% hybrid bench %%\n", 3, /hybrid 줄 형식/);
  rejects(HEAD + "%% hybrid squat x %%\n", 3, /hybrid 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% hybrid squat %%\n", 4, /기록보다 앞/);
  const both = parseLogText(HEAD + "%% anyday squat %%\n%% hybrid squat %%\n").exercises[0];
  assert.deepEqual([both.any, both.hybrid], [undefined, true]);
});
test("했다만(check): 방식 지정, 했다·취소, 줄 왕복, 형식 거부", () => {
  const doc = routineDoc();
  assert.equal(setCheck(doc, "nope", true), false);
  assert.equal(setCheck(doc, "deadlift", true), true);
  doc.sessions = [{ date: "2026-11-08", time: "10:00", entries: [{ id: "bench", sets: S("60x8") }] }];
  // 했다: 없는 날은 세션을 날짜 순서로 만들고 0x1 한 세트. 두 번 눌러도 한 세트.
  setDone(doc, "deadlift", "2026-11-07", true, null);
  setDone(doc, "deadlift", "2026-11-07", true, null);
  setDone(doc, "deadlift", "2026-11-08", true, "12:00");
  assert.deepEqual(doc.sessions.map(s => [s.date, s.time, s.entries.map(e => e.id).join(",")]), [["2026-11-07", null, "deadlift"], ["2026-11-08", "10:00", "bench,deadlift"]]);
  assert.deepEqual(doc.sessions[0].entries[0].sets, [DONE_SET]);
  const text = toLogText(doc);
  assert.ok(text.includes("\n%% ex deadlift 데드리프트 %%\n%% check deadlift %%\n") && text.includes("\n2026-11-07 session\n2026-11-07 deadlift 0x1\n"));
  assert.deepEqual(parseLogText(text), doc);
  // 취소: 그 종목만 빠지고, 비면 세션도 지운다. 러닝이 있으면 세션은 남는다.
  setDone(doc, "deadlift", "2026-11-08", false, null);
  assert.deepEqual(doc.sessions[1].entries.map(e => e.id), ["bench"]);
  doc.sessions[0].run = true;
  setDone(doc, "deadlift", "2026-11-07", false, null);
  assert.deepEqual([doc.sessions[0].date, doc.sessions[0].entries.length], ["2026-11-07", 0]);
  delete doc.sessions[0].run;
  setDone(doc, "deadlift", "2026-11-07", true, null);
  setDone(doc, "deadlift", "2026-11-07", false, null);
  setDone(doc, "deadlift", "2026-11-01", false, null); // 없는 날 취소는 아무 일도 없음
  assert.deepEqual(doc.sessions.map(s => s.date), ["2026-11-08"]);
  // 방식을 되돌려도 기록 줄은 그대로
  setDone(doc, "deadlift", "2026-11-08", true, null);
  assert.equal(setCheck(doc, "deadlift", false), true);
  assert.ok(!toLogText(doc).includes("check") && toLogText(doc).includes("2026-11-08 deadlift 0x1"));
  rejects(HEAD + "%% check bench %%\n", 3, /check 줄 형식/);
  rejects(HEAD + "%% check squat x %%\n", 3, /check 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% check squat %%\n", 4, /기록보다 앞/);
});
test("기본 분할: 가슴·등 → 하체 → 어깨·팔, 다음 날·이름, 없는 날은 지정 안 됨", () => {
  const doc = defaultDoc("x");
  assert.deepEqual(doc.days, [{ key: "d1", name: "가슴·등" }, { key: "d2", name: "하체" }, { key: "d3", name: "어깨·팔" }]);
  assert.deepEqual(DEFAULT_DAYS.map(d => d.name), ["가슴·등", "하체", "어깨·팔"]);
  assert.equal(nextDay(doc, "d1"), "d2");
  assert.equal(nextDay(doc, "d3"), "d1");
  assert.equal(nextDay(doc, "zz"), "d1");
  assert.equal(dayName(doc, "d3"), "어깨·팔");
  assert.equal(setRoutine(doc, "bench", "zz"), false);
  assert.equal(setRoutine(doc, "nope", "d1"), false);
  assert.equal(setRoutine(doc, "bench", "d1"), true);
  assert.equal(setRoutine(doc, "bench", null), true);
  assert.equal(doc.exercises[1].routine, undefined);
});
test("루틴 날 편집: 추가(d4)·이름 바꾸기·순서·삭제(종목 지정과 세션 표시도 정리)", () => {
  const doc = routineDoc();
  doc.sessions = [{ date: "2026-10-19", time: null, entries: [], run: true, day: "d3" }];
  assert.equal(addDay(doc, "  "), null);
  assert.equal(addDay(doc, " 팔 "), "d4");
  assert.equal(renameDay(doc, "d1", "가슴·등 상체"), true);
  assert.equal(renameDay(doc, "d1", " "), false);
  moveDay(doc, "d4", -1);
  assert.deepEqual(doc.days.map(d => d.name), ["가슴·등 상체", "하체", "팔", "어깨·팔"]);
  moveDay(doc, "d1", -1); // 맨 앞은 그대로
  assert.equal(doc.days[0].key, "d1");
  assert.equal(removeDay(doc, "d3"), 1); // ohp 하나가 루틴에서 빠짐
  assert.equal(doc.exercises.find(e => e.id === "ohp")!.routine, undefined);
  assert.equal(doc.sessions[0].day, undefined);
  assert.equal(addDay(doc, "어깨"), "d3"); // 비어 있는 가장 작은 번호를 다시 씀
  assert.deepEqual(parseLogText(toLogText(doc)), doc);
});
test("sessionDay: 루틴 종목 세트가 가장 많은 날, 없으면 적어 둔 day, 둘 다 없으면 null", () => {
  const doc = routineDoc();
  assert.equal(sessionDay(doc, { date: "d", time: null, entries: [{ id: "ohp", sets: S("40x8 40x8") }, { id: "bench", sets: S("60x8") }] }), "d3");
  assert.equal(sessionDay(doc, { date: "d", time: null, entries: [{ id: "deadlift", sets: S("80x5") }] }), null);
  assert.equal(sessionDay(doc, { date: "d", time: null, entries: [], run: true, day: "d2" }), "d2");
  // 실제로 한 운동이 적어 둔 day보다 우선, 지워진 날을 가리키는 day는 무시
  assert.equal(sessionDay(doc, { date: "d", time: null, entries: [{ id: "bench", sets: S("60x8") }], day: "d2" }), "d1");
  assert.equal(sessionDay(doc, { date: "d", time: null, entries: [], day: "zz" }), null);
});
test("todayDay: 루틴 없으면 null, 처음엔 첫 날, 마지막 루틴 날의 다음, 오늘 한 게 있으면 그 날, 러닝만 한 날도 순환", () => {
  const plain = defaultDoc("x");
  assert.equal(todayDay(plain, "2026-10-21"), null);
  const doc = routineDoc();
  assert.equal(todayDay(doc, "2026-10-21"), "d1");
  doc.sessions = [
    { date: "2026-10-17", time: "18:00", entries: [{ id: "bench", sets: S("60x8") }] },
    { date: "2026-10-18", time: "18:00", entries: [{ id: "deadlift", sets: S("80x5") }] }, // 루틴 밖 종목만 → 건너뜀
  ];
  assert.equal(todayDay(doc, "2026-10-21"), "d2");
  setRun(doc, "2026-10-19", true, "07:00", "d2"); // 하체 칸을 러닝만으로
  assert.equal(todayDay(doc, "2026-10-21"), "d3");
  doc.sessions.push({ date: "2026-10-21", time: "09:00", entries: [{ id: "bench", sets: S("60x8") }] });
  assert.equal(todayDay(doc, "2026-10-21"), "d1"); // 오늘 이미 가슴·등을 했으면 그대로
  doc.days = [];
  assert.equal(todayDay(doc, "2026-10-21"), null);
});
test("러닝 날(기본 하체): 러닝한 날은 그 칸도 채운 것 — 러닝+가슴·등 → 어깨·팔, 러닝+어깨·팔 → 가슴·등, 끄면 예전처럼", () => {
  const doc = routineDoc(); // 가슴·등 d1 → 하체 d2 → 어깨·팔 d3, runDay d2
  assert.equal(doc.runDay, "d2");
  const s = (date: string, id: string, run = false): Session => ({ date, time: null, entries: [{ id, sets: S("40x8 40x8") }], ...(run ? { run: true } : {}) });
  assert.equal(nextAfter(doc, s("x", "bench", true)), "d3");  // 러닝 + 가슴·등: 하체도 채움
  assert.equal(nextAfter(doc, s("x", "bench")), "d2");        // 러닝 없이 가슴·등: 다음은 하체
  assert.equal(nextAfter(doc, s("x", "ohp", true)), "d1");    // 러닝 + 어깨·팔: 다음은 가슴·등
  assert.equal(nextAfter(doc, s("x", "squat", true)), "d3");  // 하체 + 러닝
  assert.equal(sessionDay(doc, { date: "x", time: null, entries: [], run: true, day: "d1" }), "d2"); // 러닝만 한 날 = 러닝 날
  assert.equal(nextAfter(doc, { date: "x", time: null, entries: [], run: true }), "d3");
  // 실제 흐름: 10/19 러닝+가슴·등, 10/21 오늘
  doc.sessions = [s("2026-10-19", "bench", true)];
  assert.equal(todayDay(doc, "2026-10-21"), "d3");
  // 러닝 날을 끄면 러닝은 순서에 영향 없음(러닝만 한 날은 적어 둔 day로)
  assert.equal(setRunDay(doc, "zz"), false);
  assert.equal(setRunDay(doc, null), true);
  assert.equal(todayDay(doc, "2026-10-21"), "d2");
  assert.equal(sessionDay(doc, { date: "x", time: null, entries: [], run: true, day: "d1" }), "d1");
  setRunDay(doc, "d3");
  assert.equal(nextAfter(doc, s("x", "bench", true)), "d2"); // 러닝 = 어깨·팔이면 가슴·등 다음은 하체
  removeDay(doc, "d3");
  assert.equal(doc.runDay, undefined); // 러닝 날을 지우면 해제
});
test("runday 줄: 왕복, 없으면 해제 상태 유지, 모르는 key·형식 거부, 0.6.0 파일은 legs", () => {
  const doc = routineDoc();
  setRunDay(doc, "d3");
  assert.equal(parseLogText(toLogText(doc)).runDay, "d3");
  setRunDay(doc, null);
  const text = toLogText(doc);
  assert.ok(!text.includes("runday"));
  assert.equal(parseLogText(text).runDay, undefined); // rday 줄이 있으면 기본값을 다시 넣지 않음
  assert.equal(parseLogText(HEAD).runDay, "d2");
  assert.equal(parseLogText(HEAD.replace(/\n$/, "") + "\n%% routine squat legs %%\n").runDay, "legs");
  rejects(HEAD + "%% runday d9 %%\n", 3, /모르는 루틴: d9/);
  rejects(HEAD + "%% runday %%\n", 3, /runday 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% runday d2 %%\n", 4, /기록보다 앞/);
});
test("setRun: 켜면 세션 생성(날짜 순서)·day 기록, 끄면 세트 없는 세션은 삭제, 세트 있으면 유지", () => {
  const doc = routineDoc();
  doc.sessions = [{ date: "2026-10-17", time: "18:00", entries: [{ id: "bench", sets: S("60x8") }] }];
  setRun(doc, "2026-10-15", true, null, null);
  assert.deepEqual(doc.sessions.map(s => [s.date, s.run ?? false]), [["2026-10-15", true], ["2026-10-17", false]]);
  setRun(doc, "2026-10-17", true, "19:00", "d1");
  assert.deepEqual(doc.sessions[1], { date: "2026-10-17", time: "18:00", entries: [{ id: "bench", sets: S("60x8") }], run: true, day: "d1" });
  setRun(doc, "2026-10-15", false, null, null);
  setRun(doc, "2026-10-17", false, null, null);
  assert.deepEqual(doc.sessions.map(s => [s.date, s.run ?? false]), [["2026-10-17", false]]);
  setRun(doc, "2026-10-30", false, null, null); // 없는 날짜 끄기는 아무 일 없음
  assert.equal(doc.sessions.length, 1);
});
test("rday·routine·day·run 줄 왕복: 맨 위 rday, 종목 줄 뒤 routine, session 줄 뒤 day·run", () => {
  const doc = routineDoc();
  setStep(doc, "row", 5);
  doc.sessions = [{ date: "2026-10-17", time: "18:00", entries: [{ id: "bench", sets: S("60x8") }] }];
  setRun(doc, "2026-10-17", true, null, "d1");
  setRun(doc, "2026-10-19", true, "07:10", "d2");
  const text = toLogText(doc);
  assert.ok(text.startsWith("%% tlog v4 2026-10-20T10:00:00+09:00 %%\n%% rday d1 가슴·등 %%\n%% rday d2 하체 %%\n%% rday d3 어깨·팔 %%\n%% runday d2 %%\n%% ex squat 스쿼트 %%\n"));
  assert.ok(text.includes("\n%% ex row 바벨로우 %%\n%% step row 5 %%\n%% routine row d1 %%\n"));
  assert.ok(text.includes("\n2026-10-17 session 18:00\n%% day 2026-10-17 d1 %%\n%% run 2026-10-17 %%\n2026-10-17 bench 60x8\n"));
  assert.ok(text.endsWith("\n2026-10-19 session 07:10\n%% day 2026-10-19 d2 %%\n%% run 2026-10-19 %%\n"));
  assert.deepEqual(parseLogText(text), doc);
  // 이름에 공백이 있어도 왕복
  renameDay(doc, "d2", "하체 또는 러닝");
  assert.equal(parseLogText(toLogText(doc)).days[1].name, "하체 또는 러닝");
  // 예전 파서처럼 모르는 %% 줄을 무시하면 기록은 그대로 읽힌다
  const old = text.split("\n").filter(l => !/^%% (rday|routine|day|run) /.test(l)).join("\n");
  assert.deepEqual(parseLogText(old).sessions.map(s => [s.date, s.entries.length]), [["2026-10-17", 1], ["2026-10-19", 0]]);
});
test("rday 줄 없는 파일: 0.6.0 key를 쓰면 그 뜻(가슴·팔/하체/등·어깨), 아니면 기본 분할", () => {
  const v060 = "%% tlog v4 2026-10-20T10:00:00+09:00 %%\n%% ex row 바벨로우 %%\n%% routine row back-shoulders %%\n2026-10-19 session\n%% day 2026-10-19 legs %%\n%% run 2026-10-19 %%\n";
  const d = parseLogText(v060);
  assert.deepEqual(d.days, LEGACY_DAYS);
  assert.equal(dayName(d, d.exercises[0].routine!), "등·어깨");
  assert.equal(todayDay(d, "2026-10-21"), "back-shoulders"); // 하체 다음
  assert.ok(toLogText(d).includes("\n%% rday chest-arms 가슴·팔 %%\n%% rday legs 하체 %%\n%% rday back-shoulders 등·어깨 %%\n")); // 다음 저장부터 명시
  assert.deepEqual(parseLogText(HEAD).days, DEFAULT_DAYS);
});
test("거부: rday·routine·day·run 줄 — 모르는 루틴·id, 기록 뒤, session 없는 day·run, 형식, key 중복", () => {
  rejects(HEAD + "%% routine squat arms %%\n", 3, /모르는 루틴: arms/);
  rejects(HEAD + "%% routine bench d1 %%\n", 3, /routine 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% routine squat d1 %%\n", 4, /기록보다 앞/);
  rejects(HEAD + "%% run 2026-09-07 %%\n", 3, /session 줄 뒤/);
  rejects(HEAD + "2026-09-07 session\n%% run 2026-09-08 %%\n", 4, /session 줄 뒤/);
  rejects(HEAD + "2026-09-07 session\n%% run 2026-09-07 x %%\n", 4, /run 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% day 2026-09-07 chest %%\n", 4, /모르는 루틴: chest/);
  rejects(HEAD + "%% rday d1 %%\n", 3, /rday 줄 형식/);
  rejects(HEAD + "%% rday d1 가슴 %%\n%% rday d1 등 %%\n", 4, /key 중복/);
  rejects(HEAD + "2026-09-07 session\n%% rday d1 가슴 %%\n", 4, /기록보다 앞/);
  rejects("%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% rday a 상체 %%\n%% ex squat 스쿼트 %%\n%% routine squat d1 %%\n", 4, /모르는 루틴: d1/);
  const ok = parseLogText(HEAD + "%% routine squat d2 %%\n2026-09-07 session\n%% day 2026-09-07 d2 %%\n%% run 2026-09-07 %%\n");
  assert.deepEqual([ok.exercises[0].routine, ok.sessions[0].day, ok.sessions[0].run], ["d2", "d2", true]);
});
test("거부: step 줄 — 모르는 id, 형식, 양수 아님, 기록 뒤", () => {
  rejects(HEAD + "%% step bench 5 %%\n", 3, /step 줄 형식/);
  rejects(HEAD + "%% step squat %%\n", 3, /step 줄 형식/);
  rejects(HEAD + "%% step squat 0 %%\n", 3, /양수가 아님/);
  rejects(HEAD + "%% step squat abc %%\n", 3, /양수가 아님/);
  rejects(HEAD + "2026-09-07 session\n%% step squat 5 %%\n", 4, /기록보다 앞/);
  assert.equal(parseLogText(HEAD + "%% step squat 2.5 %%\n").exercises[0].step, 2.5);
});
test("밴드(band): 방식 지정, 합계에 kg 없음, 했다만과 함께 쓰지 않음, 줄 왕복, 형식 거부", () => {
  const doc = routineDoc(); // bench·row d1, squat d2, ohp d3
  assert.equal(setBand(doc, "nope", true), false);
  assert.equal(setCheck(doc, "ohp", true), true);
  assert.equal(setBand(doc, "ohp", true), true); // 했다만이던 종목을 밴드로 바꾸면 했다만이 풀림, 루틴은 그대로
  const ohp = doc.exercises.find(e => e.id === "ohp")!;
  assert.deepEqual([ohp.band, ohp.check, ohp.routine], [true, undefined, "d3"]);
  const hist = H(["2026-12-04", "50x12 50x12"], ["2026-12-01", "50x10 50x10"]);
  assert.equal(modeOf(hist), "vol");
  assert.equal(modeOf(hist, ohp), "band");
  assert.equal(modeOf(H(["2026-12-04", "0x12"]), ohp), "band"); // 숫자 0이어도 밴드 종목은 밴드 기준
  assert.equal(modeOf([], ohp), "band");
  assert.equal(measure(hist[0].sets, "band"), 1200);
  assert.equal(fmtMeasure(1200, "band"), "1,200");
  assert.deepEqual(hints(hist, "2026-12-04", "2026-12-05", "band"), ["직전 총량 1,200, 그 전 1,000 (+200)"]);
  assert.equal(weeklyTrend(hist, 8, "band")[0].total, 1200);
  const text = toLogText(doc);
  assert.ok(text.includes("%% routine ohp d3 %%\n%% band ohp %%\n"));
  assert.deepEqual(parseLogText(text), doc);
  // 했다만으로 바꾸면 밴드가 풀리고, 무게·횟수로 되돌리면 둘 다 없음
  assert.equal(setCheck(doc, "ohp", true), true);
  assert.deepEqual([ohp.band, ohp.check], [undefined, true]);
  assert.equal(setBand(doc, "ohp", true), true);
  assert.equal(setBand(doc, "ohp", false), true);
  assert.ok(!toLogText(doc).includes("band") && !toLogText(doc).includes("check"));
  rejects(HEAD + "%% band bench %%\n", 3, /band 줄 형식/);
  rejects(HEAD + "%% band squat x %%\n", 3, /band 줄 형식/);
  rejects(HEAD + "2026-09-07 session\n%% band squat %%\n", 4, /기록보다 앞/);
  const both = parseLogText(HEAD + "%% check squat %%\n%% band squat %%\n").exercises[0];
  assert.deepEqual([both.check, both.band], [undefined, true]);
});
test("맨몸(무게 0): 최근 세션이 모두 0 kg이면 총 반복으로 비교, 표시는 8회", () => {
  assert.equal(fmtSet({ kg: 0, reps: 8 }), "8회");
  assert.equal(fmtSet({ kg: 27.5, reps: 12 }), "27.5×12");
  assert.equal(totalReps(S("0x6 0x5 0x4 0x3")), 18);
  assert.equal(modeOf([]), "vol");
  assert.equal(modeOf(H(["2026-09-27", "2.5x6 2.5x5"])), "vol");
  // 가짜로 넣은 2.5 kg 기록 뒤에 맨몸으로 바꾼 실제 풀업 기록
  const pull = H(["2026-10-01", "0x7 0x6 0x5 0x4"], ["2026-09-27", "2.5x6 2.5x5 2.5x4 2.5x3"], ["2026-09-22", "2.5x5 2.5x5 2.5x4 2.5x3"]);
  assert.equal(modeOf(pull), "reps");
  assert.equal(measure(pull[1].sets, "reps"), 18);
  assert.equal(measure(pull[1].sets, "vol"), 45);
  assert.equal(fmtMeasure(22, "reps"), "22회");
  assert.equal(fmtMeasure(1680, "vol"), "1,680 kg");
  assert.deepEqual(hints(pull, "2026-10-01", "2026-10-03"), ["직전 총 22회, 그 전 18회 (+4회)"]);
  const same = H(["2026-09-30", "0x5 0x5"], ["2026-09-28", "0x6 0x4"], ["2026-09-26", "0x5 0x5"]);
  assert.deepEqual(hints(same, "2026-09-30", "2026-10-01"), ["총 10회로 3세션 연속 (9/26부터)"]);
  assert.deepEqual(weeklyTrend(pull).map(p => [p.label, p.total, p.sessions]), [["9/28~10/4", 22, 1], ["9/21~9/27", 18, 2]]);
  // 무게를 지정하면 그 기준으로(기록 화면은 오늘 포함 기록으로 정한 기준을 넘긴다)
  assert.deepEqual(hints(pull.slice(1), "2026-09-27", "2026-10-01", "reps"), ["직전 총 18회, 그 전 17회 (+1회)"]);
  assert.deepEqual(hints(pull.slice(1), "2026-09-27", "2026-10-01"), ["직전 총량 45 kg, 그 전 42.5 kg (+2.5 kg)"]);
});

// ---------- 오늘 ----------

test("todayBlock / lastEntryId / visibleExercises", () => {
  const doc = defaultDoc("x");
  assert.equal(todayBlock(doc, TODAY), null);
  assert.equal(lastEntryId(null), null);
  doc.sessions = [{ date: TODAY, time: "18:00", entries: [
    { id: "squat", sets: S("60x5 60x5 60x5") },
    { id: "row", sets: S("40x5") },
  ] }];
  const b = todayBlock(doc, TODAY)!;
  assert.equal(b.time, "18:00");
  assert.equal(lastEntryId(b), "row");
  assert.deepEqual(visibleExercises(doc).map(e => e.id), ["squat", "bench", "row", "deadlift", "ohp", "pullup"]);
  doc.exercises[1].hidden = true;
  assert.deepEqual(visibleExercises(doc).map(e => e.id), ["squat", "row", "deadlift", "ohp", "pullup"]);
});
test("sessionAt: 있으면 그 세션, 없으면 날짜 순서를 지켜 끼워 넣음(지난 날짜 보충)", () => {
  const doc = defaultDoc("x");
  doc.sessions = [
    { date: "2026-09-01", time: "18:00", entries: [{ id: "squat", sets: S("60x5") }] },
    { date: "2026-09-08", time: "18:00", entries: [{ id: "squat", sets: S("60x5") }] },
  ];
  assert.equal(sessionAt(doc, "2026-09-08", null), doc.sessions[1]);
  const mid = sessionAt(doc, "2026-09-05", null);
  assert.deepEqual(mid, { date: "2026-09-05", time: null, entries: [] });
  sessionAt(doc, "2026-09-10", "07:00");
  assert.deepEqual(doc.sessions.map(s => s.date), ["2026-09-01", "2026-09-05", "2026-09-08", "2026-09-10"]);
  mid.entries.push({ id: "row", sets: S("40x8") });
  assert.doesNotThrow(() => parseLogText(toLogText(doc))); // 순서가 맞아 파서가 받는다
});

// ---------- 종목 관리 ----------

test("newExercise: 이름 → id(공백은 _), 겹치면 _2, 예약어·% 처리", () => {
  const doc = defaultDoc("x");
  const a = newExercise(doc, " 레그 프레스 ");
  assert.deepEqual(a, { id: "레그_프레스", name: "레그 프레스", hidden: false });
  doc.exercises.push(a);
  assert.equal(newExercise(doc, "레그 프레스").id, "레그_프레스_2");
  assert.equal(newExercise(doc, "session").id, "ex_session");
  assert.equal(slugId("50% 세트"), "50_세트");
  assert.equal(newExercise(doc, "squat").id, "squat_2");
});
test("removeExercise: 기록 없으면 삭제, 있으면 숨김; 숨긴 종목은 목록에서 빠지고 기록은 파싱됨; 복원", () => {
  const doc = defaultDoc("2026-09-07T20:15:33+09:00");
  assert.equal(removeExercise(doc, "row"), "deleted");
  assert.ok(!doc.exercises.some(e => e.id === "row"));
  doc.sessions = [{ date: "2026-09-01", time: "18:00", entries: [{ id: "squat", sets: S("60x5 60x5 60x5") }] }];
  assert.equal(removeExercise(doc, "squat"), "hidden");
  assert.equal(doc.exercises.find(e => e.id === "squat")!.hidden, true);
  assert.deepEqual(visibleExercises(doc).map(e => e.id), ["bench", "deadlift", "ohp", "pullup"]);
  assert.equal(removeExercise(doc, "nope"), "missing");
  const text = toLogText(doc);
  assert.ok(text.includes("%% hidden squat 스쿼트 %%\n"));
  assert.deepEqual(parseLogText(text), doc);
  assert.equal(restoreExercise(doc, "squat"), true);
  assert.deepEqual(visibleExercises(doc).map(e => e.id), ["squat", "bench", "deadlift", "ohp", "pullup"]);
  assert.equal(restoreExercise(doc, "nope"), false);
});
test("같은 이름: 띄어쓰기 무시하고 찾기, 하나로 합치면 기록이 모두 옮겨 감", () => {
  const doc = parseLogText(HEAD + [
    "%% ex 푸쉬업 푸쉬업 %%", "%% ex 푸쉬업_2 푸쉬 업 %%", "%% step 푸쉬업_2 1 %%", "%% routine 푸쉬업_2 d1 %%",
    "2026-11-19 session", "2026-11-19 푸쉬업 0x15 0x14",
    "2026-11-25 session", "2026-11-25 squat 60x5", "2026-11-25 푸쉬업_2 0x12",
    "2026-12-07 session", "2026-12-07 푸쉬업_2 0x20", "2026-12-07 푸쉬업 0x10", ""].join("\n"));
  assert.equal(findByName(doc, " 푸쉬업 ")!.id, "푸쉬업");
  assert.equal(findByName(doc, "푸쉬업", "푸쉬업")!.id, "푸쉬업_2");
  assert.equal(findByName(doc, "푸쉬업 머신"), null);
  assert.deepEqual(sameNameGroups(doc).map(g => g.map(e => e.id)), [["푸쉬업", "푸쉬업_2"]]);
  doc.exercises.find(e => e.id === "푸쉬업")!.hidden = true;
  mergeSameNames(doc);
  assert.deepEqual(sameNameGroups(doc), []);
  assert.deepEqual(doc.exercises.find(e => e.id === "푸쉬업"), { id: "푸쉬업", name: "푸쉬업", hidden: false, step: 1, routine: "d1" });
  assert.deepEqual(historyOf(doc.sessions, "푸쉬업"), H(["2026-12-07", "0x10 0x20"], ["2026-11-25", "0x12"], ["2026-11-19", "0x15 0x14"]));
  assert.deepEqual(doc.sessions[1].entries.map(e => e.id), ["squat", "푸쉬업"]);
  assert.deepEqual(parseLogText(toLogText(doc)), doc);
  // 기록 방식이 다르면 합치지 않지만, 같은 이름 등록은 막는다
  const d2 = defaultDoc("x");
  d2.exercises.push({ id: "a", name: "밴드컬", hidden: false, band: true }, { id: "b", name: "밴드컬", hidden: true });
  assert.deepEqual(sameNameGroups(d2), []);
  assert.equal(findByName(d2, "밴드컬", "a")!.id, "b");
});
test("다른 이름 합치기: 고른 종목으로 기록이 옮겨 가고 설정·이름은 고른 종목 것", () => {
  const doc = parseLogText(HEAD + [
    "%% ex lat 랫풀다운 %%", "%% routine lat d1 %%", "%% ex latm 랫풀다운 머신 %%", "%% step latm 5 %%", "%% ex b 밴드 %%", "%% band b %%",
    "2026-11-09 session", "2026-11-09 lat 35x15", "2026-11-25 session", "2026-11-25 latm 35x15 40x10", ""].join("\n"));
  assert.equal(mergeExercise(doc, "latm", "latm"), false);
  assert.equal(mergeExercise(doc, "latm", "nope"), false);
  assert.equal(mergeExercise(doc, "latm", "b"), false); // 기록 방식이 다름
  assert.equal(mergeExercise(doc, "latm", "lat"), true);
  assert.deepEqual(doc.exercises.filter(e => e.id.startsWith("lat")), [{ id: "lat", name: "랫풀다운", hidden: false, routine: "d1", step: 5 }]);
  assert.deepEqual(historyOf(doc.sessions, "lat"), H(["2026-11-25", "35x15 40x10"], ["2026-11-09", "35x15"]));
  assert.deepEqual(parseLogText(toLogText(doc)), doc);
});
test("가슴·등 나누기: 이름으로 갈라 가슴 바로 뒤에 등을 넣고, 한 번만", () => {
  const doc = defaultDoc("x");
  assert.equal(chestBack(doc), null); // 넣은 종목이 없으면 나눌 것도 없음
  const add = (name: string, key: string) => { const e = newExercise(doc, name); doc.exercises.push(e); setRoutine(doc, e.id, key); };
  const chest = ["체스트프레스머신", "팩덱플라이머신", "딥스머신", "푸쉬업", "덤벨 벤치프레스", "모르는 운동"];
  const back = ["랫풀다운", "시티드로우", "체스트서포티드로우머신", "하이로우머신", "풀업", "풀오버 머신", "암풀다운"];
  [...chest, ...back].forEach(n => add(n, "d1"));
  add("페이스풀", "d3");
  assert.equal(splitChestBack(doc), true);
  assert.deepEqual(doc.days.map(d => d.name), ["가슴", "등", "하체", "어깨·팔"]);
  const inDay = (n: string) => doc.exercises.filter(e => e.routine === doc.days.find(d => d.name === n)!.key).map(e => e.name);
  assert.deepEqual(inDay("가슴"), chest);
  assert.deepEqual(inDay("등"), back);
  assert.deepEqual(inDay("어깨·팔"), ["페이스풀"]);
  assert.equal(doc.runDay, "d2"); // 러닝은 그대로 하체
  assert.equal(splitChestBack(doc), false);
  assert.deepEqual(parseLogText(toLogText(doc)), doc);
});
test("renameExercise: 이름만 바뀌고 id·기록은 그대로; 빈 이름·모르는 id는 거부", () => {
  const doc = defaultDoc("2026-09-07T20:15:33+09:00");
  doc.sessions = [{ date: "2026-09-01", time: "18:00", entries: [{ id: "squat", sets: S("60x5") }] }];
  assert.equal(renameExercise(doc, "squat", " 백 스쿼트 "), true);
  assert.deepEqual(doc.exercises[0], { id: "squat", name: "백 스쿼트", hidden: false });
  assert.equal(renameExercise(doc, "squat", "   "), false);
  assert.equal(renameExercise(doc, "nope", "x"), false);
  assert.equal(doc.exercises[0].name, "백 스쿼트");
  const text = toLogText(doc);
  assert.ok(text.includes("%% ex squat 백 스쿼트 %%\n"));
  assert.ok(text.includes("\n2026-09-01 squat 60x5\n"));
  assert.deepEqual(parseLogText(text), doc);
});

// ---------- 텍스트 왕복 ----------

function sampleDoc(): Doc {
  const doc = defaultDoc("2026-09-07T20:15:33+09:00");
  doc.exercises.push(newExercise(doc, "레그 프레스"));
  doc.sessions = [
    { date: "2026-09-05", time: "18:32", entries: [
      { id: "squat", sets: S("60x8 60x8 60x8") },
      { id: "bench", sets: S("42.5x8 42.5x7 42.5x6") },
      { id: "레그_프레스", sets: S("80x12") },
    ] },
    { date: "2026-09-07", time: null, entries: [
      { id: "deadlift", sets: S("80x5 80x5") },
      { id: "pullup", sets: S("0x6 0x6 0x5") },
    ] },
  ];
  return doc;
}

test("toLogText → parseLogText 왕복 (v4: 세션 시각, 한글 id·이름, 소수)", () => {
  const doc = sampleDoc();
  const text = toLogText(doc);
  assert.deepEqual(parseLogText(text), doc);
  assert.match(text, /^%% tlog v4 2026-09-07T20:15:33\+09:00 %%\n/);
  assert.ok(text.includes("\n%% ex ohp 오버헤드 프레스 %%\n"));
  assert.ok(text.includes("\n%% ex 레그_프레스 레그 프레스 %%\n"));
  assert.ok(text.includes("\n2026-09-05 session 18:32\n2026-09-05 squat 60x8 60x8 60x8\n"));
  assert.ok(text.includes("\n2026-09-07 session\n2026-09-07 deadlift 80x5 80x5\n"));
  assert.ok(text.includes("\n2026-09-05 레그_프레스 80x12\n"));
});
test("왕복: \\r\\n 입력과 BOM도 같은 문서; 기타 %% 주석·빈 줄 무시", () => {
  const doc = sampleDoc();
  const text = toLogText(doc);
  assert.deepEqual(parseLogText(text.replace(/\n/g, "\r\n")), doc);
  assert.deepEqual(parseLogText("\uFEFF" + text), doc);
  assert.deepEqual(parseLogText(text.replace("\n2026-09-05 session 18:32", "\n%% 메모 %%\n\n2026-09-05 session 18:32")), doc);
});
test("v1·v2·v3 파일도 읽힌다(템플릿 토큰은 버리고 '-'는 숨김으로), 저장은 v4", () => {
  const v1 = [
    "%% tlog v1 2026-09-07T20:15:33+09:00 %%",
    "%% ex squat A 3 5 8 5 60 스쿼트 %%",
    "%% ex ohp B 3 5 8 2.5 - 오버헤드 프레스 %%",
    "2026-09-05 session A",
    "2026-09-05 squat 60x8 60x8 60x8",
    "",
  ].join("\n");
  const d1 = parseLogText(v1);
  assert.deepEqual(d1.exercises, [
    { id: "squat", name: "스쿼트", hidden: false },
    { id: "ohp", name: "오버헤드 프레스", hidden: false },
  ]);
  assert.deepEqual(d1.sessions, [{ date: "2026-09-05", time: null, entries: [{ id: "squat", sets: S("60x8 60x8 60x8") }] }]);
  assert.match(toLogText(d1), /^%% tlog v4 /);
  const v2 = "%% tlog v2 2026-09-08T10:00:00+09:00 %%\n%% ex 레그_프레스 A 3 레그 프레스 %%\n2026-09-08 session A 18:32\n2026-09-08 레그_프레스 80x12\n";
  const d2 = parseLogText(v2);
  assert.deepEqual(d2.exercises, [{ id: "레그_프레스", name: "레그 프레스", hidden: false }]);
  assert.equal(d2.sessions[0].time, "18:32");
  const v3 = "%% tlog v3 2026-09-08T10:00:00+09:00 %%\n%% ex squat A 스쿼트 %%\n%% ex bench - 벤치 %%\n2026-09-08 session B 20:38\n2026-09-08 squat 5x8\n";
  const d3 = parseLogText(v3);
  assert.deepEqual(d3.exercises, [{ id: "squat", name: "스쿼트", hidden: false }, { id: "bench", name: "벤치", hidden: true }]);
  assert.deepEqual(d3.sessions, [{ date: "2026-09-08", time: "20:38", entries: [{ id: "squat", sets: S("5x8") }] }]);
});
test("historyOf: 최신 우선, 세트 있는 entry만", () => {
  const doc = sampleDoc();
  assert.deepEqual(historyOf(doc.sessions, "squat"), [{ date: "2026-09-05", sets: S("60x8 60x8 60x8") }]);
  assert.deepEqual(historyOf(doc.sessions, "row"), []);
});

// ---------- 파서 거부 (줄 번호) ----------

const HEAD = "%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% ex squat 스쿼트 %%\n";
function rejects(text: string, line: number, re: RegExp): void {
  assert.throws(() => parseLogText(text), (e: unknown) => {
    assert.ok(e instanceof ParseError, "ParseError가 아님");
    assert.equal(e.line, line, `줄 번호 기대 ${line}, 실제 ${e.line}: ${e.message}`);
    assert.match(e.message, re);
    return true;
  });
}
test("거부: 깨진 세트 squat 100x", () => {
  rejects(HEAD + "2026-09-07 session\n2026-09-07 squat 60x8 100x\n", 4, /세트 형식/);
});
test("거부: session 줄 없는 블록", () => {
  rejects(HEAD + "2026-09-07 squat 60x8\n", 3, /session 줄이 없음/);
  rejects(HEAD + "2026-09-05 session\n2026-09-07 squat 60x8\n", 4, /session 줄이 없음/);
});
test("거부: 모르는 id", () => {
  rejects(HEAD + "2026-09-07 session\n2026-09-07 bench 40x8\n", 4, /모르는 종목 id: bench/);
});
test("거부: 중복·역순 날짜", () => {
  rejects(HEAD + "2026-09-07 session\n2026-09-07 session\n", 4, /중복되거나 역순/);
  rejects(HEAD + "2026-09-07 session\n2026-09-05 session\n", 4, /중복되거나 역순/);
});
test("거부: 헤더 없음·빈 파일·모르는 버전 → 1행", () => {
  rejects("", 1, /첫 줄/);
  rejects("2026-09-07 session\n", 1, /첫 줄/);
  rejects("%% ex squat 스쿼트 %%\n", 1, /첫 줄/);
  rejects("%% tlog v5 2026-09-07T20:15:33+09:00 %%\n", 1, /첫 줄/);
});
test("거부: 닫는 %% 없는 주석 줄, ex 줄 형식, session 줄 형식, 시각 형식", () => {
  rejects("%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% ex squat 스쿼트\n", 2, /닫는 %%/);
  rejects("%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% ex squat %%\n", 2, /ex 줄 형식/);
  rejects(HEAD + "2026-09-07 session A 18:00\n", 3, /session 줄 형식/);
  rejects(HEAD + "2026-09-07 session 6pm\n", 3, /시각 형식/);
});
test("거부: 같은 날짜에 종목 중복; id에 % 또는 session", () => {
  rejects(HEAD + "2026-09-07 session\n2026-09-07 squat 60x8\n2026-09-07 squat 60x8\n", 5, /종목 중복/);
  rejects("%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% ex a%b 이상 %%\n", 2, /id에 공백/);
  rejects("%% tlog v4 2026-09-07T20:15:33+09:00 %%\n%% ex session 이상 %%\n", 2, /session은 예약어/);
});
