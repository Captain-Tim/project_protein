// 驗證 src/captain/metrics.js 的所有指標。規則來源見 docs/specs/ 的 Captain 相關 spec。
//
//   node scripts/test_captain_metrics.js
const test = require("node:test");
const assert = require("node:assert/strict");

const win = require("./load_scripts.js")("shared/util.js", "captain/metrics.js");
const M = win.CaptainMetrics;
const U = win.Util;

const cardio = (date, entries) => ({ date, type: "Cardio", cardio: entries, strength: [], note: null });
const run = (exercise, duration_min, distance_km, extra) => ({ exercise, duration_min, distance_km, ...extra });
const lift = (date, type, exercises) => ({ date, type, cardio: [], strength: exercises, note: null });
const ex = (exercise, sets, unit) => ({ exercise, unit: unit || "kg", sets: sets.map(([weight, reps]) => ({ weight, reps })) });

// ---- 有氧 day-run ----

test("buildDayRuns:只取指定動作,同日多筆合併距離與時間", () => {
  const s = [
    cardio("2026-07-01", [run("Running", 20, 3), run("Running", 10, 1.5), run("Cycling", 30, 10)]),
    cardio("2026-07-02", [run("Running", 30, 5)]),
  ];
  const r = M.buildDayRuns(s, "Running");
  assert.deepEqual(r.map((x) => [x.date, x.km, x.min]), [["2026-07-01", 4.5, 30], ["2026-07-02", 5, 30]]);
});

test("buildDayRuns:心率、坡度、阻力、卡路里只在當天恰好一筆時帶出,0 也是有效值", () => {
  const s = [
    cardio("2026-07-01", [run("Running", 20, 3, { avg_hr_bpm: 150, incline_level: 0, calories_kcal: 200 })]),
    cardio("2026-07-02", [run("Running", 20, 3, { avg_hr_bpm: 150 }), run("Running", 10, 1, { avg_hr_bpm: 160 })]),
  ];
  const [one, two] = M.buildDayRuns(s, "Running");
  assert.equal(one.hr, 150);
  assert.equal(one.incline, 0);
  assert.equal(one.kcal, 200);
  assert.equal(two.hr, undefined);
  assert.equal(two.kcal, undefined);
});

test("buildDayRuns:衝刺速度同日多筆取最大,沒記就是 undefined", () => {
  const s = [
    cardio("2026-07-01", [run("HIIT", 20, 3, { work_speed_kmh: 12 }), run("HIIT", 20, 3, { work_speed_kmh: 13.5 })]),
    cardio("2026-07-02", [run("HIIT", 20, 3)]),
  ];
  const r = M.buildDayRuns(s, "HIIT");
  assert.equal(r[0].speed, 13.5);
  assert.equal(r[1].speed, undefined);
});

// ---- 有氧 PR ----

test("personalRecords:最快配速要距離 >= MIN_PR_KM,短距離衝刺不算", () => {
  const runs = [{ date: "2026-07-01", km: 1, min: 4 }, { date: "2026-07-02", km: 3, min: 18 }];
  const pr = M.personalRecords(runs);
  assert.equal(M.MIN_PR_KM, 2);
  assert.equal(pr.fastestPace.date, "2026-07-02");
  assert.equal(pr.fastestPace.pace, 6);
});

test("personalRecords:平手保留較早的紀錄", () => {
  const runs = [{ date: "2026-07-01", km: 5, min: 30 }, { date: "2026-07-08", km: 5, min: 30 }];
  const pr = M.personalRecords(runs);
  assert.equal(pr.longestRun.date, "2026-07-01");
  assert.equal(pr.longestTime.date, "2026-07-01");
  assert.equal(pr.fastestPace.date, "2026-07-01");
  assert.equal(pr.isNew.longestRun, false);
});

test("personalRecords:紀錄落在最後一次才是 NEW", () => {
  const runs = [{ date: "2026-07-01", km: 3, min: 20 }, { date: "2026-07-08", km: 6, min: 40 }];
  const pr = M.personalRecords(runs);
  assert.equal(pr.isNew.longestRun, true);
  assert.equal(pr.isNew.longestTime, true);
  assert.equal(pr.isNew.fastestPace, false);
  assert.equal(pr.latest, "2026-07-08");
});

