"""把每則記事的照片縮小後打包成一個 zip，給 Claude 挑出可以公開的室內照片。
原始照片不會被改動。用法：py tools/line-notes/pack_photos.py
"""
import io
import zipfile
from pathlib import Path

from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
EXPORT = HERE / "export"
OUT = EXPORT / "photo-thumbs.zip"

notes = photos = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_STORED) as z:
    for d in sorted(p for p in EXPORT.iterdir() if p.is_dir() and p.name.isdigit()):
        pdir = d / "photos"
        if not pdir.is_dir():
            continue
        notes += 1
        for f in sorted(pdir.iterdir()):
            if f.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
                continue
            try:
                im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
                im.thumbnail((360, 360))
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
