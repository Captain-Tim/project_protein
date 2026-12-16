// 讀 data/<人名>/,驗證後注入 dashboard-<人名>.html 的標記區塊;有 wallet 頁時一併同步。
//
//   node scripts/build_dashboard.js <Captain|Monkey>
//
// 驗證失敗就 exit 1,讓 CI 擋下部署。修資料,不要繞過檢查。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PEOPLE = ["Captain", "Monkey"];
const person = process.argv[2];
if (!PEOPLE.includes(person)) {
  console.error("用法:node scripts/build_dashboard.js <" + PEOPLE.join("|") + ">");
  process.exit(1);
}

const root = path.join(__dirname, "..");
const dir = path.join(root, "data", person);
const dashPath = path.join(root, "dashboard-" + person.toLowerCase() + ".html");
const walletPath = path.join(root, "wallet-" + person.toLowerCase() + ".html");
const dashName = path.basename(dashPath);

function fail(message, problems) {
  console.error("[!] " + message + (problems ? ":\n  " + problems.join("\n  ") : ""));
  process.exit(1);
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const markerRe = (name) => new RegExp("/\\*" + name + "_START\\*/[\\s\\S]*?/\\*" + name + "_END\\*/");
const dataBody = (name, value) => "window." + name + "=" + JSON.stringify(value) + ";";

// 標記區塊之間的內容只由這裡產生。換行沿用目標檔:工作目錄是 CRLF、CI 是 LF,
// 混入另一種換行會讓 git 一直把檔案標成已修改。
function setBlock(source, name, body, fileName) {
  const re = markerRe(name);
  if (!re.test(source)) throw new Error(fileName + " 找不到 " + name + " 標記,中止以免誤改版面");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const text = body.replace(/\r\n/g, "\n").replace(/\n/g, eol);
  return source.replace(re, () => "/*" + name + "_START*/" + text + "/*" + name + "_END*/");
}

// ---- 訓練紀錄 --------------------------------------------------------------
const entries = fs.readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({ file: f, data: readJson(path.join(dir, f)) }))
  .sort((a, b) => (a.data.date ?? "").localeCompare(b.data.date ?? ""));
const sessions = entries.map((e) => e.data);

const num = (v) => typeof v === "number" && isFinite(v) && v > 0;
const HIIT_FIELDS = ["work_speed_kmh", "work_min", "rest_speed_kmh", "rest_min", "rounds", "calories_kcal"];
const sessionProblems = [];
sessions.forEach((s, i) => {
  const where = entries[i].file;
  if (!s.date) sessionProblems.push(where + ":缺 date");
  (s.cardio || []).forEach((c, j) => {
    const at = where + " cardio[" + j + "]:";
    if (!num(c.duration_min)) sessionProblems.push(at + "缺 duration_min");
    if (!num(c.distance_km)) sessionProblems.push(at + "缺 distance_km");
    // HIIT 欄位規則見 docs/specs/hiit-intervals.md
    if (c.exercise === "HIIT") {
      HIIT_FIELDS.forEach((k) => { if (!num(c[k])) sessionProblems.push(at + "HIIT 缺 " + k); });
      if (num(c.rounds) && !Number.isInteger(c.rounds)) sessionProblems.push(at + "HIIT 的 rounds 必須是正整數");
    }
  });
});
if (sessionProblems.length) fail(person + " 的資料不完整,中止 build", sessionProblems);

let html = fs.readFileSync(dashPath, "utf8");
html = setBlock(html, "WORKOUT_DATA", dataBody("WORKOUT_DATA", { sessions }), dashName);

// ---- 選配資料 --------------------------------------------------------------
// 放在 data/<人名>/ 的子資料夾,上面的 readdirSync 不遞迴所以不會誤讀。
// 檔案存在但頁面沒有對應標記時直接失敗,避免資料被無聲忽略。
function optionalData(name, rel) {
  const p = path.join(dir, rel);
  const exists = fs.existsSync(p);
  const marked = markerRe(name).test(html);
  if (exists && !marked) fail(p + " 存在,但 " + dashName + " 沒有 " + name + " 標記,資料會被無聲忽略");
  return { marked, path: p, data: exists ? readJson(p) : null };
}

