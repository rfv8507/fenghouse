"""把每則記事的照片縮小後打包成一個 zip，給 Claude 挑出可以公開的室內照片。
原始照片不會被改動。用法：py tools/line-notes/pack_photos.py
"""
import io
import json
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
EXPORT = HERE / "export"
OUT = EXPORT / "photo-thumbs.zip"
# 只打包清單裡的記事：py pack_photos.py more-photos.json
ONLY = None
SIZE = int(sys.argv[2]) if len(sys.argv) > 2 else 360   # 縮圖邊長；照片很多時用小一點
if len(sys.argv) > 1:
    ONLY = {f"{int(x):04d}" for x in json.loads((EXPORT / sys.argv[1]).read_text(encoding="utf-8"))}
    OUT = EXPORT / ("photo-thumbs-more.zip" if sys.argv[1] == "more-photos.json" else f"photo-thumbs-{Path(sys.argv[1]).stem}.zip")

notes = photos = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_STORED) as z:
    for d in sorted(p for p in EXPORT.iterdir() if p.is_dir() and p.name.isdigit()):
        pdir = d / "photos"
        if ONLY is not None and d.name not in ONLY:
            continue
        if not pdir.is_dir():
            continue
        notes += 1
        for f in sorted(pdir.iterdir()):
            if f.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
                continue
            try:
                im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
                im.thumbnail((SIZE, SIZE))
                buf = io.BytesIO()
                im.save(buf, "JPEG", quality=70)
                z.writestr(f"{d.name}/{f.stem}.jpg", buf.getvalue())
                photos += 1
            except Exception as e:  # 壞掉的檔案就跳過
                print(f"  略過 {d.name}/{f.name}：{e}")
        if notes % 100 == 0:
            print(f"  已處理 {notes} 則…")
print(f"打包好了：{notes} 則、{photos} 張，檔案在 {OUT}（{OUT.stat().st_size / 1e6:.0f} MB）")
print("跟 Claude 說一聲就可以。")
