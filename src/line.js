// LINE 小幫手：用 LINE 傳物件文字就上架、傳照片就加到物件、傳「A123 自租下」就改狀態。
// 只有綁定過的管理者能用；其他人傳的訊息一律不回應（官方帳號原本的聊天不受影響）。
//
// 需要的祕密變數：LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN
// D1 的 line_state 資料表（KV 在不同地區之間會有延遲，綁定碼可能讀不到，所以改用 D1）：
//   line:admins          已綁定的管理者 LINE userId 清單
//   line:bind:<6位數>    後台產生的綁定碼（10 分鐘有效）
//   line:target:<userId> 照片要加到哪一間（30 分鐘有效）

import { parseListingText, autoTitle, PARKING_TYPES, STATUSES, OFF_MARKET, isOnMarket } from "./parse.js";
import { isAnnouncement, applyAnnouncement, announceText } from "./announce.js";

const TARGET_TTL = 30 * 60;
const MAX_PHOTOS = 30;

// ---------- LINE API ----------
// 貼上祕密變數時常會多帶空白、換行或引號，先去掉
const clean = (v) => String(v || "").trim().replace(/^["'“”「]+|["'“”」]+$/g, "").trim();
async function verify(env, body, signature) {
  if (!signature) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(clean(env.LINE_CHANNEL_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(sig)));
  if (expected.length !== signature.length) return false;
  let d = 0;
  for (let i = 0; i < expected.length; i++) d |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return d === 0;
}

async function lineApi(env, path, payload) {
  const res = await fetch(`${env.LINE_API_BASE || "https://api.line.me"}/v2/bot/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${clean(env.LINE_CHANNEL_ACCESS_TOKEN)}` },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error("LINE API", path, res.status, detail);
    await stPut(env, "line:lastApiError", JSON.stringify({ at: Date.now(), status: res.status, detail: detail.slice(0, 200) })).catch(() => {});
  } else await stDel(env, "line:lastApiError").catch(() => {});
  return res.ok;
}

const textMsg = (t) => ({ type: "text", text: t.length > 4900 ? t.slice(0, 4900) + "\n…（太長，後面省略）" : t });
const reply = (env, token, text) => lineApi(env, "message/reply", { replyToken: token, messages: [textMsg(text)] });

// 主動推播（每日檢查用）。免費方案每月有則數上限，所以只在有問題時才發。
export async function pushToAdmins(env, text) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return 0;
  const admins = await getAdmins(env);
  if (!admins.length) return 0;
  const ok = await lineApi(env, "message/multicast", { to: admins, messages: [textMsg(text)] });
  return ok ? admins.length : 0;
}

// 一次推播多則（最多 5 則，LINE 只算一次推播）：Threads 草稿用
export async function pushMessagesToAdmins(env, texts) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !texts.length) return 0;
  const admins = await getAdmins(env);
  if (!admins.length) return 0;
  const ok = await lineApi(env, "message/multicast", { to: admins, messages: texts.slice(0, 5).map(textMsg) });
  return ok ? admins.length : 0;
}

// ---------- 狀態（存在 D1 的 line_state） ----------
export async function stGet(env, key) {
  const r = await env.DB.prepare("SELECT value FROM line_state WHERE key = ? AND (expires IS NULL OR expires > ?)").bind(key, Date.now()).first();
  return r ? r.value : null;
}
export async function stPut(env, key, value, ttlSec) {
  await env.DB.prepare("INSERT INTO line_state (key, value, expires) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires = excluded.expires")
    .bind(key, value, ttlSec ? Date.now() + ttlSec * 1000 : null).run();
}
export async function stDel(env, key) {
  await env.DB.prepare("DELETE FROM line_state WHERE key = ? OR (expires IS NOT NULL AND expires < ?)").bind(key, Date.now()).run();
}

export const lineConfigured = (env) => !!(env.LINE_CHANNEL_SECRET && env.LINE_CHANNEL_ACCESS_TOKEN);
export async function getAdmins(env) {
  return JSON.parse((await stGet(env, "line:admins")) || "[]");
}

