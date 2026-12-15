// 把 LINE 記事本抓下來的房源（export 資料夾）整理好，先產生預覽，確認後再匯入豐找房後台。
//
//   node tools/line-notes/import.mjs                 只產生預覽 export/preview.html，不會上傳
//   node tools/line-notes/import.mjs --upload        上傳到網站（會問後台密碼）
//   node tools/line-notes/import.mjs --sync-photos   已上傳的物件，照片換成 photo-pick.json 挑好的（每間最多 10 張）
//   node tools/line-notes/import.mjs --take-down gone.json   清單裡的記事（已從記事本刪掉）網站上改成下架（--down-status，預設自租下）
//   node tools/line-notes/import.mjs --fix-place     已上傳的物件改用新的標題、位置（社區名稱／最近地標，不寫路名）、統一格式的介紹，後台地址補到幾號幾樓之幾，不會新增
//   node tools/line-notes/import.mjs --fix-equipment 已上傳的物件重新判斷附加設備（全勾＝591 設備全有，「除…」的沒有）和車位（類型、另租月費），不會新增
//   node tools/line-notes/import.mjs --fix-mgmt      管理費寫雙月繳／季繳／半年繳／年繳的，更新每月管理費和繳費方式，不會新增
//   node tools/line-notes/import.mjs --fix-notes fixed-notes.applied.json   清單裡的記事（重新核對過文字的）更新網站上的介紹、附加設備、內部備註和房東欄，不會新增
//   node tools/line-notes/import.mjs --fix-subsidy   記事寫「申請租補租金要加價」的，更新網站的租補加價（subsidyExtra）；寫「租補：不可」的拿掉介紹裡的「可申請租補」，不會新增
//   node tools/line-notes/import.mjs --fix-parking   照「車位待補.txt」裡 kaze 填好的類型、月費更新網站車位，不會新增
//                       （--fix-equipment 也會優先用這個檔案填好的車位，不會被截圖辨識錯字蓋回去）
//
// 選項：
//   --dir <資料夾>      抓下來的資料夾，預設 tools/line-notes/export
//   --site <網址>       預設 https://fenghouse.fengzhaofang.workers.dev
//   --status <狀態>     記事裡沒寫狀態時用哪個，預設「上架」
//                       （記事裡有「自租下／自住下／禁上各大平台／不合作／暫不行銷」就照寫的；有「已出租、已租出」算自租下）
//   --max-photos <數量> 每間最多上傳幾張照片，預設 10
//   --limit <數量>      這次最多匯入幾間（先小量試跑用）
//
// 可以重複執行：已匯入的記事會記在 import-state.json，不會重複新增；照片上傳到一半中斷，下次會接著傳。
// 解析規則和 LINE 小幫手共用 src/parse.js（注意事項只留在內部備註，不放上網站）。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { parseListingText, autoTitle } = await import(pathToFileURL(path.join(HERE, "../../src/parse.js")).href);
const { placeOf, floorInfo, matchLandmarks } = await import(pathToFileURL(path.join(HERE, "place.mjs")).href);
const { descriptionOf, isAutoDescription } = await import(pathToFileURL(path.join(HERE, "perks.mjs")).href);
const { equipmentOf } = await import(pathToFileURL(path.join(HERE, "equip.mjs")).href);
const { subsidyExtraOf } = await import(pathToFileURL(path.join(HERE, "subsidy.mjs")).href);
const { parkingOf } = await import(pathToFileURL(path.join(HERE, "parking.mjs")).href);

const STATUSES = ["上架", "自租下", "自住下", "禁上各大平台", "不合作", "暫不行銷"];
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const DIR = path.resolve(opt("--dir", path.join(HERE, "export")));
const SITE = opt("--site", "https://fenghouse.fengzhaofang.workers.dev").replace(/\/$/, "");
const STATUS = opt("--status", "上架");
const MAX_PHOTOS = Number(opt("--max-photos", 10));
const SYNC_PHOTOS = args.includes("--sync-photos");
const LIMIT = Number(opt("--limit", Infinity));
const UPLOAD = args.includes("--upload");
const FIX_PLACE = args.includes("--fix-place");
const FIX_EQUIPMENT = args.includes("--fix-equipment");
const FIX_PARKING = args.includes("--fix-parking");
const FIX_MGMT = args.includes("--fix-mgmt");
const FIX_SUBSIDY = args.includes("--fix-subsidy");
const FIX_NOTES = opt("--fix-notes", "");   // 清單檔（json 陣列或物件，key 是記事資料夾編號）：文字重新核對過的記事
const PARKING_TXT = path.resolve(opt("--parking-file", path.join(HERE, "..", "..", "車位待補.txt")));
const TAKE_DOWN = opt("--take-down", "");   // 清單檔（json 陣列，記事資料夾編號）：這些物件改成下架狀態
const TAKE_DOWN_STATUS = opt("--down-status", "自租下");
const STATE_FILE = path.join(DIR, "import-state.json");
// 挑過的照片：{ "0001": ["02.jpg", "05.jpg"], ... }。有列在裡面的記事只傳這些照片（空陣列＝不傳照片），
// 用來排除門牌、謄本、大樓外觀等不能公開的照片。沒有這個檔案就照舊傳前幾張。
const PICK_FILE = path.join(DIR, "photo-pick.json");
const PICK = fs.existsSync(PICK_FILE) ? JSON.parse(fs.readFileSync(PICK_FILE, "utf8")) : null;
// 每日檢查（daily_check.py）發現記事本上狀態改了、但還沒上傳的物件：{ "0028": "自租下", ... }
const OVERRIDE_FILE = path.join(DIR, "status-overrides.json");
const OVERRIDES = fs.existsSync(OVERRIDE_FILE) ? JSON.parse(fs.readFileSync(OVERRIDE_FILE, "utf8")) : {};

if (!STATUSES.includes(STATUS)) fail(`--status 必須是：${STATUSES.join("、")}`);
if (!fs.existsSync(DIR)) fail(`找不到資料夾 ${DIR}，請先執行 python tools/line-notes/scrape_line_notes.py 抓記事本`);

