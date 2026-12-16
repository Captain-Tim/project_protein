// Monkey 的指標規則:週任務、streak、炸雞券、PR、熱力圖。不碰 DOM,dashboard、wallet、build 與測試共用。
"use strict";
(function (w) {
  const U = w.Util;
  const weekStart = U.weekStart;
  const addDays = U.addDays;
  const WEEKLY_GOAL = { runs: 3, minutes: 150 };
  // 炸雞券從這一週開始核發,更早的達標週不回溯。
  const REWARD_START_WEEK = "2026-07-27";

  // 一天算一次 run:同日多筆 cardio 合併(距離相加、時間相加)。
  // 殘缺資料進 invalid,不靜默略過
  function buildDayRuns(sessions) {
    const byDate = new Map();
    const invalid = [];
    (sessions || []).forEach((s) => {
      const date = s && s.date;
      (s && s.cardio ? s.cardio : []).forEach((c) => {
        const min = c && c.duration_min;
        const km = c && c.distance_km;
        const okMin = typeof min === "number" && isFinite(min) && min > 0;
        const okKm = typeof km === "number" && isFinite(km) && km > 0;
        if (!date || !okMin || !okKm) {
          invalid.push({
            date: date || "(no date)",
            reason: !date ? "missing date" : !okKm ? "missing distance_km" : "missing duration_min",
          });
          return;
        }
        const cur = byDate.get(date) || { date: date, km: 0, min: 0 };
        cur.km += km;
        cur.min += min;
        byDate.set(date, cur);
      });
    });
    const runs = [...byDate.values()]
      .map((r) => ({ date: r.date, km: Math.round(r.km * 100) / 100, min: r.min }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { runs: runs, invalid: invalid };
  }

  function weekAgg(dayRuns) {
    const map = new Map();
    dayRuns.forEach((r) => {
      const k = weekStart(r.date);
      const cur = map.get(k) || { runs: 0, km: 0, min: 0 };
      cur.runs += 1;
      cur.km += r.km;
      cur.min += r.min;
      map.set(k, cur);
    });
    return map;
  }

  const isCompleteWeek = (a) => !!a && a.runs >= WEEKLY_GOAL.runs && a.min >= WEEKLY_GOAL.minutes;

  function currentQuest(dayRuns, todayStr) {
    const ws = weekStart(todayStr);
    const a = weekAgg(dayRuns).get(ws) || { runs: 0, km: 0, min: 0 };
    const runsPct = Math.min(1, a.runs / WEEKLY_GOAL.runs);
    const minutesPct = Math.min(1, a.min / WEEKLY_GOAL.minutes);
    const weekEnd = addDays(ws, 6);
    const daysLeft = U.daysBetween(todayStr, weekEnd) + 1;
    return {
      weekStart: ws,
      weekEnd: weekEnd,
      runs: a.runs,
      minutes: a.min,
      km: Math.round(a.km * 100) / 100,
      runsPct: runsPct,
      minutesPct: minutesPct,
      questPct: (runsPct + minutesPct) / 2,
      complete: isCompleteWeek(a),
      daysLeft: Math.max(0, daysLeft),
    };
  }

  // 連續達標週。本週還沒結束 -> 未達標不算斷,已達標則計入。
  function streak(dayRuns, todayStr) {
    const agg = weekAgg(dayRuns);
    let cursor = weekStart(todayStr);
    let n = 0;
    if (isCompleteWeek(agg.get(cursor))) n += 1;
    cursor = addDays(cursor, -7);
    while (isCompleteWeek(agg.get(cursor))) {
      n += 1;
      cursor = addDays(cursor, -7);
    }
    return n;
  }

  // 達標券由訓練資料推導、不存;特別券來自 grants。兩者以 id 區分,
  // 對不上的使用或發券紀錄進 problems,由 build 擋下。規則見 monkey-fried-chicken-award.md。
  function coupons(dayRuns, redemptions, grants) {
    const byWeek = new Map();
    dayRuns.forEach((r) => {
      const k = weekStart(r.date);
      const arr = byWeek.get(k) || [];
      arr.push(r);
      byWeek.set(k, arr);
    });

    // 取得日是兩項條件首次同時成立的日期,所以逐日累加
    const earned = new Map();
    byWeek.forEach((rs, ws) => {
      if (ws < REWARD_START_WEEK) return;
      let runs = 0;
      let min = 0;
      let on = null;
      rs.slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .forEach((r) => {
          runs += 1;
          min += r.min;
          if (!on && isCompleteWeek({ runs: runs, min: min })) on = r.date;
        });
      if (on) earned.set(ws, on);
    });

    const problems = [];
    const issued = new Map();
    [...earned.keys()].sort().forEach((ws) => {
      issued.set("quest:" + ws, {
        id: "quest:" + ws,
        kind: "quest",
        week_start: ws,
        week_end: addDays(ws, 6),
        earned_on: earned.get(ws),
        reason: null,
      });
    });

    (grants || []).forEach((g) => {
      const id = g && g.id;
      const on = g && g.granted_on;
      const why = g && g.reason;
      if (!id || !on || !why) {
        problems.push({ id: id || "(no id)", reason: "grant missing id, granted_on or reason" });
      } else if (id.indexOf("quest:") === 0) {
        problems.push({ id: id, reason: "grant id must not start with \"quest:\"" });
      } else if (issued.has(id)) {
        problems.push({ id: id, reason: "duplicate grant id" });
      } else {
        issued.set(id, {
          id: id,
          kind: "special",
          week_start: null,
          week_end: null,
          earned_on: on,
          reason: why,
        });
      }
    });

    const used = new Map();
    (redemptions || []).forEach((x) => {
      const id = x && x.id;
      const on = x && x.used_on;
      if (!id || !on) {
        problems.push({ id: id || "(no id)", reason: "missing id or used_on" });
      } else if (!issued.has(id)) {
        problems.push({ id: id, reason: "no such coupon" });
      } else if (used.has(id)) {
        problems.push({ id: id, reason: "coupon used twice" });
      } else if (on < issued.get(id).earned_on) {
        problems.push({ id: id, reason: "used on " + on + " but earned on " + issued.get(id).earned_on });
      } else {
        used.set(id, x);
      }
    });

    // 新的在前;同日取得依 id 排序
    const list = [...issued.values()]
      .sort((a, b) => (a.earned_on === b.earned_on ? b.id.localeCompare(a.id) : b.earned_on.localeCompare(a.earned_on)))
      .map((c) => {
        const u = used.get(c.id);
        return {
          id: c.id,
          kind: c.kind,
          week_start: c.week_start,
          week_end: c.week_end,
          earned_on: c.earned_on,
          reason: c.reason,
          status: u ? "used" : "available",
          used_on: u ? u.used_on : null,
          note: u && u.note != null ? u.note : null,
        };
      });

    return {
      coupons: list,
      available: list.filter((c) => c.status === "available").length,
      used: list.filter((c) => c.status === "used").length,
      problems: problems,
    };
  }

  // 距離門檻:避免短距離衝刺霸占最快配速
  const MIN_PR_KM = 2;
  const paceOf = (r) => r.min / r.km;

  function personalRecords(dayRuns) {
    if (!dayRuns.length) {
      return {
        fastestPace: null, longestRun: null, longestTime: null,
        isNew: { fastestPace: false, longestRun: false, longestTime: false },
      };
    }
    const lastDate = dayRuns[dayRuns.length - 1].date;
    // 嚴格比較:平手保留較早的紀錄
    let fp = null, lr = null, lt = null;
    dayRuns.forEach((r) => {
      if (r.km >= MIN_PR_KM && (!fp || paceOf(r) < fp.pace)) fp = { pace: paceOf(r), date: r.date, km: r.km };
      if (!lr || r.km > lr.km) lr = { km: r.km, date: r.date };
      if (!lt || r.min > lt.min) lt = { min: r.min, date: r.date };
    });
    return {
      fastestPace: fp,
      longestRun: lr,
      longestTime: lt,
      isNew: {
        fastestPace: !!fp && fp.date === lastDate,
        longestRun: !!lr && lr.date === lastDate,
        longestTime: !!lt && lt.date === lastDate,
      },
    };
  }

  // 最近一個訓練日的彙總。直接掃 sessions,純重訓日才不會被跳過
  function lastWorkout(sessions) {
    const dates = [...new Set((sessions || []).map((s) => s && s.date).filter(Boolean))].sort();
    if (!dates.length) return null;
    const date = dates[dates.length - 1];
    const day = (sessions || []).filter((s) => s && s.date === date);
    const cardio = day.reduce((a, s) => a.concat(s.cardio || []), []);
    const strength = day.reduce((a, s) => a.concat(s.strength || []), []);
    // 心率、坡度、阻力、卡路里只在當天恰好一筆 cardio 時顯示
    const only = cardio.length === 1 ? cardio[0] : {};
    return {
      date: date,
      kind: cardio.length ? "cardio" : "strength",
      names: [...new Set(cardio.length ? cardio.map((c) => c.exercise) : day.map((s) => s.type))],
      km: Math.round(cardio.reduce((a, c) => a + (c.distance_km || 0), 0) * 100) / 100,
      min: Math.round(cardio.reduce((a, c) => a + (c.duration_min || 0), 0) * 10) / 10,
      // 0 是有效值,用 != null 判斷
      hr: only.avg_hr_bpm,
      maxhr: only.max_hr_bpm,
      incline: only.incline_level,
      res: only.resistance_level,
      kcal: only.calories_kcal,
      exCount: strength.length,
      setCount: strength.reduce((a, e) => a + (e.sets || []).length, 0),
      exNames: strength.map((e) => e.exercise),
    };
  }

  // beforeDate 之前最近一個有 cardio 的日子,作為 ▲▼ 的比較基準
  function prevCardioDay(sessions, beforeDate) {
    const byDate = new Map();
    (sessions || []).forEach((s) => {
      if (!s || !s.date || s.date >= beforeDate) return;
      (s.cardio || []).forEach((c) => {
        const cur = byDate.get(s.date) || { date: s.date, km: 0, min: 0 };
        cur.km += c.distance_km || 0;
        cur.min += c.duration_min || 0;
        byDate.set(s.date, cur);
      });
    });
    const dates = [...byDate.keys()].sort();
    if (!dates.length) return null;
    const d = byDate.get(dates[dates.length - 1]);
    return { date: d.date, km: Math.round(d.km * 100) / 100, min: Math.round(d.min * 10) / 10 };
  }

  const heatmapLevel = (km) => (km <= 0 ? 0 : km <= 3 ? 1 : km <= 6 ? 2 : 3);

  // 熱力圖格子是當天的跑量;totalRuns 是區間內有跑的天數
  function heatmapRange(dayRuns, fromDate, toDate, todayStr) {
    const byDate = new Map(dayRuns.map((r) => [r.date, r]));
    let totalRuns = 0;
    const weeks = U.heatmapWeeks(fromDate, toDate, todayStr, (date) => {
      const r = byDate.get(date);
      if (r) totalRuns += 1;
      const km = r ? r.km : 0;
      return { date: date, km: km, level: heatmapLevel(km) };
    });
    return { weeks: weeks, totalRuns: totalRuns, firstDate: fromDate };
  }
  const heatmap = (dayRuns, todayStr) => heatmapRange(dayRuns, ...U.recentRange(todayStr), todayStr);
  const heatmapYear = (dayRuns, year, todayStr) => heatmapRange(dayRuns, ...U.yearRange(year), todayStr);
  const heatmapYears = (dayRuns, todayStr) => U.heatmapYears(dayRuns.map((r) => r.date), todayStr);

  w.MonkeyMetrics = {
    WEEKLY_GOAL: WEEKLY_GOAL,
    REWARD_START_WEEK: REWARD_START_WEEK,
    MIN_PR_KM: MIN_PR_KM,
    weeklyDistance: U.weeklyDistance,
    heatmapLevel: heatmapLevel,
    HEATMAP_DAYS: U.HEATMAP_DAYS,
    heatmapRange: heatmapRange,
    heatmap: heatmap,
    heatmapYear: heatmapYear,
    heatmapYears: heatmapYears,
    buildDayRuns: buildDayRuns,
    formatPace: U.formatPace,
    weekStart: weekStart,
    addDays: addDays,
    weekAgg: weekAgg,
    isCompleteWeek: isCompleteWeek,
    currentQuest: currentQuest,
    streak: streak,
    coupons: coupons,
    personalRecords: personalRecords,
    lastWorkout: lastWorkout,
    prevCardioDay: prevCardioDay,
  };
})(typeof window !== "undefined" ? window : this);
