// 從 src/ 與 data/ 產生要上線的 _site/。驗證失敗就 exit 1,讓 CI 擋下部署。
//
//   node scripts/build.js
//
// src/ 頁面裡的標記區塊保持空白,內容只在 _site/ 由這支腳本填入。
// 頁面引用的本地 CSS 與 JS(<link rel="stylesheet"> 與 <script src>)會內嵌,上線頁面是單一檔案。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const loadScripts = require("./load_scripts.js");

const root = path.join(__dirname, "..");
const srcDir = path.join(root, "src");
const outDir = path.join(root, "_site");

// 上線頁面。person 決定注入誰的資料;out 省略就同名。Captain 頁同時當首頁。
// 新增頁面時也要更新 .github/workflows/pages.yml 的 paths。
const PAGES = [
  { src: "dashboard-captain.html", person: "Captain", out: ["index.html", "dashboard-captain.html"] },
  { src: "dashboard-monkey.html", person: "Monkey" },
  { src: "wallet-monkey.html", person: "Monkey" },
];
// 原樣複製到 _site 的資料夾
const ASSETS = ["profile", "icons"];

function fail(message, problems) {
  console.error("[!] " + message + (problems ? ":\n  " + problems.join("\n  ") : ""));
  process.exit(1);
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const markerRe = (name) => new RegExp("/\\*" + name + "_START\\*/[\\s\\S]*?/\\*" + name + "_END\\*/");
const hasMarker = (html, name) => markerRe(name).test(html);
const dataBody = (name, value) => "window." + name + "=" + JSON.stringify(value) + ";";

// 換行沿用目標檔,不混用 CRLF 與 LF
function setBlock(source, name, body, fileName) {
  const re = markerRe(name);
  if (!re.test(source)) throw new Error(fileName + " 找不到 " + name + " 標記");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = body.replace(/\r\n/g, "\n").replace(/\n/g, eol);
  return source.replace(re, () => "/*" + name + "_START*/" + text + "/*" + name + "_END*/");
}

// 本地檔案才內嵌;外部網址原樣保留
const isLocal = (href) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

function inlineFile(href, tag, fileName) {
  const p = path.join(srcDir, href);
  if (!fs.existsSync(p)) fail(fileName + " 引用的 " + href + " 不存在");
  const body = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (body.toLowerCase().includes("</" + tag)) fail(href + " 含有 </" + tag + ",內嵌後會截斷頁面");
  return "<" + tag + ">\n" + body + "\n</" + tag + ">";
}

function inlineIncludes(html, fileName) {
  return html
    .replace(/<link rel="stylesheet" href="([^"]+)" \/>/g, (m, href) => (isLocal(href) ? inlineFile(href, "style", fileName) : m))
    .replace(/<script src="([^"]+)"><\/script>/g, (m, href) => (isLocal(href) ? inlineFile(href, "script", fileName) : m));
}

// ---- 訓練紀錄驗證 ----------------------------------------------------------
const num = (v) => typeof v === "number" && isFinite(v) && v > 0;
const HIIT_FIELDS = ["work_speed_kmh", "work_min", "rest_speed_kmh", "rest_min", "rounds", "calories_kcal"];

function loadSessions(dir, person) {
  const entries = fs.readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ file: f, data: readJson(path.join(dir, f)) }))
    .sort((a, b) => (a.data.date ?? "").localeCompare(b.data.date ?? ""));
  const problems = [];
  entries.forEach(({ file, data: s }) => {
    if (!s.date) problems.push(file + ":缺 date");
    (s.cardio || []).forEach((c, j) => {
      const at = file + " cardio[" + j + "]:";
      if (!num(c.duration_min)) problems.push(at + "缺 duration_min");
      if (!num(c.distance_km)) problems.push(at + "缺 distance_km");
      // HIIT 欄位規則見 docs/specs/hiit-intervals.md
      if (c.exercise === "HIIT") {
        HIIT_FIELDS.forEach((k) => { if (!num(c[k])) problems.push(at + "HIIT 缺 " + k); });
        if (num(c.rounds) && !Number.isInteger(c.rounds)) problems.push(at + "HIIT 的 rounds 必須是正整數");
      }
    });
  });
  if (problems.length) fail(person + " 的資料不完整,中止 build", problems);
  return entries.map((e) => e.data);
}

