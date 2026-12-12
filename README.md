# 豐找房 FENGHOUSE

台中租屋網站。物件資料存在 Cloudflare D1，網站和管理後台都跑在同一個 Cloudflare Worker 上（免費方案）。

## 網址
- 網站：`/`
- 管理後台：`/admin.html`（密碼存在 Worker 的 `ADMIN_PASSWORD` 祕密變數）

## 物件狀態
- `上架`：網站上顯示
- `自租下`、`自住下`、`禁上各大平台`、`不合作`：網站上不顯示（不會依時間自動下架）

## 車位
- `parking`：平面式、機械式上層、機械式下層、機械式平移，空白＝沒有車位
- `parkingFee`：有金額＝可不租、另外計費（不算進每月總額）；空白＝含在租金內

## LINE 小幫手
- 傳物件文字（記事本原文或「欄位：內容」）給官方帳號 → 自動新增並上架，回覆物件編號
- 新增或查詢物件後 30 分鐘內傳照片 → 加到那一間
- `A123 自租下`、`A123 上架` → 改狀態；`A123 租金 15000` → 改資料；`A123` → 查詢
- 其他指令：清單、檢查、範本、說明
- 每天 03:00 檢查，有需要修正的物件會用 LINE 通知（只有「待確認」不通知）
- 只有綁定過的 LINE 帳號能用（後台「產生綁定碼」），其他人的訊息不回應
- 需要祕密變數 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`；Webhook 網址是 `/api/line/webhook`

## pages.dev 網址（沒有帳號名稱的免費網址）
`pages-shell/` 是一個 Cloudflare Pages 外殼，只把請求交給 fenghouse Worker：
1. Workers & Pages → 建立 → Pages → 上傳資產，專案名稱取 `fenghouse`，上傳 `pages-shell` 資料夾（或 zip）
2. Pages 專案 Settings → Bindings → 新增 Service binding：名稱 `SITE`，服務選 `fenghouse`
3. 重新上傳一次讓綁定生效
4. 用新網址打開一次後台，LINE 回覆的連結就會改用新網址

## 檔案
- `public/`：網站與後台的靜態檔案
- `src/worker.js`：公開 API、後台 API、照片、每日 03:00 檢查
- `src/line.js`：LINE 小幫手；`src/parse.js`：把物件文字整理成欄位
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
