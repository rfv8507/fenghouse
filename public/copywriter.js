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

  // ---------- 脆（Threads）：參考在地租屋帳號的寫法 ----------
  // 第 1 行：行政區｜商圈或地標｜幾房（可寵物）
  // 第 2 行：🉑租補、報稅、入籍｜格局
  // 接著 2~3 句口語介紹，最後「—」和公司、證號。網址另外放在第二則留言（threadsReply）。
  const pick = (arr, v) => arr[((v % arr.length) + arr.length) % arr.length];
  const desc = (l) => String(l.description || "");
  function area(l) {
    const loc = String(l.location || "").replace(/^近/, "");
    return loc && loc.length <= 12 ? loc : "";
  }
  function kindShort(l) {
    if (l.type === "整層住家") return n(l.rooms) ? `${l.rooms}房` : "整層";
    if (/套房/.test(l.type || "")) return "套房";
    return l.type || (n(l.rooms) ? `${l.rooms}房` : "好房");
  }
  function flags(l) {
    const out = [];
    if (has(l, "可申請租補")) out.push("租補");
    if (/報稅/.test(desc(l)) || has(l, "可報稅")) out.push("報稅");
    if (has(l, "可入籍")) out.push("入籍");
    return out;
  }
  function casual(l, v) {
    const d = desc(l), eq = l.equipment || [], lines = [];
    // 第一句：屋況或採光
    const kw = (/整面窗|大面窗|落地窗/.exec(d) || [])[0];
    if (kw) lines.push(pick([`說實話這間${kw}，採光真的很加分✨`, `說實話${kw}的採光真的沒在客氣✨`], v));
    else if (/採光/.test(d)) lines.push(pick([`說實話這間採光真的很加分✨`, `說實話採光真的沒在客氣✨`, `說實話白天根本不用開燈，採光超好✨`], v));
    else if (/景觀|視野|面公園|夜景/.test(d) || has(l, "高樓層")) lines.push(pick([`說實話這個視野真的沒在客氣✨`, `說實話高樓層看出去整個很開闊✨`], v));
    else if (/全新|新裝潢|翻新|首次出租|首批/.test(d)) lines.push(pick([`說實話屋況新到可以直接入住✨`, `說實話全新的就是不一樣，乾淨又好住✨`], v));
    else lines.push(pick([`說實話這個條件在${short(l.district) || "台中"}真的不好找✨`, `說實話這間住起來真的很舒服✨`, `說實話這個價位能住到這樣很有誠意✨`], v));
    // 第二句：設備、收納
    const big = ["洗衣機", "冰箱", "冷氣"].filter((x) => eq.includes(x));
    if (/系統櫃/.test(d)) lines.push(pick([`系統櫃收好收滿，東西再多都有地方塞🤣`, `系統櫃都做好了，收納完全不用煩惱🤣`], v));
    else if (/獨洗|獨立洗衣/.test(d)) lines.push(`獨洗${eq.includes("冰箱") ? "、冰箱" : ""}都有，一個人住剛剛好💕`);
    else if (big.length >= 2) lines.push(pick([`${big.join("、")}都有，拎包就能入住💕`, `${big.join("、")}都幫你準備好了，人來就好💕`], v));
    else if (has(l, "可開伙")) lines.push(`可以開伙，自己煮省很大🤣`);
    // 第三句：寵物、車位、交通
    if (pets(l).length) lines.push(pick([`還可寵物，毛孩也能一起搬進來🤣`, `毛孩也可以一起住，這點真的很難得🐶`], v));
    else if (l.parking && l.parking !== "無") {
      const car = /平面/.test(l.parking) ? "平車" : "機械車位";
      lines.push(`${car}🚗${n(l.parkingFee) ? "也可以另租" : (l.includes || []).includes("管理費") ? "含管理費" : "含在租金裡"}，住起來就是一個舒服`);
    } else if (l.mrt) lines.push(`走路就到${String(l.mrt).replace(/站?$/, "站")}，通勤超方便🚇`);
    else if ((l.includes || []).includes("管理費")) lines.push(`含管理費，住起來就是一個舒服`);
    return lines.slice(0, 3);
  }
  function threadsMain(l, v = 0) {
    const head = [l.district || "台中", area(l), `${pets(l).includes("可養寵物") ? "可寵物" : pets(l).length ? "可養貓" : ""}${kindShort(l)}`].filter(Boolean).join("｜");
    const fl = flags(l);
    const layout = `${l.layout || kindShort(l)}${has(l, "有陽台") && !/陽台/.test(l.layout || "") ? "1陽台" : ""}`;
    return [head, `${fl.length ? `🉑${fl.join("、")}｜` : ""}${layout}`, ...casual(l, v), "—", ...FOOTER].join("\n");
  }
  // 第二則留言：網址（網站物件頁，預覽會顯示標題、月總和照片）
  function threadsReply(l, link) {
    return `詳細資訊點擊下方連結查看🔗\n${l.id} ${link}`;
  }
  const firstLines = (s, max) => String(s || "").split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(0, max);

  function make(l, platform, variant = 0, cfg = {}) {
    const hs = hooks(l), hook = hs[((variant % hs.length) + hs.length) % hs.length];
    const link = cfg.link || "";
    const contact = [cfg.lineId ? `LINE：${cfg.lineId}` : "", cfg.phone ? `電話：${cfg.phone}` : ""].filter(Boolean);
    const spec = [size(l), floor(l), l.building, l.gender && l.gender !== "男女皆可" ? `限${l.gender.replace(/^限/, "")}` : ""].filter(Boolean).join("｜");
    const h = highlights(l);
    if (platform === "threads") {
      // 脆：短、口語（「說實話…」），網址放在第二則留言；最下面放公司與經紀人證號
      const main = threadsMain(l, variant);
      if (cfg.inlineLink && link) return main.replace("\n—\n", `\n${threadsReply(l, link)}\n\n—\n`);
      return main;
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

  globalThis.FZCopy = { make, threadsReply, hookCount: 5 };
})();