// ---- 選配資料驗證 ----------------------------------------------------------
// 課表:只驗結構。動作名稱是自由顯示文字,不對照 EXERCISE_PART,見 captain-program.md。
const PROGRAM_DOW = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const PROGRAM_PARTS = ["Leg/Shoulder", "Chest/Back", "Cardio"];
const PROGRAM_VARIANTS = ["HEAVY", "LIGHT"];

function validateProgram(p) {
  const out = [];
  const a = p && p.anchor;
  if (!a || typeof a.week_start !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(a.week_start)) {
    out.push("anchor.week_start 必須是 YYYY-MM-DD");
  } else if (new Date(a.week_start + "T00:00:00").getDay() !== 1) {
    out.push("anchor.week_start(" + a.week_start + ")不是星期一");
  }
  if (!a || (a.cycle !== "A" && a.cycle !== "B")) out.push("anchor.cycle 必須是 A 或 B");

  const cycles = p && p.cycles;
  if (!cycles) return out.concat("缺 cycles");
  ["A", "B"].forEach((c) => {
    const week = cycles[c];
    if (!week) return out.push("缺 cycles." + c);
    PROGRAM_DOW.forEach((d) => {
      // null 是休息日;缺 key 才是漏填
      if (!(d in week)) return out.push("cycles." + c + " 缺 " + d);
      const day = week[d];
      if (day === null) return;
      if (!PROGRAM_PARTS.includes(day.part)) {
        out.push("cycles." + c + "." + d + ".part 不是已知部位:" + JSON.stringify(day.part));
      }
      if (day.variant != null && !PROGRAM_VARIANTS.includes(day.variant)) {
        out.push("cycles." + c + "." + d + ".variant 必須是 HEAVY 或 LIGHT,得到 " + JSON.stringify(day.variant));
      }
    });
  });
  return out;
}

// 生日:只存 MM-DD。是不是生日由頁面在開啟當下判斷。
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function validateProfile(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["必須是一個物件"];
  if (typeof p.birthday !== "string" || !/^\d{2}-\d{2}$/.test(p.birthday)) {
    return ["birthday 必須是 MM-DD 字串,得到 " + JSON.stringify(p.birthday)];
  }
  const mm = Number(p.birthday.slice(0, 2));
  const dd = Number(p.birthday.slice(3));
  if (mm < 1 || mm > 12) return ["birthday 的月份不在 01-12:" + p.birthday];
  if (dd < 1 || dd > DAYS_IN_MONTH[mm - 1]) return ["birthday 的日期超出該月天數:" + p.birthday];
  return [];
}

// ---- 每個人的資料 ----------------------------------------------------------
// 選配資料放在 data/<人名>/ 的子資料夾,不會被訓練紀錄的 readdirSync 讀到。
// 檔案存在但此人沒有任何頁面有對應標記時直接失敗,避免資料被無聲忽略。
function loadPerson(person, pages) {
  const dir = path.join(root, "data", person);
  const marked = (name) => pages.some((p) => hasMarker(p.html, name));
  const optional = (name, rel, fallback) => {
    const p = path.join(dir, rel);
    if (!fs.existsSync(p)) return fallback;
    if (!marked(name)) fail(p + " 存在,但 " + person + " 的頁面沒有 " + name + " 標記,資料會被無聲忽略");
    return readJson(p);
  };
  const validated = (name, rel, validate) => {
    const data = optional(name, rel, null);
    if (data) {
      const problems = validate(data);
      if (problems.length) fail(path.join(dir, rel) + " 結構有問題,中止 build", problems);
    }
    return data;
  };

  const out = {
    WORKOUT_DATA: { sessions: loadSessions(dir, person) },
    PROGRAM_DATA: validated("PROGRAM_DATA", path.join("program", "current.json"), validateProgram),
    PROFILE_DATA: validated("PROFILE_DATA", path.join("profile", "profile.json"), validateProfile),
    REWARDS_DATA: null,
  };

  // 炸雞券:規則只在頁面的 metrics 區塊,這裡直接執行它來驗證
  const redemptions = optional("REWARDS_DATA", path.join("rewards", "redemptions.json"), null);
  if (marked("REWARDS_DATA")) {
    const grantsPath = path.join(dir, "rewards", "grants.json");
    const rewards = { redemptions: redemptions || [], grants: fs.existsSync(grantsPath) ? readJson(grantsPath) : [] };
    if (!Array.isArray(rewards.redemptions) || !Array.isArray(rewards.grants)) {
      fail("rewards/redemptions.json 與 rewards/grants.json 都必須是陣列");
    }
    const M = loadScripts("shared/util.js", "monkey/metrics.js").MonkeyMetrics;
    const result = M.coupons(M.buildDayRuns(out.WORKOUT_DATA.sessions).runs, rewards.redemptions, rewards.grants);
    if (result.problems.length) {
      fail(person + " 的炸雞券紀錄對不上,中止 build", result.problems.map((p) => p.id + ":" + p.reason));
    }
    out.REWARDS_DATA = rewards;
    out.coupons = { available: result.available, used: result.used };
  }
  return out;
}

