// 兩個 dashboard 共用的畫面元件。產生 HTML 字串或綁定事件,資料規則不放這裡。
"use strict";
(function (w) {
  const U = w.Util;
  const esc = U.esc;
  const $ = (id) => document.getElementById(id);
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "S");

  // 生日帽:本地日期等於生日時顯示
  function birthdayHat(today) {
    const pf = w.PROFILE_DATA;
    if (pf && today.slice(5) === pf.birthday) $("bhat").hidden = false;
  }

  // ---- PR 卡 ----
  const prCard = (isNew, icon, value, label, date) =>
    '<div class="pr' + (isNew ? " new" : "") + '">' +
      (isNew ? '<span class="tag">NEW!</span>' : "") +
      '<div class="t">' + icon + "</div>" +
      '<div class="v' + (isNew ? " accent" : "") + '">' + value + "</div>" +
      '<div class="lbl" style="margin-top:2px">' + label + "</div>" +
      '<div class="d">' + date + "</div>" +
    "</div>";
  const prTag = (icon) => '<span class="lwPR">' + icon + " NEW PR</span>";

  // ---- LAST WORKOUT ----
  // 第三個參數是漲跌幅,可省略
  const lwStat = (v, unit, d) =>
    '<div><div class="v">' + v + '</div><div class="lbl">' + unit + "</div>" + (d || "") + "</div>";

  // 漲跌幅。門檻擋浮點殘差,持平顯示「— 0 單位」,方向只靠 ▲▼ 與顏色
  function delta(v, eps, up, down, flat) {
    if (v == null) return "";
    if (Math.abs(v) < eps) return '<span class="delta flat">' + flat + "</span>";
    return '<span class="delta ' + (v > 0 ? "up" : "down") + '">' + (v > 0 ? up(v) : down(-v)) + "</span>";
  }
  // 與前一次比較距離與配速
  function cardioDeltas(last, prev) {
    const dk = U.round2(last.km - prev.km);
    const dsec = Math.round((prev.min / prev.km - last.min / last.km) * 60);
    return {
      km: delta(dk, 0.01, (v) => "▲ " + v + " km", (v) => "▼ " + v + " km", "— 0.0 km"),
      pace: delta(dsec, 1, (v) => "▲ " + v + " sec", (v) => "▼ " + v + " sec", "— 0 sec"),
    };
  }

  // 有氧的選配欄位。0 是有效值,用 != null 判斷;最高與平均心率分開顯示,不互相代用
  function cardioExtras(x) {
    const html =
      (x.hr != null ? "<div><b>" + x.hr + "</b><span>BPM</span></div>" : "") +
      (x.maxhr != null ? "<div><b>" + x.maxhr + "</b><span>MAX BPM</span></div>" : "") +
      (x.incline != null ? "<div><b>" + x.incline + "</b><span>INCLINE</span></div>" : "") +
      (x.res != null ? "<div><b>" + x.res + "</b><span>RESISTANCE</span></div>" : "") +
      (x.kcal != null ? "<div><b>" + x.kcal + "</b><span>KCAL</span></div>" : "");
    return html ? '<div class="lwExtra">' + html + "</div>" : "";
  }

  // 卡片內容。name 已跳脫,可含破紀錄標籤
  function lastWorkoutHTML(date, today, name, body) {
    const days = U.daysBetween(date, today);
    const ago = days === 0 ? "TODAY" : days === 1 ? "YESTERDAY" : days + " DAYS AGO";
    const state = days > 14 ? "stale" : days > 7 ? "warn" : "fresh";
    return '<div class="lwHead"><div class="tlSub">LAST WORKOUT</div>' +
        '<span class="lbl lwAgo ' + state + '">' + ago + "</span></div>" +
      '<div class="lwName">' + name + "</div>" +
      '<div class="lwDate">' + U.md(date) + " (" + U.WEEKDAY[U.toDate(date).getDay()] + ")</div>" +
      body +
      '<div class="lwFoot"><span class="lwGo">VIEW DETAIL ›</span></div>';
  }

  // ---- WEEKLY DISTANCE ----
  function weeklyDistanceHTML(wd) {
    const maxKm = Math.max(1, ...wd.map((x) => x.km));
    return '<div style="display:flex;justify-content:space-between;align-items:baseline">' +
        '<div class="tlSub">WEEKLY DISTANCE</div>' +
        '<span class="lbl">THIS WEEK <span class="num accent" style="font-size:12px">' + wd[wd.length - 1].km + " km</span></span>" +
      "</div>" +
      '<div class="bars" style="margin-top:12px">' +
        wd.map((x) => '<span class="slot" data-tip="' + x.weekStart + " · " + x.km + ' km">' +
          '<i class="' + (x.km > 0 ? "on" : "") + (x.isCurrent ? " cur" : "") + '" style="height:' +
          Math.max(2, (x.km / maxKm) * 100) + '%"></i></span>').join("") +
      "</div>" +
      '<div class="barx">' +
        wd.map((x) => "<span>" + (x.isCurrent ? "NOW" : x.weekStart.slice(5).replace("-", "/")) + "</span>").join("") +
      "</div>";
  }

  // ---- ACTIVITY 熱力圖 ----
  const HM_COL = 17; // 13px 格子 + 4px gap,捲動定位用

  // o: { weeks, firstDate, view, years, count, tipFor(cell), tabClass, rowClass }
  // tipFor 回傳提示文字;格子有 active 才可點開詳情
  function heatmapHTML(o) {
    let lastMon = -1;
    const monCells = o.weeks.map((col, i) => {
      const first = col.find((c) => c);
      const d = U.toDate(first ? first.date : o.firstDate);
      const mo = d.getMonth();
      // 該欄的第一格落在月初才標,避免月份標在月中
      const show = mo !== lastMon && d.getDate() <= 7;
      if (show) lastMon = mo;
      return '<span style="grid-column:' + (i + 1) + '">' + (show ? U.MONTH[mo] : "") + "</span>";
    }).join("");

    const cells = o.weeks.map((col) => col.map((c) => c
      ? '<i class="l' + c.level + '" data-tip="' + c.date + " · " + o.tipFor(c) + '"' + (c.level ? ' data-date="' + c.date + '"' : "") + "></i>"
      : '<i class="empty"></i>'
    ).join("")).join("");

    const tabs = ["recent"].concat(o.years).map((v) => {
      const on = String(v) === String(o.view);
      return '<button class="' + o.tabClass + (on ? " on" : "") + '" data-view="' + v + '" aria-pressed="' + on + '">' +
        (v === "recent" ? "RECENT" : v) + "</button>";
    }).join("");

    const scope = o.view === "recent" ? "THE PAST " + U.HEATMAP_DAYS + " DAYS" : o.view;
    const gridCols = "grid-template-columns:repeat(" + o.weeks.length + ",13px)";
    return '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap">' +
        '<b style="font-size:13px">ACTIVITY</b>' +
        '<div class="' + o.rowClass + '">' + tabs + "</div>" +
      "</div>" +
      '<div class="lbl" style="margin:6px 0 12px">' + o.count + " IN " + scope + "</div>" +
      '<div class="hmBody">' +
        '<div class="hmDays"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>' +
        '<div class="hmScroll" id="hmScroll">' +
          '<div class="hmMon" style="' + gridCols + '">' + monCells + "</div>" +
          '<div class="hmGrid" style="' + gridCols + '">' + cells + "</div>" +
        "</div>" +
      "</div>" +
      '<div class="hmLegend">LESS' +
        '<i style="background:var(--hm0)"></i><i style="background:var(--hm1)"></i>' +
        '<i style="background:var(--hm2)"></i><i style="background:var(--hm3)"></i>MORE</div>';
  }

  // 含今天的視圖捲到最右,過去年份停在最左
  function scrollHeatmap(weeks, today) {
    const sc = $("hmScroll");
    const todayCol = weeks.findIndex((col) => col.some((c) => c && c.date === today));
    sc.scrollLeft = todayCol < 0 ? 0 : Math.max(0, (todayCol + 1) * HM_COL - sc.clientWidth);
  }

  // ---- 當日詳情彈窗 ----
  function dayModalHTML(sessions, date) {
    const day = sessions.filter((s) => s.date === date);
    const d = U.toDate(date);
    const types = [...new Set(day.map((s) => s.type))];
    let h = '<div class="dc"><button class="close" data-dc-close aria-label="Close">✕</button>';
    h += '<div class="dcDate">' + (d.getMonth() + 1) + " / " + d.getDate() + "</div>";
    h += '<div class="dcWk">' + d.getFullYear() + " · " + U.WEEKDAY[d.getDay()] + "</div>";
    h += '<div class="dcTypes">' + types.map((t) => '<span class="dcType">' + esc(t) + "</span>").join("") + "</div>";
    const strength = day.flatMap((s) => s.strength || []);
    const cardio = day.flatMap((s) => s.cardio || []);
    if (strength.length) {
      h += '<div class="dcSec"><div class="dcSecT">STRENGTH</div>';
      strength.forEach((ex) => {
        const u = ex.unit || "";
        h += '<div class="dcEx"><div class="dcExName">' + esc(ex.exercise) + "</div>";
        h += '<div class="dcSets">' + (ex.sets || []).map((st) => '<span class="dcSet">' + st.weight + u + " × " + st.reps + "</span>").join("") + "</div>";
        if (ex.note) h += '<div class="dcNote">' + esc(ex.note) + "</div>";
        h += "</div>";
      });
      h += "</div>";
    }
    if (cardio.length) {
      h += '<div class="dcSec"><div class="dcSecT">CARDIO</div>';
      cardio.forEach((c) => {
        h += '<div class="dcEx"><div class="dcExName">' + esc(c.exercise) + "</div>";
        h += '<div class="dcMeta">' +
          "<div><b>" + c.duration_min + "</b><span>MIN</span></div>" +
          "<div><b>" + c.distance_km + "</b><span>KM</span></div>" +
          "<div><b>" + U.paceText(c.duration_min, c.distance_km) + "</b><span>MIN/KM</span></div>" +
          (c.avg_hr_bpm ? "<div><b>" + c.avg_hr_bpm + "</b><span>BPM</span></div>" : "") +
          (c.max_hr_bpm ? "<div><b>" + c.max_hr_bpm + "</b><span>MAX BPM</span></div>" : "") +
          (c.work_speed_kmh != null ? "<div><b>" + c.work_speed_kmh + "</b><span>WORK KM/H</span></div>" : "") +
          (c.work_min != null ? "<div><b>" + c.work_min + "</b><span>WORK MIN</span></div>" : "") +
          (c.rest_speed_kmh != null ? "<div><b>" + c.rest_speed_kmh + "</b><span>REST KM/H</span></div>" : "") +
          (c.rounds != null ? "<div><b>" + c.rounds + "</b><span>ROUNDS</span></div>" : "") +
          // 0 是有效值,用 != null 判斷
          (c.incline_level != null ? "<div><b>" + c.incline_level + "</b><span>INCLINE</span></div>" : "") +
          (c.resistance_level != null ? "<div><b>" + c.resistance_level + "</b><span>RESISTANCE</span></div>" : "") +
          (c.calories_kcal != null ? "<div><b>" + c.calories_kcal + "</b><span>KCAL</span></div>" : "") +
        "</div>";
        if (c.note) h += '<div class="dcNote">' + esc(c.note) + "</div>";
        h += "</div>";
      });
      h += "</div>";
    }
    const notes = day.map((s) => s.note).filter(Boolean);
    if (notes.length) h += '<div class="dcSec"><div class="dcSecT">NOTE</div><div class="dcNoteMain">' + notes.map(esc).join("\n") + "</div></div>";
    return h + "</div>";
  }

  // 綁定共用互動:提示框、當日詳情彈窗、頭像放大。回傳開彈窗的函式。
  // 點有 data-date 的元素開彈窗由各頁自己委派,這裡只處理開關
  function initPage(sessions) {
    const modal = $("dayModal");
    const openDay = (date) => { modal.innerHTML = dayModalHTML(sessions, date); modal.classList.add("on"); document.body.style.overflow = "hidden"; };
    const closeDay = () => { modal.classList.remove("on"); document.body.style.overflow = ""; };
    modal.addEventListener("click", (e) => { if (e.target === modal || e.target.closest("[data-dc-close]")) closeDay(); });

    // 提示框:滑鼠 hover 顯示;觸控裝置點一下顯示、點別處收起
    const tip = $("tip");
    let tipEl = null;
    const placeTip = (x, y) => {
      tip.style.left = Math.min(x + 12, window.innerWidth - tip.offsetWidth - 6) + "px";
      tip.style.top = (y + 14) + "px";
    };
    const showTip = (t, x, y) => { tipEl = t; tip.textContent = t.getAttribute("data-tip"); tip.style.opacity = "1"; placeTip(x, y); };
    const hideTip = () => { tipEl = null; tip.style.opacity = "0"; };
    const tipTarget = (e) => e.target.closest && e.target.closest("[data-tip]");
    document.addEventListener("mouseover", (e) => { const t = tipTarget(e); if (t) showTip(t, e.clientX, e.clientY); });
    document.addEventListener("mousemove", (e) => { if (tipEl) placeTip(e.clientX, e.clientY); });
    document.addEventListener("mouseout", (e) => { const t = tipTarget(e); if (t && t === tipEl) hideTip(); });
    document.addEventListener("click", (e) => {
      const t = tipTarget(e);
      // 有紀錄的格子改開詳情彈窗
      if (!t || t.hasAttribute("data-date") || t === tipEl) { hideTip(); return; }
      showTip(t, e.clientX, e.clientY);
    });

    // 頭像放大檢視:點頭像開,點背景、✕ 或 Esc 關
    const box = $("lightbox");
    const closeBox = () => { box.classList.remove("on"); document.body.style.overflow = ""; };
    $("avatar").addEventListener("click", () => { box.classList.add("on"); document.body.style.overflow = "hidden"; });
    box.addEventListener("click", closeBox);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeBox(); closeDay(); } });

    return openDay;
  }

  w.UI = {
    plural: plural, birthdayHat: birthdayHat,
    prCard: prCard, prTag: prTag,
    lwStat: lwStat, delta: delta, cardioDeltas: cardioDeltas, cardioExtras: cardioExtras, lastWorkoutHTML: lastWorkoutHTML,
    weeklyDistanceHTML: weeklyDistanceHTML, heatmapHTML: heatmapHTML, scrollHeatmap: scrollHeatmap,
    dayModalHTML: dayModalHTML, initPage: initPage,
  };
})(window);
