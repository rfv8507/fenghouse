// 豐找房 Cloudflare Worker：公開物件 API、管理後台 API、照片、每日檢查
// 資料存在 D1（listings 資料表），照片存在 KV（PHOTOS）。
import { publicTitle, autoLocation, hasRoad, stripPrivate, agentsFrom, STATUSES, ON_MARKET, OFF_MARKET, isOnMarket } from "./parse.js";
import { accountRoutes } from "./auth.js";
import { tallyWebhook, adminInquiries } from "./inquiry.js";
import { applyAnnouncement } from "./announce.js";
import { lineWebhook, applyEdit, lineConfigured, getAdmins, pushToAdmins, checkText, stGet, stPut, stDel } from "./line.js";
import { threadsTick, threadsAdmin } from "./threads.js";
import "../public/match.js"; // 找房需求配對（和後台共用，設定 globalThis.FZMatch）
const FZ = globalThis.FZMatch;

// 物件狀態在 parse.js：上架、收斡旋、沒定＝網站看得到；收定、簽約、自租下…＝下架
// 車位類型：空白＝沒有車位。車位月租有金額＝可不租、另外計費；空白＝含在租金內
// 管理費繳法：空白＝月繳。mgmtFee 一律存「換算成每月」的金額，預算篩選才準
const MGMT_PERIODS = ["", "雙月繳", "季繳", "半年繳", "年繳"];
const PARKING_TYPES = ["平面式", "機械式上層", "機械式中層", "機械式下層", "機械式平移"];
const PUBLIC_STATUS = "上架";
const isOn = (l) => !!l && isOnMarket(l.status);
// 簽約：租約到期前幾天用 LINE 提醒你問屋主要不要再招租（每天台灣時間 9 點看一次）
const LEASE_NOTICE_DAYS = 14;
const LEASE_NOTICE_HOUR = 9;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_DAYS = 14;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// 對外公開的欄位（其他欄位如房東電話、內部備註不會出現在網站上）
const PUBLIC_FIELDS = [
  "id", "title", "city", "district", "mrt", "type", "rooms", "layout", "sizePing", "floor", "totalFloors", "floorText",
  "building", "rooftop", "gender", "rent", "mgmtFee", "mgmtPeriod", "parking", "parkingFee", "features", "equipment", "includes",
  "status", "listedAt", "photos", "location", "description",
];
// 地址只給後台看：網站上的標題、位置、介紹都不出現路名和門牌
const ADDRESS_LINE = /地址|\d+\s*(?:巷|弄|號(?![樓棟館]))/;
function publicView(l) {
  const out = Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, l[k]]));
  // 收斡旋、沒定是內部狀態，網站上一律顯示成「上架」
  if (isOnMarket(l.status)) out.status = PUBLIC_STATUS;
  out.title = publicTitle(l);
  if (Number(l.floor) > 0 && Number(l.totalFloors) > 0 && Number(l.floor) > Number(l.totalFloors)) out.rooftop = true;
  if (!out.location || hasRoad(out.location)) out.location = autoLocation(l);
  // 介紹：拿掉門牌，以及帶看方式、鑰匙、密碼、房東屋主、電話等內部資訊
  if (out.description) out.description = stripPrivate(out.description).split("\n").filter((x) => !ADDRESS_LINE.test(x)).join("\n");
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p === "/api/listings" && request.method === "GET") return await publicListings(env);
      if (p === "/api/hit" && request.method === "POST") return await hit(request, env);
      if (p.startsWith("/photos/") && request.method === "GET") return await getPhoto(env, p.slice(8));
      if (p.startsWith("/l/") && request.method === "GET") return await sharePage(env, url, decodeURIComponent(p.slice(3)));
      if (p === "/api/line/webhook" && request.method === "POST") return await lineWebhook(request, env, ctx, core);
      if (p === "/api/tally/webhook" && request.method === "POST") return await tallyWebhook(request, env, ctx);
      if (p === "/api/admin/login" && request.method === "POST") return await login(request, env);
      if (p === "/api/admin/logout" && request.method === "POST") return await logout();
      if (p.startsWith("/api/auth/") || p === "/api/me" || p === "/api/me/delete" || p.startsWith("/api/favorites")) {
        const r = await accountRoutes(request, env, p, isAuthed);
        if (r) return r;
      }
      if (p.startsWith("/api/admin/")) {
        if (!(await isAuthed(request, env))) return json({ error: "請先登入" }, 401);
        return await admin(request, env, p.slice("/api/admin/".length));
      }
      if (p.startsWith("/api/")) return json({ error: "找不到這個網址" }, 404);
      return env.ASSETS.fetch(request);
    } catch (err) {
      if (err.status) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "伺服器發生錯誤，請稍後再試", detail: String(err?.message || err) }, 500);
    }
  },

  // 每天台灣時間 03:00（UTC 19:00）：檢查所有物件並記錄結果
  // 每小時整點：Threads 每日行銷（到了設定的時段就發一篇）
  async scheduled(event, env, ctx) {
    if (event.cron === DAILY_CHECK_CRON) ctx.waitUntil(dailyCheck(env, { push: true }));
    else {
      ctx.waitUntil(threadsTick(env, threadsDeps).catch((err) => console.error("threads", err)));
      if (new Date(event.scheduledTime + 8 * 3600e3).getUTCHours() === LEASE_NOTICE_HOUR) ctx.waitUntil(leaseReminders(env).catch((err) => console.error("lease", err)));
    }
  },
};