// ---------- Webhook ----------
export async function lineWebhook(request, env, ctx, core) {
  if (!lineConfigured(env)) return new Response("LINE not configured", { status: 503 });
  const body = await request.text();
  // 記錄最近一次收到的時間，後台可以看出 LINE 有沒有連到網站
  if (!(await verify(env, body, request.headers.get("x-line-signature")))) {
    await stPut(env, "line:lastBadSig", String(Date.now()));
    return new Response("Bad signature", { status: 401 });
  }
  await stPut(env, "line:lastOk", String(Date.now()));
  const { events = [] } = JSON.parse(body || "{}");
  const origin = (await env.PHOTOS.get("meta:origin")) || new URL(request.url).origin;
  // 先回 200 給 LINE，實際處理放在背景做
  ctx.waitUntil(Promise.all(events.map((e) => handle(env, e, core, origin).catch((err) => {
    console.error("line event", err);
    if (e.replyToken) return reply(env, e.replyToken, `處理時發生錯誤：${err?.message || err}\n請再傳一次，或到後台修改。`);
  }))));
  return new Response("OK");
}

async function handle(env, e, core, origin) {
  if (e.type !== "message" || e.source?.type !== "user") return;
  const uid = e.source.userId;
  const admins = await getAdmins(env);
  const isAdmin = admins.includes(uid);
  const msg = e.message;

  if (!isAdmin) {
    // 只處理綁定碼，其他訊息完全不回應
    const t = msg.type === "text" ? msg.text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s/g, "") : "";
    const code = t.match(/^(?:綁定)?(\d{6})$/)?.[1];
    if (!code) return;
    const ok = await stGet(env, `line:bind:${code}`);
    if (!ok) return reply(env, e.replyToken, "綁定碼不對或已經過期，請到後台重新產生。");
    await stDel(env, `line:bind:${code}`);
    await stPut(env, "line:admins", JSON.stringify([...admins, uid]));
    return reply(env, e.replyToken, `綁定完成！之後你在這裡傳的物件資料會直接上架到網站。\n\n${HELP}`);
  }

  if (msg.type === "image") return handleImage(env, e, uid, core);
  if (msg.type !== "text") return reply(env, e.replyToken, "目前只看得懂文字和照片喔。");
  const text = msg.text.trim();
  const out = await handleText(env, uid, text, core, origin);
  if (out) return reply(env, e.replyToken, out);
}

const HELP = `【怎麼用】
1. 新增物件：直接貼上記事本的物件資料，會自動上架，並回覆物件編號。
2. 加照片：新增或查詢物件後 30 分鐘內傳照片，會加到那一間（第一張是封面）。
3. 改狀態：傳「A123 自租下」（也可以用 收定、簽約、自住下、禁上各大平台、不合作、暫不行銷、上架、收斡旋、沒定）。
   簽約可以順便寫租期：「A123 簽約 2026/1/1-2027/12/31」，到期前 2 週會提醒你。
   收斡旋可以順便寫客人要談什麼：「A123 收斡旋 想談 16000 含管理費」。
4. 改資料：傳「A123 租金 15000」或「A123」換行後貼要改的欄位。
5. 查詢：傳「A123」看這間的資料。
6. 群組公告：把群組裡「@All 自租下／自住下／釋出／資訊更新／不合作／可以行銷／不能行銷＋地址」的公告轉傳過來，會照地址找到物件並更新（不能行銷＝暫不行銷）。

其他指令：清單、檢查、租約（快到期的簽約物件）、範本、說明`;

const TEMPLATE = `標題：
地址：
格局：2房2廳1衛
坪數：
樓層：6/12
型態：電梯大樓
租金：
管理費：
車位：平面式（2500元/月）
寵物：可貓
特色：可開伙、有陽台、可申請租補
設備：冷氣、洗衣機、冰箱
說明：
⚠️ 注意事項
備註：（內部用，不會顯示在網站上）`;

const fmt = (n) => (n === "" || n == null ? "" : Number(n).toLocaleString("en-US"));
const ID_RE = /^([A-Za-z]{1,3}\d{1,6})(?=$|[\s:,，]|[一-龥])/;

