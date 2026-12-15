(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => (n === "" || n == null ? "—" : Number(n).toLocaleString("zh-TW"));

  // 選項清單（和前台篩選一致）
  const OPTS = {
    type: ["整層住家", "獨立套房", "分租套房", "雅房", "車位", "其他"],
    building: ["公寓", "電梯大樓", "透天厝", "別墅"],
    gender: ["男女皆可", "限男", "限女"],
    mgmtPeriod: [["", "月繳"], "雙月繳", "季繳", "半年繳", "年繳"],
    parking: [["", "沒有車位"], "平面式", "機械式上層", "機械式中層", "機械式下層", "機械式平移"],
    features: ["可養貓", "可養寵物", "可開伙", "有電梯", "有陽台", "近捷運", "近公車", "高樓層", "可短租", "可申請租補", "可入籍"],
    equipment: ["冷氣", "洗衣機", "冰箱", "熱水器", "天然瓦斯", "網路", "床", "衣櫃", "沙發", "第四台", "電視", "桌椅"],
    includes: ["管理費", "水費", "電費", "網路費", "瓦斯費", "清潔費"],
  };
  const PUBLIC = "上架";
  // 狀態分兩組：上架中（網站看得到）、下架（網站看不到）。以伺服器給的為準
  let onMarket = ["上架", "收斡旋", "沒定"];
  let offMarket = ["收定", "簽約", "自租下", "自住下", "禁上各大平台", "不合作", "暫不行銷"];
  let statuses = [...onMarket, ...offMarket];
  let LEASE_DAYS = 14;
  const isOn = (l) => onMarket.includes(l.status);
  const STATUS_HINT = {
    上架: "網站上顯示這間。",
    收斡旋: "客人在談條件，網站照常顯示。下面記下客人想談什麼。",
    沒定: "收定後客人或屋主反悔、沒收定金，網站照常顯示，繼續招租。",
    收定: "網站上不顯示。之後簽約就改成「簽約」；客人或屋主反悔就改成「沒定」，會重新上架。",
    簽約: "網站上不顯示。填好租約期間，到期前 2 週 LINE 小幫手會提醒你。",
  };
  let listings = [];
  let tab = "all";
  // 物件列表分頁：每頁 30 間；換分頁標籤或搜尋時回到第 1 頁，存檔、改狀態後留在原本那頁
  const PER_PAGE = 30;
  let page = 1;
  let editing = null; // 正在編輯的物件（新增時為 {}）
  let photos = [];
  let dirty = false;

  // ---- API ----
  async function api(path, opts = {}) {
    const res = await fetch(`/api/admin/${path}`, {
      credentials: "same-origin",
      ...opts,
      headers: opts.body && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : opts.headers,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "login") { showLogin(); throw new Error("請重新登入"); }
    if (!res.ok) throw new Error(data.error || `發生錯誤（${res.status}）`);
    return data;
  }

  const toastEl = $("#toast");
  let toastTimer;
  function toast(msg, bad = false) {
    toastEl.textContent = msg;
    toastEl.classList.toggle("bad", bad);
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3200);
  }

  // ---- 登入 ----
  function showLogin() { $("#app").hidden = true; $("#login").hidden = false; $("#pw").focus(); }
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#login-error").textContent = "";
    const btn = e.submitter; btn.disabled = true;
    try {
      await api("login", { method: "POST", body: JSON.stringify({ password: $("#pw").value.trim() }) });
      $("#pw").value = "";
      try { await loadAll(); }
      catch (err) {
        throw new Error(err.message === "請重新登入"
          ? "密碼正確，但瀏覽器沒有保存登入狀態。請不要用無痕視窗，並確認瀏覽器沒有封鎖這個網站的 Cookie。"
          : err.message);
      }
    } catch (err) { $("#login-error").textContent = err.message; }
    btn.disabled = false;
  });
  $("#logout").addEventListener("click", async () => { await api("logout", { method: "POST" }).catch(() => {}); showLogin(); });

  // ---- 載入與列表 ----
  let viewsById = {};
  async function loadAll() {
    const [data, st] = await Promise.all([api("listings"), api("stats").catch(() => null)]);
    if (st) renderStats(st);
    statuses = data.statuses || statuses;
    if (data.onMarket) { onMarket = data.onMarket; offMarket = data.offMarket; }
    if (data.leaseNoticeDays) LEASE_DAYS = data.leaseNoticeDays;
    listings = data.listings;
    $("#login").hidden = true; $("#app").hidden = false;
    renderCheck(data.lastCheck);
    api("line").then(renderLine).catch(() => {});
    api("threads").then(renderThreads).catch(() => {});
    api("inquiries").then(renderInq).catch(() => {});
    fillDatalists();
    render();
  }

  // 只有「上架中」的物件出錯才算需要修正（下架的不會出現在網站上）
  const needsFix = (l) => isOn(l) && l.problems.some((p) => !p.startsWith("待確認"));
  const isPending = (l) => isOn(l) && l.problems.some((p) => p.startsWith("待確認"));
  // 上架天數：用上架日期算（沒有就用建立日期），台灣時間
  const todayTW = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
  const daysListed = (l) => {
    const d = l.listedAt || (l.createdAt || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    return Math.max(0, Math.round((Date.parse(todayTW()) - Date.parse(d)) / 864e5));
  };
  const STALE_DAYS = 60;
  const isStale = (l) => isOn(l) && daysListed(l) >= STALE_DAYS;
  // 簽約：租約還剩幾天（沒填到期日＝null）
  const leaseLeft = (l) => (l.status === "簽約" && /^\d{4}-\d{2}-\d{2}$/.test(l.leaseEnd || "") ? Math.round((Date.parse(l.leaseEnd) - Date.parse(todayTW())) / 864e5) : null);
  const leaseSoon = (l) => { const n = leaseLeft(l); return n != null && n <= LEASE_DAYS; };
  const leaseLabel = (n) => (n > 0 ? `剩 ${n} 天` : n === 0 ? "今天到期" : `已過期 ${-n} 天`);
  const TABS = [
    ["all", "全部", () => true],
    ["on", "上架中", isOn],
    ["nego", "收斡旋", (l) => l.status === "收斡旋"],
    ["old", `上架超過 ${STALE_DAYS} 天`, isStale],
    ["off", "已下架", (l) => !isOn(l)],
    ["lease", "租約 2 週內到期", leaseSoon],
    ["fix", "上架中需修正", needsFix],
    ["ask", "上架中待確認", isPending],
  ];

  // ---- 觀看人數 ----
  const fmt = (n) => Number(n || 0).toLocaleString("zh-TW");
  const shiftDay = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  function renderStats(st) {
    const byDay = {};
    st.daily.forEach((r) => { (byDay[r.day] ||= { mobile: { visitors: 0, views: 0 }, desktop: { visitors: 0, views: 0 } })[r.device] = r; });
    const sum = (days) => {
      const o = { mobile: { visitors: 0, views: 0 }, desktop: { visitors: 0, views: 0 } };
      for (let i = 0; i < days; i++) {
        const d = byDay[shiftDay(st.today, -i)];
        if (d) for (const k of ["mobile", "desktop"]) { o[k].visitors += d[k].visitors; o[k].views += d[k].views; }
      }
      return o;
    };
    const all = { mobile: { visitors: 0, views: 0 }, desktop: { visitors: 0, views: 0 } };
    st.total.forEach((r) => { if (all[r.device]) all[r.device] = { visitors: r.visitors || 0, views: r.views || 0 }; });
    const card = (label, o) => {
      const t = o.mobile.visitors + o.desktop.visitors;
      const pm = t ? Math.round((o.mobile.visitors / t) * 100) : 0;
      return `<div class="stat">
        <p class="stat-label">${label}</p>
        <p class="stat-num">${fmt(t)}<small> 人</small></p>
        <div class="split" aria-hidden="true"><span style="width:${pm}%"></span></div>
        <p class="stat-dev"><span><i class="dot m"></i>手機 ${fmt(o.mobile.visitors)} 人</span><span><i class="dot d"></i>電腦 ${fmt(o.desktop.visitors)} 人</span></p>
        <p class="stat-views">瀏覽 ${fmt(o.mobile.views + o.desktop.views)} 頁</p>
      </div>`;
    };
    $("#stat-cards").innerHTML = card("今天", sum(1)) + card("近 7 天", sum(7)) + card("近 30 天", sum(30)) + card("開站以來", all);
    const days = Array.from({ length: 30 }, (_, i) => shiftDay(st.today, i - 29));
    const max = Math.max(1, ...days.map((d) => (byDay[d] ? byDay[d].mobile.visitors + byDay[d].desktop.visitors : 0)));
    $("#stat-chart").innerHTML = `<div class="chart" role="img" aria-label="近 30 天每日訪客人數">${days.map((d) => {
      const v = byDay[d] || { mobile: { visitors: 0 }, desktop: { visitors: 0 } };
      const m = v.mobile.visitors, k = v.desktop.visitors;
      return `<div class="bar" title="${d.slice(5).replace("-", "/")}：手機 ${m} 人，電腦 ${k} 人">
        <span class="b-d" style="height:${(k / max) * 100}%"></span><span class="b-m" style="height:${(m / max) * 100}%"></span>
        <em>${Number(d.slice(8))}</em></div>`;
    }).join("")}</div>
      <p class="legend"><span class="dot m"></span>手機<span class="dot d"></span>電腦<span class="legend-max">最高一天 ${fmt(max)} 人</span></p>`;
    viewsById = {};
    st.perListing.forEach((r) => { (viewsById[r.id] ||= { mobile: 0, desktop: 0 })[r.device] = r.views; });
  }

  function renderCheck(c) {
    if (!c) return;
    const t = new Date(c.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const bad = c.issues.filter((i) => i.problems.some((p) => !p.startsWith("待確認"))).length;
    $("#check-text").innerHTML = `上次檢查 ${esc(t)}：上架中 ${c.online} 間，已下架 ${c.offline} 間。` +
      (bad ? `<strong class="t-bad">${bad} 間上架中的物件需要修正。</strong>` : `<strong class="t-ok">上架中的物件都沒有錯誤。</strong>`);
    $("#check").classList.toggle("has-bad", bad > 0);
  }
  $("#run-check").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { renderCheck(await api("check", { method: "POST" })); toast("檢查完成"); } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  });

  // ---- LINE 小幫手 ----
  function renderLine(info) {
    $("#line-box").hidden = false;
    $("#line-webhook").textContent = info.webhookUrl;
    $("#line-status").innerHTML = !info.configured
      ? `<span class="t-bad">還沒設定</span>：請在 Cloudflare 加上 LINE_CHANNEL_SECRET 和 LINE_CHANNEL_ACCESS_TOKEN`
      : info.admins ? `<span class="t-ok">使用中</span>，已綁定 ${info.admins} 個 LINE 帳號` : `已設定，還沒有綁定任何 LINE 帳號`;
    const t = (ms) => new Date(ms).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    let conn = "";
    if (info.configured) {
      if (info.lastBadSig && (!info.lastOk || info.lastBadSig > info.lastOk))
        conn = `<span class="t-bad">${t(info.lastBadSig)} 收到 LINE 的訊息，但 Channel secret 對不上</span>：請確認 Cloudflare 裡的 LINE_CHANNEL_SECRET 和 LINE Developers「Basic settings」的 Channel secret 一樣，改完要按 Deploy。`;
      else if (info.lastApiError && info.lastApiError.status === 401)
        conn = `<span class="t-bad">小幫手沒辦法回訊息（${t(info.lastApiError.at)}）：Channel access token 不對</span>。請到 LINE Developers「Messaging API」最下面重新 Issue，貼到 Cloudflare 的 LINE_CHANNEL_ACCESS_TOKEN，再按 Deploy。`;
      else if (info.lastApiError)
        conn = `<span class="t-bad">小幫手回訊息失敗（${t(info.lastApiError.at)}，錯誤 ${info.lastApiError.status}）</span>：${esc(info.lastApiError.detail || "")}`;
      else if (info.lastOk) conn = `最近一次收到 LINE 訊息：${t(info.lastOk)}`;
      else conn = `還沒收到過 LINE 的訊息：請確認 LINE Developers 的 Webhook URL 已填好、已打開 Use webhook，並按 Verify 測試。`;
    }
    $("#line-conn").innerHTML = conn;
    $("#line-conn").hidden = !conn;
    $("#line-bind").hidden = !info.configured;
    $("#line-box details").open = !info.configured;
  }
  $("#line-bind").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const { code } = await api("line/bind", { method: "POST" });
      $("#line-code-num").textContent = code;
      $("#line-code").hidden = false;
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  });
  $("#line-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#line-webhook").textContent); toast("已複製"); } catch { toast("無法複製，請手動選取", true); }
  });
  // ---- Threads 每日行銷 ----
  let th = null;
  const hh = (h) => `${String(h).padStart(2, "0")}:00`;
  const dTW = (ms) => new Date(ms).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" });
  function slotState(s) {
    if (!s.done) return `<span class="tag">${s.hour <= th.hour ? "等下一個整點" : "排程中"}</span>`;
    if (s.skipped) return `<span class="tag ask">略過（沒有可發的物件）</span>`;
    if (s.mode === "line") return s.ok ? `<span class="tag ok">已用 LINE 傳草稿</span>` : `<span class="tag bad">LINE 草稿沒傳出去</span>`;
    if (s.ok) return `<span class="tag ok">已發</span>${s.permalink ? ` <a href="${esc(s.permalink)}" target="_blank" rel="noopener">看貼文</a>` : ""}`;
    return s.error ? `<span class="tag bad">失敗</span> <small class="t-bad">${esc(s.error)}</small>` : `<span class="tag ask">發文中…</span>`;
  }
  function renderThreads(d) {
    th = d;
    $("#th-box").hidden = false;
    $("#th-enabled").checked = d.cfg.enabled;
    const who = d.username ? `到 ${d.via === "buffer" ? "" : "@"}${esc(d.username)}` : "";
    const mode = d.connected
      ? `<span class="t-ok">自動發文</span>${who}${d.via === "buffer" ? "（透過 Buffer）" : ""}`
      : d.lineReady ? `<span>LINE 草稿模式</span>（還沒貼 Threads 授權碼，每天由 LINE 小幫手傳草稿給你）` : `<span class="t-bad">還沒設定</span>：請貼上 Threads 授權碼，或先設定 LINE 小幫手`;
    $("#th-status").innerHTML = d.cfg.enabled ? `${mode}・每天 ${d.cfg.min === d.cfg.max ? d.cfg.min : `${d.cfg.min}~${d.cfg.max}`} 篇` : `已關閉`;
    const slots = d.plan?.slots || [];
    $("#th-plan").innerHTML = (d.error ? `<p class="t-bad">最近一次錯誤（${esc(tTW(d.error.at))}）：${esc(d.error.message)}</p>` : "") +
      (slots.length ? `<ul class="th-plan">${slots.map((s) => `<li><span class="th-time">${hh(s.hour)}</span>
        <span class="th-t"><button type="button" class="r-id" data-edit="${esc(s.id)}">${esc(s.id)}</button> ${esc(s.title)}${s.replaced ? `<small>（原本那間已下架，換這間）</small>` : ""}</span>
        <span>${slotState(s)}</span>${!s.done && d.connected ? `<button type="button" class="link" data-th-now="${esc(s.id)}">現在發</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="hint">${d.plan ? "今天沒有可以發的物件。" : d.cfg.enabled ? `今天還沒挑，${hh(d.cfg.hours[0])} 會自動挑好。` : ""}</p>`);
    $("#th-post").hidden = !d.connected;
    const f = $("#th-cfg");
    f.hours.value = d.cfg.hours.join(", "); f.min.value = d.cfg.min; f.max.value = d.cfg.max; f.cooldown.value = d.cfg.cooldown; f.notify.checked = d.cfg.notify;
    $("#th-token-status").innerHTML = d.connected && d.via === "buffer"
      ? `<span class="t-ok">已透過 Buffer 連上</span>${d.username ? ` ${esc(d.username)}` : ""}（不需要授權碼）`
      : d.connected
      ? `<span class="t-ok">已連上</span>${d.username ? ` @${esc(d.username)}` : ""}${d.expiresAt ? `，授權到 ${esc(dTW(d.expiresAt))}（每 5 天自動續期）` : ""}`
      : `還沒貼上授權碼。`;
    $("#th-token-del").hidden = !d.connected;
    $("#th-log").innerHTML = d.log.length ? `<ul class="th-log">${d.log.map((x) => `<li>${esc(tTW(x.at))}　${esc(x.id)} ${esc(x.title)}　${x.ok ? `<span class="t-ok">成功</span>${x.permalink ? ` <a href="${esc(x.permalink)}" target="_blank" rel="noopener">看貼文</a>` : ""}` : `<span class="t-bad">失敗：${esc(x.error || "")}</span>`}</li>`).join("")}</ul>` : `<p class="hint">還沒有發文紀錄。</p>`;
    if (!d.connected && !$("#th-settings").dataset.touched) $("#th-settings").open = !d.lineReady;
  }
  const reloadThreads = () => api("threads").then(renderThreads).catch((err) => toast(err.message, true));
  async function thPost(id, btn) {
    btn.disabled = true;
    toast("發文中，大約要 30 秒到 1 分鐘…");
    try {
      const r = await api("threads/post", { method: "POST", body: JSON.stringify({ id }) });
      toast(r.via === "buffer" ? `${r.id} 已交給 Buffer，2 分鐘內會發到 Threads` : `${r.id} 已發到 Threads`);
    } catch (err) { toast(err.message, true); }
    btn.disabled = false;
    reloadThreads();
  }
  $("#th-post").addEventListener("click", (e) => thPost("", e.target));
  $("#th-plan").addEventListener("click", (e) => {
    const ed = e.target.closest("[data-edit]");
    if (ed) { const l = listings.find((x) => x.id === ed.dataset.edit); if (l) openPreview(l); return; }
    const b = e.target.closest("[data-th-now]");
    if (b) thPost(b.dataset.thNow, b);
  });
  $("#th-replan").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { await api("threads/replan", { method: "POST" }); toast("已重新挑選"); reloadThreads(); } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  });
  $("#th-enabled").addEventListener("change", async (e) => {
    try { await api("threads/config", { method: "PUT", body: JSON.stringify({ enabled: e.target.checked }) }); toast(e.target.checked ? "已開啟" : "已關閉"); reloadThreads(); }
    catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; }
  });
  $("#th-settings").addEventListener("toggle", (e) => { e.target.dataset.touched = "1"; });
  $("#th-cfg").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api("threads/config", { method: "PUT", body: JSON.stringify({ hours: f.hours.value, min: f.min.value, max: f.max.value, cooldown: f.cooldown.value, notify: f.notify.checked }) });
      toast("設定已儲存（明天開始照新時段）"); reloadThreads();
    } catch (err) { toast(err.message, true); }
  });
  $("#th-token").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, btn = e.submitter; btn.disabled = true;
    try {
      const r = await api("threads/token", { method: "POST", body: JSON.stringify({ token: f.token.value, appSecret: f.appSecret.value }) });
      f.reset(); toast(`已連上 Threads${r.username ? ` @${r.username}` : ""}`); reloadThreads();
    } catch (err) { toast(err.message, true); }
    btn.disabled = false;
  });
  $("#th-buffer").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, btn = e.submitter; btn.disabled = true;
    try {
      const r = await api("threads/buffer", { method: "POST", body: JSON.stringify({ apiKey: f.apiKey.value }) });
      f.reset(); toast(`已透過 Buffer 連上 Threads${r.username ? `：${r.username}` : ""}`); reloadThreads();
    } catch (err) { toast(err.message, true); }
    btn.disabled = false;
  });
  $("#th-token-del").addEventListener("click", async () => {
    if (!confirm("移除 Threads 連線？之後會改成每天用 LINE 傳草稿。")) return;
    try { await api("threads/token", { method: "DELETE" }); toast("已移除"); reloadThreads(); } catch (err) { toast(err.message, true); }
  });

  // ---- 找房需求進度 ----
  let inq = { steps: [], inquiries: [] };
  const tTW = (s) => new Date(s).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  function renderInq(data) {
    inq = data;
    // 可以手動新增客人需求，所以這一區一直顯示
    $("#inq-box").hidden = false;
    $("#inq-webhook").textContent = data.webhookUrl;
    const open = data.inquiries.filter((q) => !["已成交", "已結案"].includes(q.status)).length;
    $("#inq-status").innerHTML = `共 ${data.inquiries.length} 筆，處理中 ${open} 筆${data.configured ? "" : "（Tally 表單還沒接上，先用下面手動新增）"}`;
    $("#inq-list").innerHTML = data.inquiries.length ? data.inquiries.map((q) => `
      <details class="inq-row" data-inq="${esc(q.id)}">
        <summary><span class="inq-when">${esc(tTW(q.createdAt))}</span><span class="inq-who">${esc((q.answers[0] || [])[1] || "（未填）")}<small class="inq-crit">${esc(FZMatch.summary(FZMatch.parse(q.answers)) || "條件不足，無法配對")}</small></span>${q.member ? `<span class="tag">會員</span>` : ""}${matchBadge(q)}<span class="inq-st">${esc(q.status)}</span></summary>
        ${matchList(q)}
        <dl class="inq-ans">${q.answers.filter(([k]) => k !== "需求").map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        <div class="inq-edit">
          <label>進度<select data-inq-status>${data.steps.map((s) => `<option ${s === q.status ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
          <label class="grow">需求條件（可以補充或修改）<input data-inq-need value="${esc((q.answers.find(([k]) => k === "需求") || [])[1] || "")}" maxlength="300" placeholder="例如 西屯 2房 可貓 2萬5內"></label>
          <label class="grow">給客人的話（會員在網站上看得到）<input data-inq-msg value="${esc(q.message)}" maxlength="300" placeholder="例如：已幫你挑好 3 間，週六下午可以看房"></label>
          <button type="button" class="btn small primary" data-inq-save>儲存</button>
        </div>
      </details>`).join("") : `<p class="hint">還沒有收到需求表單。</p>`;
  }
  // ---- 配對 ----
  const CLOSED = ["已成交", "已結案"];
  const matchesOf = (q) => { const c = FZMatch.parse(q.answers); return c.districts.length || c.budgetMax || c.rooms || c.needs.length ? FZMatch.top(c, listings, 5, isOn) : []; };
  function matchBadge(q) {
    if (CLOSED.includes(q.status)) return "";
    const full = matchesOf(q).filter(({ m }) => m.full).length;
    return full ? `<span class="tag ok">${full} 間完全符合</span>` : "";
  }
  function matchList(q) {
    const list = matchesOf(q);
    if (!list.length) return `<p class="hint inq-none">目前沒有接近的上架物件。</p>`;
    return `<div class="inq-match"><p class="inq-mh">符合的物件<button type="button" class="link" data-inq-share>複製推薦訊息</button></p>
      ${list.map(({ l, m }) => `<div class="inq-m">
        <button type="button" class="r-id" data-edit="${esc(l.id)}">${esc(l.id)}</button>
        <span class="inq-mt">${esc(l.title || "")}<small>${esc(l.district || "")}・每月 ${money(FZMatch.monthly(l))} 元</small></span>
        <span class="inq-tags">${m.full ? `<span class="tag ok">完全符合</span>` : ""}${m.misses.map((x) => `<span class="tag ask">差在 ${esc(x)}</span>`).join("")}</span>
        <a href="/#/${encodeURIComponent(l.id)}" target="_blank" rel="noopener">網站頁面</a>
      </div>`).join("")}</div>`;
  }
  // 推薦訊息：物件名稱、月付、網站連結，複製後貼給客人
  function shareText(q) {
    const name = ((q.answers[0] || [])[1] || "").replace(/（沒填名字）/, "");
    const all = matchesOf(q), full = all.filter(({ m }) => m.full);
    const lines = (full.length ? full : all).map(({ l }) => `・${l.title}（${l.district}，每月 ${money(FZMatch.monthly(l))} 元）\n  ${location.origin}/#/${encodeURIComponent(l.id)}`);
    return `${name ? `${name}您好，` : "您好，"}依照您的需求，幫您挑了這幾間：\n${lines.join("\n")}\n有喜歡的跟我說，幫您約看房時間！`;
  }
  $("#inq-add").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target), btn = e.submitter; btn.disabled = true;
    try {
      const { inquiry } = await api("inquiries", { method: "POST", body: JSON.stringify({ name: fd.get("name"), need: fd.get("need") }) });
      e.target.reset();
      renderInq(await api("inquiries"));
      const row = $(`[data-inq="${CSS.escape(inquiry.id)}"]`); if (row) { row.open = true; row.scrollIntoView({ block: "nearest" }); }
      toast("已新增，下面列出符合的物件");
    } catch (err) { toast(err.message, true); }
    btn.disabled = false;
  });

  $("#inq-list").addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-edit]");
    if (ed) { const l = listings.find((x) => x.id === ed.dataset.edit); if (l) openPreview(l); return; }
    const sh = e.target.closest("[data-inq-share]");
    if (sh) {
      const q = inq.inquiries.find((x) => x.id === sh.closest("[data-inq]").dataset.inq);
      try { await navigator.clipboard.writeText(shareText(q)); toast("推薦訊息已複製，貼到 LINE 給客人"); } catch { toast("無法複製", true); }
      return;
    }
    const b = e.target.closest("[data-inq-save]");
    if (!b) return;
    const row = b.closest("[data-inq]");
    b.disabled = true;
    try {
      await api(`inquiries/${encodeURIComponent(row.dataset.inq)}`, { method: "PATCH", body: JSON.stringify({ status: $("[data-inq-status]", row).value, message: $("[data-inq-msg]", row).value, need: $("[data-inq-need]", row).value }) });
      renderInq(await api("inquiries"));
      const again = $(`[data-inq="${CSS.escape(row.dataset.inq)}"]`); if (again) again.open = true;
    } catch (err) { b.disabled = false; b.textContent = "儲存失敗，再按一次"; b.title = err.message; }
  });
  $("#inq-copy").addEventListener("click", () => navigator.clipboard?.writeText($("#inq-webhook").textContent));

  $("#line-reset").addEventListener("click", async () => {
    if (!confirm("確定要解除所有 LINE 帳號的綁定？解除後要重新輸入綁定碼才能用。")) return;
    try { await api("line/admins", { method: "DELETE" }); renderLine(await api("line")); toast("已解除綁定"); } catch (err) { toast(err.message, true); }
  });

  function fillDatalists() {
    const uniq = (k) => [...new Set(listings.map((l) => l[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
    $("#districts").innerHTML = uniq("district").map((v) => `<option value="${esc(v)}">`).join("");
    $("#mrts").innerHTML = uniq("mrt").map((v) => `<option value="${esc(v)}">`).join("");
    // 業務名字：從「誰有屋主賴」「開發業務」拆出來（拿掉分成的數字）
    const names = new Set();
    listings.forEach((l) => [l.lineHolder, l.developer].forEach((v) => String(v || "").split(/[、,，/\s]+/).forEach((n) => { n = n.replace(/\d+%?$/, "").trim(); if (n && n.length <= 12 && !/[:：]/.test(n)) names.add(n); })));
    $("#agents").innerHTML = [...names].sort((a, b) => a.localeCompare(b, "zh-Hant")).map((v) => `<option value="${esc(v)}">`).join("");
  }

  function render() {
    $("#tabs").innerHTML = TABS.map(([k, label, fn]) => {
      const n = listings.filter(fn).length;
      return `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}" class="${(k === "fix" || k === "lease") && n ? "warn" : ""}">${label}<span>${n}</span></button>`;
    }).join("");
    const q = $("#q").value.trim().toLowerCase();
    const fn = TABS.find((t) => t[0] === tab)[2];
    const rows = listings
      .filter(fn)
      .filter((l) => !q || [l.id, l.title, l.address, l.district, l.mrt, l.lineHolder, l.developer].join(" ").toLowerCase().includes(q))
      .sort((a, b) => Number(needsFix(b)) - Number(needsFix(a)) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (!rows.length) {
      $("#table").innerHTML = `<div class="empty">${q ? `找不到符合「${esc(q)}」的物件。` : tab === "fix" ? "目前沒有需要修正的物件。" : tab === "lease" ? `沒有 ${LEASE_DAYS} 天內到期的租約。` : "這裡還沒有物件。"}</div>`;
      $("#pager").innerHTML = "";
      return;
    }
    const pages = Math.ceil(rows.length / PER_PAGE);
    page = Math.min(Math.max(1, page), pages);
    const from = (page - 1) * PER_PAGE;
    $("#table").innerHTML = `<div class="row head" aria-hidden="true"><span></span><span>物件</span><span>每月</span><span>瀏覽</span><span>狀態</span><span>問題</span><span>更新</span><span></span></div>` +
      rows.slice(from, from + PER_PAGE).map(row).join("");
    $("#pager").innerHTML = pages > 1
      ? `<p class="pg-count">第 ${from + 1}–${Math.min(from + PER_PAGE, rows.length)} 間，共 ${rows.length} 間</p>${pagerHtml(pages)}`
      : "";
  }

  function pagerHtml(pages) {
    // 顯示第一頁、最後一頁和目前頁前後兩頁，中間用 … 省略
    const near = matchMedia("(max-width: 680px)").matches ? 1 : 2;
    const nums = [...new Set([1, pages, ...Array.from({ length: near * 2 + 1 }, (_, i) => page - near + i)])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    let out = "", prev = 0;
    for (const n of nums) {
      if (n - prev > 1) out += `<span class="pg-gap" aria-hidden="true">…</span>`;
      out += n === page ? `<span class="pg-num current" aria-current="page">${n}</span>` : `<button type="button" class="pg-num" data-page="${n}" aria-label="第 ${n} 頁">${n}</button>`;
      prev = n;
    }
    return `<div class="pg-row"><button type="button" class="pg-step" data-page="${page - 1}" ${page === 1 ? "disabled" : ""} aria-label="上一頁">‹</button>${out}<button type="button" class="pg-step" data-page="${page + 1}" ${page === pages ? "disabled" : ""} aria-label="下一頁">›</button></div>
      <form class="pg-jump" data-pages="${pages}" novalidate><label>跳到第<input type="number" inputmode="numeric" min="1" max="${pages}" name="p" aria-label="輸入頁碼，共 ${pages} 頁">頁</label><button type="submit" class="btn small">前往</button></form>`;
  }
  function goPage(n) {
    page = n;
    render();
    $(".toolbar").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  $("#pager").addEventListener("click", (e) => {
    const b = e.target.closest("[data-page]");
    if (b && !b.disabled) goPage(Number(b.dataset.page));
  });
  // 自己輸入頁碼：超出範圍就跳到第一頁或最後一頁
  $("#pager").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target, n = Math.round(Number(f.p.value));
    if (!n) { f.p.focus(); return; }
    goPage(Math.min(Math.max(1, n), Number(f.dataset.pages)));
  });

  function row(l) {
    const cover = l.photos && l.photos[0];
    const monthly = Number(l.rent || 0) + Number(l.mgmtFee || 0);
    const probs = l.problems.length
      ? l.problems.map((p) => `<span class="tag ${p.startsWith("待確認") ? "ask" : "bad"}">${esc(p)}</span>`).join("")
      : `<span class="tag ok">沒有問題</span>`;
    const vw = viewsById[l.id] || { mobile: 0, desktop: 0 };
    const upd = l.updatedAt ? new Date(l.updatedAt).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" }) : "";
    return `<div class="row ${isOn(l) ? "" : "is-off"} ${needsFix(l) ? "is-bad" : ""}" data-id="${esc(l.id)}">
      <button type="button" class="thumb" data-view="${esc(l.id)}" aria-label="查看 ${esc(l.title || l.id)}">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : `<span>沒有照片</span>`}</button>
      <div class="r-main">
        <button type="button" class="r-title" data-view="${esc(l.id)}">${esc(l.title || "（沒有標題）")}</button>
        <p class="r-sub"><span class="r-id">${esc(l.id)}</span>${esc([l.district, l.layout, l.sizePing ? `${l.sizePing} 坪` : ""].filter(Boolean).join("，"))}${isOn(l) && daysListed(l) != null ? `<span class="r-days${isStale(l) ? " old" : ""}" title="上架日期 ${esc(l.listedAt || "")}">上架 ${daysListed(l)} 天</span>` : ""}</p>
        ${rowMeta(l)}
      </div>
      <p class="r-price">${money(monthly)}<small> 元</small></p>
      <p class="r-views" title="手機 ${fmt(vw.mobile)} 次，電腦 ${fmt(vw.desktop)} 次">${fmt(vw.mobile + vw.desktop)}<small> 次</small></p>
      <label class="r-status"><span class="sr-only">${esc(l.id)} 的狀態</span>
        <select data-status="${esc(l.id)}">${statusOptions(l.status)}</select>
      </label>
      <div class="r-probs">${probs}</div>
      <p class="r-upd">${esc(upd)}</p>
      <button type="button" class="btn small" data-edit="${esc(l.id)}">編輯</button>
    </div>`;
  }

  $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; page = 1; render(); } });
  $("#q").addEventListener("input", () => { page = 1; render(); });
  $("#table").addEventListener("click", (e) => {
    const v = e.target.closest("[data-view]");
    if (v) { openPreview(listings.find((l) => l.id === v.dataset.view)); return; }
    const b = e.target.closest("[data-edit]");
    if (b) openEditor(listings.find((l) => l.id === b.dataset.edit));
  });

  // 狀態下拉選單：上架中、下架分兩組
  function statusOptions(cur) {
    const opt = (s) => `<option ${s === cur ? "selected" : ""}>${esc(s)}</option>`;
    const extra = statuses.includes(cur) || !cur ? "" : `<option selected>${esc(cur)}</option>`;
    return `${extra}<optgroup label="上架中（網站看得到）">${onMarket.map(opt).join("")}</optgroup><optgroup label="下架（網站看不到）">${offMarket.map(opt).join("")}</optgroup>`;
  }
  // 列表第二行：誰有屋主賴、開發業務、租約到期、收斡旋內容
  function rowMeta(l) {
    const bits = [];
    if (l.status === "簽約") {
      const n = leaseLeft(l);
      bits.push(n == null ? `<span class="r-flag bad">簽約・還沒填租約到期日</span>`
        : `<span class="r-flag ${n <= LEASE_DAYS ? "bad" : ""}" title="租約 ${esc(l.leaseStart || "？")} ~ ${esc(l.leaseEnd)}">租約到 ${esc(l.leaseEnd)}（${leaseLabel(n)}）</span>`);
    }
    if (l.status === "收斡旋") bits.push(`<span class="r-flag ask" title="${esc(l.negotiation || "")}">斡旋：${esc(l.negotiation ? (l.negotiation.length > 24 ? l.negotiation.slice(0, 24) + "…" : l.negotiation) : "（還沒寫要談什麼）")}</span>`);
    if (l.lineHolder) bits.push(`<span class="r-who">屋主賴 <b>${esc(l.lineHolder)}</b></span>`);
    if (l.developer) bits.push(`<span class="r-who">開發 <b>${esc(l.developer)}</b></span>`);
    return bits.length ? `<p class="r-meta">${bits.join("")}</p>` : "";
  }

  // 在列表直接改狀態
  $("#table").addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-status]");
    if (!sel) return;
    const id = sel.dataset.status;
    const l = listings.find((x) => x.id === id);
    const prev = l.status;
    sel.disabled = true;
    try {
      const { listing } = await api(`listings/${encodeURIComponent(id)}/status`, { method: "PATCH", body: JSON.stringify({ status: sel.value }) });
      Object.assign(l, listing, { problems: l.problems });
      toast(sel.value === PUBLIC ? `${id} 已上架，網站上看得到了`
        : onMarket.includes(sel.value) ? `${id} 已改成「${sel.value}」，網站上照常顯示`
        : sel.value === "簽約" && !listing.leaseEnd ? `${id} 已改成「簽約」，記得打開編輯填租約期間，到期前才會提醒你`
        : `${id} 已改成「${sel.value}」，網站上不再顯示`);
      render();
    } catch (err) { sel.value = prev; sel.disabled = false; toast(err.message, true); }
  });

  // ---- 物件資訊預覽：只看不改，要改再按「編輯」 ----
  const pv = $("#preview");
  let pvItem = null;
  function openPreview(l) {
    if (!l) return;
    pvItem = l;
    const monthly = Number(l.rent || 0) + Number(l.mgmtFee || 0);
    const vw = viewsById[l.id] || { mobile: 0, desktop: 0 };
    const row = (k, v) => (v === "" || v == null ? "" : `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`);
    const chips = (arr, cls = "") => (arr && arr.length ? arr.map((x) => `<span class="tag ${cls}">${esc(x)}</span>`).join("") : `<span class="pv-none">—</span>`);
    const floor = [l.floorText || (l.floor ? `${l.floor} 樓` : ""), l.totalFloors ? `共 ${l.totalFloors} 樓` : "", l.rooftop ? "頂樓加蓋" : ""].filter(Boolean).join("／");
    const park = l.parking ? `${l.parking}${Number(l.parkingFee) > 0 ? `（另租 ${money(l.parkingFee)} 元／月）` : "（含在租金內）"}` : "沒有車位";
    const n = leaseLeft(l);
    let stDetail = "";
    if (l.status === "簽約") stDetail = l.leaseEnd ? `租約 ${l.leaseStart || "？"} ~ ${l.leaseEnd}（${leaseLabel(n)}）${n != null && n <= LEASE_DAYS ? "，該聯繫屋主問要不要再招租了" : ""}` : "還沒填租約到期日，到期前沒辦法提醒你。";
    if (l.status === "收斡旋") stDetail = l.negotiation ? `客人想談：${l.negotiation}` : "還沒寫客人想談什麼。";
    $("#pv-title").textContent = `${l.id}　${l.title || "（沒有標題）"}`;
    $("#pv-view").href = `/#/${encodeURIComponent(l.id)}`;
    $("#pv-view").hidden = $("#pv-text").hidden = !isOn(l);
    $("#pv-body").innerHTML = `
      <div class="pv-status ${isOn(l) ? "on" : "off"}">
        <p><span class="pv-st">${esc(l.status)}</span>${isOn(l) ? "網站上看得到" : "已下架，網站上看不到"}${isOn(l) && daysListed(l) != null ? `・上架 ${daysListed(l)} 天` : ""}</p>
        ${stDetail ? `<p class="pv-st-detail ${l.status === "簽約" && (n == null || n <= LEASE_DAYS) ? "t-bad" : ""}">${esc(stDetail)}</p>` : ""}
        ${l.problems && l.problems.length ? `<p class="pv-probs">${l.problems.map((p) => `<span class="tag ${p.startsWith("待確認") ? "ask" : "bad"}">${esc(p)}</span>`).join("")}</p>` : ""}
      </div>
      <section class="pv-sec pv-inner">
        <h3>內部資料<small>網站上不顯示</small></h3>
        <dl class="pv-dl">
          <div><dt>誰有屋主賴</dt><dd>${esc(l.lineHolder || "—")}</dd></div>
          <div><dt>開發業務</dt><dd>${esc(l.developer || "—")}</dd></div>
          ${row("房東聯絡", l.landlord)}${row("地址", l.address)}
        </dl>
        ${l.note ? `<details class="pv-note"><summary>備註</summary><p class="pv-pre">${esc(l.note)}</p></details>` : ""}
      </section>
      <div class="pv-photos">${(l.photos || []).length ? l.photos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="照片 ${i + 1}" loading="lazy"></a>`).join("") : `<p class="pv-none">還沒有照片</p>`}</div>
      <section class="pv-sec">
        <h3>費用</h3>
        <dl class="pv-dl">
          <div><dt>每月總額</dt><dd><b>${money(monthly)} 元</b></dd></div>
          ${row("租金", l.rent !== "" ? `${money(l.rent)} 元` : "")}
          ${row("管理費", Number(l.mgmtFee) > 0 ? `${money(l.mgmtFee)} 元／月${l.mgmtPeriod ? `（${l.mgmtPeriod}）` : ""}` : "")}
          ${row("車位", park)}
        </dl>
      </section>
      <section class="pv-sec">
        <h3>基本資料</h3>
        <dl class="pv-dl">
          ${row("行政區", [l.city, l.district].filter(Boolean).join(" "))}${row("捷運站", l.mrt)}${row("社區", l.community)}${row("網站顯示位置", l.location)}
          ${row("類型", l.type)}${row("型態", l.building)}${row("格局", l.layout)}${row("房數", l.rooms)}${row("坪數", l.sizePing ? `${l.sizePing} 坪` : "")}${row("樓層", floor)}
          ${row("性別限制", l.gender)}${row("上架日期", l.listedAt)}${row("瀏覽", `${fmt(vw.mobile + vw.desktop)} 次（手機 ${fmt(vw.mobile)}、電腦 ${fmt(vw.desktop)}）`)}
          ${row("最後更新", l.updatedAt ? tTW(l.updatedAt) : "")}
        </dl>
      </section>
      <section class="pv-sec"><h3>特色</h3><p class="pv-chips">${chips(l.features, "ok")}${(l.pending || []).length ? chips(l.pending.map((x) => `待確認：${x}`), "ask") : ""}</p></section>
      <section class="pv-sec"><h3>設備</h3><p class="pv-chips">${chips(l.equipment)}</p></section>
      <section class="pv-sec"><h3>租金包含</h3><p class="pv-chips">${chips(l.includes)}</p></section>
      <section class="pv-sec"><h3>介紹</h3><p class="pv-pre">${esc(l.description || "—")}</p></section>`;
    if (!pv.open) pv.showModal();
    $("#pv-body").scrollTop = 0;
  }
  pv.addEventListener("click", (e) => { if (e.target.closest("[data-pv-close]") || e.target === pv) pv.close(); });
  $("#pv-edit").addEventListener("click", () => { const l = pvItem; pv.close(); openEditor(l); });
  $("#pv-text").addEventListener("click", () => openWriter(pvItem.id));

  // ---- 編輯 ----
  const dlg = $("#editor");
  const f = $("#edit-form");

  function buildEditorOptions() {
    $$("select[data-opts]", f).forEach((sel) => {
      const list = OPTS[sel.dataset.opts];
      sel.innerHTML = (["parking", "mgmtPeriod"].includes(sel.dataset.opts) ? "" : `<option value="">未填</option>`) +
        list.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}">${esc(t)}</option>`; }).join("");
    });
    $$("[data-pick]", f).forEach((box) => {
      box.innerHTML = OPTS[box.dataset.pick].map((v) =>
        `<label class="chip"><input type="checkbox" name="${box.dataset.pick}" value="${esc(v)}"><span>${esc(v)}</span></label>`).join("");
    });
  }

  // tpl：從某間複製成新物件（照片不複製，因為刪除或移除照片時檔案會一起刪掉）
  function openEditor(l, tpl) {
    editing = l || {};
    const isNew = !l;
    dupOk = false;
    f.reset();
    $("#ed-title").textContent = tpl ? `新增物件（從 ${tpl.id} 複製）` : isNew ? "新增物件" : `編輯 ${l.id}`;
    $("#ed-copy").hidden = isNew;
    $("#ed-text").hidden = isNew;
    $("#ed-view").hidden = isNew;
    $("#ed-view").href = isNew ? "#" : `/#/${encodeURIComponent(l.id)}`;
    $("#ed-danger").hidden = isNew;
    $("#ed-delete-confirm").hidden = true; $("#ed-delete").hidden = false;
    $("#ed-error").textContent = "";
    f.elements.namedItem("id").readOnly = !isNew;
    const base = tpl ? { ...tpl, id: "", photos: [], status: PUBLIC, listedAt: todayTW(), leaseStart: "", leaseEnd: "", negotiation: "" } : editing;
    const v = { city: "台中市", status: PUBLIC, listedAt: todayTW(), ...base };
    for (const el of f.elements) {
      if (!el.name || el.type === "file") continue;
      if (el.type === "checkbox" && el.name === "rooftop") el.checked = !!v.rooftop;
      else if (el.type === "checkbox") el.checked = (v[el.name] || []).includes(el.value);
      else if (el.name === "pending") el.value = (v.pending || []).join("、");
      else el.value = v[el.name] ?? "";
    }
    const seg = (list) => list.map((s) =>
      `<label><input type="radio" name="status" value="${esc(s)}" ${s === v.status ? "checked" : ""}><span>${esc(s)}</span></label>`).join("");
    $("#ed-status").innerHTML = `<p class="st-h">上架中<small>網站看得到</small></p><div class="seg seg-on">${seg(onMarket)}</div>
      <p class="st-h">下架<small>網站看不到</small></p><div class="seg seg-off">${seg(offMarket)}${statuses.includes(v.status) ? "" : seg([v.status])}</div>`;
    syncStatus();
    photos = [...(v.photos || [])];
    renderPhotos();
    updateProblems();
    dirty = !!tpl;
    if (tpl) { $("#ed-error").textContent = "照片沒有一起複製，請重新加入這間的照片。"; }
    if (!dlg.open) dlg.showModal();
    dlg.querySelector(".ed-body").scrollTop = 0;
  }

  function collect() {
    const fd = new FormData(f);
    const out = {};
    for (const k of ["id", "title", "listedAt", "type", "building", "city", "district", "mrt", "gender", "address", "community", "location", "rooms", "layout", "sizePing", "floor", "floorText", "totalFloors", "rent", "mgmtFee", "mgmtPeriod", "parking", "parkingFee", "description", "landlord", "note", "status", "lineHolder", "developer", "leaseStart", "leaseEnd", "negotiation"])
      out[k] = (fd.get(k) ?? "").toString().trim();
    out.rooftop = f.elements.namedItem("rooftop").checked;
    for (const k of ["features", "equipment", "includes"]) out[k] = fd.getAll(k);
    out.pending = (fd.get("pending") || "").split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean);
    out.photos = photos;
    return out;
  }

  // ---- 查重：新增物件時，同一間（記事本原文的完整地址＋租金，或 地址路段＋租金＋樓層＋坪數 都一樣）先提醒 ----
  const norm = (s) => String(s ?? "").replace(/\s+/g, "").replace(/臺/g, "台");
  const fullAddr = (l) => { const m = /地址\s*[:：]\s*([^\n]+)/.exec(l.note || ""); return m ? norm(m[1]) : ""; };
  const same = (a, b) => norm(a) !== "" && norm(a) === norm(b);
  function dupsOf(l) {
    if (!(Number(l.rent) > 0)) return [];
    const fa = fullAddr(l);
    return listings.filter((x) => x.id !== editing?.id && Number(x.rent) === Number(l.rent) && (
      (fa && fa === fullAddr(x)) ||
      (same(x.address, l.address) && same(x.floor, l.floor) && same(x.sizePing, l.sizePing))
    ));
  }
  let dupOk = false; // 看過重複提醒、確定不是同一間

  // 和伺服器同一套檢查，邊改邊看
  function problemsOf(l) {
    const out = [];
    if (!l.title) out.push("缺少標題");
    if (!(Number(l.rent) > 0)) out.push("租金未填或不正確");
    if (!l.district) out.push("缺少行政區");
    if (!l.layout && !l.type) out.push("缺少格局或類型");
    if (!l.photos || !l.photos.length) out.push("沒有照片");
    if ((l.pending || []).length) out.push(`待確認：${l.pending.join("、")}`);
    if (l.status === "簽約" && !l.leaseEnd) out.push("簽約還沒填租約到期日（到期前沒辦法提醒）");
    return out;
  }
  function updateProblems() {
    const cur = collect();
    const p = problemsOf(cur);
    if (!editing.id) dupsOf(cur).forEach((d) => p.unshift(`可能重複：${d.id} ${d.title || ""}（${d.status}）`));
    const box = $("#ed-problems");
    box.hidden = !p.length;
    box.innerHTML = p.map((m) => `<span class="tag ${m.startsWith("待確認") ? "ask" : "bad"}">${esc(m)}</span>`).join("");
  }
  f.addEventListener("input", () => { dirty = true; dupOk = false; updateProblems(); });
  f.addEventListener("change", (e) => {
    dirty = true; dupOk = false;
    if (e.target.name === "status") syncStatus();
    // 只填租約開始日：到期日自動帶一年（開始日＋1 年－1 天）
    if (e.target.name === "leaseStart" && e.target.value && !f.leaseEnd.value) {
      const d = new Date(`${e.target.value}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1);
      f.leaseEnd.value = d.toISOString().slice(0, 10);
    }
    updateProblems();
  });
  // 依狀態顯示：簽約→租約期間，收斡旋→要談的內容
  function syncStatus() {
    const st = (f.querySelector("input[name=status]:checked") || {}).value || "";
    $("#ed-lease").hidden = st !== "簽約";
    $("#ed-nego").hidden = st !== "收斡旋";
    $("#ed-st-hint").textContent = STATUS_HINT[st] || (onMarket.includes(st) ? "網站上照常顯示。" : "選這個狀態，網站上就不會顯示這間。");
  }

  function close() {
    if (dirty && !$("#ed-close-warn")) {
      const w = document.createElement("span");
      w.id = "ed-close-warn"; w.className = "close-warn";
      w.innerHTML = `還沒儲存，確定要關閉？ <button type="button" class="link" id="ed-close-yes">不儲存，關閉</button>`;
      $(".ed-foot").prepend(w);
      $("#ed-close-yes").onclick = () => { w.remove(); dirty = false; dlg.close(); };
      return;
    }
    $("#ed-close-warn")?.remove();
    dlg.close();
  }
  $$("[data-close]", dlg).forEach((b) => b.addEventListener("click", close));
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("close", () => $("#ed-close-warn")?.remove());

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = collect();
    const isNew = !editing.id;
    const dups = isNew ? dupsOf(body) : [];
    if (dups.length && !dupOk) {
      dupOk = true;
      $("#ed-error").innerHTML = `這間可能已經有了：${dups.map((d) => `<button type="button" class="link" data-open-dup="${esc(d.id)}">${esc(d.id)}</button>`).join("、")}。確定不是同一間，再按一次「儲存」。`;
      return;
    }
    const btn = $("#ed-save"); btn.disabled = true; btn.textContent = "儲存中…";
    $("#ed-error").textContent = "";
    try {
      const { listing } = isNew
        ? await api("listings", { method: "POST", body: JSON.stringify(body) })
        : await api(`listings/${encodeURIComponent(editing.id)}`, { method: "PUT", body: JSON.stringify(body) });
      dirty = false;
      dlg.close();
      await loadAll();
      toast(isNew ? `已新增 ${listing.id}` : `${listing.id} 已儲存，網站同步更新`);
    } catch (err) { $("#ed-error").textContent = err.message; }
    btn.disabled = false; btn.textContent = "儲存";
  });

  // ---- 文案產生器：用網站上公開的資料（已經拿掉地址），所以只有上架中的物件能產生 ----
  const wr = { l: null, p: "ig", v: 0 };
  const WR_HINT = {
    ig: "IG 貼文：可以直接貼到貼文說明，標籤在最後面。",
    threads: "脆每篇最多 500 字、只能放一個主題標籤，所以這版比較短。",
    591: "591 版本沒有放網址和標籤，聯絡方式請用 591 的欄位。",
  };
  function wrRender() {
    const cfg = window.SITE_CONFIG || {};
    const t = FZCopy.make(wr.l, wr.p, wr.v, { link: `${location.origin}/#/${encodeURIComponent(wr.l.id)}`, lineId: cfg.lineId, phone: cfg.phone });
    $("#wr-text").value = t;
    $("#wr-hint").textContent = WR_HINT[wr.p];
    $$("[data-wr]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.wr === wr.p)));
    wrCount();
  }
  function wrCount() {
    const len = [...$("#wr-text").value].length, over = wr.p === "threads" && len > 500;
    $("#wr-count").textContent = `${len} 字${over ? "，超過脆的 500 字上限，請刪一些" : ""}`;
    $("#wr-count").classList.toggle("t-bad", over);
  }
  async function openWriter(id) {
    let pub;
    try { pub = (await fetch("/api/listings", { cache: "no-store" }).then((r) => r.json())).listings.find((x) => x.id === id); } catch {}
    if (!pub) { toast("這間要先存成「上架」，網站上看得到才能產生文案", true); return; }
    Object.assign(wr, { l: pub, v: 0 });
    $("#wr-title").textContent = `產生文案・${pub.id} ${pub.title || ""}`;
    wrRender();
    $("#writer").showModal();
  }
  $("#ed-text").addEventListener("click", () => openWriter(editing.id));
  $("#writer").addEventListener("click", async (e) => {
    const tabBtn = e.target.closest("[data-wr]");
    if (tabBtn) { wr.p = tabBtn.dataset.wr; wrRender(); return; }
    if (e.target.closest("[data-wr-close]") || e.target === $("#writer")) { $("#writer").close(); return; }
    if (e.target.closest("#wr-hook")) { wr.v = (wr.v + 1) % FZCopy.hookCount; wrRender(); return; }
    if (e.target.closest("#wr-copy")) {
      try { await navigator.clipboard.writeText($("#wr-text").value); toast("文案已複製"); }
      catch { $("#wr-text").select(); toast("請按 Ctrl+C（手機長按）複製", true); }
    }
  });
  $("#wr-text").addEventListener("input", wrCount);

  $("#ed-copy").addEventListener("click", () => { const src = { ...collect(), id: editing.id }; openEditor(null, src); });
  $("#ed-error").addEventListener("click", (e) => {
    const b = e.target.closest("[data-open-dup]");
    if (b) window.open(`/#/${encodeURIComponent(b.dataset.openDup)}`, "_blank", "noopener");
  });

  $("#ed-delete").addEventListener("click", () => { $("#ed-delete").hidden = true; $("#ed-delete-confirm").hidden = false; });
  $("#ed-delete-no").addEventListener("click", () => { $("#ed-delete").hidden = false; $("#ed-delete-confirm").hidden = true; });
  $("#ed-delete-yes").addEventListener("click", async () => {
    try {
      await api(`listings/${encodeURIComponent(editing.id)}`, { method: "DELETE" });
      dirty = false; dlg.close();
      toast(`已刪除 ${editing.id}`);
      await loadAll();
    } catch (err) { $("#ed-error").textContent = err.message; }
  });

  // ---- 照片 ----
  function renderPhotos() {
    $("#ed-photos").innerHTML = photos.length
      ? photos.map((p, i) => `<figure class="ph ${i ? "" : "cover"}">
          <img src="${esc(p)}" alt="照片 ${i + 1}">
          ${i ? "" : `<figcaption>封面</figcaption>`}
          <div class="ph-tools">
            ${i ? `<button type="button" data-ph="cover" data-i="${i}">設為封面</button>` : ""}
            ${i ? `<button type="button" data-ph="left" data-i="${i}" aria-label="往前移">←</button>` : ""}
            ${i < photos.length - 1 ? `<button type="button" data-ph="right" data-i="${i}" aria-label="往後移">→</button>` : ""}
            <button type="button" data-ph="del" data-i="${i}" class="del">刪除</button>
          </div>
        </figure>`).join("")
      : `<p class="no-ph">還沒有照片</p>`;
  }
  $("#ed-photos").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ph]");
    if (!b) return;
    const i = Number(b.dataset.i);
    const act = b.dataset.ph;
    if (act === "cover") photos.unshift(photos.splice(i, 1)[0]);
    if (act === "left") [photos[i - 1], photos[i]] = [photos[i], photos[i - 1]];
    if (act === "right") [photos[i + 1], photos[i]] = [photos[i], photos[i + 1]];
    if (act === "del") photos.splice(i, 1);
    dirty = true; renderPhotos(); updateProblems();
  });

  // 上傳前縮到長邊 1600px 的 JPEG
  async function shrink(file) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
  }
  $("#ed-upload").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    for (const [n, file] of files.entries()) {
      toast(`上傳照片 ${n + 1}／${files.length}…`);
      try {
        const blob = await shrink(file);
        const res = await fetch("/api/admin/photos", { method: "POST", body: blob, headers: { "content-type": "image/jpeg" }, credentials: "same-origin" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "上傳失敗");
        photos.push(data.url);
        dirty = true; renderPhotos(); updateProblems();
      } catch (err) { toast(`${file.name}：${err.message}`, true); }
    }
    toast("照片已加入，記得按儲存");
  });

  $("#add").addEventListener("click", () => openEditor(null));

  buildEditorOptions();
  loadAll().catch(() => {});
})();
