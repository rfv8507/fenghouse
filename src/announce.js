// 群組公告 → 更新網站物件
// 公告例如：
//   @All 資訊更新
//   地址：台中市烏日區高鐵三路50號7樓之2
//   更新：租金28000👉26500
// 種類：自租下、自住下、不合作 → 同名狀態；釋出、可以行銷 → 上架；不能行銷 → 暫不行銷；資訊更新 → 改欄位，不動狀態。
// 用地址（去掉縣市、行政區後）對到物件；對不到、對到多間、看不懂的回 confirm，不自己改。
// 狀態只在「上架那一邊 ↔ 下架那一邊」翻轉時才寫；手動設的收定、簽約、收斡旋、沒定在同一邊時保留。
// 同一則公告重送（LINE 小幫手轉傳、每日檢查都送）不會重複套用：用內容的雜湊記住 30 天。
import { parseListingText, parseMgmt, addressKey, tidyAddress, isOnMarket, STATUSES } from "./parse.js";
import { stGet, stPut } from "./line.js";

const KINDS = [
  ["不能行銷", "暫不行銷"], ["暫不行銷", "暫不行銷"], ["可以行銷", "上架"], ["釋出", "上架"],
  ["自租下", "自租下"], ["自住下", "自住下"], ["不合作", "不合作"], ["資訊更新", null],
];
const KEEP = ["收定", "簽約", "收斡旋", "沒定"];
const ARROW = /👉|➡️?|→|->|=>|⇒|改成|改為|調整為|調為|變成/;
const LABELS = { 租金: "租金", 月租: "租金", 管理費: "管理費", 車位: "車位", 車位費: "車位費", 寵物: "寵物", 格局: "格局", 坪數: "坪數", 樓層: "樓層", 押金: null };
const DONE_TTL = 30 * 86400;

export function isAnnouncement(text) {
  const t = String(text || "");
  const first = t.split("\n")[0];
  return /^\s*@\s*all\b/i.test(t) || (KINDS.some(([k]) => first.includes(k)) && /地址\s*[:：]/.test(t));
}

// 把公告拆成 { kind, status, addresses[], edits: "欄位：值" 文字, unknown[] }
export function parseAnnouncement(text) {
  const t = String(text || "").replace(/\r/g, "");
  const lines = t.split("\n").map((x) => x.trim()).filter(Boolean);
  const head = lines.slice(0, 2).join(" ");
  const hit = KINDS.find(([k]) => head.includes(k)) || KINDS.find(([k]) => t.includes(k));
  const addresses = [];
  const edits = [], unknown = [];
  for (const line of lines) {
    const am = line.match(/^地址\s*[:：]\s*(.+)$/);
    if (am) { addresses.push(tidyAddress(am[1])); continue; }
    const um = line.match(/^(?:更新|修改|異動|變更)\s*[:：]?\s*(.+)$/);
    const body = um ? um[1] : ((ARROW.test(line) || /^(租金|月租|管理費|車位費?|寵物|格局|坪數|樓層)\s*[:：]/.test(line)) && !/^@/.test(line) ? line : "");
    if (!body) continue;
    for (const seg of body.split(/[、，,；;]\s*/).filter(Boolean)) {
      const label = Object.keys(LABELS).find((k) => seg.startsWith(k));
      if (!label || !LABELS[label]) { unknown.push(seg); continue; }
      const parts = seg.slice(label.length).split(ARROW);
      const value = parts[parts.length - 1].replace(/^\s*[:：]\s*/, "").trim();
      if (!value) { unknown.push(seg); continue; }
      edits.push(`${LABELS[label]}：${value}`);
    }
  }
  if (!addresses.length) {
    const a = parseListingText(t).fields.address;
    if (a && /\d+\s*號/.test(a)) addresses.push(tidyAddress(a));
  }
  return { kind: hit ? hit[0] : (edits.length ? "資訊更新" : ""), status: hit ? hit[1] : null, addresses, edits, unknown };
}

