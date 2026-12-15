# LINE 記事本房源搬家（一次性）

把 LINE 群組記事本裡現有的房源，搬進豐找房後台。之後的新物件直接傳給 LINE 小幫手就好，不用再跑這個。

需要：Windows、LINE 電腦版、[Python](https://www.python.org/downloads/)、[Node.js](https://nodejs.org/)（都裝過就跳過）。
以下指令都在 VS Code 打開 `fenghouse` 資料夾後，從「終端機」執行。

## 1. 安裝（只要一次）
```
py -m pip install -r tools/line-notes/requirements.txt
```

## 2. 抓記事本
1. LINE 電腦版打開「物件群」→ 右上角選單 →「記事本」，會跳出直長的記事本視窗。
2. 先試 3 則：
   ```
   py tools/line-notes/scrape_line_notes.py --limit 3
   ```
   執行時滑鼠會自己動，請不要碰。要中止：把滑鼠移到螢幕**左上角**。
3. 打開 `tools/line-notes/export/0001/` 看看：`note.txt` 是辨識出來的文字、`text.png` 是原本的截圖、`photos/` 是照片。
4. 沒問題就全部抓（已經抓過的會跳過）：
   ```
   py tools/line-notes/scrape_line_notes.py
   ```
   預設抓到民國 115 年 8 月的記事為止，遇到更早的就停。要改月份加 `--until 115/6`，全部都要就加 `--until 0`。

## 3. 預覽
```
node tools/line-notes/import.mjs
```
打開 `tools/line-notes/export/preview.html` 檢查。辨識錯的字可以直接改那一則的 `note.txt`；不想放上網站的照片（例如謄本、證件）直接從 `photos/` 刪掉。改完再跑一次預覽。

上架狀態會自動判斷：記事裡有「自租下／自住下／禁上各大平台」就照寫的，有「已出租、已租出」算自租下，其他都上架。

## 4. 匯入
```
node tools/line-notes/import.mjs --upload
```
會問後台密碼（就是 /admin.html 的密碼）。可以先用 `--limit 3` 試幾間。

網站用的是 Cloudflare 免費方案，**每天最多存 1,000 張照片**。超過會自動停下來，隔天（台灣時間早上 8 點後）再執行同一個指令，會從停下的地方接著傳。

## 注意
- `export/` 資料夾裡有房東電話和內部注意事項，不會上傳到 GitHub（已加進 .gitignore），也不會出現在網站上（只存在後台的內部備註）。
- 這個程式是用滑鼠自動操作 LINE，LINE 改版後可能要調整。
