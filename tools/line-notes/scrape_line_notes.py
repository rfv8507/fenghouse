"""
LINE 電腦版「記事本」房源抓取（一次性搬家用）

把群組記事本裡每一則記事的文字和照片存到 export 資料夾，之後用 import.mjs 匯入豐找房後台。
LINE 記事本的文字不能複製，所以程式會截圖、再用 Windows 內建的文字辨識（OCR）讀出文字；
截圖（text.png）會一起留著，方便核對辨識結果。

準備（只要做一次）：
    py -m pip install -r tools/line-notes/requirements.txt

使用：
    1. 在 LINE 電腦版打開群組 →「記事本」（會跳出一個直長的小視窗），視窗不要縮小
    2. 先試 3 則：  py tools/line-notes/scrape_line_notes.py --limit 3
    3. 沒問題再全部：py tools/line-notes/scrape_line_notes.py
       中斷後再執行會從沒抓完的那則接著抓（已經有 note.txt 的會跳過）

執行時滑鼠會自己動，請不要碰滑鼠和鍵盤。要中止：把滑鼠快速移到螢幕「左上角」。

選項：
    --limit N        最多抓 N 則
    --start N        從第 N 則開始（第 1 則是最上面、最新的那則）
    --max-photos N   每則最多存幾張照片，預設 3（網站免費方案每天只能存 1,000 張）
    --no-photos      只抓文字
    --redo           已經抓過的也重抓（覆蓋）
    --out 資料夾      輸出位置，預設 tools/line-notes/export
    --more-photos 檔案  照清單（json，例如 ["0012", "0345"]）回頭補抓這些記事後面的照片
"""

import argparse
import asyncio
import ctypes
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

# 讓座標用實際像素（要在 pyautogui / pywinauto 之前設定）
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

try:
    import pyautogui
    import winocr
    from PIL import Image, ImageGrab, ImageOps
    from pywinauto import Desktop
except ImportError as e:
    print(f"缺少套件：{e.name}\n請先執行：py -m pip install -r tools/line-notes/requirements.txt")
    sys.exit(1)

HERE = Path(__file__).resolve().parent
pyautogui.FAILSAFE = True  # 滑鼠移到左上角就停止
pyautogui.PAUSE = 0.05

OCR_LANG = "zh-Hant-TW"
VIEWER_TITLE = re.compile(r"\((\d+)\s*/\s*(\d+)\)\s*$")
SAVE_TITLE = re.compile(r"^(另存新檔|另存為|Save As)")


class Stop(Exception):
    pass


# ---------------------------------------------------------------- 視窗與清單
def find_notes_window():
    for w in top_windows("uia"):
        try:
            names = {b.window_text() for b in w.descendants(control_type="Button")}
        except Exception:
            continue
        if "記事本" in names and "相簿" in names and "建立記事本" in names:
            return w
    return None


def note_list(win):
    lists = win.descendants(control_type="List")
    if not lists:
        raise Stop("找不到記事列表。請確認記事本視窗停在「記事本」分頁。")
    return max(lists, key=lambda l: l.rectangle().height())


def note_items(lst):
    """記事本列表裡的每一則記事（搜尋框那一列比較矮，不算）"""
    return [c for c in lst.children() if c.element_info.control_type == "Button" and c.rectangle().height() > 90]


def rect(el):
    r = el.rectangle()
    return r.left, r.top, r.right, r.bottom


def grab(l, t, r, b):
    return ImageGrab.grab(bbox=(l, t, r, b), all_screens=True)


