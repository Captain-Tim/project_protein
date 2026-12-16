// Captain 的指標規則:有氧與重訓 PR、部位週任務、課表循環、熱力圖、趨勢圖格線。
// 純函式,不碰 DOM;頁面與 scripts/test_captain_metrics.js 共用。sessions 需先依日期排序。
"use strict";
(function (w) {
  const U = w.Util;
  const { weekStart, addDays, round2 } = U;

  // 距離門檻:避免短距離衝刺霸占最快配速
  const MIN_PR_KM = 2;
  // 趨勢圖最多取 8 次,每個點都標得到日期。見 strength-weight-trend.md
  const TREND_SESSIONS = 8;
  // 一週三個訓練日類別都練到才算達標週
  const WEEKLY_PARTS = ["Leg/Shoulder Day", "Chest/Back Day", "Cardio"];
  // 動作 tab 依部位分,比 WEEKLY_PARTS 的訓練日類別更細。新動作要在這裡登記部位
  const TAB_PARTS = ["Leg", "Shoulder", "Chest", "Back", "Cardio"];
  const EXERCISE_PART = {
    "Sumo Squat": "Leg", "Hack Squat": "Leg", "Split Squat": "Leg",
    "Lateral Raise": "Shoulder", "Face Pull": "Shoulder",
    "Bench Press": "Chest", "Triceps Pushdown": "Chest",
    "Lat Pulldown": "Back", "Seated Row": "Back",
  };

  const sortSessions = (sessions) => (sessions || []).slice().sort((a, b) => a.date.localeCompare(b.date));

  // 歷史最長連續週數。同週多次只算一次,平手保留較早的區段,所以追平不算最新
  function longestWeekRun(weekStarts) {
    const weeks = [...new Set(weekStarts)].sort();
    if (!weeks.length) return null;
    let longest = 1, current = 1, endWeek = weeks[0];
    for (let i = 1; i < weeks.length; i++) {
      current = addDays(weeks[i - 1], 7) === weeks[i] ? current + 1 : 1;
      if (current > longest) { longest = current; endWeek = weeks[i]; }
    }
    return { weeks: longest, endWeek: endWeek, isLatest: endWeek === weeks[weeks.length - 1] };
  }

  // ---- 有氧:依動作過濾後,同一天多筆合併成一次 day-run ----
  function buildDayRuns(sessions, exercise) {
    const byDate = new Map();
    sessions.forEach((s) => {
      (s.cardio || []).forEach((c) => {
        if (c.exercise !== exercise) return;
        const cur = byDate.get(s.date) || { date: s.date, km: 0, min: 0, n: 0, one: null, speed: undefined };
        cur.km += c.distance_km; cur.min += c.duration_min;
        cur.n += 1; cur.one = c;
        if (c.work_speed_kmh != null) cur.speed = Math.max(cur.speed ?? 0, c.work_speed_kmh);
        byDate.set(s.date, cur);
      });
    });
    // 心率、坡度、阻力、卡路里只在當天恰好一筆時才帶
    return [...byDate.values()].map((r) => ({
      date: r.date, km: round2(r.km), min: r.min,
      hr: r.n === 1 ? r.one.avg_hr_bpm : undefined,
      maxhr: r.n === 1 ? r.one.max_hr_bpm : undefined,
      // 衝刺速度是設定值,同日多筆取最大
      speed: r.speed,
      incline: r.n === 1 ? r.one.incline_level : undefined,
      res: r.n === 1 ? r.one.resistance_level : undefined,
      kcal: r.n === 1 ? r.one.calories_kcal : undefined,
    })).sort((a, b) => a.date.localeCompare(b.date));
  }

  // 嚴格比較:平手保留較早的紀錄。isNew = 紀錄落在最後一次
  function personalRecords(runs) {
    if (!runs.length) return { fastestPace: null, longestRun: null, longestTime: null, mostCalories: null, topSpeed: null, longestWeekStreak: null, latest: null, isNew: {} };
    const lastDate = runs[runs.length - 1].date;
    let fp = null, lr = null, lt = null, mc = null, ts = null;
    runs.forEach((r) => {
      const pace = r.min / r.km;
      if (r.km >= MIN_PR_KM && (!fp || pace < fp.pace)) fp = { pace, date: r.date, km: r.km };
      if (!lr || r.km > lr.km) lr = { km: r.km, date: r.date };
      if (!lt || r.min > lt.min) lt = { min: r.min, date: r.date };
      // 沒記卡路里的日子不參賽,不當成 0
      if (r.kcal != null && (!mc || r.kcal > mc.kcal)) mc = { kcal: r.kcal, date: r.date };
      if (r.speed != null && (!ts || r.speed > ts.kmh)) ts = { kmh: r.speed, date: r.date };
    });
    const streak = longestWeekRun(runs.map((r) => weekStart(r.date)));
    return {
      fastestPace: fp, longestRun: lr, longestTime: lt, mostCalories: mc, topSpeed: ts,
      longestWeekStreak: streak && { weeks: streak.weeks, endWeek: streak.endWeek }, latest: lastDate,
      isNew: {
        fastestPace: !!fp && fp.date === lastDate, longestRun: !!lr && lr.date === lastDate,
        longestTime: !!lt && lt.date === lastDate, mostCalories: !!mc && mc.date === lastDate,
        topSpeed: !!ts && ts.date === lastDate,
      },
    };
  }

  // 有氧 PR 依動作定義,沒列到的走 DEFAULT。HIIT 規則見 hiit-intervals.md
  const CARDIO_PR_DEFAULT = { keys: ["fastestPace", "longestRun", "longestTime"], distLabel: "LONGEST RUN" };
  const CARDIO_PR = {
    Cycling: { keys: ["mostCalories", "longestRun", "longestTime"], distLabel: "LONGEST RIDE" },
    HIIT: { keys: ["topSpeed", "longestWeekStreak", "mostCalories"], distLabel: "LONGEST RUN" },
  };
  const cardioPRSpec = (exercise) => CARDIO_PR[exercise] || CARDIO_PR_DEFAULT;

  // ---- 重訓:單一動作每次出現的統計(單組最大重量 + 當次總量) ----
  function strengthSessionStats(sessions, exercise) {
    const stats = [];
    sessions.forEach((s) => {
      let sets = [], unit = "";
      (s.strength || []).forEach((ex) => {
        if (ex.exercise !== exercise) return;
        unit = ex.unit || "";
        ex.sets.forEach((st) => { if (st.weight != null) sets.push(st); });
      });
      if (!sets.length) return;
      const maxWeight = Math.max(...sets.map((st) => st.weight));
      const volume = Math.round(sets.reduce((a, st) => a + st.weight * (st.reps || 0), 0));
      stats.push({ date: s.date, unit, maxWeight, volume, sets, setCount: sets.length });
    });
    return stats.sort((a, b) => a.date.localeCompare(b.date));
  }
  // 平手保留較早的紀錄
  function bestBy(stats, key) {
    if (!stats.length) return null;
    let best = stats[0];
    stats.forEach((r) => { if (r[key] > best[key]) best = r; });
    return { value: best[key], unit: best.unit, date: best.date, isNew: best.date === stats[stats.length - 1].date };
  }
  const strengthWeightPR = (stats) => { const b = bestBy(stats, "maxWeight"); return b && { weight: b.value, unit: b.unit, date: b.date, isNew: b.isNew }; };
  const strengthVolumePR = (stats) => { const b = bestBy(stats, "volume"); return b && { volume: b.value, unit: b.unit, date: b.date, isNew: b.isNew }; };
  // 該動作史上最長連續訓練週數
  function strengthWeeklyStreak(sessions, exercise) {
    const weeks = [];
    sessions.forEach((s) => (s.strength || []).forEach((ex) => { if (ex.exercise === exercise) weeks.push(weekStart(s.date)); }));
    const r = longestWeekRun(weeks);
    return r && { weeks: r.weeks, recordWeek: r.endWeek, isNew: r.isLatest };
  }

  // ---- 整體訓練:一週三部位都練到才算達標週 ----
  const emptyWeek = () => ({ "Leg/Shoulder Day": false, "Chest/Back Day": false, "Cardio": false });
  function weekPartAgg(sessions) {
    const map = new Map();
    sessions.forEach((s) => {
      const ws = weekStart(s.date);
      const cur = map.get(ws) || emptyWeek();
      if (cur[s.type] != null) cur[s.type] = true;
      map.set(ws, cur);
    });
    return map;
  }
  const isCompletePartWeek = (a) => !!a && WEEKLY_PARTS.every((p) => a[p]);
  // 連續達標週。本週還沒結束 -> 未達標不算斷,已達標則計入
  function partStreak(sessions, todayStr) {
    const agg = weekPartAgg(sessions);
    let cursor = weekStart(todayStr), n = 0;
    if (isCompletePartWeek(agg.get(cursor))) n++;
    cursor = addDays(cursor, -7);
    while (isCompletePartWeek(agg.get(cursor))) { n++; cursor = addDays(cursor, -7); }
    return n;
  }
  function currentPartQuest(sessions, todayStr) {
    const ws = weekStart(todayStr);
    const a = weekPartAgg(sessions).get(ws) || emptyWeek();
    const weekEnd = addDays(ws, 6);
    const daysLeft = Math.max(0, U.daysBetween(todayStr, weekEnd) + 1);
    const doneCount = WEEKLY_PARTS.filter((p) => a[p]).length;
    return { weekStart: ws, weekEnd, parts: a, doneCount, questPct: doneCount / WEEKLY_PARTS.length, daysLeft };
  }

  // ---- 課表:A/B 依日曆交替,不跟著實際訓練停住。見 captain-program.md ----
  // 以 getDay() 為索引,從星期日起算
  const DOW_KEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  function cycleFor(program, dateStr) {
    const n = Math.round(U.daysBetween(program.anchor.week_start, weekStart(dateStr)) / 7);
    // 錨點之前 n 為負,JS 的 % 會給負餘數,所以另外取模
    if (((n % 2) + 2) % 2 === 0) return program.anchor.cycle;
    return program.anchor.cycle === "A" ? "B" : "A";
  }
  // 當天的課表項目;null 是休息日,異常資料也回 null
  function programFor(program, dateStr) {
    const week = program.cycles[cycleFor(program, dateStr)];
    if (!week) return null;
    return week[DOW_KEY[U.toDate(dateStr).getDay()]] || null;
  }

  // ---- ACTIVITY 熱力圖:整體訓練日總覽,依當天 session 數分級 ----
  function buildDayActivity(sessions) {
    const byDate = new Map();
    sessions.forEach((s) => {
      const cur = byDate.get(s.date) || { date: s.date, count: 0, types: new Set() };
      cur.count++; cur.types.add(s.type);
      byDate.set(s.date, cur);
    });
    return byDate;
  }
  const heatmapLevel = (count) => (count <= 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : 3);
  // totalDays 是區間內有訓練的天數
  function heatmapRange(byDate, fromDate, toDate, todayStr) {
    let totalDays = 0;
    const weeks = U.heatmapWeeks(fromDate, toDate, todayStr, (date) => {
      const r = byDate.get(date);
      if (r) totalDays++;
      return { date, count: r ? r.count : 0, types: r ? [...r.types] : [], level: heatmapLevel(r ? r.count : 0) };
    });
    return { weeks, totalDays, firstDate: fromDate };
  }

  // ---- 動作 tab ----
  // 該部位練過的動作,依次數由多到少
  function exercisesFor(sessions, part) {
    const count = new Map();
    const add = (name) => count.set(name, (count.get(name) || 0) + 1);
    if (part === "Cardio") {
      sessions.forEach((s) => (s.cardio || []).forEach((c) => add(c.exercise)));
    } else {
      sessions.forEach((s) => (s.strength || []).forEach((e) => { if (EXERCISE_PART[e.exercise] === part) add(e.exercise); }));
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }
  // 該部位最近一次練到的動作,找不到就退而求其次選最常練的
  function mostRecentExerciseIn(sessions, part) {
    for (let i = sessions.length - 1; i >= 0; i--) {
      const s = sessions[i];
      const list = part === "Cardio" ? (s.cardio || []) : (s.strength || []).filter((e) => EXERCISE_PART[e.exercise] === part);
      if (list.length) return list[0].exercise;
    }
    return exercisesFor(sessions, part)[0] || null;
  }
  // 開頁時預設選最後一次訓練的部位
  function partOfLastSession(sessions) {
    for (let i = sessions.length - 1; i >= 0; i--) {
      const s = sessions[i];
      const list = s.type === "Cardio" ? (s.cardio || []) : (s.strength || []);
      if (!list.length) continue;
      const part = s.type === "Cardio" ? "Cardio" : EXERCISE_PART[list[0].exercise];
      if (part) return part;
    }
    return "Cardio";
  }

  // ---- 重量趨勢圖幾何。見 strength-weight-trend.md ----
  // y 軸格線只畫實際出現過的重量:最低與最高必收,中間值太擠就省略
  const GRID_MAX = 4, GRID_MIN_GAP = 14;
  function gridValues(ys, Y) {
    const uniq = [...new Set(ys)].sort((a, b) => a - b);
    if (uniq.length <= 1) return uniq;
    const hi = uniq[uniq.length - 1], out = [uniq[0]];
    for (let i = 1; i < uniq.length - 1 && out.length < GRID_MAX - 1; i++) {
      const v = uniq[i];
      if (Math.abs(Y(v) - Y(out[out.length - 1])) >= GRID_MIN_GAP && Math.abs(Y(hi) - Y(v)) >= GRID_MIN_GAP) out.push(v);
    }
    out.push(hi);
    return out;
  }
  // Catmull-Rom 轉 Bezier 平滑曲線。控制點 y 夾在每段兩端之間,曲線才不會超過實際極值
  function smoothPath(pos) {
    const clampY = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
    let d = "M " + pos[0][0] + " " + pos[0][1];
    for (let i = 0; i < pos.length - 1; i++) {
      const p0 = pos[i - 1] || pos[i], p1 = pos[i], p2 = pos[i + 1], p3 = pos[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = clampY(p1[1] + (p2[1] - p0[1]) / 6, p1[1], p2[1]);
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = clampY(p2[1] - (p3[1] - p1[1]) / 6, p1[1], p2[1]);
      d += " C " + c1x + " " + c1y + " " + c2x + " " + c2y + " " + p2[0] + " " + p2[1];
    }
    return d;
  }

  w.CaptainMetrics = {
    MIN_PR_KM, TREND_SESSIONS, WEEKLY_PARTS, TAB_PARTS, EXERCISE_PART, GRID_MAX, GRID_MIN_GAP,
    sortSessions, longestWeekRun,
    buildDayRuns, personalRecords, cardioPRSpec,
    strengthSessionStats, strengthWeightPR, strengthVolumePR, strengthWeeklyStreak,
    weekPartAgg, isCompletePartWeek, partStreak, currentPartQuest,
    cycleFor, programFor,
    buildDayActivity, heatmapLevel, heatmapRange,
    exercisesFor, mostRecentExerciseIn, partOfLastSession,
    gridValues, smoothPath,
  };
})(typeof window !== "undefined" ? window : this);