function fail(msg) { console.error(`\n✗ ${msg}\n`); process.exit(1); }
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- 讀取抓下來的記事 ----------
function loadNotes() {
  const notes = [];
  for (const name of fs.readdirSync(DIR).sort()) {
    const folder = path.join(DIR, name);
    const textFile = path.join(folder, "note.txt");
    if (!fs.statSync(folder).isDirectory() || !fs.existsSync(textFile)) continue;
    const text = fs.readFileSync(textFile, "utf8").replace(/^﻿/, "").trim();
    const meta = fs.existsSync(path.join(folder, "meta.json")) ? JSON.parse(fs.readFileSync(path.join(folder, "meta.json"), "utf8")) : {};
    const photoDir = path.join(folder, "photos");
    let files = fs.existsSync(photoDir) ? fs.readdirSync(photoDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort() : [];
    if (PICK && PICK[name]) {
      const pick = PICK[name].map((f) => f.replace(/\.[^.]+$/, "").toLowerCase());
      const stem = (f) => f.replace(/\.[^.]+$/, "").toLowerCase();
      files = files.filter((f) => pick.includes(stem(f))).sort((a, b) => pick.indexOf(stem(a)) - pick.indexOf(stem(b)));   // 照挑選的順序（第一張當封面）
    }
    const photos = files.map((f) => path.join(photoDir, f));
    const key = crypto.createHash("sha1").update(text.replace(/\s+/g, "")).digest("hex").slice(0, 16);
    const textImage = fs.existsSync(path.join(folder, "text.png")) ? `${name}/text.png` : "";
    notes.push({ folder: name, text, meta, photos, key, textImage });
  }
  return notes;
}

function looksLikeListing(fields) {
  return ["rent", "district", "layout", "address"].filter((k) => fields[k]).length >= 2;
}

function build(note) {
  const { fields, warnings } = parseListingText(note.text);
  const place = placeOf(note.text, fields);
  const data = {
    ...fields,
    title: titleOf(fields, note.text, place),
    address: fullAddressOf(note.text) || fields.address || "",   // 後台用完整地址（幾號幾樓之幾）；網站上不公開
    description: cleanDescription(descriptionOf(note.text, fields, matchLandmarks)),   // 統一格式：物件特色：A｜B｜C、生活機能、交通、坪數…
    community: place.community, location: place.location,   // 地址（address）只留在後台，網站上顯示 location
    ...floorInfo(note.text, fields),                        // 多層（1~4、2、3、5）寫在 floorText；樓層大於總樓層＝頂樓加蓋
    ...(parkingOf(note.text) || {}),                       // 車位類型和另租月費（認得截圖辨識的錯字）
    subsidyExtra: subsidyExtraOf(note.text, fields.rent, fields.mgmtFee) || "",    // 申請租補時租金要加多少（每月），租補試算用
    features: fields.features || [], pending: fields.pending || [], equipment: equipmentOf(note.text) ?? fields.equipment ?? [], includes: fields.includes || [],
    note: [fields.note, `【LINE 記事本搬移 ${note.meta.postedAt || ""} ${note.meta.author || ""}】\n${note.text}`.trim()].filter(Boolean).join("\n\n"),
    photos: [],
  };
  delete data.noFeatures;
  const problems = [];
  if (!data.rent) problems.push("沒有租金");
  else if (data.rent < 1000) problems.push(`租金讀成 ${data.rent}，看起來不對`);
  if (!data.district) problems.push("沒有行政區");
  if (!data.layout && !data.type) problems.push("沒有格局");
  const st = OVERRIDES[note.folder] ? { status: OVERRIDES[note.folder], statusWhy: "每日檢查：記事本上的狀態改了" } : statusOf(fields, note.text);
  return { data, warnings, problems, ...st };
}

// 介紹（description）會公開在網站上：帶看方式、聯絡人、電話、鑰匙／密碼、屋主房東、開發、東服、底價這類內部資訊一律拿掉
// （截圖辨識的記事常把「帶看方式:」等欄位漏判，整行跑進介紹裡）
const PRIVATE_LINE = /帶看|看屋方式|鑰匙|密碼|門禁|磁扣|感應扣|屋主|房東|代管|聯絡|電話|手機|有\s*[|lI1]?\s*ine|\bline\b|有[賴鱉瀨]|先生|小姐|太太|女士|開發\s*[:：]|東服|紅包|底價|同業|同行|0\d{1,2}[-\s)]?\d{3,4}[-\s]?\d{3,4}|09\d{2}[-\s]?\d{3}[-\s]?\d{3}|\d{9,11}/i;
function cleanDescription(desc) {
  return String(desc || "").split("\n").filter((l) => !PRIVATE_LINE.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// 後台地址：記事「地址：」那一行整行照抄（含門牌、樓層、之幾），只統一「臺中市」→「台中市」、多餘空白
// address 不在網站公開欄位裡（worker.js PUBLIC_FIELDS），只有後台看得到
function fullAddressOf(text) {
  const m = String(text).match(/^\s*地址\s*[:：]\s*(.+)$/m);
  return m ? normalizeAddress(m[1]) : "";
}
// 地址裡的「數字-數字」＝幾之幾號或幾樓之幾（kaze）：
//   630-1號 → 630之1號、113-5-1號 → 113之5之1號；3F-8、5樓-3 → 3樓之8；100號7-16 → 100號7樓之16
//   「1-5樓」是 1 到 5 樓（範圍），不動；巷弄的「6-16巷」不動；4F → 4樓
export function normalizeAddress(a) {
  let s = String(a).trim().replace(/^臺中/, "台中").replace(/\s{2,}/g, " ").replace(/[－–—]/g, "-");
  s = s.replace(/(\d+(?:\s*-\s*\d+)+)\s*號/g, (_, n) => n.split(/\s*-\s*/).join("之") + "號");
  s = s.replace(/(\d+)\s*[Ff樓]\s*-\s*(\d+)/g, "$1樓之$2");
  s = s.replace(/號\s*(\d+)\s*-\s*(\d+)(?!\s*\d)(?!\s*[樓Ff])/g, "號$1樓之$2");
  s = s.replace(/(\d+)\s*[Ff](?![A-Za-z])/g, "$1樓");
  // 「210巷12 12樓之2」「國光路111之5 5樓」漏了「號」
  s = s.replace(/([巷弄路街段])\s*(\d+(?:之\d+)*)\s+(\d+\s*樓)/g, "$1$2號$3");
  return s;
}

// 標題：記事裡明寫「標題：」而且不是地址就照用；其他用社區名稱／最近地標／優點（place.mjs）
const ADDRESSY = /\d+\s*號|[路街巷]\s*\d|[路街](?:[一二三四五六七八九十]+段)|[\u4e00-\u9fa5]{1,5}[路街](?:\s|$)/;
function titleOf(fields, text, place) {
  const explicit = /^\s*(?:標題|名稱|物件名稱)\s*[:：]/m.test(text) && fields.title && !ADDRESSY.test(fields.title);
  return explicit ? fields.title : place.title;
}
// 舊版匯入當時給的標題和位置（用來分辨後台有沒有被人手動改過）
function legacyOf(note) {
  const { fields } = parseListingText(note.text);
  return { title: fields.title || autoTitle(fields), address: fields.address || "" };
}

// 上架與否：記事裡有寫狀態就照寫的；寫「已租出」之類的算「自租下」；都沒寫就用 --status（預設上架）
function statusOf(fields, text) {
  // 第一、二行寫「不合作」＝屋主不合作，廣告要下架（內文裡的「不合作」是在講別的事，不算）
  const head = text.split("\n").filter((x) => x.trim()).slice(0, 2).join("");
  if (/不合作/.test(head) && !/今日物件/.test(head.split("不合作")[0])) return { status: "不合作", statusWhy: "記事開頭寫「不合作」" };
  // 「暫不行銷」也要下架（要在「禁上各大平台」的「不行銷」前面判斷）
  if (/暫不行銷/.test(text.replace(/\s/g, ""))) return { status: "暫不行銷", statusWhy: "記事裡有「暫不行銷」" };
  if (fields.status) return { status: fields.status, statusWhy: "記事有寫狀態" };
  const t = text.replace(/\s/g, "");
  for (const s of ["禁上各大平台", "自住下", "自租下"]) if (t.includes(s)) return { status: s, statusWhy: `記事裡有「${s}」` };
  const ban = t.match(/(?:🈲|禁)[\s止不發上行銷刊登]*[各更個]大平台|各大平台先不要?上|先不[行銷上發刊登]*各大平台|不(?:可以?|能)[上刊登發]*任何平台|🈲行銷|不行銷/);
  if (ban) return { status: "禁上各大平台", statusWhy: `記事裡有「${ban[0]}」` };
  const m = t.match(/已(?:經)?(?:出租|租出|租掉|成交|下架)|租掉了|已租(?!金)|簽約下|收定下|已收定/);
  if (m) return { status: "自租下", statusWhy: `記事裡有「${m[0]}」` };
  return { status: STATUS, statusWhy: "" };
}

// 同一間（同完整地址＋同標題＋同樓層＋同房號＋同租金）貼了好幾次時，只留最新的一則，其他則的照片併進來
// （例如同一棟分成兩則記事、各放不同房型的照片）
// 地址比對用：去掉空白、縣市，全形數字轉半形（「台中市南區忠明南路1108號」→「南區忠明南路1108號」）
// 「630-1號」和「630之1號」算同一個地址（LINE 小幫手照原文存「-」，匯入程式改成「之」）
function addrKey(s) {
  return normalizeAddress(String(s || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)))
    .replace(/\s|[，,。]/g, "").replace(/^(?:台|臺)中市/, "").replace(/臺/g, "台");
}

// 同一則記事被分成兩則貼（照片超過 LINE 一則的上限）、或重貼過：完整地址＋房號＋租金一樣就是同一間，
// 照片併到同一則，只上傳一次。辨識出來的其他文字（標題、樓層）可能有錯字，不拿來比。
function dedupe(items, state) {
  const groups = new Map();
  for (const it of items) {
    const room = (it.note.text.match(/房號[:：]\s*([^\n（(]*)/) || [])[1] || "";
    const addr = addrKey((it.note.text.match(/地址[:：]\s*([^\n]*)/) || [])[1] || it.data.address || "");
    const k = /\d+號/.test(addr) && it.data.rent
      ? `${addr}|${room.replace(/\s/g, "")}|${it.data.rent}`
      : `${addr}|${it.data.title}|${it.data.floor}|${room.trim()}|${it.data.rent}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    // 已經上傳過的那則優先留下（才不會又新增一間），其次留最新的
    const up = (it) => (state.notes[it.note.key]?.id ? 1 : 0);
    const keep = list.reduce((a, b) => (up(b) > up(a) || (up(b) === up(a) && String(b.data.listedAt || "") > String(a.data.listedAt || "")) ? b : a));
    for (const it of list) {
      if (it === keep) continue;
      it.duplicateOf = keep;
      keep.note.photos.push(...it.note.photos.filter((p) => !keep.note.photos.includes(p)));
    }
  }
  return items;
}

// ---------- 預覽 ----------
function writePreview(items, state) {
  const rows = items.map((it, i) => {
    const d = it.data;
    const done = state.notes[it.note.key];
    const tag = (it.skip ? `<b class="skip">略過：${esc(it.skip)}</b>` : done?.id ? `<b class="ok">已匯入 ${esc(done.id)}</b>` : "待匯入")
      + (it.skip ? "" : `<br>狀態：<b class="${it.status === "上架" ? "ok" : "bad"}">${esc(it.status)}</b>${it.statusWhy ? `<br><small>${esc(it.statusWhy)}</small>` : ""}`);
    const imgs = it.note.photos.slice(0, MAX_PHOTOS).map((p) => `<img src="${esc(path.relative(DIR, p).split(path.sep).join("/"))}" loading="lazy">`).join("");
    return `<tr class="${it.skip ? "dim" : ""}">
<td>${i + 1}<br><small>${esc(it.note.folder)}</small></td>
<td>${tag}<br><b>${esc(d.title)}</b><br>位置：${esc(`${d.city || "台中市"}${d.district || ""}${d.location ? `，${d.location}` : ""}`)}<br><small style="color:#888">地址（只在後台）：${esc(d.address)}</small><br>上架日 ${esc(d.listedAt || "")}</td>
<td>${d.rent ? `$${Number(d.rent).toLocaleString()}` : "<b class=bad>沒有租金</b>"}<br>管理費 ${d.mgmtFee === "" ? (d.includes?.includes("管理費") ? "含" : "—") : esc(d.mgmtFee)}<br>
${esc(d.layout || d.type || "")} ${d.sizePing ? esc(d.sizePing) + " 坪" : ""}<br>${d.floor ? `${esc(d.floor)}F / ${esc(d.totalFloors || "?")}F` : ""}</td>
<td>${d.parking ? `${esc(d.parking)}${d.parkingFee ? `，另租 $${esc(d.parkingFee)}` : "，含在租金"}` : "沒有車位"}</td>
<td>${esc((d.features || []).join("、"))}<br><small>設備：${esc((d.equipment || []).join("、")) || "—"}</small></td>
<td><pre>${esc(d.description || "")}</pre></td>
<td>${it.note.textImage ? `<img class=src src="${esc(it.note.textImage)}">` : ""}</td>
<td>${[...it.problems, ...it.warnings].map((w) => `<div class=bad>${esc(w)}</div>`).join("")}</td>
<td>${it.note.photos.length} 張${it.note.photos.length > MAX_PHOTOS ? `（只傳前 ${MAX_PHOTOS} 張）` : ""}<div class=imgs>${imgs}</div></td>
<td><details><summary>原文</summary><pre>${esc(it.note.text)}</pre></details></td></tr>`;
  }).join("\n");
  const ok = items.filter((x) => !x.skip).length;
  const html = `<!doctype html><meta charset="utf-8"><title>LINE 記事本搬移預覽</title>
<style>body{font:14px system-ui,"Microsoft JhengHei",sans-serif;margin:16px;color:#222}table{border-collapse:collapse;width:100%}
td{border-top:1px solid #ddd;padding:8px;vertical-align:top}pre{white-space:pre-wrap;margin:0;font:12px/1.5 inherit;max-width:320px}
.imgs{display:flex;flex-wrap:wrap;gap:4px;max-width:260px}.imgs img{width:60px;height:60px;object-fit:cover;border-radius:4px}
.src{width:220px;border:1px solid #ccc}.bad{color:#b3261e}.ok{color:#1b6e3a}.skip{color:#888}.dim{opacity:.55}small{color:#777}</style>
<h1>LINE 記事本搬移預覽</h1>
<p>共 ${items.length} 則記事，會匯入 ${ok} 間（${items.filter((x) => !x.skip && x.status === "上架").length} 間上架，其他依記事內容設為下架狀態）。紅字是需要補的資料，匯入後也可以在後台或用 LINE 小幫手修改。</p>
<table>${rows}</table>`;
  fs.writeFileSync(path.join(DIR, "preview.html"), html);
}

// ---------- 上傳 ----------
async function askPassword() {
  if (process.env.FENGHOUSE_PASSWORD) return process.env.FENGHOUSE_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes("後台密碼")) rl.output.write(s); };
  const pw = await new Promise((r) => rl.question("請輸入豐找房後台密碼：", r));
  rl.close();
  process.stdout.write("\n");
  return pw.trim();
}

async function login() {
  const res = await fetch(`${SITE}/api/admin/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: await askPassword() }),
  });
  if (!res.ok) fail(`登入失敗：${(await res.json().catch(() => ({}))).error || res.status}`);
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
  if (!cookie.startsWith("fzf_admin=")) fail("登入後沒有拿到登入憑證");
  return cookie;
}

async function api(cookie, method, p, body, type = "application/json") {
  const res = await fetch(`${SITE}/api/admin/${p}`, {
    // x-fz-bulk：批次匯入，網站不要因為這些物件上架就逐筆推 LINE 通知（省 LINE 額度）
    method, headers: { cookie, "content-type": type, "x-fz-bulk": "1" }, body: type === "application/json" && body ? JSON.stringify(body) : body,
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || out.detail || `HTTP ${res.status}`), { status: res.status, detail: out.detail });
  return out;
}

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

async function upload(items, state) {
  const cookie = await login();
  const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
  let created = 0, photos = 0;
  // 網站上已經有的物件（例如先用 LINE 小幫手建好的）：完整地址＋租金一樣就當成同一間，不再新增
  const claimed = new Set(Object.values(state.notes).map((n) => n.id).filter(Boolean));
  const onSite = new Map();
  const siteAll = (await api(cookie, "GET", "listings")).listings;
  for (const l of siteAll) {
    const a = addrKey(l.address);
    if (/\d+號/.test(a) && l.rent) onSite.set(`${a}|${l.rent}`, l);
  }
  // 後台手動建的常常地址只寫到「號」或只寫到路（樓層另外填）：門牌＋樓層＋租金一樣也算同一間；
  // 只寫到路的，還要總樓層、格局都一樣
  const houseNo = (a) => (a.match(/^.*?\d+(?:之\d+)?號/) || [""])[0];
  const sameAsSite = (d) => {
    const a = addrKey(d.address);
    if (!d.rent || !d.floor) return null;
    return siteAll.find((l) => {
      if (String(l.rent) !== String(d.rent) || String(l.floor || "") !== String(d.floor)) return false;
      const b = addrKey(l.address);
      if (!b) return false;
      if (houseNo(b)) return b === houseNo(b) && houseNo(b) === houseNo(a);   // 網站上的地址只寫到「號」才用樓層比
      return a.startsWith(b) && String(l.totalFloors || "") === String(d.totalFloors || "") && (l.layout || "") === (d.layout || "");
    }) || null;
  };
  for (const it of items) {
    if (it.skip) continue;
    if (created >= LIMIT) break;
    const st = (state.notes[it.note.key] ||= { folder: it.note.folder, photos: [] });
    const same = !st.id && (onSite.get(`${addrKey(it.data.address)}|${it.data.rent}`) || sameAsSite(it.data));
    if (same && !claimed.has(same.id)) {
      st.id = same.id;
      claimed.add(same.id);
      if ((same.photos || []).length) st.photosSaved = true;   // 網站上已經有照片就不再加
      saveState();
      console.log(`＝ ${it.note.folder} 網站上已經有這間（${same.id} ${same.title}），不再新增`);
    }
    if (!st.id) {
      const res = await api(cookie, "POST", "listings", { ...it.data, status: it.status });
      st.id = res.listing.id;
      saveState();
      created++;
      console.log(`✓ ${st.id}  ${it.data.title}`);
    }
    // 已經上傳過照片的物件不在這裡加照片（要換照片請用 --sync-photos，才不會重複）
    if (st.photosSaved) continue;
    const want = it.note.photos.slice(0, MAX_PHOTOS);
    st.files ||= {};
    for (const file of want.slice(st.photos.length)) {
      const buf = fs.readFileSync(file);
      if (buf.length > 5 * 1024 * 1024) { console.log(`  ⚠ ${path.basename(file)} 超過 5 MB，略過`); st.photos.push(null); continue; }
      try {
        const res = await api(cookie, "POST", "photos", buf, MIME[path.extname(file).toLowerCase()] || "image/jpeg");
        st.photos.push(res.url);
        st.files[path.basename(file)] = res.url;
        photos++;
        saveState();
      } catch (err) {
        saveState();
        console.log(`\n✗ 照片上傳失敗：${err.message}${err.detail ? `（${err.detail}）` : ""}`);
        console.log("  Cloudflare 免費方案每天最多存 1,000 張照片（台灣時間早上 8 點重置）。");
        console.log("  已經傳好的都記下來了，明天再執行一次同樣的指令，會從這裡接著傳。");
        return report(created, photos);
      }
    }
    // 照片網址寫回物件
    const current = (await api(cookie, "GET", "listings")).listings.find((l) => l.id === st.id);
    if (current) {
      const urls = [...new Set([...(current.photos || []), ...st.photos.filter(Boolean)])];
      await api(cookie, "PUT", `listings/${st.id}`, { ...current, photos: urls, status: current.status });
      st.photosSaved = true;
      st.synced = want.map((f) => path.basename(f)).join(",");
      saveState();
      console.log(`  📷 ${st.id} ${urls.length} 張照片`);
    }
  }
  report(created, photos);
}

// 記事本裡已經刪掉的記事：網站上的物件改成下架（預設「自租下」，網站不顯示），其他資料不動
async function takeDown(state) {
  if (!STATUSES.includes(TAKE_DOWN_STATUS) || TAKE_DOWN_STATUS === "上架") fail(`--down-status 必須是：${STATUSES.filter((x) => x !== "上架").join("、")}`);
  const list = new Set(JSON.parse(fs.readFileSync(path.resolve(DIR, TAKE_DOWN), "utf8")).map((x) => String(x).padStart(4, "0")));
  const cookie = await login();
  const byId = new Map((await api(cookie, "GET", "listings")).listings.map((l) => [l.id, l]));
  let n = 0;
  for (const st of Object.values(state.notes)) {
    if (!list.has(st.folder) || !st.id) continue;
    const cur = byId.get(st.id);
    if (!cur) { console.log(`– ${st.folder} ${st.id} 網站上找不到`); continue; }
    if (cur.status !== "上架") { console.log(`– ${st.folder} ${st.id} 本來就是「${cur.status}」`); continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...cur, status: TAKE_DOWN_STATUS });
    n++;
    console.log(`⬇ ${st.folder} ${st.id} ${cur.title} → ${TAKE_DOWN_STATUS}`);
  }
  console.log(`\n下架了 ${n} 間。\n`);
}

// 已上傳的物件：照片換成 photo-pick.json 挑好的那幾張（照挑選順序，最多 --max-photos 張）。
// 網站會自動刪掉不再使用的舊照片。每間換好會記在 import-state.json，中斷了再跑一次會接著做。
async function syncPhotos(items, state) {
  const cookie = await login();
  const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
  const all = (await api(cookie, "GET", "listings")).listings;
  const byId = new Map(all.map((l) => [l.id, l]));
  const done = new Set();
  let changed = 0, uploaded = 0, skipped = 0;
  for (const it of items) {
    const st = state.notes[it.note.key];
    if (!st?.id || done.has(st.id) || !PICK || !PICK[it.note.folder]?.length) continue;
    done.add(st.id);
    const want = it.note.photos.slice(0, MAX_PHOTOS);
    const sig = want.map((f) => path.basename(f)).join(",");
    if (st.synced === sig) { skipped++; continue; }
    const cur = byId.get(st.id);
    if (!cur) continue;
    st.files ||= {};
    const todo = want.filter((f) => !st.files[path.basename(f)]);
    for (let i = 0; i < todo.length; i += 4) {   // 一次傳 4 張
      await Promise.all(todo.slice(i, i + 4).map(async (file) => {
        const buf = fs.readFileSync(file);
        if (buf.length > 5 * 1024 * 1024) { console.log(`  ⚠ ${it.note.folder}/${path.basename(file)} 超過 5 MB，略過`); return; }
        const res = await api(cookie, "POST", "photos", buf, MIME[path.extname(file).toLowerCase()] || "image/jpeg");
        st.files[path.basename(file)] = res.url;
        uploaded++;
      }));
      saveState();
    }
    const urls = want.map((f) => st.files[path.basename(f)]).filter(Boolean);
    await api(cookie, "PUT", `listings/${st.id}`, { ...cur, photos: urls, status: cur.status });
    st.photos = urls; st.photosSaved = true; st.synced = sig;
    saveState();
    changed++;
    console.log(`📷 ${st.id}  ${it.data.title}：${urls.length} 張`);
  }
  console.log(`\n換好 ${changed} 間（上傳 ${uploaded} 張），${skipped} 間之前已經換過。到網站看看：${SITE}\n`);
}

// 已上傳的物件：把標題、社區名稱、「位置」和樓層（多層、頂加）改成新規則，介紹裡的帶看方式、電話等內部資訊拿掉（不新增、不動地址、照片和狀態）。
// 後台被人手動改過的標題（和當初匯入的不一樣，也不像地址）不會蓋掉，只列出來。
async function fixPlace(items, state) {
  const cookie = await login();
  const all = (await api(cookie, "GET", "listings")).listings;
  const byId = new Map(all.map((l) => [l.id, l]));
  let changed = 0, same = 0, missing = 0;
  const keptList = [];
  const done = new Set();
  for (const it of items) {
    const st = state.notes[it.note.key];
    if (!st?.id || done.has(st.id)) continue;
    done.add(st.id);
    const cur = byId.get(st.id);
    if (!cur) { missing++; continue; }
    const old = legacyOf(it.note);
    // 介紹：之前自動產生的就換成統一格式；後台有人手動改過的不動
    const auto = isAutoDescription(cur.description, it.note.text);
    const next = { ...cur, community: it.data.community, location: it.data.location, description: auto ? it.data.description : cleanDescription(cur.description), ...floorInfo(it.note.text, parseListingText(it.note.text).fields) };
    if (!auto && cur.description !== it.data.description) keptList.push(`${st.id} 介紹（後台改過，沒換成統一格式）`);
    // 地址：之前匯入時只到路名的，換成記事上的完整地址；後台手動改過的不動
    const legacyAddr = String(old.address || "").replace(/\s/g, "");
    const curAddr = String(cur.address || "").replace(/\s/g, "");
    if (it.data.address && curAddr !== it.data.address.replace(/\s/g, "")) {
      if (!curAddr || curAddr === legacyAddr || it.data.address.replace(/\s/g, "").startsWith(curAddr) || normalizeAddress(cur.address).replace(/\s/g, "") === it.data.address.replace(/\s/g, "")) next.address = it.data.address;
      else keptList.push(`${st.id} 地址「${cur.address}」（後台改過，沒動；記事上是「${it.data.address}」）`);
    }
    const t = cur.title || "";
    if (t !== it.data.title) {
      if (t === old.title || ADDRESSY.test(t) || !t) next.title = it.data.title;
      else keptList.push(`${st.id} 標題「${t}」（後台改過，沒動；建議改成「${it.data.title}」）`);
    }
    if (!auto && next.description !== (cur.description || "")) console.log(`  🔒 ${st.id} 介紹拿掉內部資訊：${(cur.description || "").split("\n").filter((l) => PRIVATE_LINE.test(l)).length} 行`);
    if (["title", "address", "community", "location", "floor", "totalFloors", "floorText", "rooftop", "description"].every((k) => (next[k] ?? "") === (cur[k] ?? ""))) { same++; continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...next, status: cur.status });
    changed++;
    const floorTxt = next.floorText || next.floor ? `　｜　樓層：${next.floorText || next.floor}／${next.totalFloors || "?"}${next.rooftop ? "（頂加）" : ""}` : "";
    console.log(`✓ ${st.id}  ${next.title}　｜　位置：${next.district || ""}${next.location ? `，${next.location}` : ""}${floorTxt}`);
  }
  if (keptList.length) console.log(`\n後台手動改過、這次沒動的：\n  ${keptList.join("\n  ")}`);
  console.log(`\n改了 ${changed} 間，${same} 間本來就對${missing ? `，${missing} 間網站上找不到（可能已刪除）` : ""}。到網站看看：${SITE}\n`);
}

