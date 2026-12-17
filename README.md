# 豐找房 FENGHOUSE

> **2026-12 已停止營運。** 線上的 Worker 改成 `src/closed.js`，所有網址都回「已停止服務」，每日檢查、Threads 行銷、LINE 小幫手、租約提醒都不再執行。D1 物件資料庫和 KV 照片沒有刪除。要恢復，見 `wrangler.jsonc` 最上面的說明（或 git revert 關站的 commit）。

台中租屋網站。物件資料存在 Cloudflare D1，網站和管理後台都跑在同一個 Cloudflare Worker 上（免費方案）。

## 網址
- 網站：`/`
- 管理後台：`/admin.html`（密碼存在 Worker 的 `ADMIN_PASSWORD` 祕密變數）

## 物件狀態
狀態分兩組（清單在 `src/parse.js` 的 `ON_MARKET`、`OFF_MARKET`，Worker、LINE 小幫手、後台共用）：
- 上架中（網站上顯示，網站上一律顯示成「上架」）：`上架`、`收斡旋`（客人在談條件，可記下要談的內容 `negotiation`）、`沒定`（收定後客人或屋主反悔，繼續招租）
- 下架（網站上不顯示）：`收定`、`簽約`、`自租下`、`自住下`、`禁上各大平台`、`不合作`、`暫不行銷`（不會依時間自動下架）
- `簽約` 要填租約期間（`leaseStart`、`leaseEnd`）。到期前 14 天起，每天台灣時間 9 點檢查一次，用 LINE 小幫手提醒聯繫屋主問要不要再招租（同一個到期日只提醒一次）
- 每日檢查、Threads 每日行銷、客人需求配對都把「上架中」這一組當成在招租

## 內部欄位（只有後台和 LINE 小幫手看得到）
- `lineHolder`：誰有屋主的 LINE；`developer`：開發業務。新增物件時會從記事本原文的「（Roxanne有賴」「開發：Roxanne、建宏」自動帶入
- 後台按物件標題或照片會打開「物件資訊」預覽（只看不改），要改再按「編輯」

## 車位
- `mgmtFee`：管理費，一律存換算成每月的金額；`mgmtPeriod`：管理費繳法（空白＝月繳、雙月繳、季繳、半年繳、年繳）
- `parking`：平面式、機械式上層、機械式中層、機械式下層、機械式平移，空白＝沒有車位
- `parkingFee`：有金額＝可不租、另外計費（不算進每月總額）；空白＝含在租金內

## LINE 小幫手
- 傳物件文字（記事本原文或「欄位：內容」）給官方帳號 → 自動新增並上架，回覆物件編號
- 新增或查詢物件後 30 分鐘內傳照片 → 加到那一間
- `A123 自租下`、`A123 上架` → 改狀態；`A123 簽約 2026/1/1-2027/12/31` → 簽約並記租期；`A123 收斡旋 想談 16000` → 收斡旋並記內容；`租約` → 60 天內到期的簽約物件；`A123 租金 15000` → 改資料；`A123` → 查詢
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
- `src/threads.js`：Threads 每日行銷；`src/line.js`：LINE 小幫手；`src/parse.js`：把物件文字整理成欄位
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

## Threads 每日行銷

- 每天從「上架」的物件隨機挑 3~5 間（最近 14 天發過的先跳過，有照片的優先），在設定的整點時段（預設 12、15、18、20、21 點挑幾個平均分開）各發一篇到 Threads。
- 文案參考在地租屋帳號的寫法（後台文案產生器的「脆」版本）：第一行「行政區｜商圈｜房型」、第二行「🉑租補、報稅、入籍｜格局」、2~3 句口語介紹，最下面是「—」和公司、經紀人與營業員證號。附最多 10 張照片（只用 JPG、PNG），主題標籤「台中租屋」。
- 網址放在第二則留言（`/l/物件編號`，預覽會顯示區域、房型、月總和第一張照片）。授權碼需要 `threads_manage_replies` 權限；沒有的話會自動改成把網址放在貼文裡。
- 後台「Threads 每日行銷」：開關、今天挑了哪幾間、立刻發下一篇、重新挑、發文時段與篇數、發文紀錄。
- 授權：Meta for Developers 建立 Threads 應用程式，把自己加成 Threads 測試人員，產生授權碼貼到後台。授權碼存在 D1，每 5 天自動續期（60 天有效）。
- 還沒貼授權碼時，每天第一個時段改由 LINE 小幫手把當天的草稿傳給你。
- 發文失敗會用 LINE 通知（一天最多一次）；全部發完會用 LINE 傳當天的貼文連結（可在設定關掉）。
- 程式在 `src/threads.js`，Worker 每小時整點執行一次（`wrangler.jsonc` 的第二個 cron）。

## 客人帳號（LINE 登入）

- 右上角人像圖示 →「會員登入」頁：客人按「用 LINE 登入」，收藏就會存到帳號；沒登入時收藏存在該裝置的瀏覽器，登入時自動合併進帳號。
- 同一頁下方「管理員登入」輸入後台密碼，會直接進管理後台；管理員登入後，電腦版右上角會多一個「後台」連結。
- 只存 LINE 使用者識別碼、顯示名稱、大頭貼網址和收藏（D1 的 `users`、`favorites` 資料表）。客人可在「我的帳號」自行刪除帳號。
- 需要在 Cloudflare 設定兩個祕密變數：`LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET`（LINE Developers 建立 LINE Login 頻道取得），Callback URL 填 `https://<網站網址>/api/auth/line/callback`。沒設定時登入按鈕會顯示「還在設定中」。
- 重新整理網頁會回到最上面並清掉篩選條件；比較清單不保存。網頁檔案設定為不讓瀏覽器暫存（`public/_headers`）。

## 找房需求進度（Tally 表單）

- 客人送出 Tally 表單時，Tally 會通知網站 `/api/tally/webhook`，需求會出現在後台「找房需求」，LINE 小幫手也會通知你。
- 後台可以改進度（已收到 → 整理中 → 已傳物件 → 約看房 → 已成交／已結案）和「給客人的話」。用 LINE 登入後填表單的客人，在「我的帳號」看得到進度。
- 設定：Tally 表單加隱藏欄位 `member`；Integrations → Webhooks 填網址並設定 Signing secret；Cloudflare 新增祕密變數 `TALLY_SIGNING_SECRET`（同一組 Signing secret）。

## 租補試算

- 網址 `#/subsidy`：資格快篩＋每月補貼試算（300 億元中央擴大租金補貼，台中市級距與加碼倍數寫在 `public/app.js` 的 `SUB`，政府公告改了就改那裡）。
- 客人按「用這個設定看物件」後，設定存在該裝置（`fzf-subsidy`），有「可申請租補」標籤的物件會在卡片和物件頁顯示扣掉租補後的月付。