async function handleText(env, uid, text, core, origin) {
  const cmd = text.replace(/\s+/g, "");
  if (/^(說明|幫助|help|\?|？|指令)$/i.test(cmd)) return HELP;
  if (/^(範本|格式|模板)$/.test(cmd)) return `可以照這個格式填，不用每一欄都有，也可以直接貼記事本原文：\n\n${TEMPLATE}`;
  if (/^(清單|列表|物件清單)$/.test(cmd)) return listText(await core.readAll(env));
  if (/^(檢查|每日檢查)$/.test(cmd)) return checkText(await core.dailyCheck(env, { push: false }));
  if (/^(下架)$/.test(cmd)) return `要下架哪一間？請傳「物件編號 狀態」，例如「A123 自租下」。狀態可以用：${OFF_MARKET.join("、")}`;
  if (/^(租約|到期|租約到期)$/.test(cmd)) return leaseText(core.leasesDue(await core.readAll(env)));

  // 群組公告（@All 自租下／釋出／資訊更新…＋地址）：轉傳過來就照公告更新網站
  if (isAnnouncement(text)) {
    const at = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
    return announceText(await applyAnnouncement(env, core, text, { at, applyEdit }));
  }

  const idm = text.match(ID_RE);
  if (idm) {
    const id = idm[1].toUpperCase();
    const l = await core.readOne(env, id);
    const rest = text.slice(idm[0].length).replace(/^[\s:,，]+/, "").trim();
    if (!l) {
      // 編號開頭的新物件（例如記事本裡自己的編號）：直接用這個編號新增
      if (looksLikeListing(text)) return createFromText(env, uid, rest, core, origin, id);
      return `找不到物件 ${id}。傳「清單」可以看所有物件編號。`;
    }
    await stPut(env, `line:target:${uid}`, id, TARGET_TTL);
    if (!rest) return summary(l, core, origin) + "\n\n接下來 30 分鐘內傳的照片會加到這一間。";

    const r0 = rest.replace(/\s/g, "").replace(/^🈲上?/, "禁上");
    const st = STATUSES.find((s) => r0 === s || r0 === `改${s}` || r0 === `狀態${s}` || rest.replace(/\s/g, "") === s || rest.replace(/\s/g, "") === `改${s}` || rest.replace(/\s/g, "") === `狀態${s}`);
    if (st) {
      await core.setStatus(env, id, st);
      return statusReply(id, st, l, origin);
    }
    // 「A123 簽約 2026/1/1-2027/12/31」「A123 收斡旋 想談 16000」：改狀態，順便記下租期或要談的內容
    const sm = /^(?:改|狀態)?\s*(簽約|收斡旋)\s*[:：]?\s*([\s\S]+)$/.exec(rest);
    if (sm) {
      const [, st2, extra] = sm;
      if (st2 === "簽約") {
        const ds = leaseDates(extra);
        if (!ds) return `看不懂租約期間。可以這樣寫：\n${id} 簽約 2026/1/1-2027/12/31\n或只寫到期日：${id} 簽約 到 2027/12/31`;
        Object.assign(l, ds);
      } else l.negotiation = extra.trim().slice(0, 1000);
      await core.save(env, id, l, st2);
      return statusReply(id, st2, l, origin);
    }
    if (/^下架$/.test(rest)) return `${id} 要改成哪個狀態？例如「${id} 收定」、「${id} 簽約 2026/1/1-2027/12/31」、「${id} 自租下」。可以用：${OFF_MARKET.join("、")}`;
    if (/^(刪除照片|照片清空|清空照片)$/.test(rest.replace(/\s/g, ""))) {
      await core.save(env, id, { ...l, photos: [] }, l.status);
      return `${id} 的照片都清掉了，可以重新傳照片。`;
    }
    if (/^刪除$/.test(rest)) return `為了安全，刪除物件請到後台操作：${origin}/admin.html\n只是不想讓它出現在網站上的話，改狀態就好，例如「${id} 自租下」。`;

    // 改資料：「A123 租金 15000」也接受沒有冒號的寫法
    const normalized = rest.replace(/^([一-龥]{1,6})\s+(?=\S)/, "$1：");
    const { fields, warnings } = parseListingText(normalized, { explicitOnly: true });
    const changed = applyEdit(l, fields);
    if (!changed.length) return `看不懂要改什麼。可以這樣寫：\n${id} 租金 15000\n${id} 車位 機械式上層 1500元/月\n${id} 寵物 可貓`;
    const saved = await core.save(env, id, l, fields.status || l.status);
    return `${id} 已更新：${changed.join("、")}${warnings.length ? `\n\n⚠️ ${warnings.join("\n⚠️ ")}` : ""}\n\n${problemsText(saved, core)}`.trim();
  }

  if (!looksLikeListing(text)) {
    return `這段看起來不像物件資料（至少要有租金、區域、格局其中兩項）。\n傳「說明」看怎麼用，傳「範本」拿填寫格式。`;
  }
  return createFromText(env, uid, text, core, origin);
}