function metricsSource(source) {
  const m = source.match(/<script id="metrics">([\s\S]*?)<\/script>/);
  if (!m) throw new Error(dashName + ' 找不到 <script id="metrics"> 區塊');
  return m[1];
}

// 炸雞券:規則只在頁面的 metrics 區塊,這裡直接執行它來驗證。
const rewardsFile = optionalData("REWARDS_DATA", path.join("rewards", "redemptions.json"));
let rewards = null;
let couponSummary = null;
if (rewardsFile.marked) {
  const grantsPath = path.join(dir, "rewards", "grants.json");
  rewards = {
    redemptions: rewardsFile.data || [],
    grants: fs.existsSync(grantsPath) ? readJson(grantsPath) : [],
  };
  if (!Array.isArray(rewards.redemptions) || !Array.isArray(rewards.grants)) {
    fail("rewards/redemptions.json 與 rewards/grants.json 都必須是陣列");
  }
  const win = {};
  new Function("window", metricsSource(html))(win);
  const M = win.MonkeyMetrics;
  const result = M.coupons(M.buildDayRuns(sessions).runs, rewards.redemptions, rewards.grants);
  if (result.problems.length) {
    fail(person + " 的炸雞券紀錄對不上,中止 build", result.problems.map((p) => p.id + ":" + p.reason));
  }
  html = setBlock(html, "REWARDS_DATA", dataBody("REWARDS_DATA", rewards), dashName);
  couponSummary = { available: result.available, used: result.used };
}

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

// 沒有檔案時注入 null,頁面據此隱藏對應區塊。
function injectValidated(name, rel, validate) {
  const file = optionalData(name, rel);
  if (!file.marked) return null;
  if (file.data) {
    const problems = validate(file.data);
    if (problems.length) fail(file.path + " 結構有問題,中止 build", problems);
  }
  html = setBlock(html, name, dataBody(name, file.data), dashName);
  return file.data;
}

const program = injectValidated("PROGRAM_DATA", path.join("program", "current.json"), validateProgram);
const profile = injectValidated("PROFILE_DATA", path.join("profile", "profile.json"), validateProfile);

// ---- 共用頁面程式與版本指紋 -------------------------------------------------
const freshness = fs.readFileSync(path.join(__dirname, "freshness.js"), "utf8");

// BUILD_ID 是頁面內容的 hash,freshness 拿它判斷手機上的頁面是否過期。
// 用內容 hash 而不是時間:內容沒變就不產生 diff,CI 的 git diff --exit-code 才會過。
function stampBuildId(source, fileName) {
  const bare = setBlock(source, "BUILD_ID", "", fileName);
  const id = crypto.createHash("sha256").update(bare.replace(/\r\n/g, "\n")).digest("hex").slice(0, 12);
  return setBlock(bare, "BUILD_ID", 'window.BUILD_ID="' + id + '";', fileName);
}

function finish(source, filePath) {
  const name = path.basename(filePath);
  const out = stampBuildId(setBlock(source, "FRESHNESS", "\n" + freshness, name), name);
  fs.writeFileSync(filePath, out, "utf8");
}

finish(html, dashPath);
const injectedInto = [dashName];

// ---- 票券夾 ----------------------------------------------------------------
// 主題、指標邏輯與資料一律從 dashboard 複製,規則只有一份。
if (fs.existsSync(walletPath)) {
  const walletName = path.basename(walletPath);
  const theme = html.match(/:root\s*\{[\s\S]*?\}/);
  if (!theme) throw new Error(dashName + " 找不到 :root 主題區塊");
  let wallet = fs.readFileSync(walletPath, "utf8");
  wallet = setBlock(wallet, "THEME", theme[0], walletName);
  wallet = setBlock(wallet, "METRICS", metricsSource(html), walletName);
  wallet = setBlock(wallet, "WORKOUT_DATA", dataBody("WORKOUT_DATA", { sessions }), walletName);
  wallet = setBlock(wallet, "REWARDS_DATA", dataBody("REWARDS_DATA", rewards), walletName);
  finish(wallet, walletPath);
  injectedInto.push(walletName);
}

console.log(
  JSON.stringify({
    person,
    sessions: sessions.length,
    coupons: couponSummary,
    program: program ? program.anchor : null,
    birthday: profile ? profile.birthday : null,
    injectedInto,
  })
);