// 「車位待補.txt」：每間一段「A760@0713　標題」…「類型：機械式中層」「月費：2000（記事寫的…）」。
// 回傳 Map(物件編號 → { parking, parkingFee })；類型沒填（＿＿）的不算。
const PARKING_NAMES = { "平面式": "平面式", "平面": "平面式", "機械式上層": "機械式上層", "上層": "機械式上層", "機械式中層": "機械式中層", "中層": "機械式中層",
  "機械式下層": "機械式下層", "下層": "機械式下層", "機械式平移": "機械式平移", "平移": "機械式平移", "沒有車位": "", "沒有": "", "無": "" };
function parkingList() {
  const out = new Map();
  if (!fs.existsSync(PARKING_TXT)) return out;
  const text = fs.readFileSync(PARKING_TXT, "utf8").replace(/^﻿/, "");
  let id = null, type = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = line.match(/^(A\d+)@\d+/);
    if (head) { id = head[1]; type = null; continue; }
    if (!id) continue;
    const t = line.match(/^類型\s*[:：]\s*(.*)$/);
    if (t) {
      const v = t[1].replace(/[＿_\s]/g, "");
      type = !v ? null : v in PARKING_NAMES ? PARKING_NAMES[v] : undefined;
      if (type === undefined) { console.log(`⚠ 車位待補.txt：${id} 的類型「${t[1].trim()}」看不懂，先跳過`); id = null; }
      continue;
    }
    const f = line.match(/^月費\s*[:：]\s*(.*)$/);
    if (f && type != null) {
      const m = f[1].replace(/,/g, "").match(/^\D{0,2}(\d+)/);
      out.set(id, { parking: type, parkingFee: type && m ? Number(m[1]) : "" });
      id = null;
    }
  }
  return out;
}