test("personalRecords:沒記卡路里或衝刺速度的日子不參賽,不當成 0", () => {
  const runs = [
    { date: "2026-07-01", km: 3, min: 20, kcal: 250, speed: 12 },
    { date: "2026-07-08", km: 3, min: 20 },
  ];
  const pr = M.personalRecords(runs);
  assert.deepEqual(pr.mostCalories, { kcal: 250, date: "2026-07-01" });
  assert.deepEqual(pr.topSpeed, { kmh: 12, date: "2026-07-01" });
  assert.equal(pr.isNew.mostCalories, false);
});

test("personalRecords:沒有資料時全部是 null", () => {
  const pr = M.personalRecords([]);
  assert.equal(pr.fastestPace, null);
  assert.equal(pr.longestWeekStreak, null);
  assert.deepEqual(pr.isNew, {});
});

test("personalRecords:最長連續週,同週多次只算一次,平手保留較早的區段", () => {
  const runs = [
    "2026-06-01", "2026-06-03", "2026-06-08", // 兩週連續
    "2026-06-22", "2026-06-29",              // 再兩週連續,平手
  ].map((date) => ({ date, km: 3, min: 20 }));
  assert.deepEqual(M.personalRecords(runs).longestWeekStreak, { weeks: 2, endWeek: "2026-06-08" });
});

test("cardioPRSpec:HIIT 用衝刺速度、連續週與卡路里;Cycling 用卡路里;其他用配速、距離、時間", () => {
  assert.deepEqual(M.cardioPRSpec("HIIT").keys, ["topSpeed", "longestWeekStreak", "mostCalories"]);
  assert.deepEqual(M.cardioPRSpec("Cycling").keys, ["mostCalories", "longestRun", "longestTime"]);
  assert.equal(M.cardioPRSpec("Cycling").distLabel, "LONGEST RIDE");
  assert.deepEqual(M.cardioPRSpec("Running").keys, ["fastestPace", "longestRun", "longestTime"]);
});

// ---- 重訓 ----

test("strengthSessionStats:每天一筆,取單組最高重量與當天總量,單位跟著資料", () => {
  const s = [
    lift("2026-07-01", "Leg/Shoulder Day", [ex("Hack Squat", [[50, 10], [60, 8]], "lb")]),
    lift("2026-07-03", "Leg/Shoulder Day", [ex("Hack Squat", [[55, 10]], "lb"), ex("Lateral Raise", [[8, 12]])]),
  ];
  const st = M.strengthSessionStats(s, "Hack Squat");
  assert.deepEqual(st.map((x) => [x.date, x.maxWeight, x.volume, x.setCount, x.unit]),
    [["2026-07-01", 60, 980, 2, "lb"], ["2026-07-03", 55, 550, 1, "lb"]]);
});

test("strengthSessionStats:沒有重量的組不算", () => {
  const s = [lift("2026-07-01", "Chest/Back Day", [ex("Bench Press", [[null, 10], [40, 8]])])];
  const [d] = M.strengthSessionStats(s, "Bench Press");
  assert.equal(d.setCount, 1);
  assert.equal(d.maxWeight, 40);
});

test("strengthWeightPR / strengthVolumePR:平手保留較早,最後一次破紀錄才是 NEW", () => {
  const stats = [
    { date: "2026-07-01", unit: "kg", maxWeight: 60, volume: 900 },
    { date: "2026-07-08", unit: "kg", maxWeight: 60, volume: 1000 },
  ];
  assert.deepEqual(M.strengthWeightPR(stats), { weight: 60, unit: "kg", date: "2026-07-01", isNew: false });
  assert.deepEqual(M.strengthVolumePR(stats), { volume: 1000, unit: "kg", date: "2026-07-08", isNew: true });
  assert.equal(M.strengthWeightPR([]), null);
});

test("strengthWeeklyStreak:目前這波追平史上最長不算 NEW,超過才算", () => {
  const s = (dates) => dates.map((d) => lift(d, "Leg/Shoulder Day", [ex("Hack Squat", [[50, 10]])]));
  const tie = M.strengthWeeklyStreak(s(["2026-06-01", "2026-06-08", "2026-06-22", "2026-06-29"]), "Hack Squat");
  assert.deepEqual(tie, { weeks: 2, recordWeek: "2026-06-08", isNew: false });
  const beat = M.strengthWeeklyStreak(s(["2026-06-01", "2026-06-15", "2026-06-22"]), "Hack Squat");
  assert.deepEqual(beat, { weeks: 2, recordWeek: "2026-06-22", isNew: true });
});

