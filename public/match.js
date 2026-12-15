// 找房需求 ↔ 物件 自動配對（後台和 Worker 共用：設定 globalThis.FZMatch）
// 需求來自 Tally 表單的回答（[[題目, 回答], …]），依題目關鍵字讀出條件
(function () {
  const DISTRICTS = ["西屯區", "北屯區", "南屯區", "西區", "北區", "中區", "南區", "東區", "大里區", "太平區", "烏日區", "霧峰區", "潭子區", "大雅區", "豐原區", "后里區", "神岡區", "石岡區", "東勢區", "新社區", "清水區", "沙鹿區", "梧棲區", "大甲區", "外埔區", "大安區", "大肚區", "龍井區", "和平區"];
  // 「中區」「東區」這類兩個字的，沒寫「區」時容易誤判（例如「中清路」），所以只認完整寫法
  const SHORT = DISTRICTS.filter((d) => d.length > 2).map((d) => [d.slice(0, -1), d]);
  const YES = /^(是|有|需要|要|yes|y)/i;
  const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? NaN : Number(v));

  // 「1.5萬-2萬」「15000~20000」「2萬以內」「20k」→ 數字陣列（元）
  function money(text) {
    const out = [];
    String(text || "").replace(/[,，]/g, "").replace(/(\d+)\s*萬\s*(\d)(?![\d千])/g, "$1.$2萬").replace(/(\d+(?:\.\d+)?)\s*(萬|w|k|千)?/gi, (_, n, u) => {
      let v = Number(n);
      if (/萬|w/i.test(u || "")) v *= 10000; else if (/k|千/i.test(u || "")) v *= 1000;
      else if (v < 100) v *= 10000; // 「2-3」沒寫單位，當成萬
      if (v >= 1000) out.push(Math.round(v));
      return "";
    });
    return out;
  }

  // 一句話的條件：「西屯 北屯 2房 可貓 租補 2萬5內」
  function free(c, v) {
    const ds = new Set([...c.districts, ...DISTRICTS.filter((d) => v.includes(d))]);
    SHORT.forEach(([s, d]) => v.includes(s) && ds.add(d));
    c.districts = [...ds];
    const r = /(\d+)\s*房/.exec(v);
    if (r) c.rooms = Number(r[1]); else if (/套房|雅房/.test(v)) c.rooms = 1;
    const m = money(v.replace(/\d+(?:\.\d+)?\s*(房|廳|衛|樓|坪|人|歲|年|個月|天)/g, ""));
    if (m.length) { c.budgetMax = Math.max(...m); c.budgetMin = m.length > 1 ? Math.min(...m) : 0; }
    const add = (n) => c.needs.includes(n) || c.needs.push(n);
    if (/貓|狗|寵物|毛小孩/.test(v)) add("可養寵物");
    if (/租補|補助/.test(v)) add("可申請租補");
    if (/入籍|戶籍/.test(v)) add("可入籍");
    if (/車位|停車/.test(v) && !/不(需|要)車位|免車位/.test(v)) add("車位");
  }

  function parse(answers) {
    const c = { name: "", budgetMin: 0, budgetMax: 0, districts: [], rooms: 0, needs: [], community: "", furnished: "" };
    for (const [label, value] of answers || []) {
      const k = String(label || ""), v = String(value || "").trim();
      if (!v) continue;
      if (/姓名|稱呼/.test(k) && !c.name) c.name = v.slice(0, 20);
      else if (/^需求$|條件|關鍵字/.test(k)) free(c, v);
      else if (/預算|租金/.test(k)) {
        const m = money(v);
        if (m.length) { c.budgetMax = Math.max(...m); c.budgetMin = m.length > 1 ? Math.min(...m) : 0; }
      } else if (/區域|地區|行政區/.test(k)) {
        const ds = new Set(DISTRICTS.filter((d) => v.includes(d)));
        SHORT.forEach(([s, d]) => v.includes(s) && ds.add(d));
        c.districts = [...ds];
      } else if (/格局|幾房|房數/.test(k)) {
        if (/套房|雅房/.test(v)) c.rooms = 1;
        const m = /(\d+)\s*房?/.exec(v.replace(/[一二三四五]/g, (x) => "一二三四五".indexOf(x) + 1));
        if (m) c.rooms = Number(m[1]);
      } else if (/社區/.test(k)) c.community = v.slice(0, 40);
      else if (/全配|空屋/.test(k)) c.furnished = v.includes("全配") ? "全配" : v.includes("空屋") ? "空屋" : "";
      else if (/入籍/.test(k) && YES.test(v)) c.needs.push("可入籍");
      else if (/租補/.test(k) && YES.test(v)) c.needs.push("可申請租補");
      else if (/毛小孩|寵物/.test(k) && YES.test(v)) c.needs.push("可養寵物");
      else if (/車位/.test(k) && YES.test(v)) c.needs.push("車位");
    }
    return c;
  }

  const MISS = { "可入籍": "不可入籍", "可申請租補": "不可租補", "可養寵物": "不可寵物", "車位": "沒有車位" };
  const monthly = (l) => (num(l.rent) || 0) + (num(l.mgmtFee) || 0);
  const has = (l, f) => (l.features || []).includes(f);
  // 預算多 10% 以內也算符合（可以談）
  function match(c, l) {
    const hits = [], misses = [];
    if (c.districts.length) (c.districts.includes(l.district) ? hits : misses).push(l.district || "行政區不符");
    if (c.budgetMax) {
      const m = monthly(l);
      if (m <= c.budgetMax) hits.push("預算內");
      else if (m <= c.budgetMax * 1.1) hits.push("略超預算");
      else misses.push(`超出預算 ${(m - c.budgetMax).toLocaleString("zh-TW")} 元`);
    }
    if (c.rooms) {
      const r = num(l.rooms);
      if (r === c.rooms || (c.rooms >= 4 && r >= 4)) hits.push(`${c.rooms} 房`);
      else misses.push(Number.isFinite(r) ? `${r} 房` : "房數未填");
    }
    for (const n of c.needs) {
      const ok = n === "車位" ? !!l.parking : n === "可養寵物" ? has(l, "可養寵物") || has(l, "可養貓") : has(l, n);
      (ok ? hits : misses).push(ok ? n : MISS[n]);
    }
    if (c.community && l.community && (c.community.includes(l.community) || l.community.includes(c.community))) hits.push("希望社區");
    return { id: l.id, full: misses.length === 0, hits, misses, score: hits.length * 2 - misses.length * 3 };
  }

  // 只配上架中的物件（後台傳 isOn：上架、收斡旋、沒定）：完全符合的在前，再依接近度
  function top(c, listings, n = 5, isOn = (l) => l.status === "上架") {
    return listings.filter(isOn).map((l) => ({ l, m: match(c, l) }))
      .filter(({ m }) => m.full || m.misses.length <= 1)
      .sort((a, b) => Number(b.m.full) - Number(a.m.full) || b.m.score - a.m.score || monthly(a.l) - monthly(b.l))
      .slice(0, n);
  }

  function summary(c) {
    return [
      c.districts.length ? c.districts.join("、") : "",
      c.budgetMax ? `${c.budgetMin ? `${(c.budgetMin / 10000).toLocaleString("zh-TW")}–` : ""}${(c.budgetMax / 10000).toLocaleString("zh-TW")} 萬內` : "",
      c.rooms ? `${c.rooms} 房` : "",
      ...c.needs.map((x) => (x === "車位" ? "要車位" : x)),
    ].filter(Boolean).join("・");
  }

  globalThis.FZMatch = { parse, match, top, summary, monthly };
})();
