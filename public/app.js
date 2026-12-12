(() => {
  const cfg = window.SITE_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const views = { list: $("#list-view"), detail: $("#detail-view"), compare: $("#compare-view"), consult: $("#consult-view") };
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
  const PARKING_TYPES = ["平面式", "機械式上層", "機械式下層", "機械式平移"];
  const hasParking = (l) => !!l.parking;
  const parkingFeeOf = (l) => num(l.parkingFee);
  const parkingExtra = (l) => hasParking(l) && parkingFeeOf(l) > 0;
  const parkingName = (l) => (!hasParking(l) ? "" : l.parking.startsWith("機械式") ? `機械式車位（${l.parking.slice(3)}）` : `${l.parking}車位`);
  const parkingFeeText = (l) => (parkingExtra(l) ? `另租 ${money(parkingFeeOf(l))} 元／月（可不租）` : "含在租金內");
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
  function renderContact() {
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
    const l = r && !["saved", "compare", "consult"].includes(r) ? r : "";
    const body = JSON.stringify({ d: device, v, l });
    try {
      if (navigator.sendBeacon) navigator.sendBeacon("/api/hit", new Blob([body], { type: "application/json" }));
      else fetch("/api/hit", { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } });
    } catch {}
  }

  // ---- 收藏與比較（存在這台裝置上） ----
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } },
    set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  };
  let saved = new Set(store.get("fzf-saved"));
  let compare = store.get("fzf-compare");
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
      options: ["冷氣", "洗衣機", "冰箱", "熱水器", "天然瓦斯", "網路", "床", "衣櫃", "沙發", "第四台"] },
    { key: "incl", label: "租金包含", kind: "multi", field: "includes",
      options: ["管理費", "水費", "電費", "網路費", "瓦斯費", "清潔費"] },
    { key: "norooftop", label: "其他", kind: "multi", special: true, options: ["排除頂樓加蓋"] },
  ];
  const state = {};
  const resetState = (list) => list.forEach((f) => (state[f.key] = f.kind === "multi" ? new Set() : ""));
  resetState(FILTERS);
  let rentMin = "", rentMax = "";
  const AREA_FIELDS = ["city", "district", "mrt"];

  // ---- 載入 ----
  async function load() {
    try {
      const res = await fetch(cfg.listingsUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      // 只顯示「上架」；自租下、自住下、禁上各大平台、不合作等狀態一律不顯示
      listings = (data.listings || []).filter((l) => l.status === "上架");
      if (data.generatedAt) $("#updated").textContent = `物件資料更新於 ${new Date(data.generatedAt).toLocaleDateString("zh-TW")}`;
    } catch (e) {
      grid.innerHTML = `<div class="empty-state"><strong>物件資料暫時無法載入</strong>請重新整理頁面再試一次。</div>`;
      return;
    }
    const ids = new Set(listings.map((l) => l.id));
    saved = new Set([...saved].filter((id) => ids.has(id)));
    compare = compare.filter((id) => ids.has(id));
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
  function refreshDistricts() {
    const c = form.city.value;
    fillSelect(form.district, uniq(listings.filter((l) => !c || l.city === c).map((l) => l.district)), form.district.value);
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
        const f = FILTERS.find((x) => x.key === chip.dataset.key);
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
    ["q", "district", "mrt", "sort"].forEach((k) => p.get(k) && (form[k].value = p.get(k)));
    FILTERS.forEach((f) => { const v = p.get(f.key); if (v) state[f.key] = f.kind === "multi" ? new Set(v.split(",")) : v; });
    rentMin = p.get("rmin") || ""; rentMax = p.get("rmax") || "";
    syncRangeInputs();
  }

  // ---- 篩選 ----
  function matches(l) {
    const q = form.q.value.trim().toLowerCase();
    if (q && ![l.id, l.title, l.city, l.district, l.location, l.mrt, l.layout, l.type].join(" ").toLowerCase().includes(q)) return false;
    for (const k of AREA_FIELDS) if (form[k].value && l[k] !== form[k].value) return false;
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
  const specLine = (l) => [place(l), l.layout, l.sizePing ? `約 ${l.sizePing} 坪` : "", l.floor ? `${l.floor}／${l.totalFloors || "?"} 樓` : ""]
    .filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join("");
  function priceBlock(l) {
    const parts = [`租金 ${money(l.rent)} 元`];
    if (num(l.mgmtFee) > 0) parts.push(`管理費 ${money(l.mgmtFee)} 元`);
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
    setBtn('.pop[data-pop="area"] > .pop-btn', "區域", form.district.value || form.mrt.value || (form.city.closest(".field").hidden ? "" : form.city.value));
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
      </div>
      <h3 class="card-title"><a href="${href}">${esc(l.title)}</a></h3>
      ${priceBlock(l)}
      <p class="spec">${specLine(l)}</p>
      ${conds(l, 3)}
      <div class="card-foot">${cmpBtn(l)}</div>
    </article>`;
  }

  function renderList(onlySaved) {
    renderControls();
    let items = listings.filter(matches);
    if (onlySaved) items = items.filter((l) => saved.has(l.id));
    sorted(items);
    $("#list-title").textContent = onlySaved ? "我的收藏" : "最新物件";
    $("#count").textContent = `${items.length} 間`;
    $("#more-apply").textContent = `查看 ${items.length} 間物件`;
    grid.innerHTML = items.length ? items.map(card).join("") : onlySaved
      ? `<div class="empty-state"><strong>還沒有收藏的物件</strong>在物件照片右上角按愛心，就會收進這裡。<a href="#/">去看物件</a></div>`
      : `<div class="empty-state"><strong>沒有符合條件的物件</strong>移除幾個條件，或按「清除全部」重新找。</div>`;
  }

  function update() { writeUrl(); if (currentRoute === "" || currentRoute === "saved") renderList(currentRoute === "saved"); else renderControls(); }

  // ---- 收藏、比較 ----
  function persist() { store.set("fzf-saved", [...saved]); store.set("fzf-compare", compare); renderBadges(); }
  function renderBadges() {
    $("#saved-n").textContent = saved.size || "";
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
    saved.has(id) ? saved.delete(id) : saved.add(id);
    persist();
    $$(`[data-fav="${CSS.escape(id)}"]`).forEach((b) => {
      b.setAttribute("aria-pressed", String(saved.has(id)));
    });
    if (currentRoute === "saved") renderList(true);
  }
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
      ? `<a class="${cls}" href="${esc(cfg.lineContactUrl)}" target="_blank" rel="noopener">LINE 預約帶看</a>`
      : `<span class="${cls} off" aria-disabled="true">LINE 預約帶看（即將開放）</span>`;
    const telBtn = (cls) => (cfg.phone ? `<a class="${cls}" href="${esc(telHref(cfg.phone))}" aria-label="打電話 ${esc(cfg.phone)}">打電話 ${esc(cfg.phone)}</a>` : "");
    const feeRows = [
      ["租金", `${money(l.rent)} 元`],
      ["管理費", num(l.mgmtFee) > 0 ? `${money(l.mgmtFee)} 元` : "無／已含"],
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
            ${fact("樓層", l.floor ? `${l.floor} 樓${l.totalFloors ? `／共 ${l.totalFloors} 樓` : ""}` : "")}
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
          ${lineBtn("btn-line")}
          ${telBtn("btn-tel")}
          <div class="fee-actions">${favBtn(l, "fav-inline")}${cmpBtn(l, "cmp-btn cmp-link")}</div>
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
      ["管理費", (l) => (num(l.mgmtFee) > 0 ? `${money(l.mgmtFee)} 元` : "無／已含")],
      ["區域", (l) => place(l)],
      ["位置", (l) => l.location || "—"],
      ["捷運站", (l) => l.mrt || "—"],
      ["格局", (l) => l.layout || "—"],
      ["坪數", (l) => (l.sizePing ? `約 ${l.sizePing} 坪` : "—")],
      ["樓層", (l) => (l.floor ? `${l.floor}／${l.totalFloors || "?"} 樓` : "—")],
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
    if (!frame.src && url) {
      const u = new URL(url);
      u.pathname = u.pathname.replace("/r/", "/embed/");
      ["alignLeft", "transparentBackground", "dynamicHeight"].forEach((k) => u.searchParams.set(k, "1"));
      frame.src = u.toString();
      if (!tallyLoaded) { tallyLoaded = true; const sc = document.createElement("script"); sc.src = "https://tally.so/widgets/embed.js"; sc.async = true; document.head.appendChild(sc); }
    }
  }

  // ---- 路由 ----
  let currentTracked = null;
  function route() {
    const r = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    currentRoute = r;
    const isList = r === "" || r === "saved";
    const isConsult = r === "consult";
    views.list.hidden = !isList;
    views.detail.hidden = isList || r === "compare" || isConsult;
    views.compare.hidden = r !== "compare";
    views.consult.hidden = !isConsult;
    $("#hero").hidden = !isList;
    document.body.classList.toggle("on-detail", !isList && r !== "compare" && !isConsult);
    $$("[data-nav]").forEach((a) => a.classList.toggle("current", a.dataset.nav === (isConsult ? "consult" : r === "saved" ? "saved" : isList ? "list" : "")));
    if (r !== currentTracked) { currentTracked = r; track(r); }
    if (isList) { document.title = "豐找房｜台中租屋"; renderList(r === "saved"); }
    else if (isConsult) renderConsult();
    else if (r === "compare") renderCompare();
    else renderDetail(r);
    renderBadges();
    if (!isList) window.scrollTo(0, 0);
  }

  window.addEventListener("hashchange", route);
  load();
})();