// ---- 部位週任務 ----

const fullWeek = (mon) => [
  lift(mon, "Leg/Shoulder Day", []),
  lift(U.addDays(mon, 1), "Chest/Back Day", []),
  cardio(U.addDays(mon, 2), []),
];

test("currentPartQuest:三部位各自打勾,剩餘天數含今天", () => {
  const s = [lift("2026-07-06", "Leg/Shoulder Day", []), cardio("2026-07-07", [])];
  const q = M.currentPartQuest(s, "2026-07-08"); // 週三
  assert.equal(q.weekStart, "2026-07-06");
  assert.equal(q.weekEnd, "2026-07-12");
  assert.equal(q.doneCount, 2);
  assert.equal(q.parts["Chest/Back Day"], false);
  assert.equal(q.daysLeft, 5);
});

test("partStreak:本週還沒達標不算斷,往前數連續達標週", () => {
  const s = fullWeek("2026-06-22").concat(fullWeek("2026-06-29"), [lift("2026-07-06", "Leg/Shoulder Day", [])]);
  assert.equal(M.partStreak(s, "2026-07-08"), 2);
});

test("partStreak:本週已達標就計入;中間缺一週就斷", () => {
  const s = fullWeek("2026-06-15").concat(fullWeek("2026-06-29"), fullWeek("2026-07-06"));
  assert.equal(M.partStreak(s, "2026-07-10"), 2);
});

test("partStreak:不認得的 type 不影響達標判定", () => {
  const s = fullWeek("2026-07-06").concat([lift("2026-07-09", "Other", [])]);
  assert.equal(M.partStreak(s, "2026-07-10"), 1);
});

// ---- 課表 ----

