// 列出 Monkey 目前的炸雞券。只讀不寫。
//
//   node scripts/list_coupons.js
//
// 發券規則來自 src/dashboard-monkey.html 的 metrics 區塊,不在這裡重寫。
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const dir = path.join(root, "data", "Monkey");
const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback);

const sessions = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJson(path.join(dir, f)));
const ledger = readJson(path.join(dir, "rewards", "redemptions.json"), []);
const grants = readJson(path.join(dir, "rewards", "grants.json"), []);

const html = fs.readFileSync(path.join(root, "src", "dashboard-monkey.html"), "utf8");
const win = {};
new Function("window", html.match(/<script id="metrics">([\s\S]*?)<\/script>/)[1])(win);
const M = win.MonkeyMetrics;

const result = M.coupons(M.buildDayRuns(sessions).runs, ledger, grants);
console.log(JSON.stringify({
  available: result.coupons.filter((c) => c.status === "available"),
  used: result.coupons.filter((c) => c.status === "used"),
  problems: result.problems,
}, null, 2));
