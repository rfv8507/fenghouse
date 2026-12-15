// Threads（脆）每日行銷：每天從「上架」的物件隨機挑 3~5 間，分時段發到 Threads。
// 文案用後台同一個文案產生器（public/copywriter.js 的「脆」版本），附物件照片和網站連結。
//
// 兩種模式：
//   自動發文：後台貼上 Threads 授權碼（長效 access token）後，網站自己發，授權每週自動續期。
//   透過 Buffer：申請不到 Meta 開發者帳號時，改在 Buffer 連 Threads，後台貼 Buffer 的 API Key，由 Buffer 代發。
//   LINE 草稿：還沒貼授權碼時，每天第一個時段由 LINE 小幫手把當天的文案傳給你，自己貼到 Threads。
//
// 狀態都存在 D1 的 line_state：
//   threads:cfg          設定（開關、時段、每天幾篇、幾天內不重複、發完要不要 LINE 通知）
//   threads:token        授權碼（後台貼上） { token, userId, username, savedAt, refreshedAt, expiresAt }
//   threads:plan:<日期>  當天挑好的物件和時段
//   threads:last         每間物件上次發文的日期（避免一直發同一間）
//   threads:log          最近的發文紀錄
//   threads:error        最近一次錯誤

import "./window-shim.js";
import "../public/config.js"; // 官方 LINE ID、電話（和網站共用）
import "../public/copywriter.js"; // 文案產生器（和後台共用，設定 globalThis.FZCopy）
import { stGet, stPut, pushToAdmins, pushMessagesToAdmins } from "./line.js";
import { isOnMarket } from "./parse.js";

const API = "https://graph.threads.com/v1.0";
const SITE = globalThis.SITE_CONFIG || {};
export const DEFAULT_CFG = { enabled: true, hours: [12, 15, 18, 20, 21], min: 3, max: 5, cooldown: 14, notify: true };
const TOKEN_DAYS = 60;
const REFRESH_EVERY = 5 * 864e5;
const MAX_PHOTOS = 10;
const LOG_MAX = 100;
const NEW_HOOK = 2; // copywriter.js 開頭第 3 種是「剛上架✨」

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tw = (d = new Date()) => new Date(d.getTime() + 8 * 3600e3);
const twDay = (d) => tw(d).toISOString().slice(0, 10);
const twHour = (d) => tw(d).getUTCHours();
const getJson = async (env, key, dflt) => { const v = await stGet(env, key); try { return v ? JSON.parse(v) : dflt; } catch { return dflt; } };
const putJson = (env, key, v, ttl) => stPut(env, key, JSON.stringify(v), ttl);