const park = (p, f) => (p ? `${p}${Number(f) > 0 ? `，另租 ${f}/月` : "，含租金"}` : "沒有車位");

// 已上傳的物件：照「車位待補.txt」填好的車位類型、月費更新，其他欄位不動。
async function fixParking() {
  const list = parkingList();
  if (!list.size) fail(`${PARKING_TXT} 裡沒有填好的車位（「類型：」後面要填 平面式／機械式上層／機械式中層／機械式下層／機械式平移／沒有車位）`);
  const cookie = await login();
  const byId = new Map((await api(cookie, "GET", "listings")).listings.map((l) => [l.id, l]));
  let changed = 0, same = 0, missing = 0;
  for (const [id, pk] of list) {
    const cur = byId.get(id);
    if (!cur) { missing++; console.log(`？ ${id} 網站上找不到`); continue; }
    if (pk.parking === (cur.parking || "") && String(pk.parkingFee || "") === String(cur.parkingFee || "")) { same++; continue; }
    await api(cookie, "PUT", `listings/${id}`, { ...cur, parking: pk.parking, parkingFee: pk.parkingFee, status: cur.status });
    changed++;
    console.log(`🚗 ${id}  ${cur.title}：${park(cur.parking, cur.parkingFee)} → ${park(pk.parking, pk.parkingFee)}`);
  }
  console.log(`\n車位待補.txt 填好 ${list.size} 間：改了 ${changed} 間，${same} 間本來就對${missing ? `，${missing} 間網站上找不到` : ""}。到網站看看：${SITE}\n`);
}

