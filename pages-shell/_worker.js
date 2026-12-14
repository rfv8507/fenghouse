// 豐找房 pages.dev 外殼：把所有請求原封不動交給 fenghouse Worker。
// 需要在這個 Pages 專案的 Settings → Bindings 加一個 Service binding：名稱 SITE，服務選 fenghouse。
export default {
  async fetch(request, env) {
    if (!env.SITE) return new Response("尚未設定服務綁定：請在 Pages 專案的 Settings → Bindings 加上 SITE → fenghouse，然後重新部署。", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
    return env.SITE.fetch(request);
  },
};
