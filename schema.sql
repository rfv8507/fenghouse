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