// 已上傳的物件：管理費有寫雙月繳／季繳／半年繳／年繳的，更新每月管理費和繳費方式（mgmtFee、mgmtPeriod），其他欄位不動。
async function fixMgmt(items, state) {
  const cookie = await login();
  const byId = new Map((await api(cookie, "GET", "listings")).listings.map((l) => [l.id, l]));
  let changed = 0, same = 0;
  const done = new Set();
  const show = (f, p) => (f ? `${f}/月${p ? `（${p}）` : ""}` : "（無）");
  for (const it of items) {
    const st = state.notes[it.note.key];
    if (!st?.id || done.has(st.id)) continue;
    done.add(st.id);
    const cur = byId.get(st.id);
    if (!cur) continue;
    const f = parseListingText(it.note.text).fields;
    let period = f.mgmtPeriod || "";
    const line = (it.note.text.match(/^[^\n]*管理費[^\n]*/m) || [""])[0];
    if (/前\s*(?:半年|\d+\s*個月)\s*不用繳/.test(line) && !/雙月|兩個月|季|三個月|年繳/.test(line)) period = "";   // 「前半年不用繳」不是半年繳
    if (!period || f.mgmtFee === "" || f.mgmtFee == null) continue;
    if (String(cur.mgmtFee || "") === String(f.mgmtFee) && (cur.mgmtPeriod || "") === period) { same++; continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...cur, mgmtFee: f.mgmtFee, mgmtPeriod: period, status: cur.status });
    changed++;
    console.log(`🧾 ${st.id}  ${cur.title}：管理費 ${show(cur.mgmtFee, cur.mgmtPeriod)} → ${show(f.mgmtFee, period)}`);
  }
  console.log(`\n管理費不是月繳的：改了 ${changed} 間，${same} 間本來就對。到網站看看：${SITE}\n`);
}