// ---------- 共用 ----------
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function readAll(env) {
  const { results } = await env.DB.prepare("SELECT id, data, status, created_at, updated_at FROM listings").all();
  return results.map((r) => ({ ...JSON.parse(r.data), id: r.id, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at }));
}

async function readOne(env, id) {
  const r = await env.DB.prepare("SELECT id, data, status, created_at, updated_at FROM listings WHERE id = ?").bind(id).first();
  return r ? { ...JSON.parse(r.data), id: r.id, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at } : null;
}

// 檢查一筆物件有沒有問題，回傳中文說明清單
export function problemsOf(l) {
  const out = [];
  if (!l.title) out.push("缺少標題");
  if (!(Number(l.rent) > 0)) out.push("租金未填或不正確");
  if (!l.district) out.push("缺少行政區");
  if (!l.layout && !l.type) out.push("缺少格局或類型");
  if (!l.photos || l.photos.length === 0) out.push("沒有照片");
  if (!STATUSES.includes(l.status)) out.push(`狀態「${l.status || "空白"}」不在清單中`);
  if (l.mgmtFee && !(Number(l.mgmtFee) >= 0)) out.push("管理費不是數字");
  if (l.parking && !PARKING_TYPES.includes(l.parking)) out.push(`車位類型「${l.parking}」不在清單中`);
  if ((l.pending || []).length) out.push(`待確認：${l.pending.join("、")}`);
  if (l.status === "簽約" && !DATE_RE.test(l.leaseEnd || "")) out.push("簽約還沒填租約到期日（到期前沒辦法提醒）");
  return out;
}
const isBlocking = (msg) => !msg.startsWith("待確認");

function clean(input) {
  const s = (v) => (v == null ? "" : String(v).trim());
  const n = (v) => (v === "" || v == null || isNaN(Number(v)) ? "" : Number(v));
  const arr = (v) => (Array.isArray(v) ? v : String(v || "").split(/[,，、\n]/)).map((x) => String(x).trim()).filter(Boolean);
  return {
    title: s(input.title), city: s(input.city) || "台中市", district: s(input.district), mrt: s(input.mrt),
    address: s(input.address), location: s(input.location) || autoLocation(input), community: s(input.community), type: s(input.type), rooms: n(input.rooms), layout: s(input.layout),
    sizePing: n(input.sizePing), floor: n(input.floor), totalFloors: n(input.totalFloors), building: s(input.building),
    floorText: s(input.floorText).slice(0, 20),
    // 樓層比總樓層高＝頂樓加蓋
    rooftop: !!input.rooftop || (Number(input.floor) > 0 && Number(input.totalFloors) > 0 && Number(input.floor) > Number(input.totalFloors)), gender: s(input.gender), rent: n(input.rent), mgmtFee: n(input.mgmtFee),
    mgmtPeriod: n(input.mgmtFee) && MGMT_PERIODS.includes(s(input.mgmtPeriod)) ? s(input.mgmtPeriod) : "",
    parking: PARKING_TYPES.includes(s(input.parking)) ? s(input.parking) : "",
    parkingFee: PARKING_TYPES.includes(s(input.parking)) ? n(input.parkingFee) : "",
    features: arr(input.features), pending: arr(input.pending), equipment: arr(input.equipment), includes: arr(input.includes),
    description: stripPrivate(s(input.description)), photos: arr(input.photos), note: s(input.note), landlord: s(input.landlord),
    listedAt: s(input.listedAt) || new Date().toISOString().slice(0, 10),
    // 內部資料：誰有屋主的 LINE、開發業務、簽約租期、收斡旋內容（網站上都不顯示）
    lineHolder: s(input.lineHolder).slice(0, 60), developer: s(input.developer).slice(0, 60),
    leaseStart: DATE_RE.test(s(input.leaseStart)) ? s(input.leaseStart) : "",
    leaseEnd: DATE_RE.test(s(input.leaseEnd)) ? s(input.leaseEnd) : "",
    negotiation: s(input.negotiation).slice(0, 1000),
  };
}

