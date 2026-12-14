-- 豐找房 物件資料表：每筆物件的欄位存成 JSON，狀態另外一欄方便查詢
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '上架',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listings_status ON listings (status);

-- 觀看人數：每天每種裝置（mobile 手機平板／desktop 電腦）一筆
CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  device TEXT NOT NULL,
  visitors INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, device)
);
-- 每間物件被看過幾次
CREATE TABLE IF NOT EXISTS listing_views (
  id TEXT NOT NULL,
  device TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (id, device)
);

-- LINE 小幫手的綁定碼、已綁定帳號、照片要加到哪一間（需要立即一致，所以不放 KV）
CREATE TABLE IF NOT EXISTS line_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER);

-- 客人帳號（LINE 登入）：只存 LINE 使用者識別碼、顯示名稱、大頭貼網址
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, picture TEXT, created_at TEXT NOT NULL, last_login TEXT NOT NULL);
-- 客人收藏的物件
CREATE TABLE IF NOT EXISTS favorites (user_id TEXT NOT NULL, listing_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (user_id, listing_id));
-- 找房需求（Tally 表單送出時寫入）：進度由後台更新，會員登入後看得到
CREATE TABLE IF NOT EXISTS inquiries (id TEXT PRIMARY KEY, user_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status TEXT NOT NULL, message TEXT, answers TEXT);
CREATE INDEX IF NOT EXISTS inquiries_user ON inquiries (user_id);