// 已上傳的物件：附加設備照記事重新判斷（全勾＝591 的設備全都有，「除…」寫到的沒有），車位類型和另租月費也重新判斷。其他欄位不動。
async function fixEquipment(items, state) {
  const cookie = await login();
  const all = (await api(cookie, "GET", "listings")).listings;
  const byId = new Map(all.map((l) => [l.id, l]));
  let changed = 0, same = 0, unknown = 0;
  const done = new Set();
  const manual = parkingList();   // kaze 在車位待補.txt 填好的，優先
  for (const it of items) {
    const st = state.notes[it.note.key];
    if (!st?.id || done.has(st.id)) continue;
    done.add(st.id);
    const cur = byId.get(st.id);
    if (!cur) continue;
    const eq = equipmentOf(it.note.text);
    const pk = manual.get(st.id) || parkingOf(it.note.text);
    if (eq === null && pk === null) { unknown++; continue; }     // 記事沒寫、或寫待確認：不動
    const next = { ...cur };
    const msg = [];
    const before = cur.equipment || [];
    if (eq !== null && !(eq.length === before.length && eq.every((x) => before.includes(x)))) {
      next.equipment = eq;
      msg.push(`設備 ${before.join("、") || "（無）"} → ${eq.join("、") || "（無）"}`);
    }
    if (pk !== null && (pk.parking !== (cur.parking || "") || String(pk.parkingFee || "") !== String(cur.parkingFee || ""))) {
      next.parking = pk.parking; next.parkingFee = pk.parkingFee;
      msg.push(`車位 ${park(cur.parking, cur.parkingFee)} → ${park(pk.parking, pk.parkingFee)}`);
    }
    if (!msg.length) { same++; continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...next, status: cur.status });
    changed++;
    console.log(`🔧 ${st.id}  ${cur.title}：${msg.join("；")}`);
  }
  console.log(`\n改了 ${changed} 間，${same} 間本來就對，${unknown} 間記事沒寫設備和車位、或待確認（沒動）。到網站看看：${SITE}\n`);
}