function looksLikeListing(text) {
  const { fields } = parseListingText(text);
  return text.length >= 8 && ["rent", "district", "layout", "type", "address"].filter((k) => fields[k]).length >= 2;
}

// 新增物件
async function createFromText(env, uid, text, core, origin, forcedId) {
  const { fields, warnings } = parseListingText(text);
  const data = {
    ...fields,
    title: fields.title || autoTitle(fields),
    features: fields.features || [], pending: fields.pending || [], equipment: fields.equipment || [], includes: fields.includes || [],
    note: [fields.note, `【LINE 原文 ${new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ")}】\n${text}`].filter(Boolean).join("\n\n"),
    photos: [],
  };
  const created = await core.create(env, data, fields.status || "上架", forcedId || fields.id);
  await stPut(env, `line:target:${uid}`, created.id, TARGET_TTL);
  const probs = core.problemsOf(created).filter((p) => p !== "沒有照片");
  const blocking = probs.filter((p) => !p.startsWith("待確認"));
  const head = blocking.length
    ? `已存成 ${created.id}，但還不會出現在網站上，因為：\n・${blocking.join("\n・")}\n補資料請傳「${created.id} 欄位 內容」，例如「${created.id} 租金 15000」。`
    : created.status === "上架" ? `✅ 已上架 ${created.id}\n${origin}/#/${created.id}` : `已存成 ${created.id}（狀態：${created.status}）`;
  return [
    head,
    "",
    summary(created, core, origin, { brief: true }),
    warnings.length ? `\n⚠️ ${warnings.join("\n⚠️ ")}` : "",
    probs.some((p) => p.startsWith("待確認")) ? `\n待確認的項目網站上先當作「不可」。確認後傳「${created.id} 特色 可養貓」這樣更新。` : "",
    "\n📷 接下來 30 分鐘內傳照片，會加到這一間。",
  ].filter((x) => x !== "").join("\n");
}

// 把解析出來的欄位套到現有物件上，回傳改了哪些欄位
export function applyEdit(l, f) {
  const changed = [];
  const names = {
    title: "標題", address: "地址", district: "行政區", mrt: "捷運站", type: "類型", building: "型態", layout: "格局", rooms: "房數",
    sizePing: "坪數", floor: "樓層", totalFloors: "總樓層", rent: "租金", mgmtFee: "管理費", mgmtPeriod: "管理費繳法", parking: "車位", parkingFee: "車位另租",
    gender: "性別", description: "介紹", note: "備註", landlord: "房東", rooftop: "頂加", community: "社區", location: "網站位置",
    lineHolder: "誰有屋主賴", developer: "開發業務",
  };
  for (const k of Object.keys(names)) {
    if (k in f && f[k] !== l[k]) { l[k] = f[k]; changed.push(names[k]); }
  }
  if (f.features || f.noFeatures || f.pending) {
    const feats = new Set(l.features || []), pend = new Set(l.pending || []);
    for (const x of f.features || []) { feats.add(x); pend.delete(x); }
    for (const x of f.noFeatures || []) { feats.delete(x); pend.delete(x); }
    for (const x of f.pending || []) { feats.delete(x); pend.add(x); }
    l.features = [...feats]; l.pending = [...pend];
    changed.push("特色");
  }
  if (f.equipment) { l.equipment = [...new Set([...(l.equipment || []), ...f.equipment])]; changed.push("設備"); }
  if (f.includes) { l.includes = [...new Set([...(l.includes || []), ...f.includes])]; changed.push("租金包含"); }
  if (f.status && f.status !== l.status) changed.push("狀態");
  return changed;
}