const program = {
  anchor: { week_start: "2026-08-10", cycle: "A" },
  cycles: {
    A: { mon: { part: "Leg/Shoulder", variant: "HEAVY" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
    B: { mon: { part: "Chest/Back", variant: "LIGHT" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
  },
};

test("cycleFor:錨點週用 anchor.cycle,之後每週交替", () => {
  assert.equal(M.cycleFor(program, "2026-08-10"), "A");
  assert.equal(M.cycleFor(program, "2026-08-16"), "A"); // 同週週日
  assert.equal(M.cycleFor(program, "2026-08-17"), "B");
  assert.equal(M.cycleFor(program, "2026-08-24"), "A");
});

test("cycleFor:錨點之前的週也正確取模", () => {
  assert.equal(M.cycleFor(program, "2026-08-03"), "B");
  assert.equal(M.cycleFor(program, "2026-07-27"), "A");
});

test("programFor:依星期取當天項目,休息日回 null", () => {
  assert.equal(M.programFor(program, "2026-08-10").variant, "HEAVY");
  assert.equal(M.programFor(program, "2026-08-17").part, "Chest/Back");
  assert.equal(M.programFor(program, "2026-08-11"), null);
});

// ---- 熱力圖 ----

test("heatmapLevel:依當天 session 數 0 / 1 / 2 / 3+ 分級", () => {
  assert.deepEqual([0, 1, 2, 3, 5].map(M.heatmapLevel), [0, 1, 2, 3, 3]);
});

test("heatmapRange:格子帶 session 數與類別,totalDays 只算區間內有訓練的天", () => {
  const s = [
    lift("2026-07-06", "Leg/Shoulder Day", []), cardio("2026-07-06", []),
    cardio("2026-07-08", []), cardio("2026-06-01", []),
  ];
  const hm = M.heatmapRange(M.buildDayActivity(s), "2026-07-01", "2026-07-31", "2026-07-08");
  assert.equal(hm.totalDays, 2);
  const cells = hm.weeks.flat().filter(Boolean);
  const mon = cells.find((c) => c.date === "2026-07-06");
  assert.deepEqual([mon.count, mon.level, mon.types], [2, 2, ["Leg/Shoulder Day", "Cardio"]]);
  assert.equal(cells.some((c) => c.date > "2026-07-08"), false, "今天之後不該有格子");
});

// ---- 動作 tab ----

test("exercisesFor:依部位分類,練越多次的越前面", () => {
  const s = [
    lift("2026-07-01", "Leg/Shoulder Day", [ex("Hack Squat", [[50, 10]]), ex("Lateral Raise", [[8, 12]])]),
    lift("2026-07-03", "Leg/Shoulder Day", [ex("Sumo Squat", [[50, 10]])]),
    lift("2026-07-05", "Leg/Shoulder Day", [ex("Sumo Squat", [[50, 10]])]),
    cardio("2026-07-02", [run("Running", 20, 3)]),
  ];
  assert.deepEqual(M.exercisesFor(s, "Leg"), ["Sumo Squat", "Hack Squat"]);
  assert.deepEqual(M.exercisesFor(s, "Shoulder"), ["Lateral Raise"]);
  assert.deepEqual(M.exercisesFor(s, "Cardio"), ["Running"]);
});

test("mostRecentExerciseIn / partOfLastSession:開頁預設選最後一次訓練", () => {
  const s = M.sortSessions([
    cardio("2026-07-02", [run("Running", 20, 3)]),
    lift("2026-07-05", "Chest/Back Day", [ex("Lat Pulldown", [[40, 10]]), ex("Bench Press", [[40, 10]])]),
    lift("2026-07-01", "Chest/Back Day", [ex("Bench Press", [[40, 10]])]),
  ]);
  assert.equal(M.partOfLastSession(s), "Back");
  assert.equal(M.mostRecentExerciseIn(s, "Back"), "Lat Pulldown");
  assert.equal(M.mostRecentExerciseIn(s, "Chest"), "Bench Press");
  assert.equal(M.mostRecentExerciseIn(s, "Leg"), null);
  assert.equal(M.partOfLastSession([]), "Cardio");
});

test("EXERCISE_PART 只用 TAB_PARTS 裡的部位", () => {
  Object.values(M.EXERCISE_PART).forEach((p) => assert.ok(M.TAB_PARTS.includes(p), p));
});

// ---- 趨勢圖幾何 ----

test("gridValues:最低與最高一定保留,只用實際出現的重量", () => {
  const Y = (v) => 300 - 3 * v; // 1 kg = 3 px,相鄰 5 kg 間距 15 px
  assert.deepEqual(M.gridValues([50, 60, 55, 60], Y), [50, 55, 60]);
  assert.deepEqual(M.gridValues([50, 60, 52.5, 60], Y), [50, 60], "52.5 離最低值太近");
  assert.deepEqual(M.gridValues([40], Y), [40]);
});

test("gridValues:與上一條或最高值距離小於 GRID_MIN_GAP 的中間值省略,最多 GRID_MAX 條", () => {
  const Y = (v) => 200 - v;
  assert.deepEqual(M.gridValues([0, 5, 20, 30, 40, 100], Y), [0, 20, 40, 100]);
  assert.equal(M.gridValues([0, 20, 40, 60, 80, 100, 120], Y).length, M.GRID_MAX);
  assert.deepEqual(M.gridValues([0, 50, 95, 100], Y), [0, 50, 100], "95 離最高值太近");
});

test("smoothPath:每段控制點的 y 夾在兩端之間,曲線不超過實際極值", () => {
  const pos = [[0, 50], [10, 10], [20, 90], [30, 40], [40, 40]];
  const nums = M.smoothPath(pos).replace(/[MC]/g, " ").trim().split(/\s+/).map(Number);
  const segs = [];
  for (let i = 2; i < nums.length; i += 6) segs.push(nums.slice(i, i + 6));
  assert.equal(segs.length, pos.length - 1);
  segs.forEach((s, i) => {
    const lo = Math.min(pos[i][1], pos[i + 1][1]), hi = Math.max(pos[i][1], pos[i + 1][1]);
    [s[1], s[3]].forEach((y) => assert.ok(y >= lo && y <= hi, "第 " + i + " 段控制點 y=" + y + " 超出 " + lo + "~" + hi));
    assert.deepEqual([s[4], s[5]], pos[i + 1]);
  });
});
