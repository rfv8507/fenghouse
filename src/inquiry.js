// 找房需求進度：Tally 表單送出時通知網站（Webhook），後台更新進度，客人登入後在「我的帳號」看得到
// 需要祕密變數 TALLY_SIGNING_SECRET（Tally 表單 Integrations → Webhooks 設定的 Signing secret）
// Tally 表單要加一個隱藏欄位 member，網站會把登入客人的會員代碼帶進去
import { pushToAdmins } from "./line.js";

export const INQUIRY_STEPS = ["已收到", "整理中", "已傳物件", "約看房", "已成交", "已結案"];
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function hmacRaw(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(msg));
}
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const tallySecret = (env) => String(env.TALLY_SIGNING_SECRET || "").trim().replace(/^["']|["']$/g, "");
export const tallyConfigured = (env) => !!tallySecret(env);

// 會員代碼：LINE 使用者識別碼加上簽章，避免別人亂填
export async function memberRef(env, uid) {
  const sig = b64(await hmacRaw(`${env.SESSION_SECRET || ""}|member`, uid)).replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  return `${uid}.${sig}`;
}
async function memberFromRef(env, ref) {
  const [uid, sig] = String(ref || "").trim().split(".");
  if (!uid || !sig) return "";
  return (await memberRef(env, uid)) === `${uid}.${sig}` ? uid : "";
}

const answerText = (f) => {
  let v = f.value;
  if (Array.isArray(v) && f.options) v = v.map((id) => (f.options.find((o) => o.id === id) || {}).text || id);
  if (Array.isArray(v)) v = v.map((x) => (typeof x === "object" && x ? x.name || x.url || JSON.stringify(x) : x)).join("、");
  return v == null ? "" : String(v).trim();
};

// POST /api/tally/webhook
export async function tallyWebhook(request, env, ctx) {
  const raw = await request.text();
  const secret = tallySecret(env);
  if (!secret) return json({ error: "TALLY_SIGNING_SECRET 尚未設定" }, 503);
  const want = b64(await hmacRaw(secret, raw));
  if ((request.headers.get("tally-signature") || "") !== want) return json({ error: "簽章不正確" }, 401);
  const body = JSON.parse(raw || "{}");
  const d = body.data || {};
  const id = String(d.responseId || d.submissionId || body.eventId || "").slice(0, 60);
  if (!id) return json({ ok: true, skipped: "no id" });
  const fields = Array.isArray(d.fields) ? d.fields : [];
  const hidden = fields.find((f) => f.type === "HIDDEN_FIELDS" && /^member$/i.test(f.label));
  const uid = hidden ? await memberFromRef(env, answerText(hidden)) : "";
  const answers = fields.filter((f) => f.type !== "HIDDEN_FIELDS" && f.label)
    .map((f) => [String(f.label).slice(0, 40), answerText(f).slice(0, 300)]).filter(([, v]) => v);
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO inquiries (id, user_id, created_at, updated_at, status, message, answers)
      VALUES (?, ?, ?, ?, ?, '', ?) ON CONFLICT(id) DO NOTHING`)
    .bind(id, uid || null, d.createdAt || now, now, INQUIRY_STEPS[0], JSON.stringify(answers).slice(0, 6000)).run();
  const brief = answers.slice(0, 4).map(([k, v]) => `${k}：${v}`).join("\n");
  ctx.waitUntil(pushToAdmins(env, `📝 新的找房需求${uid ? "（會員）" : ""}\n${brief}\n\n到後台「找房需求」更新進度`).catch(() => {}));
  return json({ ok: true });
}

const row = (r) => ({
  id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, status: r.status, message: r.message || "",
  member: !!r.user_id, answers: JSON.parse(r.answers || "[]"),
});

// 客人自己的需求（不含填寫內容以外的內部資訊）
export async function myInquiries(env, uid) {
  const { results } = await env.DB.prepare("SELECT id, created_at, updated_at, status, message FROM inquiries WHERE user_id = ? ORDER BY created_at DESC LIMIT 20").bind(uid).all();
  return results.map((r) => ({ id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, status: r.status, message: r.message || "" }));
}

// 後台：GET /api/admin/inquiries、PATCH /api/admin/inquiries/:id
export async function adminInquiries(request, env, path) {
  if (path === "inquiries" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM inquiries ORDER BY created_at DESC LIMIT 200").all();
    return json({ steps: INQUIRY_STEPS, configured: tallyConfigured(env), webhookUrl: `${new URL(request.url).origin}/api/tally/webhook`, inquiries: results.map(row) });
  }
  // 後台手動新增客人需求（Tally 還沒接好時用）：名字＋一句條件
  if (path === "inquiries" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 40), need = String(body.need || "").trim().slice(0, 300);
    if (!need) return json({ error: "請填客人的需求條件" }, 400);
    const now = new Date().toISOString();
    const id = `m-${Date.now().toString(36)}`;
    const answers = [["姓名", name || "（沒填名字）"], ["需求", need]];
    await env.DB.prepare("INSERT INTO inquiries (id, user_id, created_at, updated_at, status, message, answers) VALUES (?, NULL, ?, ?, ?, '', ?)")
      .bind(id, now, now, INQUIRY_STEPS[1], JSON.stringify(answers)).run();
    return json({ inquiry: row({ id, created_at: now, updated_at: now, status: INQUIRY_STEPS[1], message: "", answers: JSON.stringify(answers) }) }, 201);
  }
  const m = path.match(/^inquiries\/([^/]+)$/);
  if (m && request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    const cur = await env.DB.prepare("SELECT * FROM inquiries WHERE id = ?").bind(decodeURIComponent(m[1])).first();
    if (!cur) return json({ error: "找不到這筆需求" }, 404);
    const status = INQUIRY_STEPS.includes(body.status) ? body.status : cur.status;
    const message = typeof body.message === "string" ? body.message.trim().slice(0, 300) : cur.message;
    // 「需求」那一行可以改（手動新增的條件，或補充 Tally 表單沒寫到的）
    let answers = cur.answers;
    if (typeof body.need === "string") {
      const list = JSON.parse(cur.answers || "[]").filter(([k]) => k !== "需求");
      if (body.need.trim()) list.push(["需求", body.need.trim().slice(0, 300)]);
      answers = JSON.stringify(list);
    }
    const now = new Date().toISOString();
    await env.DB.prepare("UPDATE inquiries SET status = ?, message = ?, answers = ?, updated_at = ? WHERE id = ?").bind(status, message, answers, now, cur.id).run();
    return json({ inquiry: row({ ...cur, status, message, answers, updated_at: now }) });
  }
  if (m && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM inquiries WHERE id = ?").bind(decodeURIComponent(m[1])).run();
    return json({ ok: true });
  }
  return null;
}