function summary(l, core, origin, { brief = false } = {}) {
  const park = l.parking ? `${l.parking}${Number(l.parkingFee) > 0 ? `（另租 ${fmt(l.parkingFee)} 元/月）` : "（含在租金內）"}` : "無";
  const lines = [
    brief ? "" : `${l.id}｜${l.status}`,
    `標題：${l.title || "（未填）"}`,
    `區域：${(l.address?.includes(l.district) ? l.address : [l.district, l.address].filter(Boolean).join(" ")) || "（未填）"}`,
    `格局：${[l.layout || l.type, l.sizePing ? `${l.sizePing}坪` : "", l.floor ? `${l.floor}${l.totalFloors ? "/" + l.totalFloors : ""}樓` : "", l.building].filter(Boolean).join("・") || "（未填）"}`,
    `租金：${l.rent ? fmt(l.rent) + " 元" : "（未填）"}${Number(l.mgmtFee) > 0 ? `＋管理費 ${fmt(l.mgmtFee)} 元${l.mgmtPeriod ? `（${l.mgmtPeriod}）` : ""}` : ""}`,
    `車位：${park}`,
    l.features?.length ? `特色：${l.features.join("、")}` : "",
    l.pending?.length ? `待確認：${l.pending.join("、")}` : "",
    l.gender && l.gender !== "男女皆可" ? `性別：${l.gender}` : "",
    `照片：${(l.photos || []).length} 張`,
    !brief && l.lineHolder ? `屋主賴：${l.lineHolder}` : "",
    !brief && l.developer ? `開發：${l.developer}` : "",
    !brief && l.status === "簽約" ? `租約：${l.leaseStart || "？"} ~ ${l.leaseEnd || "？（還沒填到期日）"}` : "",
    !brief && l.status === "收斡旋" && l.negotiation ? `斡旋內容：${l.negotiation}` : "",
  ].filter(Boolean);
  if (!brief) {
    const probs = core.problemsOf(l);
    if (probs.length) lines.push(`需要處理：${probs.join("、")}`);
    if (isOnMarket(l.status)) lines.push(`${origin}/#/${l.id}`);
  }
  return lines.join("\n");
}

function problemsText(l, core) {
  const probs = core.problemsOf(l).filter((p) => p !== "沒有照片");
  const blocking = probs.filter((p) => !p.startsWith("待確認"));
  if (!isOnMarket(l.status)) return `目前狀態：${l.status}（網站上不顯示）`;
  if (blocking.length) return `還不會出現在網站上，因為：${blocking.join("、")}`;
  return "網站上已經是最新資料。";
}