// 重新核對過文字的記事（fixed-notes.json 套用後）：網站上的介紹、附加設備、內部備註（記事原文）和房東欄換成新的文字。
// 介紹後台有人手動改過的不動；內部備註只換「【LINE 記事本搬移…】」那段，前面有人手動加的保留。標題、地址、照片、狀態都不動。
async function fixNotes(items, state) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(DIR, FIX_NOTES), "utf8"));
  const want = new Set((Array.isArray(raw) ? raw : Object.keys(raw)).map((x) => String(x).padStart(4, "0")));
  const cookie = await login();
  const byId = new Map((await api(cookie, "GET", "listings")).listings.map((l) => [l.id, l]));
  const MARK = "【LINE 記事本搬移";
  const digits = (s) => String(s || "").replace(/\D/g, "");
  let changed = 0, same = 0;
  for (const it of items) {
    if (!want.has(it.note.folder)) continue;
    const st = state.notes[it.note.key];
    const cur = st?.id && byId.get(st.id);
    if (!cur) { console.log(`？ ${it.note.folder} 網站上找不到（還沒上傳或已刪除）`); continue; }
    const next = { ...cur };
    const msg = [];
    if (isAutoDescription(cur.description, it.note.text) && it.data.description !== (cur.description || "")) { next.description = it.data.description; msg.push("介紹"); }
    else if (!isAutoDescription(cur.description, it.note.text)) msg.push("（介紹後台改過，沒動）");
    const eq = equipmentOf(it.note.text);
    const before = cur.equipment || [];
    if (eq !== null && !(eq.length === before.length && eq.every((x) => before.includes(x)))) { next.equipment = eq; msg.push(`設備 ${before.join("、") || "（無）"} → ${eq.join("、") || "（無）"}`); }
    const block = it.data.note.slice(it.data.note.indexOf(MARK));
    const at = String(cur.note || "").indexOf(MARK);
    if (at >= 0 && cur.note.slice(at) !== block) { next.note = cur.note.slice(0, at) + block; msg.push("內部備註"); }
    else if (at < 0) msg.push("（內部備註後台改過，沒動）");
    if (it.data.landlord && it.data.landlord !== (cur.landlord || "") && (!cur.landlord || digits(cur.landlord) === digits(it.data.landlord))) { next.landlord = it.data.landlord; msg.push("房東欄"); }
    if (!msg.some((m) => !m.startsWith("（"))) { same++; continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...next, status: cur.status });
    changed++;
    console.log(`📝 ${st.id}  ${cur.title}：${msg.join("；")}`);
  }
  console.log(`\\n改了 ${changed} 間，${same} 間本來就對。到後台看看：${SITE}/admin.html\\n`);
}

