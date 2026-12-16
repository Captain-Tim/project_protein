// 頁面端程式,由 build_dashboard.js 注入每一頁的 FRESHNESS 標記區塊。
// 加到 iOS 主畫面的頁面會一直顯示本機存的舊版。這段在開啟與切回前景時抓線上版本,
// BUILD_ID 不同就重載。cache:"reload" 會把新頁面寫回快取,reload 才拿得到新版。
(function () {
  var MIN_GAP_MS = 30000;
  var SEEN_KEY = "freshness-seen";
  var last = 0;
  var busy = false;

  function check() {
    if (!window.BUILD_ID || busy) return;
    var now = new Date().getTime();
    if (now - last < MIN_GAP_MS) return;
    last = now;
    busy = true;
    fetch(location.pathname + location.search, { cache: "reload" })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (text) {
        busy = false;
        if (!text) return;
        var m = text.match(/\/\*BUILD_ID_START\*\/window\.BUILD_ID="([0-9a-f]+)"/);
        if (!m || m[1] === window.BUILD_ID) return;
        // 同一版本只重載一次,避免 CDN 尚未更新時無限重載
        try {
          if (sessionStorage.getItem(SEEN_KEY) === m[1]) return;
          sessionStorage.setItem(SEEN_KEY, m[1]);
        } catch (e) {}
        location.reload();
      })
      .catch(function () { busy = false; });
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") check();
  });
  // iOS 從主畫面切回時有時只送 pageshow(bfcache 復原)
  window.addEventListener("pageshow", function (e) { if (e.persisted) check(); });
  check();
})();
