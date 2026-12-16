// 在 Node 裡依序執行 src/ 的頁面模組,回傳它們掛上去的 window 物件。build 與測試共用。
//
//   const win = require("./load_scripts.js")("shared/util.js", "monkey/metrics.js");
const fs = require("fs");
const path = require("path");

const srcDir = path.join(__dirname, "..", "src");

module.exports = function loadScripts(...files) {
  const win = {};
  files.forEach((f) => new Function("window", fs.readFileSync(path.join(srcDir, f), "utf8"))(win));
  return win;
};
