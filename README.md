# 豐找房 FENGHOUSE

台中租屋網站。物件資料存在 Cloudflare D1，網站和管理後台都跑在同一個 Cloudflare Worker 上（免費方案）。

## 網址
- 網站：`/`
- 管理後台：`/admin.html`（密碼存在 Worker 的 `ADMIN_PASSWORD` 祕密變數）

## 物件狀態
- `上架`：網站上顯示
- `自租下`、`自住下`、`禁上各大平台`：網站上不顯示（不會依時間自動下架）

## 車位
- `parking`：平面式、機械式上層、機械式下層、機械式平移，空白＝沒有車位
- `parkingFee`：有金額＝可不租、另外計費（不算進每月總額）；空白＝含在租金內

## 檔案
- `public/`：網站與後台的靜態檔案
- `src/worker.js`：公開 API、後台 API、照片、每日 03:00 檢查
- `schema.sql`：資料表；`scripts/make-seed.py`：用範例資料產生 `seed.sql`

## 本機測試
```
npm install
cp .dev.vars.example .dev.vars   # 設定本機用的後台密碼
npm run seed:local
npm run dev
```

## 部署
GitHub 推到 `main` 後，Cloudflare Workers Builds 會自動部署。
第一次需在 Cloudflare 後台設定祕密變數 `ADMIN_PASSWORD`、`SESSION_SECRET`。
