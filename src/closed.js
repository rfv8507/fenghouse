// 豐找房：網站已停止營運（2026-12）
// 這個 Worker 對所有網址都回「已停止服務」，不讀寫資料庫、不發 LINE、不發 Threads，也沒有排程工作。
// D1 物件資料庫、KV 照片都還留在 Cloudflare，沒有刪除。
// 要恢復原本的網站：把 wrangler.jsonc 的 main 改回 "src/worker.js"、crons 改回原本的兩個，
// run_worker_first 改回原本的清單（或直接 git revert 關站的那個 commit），推到 main 就會自動重新部署。

const PAGE = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>豐找房 已停止服務</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         font-family: system-ui, -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif;
         background: #f6f5f2; color: #333; }
  main { max-width: 28rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.5rem; margin: 0 0 1rem; }
  p { line-height: 1.7; margin: 0; }
</style>
</head>
<body>
<main>
  <h1>豐找房 已停止服務</h1>
  <p>感謝您過去的支持，本網站已停止營運，不再提供物件資訊。</p>
</main>
</body>
</html>`;

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const headers = { "cache-control": "no-store", "x-robots-tag": "noindex" };
    if (pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
    }
    if (pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "豐找房已停止服務" }), {
        status: 410,
        headers: { ...headers, "content-type": "application/json; charset=utf-8" },
      });
    }
    return new Response(PAGE, { status: 410, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
  },
};