// ---- 組頁面 ----------------------------------------------------------------
const DATA_BLOCKS = ["WORKOUT_DATA", "PROGRAM_DATA", "PROFILE_DATA", "REWARDS_DATA"];

// BUILD_ID 是頁面內容的 hash,freshness 拿它判斷手機上的頁面是否過期
function stampBuildId(source, fileName) {
  const bare = setBlock(source, "BUILD_ID", "", fileName);
  const id = crypto.createHash("sha256").update(bare.replace(/\r\n/g, "\n")).digest("hex").slice(0, 12);
  return setBlock(bare, "BUILD_ID", 'window.BUILD_ID="' + id + '";', fileName);
}

// 標記只允許資料區塊與 BUILD_ID;寫錯名稱或沒內嵌到的本地引用都會讓頁面少東西
function checkPage(html, fileName) {
  const known = DATA_BLOCKS.concat("BUILD_ID");
  const unknown = [...html.matchAll(/\/\*([A-Z_]+)_START\*\//g)].map((m) => m[1]).filter((n) => !known.includes(n));
  if (unknown.length) fail(fileName + " 有 build 不認得的標記:" + unknown.join(", "));
  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => m[1]).filter(isLocal);
  if (refs.length) fail(fileName + " 有沒內嵌的本地引用,請用 <script src=\"…\"></script> 或 <link rel=\"stylesheet\" href=\"…\" />:" + refs.join(", "));
}

function renderPage(page, data) {
  let html = inlineIncludes(page.html, page.src);
  checkPage(html, page.src);
  DATA_BLOCKS.forEach((name) => {
    if (hasMarker(html, name)) html = setBlock(html, name, dataBody(name, data[name]), page.src);
  });
  return stampBuildId(html, page.src);
}

function build() {
  const pages = PAGES.map((p) => ({ ...p, html: fs.readFileSync(path.join(srcDir, p.src), "utf8") }));
  const filled = pages.flatMap((p) =>
    [...p.html.matchAll(/\/\*([A-Z_]+)_START\*\/([\s\S]*?)\/\*\1_END\*\//g)]
      .filter((m) => m[2].trim())
      .map((m) => p.src + " 的 " + m[1]));
  if (filled.length) fail("src/ 的標記區塊必須保持空白,內容只由 build 寫進 _site", filled);
  const people = [...new Set(pages.map((p) => p.person))];
  const summary = {};

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  ASSETS.forEach((a) => fs.cpSync(path.join(srcDir, a), path.join(outDir, a), { recursive: true }));

  people.forEach((person) => {
    const own = pages.filter((p) => p.person === person);
    const data = loadPerson(person, own);
    own.forEach((page) => {
      const html = renderPage(page, data);
      (page.out || [page.src]).forEach((name) => fs.writeFileSync(path.join(outDir, name), html, "utf8"));
    });
    summary[person] = {
      sessions: data.WORKOUT_DATA.sessions.length,
      coupons: data.coupons || null,
      program: data.PROGRAM_DATA ? data.PROGRAM_DATA.anchor : null,
      birthday: data.PROFILE_DATA ? data.PROFILE_DATA.birthday : null,
    };
  });
  console.log(JSON.stringify(summary));
}

module.exports = { PAGES, ASSETS, root, srcDir, outDir };

if (require.main === module) build();