function listText(all) {
  const on = all.filter((l) => isOnMarket(l.status)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const off = all.length - on.length;
  if (!all.length) return "目前還沒有物件。直接貼上物件資料就能新增。";
  const rows = on.slice(0, 40).map((l) => `${l.id} ${l.title?.includes(l.district) ? "" : l.district || ""} ${l.title || ""} ${l.rent ? fmt(l.rent) : ""}`.replace(/\s+/g, " ").trim());
  return `上架中 ${on.length} 間、已下架 ${off} 間\n\n${rows.join("\n")}${on.length > 40 ? `\n…還有 ${on.length - 40} 間，請到後台查看` : ""}`;
}

function statusReply(id, st, l, origin) {
  if (st === "上架") return `${id} 已重新上架。\n${origin}/#/${id}`;
  if (st === "收斡旋") return `${id} 已改成「收斡旋」，網站上照常顯示。${l.negotiation ? `\n要談的：${l.negotiation}` : `\n要記下客人想談什麼，可以傳「${id} 收斡旋 想談 16000」。`}`;
  if (st === "沒定") return `${id} 已改成「沒定」，網站上照常顯示，繼續招租。\n${origin}/#/${id}`;
  if (st === "收定") return `${id} 已改成「收定」，網站上不會再顯示這間。\n簽約後傳「${id} 簽約 2026/1/1-2027/12/31」；客人或屋主反悔就傳「${id} 沒定」重新上架。`;
  if (st === "簽約") return l.leaseEnd
    ? `${id} 已改成「簽約」，網站上不會再顯示這間。\n租約 ${l.leaseStart || "？"} ~ ${l.leaseEnd}，到期前 2 週會提醒你聯繫屋主。`
    : `${id} 已改成「簽約」，網站上不會再顯示這間。\n⚠️ 還沒填租約期間，到期前沒辦法提醒你。請傳「${id} 簽約 2026/1/1-2027/12/31」。`;
  return `${id} 已改成「${st}」，網站上不會再顯示這間。`;
}

// 「2026/1/1-2027/12/31」「115/1/1~116/12/31」「到 2027/12/31」→ { leaseStart, leaseEnd }
function leaseDates(text) {
  const ds = [...String(text).matchAll(/(\d{2,4})\s*[./年-]\s*(\d{1,2})\s*[./月-]\s*(\d{1,2})\s*日?/g)].map(([, y, m, d]) => {
    let yy = Number(y); if (yy < 1000) yy += 1911; // 民國年
    const iso = `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return isNaN(Date.parse(iso)) ? null : iso;
  });
  if (!ds.length || ds.includes(null)) return null;
  return ds.length >= 2 ? { leaseStart: ds[0], leaseEnd: ds[1] } : { leaseStart: "", leaseEnd: ds[0] };
}

function leaseText(due) {
  if (!due.length) return "最近 60 天內沒有要到期的簽約物件。";
  return `簽約物件・60 天內到期：\n\n${due.map(({ l, left }) => `${l.id} ${l.title || ""}\n・${l.leaseEnd} 到期（${left > 0 ? `剩 ${left} 天` : left === 0 ? "今天" : `已過 ${-left} 天`}）${l.lineHolder ? `・屋主賴：${l.lineHolder}` : ""}`).join("\n\n")}`;
}

export function checkText(c) {
  const head = `每日檢查｜上架中 ${c.online} 間、已下架 ${c.offline} 間`;
  if (!c.issues.length) return `${head}\n全部沒問題 ✅`;
  return `${head}\n有 ${c.issues.length} 間需要處理：\n\n${c.issues.slice(0, 30).map((x) => `${x.id} ${x.title || ""}\n・${x.problems.join("\n・")}`).join("\n\n")}`;
}

// ---------- 照片 ----------
async function handleImage(env, e, uid, core) {
  const set = e.message.imageSet; // 一次傳多張時 LINE 會給 { id, index, total }
  const isLast = !set || set.index === set.total;
  const id = await stGet(env, `line:target:${uid}`);
  if (!id) {
    if (isLast) return reply(env, e.replyToken, "不知道照片要加到哪一間。請先傳物件編號（例如「A123」）或新的物件資料，再傳照片。");
    return;
  }
  const res = await fetch(`${env.LINE_DATA_BASE || "https://api-data.line.me"}/v2/bot/message/${e.message.id}/content`, {
    headers: { authorization: `Bearer ${clean(env.LINE_CHANNEL_ACCESS_TOKEN)}` },
  });
  if (!res.ok) throw new Error(`下載照片失敗（${res.status}）`);
  const type = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type] || "jpg";
  const buf = await res.arrayBuffer();
  const key = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await env.PHOTOS.put(`photo:${key}`, buf, { metadata: { type: ext === "jpg" ? "image/jpeg" : type } });
  let count = await core.appendPhoto(env, id, `/photos/${key}`, MAX_PHOTOS);
  await stPut(env, `line:target:${uid}`, id, TARGET_TTL);
  if (count === null) {
    await env.PHOTOS.delete(`photo:${key}`);
    if (isLast) return reply(env, e.replyToken, `${id} 已經有 ${MAX_PHOTOS} 張照片，沒有再加。要換照片請到後台。`);
    return;
  }
  if (isLast) {
    // 同一批的其他照片可能還在存，稍等一下再數
    if (set && set.total > 1) { await new Promise((r) => setTimeout(r, 2000)); count = ((await core.readOne(env, id))?.photos || []).length; }
    const tail = set ? `收到 ${set.total} 張照片` : "收到照片";
    return reply(env, e.replyToken, `${tail}，已加到 ${id}（目前共 ${count} 張，第一張是封面）。\n要調整順序或刪除照片請到後台。`);
  }
}

export { PARKING_TYPES };
