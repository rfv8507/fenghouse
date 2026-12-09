"""把 public/data/listings.json 的範例物件轉成 seed.sql，用來初始化 D1。
用法：python3 scripts/make-seed.py > seed.sql"""
import json, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
data = json.loads((root / "public/data/listings.json").read_text(encoding="utf-8"))
q = lambda s: "'" + str(s).replace("'", "''") + "'"
print("DELETE FROM listings;")
for l in data["listings"]:
    l = dict(l)
    lid, status = l.pop("id"), l.pop("status")
    l["photos"] = ["/" + p.lstrip("/") for p in l.get("photos", [])]
    ts = (l.get("listedAt") or "2026-12-01") + "T00:00:00.000Z"
    print(f"INSERT INTO listings (id, data, status, created_at, updated_at) VALUES ({q(lid)}, {q(json.dumps(l, ensure_ascii=False))}, {q(status)}, {q(ts)}, {q(ts)});")