// ---------- 設定 ----------
export async function getCfg(env) {
  return normCfg({ ...DEFAULT_CFG, ...(await getJson(env, "threads:cfg", {})) });
}
function normCfg(c) {
  const hours = [...new Set((Array.isArray(c.hours) ? c.hours : String(c.hours || "").split(/[^\d]+/))
    .map(Number).filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b);
  const int = (v, lo, hi, d) => (Number.isInteger(Number(v)) && v !== "" ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const min = int(c.min, 1, 10, DEFAULT_CFG.min);
  return {
    enabled: c.enabled !== false, hours: hours.length ? hours : DEFAULT_CFG.hours,
    min, max: Math.max(min, int(c.max, 1, 10, DEFAULT_CFG.max)), cooldown: int(c.cooldown, 0, 90, DEFAULT_CFG.cooldown), notify: c.notify !== false,
  };
}

// ---------- 授權碼 ----------
async function getToken(env) {
  const t = await getJson(env, "threads:token", null);
  return t && t.token ? { ...t, source: "admin" } : null;
}

async function call(method, path, token, params = {}) {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const url = method === "GET" ? `${API}/${path}?${qs}` : `${API}/${path}`;
  const res = await fetch(url, method === "GET" ? {} : { method, headers: { "content-type": "application/x-www-form-urlencoded" }, body: qs });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    throw Object.assign(new Error(friendly(e, res.status)), { code: e.code, status: res.status, auth: res.status === 401 || e.code === 190 });
  }
  return data;
}
function friendly(e, status) {
  if (status === 401 || e.code === 190) return "Threads 授權碼無效或已過期，請到後台重新貼上";
  if (e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613) return "Threads 發文太頻繁，稍後會再試";
  return `Threads 回應錯誤：${e.error_user_msg || e.message || `HTTP ${status}`}`;
}

// 後台貼上授權碼：先確認可以用（讀得到帳號名稱）再存
export async function saveToken(env, raw, appSecret) {
  let token = String(raw || "").trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
  if (token.length < 20) throw Object.assign(new Error("授權碼看起來不完整，請整段複製貼上"), { status: 400 });
  let me;
  try { me = await call("GET", "me", token, { fields: "id,username" }); }
  catch (err) { throw Object.assign(new Error(err.auth ? "這個授權碼不能用：請確認是 Threads 的授權碼（不是 Facebook 或 Instagram 的），而且有勾 threads_basic、threads_content_publish" : err.message), { status: 400 }); }
  const now = Date.now();
  let expiresAt = now + TOKEN_DAYS * 864e5;
  // 有給應用程式密鑰：把短效（1 小時）授權碼換成長效（60 天）
  const secret = String(appSecret || "").trim();
  if (secret) {
    const res = await fetch(`https://graph.threads.com/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: secret, access_token: token })}`).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    if (d.access_token) { token = d.access_token; expiresAt = now + (Number(d.expires_in) || TOKEN_DAYS * 86400) * 1000; }
  }
  const rec = { token, userId: me.id, username: me.username || "", savedAt: now, refreshedAt: now, expiresAt };
  // 長效授權碼可以續期；剛產生的（未滿 24 小時）會續期失敗，沒關係，之後每天會再試
  const r = await refresh(token);
  if (r) Object.assign(rec, r);
  await putJson(env, "threads:token", rec);
  await stPut(env, "threads:error", "");
  return rec;
}
async function refresh(token) {
  try {
    const res = await fetch(`https://graph.threads.com/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: token })}`);
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.access_token) return null;
    const now = Date.now();
    return { token: d.access_token, refreshedAt: now, expiresAt: now + (Number(d.expires_in) || TOKEN_DAYS * 86400) * 1000 };
  } catch { return null; }
}
// 每天試著續期一次（距離上次續期超過 5 天才續），授權碼就不會過期
async function keepAlive(env, t) {
  if (t.kind === "buffer") return t;
  if (Date.now() - (t.lastTry || 0) < 864e5 || Date.now() - (t.refreshedAt || 0) < REFRESH_EVERY) return t;
  const r = await refresh(t.token);
  const rec = { ...t, ...(r || {}), lastTry: Date.now() };
  delete rec.source;
  await putJson(env, "threads:token", rec);
  return { ...rec, source: "admin" };
}
async function ensureUser(env, t) {
  if (t.userId) return t.userId;
  const me = await call("GET", "me", t.token, { fields: "id,username" });
  const rec = { ...t, userId: me.id, username: me.username || "" };
  delete rec.source;
  await putJson(env, "threads:token", rec);
  return me.id;
}