async function nextId(env) {
  const { results } = await env.DB.prepare("SELECT id FROM listings").all();
  const nums = results.filter((r) => /^A\d+$/i.test(r.id)).map((r) => Number(r.id.slice(1)));
  const next = (nums.length ? Math.max(...nums) : 100) + 1;
  return `A${next}`;
}

// 以前新增的物件沒有「誰有屋主賴」「開發業務」：從備註裡的記事本原文找出來顯示（下次儲存就會存進去）
function withAgents(l) {
  if (l.lineHolder && l.developer) return l;
  const ag = agentsFrom(l.note);
  return { ...l, lineHolder: l.lineHolder || ag.lineHolder.slice(0, 60), developer: l.developer || ag.developer.slice(0, 60) };
}

// ---------- 新物件上架時，配對客人需求並用 LINE 通知 ----------
// 只通知「完全符合」且有寫區域或預算的需求；同一間每天最多通知一次（LINE 免費方案每月則數有限）
async function notifyMatches(env, listing, opts = {}) {
  if (opts.quiet || !isOn(listing)) return;
  try {
    const { results } = await env.DB.prepare("SELECT id, answers FROM inquiries WHERE status NOT IN ('已成交', '已結案')").all();
    const hits = results.map((r) => FZ.parse(JSON.parse(r.answers || "[]")))
      .filter((c) => (c.districts.length || c.budgetMax) && FZ.match(c, listing).full);
    if (!hits.length || (await stGet(env, `match:${listing.id}`))) return;
    await stPut(env, `match:${listing.id}`, "1", 86400);
    const who = hits.slice(0, 10).map((c) => `・${c.name || "（沒填名字）"}：${FZ.summary(c)}`).join("\n");
    await pushToAdmins(env, `🏠 ${listing.id} ${listing.title || ""}（${listing.district || ""}，每月 ${FZ.monthly(listing).toLocaleString("zh-TW")} 元）符合 ${hits.length} 位客人的需求：\n${who}${hits.length > 10 ? "\n…" : ""}\n\n到後台「客人需求」看配對`);
  } catch (err) { console.error("notifyMatches", err); }
}

