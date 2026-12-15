// 文案產生器：用網站上公開的物件資料（不含地址）產生 IG、脆、591 的貼文
(function () {
  const FOOTER = ["巨兆地產有限公司", "經紀人：謝百舉（112）中市經紀字第02098號", "營業員證號：（115）登字第508820號"];
  const n = (v) => (v === "" || v == null || isNaN(Number(v)) ? 0 : Number(v));
  const fmt = (v) => n(v).toLocaleString("zh-TW");
  // 西屯區 → 西屯；北區、中區這種只有一個字的保留「區」
  const short = (d) => { const s = String(d || ""); return s.length > 2 ? s.replace(/區$/, "") : s; };
  const has = (l, t) => (l.features || []).includes(t);
  const pets = (l) => (l.features || []).filter((f) => /^可養/.test(f));

  // 最吸引人的幾個點，依序挑
  function highlights(l) {
    const out = [];
    if (pets(l).length) out.push(pets(l).join("、"));
    if (has(l, "可申請租補")) out.push("可申請租補");
    if (has(l, "可入籍")) out.push("可入籍");
    if (l.mrt) out.push(`近${l.mrt}`);
    if (l.parking && l.parking !== "無") out.push(n(l.parkingFee) ? "車位可另租" : "含車位");
    for (const f of l.features || []) if (!out.includes(f) && !/^可養|租補|入籍/.test(f)) out.push(f);
    return out;
  }
  const place = (l) => [short(l.district), l.location].filter(Boolean).join("・");
  const size = (l) => [l.layout || (l.rooms ? `${l.rooms}房` : ""), n(l.sizePing) ? `${l.sizePing} 坪` : ""].filter(Boolean).join("｜");
  function floor(l) {
    const f = l.floorText || (n(l.floor) ? `${l.floor}` : "");
    if (!f) return "";
    return `${f}${n(l.totalFloors) ? `/${l.totalFloors}` : ""} 樓${l.rooftop ? "（頂加）" : ""}`;
  }
  function fees(l) {
    const out = [`租金 ${fmt(l.rent)} 元/月`];
    if ((l.includes || []).includes("管理費")) out.push("含管理費");
    else if (n(l.mgmtFee)) out.push(`管理費 ${fmt(l.mgmtFee)} 元/月${l.mgmtPeriod ? `（${l.mgmtPeriod}）` : ""}`);
    if (l.parking && l.parking !== "無") out.push(n(l.parkingFee) ? `${l.parking}車位另租 ${fmt(l.parkingFee)} 元/月` : `含${l.parking}車位`);
    const inc = (l.includes || []).filter((x) => x !== "管理費");
    if (inc.length) out.push(`租金含${inc.join("、")}`);
    return out;
  }
  const monthly = (l) => n(l.rent) + ((l.includes || []).includes("管理費") ? 0 : n(l.mgmtFee));

  // 開頭：按「換一個開頭」輪流換
  function hooks(l) {
    const h = highlights(l), d = short(l.district) || "台中";
    const kind = l.type === "整層住家" && n(l.rooms) ? `${l.rooms}房` : l.type || "好房";
    return [
      `📍${place(l) || d}｜${l.title}`,
      `${d}找${kind}的看過來！${h[0] ? `${h[0]}、` : ""}每月 ${fmt(monthly(l))} 元就能入住`,
      `剛上架✨ ${d}${l.title}`,
      `${h.slice(0, 2).join("又")}${h.length ? "的" : ""}${d}${kind}，${l.building || "環境"}${n(l.sizePing) ? ` ${l.sizePing} 坪` : ""}，月租 ${fmt(l.rent)}`,
      `在${d}想住得舒服一點？這間${l.title}可以參考`,
    ];
  }
  function tags(l) {
    const t = ["#豐找房", "#台中租屋", `#${short(l.district) || "台中"}租屋`];
    const kind = { 整層住家: "#台中整層出租", 獨立套房: "#台中套房", 分租套房: "#台中套房", 套房: "#台中套房", 雅房: "#台中雅房", 店面: "#台中店面出租", 辦公: "#台中辦公室出租" }[l.type];
    if (kind) t.push(kind);
    if (pets(l).length) t.push("#寵物友善租屋");
    if (has(l, "可申請租補")) t.push("#租屋補助");
    if (l.mrt) t.push(`#${l.mrt.replace(/站$/, "")}捷運`);
    return [...new Set(t)];
  }
  const firstLines = (s, max) => String(s || "").split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(0, max);

  function make(l, platform, variant = 0, cfg = {}) {
    const hs = hooks(l), hook = hs[((variant % hs.length) + hs.length) % hs.length];
    const link = cfg.link || "";
    const contact = [cfg.lineId ? `LINE：${cfg.lineId}` : "", cfg.phone ? `電話：${cfg.phone}` : ""].filter(Boolean);
    const spec = [size(l), floor(l), l.building, l.gender && l.gender !== "男女皆可" ? `限${l.gender.replace(/^限/, "")}` : ""].filter(Boolean).join("｜");
    const h = highlights(l);
    if (platform === "threads") {
      // 脆：短、口語，只放一個主題標籤；最下面放公司與經紀人證號
      return [
        hook,
        "",
        `${spec}`,
        `每月 ${fmt(monthly(l))} 元${(l.includes || []).includes("管理費") || !n(l.mgmtFee) ? "" : "（含管理費）"}`,
        h.length ? `✔ ${h.slice(0, 4).join("　✔ ")}` : "",
        "",
        link ? `照片和細節👉 ${link}` : "",
        contact.length ? `想看房私訊或加 ${contact.join("／")}` : "",
        "",
        "#台中租屋",
        "",
        "—",
        ...FOOTER,
      ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    if (platform === "591") {
      // 591：條列清楚、不放外部連結和標籤
      return [
        `【${place(l) || short(l.district)}】${l.title}`,
        "",
        "■ 物件資訊",
        spec && `・${spec}`,
        "",
        "■ 費用",
        ...fees(l).map((x) => `・${x}`),
        h.length ? "" : null,
        h.length ? "■ 特色" : null,
        ...h.map((x) => `・${x}`),
        (l.equipment || []).length ? "" : null,
        (l.equipment || []).length ? "■ 設備" : null,
        (l.equipment || []).length ? `・${l.equipment.join("、")}` : null,
        ...(l.description ? ["", "■ 介紹", ...firstLines(l.description, 8)] : []),
        "",
        "詳細地址於預約看房時告知，歡迎來電或加 LINE 預約。",
        "",
        ...FOOTER,
      ].filter((x) => x !== null && x !== false && x !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    // IG：表情符號、段落分明，標籤放最後
    return [
      hook,
      "",
      `🏠 ${spec}`,
      `💰 ${fees(l).join("，")}`,
      h.length ? `✨ ${h.join("・")}` : "",
      (l.equipment || []).length ? `🛋️ 設備：${l.equipment.join("、")}` : "",
      ...(l.description ? ["", ...firstLines(l.description, 4)] : []),
      "",
      link ? `🔗 照片與詳細資料：${link}` : "",
      contact.length ? `📩 預約看房：${contact.join("／")}` : "",
      "",
      ...FOOTER,
      "",
      tags(l).join(" "),
    ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  globalThis.FZCopy = { make, hookCount: 5 };
})();