def wheel(lst, notches):
    l, t, r, b = rect(lst)
    pyautogui.moveTo((l + r) // 2, (t + b) // 2)
    pyautogui.scroll(int(-120 * notches))
    time.sleep(0.45)


def scroll_item_to(win, idx, target_top, tol=40):
    """捲動列表，讓第 idx 則記事的上緣停在螢幕的 target_top 附近。回傳 (清單, 記事)"""
    lst = note_list(win)
    last = None
    for _ in range(80):
        items = note_items(lst)
        while idx >= len(items):  # 還沒載入：往下捲到底讓 LINE 載入更多
            before = len(items)
            wheel(lst, 10)
            items = note_items(lst)
            if len(items) == before:
                for _ in range(5):  # LINE 載入更多記事有時要等一下
                    time.sleep(1.0)
                    wheel(lst, 10)
                    items = note_items(lst)
                    if len(items) > before:
                        break
                else:
                    return lst, None
        item = items[idx]
        top = item.rectangle().top
        d = top - target_top
        if abs(d) <= tol:
            return lst, item
        if last is not None and top == last:  # 已經捲到頭了
            return lst, item
        last = top
        notches = max(0.25, min(8, abs(d) / 120))
        wheel(lst, notches if d > 0 else -notches)
    return lst, items[idx]


def use_fast_lists():
    """補抓照片用的快速模式（跟每日檢查一樣）：記事列表只找一次、記事清單只在需要時重數、捲動後少等一點"""
    global note_list, note_items, scroll_item_to, wheel
    orig_list = note_list
    cache = {"lst": None, "items": None}

    def cached_list(win):
        lst = cache["lst"]
        if lst is not None:
            try:
                if lst.rectangle().height() > 100:
                    return lst
            except Exception:
                pass
        cache["lst"] = orig_list(win)
        cache["items"] = None
        return cache["lst"]

    def fast_items(lst):
        ch = lst.children()
        k = 0
        while k < min(3, len(ch)) and (ch[k].element_info.control_type != "Button" or ch[k].rectangle().height() <= 90):
            k += 1
        items = ch[k:]
        while items and (items[-1].element_info.control_type != "Button" or items[-1].rectangle().height() <= 90):
            items.pop()
        return items

    def items_of(lst, refresh=False):
        if refresh or cache["items"] is None:
            cache["items"] = fast_items(lst)
        return cache["items"]

    def quick_wheel(lst, notches):
        l, t, r, b = rect(lst)
        pyautogui.moveTo((l + r) // 2, (t + b) // 2)
        pyautogui.scroll(int(-120 * notches))
        time.sleep(0.3)

    def fast_scroll(win, idx, target_top, tol=40):
        lst = cached_list(win)
        items = items_of(lst)
        if idx >= len(items):  # 還沒載入：捲到底讓 LINE 載入更多
            for _ in range(8):
                before = len(items)
                quick_wheel(lst, 10)
                time.sleep(0.7)
                items = items_of(lst, refresh=True)
                if idx < len(items):
                    break
                if len(items) == before:
                    time.sleep(1.0)
            if idx >= len(items):
                return lst, None
        last = None
        for _ in range(60):
            try:
                top = items[idx].rectangle().top
            except Exception:
                items = items_of(lst, refresh=True)
                if idx >= len(items):
                    return lst, None
                continue
            d = top - target_top
            if abs(d) <= tol or (last is not None and top == last):
                return lst, items[idx]
            last = top
            notches = max(0.25, min(8, abs(d) / 120))
            quick_wheel(lst, notches if d > 0 else -notches)
        return lst, items[idx]

    note_list = cached_list
    note_items = lambda lst: items_of(lst)
    scroll_item_to = fast_scroll
    wheel = quick_wheel


# ---------------------------------------------------------------- 文字辨識
def ocr(img):
    """Windows 內建 OCR。深色底先反白、放大三倍比較準。回傳 [(文字, (l, t, r, b)), ...]（原圖座標）"""
    g = ImageOps.invert(img.convert("L"))
    g = g.resize((g.width * 3, g.height * 3), Image.LANCZOS).convert("RGB")
    try:
        res = asyncio.run(winocr.recognize_pil(g, OCR_LANG))
    except Exception as e:
        raise Stop(
            f"文字辨識失敗：{e}\n"
            "可能是 Windows 還沒安裝「中文(台灣)」的文字辨識：\n"
            "  以系統管理員開 PowerShell，執行：\n"
            '  Add-WindowsCapability -Online -Name "Language.OCR~~~zh-TW~0.0.1.0"'
        )
    lines = []
    for line in res.lines:
        words = list(line.words)
        if not words:
            continue
        xs = [w.bounding_rect.x for w in words]
        ys = [w.bounding_rect.y for w in words]
        x2 = [w.bounding_rect.x + w.bounding_rect.width for w in words]
        y2 = [w.bounding_rect.y + w.bounding_rect.height for w in words]
        lines.append((tidy(line.text), (min(xs) / 3, min(ys) / 3, max(x2) / 3, max(y2) / 3)))
    lines.sort(key=lambda x: (x[1][1], x[1][0]))
    # 同一列被拆成好幾段時接回去
    merged = []
    for text, box in lines:
        if merged and abs(merged[-1][1][1] - box[1]) < 8:
            pt, pb = merged[-1]
            parts = sorted([(pb[0], pt), (box[0], text)])
            merged[-1] = ("".join(x[1] for x in parts), (min(pb[0], box[0]), min(pb[1], box[1]), max(pb[2], box[2]), max(pb[3], box[3])))
        else:
            merged.append((text, box))
    return merged


def tidy(s):
    # Windows OCR 會在中文字之間加空白，拿掉（英文單字之間的空白保留）
    s = re.sub(r"(?<=[^\x00-\x7F]) +| +(?=[^\x00-\x7F])", "", s)
    return s.replace(" :", ":").strip()


# ---------------------------------------------------------------- 照片區
def photo_grid_top(img, start):
    """從 start 往下找照片牆的上緣（大片不是底色的區域）。找不到回傳 None"""
    w, h = img.size
    px = img.convert("RGB").load()
    bg = px[6, min(h - 1, start)]
    run = 0
    for y in range(start, h):
        diff = 0
        n = 0
        for x in range(20, w - 20, 6):
            n += 1
            p = px[x, y]
            if max(abs(p[0] - bg[0]), abs(p[1] - bg[1]), abs(p[2] - bg[2])) > 28:
                diff += 1
        if diff / n > 0.6:
            run += 1
            if run >= 25:
                return y - run + 1
        else:
            run = 0
    return None


def top_windows(backend):
    """列出所有視窗。列的當下剛好有視窗關掉時 pywinauto 會報錯，重試幾次，還是不行就當作沒有"""
    for _ in range(3):
        try:
            return Desktop(backend=backend).windows()
        except Exception:
            time.sleep(0.2)
    return []


def find_viewer():
    for w in top_windows("uia"):
        try:
            if VIEWER_TITLE.search(w.window_text() or ""):
                return w
        except Exception:
            pass
    return None


def find_save_dialog():
    for w in top_windows("win32"):
        try:
            if SAVE_TITLE.match(w.window_text() or "") and w.class_name() == "#32770":
                return w
        except Exception:
            pass
    return None


def wait(fn, timeout=4.0, step=0.2):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


def save_current_photo(viewer, path, debug_dir):
    """存目前這張到 path。成功回傳實際存下的檔案；存不到回傳 None（不中斷整個流程）。"""
    l, t, r, b = rect(viewer)
    pyautogui.moveTo((l + r) // 2, (t + b) // 2)  # 滑鼠移進去，工具列才會出現
    time.sleep(0.4)
    pyautogui.click(r - 30, t + 50)  # 右上角的「下載」鈕
    dlg = wait(find_save_dialog, 3)
    if not dlg:
        pyautogui.hotkey("ctrl", "s")
        dlg = wait(find_save_dialog, 3)
    if not dlg:
        grab(l, t, r, b).save(debug_dir / "viewer.png")
        print(f"   （按了下載鈕但沒有出現「另存新檔」視窗，截圖在 {debug_dir / 'viewer.png'}）")
        return None
    try:  # 檔名欄位（新版對話框的編號是 1001）
        edit = Desktop(backend="uia").window(handle=dlg.handle).child_window(auto_id="1001", control_type="Edit").wrapper_object()
    except Exception:
        edit = dlg.child_window(class_name="Edit", found_index=0).wrapper_object()
    edit.set_edit_text(str(path))
    time.sleep(0.2)
    edit.type_keys("{ENTER}")
    # LINE 有時會自己改副檔名（例如影片存成 .mp4），所以找同名開頭的任何檔案；原圖還沒下載完時要等久一點
    found = lambda: next((f for f in path.parent.glob(path.stem + "*") if f.stat().st_size > 0), None)
    got = wait(found, 25, 0.3)
    if not got:
        try:
            shot = pyautogui.screenshot()
            shot.save(debug_dir / "save_failed.png")
        except Exception:
            pass
        # 還開著的對話框或提示視窗關掉
        for _ in range(3):
            if not find_save_dialog():
                break
            pyautogui.press("esc")
            time.sleep(0.4)
        return None
    time.sleep(0.25)  # 等檔案寫完
    return got


def shrink(src, dst):
    """縮成長邊 1600、JPG 品質 82（大約 200～400 KB），網站載入快、也省空間"""
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((1600, 1600))
        im.save(dst, "JPEG", quality=82, optimize=True)


def next_photo(viewer):
    """切到下一張：先按鍵盤右鍵，沒反應就點右邊的箭頭。成功回傳 True"""
    m = VIEWER_TITLE.search(viewer.window_text() or "")
    cur = int(m.group(1)) if m else -1
    vl, vt, vr, vb = rect(viewer)
    pyautogui.moveTo((vl + vr) // 2, (vt + vb) // 2)
    pyautogui.press("right")
    nxt = lambda: (m := VIEWER_TITLE.search(viewer.window_text() or "")) and int(m.group(1)) != cur
    if wait(nxt, 2):
        return True
    pyautogui.click(vr - 40, (vt + vb) // 2)
    return bool(wait(nxt, 2))


def download_photos(win, idx, grid_offset, folder, max_photos, debug_dir, skip=0, first_num=1):
    """skip：前面幾張已經存過，跳過不存；first_num：新存的照片從幾號開始編"""
    lst = note_list(win)
    lt = rect(lst)[1]
    lst, item = scroll_item_to(win, idx, lt + 120 - grid_offset)
    l, t, r, b = rect(item)
    y = t + grid_offset + 40
    if not (rect(lst)[1] < y < rect(lst)[3]):
        raise Stop("捲動後看不到照片，請把記事本視窗拉高一點再試。")
    pyautogui.click(l + 40, y)
    viewer = wait(find_viewer, 6)
    if not viewer:
        print("   （點了照片但沒有打開檢視器，這則略過照片）")
        return 0
    total = int(VIEWER_TITLE.search(viewer.window_text()).group(2))
    if skip >= total:
        try:
            viewer.close()
        except Exception:
            pass
        wait(lambda: find_viewer() is None, 3)
        return 0
    for _ in range(skip):  # 跳過已經存過的
        if not next_photo(viewer):
            break
    want = min(total - skip, max_photos)
    photo_dir = folder / "photos"
    tmp_dir = folder / "_raw"
    photo_dir.mkdir(exist_ok=True)
    tmp_dir.mkdir(exist_ok=True)
    saved = 0
    fails = 0
    try:
        for k in range(1, want + 1):
            raw = tmp_dir / f"{k:02d}.jpg"
            for old in tmp_dir.glob(raw.stem + "*"):
                old.unlink()
            got = save_current_photo(viewer, raw, debug_dir)
            if got is None:
                fails += 1
                print(f"   （第 {k} 張存不下來，跳過）")
                if fails >= 2 or not find_viewer():
                    print("   （這則的照片先略過，之後可以用 --start 這則編號 --limit 1 --redo 重抓）")
                    break
            else:
                try:
                    shrink(got, photo_dir / f"{first_num + saved:02d}.jpg")
                    saved += 1
                except Exception:
                    print(f"   （第 {k} 張不是照片，可能是影片，跳過）")
                for f in tmp_dir.glob(raw.stem + "*"):
                    try:
                        f.unlink()
                    except OSError:
                        pass
            if k == want:
                break
            if not next_photo(viewer):
                print(f"   （切不到下一張，這則存了 {saved} 張）")
                break
    finally:
        try:
            viewer.close()
        except Exception:
            pass
        wait(lambda: find_viewer() is None, 3)
        try:
            for f in tmp_dir.glob("*"):
                f.unlink()
            tmp_dir.rmdir()
        except OSError:
            pass
    return saved


# ---------------------------------------------------------------- 一則記事
def capture_note(win, idx, folder, args, debug_dir):
    lst = note_list(win)
    L = rect(lst)
    lst, item = scroll_item_to(win, idx, L[1] + 8)
    if item is None:
        return None

    # 1. 展開「顯示更多」：用文字辨識找到那幾個字，點它，確認記事變高
    for attempt in range(3):
        l, t, r, b = rect(item)
        L = rect(lst)
        vt, vb = max(t, L[1]), min(b, L[3])
        shot = grab(l, vt, r, vb)
        grid = photo_grid_top(shot, 50)
        more = [bx for s_, bx in ocr(shot.crop((0, 0, shot.width, grid or shot.height))) if re.search(r"更多|示更|顯示", s_)]
        if not more:
            break
        bx = more[-1]
        h0 = item.rectangle().height()
        win.set_focus()
        pyautogui.click(l + int(bx[2]) - 18 - attempt * 12, vt + int((bx[1] + bx[3]) / 2))
        if wait(lambda: note_items(note_list(win))[idx].rectangle().height() > h0 + 10, 3, 0.3):
            break
    else:
        print("   （這則展開不了，只抓到前幾行）")
    lst, item = scroll_item_to(win, idx, L[1] + 8)

    # 2. 由上往下截圖拼成一張，直到看到照片牆或記事結尾
    l, t, r, b = rect(item)
    height = b - t
    canvas = Image.new("RGB", (r - l, height))
    covered = 0
    grid = None
    for _ in range(30):
        l, t, r, b = rect(item)
        L = rect(lst)
        vt, vb = max(t, L[1]), min(b, L[3])
        if vb - vt < 20:
            break
        canvas.paste(grab(l, vt, r, vb), (0, vt - t))
        covered = max(covered, vb - t)
        grid = photo_grid_top(canvas.crop((0, 0, r - l, covered)), 50)
        if grid is not None or covered >= height:
            break
        lst, item = scroll_item_to(win, idx, L[1] + 8 - (covered - 150))
    text_bottom = grid if grid is not None else covered
    text_img = canvas.crop((0, 0, canvas.width, text_bottom))

    # 3. 辨識文字（第一列是發文者）
    lines = ocr(text_img)
    author = next((s for s, bx in lines if bx[1] < 50), "")
    body = [s for s, bx in lines if bx[1] >= 45]
    # 沒有照片的記事，最後會帶到「昨天 下午 11:19」這種時間和按讚列，拿掉
    while body and (re.fullmatch(r"[\d\s]*", body[-1]) or re.search(r"(上午|下午|昨天|今天|\d+/\d+)\s*\d{1,2}:\d{2}$", body[-1])):
        body.pop()
    text = "\n".join(body).strip()

    folder.mkdir(parents=True, exist_ok=True)
    text_img.save(folder / "text.png")
    meta = {"index": idx + 1, "author": author, "photos": 0, "capturedAt": time.strftime("%Y-%m-%d %H:%M")}

    # 4. 照片
    if grid is not None and not args.no_photos:
        try:
            meta["photos"] = download_photos(win, idx, grid, folder, args.max_photos, debug_dir)
        except (Stop, pyautogui.FailSafeException):
            raise
        except Exception as e:  # 照片出任何意外都不要讓整個流程停下，這則先不要照片
            print(f"   （照片下載出錯，這則先略過照片：{type(e).__name__}）")
            meta["photoError"] = f"{type(e).__name__}: {e}"
            for _ in range(3):
                if find_save_dialog():
                    pyautogui.press("esc")
                    time.sleep(0.4)
            v = find_viewer()
            if v:
                try:
                    v.close()
                except Exception:
                    pass
            photos = sorted((folder / "photos").glob("*.jpg")) if (folder / "photos").exists() else []
            meta["photos"] = len(photos)

    (folder / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    (folder / "note.txt").write_text(text + "\n", encoding="utf-8")  # 最後才寫，代表這則完成
    return text, meta


def note_month(text):
    """從記事開頭幾行找「115/12/7」這種日期，回傳 (年, 月)。
    文字辨識常把 115 讀成「5」或「15」，所以年份只看最後一位（5→115、4→114）"""
    for line in text.splitlines()[:4]:
        m = re.search(r"(\d{1,3})\s*[/／.]\s*(\d{1,2})\s*[/／.]\s*(\d{1,2})", line)
        if not m:
            continue
        y, mo = m.group(1), int(m.group(2))
        if 1 <= mo <= 12:
            return 110 + int(y[-1]) if len(y) < 3 or y.startswith("11") else int(y), mo
    return None


# ---------------------------------------------------------------- 補抓照片
def similar(a, b):
    """a（沒展開時看到的文字）有多少比例出現在 b（之前存的文字開頭）裡。0～1"""
    import difflib
    a = re.sub(r"[\s.…]+", "", a)
    b = re.sub(r"[\s.…]+", "", b)
    if len(a) < 6 or not b:
        return 0.0
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return sum(m.size for m in sm.get_matching_blocks()) / len(a)


def addr_line(text):
    """地址那一行，去掉「地址：台中市」這些每則都一樣的字"""
    for x in text.splitlines():
        if "地址" in x or "地" in x[:2]:
            return re.sub(r"^.*?地[址]?[:：]?\s*(台中市)?", "", x)
    return ""


def note_date(text):
    """記事開頭的「115/10/3」→ (10, 3)。文字辨識常把 9 讀成 q"""
    found = []
    for line in text.splitlines()[:5]:
        line = line.replace("q", "9").replace("Q", "9")
        m = re.search(r"(\d{1,3})\s*[/／]\s*(\d{1,2})\s*[/／]\s*(\d{1,2})", line)
        if m and 1 <= int(m.group(2)) <= 12 and 1 <= int(m.group(3)) <= 31:
            d = int(m.group(2)), int(m.group(3))
            if re.search(r"今|物件", line):
                return d  # 「115/10/3今日物件」那行最準
            if not re.search(r"簽|約|租|定|[-~～]", line):
                found.append(d)  # 「簽約下115/12/1-116/11/30」這種是租約日期，不算
    return found[0] if found else None


def addr_key(line):
    """地址裡的數字（路段、巷、號、樓），用來分辨同一棟不同戶"""
    line = re.sub(r"[一二三四五六七八九十]", lambda m: str("一二三四五六七八九十".index(m.group()) + 1), line)
    line = line.translate(str.maketrans("qQoOlI", "990011"))
    line = re.sub(r"[(（].*$", "", line)
    return tuple(re.findall(r"\d+", line))


def same_note(text, saved, want_date):
    """沒展開時看到的文字 text 是不是之前存的 saved 那則。回傳 (是不是, 分數)"""
    n = len([x for x in text.splitlines() if x.strip()])
    saved = "\n".join([x for x in saved.splitlines() if x.strip()][: n + 3])
    score = similar(text, saved)
    a1, a2 = addr_line(text), addr_line(saved)
    ascore = similar(a1, a2) if a1 and a2 else None
    k1, k2 = addr_key(a1), addr_key(a2)
    d = note_date(text)
    same_addr = (bool(k1) and k1 == k2 and (ascore or 0) >= 0.7) or (len(k1) >= 2 and k2[:len(k1)] == k1 and (ascore or 0) >= 0.85)
    no_digits = not k1 and not k2 and (ascore or 0) >= 0.95
    no_addr = not a1 and not a2 and score >= 0.95
    same_date = d is None or want_date is None or d == want_date
    ok = (same_addr or no_digits or no_addr) and same_date and score >= 0.6
    return ok, score + (ascore or 0)


def folder_index(out):
    """每個資料夾的地址數字、日期、開頭文字，用來認出記事本上的某一則是哪個資料夾"""
    info = {}
    for f in sorted(out.iterdir()):
        if f.is_dir() and f.name.isdigit() and (f / "note.txt").exists():
            head = saved_head(f, 12)
            info[f.name] = (addr_key(addr_line(head)), note_date(head), head)
    return info


def which_folder(text, info, near):
    """看到的文字是哪個資料夾的記事（認不出來回傳 None）。一樣像的話選編號離 near 最近的"""
    k = addr_key(addr_line(text))
    if not k:
        return None
    d = note_date(text)
    best = None
    for name, (k2, d2, head) in info.items():
        if k2 != k or (d and d2 and d != d2):
            continue
        ok, sc = same_note(text, head, d2)
        if ok:
            key = (round(sc, 2), -abs(int(name) - 1 - near))
            if best is None or key > best[0]:
                best = (key, name)
    return best[1] if best else None


LOG = None


def log(msg):
    print(msg)
    if LOG:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(msg + "\n")


def head_text(win, idx):
    """把第 idx 則捲到最上面，辨識沒展開時看得到的文字（不含發文者那一列）。回傳 (文字, 清單, 記事)"""
    item = None
    for _ in range(4):  # 剛載入更多記事時位置會跳，捲到看得到為止
        lst = note_list(win)
        L = rect(lst)
        lst, item = scroll_item_to(win, idx, L[1] + 8)
        if item is None:
            return "", lst, None
        l, t, r, b = rect(item)
        L = rect(lst)
        vt, vb = max(t, L[1]), min(b, L[3])
        if vb - vt >= 60:
            break
        time.sleep(0.5)
    else:
        return "", lst, item
    shot = grab(l, vt, r, vb)
    grid = photo_grid_top(shot, 50)
    lines = ocr(shot.crop((0, 0, shot.width, grid or shot.height)))
    text = "\n".join(s_ for s_, bx in lines if bx[1] >= 45 and not re.search(r"更多|示更|顯示", s_))
    return text, lst, item


def saved_head(folder, n_lines):
    """之前抓到的原始辨識文字前幾行（有 note.orig.txt 用它，因為 note.txt 可能已換成校正過的）"""
    f = folder / "note.orig.txt"
    if not f.exists():
        f = folder / "note.txt"
    lines = [x for x in f.read_text(encoding="utf-8").splitlines() if x.strip()]
    return "\n".join(lines[:n_lines])


def more_photos(win, args, out, debug_dir):
    """照清單（--more-photos 檔案）回頭補抓指定記事的照片：前面已經存過的跳過，往後再存 --max-photos 張。
    記事本後來有新增記事的話，編號會往後移，所以每則都先比對文字確認是同一則。"""
    global LOG
    # 不同清單各自記進度（例如 all-photos-1.json → _debug/all-photos-1.log、all-photos-1-state.json）
    stem = Path(args.more_photos).stem
    LOG = debug_dir / f"{stem}.log"
    done_key = args.done_key or ("morePhotos" if stem == "more-photos" else stem)
    log(f"===== {time.strftime('%Y-%m-%d %H:%M')} 開始補抓 =====")
    targets = json.loads(Path(args.more_photos).read_text(encoding="utf-8"))
    targets = sorted(f"{int(x):04d}" for x in targets)
    # 進度：記事本新增記事造成的編號位移、找不到的記事。下次接著用，找不到的排到最後再試
    state_file = debug_dir / f"{stem}-state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    shift = int(state.get("shift", 0))
    notfound = set(state.get("notfound", []))
    save_state = lambda: state_file.write_text(json.dumps({"shift": shift, "notfound": sorted(notfound)}, ensure_ascii=False), encoding="utf-8")  # redo 處理完就不留
    redo = state.get("redo", {})  # 之前可能比對錯的：{記事: 原本的照片張數}，把後來補的刪掉重抓
    for name, keep_n in list(redo.items()):
        folder = out / name
        pdir = folder / "photos"
        if pdir.exists():
            for f in pdir.glob("*.jpg"):
                if f.stem.isdigit() and int(f.stem) > int(keep_n):
                    f.unlink()
        mf = folder / "meta.json"
        if mf.exists():
            m = json.loads(mf.read_text(encoding="utf-8"))
            m.pop(done_key, None)
            m["photos"] = int(keep_n)
            mf.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
        log(f"  {name} 之前補的照片可能抓錯，刪掉重抓")
    if redo:
        redo = {}
    targets = [t for t in targets if t not in notfound] + [t for t in targets if t in notfound]
    idx_info = folder_index(out)
    use_fast_lists()
    gone = set()  # 每日檢查發現已經從記事本刪掉的記事，不用找了
    daily = out / "_daily" / "state.json"
    if daily.exists():
        try:
            gone = set(json.loads(daily.read_text(encoding="utf-8")).get("gone", []))
        except Exception:
            pass
    ok = miss = 0
    for name in targets:
        folder = out / name
        if not folder.exists():
            log(f"✗ {name}  找不到資料夾，略過")
            continue
        meta_file = folder / "meta.json"
        meta = json.loads(meta_file.read_text(encoding="utf-8")) if meta_file.exists() else {}
        if done_key in meta:
            continue  # 這份清單已經補抓過了
        if name in gone:
            log(f"– {name}  每日檢查發現這則已經從記事本刪掉，略過")
            continue
        idx0 = int(name) - 1
        log(f"… {name} 找第 {idx0 + shift + 1} 則附近")
        photo_dir = folder / "photos"
        have = len(list(photo_dir.glob("*.jpg"))) if photo_dir.exists() else 0

        # 找到同一則。記事本是新的在上面，所以照記事開頭的日期決定往上或往下找；
        # 同一天的記事再逐則比對地址（門牌數字要一樣）
        saved_full = saved_head(folder, 12)
        want_date = note_date(saved_full)
        expect = idx0 + shift
        found = None
        tried = []
        seen = {}

        def look(p):
            """看第 p 則（從 0 算）：(是不是要找的那則, 分數, 它是哪一個資料夾, 文字)"""
            if p < 0:
                return None
            if p in seen:
                return seen[p]
            try:
                text, lst, item = head_text(win, p)
            except (Stop, pyautogui.FailSafeException):
                raise
            except Exception as e:
                tried.append(f"{p + 1}:錯誤 {type(e).__name__}")
                seen[p] = None
                return None
            if item is None:
                tried.append(f"{p + 1}:沒有這則")
                seen[p] = None
                return None
            match, sc = same_note(text, saved_head(folder, 12), want_date)
            who = which_folder(text, idx_info, idx0)  # 一樣像的話算成要找的這則
            if who is not None and who != name:
                match = False  # 比較像別的資料夾（同地址不同房間）
            tried.append(f"{p + 1}:{who or '?'}{' ✓' if match else ''}")
            seen[p] = (match, sc, who, text)
            return seen[p]

        # 先認出眼前這則是哪個資料夾，算出位移直接跳過去；最多跳 12 次
        p = expect
        for _ in range(12):
            r = look(p)
            if r and r[0]:
                found = p
                break
            who = r[2] if r else None
            if who is None:  # 認不出來（新記事或辨識不好）：看隔壁
                for q in (p + 1, p - 1, p + 2, p - 2):
                    rq = look(q)
                    if rq and rq[0]:
                        found = q
                        break
                    if rq and rq[2]:
                        who, p = rq[2], q
                        break
                if found is not None or who is None:
                    break
            nxt = p - (int(who) - 1) + idx0
            if nxt == p or nxt < 0:
                break
            p = expect = nxt
        if found is None:
            for k in range(1, 16):  # 還是沒有：往上下各找 15 則
                for q in (p + k, p - k):
                    r = look(q)
                    if r and r[0]:
                        found = q
                        break
                if found is not None:
                    break
        if found is not None:
            # 同一天同地址的記事常常有兩三則（不同房間），看隔壁有沒有更像的
            cands = [q for q in range(found - 1, found + 2) if (r := look(q)) and r[0]]
            top = max(round(seen[q][1], 2) for q in cands)
            cands = [q for q in cands if round(seen[q][1], 2) == top]
            if len(cands) > 1:  # 開頭一模一樣分不出來：用前後認得出來的記事算它該在哪一格
                for q in (min(cands) - 1, max(cands) + 1, min(cands) - 2, max(cands) + 2):
                    r = look(q)
                    if r and r[2] and r[2] != name:
                        expect = q - (int(r[2]) - 1) + idx0
                        break
            found = min(cands, key=lambda q: abs(q - expect))
        if found is not None:
            found = (found, None, 0)
            if LOG:
                with open(LOG, "a", encoding="utf-8") as f:
                    f.write(f"  {name} 對到的文字：{seen[found[0]][3][:100]!r}\n")
        elif LOG:
            with open(LOG, "a", encoding="utf-8") as f:
                f.write(f"  {name} 要找的：{saved_full[:100]!r}\n")
        if not found:
            notfound.add(name)
            save_state()
            miss += 1
            log(f"✗ {name}  在記事本裡找不到同一則，略過（看過 {' '.join(tried[:14])}…）")
            continue
        idx, _, _ = found
        shift = idx - idx0
        notfound.discard(name)
        save_state()
        try:
            _, item = scroll_item_to(win, idx, rect(note_list(win))[1] + 8)
        except (Stop, pyautogui.FailSafeException):
            raise
        except Exception as e:
            log(f"✗ {name}  捲動出錯（{type(e).__name__}），略過")
            continue

        # 照片牆在記事裡的位置（沒展開的狀態）
        l, t, r, b = rect(item)
        L = rect(note_list(win))
        if min(b, L[3]) - max(t, L[1]) < 60:
            log(f"✗ {name}  捲動後看不到這則，略過")
            continue
        shot = grab(l, max(t, L[1]), r, min(b, L[3]))
        grid = photo_grid_top(shot, 50)
        if grid is None:
            log(f"✗ {name}  看不到照片，略過")
            continue
        grid += max(t, L[1]) - t
        try:
            got = download_photos(win, idx, grid, folder, args.max_photos, debug_dir, skip=have, first_num=have + 1)
        except (Stop, pyautogui.FailSafeException):
            raise
        except Exception as e:
            log(f"   {name}（照片下載出錯：{type(e).__name__}: {e}）")
            for _ in range(3):
                if find_save_dialog():
                    pyautogui.press("esc")
                    time.sleep(0.4)
            v = find_viewer()
            if v:
                try:
                    v.close()
                except Exception:
                    pass
            continue
        meta[done_key] = got
        meta["photos"] = have + got
        meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        ok += 1
        log(f"✓ {name}（現在第 {idx + 1} 則）  原本 {have} 張，補了 {got} 張")
    log(f"\n補抓完成：{ok} 則，找不到 {miss} 則。")
    print("下一步：雙擊 6-pack-photos.bat 打包照片，跟 Claude 說一聲。")
    return 0


def new_notes(win, args, out, debug_dir):
    """--new-notes：從記事本最上面往下，抓之前沒抓過的新記事（全文和照片），存成接在後面的編號（例如 1169、1170…）。
    連續碰到 3 則之前抓過的記事就停。抓完由 Claude 核對文字、挑照片，再用 5-upload.bat 上傳。"""
    global LOG
    LOG = debug_dir / "new-notes.log"
    log(f"===== {time.strftime('%Y-%m-%d %H:%M')} 開始抓新記事 =====")
    idx_info = folder_index(out)
    nums = [int(k) for k in idx_info]
    nxt = (max(nums) if nums else 0) + 1
    known_run = 0
    got = 0
    idx = 0
    while known_run < 3 and idx < args.scan:
        text, _, item = head_text(win, idx)
        if item is None:
            break
        who = which_folder(text, idx_info, idx) if text.strip() else None
        if who:
            known_run += 1
            log(f"  第 {idx + 1} 則 = 之前抓過的 {who}")
            idx += 1
            continue
        known_run = 0
        folder = out / f"{nxt:04d}"
        res = capture_note(win, idx, folder, args, debug_dir)
        if res is None:
            log(f"✗ 第 {idx + 1} 則抓不到，略過")
            idx += 1
            continue
        body, meta = res
        meta["newNote"] = time.strftime("%Y-%m-%d")
        meta["linePos"] = idx + 1
        (folder / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        head = saved_head(folder, 12)
        idx_info[folder.name] = (addr_key(addr_line(head)), note_date(head), head)
        first = next((x for x in body.splitlines() if "地址" in x), body.splitlines()[0] if body else "")
        log(f"✓ 第 {idx + 1} 則 → {folder.name}  照片 {meta.get('photos', 0)} 張  {first[:40]}")
        got += 1
        nxt += 1
        idx += 1
    # 這次抓到的資料夾清單（打包照片、核對用），之前抓過、還沒核對的也留著
    lst_file = out / "new-notes.json"
    done = json.loads(lst_file.read_text(encoding="utf-8")) if lst_file.exists() else []
    done += [f.name for f in sorted(out.iterdir()) if f.is_dir() and f.name.isdigit() and (f / "meta.json").exists()
             and json.loads((f / "meta.json").read_text(encoding="utf-8")).get("newNote") and f.name not in done]
    lst_file.write_text(json.dumps(done), encoding="utf-8")
    log(f"\n抓完：新記事 {got} 則。接著會打包照片，好了跟 Claude 說一聲。")
    return 0


# ---------------------------------------------------------------- 主程式
def main():
    ap = argparse.ArgumentParser(description="抓 LINE 電腦版記事本的房源")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--start", type=int, default=1)
    ap.add_argument("--max-photos", type=int, default=3)
    ap.add_argument("--no-photos", action="store_true")
    ap.add_argument("--redo", action="store_true", help="已經抓過的也重抓")
    ap.add_argument("--out", default=str(HERE / "export"))
    ap.add_argument("--more-photos", default="", help="照這個清單（json）回頭補抓指定記事的照片")
    ap.add_argument("--done-key", default="", help="--more-photos 記在 meta.json 的完成標記，預設用清單檔名（more-photos.json 是 morePhotos）")
    ap.add_argument("--new-notes", action="store_true", help="從最上面抓之前沒抓過的新記事，存成接在後面的編號")
    ap.add_argument("--scan", type=int, default=200, help="--new-notes 最多往下看幾則")
    ap.add_argument("--until", default="115/8",
                    help="抓到這個月份為止（民國年/月），比它更早的記事連續出現 2 則就停。設 0 代表全部抓")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    debug_dir = out / "_debug"
    debug_dir.mkdir(exist_ok=True)

    win = find_notes_window()
    if not win:
        print("找不到 LINE 記事本視窗。請在 LINE 電腦版打開群組 →「記事本」，再執行一次。")
        return 1
    try:
        win.restore()
    except Exception:
        pass
    win.set_focus()
    print("找到記事本視窗。5 秒後開始，期間請不要碰滑鼠鍵盤（要中止就把滑鼠移到左上角）…")
    time.sleep(5)

    if args.more_photos or args.new_notes:
        try:
            return (new_notes if args.new_notes else more_photos)(win, args, out, debug_dir)
        except Stop as e:
            log(f"\n✗ 停止：{e}")
            return 1
        except pyautogui.FailSafeException:
            log("\n已中止（滑鼠移到左上角）。再執行一次會接著補抓。")
            return 1
        except Exception:
            import traceback
            log("\n✗ 程式出錯：\n" + traceback.format_exc())
            return 1

    cutoff = None
    if args.until and args.until != "0":
        y, m = (int(x) for x in args.until.split("/")[:2])
        cutoff = (y, m)
        print(f"抓到民國 {y} 年 {m} 月的記事為止，更早的就停。")

    idx = args.start - 1
    done = 0
    misses = 0
    older = []  # 連續比截止月份更早的記事資料夾
    while not args.limit or done < args.limit:
        folder = out / f"{idx + 1:04d}"
        done_file = folder / "note.txt"
        # 已經抓過就跳過；但之前沒展開成功（還留著「顯示更多」）的要重抓
        if done_file.exists() and not args.redo and "更多" not in done_file.read_text(encoding="utf-8"):
            idx += 1
            continue
        try:
            res = capture_note(win, idx, folder, args, debug_dir)
        except Stop as e:
            print(f"\n✗ 第 {idx + 1} 則停止：{e}")
            return 1
        except pyautogui.FailSafeException:
            print("\n已中止（滑鼠移到左上角）。再執行一次會接著抓。")
            return 1
        if res is None:
            misses += 1
            if misses >= 2:
                break
            continue
        text, meta = res
        first = next((x for x in text.splitlines() if "地址" in x or "房號" in x), text.splitlines()[0] if text else "（沒有文字）")
        print(f"✓ {idx + 1:4d}  {meta['author'][:8]:8s}  照片 {meta['photos']:2d} 張  {first[:40]}")
        done += 1
        idx += 1
        if cutoff:
            ym = note_month(text)
            if ym and ym < cutoff:
                older.append(folder)
                if len(older) >= 2:  # 連續 2 則都比較早，才確定不是辨識錯字
                    for f in older:
                        shutil.rmtree(f, ignore_errors=True)
                    print(f"\n已經抓到 {cutoff[0]}/{cutoff[1]} 以前的記事，停止（最後這 {len(older)} 則比較早，沒有保留）。")
                    break
            else:
                older = []

    print(f"\n完成，這次抓了 {done} 則，存在 {out}")
    print("下一步：node tools/line-notes/import.mjs   （會產生預覽 preview.html）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