// 新增、更新物件（後台和 LINE 小幫手共用）。opts.quiet：大量匯入時不發配對通知
async function createListing(env, body, status, wantedId, opts = {}) {
  const id = String(wantedId || "").trim().toUpperCase() || (await nextId(env));
  if (!/^[\w-]{1,20}$/.test(id)) throw httpError(400, "物件編號只能用英文、數字與 -");
  // 狀態寫錯時不要默默當成「上架」，直接拒絕（空白才當上架）
  if (status && !STATUSES.includes(status)) throw httpError(400, `狀態「${status}」不在清單中，要用：${STATUSES.join("、")}`);
  if (await readOne(env, id)) throw httpError(409, `物件編號 ${id} 已經存在`);
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO listings (id, data, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, JSON.stringify(clean(body)), STATUSES.includes(status) ? status : PUBLIC_STATUS, now, now).run();
  const l = await readOne(env, id);
  await notifyMatches(env, l, opts);
  return l;
}
async function saveListing(env, id, body, status) {
  const existing = await readOne(env, id);
  if (!existing) throw httpError(404, `找不到物件 ${id}`);
  if (status && !STATUSES.includes(status)) throw httpError(400, `狀態「${status}」不在清單中，要用：${STATUSES.join("、")}`);
  const data = clean(body);
  // 舊照片若被移除，一併刪掉檔案
  const removed = (existing.photos || []).filter((u) => !data.photos.includes(u) && u.startsWith("/photos/"));
  await env.DB.prepare("UPDATE listings SET data = ?, status = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(data), STATUSES.includes(status) ? status : existing.status, new Date().toISOString(), id).run();
  await Promise.all(removed.map((u) => env.PHOTOS.delete(`photo:${u.slice(8)}`)));
  const l = await readOne(env, id);
  if (!isOn(existing)) await notifyMatches(env, l);
  return l;
}
async function setStatus(env, id, status) {
  const before = isOnMarket(status) ? await readOne(env, id) : null;
  await env.DB.prepare("UPDATE listings SET status = ?, updated_at = ? WHERE id = ?").bind(status, new Date().toISOString(), id).run();
  if (before && !isOn(before)) await notifyMatches(env, { ...before, status });
}
// 一次加一張照片（多張同時傳進來也不會互相蓋掉）。回傳目前張數；已滿則回傳 null
async function appendPhoto(env, id, url, max) {
  const r = await env.DB.prepare(`UPDATE listings SET data = json_insert(data, '$.photos[#]', ?), updated_at = ?
    WHERE id = ? AND json_array_length(data, '$.photos') < ? RETURNING json_array_length(data, '$.photos') AS n`)
    .bind(url, new Date().toISOString(), id, max).first();
  return r ? r.n : null;
}
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
const DAILY_CHECK_CRON = "0 19 * * *";
const threadsDeps = { readAll, problemsOf, isBlocking, publicView };
const core = { readAll, readOne, problemsOf, dailyCheck, create: createListing, save: saveListing, setStatus, appendPhoto, leasesDue: (all) => leasesDue(all, taiwanDay(), 60) };

// ---------- 公開 ----------
async function publicListings(env) {
  const all = await readAll(env);
  const listings = all
    .filter((l) => isOn(l) && !problemsOf(l).some((m) => isBlocking(m) && m !== "沒有照片"))
    .map(publicView);
  return json({ generatedAt: new Date().toISOString(), listings }, 200, { "cache-control": "public, max-age=60" });
}

async function getPhoto(env, key) {
  if (!/^[\w-]+\.(jpg|webp|png)$/.test(key)) return new Response("Not found", { status: 404 });
  const { value, metadata } = await env.PHOTOS.getWithMetadata(`photo:${key}`, { type: "arrayBuffer" });
  if (!value) return new Response("Not found", { status: 404 });
  return new Response(value, {
    headers: { "content-type": metadata?.type || "image/jpeg", "cache-control": "public, max-age=31536000, immutable" },
  });
}

// ---------- 分享網址 /l/A123 ----------
// Threads、LINE、FB 抓預覽時看得到這間的標題、月總和照片；一般人打開會直接轉到物件頁 /#/A123
const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
async function sharePage(env, url, id) {
  const l = /^[\w-]{1,20}$/.test(id) ? await readOne(env, id.toUpperCase()) : null;
  const target = l && l.status === PUBLIC_STATUS ? `/#/${encodeURIComponent(l.id)}` : "/";
  let title = "豐找房｜台中租屋", desc = "豐找房，陪你一起找好房。台中租屋，每天更新可租物件。", img = `${url.origin}/assets/og-share.jpg`;
  if (l && l.status === PUBLIC_STATUS) {
    const v = publicView(l), num = (x) => Number(x) || 0;
    const total = num(v.rent) + ((v.includes || []).includes("管理費") ? 0 : num(v.mgmtFee));
    const kind = v.type === "整層住家" && num(v.rooms) ? `${v.rooms}房` : v.type || "";
    title = `${[v.district, v.location].filter(Boolean).join("・")} ${kind}出租｜月總 $${total.toLocaleString("en-US")}｜豐找房`;
    desc = [v.title, v.layout, num(v.sizePing) ? `${v.sizePing} 坪` : "", ...(v.features || []).slice(0, 4)].filter(Boolean).join("｜");
    const ph = (v.photos || [])[0];
    if (ph) img = /^https?:/.test(ph) ? ph : url.origin + ph;
  }
  const html = `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">
<title>${escHtml(title)}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="豐找房">
<meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}">
<meta property="og:image" content="${escHtml(img)}"><meta property="og:url" content="${escHtml(url.origin + url.pathname)}">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0;url=${escHtml(target)}">
</head><body><script>location.replace(${JSON.stringify(target)})</script><a href="${escHtml(target)}">${escHtml(title)}</a></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}

// ---------- 觀看人數 ----------
// 每天每種裝置記一筆：visitors＝當天第一次來的人數，views＝看過的頁數。不存 IP 或任何個人資料。
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|line-poker|headless|lighthouse/i;
const taiwanDay = (d = new Date()) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);

async function hit(request, env) {
  const ua = request.headers.get("user-agent") || "";
  if (!ua || BOT_UA.test(ua)) return new Response(null, { status: 204 });
  const body = await request.json().catch(() => ({}));
  const device = body.d === "mobile" || body.d === "desktop" ? body.d : /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "mobile" : "desktop";
  const isNew = body.v ? 1 : 0;
  const day = taiwanDay();
  const stmts = [
    env.DB.prepare(`INSERT INTO daily_stats (day, device, visitors, views) VALUES (?, ?, ?, 1)
      ON CONFLICT(day, device) DO UPDATE SET visitors = visitors + excluded.visitors, views = views + 1`).bind(day, device, isNew),
  ];
  const id = typeof body.l === "string" && /^[\w-]{1,20}$/.test(body.l) ? body.l : "";
  if (id) stmts.push(env.DB.prepare(`INSERT INTO listing_views (id, device, views) VALUES (?, ?, 1)
      ON CONFLICT(id, device) DO UPDATE SET views = views + 1`).bind(id, device));
  await env.DB.batch(stmts);
  return new Response(null, { status: 204 });
}

async function stats(env) {
  const today = taiwanDay();
  const from = taiwanDay(new Date(Date.now() - 29 * 864e5));
  const { results: daily } = await env.DB.prepare("SELECT day, device, visitors, views FROM daily_stats WHERE day >= ? ORDER BY day").bind(from).all();
  const { results: total } = await env.DB.prepare("SELECT device, SUM(visitors) AS visitors, SUM(views) AS views FROM daily_stats GROUP BY device").all();
  const { results: perListing } = await env.DB.prepare("SELECT id, device, views FROM listing_views").all();
  return json({ today, daily, total, perListing });
}

// ---------- 登入（密碼存在 Worker 的 ADMIN_PASSWORD 祕密變數） ----------
const enc = new TextEncoder();
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const sessionSecret = (env) => `${env.SESSION_SECRET || ""}|${env.ADMIN_PASSWORD || ""}`;

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) return json({ error: "尚未設定後台密碼（ADMIN_PASSWORD）" }, 500);
  const body = await request.json().catch(() => ({}));
  // 前後空白不算（避免複製貼上時多了空格或換行）
  const ok = safeEqual(await hmac("pw", String(body.password || "").trim()), await hmac("pw", String(env.ADMIN_PASSWORD).trim()));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: "密碼不正確" }, 401);
  }
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const token = `${exp}.${await hmac(sessionSecret(env), String(exp))}`;
  return json({ ok: true }, 200, {
    "set-cookie": `fzf_admin=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`,
  });
}
function logout() {
  return json({ ok: true }, 200, { "set-cookie": "fzf_admin=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" });
}
async function isAuthed(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)fzf_admin=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmac(sessionSecret(env), exp));
}

// ---------- 管理 API ----------
async function admin(request, env, path) {
  const method = request.method;
  const now = new Date().toISOString();

  if (path === "listings" && method === "GET") {
    const all = await readAll(env);
    const meta = await env.PHOTOS.get("meta:lastCheck", { type: "json" });
    return json({ statuses: STATUSES, onMarket: ON_MARKET, offMarket: OFF_MARKET, leaseNoticeDays: LEASE_NOTICE_DAYS, lastCheck: meta, listings: all.map((l) => ({ ...withAgents(l), problems: problemsOf(l) })) });
  }

  if (path === "listings" && method === "POST") {
    const body = await request.json();
    // 匯入工具大量新增時帶 x-fz-bulk: 1，不發配對通知
    const quiet = request.headers.get("x-fz-bulk") === "1";
    return json({ ok: true, listing: await createListing(env, body, body.status, body.id, { quiet }) }, 201);
  }

  const m = path.match(/^listings\/([\w-]+)(\/status)?$/);
  if (m) {
    const id = m[1];
    const existing = await readOne(env, id);
    if (!existing) return json({ error: `找不到物件 ${id}` }, 404);

    if (m[2] && method === "PATCH") {
      const { status } = await request.json();
      if (!STATUSES.includes(status)) return json({ error: `狀態必須是：${STATUSES.join("、")}` }, 400);
      await env.DB.prepare("UPDATE listings SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, id).run();
      const l = await readOne(env, id);
      if (!isOn(existing)) await notifyMatches(env, l);
      return json({ ok: true, listing: l });
    }
    if (!m[2] && method === "PUT") {
      const body = await request.json();
      return json({ ok: true, listing: await saveListing(env, id, body, body.status) });
    }
    if (!m[2] && method === "DELETE") {
      await env.DB.prepare("DELETE FROM listings WHERE id = ?").bind(id).run();
      await Promise.all((existing.photos || []).filter((u) => u.startsWith("/photos/")).map((u) => env.PHOTOS.delete(`photo:${u.slice(8)}`)));
      return json({ ok: true });
    }
  }

  if (path === "photos" && method === "POST") {
    const type = request.headers.get("content-type") || "";
    const ext = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" }[type];
    if (!ext) return json({ error: "只接受 JPG、WebP、PNG 照片" }, 415);
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_PHOTO_BYTES) return json({ error: "照片超過 5 MB，請先縮小" }, 413);
    const key = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    await env.PHOTOS.put(`photo:${key}`, buf, { metadata: { type } });
    return json({ ok: true, url: `/photos/${key}` }, 201);
  }

  if (path === "check" && method === "POST") return json(await dailyCheck(env));

  // 群組公告 → 更新物件（每日檢查從 LINE 群組讀出來，一則一則送進來；規則在 src/announce.js）
  if (path === "announce" && method === "POST") {
    const { text, at, dryRun } = await request.json().catch(() => ({}));
    if (!String(text || "").trim()) return json({ error: "text 不能是空的" }, 400);
    return json(await applyAnnouncement(env, core, String(text), { at: String(at || ""), dryRun: !!dryRun, applyEdit }));
  }

  // 外部工具（電腦上的每日檢查）把摘要用 LINE 傳給已綁定的管理者。
  // 每天（台灣時間）最多 5 則，避免程式出錯時把 LINE 每月則數用光
  if (path === "notify" && method === "POST") {
    const { text } = await request.json().catch(() => ({}));
    const msg = String(text || "").trim();
    if (!msg) return json({ error: "text 不能是空的" }, 400);
    if (!lineConfigured(env)) return json({ error: "LINE 小幫手還沒設定" }, 400);
    const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const used = Number(await stGet(env, `notify:${day}`)) || 0;
    if (used >= 5) return json({ error: "今天已經傳了 5 則，明天再傳" }, 429);
    await stPut(env, `notify:${day}`, String(used + 1), 2 * 86400);
    const sent = await pushToAdmins(env, msg.slice(0, 4900));
    return json({ ok: true, sent });
  }

  // LINE 小幫手設定
  if (path === "line" && method === "GET") {
    // 記住正式網址（LINE 回覆和每日通知的連結會用這個）；從 workers.dev 進來時不覆蓋 pages.dev
    const here = new URL(request.url).origin, saved = await env.PHOTOS.get("meta:origin");
    if (!saved || !here.endsWith(".workers.dev") || saved.endsWith(".workers.dev")) {
      // 不記本機測試網址，也不記 pages.dev 的預覽網址（xxx.專案.pages.dev）
      if (here !== saved && !/localhost|127\.0\.0\.1|\.[^.]+\.[^.]+\.pages\.dev$/.test(here)) await env.PHOTOS.put("meta:origin", here);
    }
    return json({
      configured: lineConfigured(env), admins: (await getAdmins(env)).length, webhookUrl: `${new URL(request.url).origin}/api/line/webhook`,
      lastOk: Number(await stGet(env, "line:lastOk")) || null, lastBadSig: Number(await stGet(env, "line:lastBadSig")) || null,
      lastApiError: JSON.parse((await stGet(env, "line:lastApiError")) || "null"),
    });
  }
  if (path === "line/bind" && method === "POST") {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
    await stPut(env, `line:bind:${code}`, "1", 600);
    return json({ code, expiresAt: Date.now() + 600e3 });
  }
  if (path === "line/admins" && method === "DELETE") {
    await stDel(env, "line:admins");
    return json({ ok: true });
  }
  if (path === "stats" && method === "GET") return stats(env);
  if (path.startsWith("threads")) { const r = await threadsAdmin(request, env, path, threadsDeps); if (r) return json(r); }
  if (path.startsWith("inquiries")) { const r = await adminInquiries(request, env, path); if (r) return r; }

  return json({ error: "找不到這個功能" }, 404);
}

// ---------- 每日檢查 ----------
async function dailyCheck(env, { push = false } = {}) {
  const all = await readAll(env);
  const issues = all
    .filter(isOn)
    .map((l) => ({ id: l.id, title: l.title, problems: problemsOf(l) }))
    .filter((x) => x.problems.length);
  const summary = {
    at: new Date().toISOString(),
    total: all.length,
    online: all.filter(isOn).length,
    offline: all.filter((l) => !isOn(l)).length,
    issues,
  };
  // 有問題才用 LINE 通知（免費方案每月推播則數有限）
  // 只有「待確認」不算錯（網站上當作不可），不推播
  const serious = issues.filter((x) => x.problems.some((m) => !m.startsWith("待確認")));
  if (push && serious.length) summary.pushed = await pushToAdmins(env, checkText({ ...summary, issues: serious }) + `\n\n到後台修正：${(await env.PHOTOS.get("meta:origin")) || ""}/admin.html`).catch(() => 0);
  await env.PHOTOS.put("meta:lastCheck", JSON.stringify(summary));
  return summary;
}

// ---------- 簽約到期提醒 ----------
// 狀態「簽約」、租約到期日在 14 天內（或已過期 30 天內）的物件，用 LINE 提醒你聯繫屋主問要不要再招租。
// 同一間、同一個到期日只提醒一次；改了到期日（續約）會在新的到期日前再提醒。
const daysUntil = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
export function leasesDue(all, today = taiwanDay(), within = LEASE_NOTICE_DAYS) {
  return all
    .filter((l) => l.status === "簽約" && DATE_RE.test(l.leaseEnd || ""))
    .map((l) => ({ l, left: daysUntil(l.leaseEnd, today) }))
    .filter(({ left }) => left <= within && left >= -30)
    .sort((a, b) => a.left - b.left);
}
async function leaseReminders(env) {
  const due = [];
  for (const d of leasesDue(await readAll(env))) if (!(await stGet(env, `lease:${d.l.id}:${d.l.leaseEnd}`))) due.push(d);
  if (!due.length) return 0;
  const origin = (await env.PHOTOS.get("meta:origin")) || "";
  const rows = due.slice(0, 20).map(({ l, left }) => [
    `・${l.id} ${l.title || ""}`,
    `  租約 ${l.leaseStart ? `${l.leaseStart} ~ ` : "到 "}${l.leaseEnd}（${left > 0 ? `剩 ${left} 天` : left === 0 ? "今天到期" : `已過期 ${-left} 天`}）`,
    l.landlord ? `  屋主：${l.landlord}` : "",
    l.lineHolder ? `  屋主賴：${l.lineHolder}` : "",
  ].filter(Boolean).join("\n"));
  const sent = await pushToAdmins(env, `📅 租約快到期，記得聯繫屋主問要不要再招租：\n\n${rows.join("\n\n")}${due.length > 20 ? "\n…" : ""}\n\n要重新招租就到後台把狀態改回「上架」：${origin}/admin.html`);
  if (sent) await Promise.all(due.map(({ l }) => stPut(env, `lease:${l.id}:${l.leaseEnd}`, "1", 120 * 86400)));
  return sent;
}