async function hashOf(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text).replace(/\s+/g, "")));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 主程式：回 { ok, kind, results:[{ action:"status"|"update"|"skip"|"confirm", id, before, after, why }] }
export async function applyAnnouncement(env, core, text, { at = "", dryRun = false, applyEdit } = {}) {
  const key = `ann:${await hashOf(text)}`;
  const done = await stGet(env, key);
  if (done) {
    const prev = JSON.parse(done);
    return { ok: true, duplicate: true, kind: prev.kind, results: prev.results.map((r) => ({ ...r, action: "skip", why: `這則公告 ${prev.at || "之前"} 已經處理過` })) };
  }
  const a = parseAnnouncement(text);
  const results = [];
  if (!a.kind) results.push({ action: "confirm", why: "看不出是哪一種公告（自租下、自住下、釋出、資訊更新、不合作、可以行銷、不能行銷）" });
  else if (!a.addresses.length) results.push({ action: "confirm", why: "公告裡找不到地址" });
  else {
    const all = await core.readAll(env);
    for (const addr of a.addresses) {
      const k = addressKey(addr);
      const found = k.length >= 5 ? all.filter((l) => l.address && addressKey(l.address) === k) : [];
      if (!found.length) { results.push({ action: "confirm", address: addr, why: "網站上找不到這個地址的物件" }); continue; }
      if (found.length > 1) { results.push({ action: "confirm", address: addr, ids: found.map((l) => l.id), why: `這個地址對到 ${found.length} 間：${found.map((l) => l.id).join("、")}` }); continue; }
      const l = found[0];
      const stamp = `【群組公告${at ? " " + at : ""}】${text.replace(/\s*\n\s*/g, " / ").slice(0, 300)}`;
      if (a.status) {
        const cur = l.status;
        if (cur === a.status) { results.push({ action: "skip", id: l.id, before: cur, after: cur, why: `已經是「${cur}」` }); continue; }
        if (isOnMarket(cur) === isOnMarket(a.status) && KEEP.includes(cur)) {
          results.push({ action: "skip", id: l.id, before: cur, after: cur, why: `目前是手動設的「${cur}」，公告「${a.kind}」不改它` }); continue;
        }
        if (!STATUSES.includes(a.status)) { results.push({ action: "confirm", id: l.id, why: `狀態「${a.status}」不在清單中` }); continue; }
        if (!dryRun) await core.save(env, l.id, { ...l, note: [l.note, stamp].filter(Boolean).join("\n") }, a.status);
        results.push({ action: "status", id: l.id, before: cur, after: a.status, why: `公告「${a.kind}」` });
      }
      if (a.kind === "資訊更新" || (!a.status && a.edits.length)) {
        if (!a.edits.length) { results.push({ action: "confirm", id: l.id, why: `看不懂要改什麼${a.unknown.length ? `：${a.unknown.join("、")}` : ""}` }); continue; }
        const { fields } = parseListingText(a.edits.join("\n"), { explicitOnly: true });
        if (/管理費/.test(a.edits.join())) { const m = parseMgmt(a.edits.find((x) => x.startsWith("管理費")).slice(4)); if (m.fee !== "") { fields.mgmtFee = m.fee; fields.mgmtPeriod = m.period; } }
        const next = { ...l };
        const before = Object.fromEntries(Object.keys(fields).map((f) => [f, l[f]]));
        const changed = applyEdit(next, fields);
        if (!changed.length) { results.push({ action: "skip", id: l.id, why: "資料跟公告一樣，不用改" }); continue; }
        next.note = [l.note, stamp].filter(Boolean).join("\n");
        if (!dryRun) await core.save(env, l.id, next, l.status);
        const after = Object.fromEntries(Object.keys(fields).map((f) => [f, next[f]]));
        results.push({ action: "update", id: l.id, before, after, why: `改了${changed.join("、")}${a.unknown.length ? `（看不懂沒改：${a.unknown.join("、")}）` : ""}` });
      }
    }
  }
  // 有 confirm 的不記成「已處理」，kaze 補好地址後重送還能再套用
  if (!dryRun && !results.some((r) => r.action === "confirm")) await stPut(env, key, JSON.stringify({ at, kind: a.kind, results }), DONE_TTL);
  return { ok: true, kind: a.kind, results };
}

// LINE 回覆用的文字
export function announceText(r) {
  if (!r.results.length) return "這則公告沒有要改的東西。";
  const line = (x) => {
    if (x.action === "status") return `✅ ${x.id}：${x.before} → ${x.after}`;
    if (x.action === "update") return `✅ ${x.id}：${x.why}`;
    if (x.action === "skip") return `➖ ${x.id || ""} ${x.why}`.trim();
    return `❓ ${x.address ? x.address + "：" : ""}${x.why}`;
  };
  return `群組公告（${r.kind || "看不懂"}）\n${r.results.map(line).join("\n")}`;
}
