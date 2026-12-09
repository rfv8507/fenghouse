-- 豐找房 物件資料表：每筆物件的欄位存成 JSON，狀態另外一欄方便查詢
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '上架',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listings_status ON listings (status);
