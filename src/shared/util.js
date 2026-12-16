// 兩人頁面共用的純函式:日期、格式、熱力圖格子。不碰 DOM,Node 測試可直接載入。
"use strict";
(function (w) {
  const DAY = 86400000;
  const WEEKDAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // 日期一律用本地時區的 YYYY-MM-DD 字串,不用 toISOString(會位移到 UTC)
  const toDate = (s) => new Date(s + "T00:00:00");
  const toStr = (d) =>
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const todayStr = () => toStr(new Date());
  const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / DAY);
  // 月/日,例如 12/5
  const md = (s) => { const d = toDate(s); return (d.getMonth() + 1) + "/" + d.getDate(); };

  // 週一為一週之始
  function weekStart(dateStr) {
    const d = toDate(dateStr);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return toStr(d);
  }
  function addDays(dateStr, n) {
    const d = toDate(dateStr);
    d.setDate(d.getDate() + n);
    return toStr(d);
  }

  const round1 = (n) => Math.round(n * 10) / 10;
  const round2 = (n) => Math.round(n * 100) / 100;

  // 配速 min/km -> "m:ss"
  function formatPace(p) {
    if (typeof p !== "number" || !isFinite(p) || p <= 0) return "—";
    const mm = Math.floor(p);
    const ss = Math.round((p - mm) * 60);
    return ss === 60 ? mm + 1 + ":00" : mm + ":" + String(ss).padStart(2, "0");
  }
  const paceText = (min, km) => (km > 0 && min > 0 ? formatPace(min / km) : "—");

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // 最近 n 週(含本週)每週的距離,沒練的週是 0
  function weeklyDistance(runs, todayStr, n) {
    n = n || 8;
    const km = new Map();
    runs.forEach((r) => { const ws = weekStart(r.date); km.set(ws, (km.get(ws) || 0) + r.km); });
    const cur = weekStart(todayStr);
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const ws = addDays(cur, -7 * i);
      out.push({ weekStart: ws, km: km.has(ws) ? round1(km.get(ws)) : 0, isCurrent: i === 0 });
    }
    return out;
  }

  // 熱力圖:把 [fromDate..toDate] 切成一欄一週(週一到週日)。
  // 區間外與今天之後的格子是 null,其餘由 cellFor(date) 決定內容。
  function heatmapWeeks(fromDate, toDate, todayStr, cellFor) {
    const lastWeek = weekStart(toDate);
    const weeks = [];
    for (let ws = weekStart(fromDate); ws <= lastWeek; ws = addDays(ws, 7)) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const date = addDays(ws, d);
        col.push(date < fromDate || date > toDate || date > todayStr ? null : cellFor(date));
      }
      weeks.push(col);
    }
    return weeks;
  }

  // RECENT 是含今天的最近 365 天
  const HEATMAP_DAYS = 365;
  const recentRange = (todayStr) => [addDays(todayStr, -(HEATMAP_DAYS - 1)), todayStr];
  const yearRange = (year) => [year + "-01-01", year + "-12-31"];

  // 年份 tab:最早資料年份到今年,連續列出。未來日期不產生未來年份
  function heatmapYears(dates, todayStr) {
    const thisYear = Number(todayStr.slice(0, 4));
    const first = dates.reduce((min, d) => Math.min(min, Number(d.slice(0, 4))), thisYear);
    const out = [];
    for (let y = thisYear; y >= first; y--) out.push(y);
    return out;
  }

  w.Util = {
    DAY: DAY, WEEKDAY: WEEKDAY, MONTH: MONTH, HEATMAP_DAYS: HEATMAP_DAYS,
    toDate: toDate, toStr: toStr, todayStr: todayStr, daysBetween: daysBetween, md: md,
    weekStart: weekStart, addDays: addDays,
    round1: round1, round2: round2, formatPace: formatPace, paceText: paceText, esc: esc,
    weeklyDistance: weeklyDistance,
    heatmapWeeks: heatmapWeeks, recentRange: recentRange, yearRange: yearRange, heatmapYears: heatmapYears,
  };
})(typeof window !== "undefined" ? window : this);
