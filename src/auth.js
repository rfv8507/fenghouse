import { memberRef, myInquiries, tallyConfigured } from "./inquiry.js";
// 豐找房 客人帳號：用 LINE 登入（LINE Login 頻道），收藏存在 D1
// 需要祕密變數 LINE_LOGIN_CHANNEL_ID、LINE_LOGIN_CHANNEL_SECRET（跟 LINE 小幫手的 Messaging API 頻道是不同的頻道）
// 只存：LINE 使用者識別碼、顯示名稱、大頭貼網址、收藏的物件編號。不存電話、Email。

const USER_DAYS = 60;
const MAX_FAVORITES = 300;
const ID_RE = /^[\w-]{1,20}$/;
const enc = new TextEncoder();

const clean = (v) => String(v || "").trim().replace(/^["']|["']$/g, "").trim();
const loginId = (env) => clean(env.LINE_LOGIN_CHANNEL_ID);
const loginSecret = (env) => clean(env.LINE_LOGIN_CHANNEL_SECRET);
export const lineLoginConfigured = (env) => !!(loginId(env) && loginSecret(env));
const LINE_AUTH = (env) => env.LINE_LOGIN_AUTH_BASE || "https://access.line.me";
const LINE_API = (env) => env.LINE_LOGIN_API_BASE || "https://api.line.me";

async function sign(env, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`${env.SESSION_SECRET || ""}|user|${loginSecret(env)}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const cookie = (request, name) => {
  const m = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : "";
};
const rand = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
});
const redirect = (to, cookies = []) => {
  const h = new Headers({ location: to, "cache-control": "no-store" });
  cookies.forEach((c) => h.append("set-cookie", c));
  return new Response(null, { status: 302, headers: h });
};
const userCookie = (v, maxAge) => `fzf_user=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const oauthCookie = (v, maxAge) => `fzf_oauth=${v}; Path=/api/auth/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// 登入後回到原本的頁面（只接受站內的 #/ 路徑）
const safeNext = (s) => (/^#\/[\w\-/%]{0,60}$/.test(s || "") ? s : "#/account");

export async function currentUser(request, env) {
  const v = cookie(request, "fzf_user");
  if (!v || !lineLoginConfigured(env)) return null;
  const [uid, exp, sig] = v.split(".");
  if (!uid || !exp || !sig || Number(exp) < Date.now()) return null;
  if (!safeEqual(sig, await sign(env, `${uid}.${exp}`))) return null;
  return env.DB.prepare("SELECT id, name, picture FROM users WHERE id = ?").bind(uid).first();
}

// GET /api/auth/line/start?next=#/saved
async function start(request, env) {
  const url = new URL(request.url);
  if (!lineLoginConfigured(env)) return redirect(`/?login=off#/account`);
  // Channel ID 是 LINE Login 頻道 Basic settings 裡的 10 位數字（不是 U 開頭的使用者 ID）
  if (!/^\d{6,15}$/.test(loginId(env))) return redirect(`/?login=badid#/account`);
  const state = rand(), nonce = rand();
  const next = safeNext(url.searchParams.get("next"));
  const auth = new URL(`${LINE_AUTH(env)}/oauth2/v2.1/authorize`);
  auth.search = new URLSearchParams({
    response_type: "code", client_id: loginId(env), redirect_uri: `${url.origin}/api/auth/line/callback`,
    state, scope: "profile openid", nonce,
  }).toString();
  return redirect(auth.toString(), [oauthCookie(encodeURIComponent(`${state}.${nonce}.${next}`), 600)]);
}

// GET /api/auth/line/callback?code=&state=
async function callback(request, env) {
  const url = new URL(request.url);
  const [state, nonce, next] = cookie(request, "fzf_oauth").split(".");
  const back = (flag) => redirect(`/?login=${flag}${safeNext(next)}`, [oauthCookie("", 0)]);
  if (url.searchParams.get("error")) return back("cancel");
  const code = url.searchParams.get("code");
  if (!code || !state || url.searchParams.get("state") !== state) return back("fail");

  const tokRes = await fetch(`${LINE_API(env)}/oauth2/v2.1/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: `${url.origin}/api/auth/line/callback`,
      client_id: loginId(env), client_secret: loginSecret(env),
    }),
  });
  const tok = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !tok.id_token) { console.error("LINE token", tokRes.status, JSON.stringify(tok)); return back("fail"); }

  const verRes = await fetch(`${LINE_API(env)}/oauth2/v2.1/verify`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: tok.id_token, client_id: loginId(env), nonce }),
  });
  const p = await verRes.json().catch(() => ({}));
  if (!verRes.ok || !p.sub) { console.error("LINE verify", verRes.status, JSON.stringify(p)); return back("fail"); }

  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO users (id, name, picture, created_at, last_login) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, picture = excluded.picture, last_login = excluded.last_login`)
    .bind(p.sub, String(p.name || "").slice(0, 60), String(p.picture || "").slice(0, 300), now, now).run();
  const exp = String(Date.now() + USER_DAYS * 864e5);
  const value = `${p.sub}.${exp}.${await sign(env, `${p.sub}.${exp}`)}`;
  return redirect(`/?login=ok${safeNext(next)}`, [oauthCookie("", 0), userCookie(value, USER_DAYS * 86400)]);
}

async function favorites(env, uid) {
  const { results } = await env.DB.prepare("SELECT listing_id FROM favorites WHERE user_id = ? ORDER BY created_at").bind(uid).all();
  return results.map((r) => r.listing_id);
}

// 路由：/api/auth/*、/api/me、/api/favorites*
export async function accountRoutes(request, env, p, isAdmin) {
  const m = request.method;
  if (p === "/api/auth/line/start" && m === "GET") return start(request, env);
  if (p === "/api/auth/line/callback" && m === "GET") return callback(request, env);
  if (p === "/api/auth/logout" && m === "POST") return json({ ok: true }, 200, { "set-cookie": userCookie("", 0) });

  if (p === "/api/me" && m === "GET") {
    const user = await currentUser(request, env);
    return json({
      user: user ? { name: user.name, picture: user.picture } : null,
      favorites: user ? await favorites(env, user.id) : [],
      inquiries: user ? await myInquiries(env, user.id) : [],
      member: user ? await memberRef(env, user.id) : "",
      admin: await isAdmin(request, env),
      lineLogin: lineLoginConfigured(env),
      progress: tallyConfigured(env),
    });
  }

  if (!p.startsWith("/api/favorites") && p !== "/api/me/delete") return null;
  const user = await currentUser(request, env);
  if (!user) return json({ error: "請先登入" }, 401, { "set-cookie": userCookie("", 0) });

  // 刪除帳號：資料全部清掉
  if (p === "/api/me/delete" && m === "POST") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM favorites WHERE user_id = ?").bind(user.id),
      env.DB.prepare("UPDATE inquiries SET user_id = NULL WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
    ]);
    return json({ ok: true }, 200, { "set-cookie": userCookie("", 0) });
  }
  // 登入時把這台裝置上的收藏合併進帳號
  if (p === "/api/favorites/merge" && m === "POST") {
    const body = await request.json().catch(() => ({}));
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((x) => typeof x === "string" && ID_RE.test(x)).slice(0, MAX_FAVORITES);
    const now = new Date().toISOString();
    if (ids.length) await env.DB.batch(ids.map((id) => env.DB.prepare(
      "INSERT OR IGNORE INTO favorites (user_id, listing_id, created_at) VALUES (?, ?, ?)").bind(user.id, id, now)));
    return json({ favorites: await favorites(env, user.id) });
  }
  const one = p.match(/^\/api\/favorites\/([^/]+)$/);
  if (one) {
    const id = decodeURIComponent(one[1]);
    if (!ID_RE.test(id)) return json({ error: "物件編號不正確" }, 400);
    if (m === "PUT") {
      const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM favorites WHERE user_id = ?").bind(user.id).first();
      if (n >= MAX_FAVORITES) return json({ error: `收藏最多 ${MAX_FAVORITES} 間` }, 400);
      await env.DB.prepare("INSERT OR IGNORE INTO favorites (user_id, listing_id, created_at) VALUES (?, ?, ?)").bind(user.id, id, new Date().toISOString()).run();
      return json({ ok: true });
    }
    if (m === "DELETE") {
      await env.DB.prepare("DELETE FROM favorites WHERE user_id = ? AND listing_id = ?").bind(user.id, id).run();
      return json({ ok: true });
    }
  }
  if (p === "/api/favorites" && m === "GET") return json({ favorites: await favorites(env, user.id) });
  return json({ error: "找不到這個網址" }, 404);
}
