"""把每則記事的文字截圖（text.png）和 meta.json 打包成一個 zip，給 Claude 校正文字用。
照片不會打包。用法：py tools/line-notes/pack_text.py
"""
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXPORT = HERE / "export"
OUT = EXPORT / "text-images.zip"

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_STORED) as z:
    for d in sorted(p for p in EXPORT.iterdir() if p.is_dir() and p.name.isdigit()):
        for name in ("text.png", "meta.json"):
            f = d / name
            if f.exists():
                z.write(f, f"{d.name}/{name}")
        count += 1
print(f"打包好了：{count} 則，檔案在 {OUT}（{OUT.stat().st_size / 1e6:.0f} MB）")
print("跟 Claude 說一聲就可以。")
