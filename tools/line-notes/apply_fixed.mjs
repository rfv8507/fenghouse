// 把核對過的記事文字（export/fixed-notes.json）寫回 export/NNNN/note.txt。
// 原本的 note.txt 會先另存成 note.orig.txt；套用完把 json 改名，避免下次又蓋掉你手動改過的內容。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "export");
const src = path.join(DIR, "fixed-notes.json");
if (!fs.existsSync(src)) process.exit(0);
const fixed = JSON.parse(fs.readFileSync(src, "utf8"));
let n = 0;
for (const [id, text] of Object.entries(fixed)) {
  const folder = path.join(DIR, id);
  if (!/^\d{4}$/.test(id) || !fs.existsSync(folder)) continue;
  const file = path.join(folder, "note.txt");
  const orig = path.join(folder, "note.orig.txt");
  if (fs.existsSync(file) && !fs.existsSync(orig)) fs.copyFileSync(file, orig);
  fs.writeFileSync(file, text, "utf8");
  n++;
}
fs.renameSync(src, path.join(DIR, "fixed-notes.applied.json"));
console.log(`已套用核對過的記事文字：${n} 則`);