// 已上傳的物件：記事寫申請租補要加租金的，填網站的「租補加價」（subsidyExtra，每月元，租補試算會加上去）；
// 記事寫「租補：不可」但介紹還有「可申請租補」的（優點清單寫了舊的「可租補」），介紹拿掉它。其他欄位不動。
async function fixSubsidy(items, state) {
  const cookie = await login();
  const byId = new Map((await api(cookie, "GET", "listings")).listings.map((l) => [l.id, l]));
  let changed = 0, same = 0;
  const done = new Set();
  for (const it of items) {
    const st = state.notes[it.note.key];
    if (!st?.id || done.has(st.id)) continue;
    done.add(st.id);
    const cur = byId.get(st.id);
    if (!cur) continue;
    const next = { ...cur };
    const msg = [];
    const extra = subsidyExtraOf(it.note.text, cur.rent, cur.mgmtFee);
    if (extra !== null && String(extra || "") !== String(cur.subsidyExtra || "")) {
      next.subsidyExtra = extra || "";
      msg.push(`租補加價 ${cur.subsidyExtra ? `${cur.subsidyExtra}/月` : "（無）"} → ${extra ? `${extra}/月` : "（無，雙租補才加）"}（租金 ${cur.rent}）`);
    }
    if (/可申請租補/.test(cur.description || "") && !/可申請租補/.test(it.data.description) && !(cur.features || []).includes("可申請租補") && isAutoDescription(cur.description, it.note.text)) {
      next.description = String(cur.description).replace(/｜可申請租補|可申請租補｜|物件特色：可申請租補\n?/g, "");
      msg.push("介紹拿掉「可申請租補」（記事寫租補不可）");
    }
    if (!msg.length) { same++; continue; }
    await api(cookie, "PUT", `listings/${st.id}`, { ...next, status: cur.status });
    changed++;
    console.log(`💰 ${st.id}  ${cur.title}：${msg.join("；")}`);
  }
  console.log(`\n改了 ${changed} 間，${same} 間本來就對。到網站看看：${SITE}\n`);
}

function report(created, photos) {
  console.log(`\n這次新增 ${created} 間、上傳 ${photos} 張照片。到後台看看：${SITE}/admin.html\n`);
}

// ---------- 主程式 ----------
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : { notes: {} };
const notes = loadNotes();
// 記事文字改過（fixed-notes.json 核對後寫回 note.txt）時 key 會變：照資料夾編號接回原本上傳的紀錄，才不會被當成新物件、或更新時找不到
{
  const keys = new Set(notes.map((n) => n.key));
  const byFolder = new Map(Object.entries(state.notes).filter(([, v]) => v.folder && v.id).map(([k, v]) => [v.folder, k]));
  let rekeyed = 0;
  for (const n of notes) {
    const old = byFolder.get(n.folder);
    if (state.notes[n.key] || !old || keys.has(old)) continue;
    state.notes[n.key] = state.notes[old];
    delete state.notes[old];
    rekeyed++;
  }
  if (rekeyed) { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); console.log(`文字核對過的記事 ${rekeyed} 則，已接回原本上傳的物件。`); }
}
if (!notes.length) fail(`${DIR} 裡沒有記事（每則記事應該是一個資料夾，裡面有 note.txt）`);
const items = dedupe(notes.map((note) => ({ note, ...build(note) })), state);
for (const it of items) {
  if (!looksLikeListing(it.data)) it.skip = "看起來不是房源";
  else if (it.duplicateOf) it.skip = `和 ${it.duplicateOf.note.folder} 是同一間，照片已併到那一則`;
}
writePreview(items, state);
const ready = items.filter((x) => !x.skip);
console.log(`讀到 ${notes.length} 則記事，可匯入 ${ready.length} 間，${ready.filter((x) => x.problems.length).length} 間缺資料。`);
console.log(`預覽：${path.join(DIR, "preview.html")}`);
if (TAKE_DOWN) await takeDown(state);
else if (FIX_PLACE) await fixPlace(items, state);
else if (FIX_EQUIPMENT) await fixEquipment(items, state);
else if (FIX_PARKING) await fixParking();
else if (FIX_MGMT) await fixMgmt(items, state);
else if (FIX_NOTES) await fixNotes(items, state);
else if (FIX_SUBSIDY) await fixSubsidy(items, state);
else if (SYNC_PHOTOS) await syncPhotos(items, state);
else if (UPLOAD) await upload(items, state);
else console.log("確認預覽沒問題後，加上 --upload 再執行一次就會匯入。");
