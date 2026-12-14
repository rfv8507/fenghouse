(() => {
  const cfg = window.SITE_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const views = { list: $("#list-view"), detail: $("#detail-view"), compare: $("#compare-view"), consult: $("#consult-view"), account: $("#account-view"), privacy: $("#privacy-view"), subsidy: $("#subsidy-view") };
  const PAGES = ["saved", "compare", "consult", "account", "privacy", "subsidy"];

  // ---- 重新整理＝全部重來：回到最上面、清掉篩選條件（分享出去的連結第一次打開時仍保留條件） ----
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  const navType = (performance.getEntriesByType?.("navigation")[0] || {}).type;
  const loginFlag = new URLSearchParams(location.search).get("login");
  if (navType === "reload" || loginFlag) history.replaceState(null, "", location.pathname + location.hash);
  window.scrollTo(0, 0);
  try { localStorage.removeItem("fzf-compare"); } catch {}
  const grid = $("#grid");
  const form = $("#filters");
  let listings = [];
  let currentRoute = "";

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => Number(n || 0).toLocaleString("zh-TW");
  const num = (v) => (v === "" || v == null ? NaN : Number(v));
  const between = (v, lo, hi) => Number.isFinite(v) && v >= lo && v < hi;
  const place = (l) => `${l.city || ""}${l.district || ""}`;
  // 車位：parking 是類型（空白＝沒有車位）。parkingFee 有金額＝可不租、另外計費；空白或 0＝含在租金內
  const PARKING_TYPES = ["平面式", "機械式上層", "機械式中層", "機械式下層", "機械式平移"];
  const hasParking = (l) => !!l.parking;
  const parkingFeeOf = (l) => num(l.parkingFee);
  const parkingExtra = (l) => hasParking(l) && parkingFeeOf(l) > 0;
  const parkingName = (l) => (!hasParking(l) ? "" : l.parking.startsWith("機械式") ? `機械式車位（${l.parking.slice(3)}）` : `${l.parking}車位`);
  const parkingFeeText = (l) => (parkingExtra(l) ? `另租 ${money(parkingFeeOf(l))} 元／月（可不租）` : "含在租金內");
  // 管理費一律存每月金額；雙月繳、季繳等在後面註明
  const mgmtText = (l) => `${money(l.mgmtFee)} 元${l.mgmtPeriod ? `（${l.mgmtPeriod}）` : ""}`;
  const total = (l) => num(l.rent) + (num(l.mgmtFee) || 0);

  // ---- 聯絡方式（在 config.js 設定） ----
  const telHref = (p) => `tel:${String(p).replace(/[^\d+]/g, "")}`;
  function contactItems({ withForm = true } = {}) {
    const out = [];
    if (cfg.lineContactUrl || cfg.lineId) {
      const label = esc(cfg.lineId || "加入好友");
      out.push(`<li><span>官方 LINE</span>${cfg.lineContactUrl ? `<a href="${esc(cfg.lineContactUrl)}" target="_blank" rel="noopener">${label}</a>` : label}</li>`);
    }
    if (cfg.phone) out.push(`<li><span>電話</span><a href="${esc(telHref(cfg.phone))}">${esc(cfg.phone)}</a></li>`);
    if (withForm && cfg.consultFormUrl) out.push(`<li><span>幫我找房</span><a href="#/consult">填寫顧問式租屋需求表單</a></li>`);
    return out.join("");
  }
  const qrBlock = () => (cfg.lineQr && cfg.lineContactUrl
    ? `<figure class="line-qr"><img src="${esc(cfg.lineQr)}" alt="官方 LINE 加好友 QR code" width="132" height="132"><figcaption>用手機掃描<br>加官方 LINE</figcaption></figure>`
    : "");
  const lineAddBtn = () => (cfg.lineContactUrl ? `<a class="btn-line-add" href="${esc(cfg.lineContactUrl)}" target="_blank" rel="noopener">加官方 LINE 好友</a>` : "");
  // ---- 複製文字、詢問訊息（複製後開官方 LINE，到聊天室貼上就能送出） ----
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return ok;
  }
  const listingUrl = (l) => `${location.origin}${location.pathname}#/${encodeURIComponent(l.id)}`;
  const askLine = (l) => `・${l.id}　${l.title}（${place(l)}，每月 ${money(total(l))} 元）\n  ${listingUrl(l)}`;
  const askOne = (l) => `你好，我想詢問這間：\n${askLine(l)}\n請問還可以租嗎？方便約看房的時間是：`;
  const askMany = (items) => `你好，我想一起詢問這 ${items.length} 間：\n${items.map(askLine).join("\n")}\n請問還可以租嗎？方便約看房的時間是：`;
  // 點「LINE 詢問」：先複製訊息，連結本身會打開官方 LINE
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ask], [data-share]");
    if (!b) return;
    const isLink = b.tagName === "A";
    if (!isLink) e.preventDefault();
    if (b.dataset.share) {
      const l = listings.find((x) => x.id === b.dataset.share);
      if (!l) return;
      const data = { title: `${l.title}｜豐找房`, text: `${l.title}（${place(l)}，每月 ${money(total(l))} 元）`, url: listingUrl(l) };
      if (navigator.share && device === "mobile") { try { await navigator.share(data); return; } catch (err) { if (err && err.name === "AbortError") return; } }
      flash((await copyText(`${data.text}\n${data.url}`)) ? "連結已複製，可以貼給朋友" : "複製沒有成功，請長按網址列複製");
      return;
    }
    const ids = b.dataset.ask === "saved" ? [...saved] : [b.dataset.ask];
    const items = ids.map((id) => listings.find((x) => x.id === id)).filter(Boolean);
    if (!items.length) return;
    const ok = await copyText(items.length === 1 && b.dataset.ask !== "saved" ? askOne(items[0]) : askMany(items));
    flash(ok ? (isLink ? "詢問訊息已複製，到 LINE 聊天室貼上送出就好" : "詢問訊息已複製") : "複製沒有成功，請直接告訴我們物件編號");
  });

  function renderContact() {
    const sn = $("[data-service-note]");
    if (sn) { sn.textContent = cfg.serviceNote || ""; sn.hidden = !cfg.serviceNote; }
    $("[data-contact-list]").innerHTML = contactItems();
    $("[data-contact-qr]").innerHTML = qrBlock();
    const direct = contactItems({ withForm: false });
    const card = $("[data-contact]");
    card.hidden = !direct;
    card.innerHTML = direct ? `<div class="advisor">
        <img class="advisor-photo" src="assets/advisor.jpg" alt="豐找房租屋顧問" width="480" height="600">
        <div>
          <h2>你的租屋顧問</h2>
          <p class="advisor-note">表單送出後由我親自跟你聯絡。想先問問題，也可以直接找我。</p>
          <ul>${direct}</ul>
        </div>
      </div>${qrBlock() ? `<div class="advisor-qr">${qrBlock()}</div>` : ""}${lineAddBtn()}` : "";
    $$("[data-line-link]").forEach((a) => { if (cfg.lineContactUrl) { a.href = cfg.lineContactUrl; a.hidden = false; } });
    if (!cfg.consultFormUrl) { $$('[href="#/consult"]').forEach((a) => a.closest("li, aside, a").hidden = true); }
  }

  // ---- 觀看人數：只記「手機或電腦」和今天是不是第一次來，不記任何個人資料 ----
  const ua = navigator.userAgent;
  const device = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)) ? "mobile" : "desktop";
  function track(r) {
    let v = 0;
    try {
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
      if (localStorage.getItem("fzf-day") !== today) { localStorage.setItem("fzf-day", today); v = 1; }
    } catch {}
    const l = r && !PAGES.includes(r) ? r : "";
    const body = JSON.stringify({ d: device, v, l });
    try {
      if (navigator.sendBeacon) navigator.sendBeacon("/api/hit", new Blob([body], { type: "application/json" }));
      else fetch("/api/hit", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } });
    } catch {}
  }

  // ---- 收藏：沒登入時存在這台裝置的瀏覽器，用 LINE 登入後存到帳號。比較清單不保存，重新整理就清空 ----
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  let me = { user: null, admin: false, lineLogin: false };
  let saved = new Set(store.get("fzf-saved"));
  let compare = [];
  const MAX_COMPARE = 3;

  // ---- 篩選條件 ----
  const FILTERS = [
    { key: "rent", label: "預算", kind: "single", main: true, custom: true,
      options: [
        { v: "0-10000", label: "1 萬以下" }, { v: "10000-15000", label: "1–1.5 萬" },
        { v: "15000-20000", label: "1.5–2 萬" }, { v: "20000-30000", label: "2–3 萬" },
        { v: "30000-", label: "3 萬以上" },
      ].map((o) => { const [lo, hi] = o.v.split("-").map((x) => (x ? Number(x) : Infinity)); return { ...o, test: (l) => between(total(l), lo, hi) }; }) },
    { key: "rooms", label: "格局", kind: "single", main: true,
      options: [1, 2, 3].map((n) => ({ v: String(n), label: `${n} 房`, test: (l) => num(l.rooms) === n }))
        .concat({ v: "4", label: "4 房以上", test: (l) => num(l.rooms) >= 4 }) },
    { key: "type", label: "類型", kind: "single",
      options: ["整層住家", "獨立套房", "分租套房", "雅房", "車位", "其他"].map((v) => ({ v, label: v, test: (l) => l.type === v })) },
    { key: "building", label: "型態", kind: "single",
      options: ["公寓", "電梯大樓", "透天厝", "別墅"].map((v) => ({ v, label: v, test: (l) => l.building === v })) },
    { key: "park", label: "車位", kind: "multi", any: true,
      options: [{ v: "any", label: "有車位（不限）", test: hasParking }]
        .concat(PARKING_TYPES.map((v) => ({ v, label: v, test: (l) => l.parking === v }))) },
    { key: "size", label: "坪數", kind: "single",
      options: [[0, 10, "10 坪以下"], [10, 20, "10–20 坪"], [20, 30, "20–30 坪"], [30, 40, "30–40 坪"], [40, Infinity, "40 坪以上"]]
        .map(([lo, hi, label]) => ({ v: `${lo}-${hi}`, label, test: (l) => between(num(l.sizePing), lo, hi) })) },
    { key: "floor", label: "樓層", kind: "single",
      options: [[1, 2, "1 樓"], [2, 7, "2–6 樓"], [7, 13, "7–12 樓"], [13, Infinity, "13 樓以上"]]
        .map(([lo, hi, label]) => ({ v: `${lo}-${hi}`, label, test: (l) => between(num(l.floor), lo, hi) })) },
    { key: "gender", label: "性別", kind: "single",
      options: [
        { v: "any", label: "男女皆可", test: (l) => !l.gender || l.gender === "男女皆可" },
        { v: "m", label: "男生可租", test: (l) => !l.gender || l.gender !== "限女" },
        { v: "f", label: "女生可租", test: (l) => !l.gender || l.gender !== "限男" },
      ] },
    { key: "feat", label: "特色", kind: "multi", field: "features",
      options: ["可養貓", "可養寵物", "可開伙", "有電梯", "有陽台", "近捷運", "近公車", "高樓層", "可短租", "可申請租補", "可入籍", "免服務費"] },
    { key: "equip", label: "設備", kind: "multi", field: "equipment",
      options: ["冷氣", "洗衣機", "冰箱", "熱水器", "天然瓦斯", "網路", "床", "衣櫃", "沙發", "第四台", "電視", "桌椅"] },
    { key: "incl", label: "租金包含", kind: "multi", field: "includes",
      options: ["管理費", "水費", "電費", "網路費", "瓦斯費", "清潔費"] },
    { key: "norooftop", label: "其他", kind: "multi", special: true, options: ["排除頂樓加蓋"] },
  ];
  const state = {};
  // 行政區可複選：state.district 是一組行政區，任一符合就算
  const resetState = (list) => { list.forEach((f) => (state[f.key] = f.kind === "multi" ? new Set() : "")); state.district = new Set(); };
  resetState(FILTERS);
  let rentMin = "", rentMax = "";
  const AREA_FIELDS = ["city", "mrt"];

  // ---- 載入 ----
  async function load() {
    const meReq = fetch("/api/me", { cache: "no-store", credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    try {
      const res = await fetch(cfg.listingsUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      // 只顯示「上架」；自租下、自住下、禁上各大平台、不合作、暫不行銷等狀態一律不顯示
      listings = (data.listings || []).filter((l) => l.status === "上架");
      if (data.generatedAt) $("#updated").textContent = `物件資料更新於 ${new Date(data.generatedAt).toLocaleDateString("zh-TW")}`;
    } catch (e) {
      grid.innerHTML = `<div class="empty-state"><strong>物件資料暫時無法載入</strong>請重新整理頁面再試一次。</div>`;
      return;
    }
    const ids = new Set(listings.map((l) => l.id));
    saved = new Set([...saved].filter((id) => ids.has(id)));
    await applyMe(await meReq);
    persist();
    renderContact();
    buildControls();
    readUrl();
    route();
  }

  // ---- 篩選介面 ----
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  function fillSelect(sel, values, keep) {
    const first = sel.options[0];
    sel.innerHTML = "";
    sel.appendChild(first);
    values.forEach((v) => { const o = document.createElement("option"); o.value = o.textContent = v; sel.appendChild(o); });
    if (values.includes(keep)) sel.value = keep;
  }
  // 行政區按台中常用順序排（市區在前），其他縣市的排後面
  const DISTRICT_ORDER = ["西屯區", "北屯區", "南屯區", "西區", "北區", "中區", "南區", "東區", "大里區", "太平區", "烏日區", "霧峰區", "潭子區", "大雅區", "豐原區", "后里區", "神岡區", "石岡區", "東勢區", "新社區", "清水區", "沙鹿區", "梧棲區", "大甲區", "外埔區", "大安區", "大肚區", "龍井區", "和平區"];
  function refreshDistricts() {
    const c = form.city.value;
    const inCity = listings.filter((l) => !c || l.city === c);
    const rank = (d) => { const i = DISTRICT_ORDER.indexOf(d); return i < 0 ? 999 : i; };
    const names = uniq(inCity.map((l) => l.district)).sort((a, b) => rank(a) - rank(b));
    [...state.district].forEach((d) => names.includes(d) || state.district.delete(d));
    const n = (d) => inCity.filter((l) => l.district === d).length;
    $("#district-chips").innerHTML = names.length
      ? names.map((d) => `<button type="button" class="chip" data-key="district" data-v="${esc(d)}" aria-pressed="${state.district.has(d)}">${esc(d)}<span class="chip-n">${n(d)}</span></button>`).join("")
      : `<span class="panel-note">沒有物件</span>`;
  }

  function chips(f) {
    const html = f.options.map((o) => {
      const v = typeof o === "string" ? o : o.v;
      const label = typeof o === "string" ? o : o.label;
      return `<button type="button" class="chip" data-key="${f.key}" data-v="${esc(v)}" aria-pressed="false">${esc(label)}</button>`;
    }).join("");
    const custom = f.custom
      ? `<div class="custom-range"><input type="number" inputmode="numeric" min="0" step="1000" placeholder="最低" aria-label="最低月付" data-range="min"><span>到</span><input type="number" inputmode="numeric" min="0" step="1000" placeholder="最高" aria-label="最高月付" data-range="max"><span>元</span></div>`
      : "";
    return `<div class="chips">${html}</div>${custom}`;
  }

  function buildControls() {
    const cities = uniq(listings.map((l) => l.city));
    fillSelect(form.city, cities);
    if (cities.length === 1) form.city.closest(".field").hidden = true;
    refreshDistricts();
    fillSelect(form.mrt, uniq(listings.map((l) => l.mrt)));

    $("#pop-row").innerHTML = FILTERS.filter((f) => f.main).map((f) => `
      <div class="pop" data-pop="${f.key}">
        <button type="button" class="pop-btn" aria-expanded="false">${f.label}</button>
        <div class="pop-panel" role="group" aria-label="${f.label}">${f.key === "rent" ? `<p class="panel-note">以每月總額（租金＋管理費）計算</p>` : ""}${chips(f)}</div>
      </div>`).join("");
    $("#more-body").innerHTML = FILTERS.filter((f) => !f.main).map((f) =>
      `<section class="more-row"><h3>${f.label}</h3>${chips(f)}</section>`).join("");

    document.addEventListener("click", (e) => {
      // 下拉面板開關
      const btn = e.target.closest(".pop > .pop-btn");
      const inPanel = e.target.closest(".pop-panel");
      $$(".pop").forEach((p) => {
        const open = btn && p.contains(btn) ? !p.classList.contains("open") : !!(inPanel && p.contains(inPanel));
        p.classList.toggle("open", open);
        $(".pop-btn", p).setAttribute("aria-expanded", String(open));
      });
      // 條件按鈕
      const chip = e.target.closest(".chip");
      if (chip) {
        const f = FILTERS.find((x) => x.key === chip.dataset.key) || { kind: "multi", key: chip.dataset.key };
        const v = chip.dataset.v;
        if (f.kind === "multi") state[f.key].has(v) ? state[f.key].delete(v) : state[f.key].add(v);
        else {
          state[f.key] = state[f.key] === v ? "" : v;
          if (f.key === "rent") { rentMin = rentMax = ""; syncRangeInputs(); }
        }
        update();
      }
      // 收藏、比較
      const fav = e.target.closest("[data-fav]");
      if (fav) { e.preventDefault(); toggleSaved(fav.dataset.fav); }
      const cmp = e.target.closest("[data-cmp]");
      if (cmp) { e.preventDefault(); toggleCompare(cmp.dataset.cmp); }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      $$(".pop").forEach((p) => p.classList.remove("open"));
      closeMore();
    });
    document.addEventListener("input", (e) => {
      if (e.target.dataset.range) {
        if (e.target.dataset.range === "min") rentMin = e.target.value; else rentMax = e.target.value;
        if (rentMin || rentMax) state.rent = "";
        update();
      } else if (e.target.form === form) {
        if (e.target === form.city) refreshDistricts();
        update();
      }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      $$(".pop").forEach((p) => p.classList.remove("open"));
      if (currentRoute !== "") location.hash = "#/";
      views.list.scrollIntoView({ behavior: "smooth" });
    });

    $("#open-more").addEventListener("click", openMore);
    $("#more-close").addEventListener("click", closeMore);
    $("#more-apply").addEventListener("click", () => { closeMore(); views.list.scrollIntoView({ behavior: "smooth" }); });
    $("#more-clear").addEventListener("click", clearAll);
    $("#more").addEventListener("click", (e) => { if (e.target.id === "more") closeMore(); });

    $("#active").addEventListener("click", (e) => {
      if (e.target.closest("#clear-all")) return clearAll();
      const t = e.target.closest("[data-clear]");
      if (!t) return;
      const [k, v] = t.dataset.clear.split("|");
      if (k === "rentRange") { rentMin = rentMax = ""; syncRangeInputs(); }
      else if (k === "q" || AREA_FIELDS.includes(k)) { form[k].value = ""; if (k === "city") refreshDistricts(); }
      else if (state[k] instanceof Set) state[k].delete(v);
      else state[k] = "";
      update();
    });
  }

  function openMore() { $("#more").hidden = false; document.body.style.overflow = "hidden"; $("#more-close").focus(); }
  function closeMore() { $("#more").hidden = true; document.body.style.overflow = ""; }
  function syncRangeInputs() {
    $$("[data-range=min]").forEach((i) => (i.value = rentMin));
    $$("[data-range=max]").forEach((i) => (i.value = rentMax));
  }
  function clearAll() {
    resetState(FILTERS);
    rentMin = rentMax = "";
    ["q", ...AREA_FIELDS].forEach((k) => (form[k].value = ""));
    refreshDistricts();
    syncRangeInputs();
    update();
  }

  // ---- 網址記住條件（可分享） ----
  function writeUrl() {
    const p = new URLSearchParams();
    ["q", ...AREA_FIELDS, "sort"].forEach((k) => form[k].value && !(k === "sort" && form[k].value === "new") && p.set(k, form[k].value));
    if (state.district.size) p.set("district", [...state.district].join(","));
    FILTERS.forEach((f) => {
      const s = state[f.key];
      if (s instanceof Set ? s.size : s) p.set(f.key, s instanceof Set ? [...s].join(",") : s);
    });
    if (rentMin) p.set("rmin", rentMin);
    if (rentMax) p.set("rmax", rentMax);
    const qs = p.toString();
    history.replaceState(null, "", `${location.pathname}${qs ? "?" + qs : ""}${location.hash}`);
  }
  function readUrl() {
    const p = new URLSearchParams(location.search);
    if (p.get("city")) { form.city.value = p.get("city"); refreshDistricts(); }
    ["q", "mrt", "sort"].forEach((k) => p.get(k) && (form[k].value = p.get(k)));
    if (p.get("district")) { state.district = new Set(p.get("district").split(",")); refreshDistricts(); }
    FILTERS.forEach((f) => { const v = p.get(f.key); if (v) state[f.key] = f.kind === "multi" ? new Set(v.split(",")) : v; });
    rentMin = p.get("rmin") || ""; rentMax = p.get("rmax") || "";
    syncRangeInputs();
  }

  // ---- 篩選 ----
  function matches(l) {
    const q = form.q.value.trim().toLowerCase();
    if (q && ![l.id, l.title, l.city, l.district, l.location, l.mrt, l.layout, l.type].join(" ").toLowerCase().includes(q)) return false;
    for (const k of AREA_FIELDS) if (form[k].value && l[k] !== form[k].value) return false;
    if (state.district.size && !state.district.has(l.district)) return false;
    const t = total(l);
    if (rentMin && !(t >= Number(rentMin))) return false;
    if (rentMax && !(t <= Number(rentMax))) return false;
    for (const f of FILTERS) {
      const s = state[f.key];
      if (f.kind === "single") {
        if (s && !f.options.find((o) => o.v === s)?.test(l)) return false;
      } else if (s.size) {
        if (f.any) { if (![...s].some((v) => f.options.find((o) => o.v === v)?.test(l))) return false; continue; }
        if (f.special) { if (s.has("排除頂樓加蓋") && l.rooftop) return false; continue; }
        const have = new Set(l[f.field] || []);
        for (const v of s) if (!have.has(v)) return false;
      }
    }
    return true;
  }
  function sorted(items) {
    const s = form.sort.value;
    return items.sort((a, b) =>
      s === "totalAsc" ? total(a) - total(b) :
      s === "totalDesc" ? total(b) - total(a) :
      s === "sizeDesc" ? (num(b.sizePing) || 0) - (num(a.sizePing) || 0) :
      String(b.listedAt).localeCompare(String(a.listedAt))
    );
  }

  // ---- 共用小元件 ----
  const heart = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2Z"/></svg>`;
  const favBtn = (l, cls = "fav") =>
    `<button type="button" class="${cls}" data-fav="${esc(l.id)}" aria-pressed="${saved.has(l.id)}" aria-label="${saved.has(l.id) ? "取消收藏" : "收藏"} ${esc(l.title)}">${heart}</button>`;
  const cmpBtn = (l, cls = "cmp-btn") => {
    const on = compare.includes(l.id);
    return `<button type="button" class="${cls}" data-cmp="${esc(l.id)}" aria-pressed="${on}">${on ? "已加入比較" : "加入比較"}</button>`;
  };
  function conds(l, limit = 99) {
    const ok = (l.features || []).slice(0, limit).map((t) => `<li class="cond ok"><span aria-hidden="true">✓</span>${esc(t)}</li>`);
    // 待確認的項目一律當作「不可」，網站上不顯示
    const ask = [];
    const park = hasParking(l) ? [`<li class="cond ok"><span aria-hidden="true">✓</span>${esc(parkingName(l))}${parkingExtra(l) ? "（另租）" : ""}</li>`] : [];
    const items = ok.concat(park, ask);
    return items.length ? `<ul class="conds">${items.join("")}</ul>` : "";
  }
  // 樓層：有 floorText（多樓層、夾層、整棟）就顯示它，數字開頭的後面加「樓」
  const floorLabel = (l) => {
    const t = String(l.floorText || "").trim();
    if (t) return /^[B\d]/i.test(t) && !/樓$/.test(t) ? `${t} 樓` : t;
    return l.floor ? `${l.floor} 樓` : "";
  };
  const floorFull = (l) => { const f = floorLabel(l); return f ? `${f}${l.totalFloors ? `／共 ${l.totalFloors} 樓` : ""}${l.rooftop ? "（頂樓加蓋）" : ""}` : ""; };
  const specLine = (l) => [place(l), l.layout, l.sizePing ? `約 ${l.sizePing} 坪` : "", floorLabel(l) ? `${floorLabel(l).replace(/ 樓$/, "")}／${l.totalFloors || "?"} 樓` : ""]
    .filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join("");
  function priceBlock(l) {
    const parts = [`租金 ${money(l.rent)} 元`];
    if (num(l.mgmtFee) > 0) parts.push(`管理費 ${mgmtText(l)}`);
    const fee = parts.join("＋") + (num(l.mgmtFee) > 0 ? "" : "（無管理費或已含）");
    return `<p class="price">每月 <b>${money(total(l))}</b> 元</p>
      <p class="fee">${fee}</p>${parkingExtra(l) ? `<p class="fee">車位可另租，每月 ${money(parkingFeeOf(l))} 元</p>` : ""}`;
  }

  // ---- 列表 ----
  function optLabel(f, v) { const o = f.options.find((x) => (typeof x === "string" ? x : x.v) === v); return typeof o === "string" ? o : o?.label; }

  function renderControls() {
    $$(".chip").forEach((b) => {
      const s = state[b.dataset.key];
      const on = s instanceof Set ? s.has(b.dataset.v) : s === b.dataset.v;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const setBtn = (sel, label, text) => { const b = $(sel); b.textContent = text || label; b.classList.toggle("on", !!text); };
    const ds = [...state.district];
    const distText = ds.length > 1 ? `${ds[0]}等 ${ds.length} 區` : ds[0] || "";
    setBtn('.pop[data-pop="area"] > .pop-btn', "區域", distText || form.mrt.value || (form.city.closest(".field").hidden ? "" : form.city.value));
    FILTERS.filter((f) => f.main).forEach((f) => {
      let text = "";
      if (f.key === "rent" && (rentMin || rentMax)) text = `${rentMin ? money(rentMin) : 0}–${rentMax ? money(rentMax) : "不限"} 元`;
      else if (state[f.key]) text = optLabel(f, state[f.key]);
      setBtn(`.pop[data-pop="${f.key}"] > .pop-btn`, f.label, text);
    });
    const moreN = FILTERS.filter((f) => !f.main).reduce((n, f) => n + (state[f.key] instanceof Set ? state[f.key].size : state[f.key] ? 1 : 0), 0) + (form.q.value ? 1 : 0);
    $("#more-n").textContent = moreN ? moreN : "";
    $("#open-more").classList.toggle("on", moreN > 0);

    const tags = [];
    const add = (key, label) => tags.push(`<button type="button" class="active-tag" data-clear="${esc(key)}" aria-label="移除條件 ${esc(label)}">${esc(label)}<span aria-hidden="true">×</span></button>`);
    ["q", ...AREA_FIELDS].forEach((k) => form[k].value && !(k === "city" && form.city.closest(".field").hidden) && add(k, form[k].value));
    state.district.forEach((d) => add(`district|${d}`, d));
    if (rentMin || rentMax) add("rentRange", `月付 ${rentMin || 0}–${rentMax || "不限"} 元`);
    FILTERS.forEach((f) => {
      const s = state[f.key];
      if (s instanceof Set) s.forEach((v) => add(`${f.key}|${v}`, v));
      else if (s) add(f.key, optLabel(f, s));
    });
    $("#active").innerHTML = tags.length ? tags.join("") + `<button type="button" class="clear-all" id="clear-all">清除全部</button>` : "";
  }

  function card(l) {
    const photo = (l.photos || [])[0];
    const href = `#/${encodeURIComponent(l.id)}`;
    return `<article class="card">
      <div class="photo">
        <a href="${href}" tabindex="-1" aria-hidden="true">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy">` : `<span class="no-photo">照片準備中</span>`}</a>
        ${favBtn(l)}
        ${(l.photos || []).length > 1 ? `<span class="photo-n" aria-label="共 ${l.photos.length} 張照片"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6.5" width="17" height="13" rx="2"/><circle cx="12" cy="13" r="3.4"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/></svg>${l.photos.length}</span>` : ""}
      </div>
      <h3 class="card-title"><a href="${href}">${esc(l.title)}</a></h3>
      ${priceBlock(l)}
      ${subsidyLine(l)}
      <p class="spec">${specLine(l)}</p>
      ${conds(l, 3)}
      <div class="card-foot">${cmpBtn(l)}</div>
    </article>`;
  }

  // ---- 分頁：每頁 15 間 ----
  const PER_PAGE = 15;
  let page = 1, pageOf = "";
  function pagerHtml(pages) {
    if (pages <= 1) return "";
    // 顯示第一頁、最後一頁和目前頁前後兩頁，中間用 … 省略
    const near = matchMedia("(max-width: 680px)").matches ? 1 : 2;
    const nums = [...new Set([1, pages, ...Array.from({ length: near * 2 + 1 }, (_, i) => page - near + i)])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    let out = "", prev = 0;
    for (const n of nums) {
      if (n - prev > 1) out += `<span class="pg-gap" aria-hidden="true">…</span>`;
      out += n === page ? `<span class="pg-num current" aria-current="page">${n}</span>` : `<button type="button" class="pg-num" data-page="${n}" aria-label="第 ${n} 頁">${n}</button>`;
      prev = n;
    }
    return `<button type="button" class="pg-step" data-page="${page - 1}" ${page === 1 ? "disabled" : ""} aria-label="上一頁"><span class="pg-word">上一頁</span><span class="pg-arrow" aria-hidden="true">‹</span></button>${out}<button type="button" class="pg-step" data-page="${page + 1}" ${page === pages ? "disabled" : ""} aria-label="下一頁"><span class="pg-word">下一頁</span><span class="pg-arrow" aria-hidden="true">›</span></button>
      <form class="pg-jump" data-pages="${pages}" novalidate><label>跳到第<input type="number" inputmode="numeric" min="1" max="${pages}" name="p" aria-label="輸入頁碼，共 ${pages} 頁">頁</label><button type="submit">前往</button></form>`;
  }
  function goPage(n) {
    page = n;
    renderList(currentRoute === "saved");
    const top = $("#list-view").getBoundingClientRect().top + scrollY - ($(".site-header").offsetHeight || 0) - 12;
    window.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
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

  function renderList(onlySaved) {
    renderControls();
    let items = listings.filter(matches);
    if (onlySaved) items = items.filter((l) => saved.has(l.id));
    sorted(items);
    $("#list-title").textContent = onlySaved ? "我的收藏" : "最新物件";
    $("#count").textContent = `${items.length} 間`;
    $("#more-apply").textContent = `查看 ${items.length} 間物件`;
    if (pageOf !== (onlySaved ? "saved" : "list")) { pageOf = onlySaved ? "saved" : "list"; page = 1; }
    const pages = Math.max(1, Math.ceil(items.length / PER_PAGE));
    page = Math.min(Math.max(1, page), pages);
    const shown = items.slice((page - 1) * PER_PAGE, page * PER_PAGE);
    $("#pager").innerHTML = pagerHtml(pages);
    const savedLive = onlySaved ? listings.filter((l) => saved.has(l.id)) : [];
    $("#ask-saved").hidden = !savedLive.length;
    if (savedLive.length) $("#ask-saved").innerHTML = `<p><strong>收藏了 ${savedLive.length} 間</strong>不用一間一間問，按一下就把全部物件編號整理成一則訊息。</p>
      <div class="ask-actions">${cfg.lineContactUrl ? `<a class="btn-line" data-ask="saved" href="${esc(cfg.lineContactUrl)}" target="_blank" rel="noopener">複製訊息並開啟 LINE</a>` : ""}
      <button type="button" class="btn-outline" data-ask="saved">只複製訊息</button></div>`;
    if (pages > 1) $("#count").textContent = `${items.length} 間，第 ${page}／${pages} 頁`;
    grid.innerHTML = items.length ? shown.map(card).join("") : onlySaved
      ? `<div class="empty-state"><strong>還沒有收藏的物件</strong>在物件照片右上角按愛心，就會收進這裡。<a href="#/">去看物件</a></div>`
      : `<div class="empty-state"><strong>沒有符合條件的物件</strong>移除幾個條件，或按「清除全部」重新找。</div>`;
  }

  function update() { page = 1; writeUrl(); if (currentRoute === "" || currentRoute === "saved") renderList(currentRoute === "saved"); else renderControls(); }

  // ---- 收藏、比較 ----
  // 登入的人收藏存在帳號；沒登入存在這台裝置
  function persist() { if (!me.user) store.set("fzf-saved", [...saved]); renderBadges(); }
  function renderBadges() {
    $("#saved-n").textContent = listings.filter((l) => saved.has(l.id)).length || "";
    const tray = $("#compare-tray");
    tray.hidden = compare.length === 0 || currentRoute === "compare";
    document.body.classList.toggle("has-tray", !tray.hidden);
    $("#tray-items").innerHTML = compare.map((id) => {
      const l = listings.find((x) => x.id === id);
      return l ? `<span class="tray-item">${esc(l.title)}<button type="button" data-cmp="${esc(id)}" aria-label="從比較移除 ${esc(l.title)}">×</button></span>` : "";
    }).join("") + `<span class="tray-hint">${compare.length}／${MAX_COMPARE} 間</span>`;
    $("#tray-go").classList.toggle("disabled", compare.length < 2);
    $("#tray-go").setAttribute("aria-disabled", String(compare.length < 2));
  }
  function toggleSaved(id) {
    const on = !saved.has(id);
    on ? saved.add(id) : saved.delete(id);
    persist();
    if (me.user) {
      fetch(`/api/favorites/${encodeURIComponent(id)}`, { method: on ? "PUT" : "DELETE", credentials: "same-origin" })
        .then(async (r) => {
          if (r.ok) return;
          const d = await r.json().catch(() => ({}));
          if (r.status === 401) { me.user = null; renderAccountNav(); flash("登入已過期，請重新登入，收藏才會存到帳號"); return; }
          on ? saved.delete(id) : saved.add(id); persist(); syncFavButtons(id); flash(d.error || "收藏沒有存到，請再試一次");
        })
        .catch(() => { on ? saved.delete(id) : saved.add(id); persist(); syncFavButtons(id); flash("網路不穩，收藏沒有存到"); });
    }
    syncFavButtons(id);
  }
  function syncFavButtons(id) {
    $$(`[data-fav="${CSS.escape(id)}"]`).forEach((b) => {
      b.setAttribute("aria-pressed", String(saved.has(id)));
      b.setAttribute("aria-label", b.getAttribute("aria-label").replace(/^(取消收藏|收藏)/, saved.has(id) ? "取消收藏" : "收藏"));
    });
    if (currentRoute === "saved") renderList(true);
  }

  // ---- 帳號（LINE 登入） ----
  async function applyMe(data) {
    if (!data) return;
    me = data;
    if (me.user) {
      // 第一次登入：把這台裝置上的收藏併進帳號，之後就以帳號為準
      const local = store.get("fzf-saved");
      let favs = me.favorites || [];
      if (local.length) {
        const r = await fetch("/api/favorites/merge", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: local }) }).catch(() => null);
        if (r && r.ok) { favs = (await r.json()).favorites; try { localStorage.removeItem("fzf-saved"); } catch {} }
      }
      saved = new Set(favs);
    }
    renderAccountNav();
  }
  function renderAccountNav() {
    const a = $("#nav-account");
    const u = me.user;
    a.setAttribute("aria-label", u ? `我的帳號（${u.name || "已登入"}）` : "登入");
    a.innerHTML = u && u.picture
      ? `<img class="nav-avatar" src="${esc(u.picture)}" alt="" width="28" height="28" referrerpolicy="no-referrer">`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-3.9 3.9-6 7.5-6s6.6 2.1 7.5 6"/></svg><span class="nav-label">登入</span>`;
    $("#nav-admin").hidden = !me.admin;
  }
  const lineBtn = (next = "#/account") => me.lineLogin
    ? `<a class="btn-line-login" href="/api/auth/line/start?next=${encodeURIComponent(next)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c-5 0-9 3.2-9 7.2 0 3.6 3.2 6.6 7.5 7.1.3.1.7.2.8.5.1.2.1.6 0 .8l-.1.8c0 .2-.2.9.8.5s5.4-3.2 7.4-5.5c1.4-1.5 2-3 2-4.2 0-4-4-7.2-9-7.2Z"/></svg>用 LINE 登入</a>`
    : `<p class="account-note">LINE 登入還在設定中，暫時無法使用。收藏會先存在這台裝置上。</p>`;
  const STEPS = ["已收到", "整理中", "已傳物件", "約看房", "已成交"];
  const dateText = (s) => new Date(s).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" });
  function inquiriesBlock() {
    const list = me.inquiries || [];
    if (!list.length) return cfg.consultFormUrl && me.progress
      ? `<section class="inq"><h2>找房需求進度</h2><p class="inq-empty">還沒有填過找房需求表單。<a href="#/consult">填寫需求</a>，送出後進度會顯示在這裡。</p></section>` : "";
    return `<section class="inq"><h2>找房需求進度</h2>${list.map((q) => {
      const closed = q.status === "已結案";
      const at = STEPS.indexOf(q.status);
      return `<article class="inq-item">
        <p class="inq-meta">${dateText(q.createdAt)} 送出${closed ? "，已結案" : ""}</p>
        ${closed ? "" : `<ol class="inq-steps">${STEPS.map((s, i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}"${i === at ? ' aria-current="step"' : ""}>${s}</li>`).join("")}</ol>`}
        ${q.message ? `<p class="inq-msg"><span>顧問留言</span>${esc(q.message)}</p>` : ""}
      </article>`;
    }).join("")}</section>`;
  }
  async function refreshMe() {
    const d = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (d) { me = { ...me, ...d }; if (!me.user) return; saved = new Set(d.favorites || []); persist(); }
  }
  function renderAccount(fresh = true) {
    if (fresh && me.user) refreshMe().then(() => { if (currentRoute === "account") renderAccount(false); });
    document.title = "會員登入｜豐找房";
    const u = me.user;
    const nSaved = listings.filter((l) => saved.has(l.id)).length;
    const adminBox = me.admin
      ? `<div class="account-admin"><p>你目前以管理員身分登入。</p><a class="primary-btn" href="/admin.html">前往管理後台</a></div>`
      : `<details class="admin-login">
          <summary>管理員登入</summary>
          <form id="admin-login-form" autocomplete="on">
            <label class="field"><span>後台密碼</span><input class="text-input" type="password" name="password" autocomplete="current-password" required></label>
            <button type="submit" class="primary-btn">登入後台</button>
            <p class="form-error" role="alert" id="admin-login-error"></p>
          </form>
        </details>`;
    views.account.innerHTML = u ? `
      <div class="account-card">
        <div class="account-who">
          ${u.picture ? `<img src="${esc(u.picture)}" alt="" width="72" height="72" referrerpolicy="no-referrer">` : ""}
          <div><h1 class="page-title">${esc(u.name || "會員")}</h1><p>已用 LINE 登入。收藏的物件存在帳號裡，換手機或電腦登入也看得到。</p></div>
        </div>
        ${inquiriesBlock()}
        <ul class="account-links">
          <li><a href="#/saved">我的收藏<span>${nSaved} 間</span></a></li>
          ${cfg.consultFormUrl ? `<li><a href="#/consult">填寫找房需求表單</a></li>` : ""}
        </ul>
        <div class="account-actions">
          <button type="button" class="text-btn" id="logout-btn">登出</button>
          <button type="button" class="text-btn danger" id="delete-btn">刪除帳號</button>
        </div>
      </div>
      ${me.admin ? adminBox : ""}` : `
      <div class="account-card">
        <h1 class="page-title">會員登入</h1>
        <p>用 LINE 登入後，收藏的物件會存到你的帳號，換手機或電腦都看得到。不用另外註冊或記密碼。</p>
        ${lineBtn()}
        <p class="account-fine">沒登入也能收藏，只是會存在這台裝置的瀏覽器裡。登入時會自動併進帳號。我們只會拿到你的 LINE 名稱和大頭貼，詳見<a href="#/privacy">隱私權說明</a>。</p>
      </div>
      <div class="account-staff">${adminBox}</div>`;
  }
  async function adminLogin(form) {
    const btn = form.querySelector("button"), err = $("#admin-login-error");
    btn.disabled = true; err.textContent = "";
    try {
      const r = await fetch("/api/admin/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: form.password.value.trim() }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "登入失敗");
      location.href = "/admin.html";
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  }
  document.addEventListener("submit", (e) => {
    if (e.target.id === "admin-login-form") { e.preventDefault(); adminLogin(e.target); }
  });
  document.addEventListener("click", async (e) => {
    if (e.target.id === "logout-btn") {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
      me.user = null; saved = new Set(); persist(); renderAccountNav(); renderAccount(); flash("已登出");
    }
    if (e.target.id === "delete-btn") {
      const b = e.target;
      if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "再按一次確定刪除（收藏會一起清掉）"; return; }
      const r = await fetch("/api/me/delete", { method: "POST", credentials: "same-origin" }).catch(() => null);
      if (r && r.ok) { me.user = null; saved = new Set(); persist(); renderAccountNav(); renderAccount(); flash("帳號已刪除"); }
      else flash("刪除失敗，請再試一次");
    }
  });
  function renderPrivacy() { document.title = "隱私權說明｜豐找房"; }

  function toggleCompare(id) {
    if (compare.includes(id)) compare = compare.filter((x) => x !== id);
    else if (compare.length >= MAX_COMPARE) { flash(`最多比較 ${MAX_COMPARE} 間，請先移除一間`); return; }
    else compare.push(id);
    persist();
    $$(`.cmp-btn[data-cmp="${CSS.escape(id)}"], .cmp-link[data-cmp="${CSS.escape(id)}"]`).forEach((b) => {
      const on = compare.includes(id);
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "已加入比較" : "加入比較";
    });
    if (currentRoute === "compare") renderCompare();
  }
  function flash(msg) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ---- 租屋補貼（300 億中央擴大租金補貼）：快篩＋試算。設定存在這台裝置，之後可租補的物件會顯示扣掉租補後的月付 ----
  // 金額與倍數依內政部 115、116 年公告；實際資格與金額以政府審核為準
  const SUB = {
    metro: ["中區", "北區", "北屯區", "西區", "西屯區", "東區", "南區", "南屯區", "大里區", "大雅區", "潭子區", "龍井區", "豐原區", "大甲區", "太平區", "沙鹿區", "烏日區"],
    table: { metro: [5000, 4000, 2400], outer: [3600, 3200, 2000] },
    rentCap: 45000,
    levels: [
      ["1", "第一級：家裡 2 人以上是低收入戶，或 3 人以上是中低收入戶"],
      ["2", "第二級：一般家庭（新婚、有小孩也算這級）"],
      ["3", "第三級：自己一個人住、未滿 40 歲、沒有弱勢身分"],
    ],
    bonus: [
      ["1", "沒有加碼"],
      ["1.2", "單身青年（18–39 歲）×1.2"],
      ["1.3", "新婚，2025 年底前登記結婚 ×1.3"],
      ["1.5", "新婚，2026 年起登記結婚 ×1.5"],
      ["1.4", "有 1 個未成年子女（含懷孕中）×1.4"],
      ["1.6", "有 2 個未成年子女 ×1.6"],
      ["1.8", "有 3 個未成年子女 ×1.8"],
      ["2", "有 1 個 2026 年起出生的孩子 ×2"],
      ["2.5", "有 2 個 2026 年起出生的孩子 ×2.5"],
      ["3", "有 3 個 2026 年起出生的孩子 ×3"],
      ["1.4e", "低收入戶或中低收入戶 ×1.4"],
      ["1.2s", "身心障礙、原住民、65 歲以上等社會弱勢 ×1.2"],
    ],
  };
  const subArea = (district) => (district && !SUB.metro.includes(district) ? "outer" : "metro");
  const subMult = (b) => parseFloat(b) || 1;
  let subPrefs = (() => { try { return JSON.parse(localStorage.getItem("fzf-subsidy")) || null; } catch { return null; } })();
  const canSubsidy = (l) => (l.features || []).includes("可申請租補");
  // 每月可領：級距上限 × 加碼倍數，不超過租金；租金超過上限就不能領
  function subsidyOf(rent, district, prefs = subPrefs) {
    rent = num(rent);
    if (!prefs || !Number.isFinite(rent) || rent <= 0 || rent > SUB.rentCap) return 0;
    const base = SUB.table[subArea(district)][Number(prefs.level) - 1] || 0;
    return Math.min(Math.round(base * subMult(prefs.bonus)), rent);
  }
  const subsidyLine = (l, cls = "sub-line") => {
    if (!canSubsidy(l) || !subPrefs) return "";
    const s = subsidyOf(l.rent, l.district);
    return s ? `<p class="${cls}">扣掉租補，每月約付 <b>${money(total(l) - s)}</b> 元<span>（租補約 ${money(s)} 元）</span></p>` : "";
  };

  function renderSubsidy() {
    document.title = "租補試算｜豐找房";
    const from = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
    const l = from && listings.find((x) => x.id === from);
    const p = subPrefs || { level: "2", bonus: "1" };
    const opts = (list, v) => list.map(([k, t]) => `<option value="${k}"${k === v ? " selected" : ""}>${esc(t)}</option>`).join("");
    const districts = [...SUB.metro, "東勢區", "神岡區", "大安區", "大肚區", "外埔區", "石岡區", "后里區", "和平區", "梧棲區", "清水區", "新社區", "霧峰區"];
    views.subsidy.innerHTML = `${l ? `<a class="back" href="#/${encodeURIComponent(l.id)}">← 回到「${esc(l.title)}」</a>` : ""}
      <h1 class="page-title">租屋補貼試算</h1>
      <p class="sub-lead">政府的「300 億元中央擴大租金補貼」：年滿 18 歲、家裡沒有自己的房子、收入在門檻內就能申請，<strong>不需要房東同意</strong>，全年都可以線上申請。先在這裡看看自己大概能不能領、每個月能領多少。</p>

      <section class="sub-box">
        <h2>1. 先看能不能領</h2>
        <form id="sub-check" class="sub-form">
          <label class="field"><span>你的年齡</span><select name="age"><option value="">請選擇</option><option value="u18">未滿 18 歲</option><option value="ok">18 歲以上</option></select></label>
          <label class="field"><span>你、配偶或未成年子女名下有房子嗎</span><select name="house"><option value="">請選擇</option><option value="no">沒有</option><option value="yes">有</option></select></label>
          <label class="field"><span>家裡每人每月平均收入大約</span><select name="income"><option value="">請選擇</option><option value="low">4.8 萬以下</option><option value="mid">4.8 萬 – 5.6 萬</option><option value="high">5.6 萬以上</option><option value="unk">不清楚</option></select></label>
          <label class="field"><span>你是新婚（2 年內）、有未成年子女或懷孕中嗎</span><select name="family"><option value="">請選擇</option><option value="no">都不是</option><option value="yes">是</option></select></label>
        </form>
        <p id="sub-verdict" class="sub-verdict" aria-live="polite">選好上面四題，這裡會顯示結果。</p>
      </section>

      <section class="sub-box">
        <h2>2. 每個月能領多少</h2>
        <form id="sub-calc" class="sub-form">
          <label class="field"><span>每月租金（不含管理費）</span><input class="text-input" name="rent" type="number" inputmode="numeric" min="0" step="500" placeholder="例如 15000" value="${l ? esc(l.rent) : ""}"></label>
          <label class="field"><span>租屋在哪一區</span><select name="district">${districts.map((d) => `<option${(l ? l.district : p.district || "西屯區") === d ? " selected" : ""}>${d}</option>`).join("")}</select></label>
          <label class="field wide"><span>補貼級別</span><select name="level">${opts(SUB.levels, p.level)}</select></label>
          <label class="field wide"><span>加碼身分（有好幾個就選倍數最高的，不會疊加）</span><select name="bonus">${opts(SUB.bonus, p.bonus)}</select></label>
        </form>
        <div id="sub-result" class="sub-result" aria-live="polite"></div>
        <div class="sub-actions">
          <button type="button" class="primary-btn" id="sub-save">用這個設定看物件</button>
          ${subPrefs ? `<button type="button" class="text-btn" id="sub-clear">清除設定</button>` : ""}
        </div>
        <p class="sub-fine">按下「用這個設定看物件」後，標示「可申請租補」的物件會直接顯示扣掉租補後每月大約要付多少。設定只存在你這台裝置。</p>
      </section>

      <section class="sub-box sub-notes">
        <h2>申請前要知道</h2>
        <ul>
          <li>台中市月租金超過 4.5 萬元不能申請；補貼不會超過實際租金。</li>
          <li>房子要有房屋稅籍。頂樓加蓋要另外有合法證明，大多不能申請。</li>
          <li>套房、雅房：同一個地址能申請的戶數，依整個地址的登記坪數計算（大約每 2 坪 1 戶），人太多可能領不到。</li>
          <li>收入門檻、金額以政府當年度公告和審核結果為準，這裡只是估算。申請請到<a href="https://www.nlma.gov.tw/" target="_blank" rel="noopener">國土管理署</a>網站。</li>
        </ul>
        <p>想找可以申請租補的房子？<a href="#/" id="sub-browse">看可申請租補的物件</a>，或<a href="#/consult">填找房需求</a>讓我們幫你挑。</p>
      </section>`;

    const check = $("#sub-check"), calc = $("#sub-calc");
    const verdict = () => {
      const f = Object.fromEntries(new FormData(check));
      const v = $("#sub-verdict");
      if (f.age === "u18") return (v.className = "sub-verdict no", v.textContent = "未滿 18 歲還不能申請。");
      if (f.house === "yes") return (v.className = "sub-verdict no", v.textContent = "家裡有自有住宅就不能申請。");
      if (!f.age || !f.house || !f.income || !f.family) return (v.className = "sub-verdict", v.textContent = "選好上面四題，這裡會顯示結果。");
      if (f.income === "low" || (f.income === "mid" && f.family === "yes"))
        return (v.className = "sub-verdict ok", v.textContent = f.family === "yes" ? "看起來可以領，而且有加碼！到下面試算金額。" : "看起來可以領！到下面試算金額。");
      if (f.income === "unk") return (v.className = "sub-verdict maybe", v.textContent = "收入是關鍵。台中市大約是每人每月 4.8 萬（新婚或有小孩約 5.6 萬）以下，可以先試算看看。");
      return (v.className = "sub-verdict no", v.textContent = f.income === "mid" ? "收入可能超過門檻（新婚、有小孩的家庭門檻比較高）。" : "收入可能超過門檻，不太能申請。");
    };
    const read = () => { const f = Object.fromEntries(new FormData(calc)); return { rent: f.rent, district: f.district, level: f.level, bonus: f.bonus }; };
    const result = () => {
      const f = read(), rent = num(f.rent), out = $("#sub-result");
      const base = SUB.table[subArea(f.district)][Number(f.level) - 1];
      const max = Math.round(base * subMult(f.bonus));
      if (!Number.isFinite(rent) || rent <= 0) { out.innerHTML = `<p>這一區、這個級別每月最多可領 <b>${money(max)}</b> 元。填上租金就能算出實際要付多少。</p>`; return; }
      if (rent > SUB.rentCap) { out.innerHTML = `<p class="no">月租金超過 ${money(SUB.rentCap)} 元，不能申請租金補貼。</p>`; return; }
      const sub = subsidyOf(rent, f.district, f);
      out.innerHTML = `<dl class="sub-dl"><div><dt>每月可領</dt><dd><b>${money(sub)}</b> 元</dd></div><div><dt>扣掉後每月房租</dt><dd><b>${money(rent - sub)}</b> 元</dd></div><div><dt>一年大約省</dt><dd><b>${money(sub * 12)}</b> 元</dd></div></dl>`;
    };
    check.addEventListener("change", verdict);
    calc.addEventListener("input", result);
    result();
    $("#sub-save").addEventListener("click", () => {
      const f = read();
      subPrefs = { level: f.level, bonus: f.bonus, district: f.district };
      try { localStorage.setItem("fzf-subsidy", JSON.stringify(subPrefs)); } catch {}
      flash("已設定，可租補的物件會顯示扣掉租補後的月付");
      location.hash = l ? `#/${encodeURIComponent(l.id)}` : "#/";
    });
    $("#sub-clear")?.addEventListener("click", () => {
      subPrefs = null;
      try { localStorage.removeItem("fzf-subsidy"); } catch {}
      flash("已清除租補設定");
      renderSubsidy();
    });
    $("#sub-browse").addEventListener("click", (e) => {
      e.preventDefault();
      clearAll();
      state.feat.add("可申請租補");
      location.hash = "#/";
      update();
    });
  }

  // ---- 物件頁 ----
  function renderDetail(id) {
    const l = listings.find((x) => x.id === id);
    if (!l) {
      views.detail.innerHTML = `<a class="back" href="#/">← 回到物件列表</a><div class="empty-state"><strong>這間已經租出或下架了</strong><a href="#/">看看其他可租物件</a></div>`;
      return;
    }
    const photos = l.photos || [];
    const gallery = photos.length
      ? `<div class="gallery n${Math.min(photos.length, 3)}" id="gallery">${photos.map((p, i) => `<img src="${esc(p)}" alt="${i ? `${esc(l.title)} 照片 ${i + 1}` : esc(l.title)}" data-i="${i}">`).join("")}</div>
         ${photos.length > 1 ? `<div class="dots" aria-hidden="true">${photos.map((_, i) => `<span class="${i ? "" : "on"}"></span>`).join("")}</div>
         <button type="button" class="all-photos" data-i="0">查看全部 ${photos.length} 張照片</button>` : ""}`
      : `<div class="gallery n0"><span class="no-photo">照片準備中</span></div>`;
    const fact = (k, v) => (v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : "");
    const list = (title, arr) => (arr && arr.length ? `<section class="d-sec"><h2>${title}</h2><ul class="checks">${arr.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></section>` : "");
    const lineBtn = (cls) => cfg.lineContactUrl
      ? `<a class="${cls}" data-ask="${esc(l.id)}" href="${esc(cfg.lineContactUrl)}" target="_blank" rel="noopener">LINE 預約帶看</a>`
      : `<span class="${cls} off" aria-disabled="true">LINE 預約帶看（即將開放）</span>`;
    const telBtn = (cls) => (cfg.phone ? `<a class="${cls}" href="${esc(telHref(cfg.phone))}" aria-label="打電話 ${esc(cfg.phone)}">打電話 ${esc(cfg.phone)}</a>` : "");
    const feeRows = [
      ["租金", `${money(l.rent)} 元`],
      ["管理費", num(l.mgmtFee) > 0 ? `每月 ${mgmtText(l)}` : "無／已含"],
      hasParking(l) ? ["車位費", parkingFeeText(l)] : null,
    ].filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");

    views.detail.innerHTML = `<a class="back" href="#/">← 回到物件列表</a>
      <div class="gallery-wrap">${gallery}</div>
      <div class="detail-grid">
        <article class="d-main">
          <h1>${esc(l.title)}</h1>
          <p class="d-place">${esc(place(l))}${l.location ? `，${esc(l.location)}` : ""}</p>
          ${conds(l)}
          <dl class="facts">
            ${fact("格局", l.layout)}
            ${fact("坪數", l.sizePing ? `約 ${l.sizePing} 坪` : "")}
            ${fact("樓層", floorFull(l))}
            ${fact("類型", l.type)}
            ${fact("型態", l.building)}
            ${fact("車位", hasParking(l) ? `${parkingName(l)}，${parkingExtra(l) ? `可另租，每月 ${money(parkingFeeOf(l))} 元，不租也可以` : "費用含在租金內"}` : "")}
            ${fact("性別", l.gender)}
          </dl>
          ${l.description ? `<section class="d-sec"><h2>物件介紹</h2><p class="desc">${esc(l.description)}</p></section>` : ""}
          ${list("設備", l.equipment)}
          ${list("租金包含", l.includes)}
          <section class="d-sec"><h2>位置</h2><p>${esc([place(l), l.location].filter(Boolean).join("，"))}</p><p class="d-note">詳細地址會在約看房時告訴你。</p></section>
        </article>
        <aside class="fee-card">
          ${priceBlock(l)}
          <dl class="fee-rows">${feeRows}</dl>
          ${canSubsidy(l) ? (subPrefs && subsidyOf(l.rent, l.district)
            ? `${subsidyLine(l, "sub-line sub-detail")}<a class="sub-link" href="#/subsidy?id=${encodeURIComponent(l.id)}">改租補設定</a>`
            : `<a class="sub-cta" href="#/subsidy?id=${encodeURIComponent(l.id)}">這間可申請租補，試算每月能省多少 →</a>`) : ""}
          ${lineBtn("btn-line")}
          ${telBtn("btn-tel")}
          <div class="fee-actions">${favBtn(l, "fav-inline")}${cmpBtn(l, "cmp-btn cmp-link")}</div>
          <div class="fee-more"><button type="button" class="text-btn" data-ask="${esc(l.id)}">複製詢問訊息</button><button type="button" class="text-btn" data-share="${esc(l.id)}">分享這間</button></div>
          <p class="code">物件編號 ${esc(l.id)}</p>
        </aside>
      </div>
      <div class="mobile-cta">${lineBtn("btn-line")}${cfg.phone ? `<a class="btn-tel-icon" href="${esc(telHref(cfg.phone))}" aria-label="打電話 ${esc(cfg.phone)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h2.6l1.4 4.2-2 1.5a12 12 0 0 0 6.2 6.2l1.5-2 4.2 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2Z"/></svg></a>` : ""}</div>`;

    $$("[data-i]", views.detail).forEach((el) => el.addEventListener("click", () => openLightbox(photos, Number(el.dataset.i))));
    const g = $("#gallery");
    if (g && photos.length > 1) g.addEventListener("scroll", () => {
      const i = Math.round(g.scrollLeft / g.clientWidth);
      $$(".dots span", views.detail).forEach((d, j) => d.classList.toggle("on", i === j));
    }, { passive: true });
    document.title = `${l.title}｜豐找房`;
  }

  // 看大圖：左右箭頭、鍵盤 ← →、手機左右滑都能切換；Esc、右上角 ×、點黑色背景關閉
  function openLightbox(photos, i) {
    $(".lightbox")?.remove();
    const n = photos.length;
    const opener = document.activeElement;
    const box = document.createElement("div");
    box.className = "lightbox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "照片");
    const arrow = (dir, label, d) => `<button type="button" class="lb-nav lb-${dir}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;
    box.innerHTML = `<img src="${esc(photos[i])}" alt="">
      <span class="lb-count" aria-live="polite">${i + 1} / ${n}</span>
      <button type="button" class="lb-close" aria-label="關閉"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      ${n > 1 ? arrow("prev", "上一張", "M15 5l-7 7 7 7") + arrow("next", "下一張", "M9 5l7 7-7 7") : ""}`;
    const img = $("img", box);
    const show = (k) => {
      i = (k + n) % n;
      img.src = photos[i];
      $(".lb-count", box).textContent = `${i + 1} / ${n}`;
      [photos[(i + 1) % n], photos[(i - 1 + n) % n]].forEach((src) => { new Image().src = src; });
    };
    const close = () => {
      box.remove();
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      opener?.focus?.();
    };
    const onKey = (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); if (n > 1) show(i + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (n > 1) show(i - 1); }
      else if (e.key === "Escape") close();
    };
    box.addEventListener("click", (e) => {
      if (e.target.closest(".lb-prev")) show(i - 1);
      else if (e.target.closest(".lb-next")) show(i + 1);
      else if (e.target.closest(".lb-close") || e.target === box) close();
    });
    let x0 = null;
    box.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    box.addEventListener("touchend", (e) => {
      if (x0 == null || n < 2) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 40) show(dx < 0 ? i + 1 : i - 1);
      x0 = null;
    });
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    document.body.appendChild(box);
    $(".lb-close", box).focus();
    show(i);
  }

  // ---- 回到頂端：往下捲一段後出現在右下角，會自動避開底部的比較列和 LINE 預約列 ----
  const toTop = $("#to-top");
  function placeToTop() {
    const bars = [$("#compare-tray"), $(".mobile-cta")].filter((el) => el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).position === "fixed");
    const h = Math.max(0, ...bars.map((el) => el.getBoundingClientRect().height));
    toTop.style.setProperty("--bottom-bar", `${h}px`);
    toTop.hidden = window.scrollY < 600;
  }
  toTop.addEventListener("click", () => {
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
  });
  window.addEventListener("scroll", placeToTop, { passive: true });
  window.addEventListener("resize", placeToTop);
  window.addEventListener("hashchange", () => setTimeout(placeToTop, 50));
  new MutationObserver(placeToTop).observe($("#compare-tray"), { attributes: true, attributeFilter: ["hidden"] });

  // ---- 比較頁 ----
  let onlyDiff = false;
  function renderCompare() {
    const items = compare.map((id) => listings.find((l) => l.id === id)).filter(Boolean);
    if (items.length < 2) {
      views.compare.innerHTML = `<a class="back" href="#/">← 回到物件列表</a><h1 class="page-title">比較物件</h1>
        <div class="empty-state"><strong>至少選 2 間才能比較</strong>在物件卡片按「加入比較」，最多可以選 ${MAX_COMPARE} 間。<a href="#/">去選物件</a></div>`;
      return;
    }
    const has = (l, t) => ((l.features || []).includes(t) ? "✓ 可以" : "× 不可");
    const rows = [
      ["每月總額", (l) => `${money(total(l))} 元`],
      ["租金", (l) => `${money(l.rent)} 元`],
      ["管理費", (l) => (num(l.mgmtFee) > 0 ? mgmtText(l) : "無／已含")],
      ["區域", (l) => place(l)],
      ["位置", (l) => l.location || "—"],
      ["捷運站", (l) => l.mrt || "—"],
      ["格局", (l) => l.layout || "—"],
      ["坪數", (l) => (l.sizePing ? `約 ${l.sizePing} 坪` : "—")],
      ["樓層", (l) => floorFull(l) || "—"],
      ["型態", (l) => l.building || "—"],
      ["寵物", (l) => ((l.features || []).some((f) => f.startsWith("可養")) ? `✓ ${(l.features || []).filter((f) => f.startsWith("可養")).join("、")}` : "× 不可")],
      ["車位", (l) => (!hasParking(l) ? "—" : `✓ ${parkingName(l)}`)],
      ["車位費", (l) => (hasParking(l) ? parkingFeeText(l) : "—")],
      ["租補", (l) => has(l, "可申請租補")],
      ["性別", (l) => l.gender || "—"],
      ["設備", (l) => (l.equipment || []).join("、") || "—"],
      ["租金包含", (l) => (l.includes || []).join("、") || "—"],
    ];
    const body = rows.map(([k, fn]) => {
      const vals = items.map(fn);
      const same = vals.every((v) => v === vals[0]);
      if (onlyDiff && same) return "";
      const cell = (v) => `<td class="${v.startsWith("✓") ? "c-ok" : v.startsWith("×") ? "c-no" : ""}">${esc(v)}</td>`;
      return `<tr class="${same ? "same" : "diff"}"><th scope="row">${k}</th>${vals.map(cell).join("")}</tr>`;
    }).join("");
    views.compare.innerHTML = `<a class="back" href="#/">← 回到物件列表</a>
      <div class="compare-head">
        <h1 class="page-title">比較 ${items.length} 間物件</h1>
        <label class="switch"><input type="checkbox" id="only-diff" ${onlyDiff ? "checked" : ""}><span>只看差異</span></label>
      </div>
      <div class="table-scroll">
        <table class="cmp-table">
          <thead><tr><th scope="col"><span class="sr-only">項目</span></th>${items.map((l) => `<th scope="col">
            <a href="#/${encodeURIComponent(l.id)}" class="cmp-photo">${l.photos?.[0] ? `<img src="${esc(l.photos[0])}" alt="">` : `<span class="no-photo">照片準備中</span>`}</a>
            <a href="#/${encodeURIComponent(l.id)}" class="cmp-title">${esc(l.title)}</a>
            <button type="button" class="text-btn" data-cmp="${esc(l.id)}">移除</button>
          </th>`).join("")}</tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>`;
    $("#only-diff").addEventListener("change", (e) => { onlyDiff = e.target.checked; renderCompare(); });
    document.title = "比較物件｜豐找房";
  }

  // ---- 找房諮詢 ----
  let tallyLoaded = false;
  function renderConsult() {
    document.title = "顧問式租屋需求表單｜豐找房";
    const url = cfg.consultFormUrl || "";
    $("#consult-open").href = url;
    const frame = $("#consult-frame");
    // 會員：把會員代碼帶進表單的隱藏欄位，送出後就能在「我的帳號」看到進度
    const note = $("#consult-member");
    note.hidden = !url;
    note.innerHTML = !me.progress ? "" : me.user
      ? `已用 LINE 登入，送出後可以在<a href="#/account">我的帳號</a>隨時查看處理進度。`
      : me.lineLogin ? `想隨時查看處理進度？<a href="/api/auth/line/start?next=${encodeURIComponent("#/consult")}">先用 LINE 登入</a>再填表單。` : "";
    note.hidden = !note.innerHTML;
    if (url && me.member) { const o = new URL(url); o.searchParams.set("member", me.member); $("#consult-open").href = o.toString(); }
    let want = "";
    if (url) {
      const u = new URL(url);
      u.pathname = u.pathname.replace("/r/", "/embed/");
      ["alignLeft", "transparentBackground", "dynamicHeight"].forEach((k) => u.searchParams.set(k, "1"));
      if (me.member) u.searchParams.set("member", me.member);
      want = u.toString();
    }
    if (want && frame.src !== want) {
      frame.src = want;
      if (!tallyLoaded) { tallyLoaded = true; const sc = document.createElement("script"); sc.src = "https://tally.so/widgets/embed.js"; sc.async = true; document.head.appendChild(sc); }
    }
  }

  // ---- 路由 ----
  let currentTracked = null;
  function route() {
    const r = decodeURIComponent(location.hash.replace(/^#\/?/, "").split("?")[0]);
    currentRoute = r;
    const isList = r === "" || r === "saved";
    const isConsult = r === "consult";
    const isPage = PAGES.includes(r) && !isList;
    views.list.hidden = !isList;
    views.detail.hidden = isList || isPage;
    views.compare.hidden = r !== "compare";
    views.consult.hidden = !isConsult;
    views.account.hidden = r !== "account";
    views.privacy.hidden = r !== "privacy";
    views.subsidy.hidden = r !== "subsidy";
    $("#hero").hidden = !isList;
    document.body.classList.toggle("on-detail", !isList && !isPage);
    $$("[data-nav]").forEach((a) => a.classList.toggle("current", a.dataset.nav === (isConsult ? "consult" : r === "subsidy" ? "subsidy" : r === "saved" ? "saved" : r === "account" ? "account" : isList ? "list" : "")));
    if (r !== currentTracked) { currentTracked = r; track(r); }
    if (isList) { document.title = "豐找房｜台中租屋"; renderList(r === "saved"); }
    else if (isConsult) renderConsult();
    else if (r === "compare") renderCompare();
    else if (r === "account") renderAccount();
    else if (r === "privacy") renderPrivacy();
    else if (r === "subsidy") renderSubsidy();
    else renderDetail(r);
    renderBadges();
    if (!isList) window.scrollTo(0, 0);
  }

  window.addEventListener("hashchange", route);
  // 回到這個分頁時更新進度
  document.addEventListener("visibilitychange", () => { if (!document.hidden && currentRoute === "account" && me.user) renderAccount(); });
  load().then(() => {
    if (loginFlag === "ok" && me.user) flash(`歡迎，${me.user.name || ""}！收藏會存到你的帳號`);
    else if (loginFlag === "cancel") flash("已取消 LINE 登入");
    else if (loginFlag === "fail") flash("LINE 登入沒有成功，請再試一次");
    else if (loginFlag === "off") flash("LINE 登入還在設定中，暫時無法使用");
    else if (loginFlag === "badid") flash("LINE 登入設定有誤：LINE_LOGIN_CHANNEL_ID 要填 LINE Login 頻道 Basic settings 裡的數字 Channel ID");
  });
})();