// ---------- 挑物件 ----------
function eligible(all, deps) {
  // 收斡旋、沒定也還在招租，照樣可以發；收定、簽約等下架的不發
  return all.filter((l) => isOnMarket(l.status) && !deps.problemsOf(l).some((m) => deps.isBlocking(m) && m !== "沒有照片"));
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const daysSince = (day, today) => (day ? Math.round((Date.parse(today) - Date.parse(day)) / 864e5) : Infinity);

// 優先挑：有照片、最近 N 天沒發過的；不夠時再用最久沒發的補
function pick(pool, n, last, today, cooldown, exclude = []) {
  const cand = pool.filter((l) => !exclude.includes(l.id));
  const fresh = shuffle(cand.filter((l) => daysSince(last[l.id], today) >= cooldown));
  fresh.sort((a, b) => (b.photos?.length ? 1 : 0) - (a.photos?.length ? 1 : 0));
  const out = fresh.slice(0, n);
  if (out.length < n) {
    const rest = cand.filter((l) => !out.includes(l)).sort((a, b) => daysSince(last[b.id], today) - daysSince(last[a.id], today));
    out.push(...rest.slice(0, n - out.length));
  }
  return out;
}
// 從設定的時段平均挑 n 個（例如 5 個時段挑 3 個：第 1、3、5 個）
function spread(hours, n) {
  if (n >= hours.length) return hours.slice(0, n);
  if (n === 1) return [hours[Math.floor(hours.length / 2)]];
  return [...new Set(Array.from({ length: n }, (_, i) => hours[Math.round((i * (hours.length - 1)) / (n - 1))]))];
}

async function makePlan(env, deps, cfg, today) {
  const all = await deps.readAll(env);
  const pool = eligible(all, deps);
  const last = await getJson(env, "threads:last", {});
  const want = cfg.min + Math.floor(Math.random() * (cfg.max - cfg.min + 1));
  const n = Math.min(want, pool.length, cfg.hours.length);
  const picks = pick(pool, n, last, today, cfg.cooldown);
  const hours = spread(cfg.hours, picks.length);
  const plan = { day: today, createdAt: Date.now(), slots: picks.map((l, i) => ({ hour: hours[i], id: l.id, title: l.title || "", done: false })) };
  await putJson(env, `threads:plan:${today}`, plan, 3 * 86400);
  return plan;
}

// ---------- 文案 ----------
// Threads 一篇 500 字；表情符號照 UTF-8 位元組算，所以保守一點
function tLen(s) {
  let n = 0;
  for (const ch of s) { const c = ch.codePointAt(0); n += c > 0xffff ? 4 : (c >= 0x2000 && c <= 0x2bff) || (c >= 0xfe00 && c <= 0xfe0f) ? 3 : 1; }
  return n;
}
function fit(text, max = 490) {
  if (tLen(text) <= max) return text;
  const lines = text.split("\n");
  // 先拿掉特色那行裡比較後面的項目，再不行就截斷第一行
  const hi = lines.findIndex((x) => x.startsWith("✔"));
  if (hi >= 0) { lines.splice(hi, 1); text = lines.join("\n").replace(/\n{3,}/g, "\n\n"); }
  // 還是太長：縮短第一行（開頭），最後才整段截斷
  const ls = text.split("\n");
  while (tLen(ls.join("\n")) > max && [...ls[0]].length > 12) ls[0] = [...ls[0]].slice(0, -2).join("").replace(/…$/, "") + "…";
  text = ls.join("\n");
  while (tLen(text) > max) text = [...text].slice(0, -2).join("");
  return text;
}
export function draftFor(l, origin, variant) {
  // 開頭隨機換；「剛上架」那句只給 7 天內上架的物件用
  const fresh = l.listedAt && Date.now() - Date.parse(l.listedAt) < 7 * 864e5;
  const pool = Array.from({ length: globalThis.FZCopy.hookCount || 1 }, (_, i) => i).filter((i) => fresh || i !== NEW_HOOK);
  const v = variant ?? pool[Math.floor(Math.random() * pool.length)];
  const link = origin ? `${origin}/#/${encodeURIComponent(l.id)}` : "";
  return fit(globalThis.FZCopy.make(l, "threads", v, { link, lineId: SITE.lineId, phone: SITE.phone }));
}
// Threads 只吃 JPG、PNG，照片網址要完整（含網域）
function photoUrls(l, origin) {
  return (l.photos || [])
    .map((u) => (/^https?:\/\//.test(u) ? u : origin && u.startsWith("/") ? origin + u : ""))
    .filter((u) => u && /\.(jpe?g|png)(\?|$)/i.test(u))
    .slice(0, MAX_PHOTOS);
}

// ---------- 發文 ----------
async function waitReady(token, id, tries = 12) {
  for (let i = 0; i < tries; i++) {
    const s = await call("GET", id, token, { fields: "status,error_message" }).catch(() => null);
    if (s?.status === "FINISHED" || s?.status === "PUBLISHED") return;
    if (s?.status === "ERROR" || s?.status === "EXPIRED") throw new Error(`Threads 處理照片失敗：${s.error_message || s.status}`);
    await sleep(5000);
  }
}
export async function publish(env, t, l, origin) {
  if (t.kind === "buffer") return publishBuffer(t, l, origin);
  const user = await ensureUser(env, t);
  const text = draftFor(l, origin);
  const photos = photoUrls(l, origin);
  let id;
  if (photos.length >= 2) {
    const kids = [];
    for (const url of photos) {
      const c = await call("POST", `${user}/threads`, t.token, { media_type: "IMAGE", image_url: url, is_carousel_item: "true" }).catch(() => null);
      if (c?.id) kids.push(c.id);
    }
    if (kids.length >= 2) {
      await sleep(15000);
      id = (await call("POST", `${user}/threads`, t.token, { media_type: "CAROUSEL", children: kids.join(","), text })).id;
    } else if (kids.length === 1) photos.splice(1);
  }
  if (!id && photos.length) id = (await call("POST", `${user}/threads`, t.token, { media_type: "IMAGE", image_url: photos[0], text })).id;
  if (!id) {
    const link = origin ? `${origin}/#/${encodeURIComponent(l.id)}` : "";
    id = (await call("POST", `${user}/threads`, t.token, { media_type: "TEXT", text, ...(link ? { link_attachment: link } : {}) })).id;
  }
  await waitReady(t.token, id);
  const pub = await call("POST", `${user}/threads_publish`, t.token, { creation_id: id });
  const info = await call("GET", pub.id, t.token, { fields: "permalink" }).catch(() => ({}));
  return { postId: pub.id, permalink: info.permalink || "", photos: photos.length };
}

async function record(env, today, l, result) {
  const last = await getJson(env, "threads:last", {});
  if (result.ok) {
    last[l.id] = today;
    // 只留最近 120 天的紀錄
    for (const [k, d] of Object.entries(last)) if (daysSince(d, today) > 120) delete last[k];
    await putJson(env, "threads:last", last);
  }
  const log = await getJson(env, "threads:log", []);
  log.unshift({ at: Date.now(), day: today, id: l.id, title: l.title || "", ...result });
  await putJson(env, "threads:log", log.slice(0, LOG_MAX));
}

async function reportError(env, today, msg, auth) {
  await putJson(env, "threads:error", { at: Date.now(), message: msg });
  // 同一天只用 LINE 通知一次（免費方案每月推播則數有限）
  if (await stGet(env, `threads:errpush:${today}`)) return;
  await stPut(env, `threads:errpush:${today}`, "1", 2 * 86400);
  const origin = (await env.PHOTOS.get("meta:origin")) || "";
  await pushToAdmins(env, `⚠️ Threads 自動發文失敗：${msg}${auth ? `\n\n到後台「Threads 行銷」重新貼上授權碼：${origin}/admin.html` : ""}`).catch(() => 0);
}

// 發一間：成功或失敗都記錄。回傳 { ok, permalink?, error? }
async function postOne(env, t, l, today, origin) {
  try {
    const r = await publish(env, t, l, origin);
    const result = { ok: true, ...r };
    await record(env, today, l, result);
    await stPut(env, "threads:error", "");
    return result;
  } catch (err) {
    const result = { ok: false, error: String(err?.message || err) };
    await record(env, today, l, result);
    await reportError(env, today, result.error, err?.auth);
    return result;
  }
}

// ---------- Buffer（代發到 Threads） ----------
// 免費方案：每 30 天 1,000 次 API 呼叫，所以每篇最多 4 張照片（上傳 4 次＋發文 1 次）
const BUFFER_API = "https://api.buffer.com";
const BUFFER_PHOTOS = 4;
const gqlStr = (v) => JSON.stringify(String(v));
async function buffer(apiKey, query) {
  const res = await fetch(BUFFER_API, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ query }) });
  const d = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error("Buffer API Key 無效，請到後台重新貼上"), { auth: true });
  if (!res.ok || d.errors?.length) throw new Error(`Buffer 回應錯誤：${d.errors?.[0]?.message || `HTTP ${res.status}`}`);
  return d.data;
}
export async function saveBuffer(env, raw) {
  const apiKey = String(raw || "").trim().replace(/^["'“”]+|["'“”]+$/g, "").replace(/^Bearer\s+/i, "").trim();
  if (apiKey.length < 10) throw Object.assign(new Error("API Key 看起來不完整，請整段複製貼上"), { status: 400 });
  let orgs;
  try { orgs = (await buffer(apiKey, "query { account { organizations { id name } } }")).account.organizations; }
  catch (err) { throw Object.assign(new Error(err.auth ? "這個 Buffer API Key 不能用，請到 Buffer「Settings → API」重新產生" : err.message), { status: 400 }); }
  for (const o of orgs || []) {
    const { channels } = await buffer(apiKey, `query { channels(input: { organizationId: ${gqlStr(o.id)} }) { id name displayName service isLocked } }`);
    const ch = (channels || []).find((c) => /threads/i.test(c.service) && !c.isLocked);
    if (ch) {
      const rec = { kind: "buffer", token: apiKey, orgId: o.id, channelId: ch.id, username: ch.name || ch.displayName || "", savedAt: Date.now() };
      await putJson(env, "threads:token", rec);
      await stPut(env, "threads:error", "");
      return rec;
    }
  }
  throw Object.assign(new Error("Buffer 裡還沒有連上 Threads：請先在 Buffer 按「Connect channel → Threads」用你的 Threads 帳號登入"), { status: 400 });
}
async function bufferUpload(t, url) {
  const res = await fetch("https://uploads.buffer.com/uploads/url", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${t.token}`, prefer: "wait=30" },
    body: JSON.stringify({ url, metadata: { name: url.split("/").pop().split("?")[0], organizationId: t.orgId } }),
  }).catch(() => null);
  const d = res ? await res.json().catch(() => ({})) : {};
  return res?.ok && d.id && (d.status || "ready") === "ready" ? d.id : null;
}
async function publishBuffer(t, l, origin) {
  const text = draftFor(l, origin);
  const ids = [];
  for (const url of photoUrls(l, origin).slice(0, BUFFER_PHOTOS)) { const id = await bufferUpload(t, url); if (id) ids.push(id); }
  // 排在 2 分鐘後，由 Buffer 發出
  const dueAt = new Date(Date.now() + 2 * 60e3).toISOString();
  const assets = ids.length ? `, assets: [${ids.map((id) => `{ image: { id: ${gqlStr(id)} } }`).join(", ")}]` : "";
  const d = await buffer(t.token, `mutation { createPost(input: { text: ${gqlStr(text)}, channelId: ${gqlStr(t.channelId)}, schedulingType: automatic, mode: customScheduled, dueAt: ${gqlStr(dueAt)}${assets} }) {
    ... on PostActionSuccess { post { id dueAt } } ... on MutationError { message } } }`);
  const r = d.createPost || {};
  if (!r.post) throw new Error(`Buffer 沒有接受這篇：${r.message || "原因不明"}`);
  return { postId: r.post.id, permalink: "", photos: ids.length, via: "buffer" };
}

// ---------- 每小時執行一次 ----------
export async function threadsTick(env, deps, now = new Date()) {
  const cfg = await getCfg(env);
  if (!cfg.enabled) return { skipped: "關閉中" };
  const today = twDay(now), hour = twHour(now);
  const key = `threads:plan:${today}`;
  let plan = await getJson(env, key, null);
  if (!plan) {
    if (hour < cfg.hours[0]) return { skipped: "還沒到第一個時段" };
    plan = await makePlan(env, deps, cfg, today);
  }
  const due = plan.slots.filter((s) => !s.done && s.hour <= hour);
  if (!due.length) return { plan };
  const origin = (await env.PHOTOS.get("meta:origin")) || "";
  let t = await getToken(env);
  const all = await deps.readAll(env);
  const byId = new Map(eligible(all, deps).map((l) => [l.id, l]));

  // 沒有授權碼：用 LINE 把今天的草稿一次傳給你
  if (!t) {
    const slots = plan.slots.filter((s) => !s.done);
    const items = slots.map((s) => byId.get(s.id)).filter(Boolean);
    if (items.length) {
      const msgs = items.map((l, i) => {
        const photos = (l.photos || []).length;
        return `${i === 0 ? `📣 今天的 Threads 草稿（${items.length} 篇），複製貼上就能發：\n\n` : ""}【${i + 1}/${items.length}】${l.id}${photos ? `（照片 ${photos} 張，在網站物件頁長按存下）` : ""}\n\n${draftFor(deps.publicView(l), origin)}`;
      });
      const sent = await pushMessagesToAdmins(env, msgs).catch(() => 0);
      for (const s of slots) Object.assign(s, { done: true, mode: "line", ok: !!sent });
      if (!sent) await putJson(env, "threads:error", { at: Date.now(), message: "沒有 Threads 授權碼，LINE 小幫手也傳不出草稿（請確認 LINE 小幫手已設定並綁定）" });
    } else for (const s of slots) Object.assign(s, { done: true, skipped: true });
    await putJson(env, key, plan, 3 * 86400);
    return { plan, mode: "line" };
  }

  // 自動發文：一次只發一篇（錯過的時段下一個小時再補）
  t = await keepAlive(env, t);
  const slot = due[0];
  let l = byId.get(slot.id);
  if (!l) {
    // 原本挑的已經下架，換一間今天還沒排到的
    const last = await getJson(env, "threads:last", {});
    l = pick([...byId.values()], 1, last, today, cfg.cooldown, plan.slots.map((s) => s.id))[0];
    if (l) Object.assign(slot, { id: l.id, title: l.title || "", replaced: true });
  }
  slot.done = true;
  await putJson(env, key, plan, 3 * 86400); // 先標記，避免重複發
  if (!l) { slot.skipped = true; await putJson(env, key, plan, 3 * 86400); return { plan }; }
  const r = await postOne(env, t, deps.publicView(l), today, origin);
  Object.assign(slot, { mode: "auto", ok: r.ok, permalink: r.permalink || "", error: r.error || "" });
  await putJson(env, key, plan, 3 * 86400);

  // 今天最後一篇發完：用 LINE 告訴你今天發了哪些
  if (cfg.notify && plan.slots.every((s) => s.done)) {
    const ok = plan.slots.filter((s) => s.ok && s.mode === "auto");
    if (ok.length) await pushToAdmins(env, `📣 今天 Threads 發了 ${ok.length} 篇：\n\n${ok.map((s) => `${s.id} ${s.title}\n${s.permalink || ""}`.trim()).join("\n\n")}`).catch(() => 0);
  }
  return { plan, result: r };
}

// ---------- 後台 ----------
export async function threadsAdmin(request, env, path, deps) {
  const method = request.method;
  const today = twDay();
  if (path === "threads" && method === "GET") {
    const t = await getToken(env);
    const plan = await getJson(env, `threads:plan:${today}`, null);
    const err = await getJson(env, "threads:error", null);
    return {
      cfg: await getCfg(env), today, hour: twHour(),
      connected: !!t, source: t?.source || "", via: t?.kind || "threads", username: t?.username || "", expiresAt: t?.expiresAt || null, refreshedAt: t?.refreshedAt || null,
      plan, log: (await getJson(env, "threads:log", [])).slice(0, 30), error: err && err.message ? err : null,
      lineReady: !!env.LINE_CHANNEL_ACCESS_TOKEN,
    };
  }
  if (path === "threads/config" && method === "PUT") {
    const body = await request.json().catch(() => ({}));
    const cfg = normCfg({ ...(await getCfg(env)), ...body });
    await putJson(env, "threads:cfg", cfg);
    return { ok: true, cfg };
  }
  if (path === "threads/token" && method === "POST") {
    const { token, appSecret } = await request.json().catch(() => ({}));
    const rec = await saveToken(env, token, appSecret);
    return { ok: true, username: rec.username, expiresAt: rec.expiresAt };
  }
  if (path === "threads/buffer" && method === "POST") {
    const { apiKey } = await request.json().catch(() => ({}));
    const rec = await saveBuffer(env, apiKey);
    return { ok: true, username: rec.username };
  }
  if (path === "threads/token" && method === "DELETE") {
    await stPut(env, "threads:token", "");
    return { ok: true };
  }
  // 重新挑今天的（已經發過的保留）
  if (path === "threads/replan" && method === "POST") {
    const cfg = await getCfg(env);
    const old = await getJson(env, `threads:plan:${today}`, null);
    const kept = (old?.slots || []).filter((s) => s.done && !s.skipped);
    const all = await deps.readAll(env);
    const last = await getJson(env, "threads:last", {});
    const left = Math.max(0, cfg.min + Math.floor(Math.random() * (cfg.max - cfg.min + 1)) - kept.length);
    const hour = twHour();
    const free = cfg.hours.filter((h) => h > hour && !kept.some((s) => s.hour === h));
    const picks = pick(eligible(all, deps), Math.min(left, free.length || left), last, today, cfg.cooldown, kept.map((s) => s.id));
    const hours = free.length ? spread(free, picks.length) : picks.map(() => hour);
    const plan = { day: today, createdAt: Date.now(), slots: [...kept, ...picks.map((l, i) => ({ hour: hours[i], id: l.id, title: l.title || "", done: false }))] };
    await putJson(env, `threads:plan:${today}`, plan, 3 * 86400);
    return { ok: true, plan };
  }
  // 立刻發一篇：指定物件編號，或發今天排程裡下一篇
  if (path === "threads/post" && method === "POST") {
    const { id } = await request.json().catch(() => ({}));
    let t = await getToken(env);
    if (!t) throw Object.assign(new Error("還沒貼上 Threads 授權碼"), { status: 400 });
    t = await keepAlive(env, t);
    const plan = await getJson(env, `threads:plan:${today}`, null);
    const slot = id ? plan?.slots.find((s) => s.id === id && !s.done) : plan?.slots.find((s) => !s.done);
    const wantId = String(id || slot?.id || "").toUpperCase();
    const all = await deps.readAll(env);
    let l = wantId ? all.find((x) => x.id === wantId) : null;
    if (wantId && !l) throw Object.assign(new Error(`找不到物件 ${wantId}`), { status: 404 });
    if (!l) l = pick(eligible(all, deps), 1, await getJson(env, "threads:last", {}), today, (await getCfg(env)).cooldown)[0];
    if (!l) throw Object.assign(new Error("沒有上架中的物件可以發"), { status: 400 });
    const origin = (await env.PHOTOS.get("meta:origin")) || new URL(request.url).origin;
    if (slot) { slot.done = true; await putJson(env, `threads:plan:${today}`, plan, 3 * 86400); }
    const r = await postOne(env, t, deps.publicView(l), today, origin);
    if (slot) { Object.assign(slot, { mode: "auto", ok: r.ok, permalink: r.permalink || "", error: r.error || "" }); await putJson(env, `threads:plan:${today}`, plan, 3 * 86400); }
    if (!r.ok) throw Object.assign(new Error(r.error), { status: 502 });
    return { ok: true, id: l.id, ...r };
  }
  return null;
}
