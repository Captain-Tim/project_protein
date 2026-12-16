// 把要上線的檔案複製進 _site/。部署與 check_site_links.js 共用 SITE 清單。
//
//   node scripts/make_site.js
const fs = require("fs");
const path = require("path");

// from:repo 內的路徑。to:在 _site 的位置,省略就同名。新增頁面時也要更新 pages.yml 的 paths。
const SITE = [
  // Captain 頁同時當首頁,也保留原檔名
  { from: "dashboard-captain.html", to: "index.html" },
  { from: "dashboard-captain.html" },
  { from: "dashboard-monkey.html" },
  { from: "wallet-monkey.html" },
  { from: "profile" },
  { from: "icons" },
];

const root = path.join(__dirname, "..");
const outDir = path.join(root, "_site");

function makeSite() {
  const missing = SITE.filter((e) => !fs.existsSync(path.join(root, e.from)));
  if (missing.length) {
    console.error("[!] SITE 清單指到不存在的來源:" + missing.map((e) => e.from).join(", "));
    process.exit(1);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  SITE.forEach((e) => {
    const dest = path.join(outDir, e.to || e.from);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(root, e.from), dest, { recursive: true });
  });
}

module.exports = { SITE, root, outDir };

if (require.main === module) {
  makeSite();
  console.log(JSON.stringify({ entries: SITE.length, outDir: "_site" }));
}
