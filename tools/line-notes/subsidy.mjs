// 記事「租補」欄：申請租補時租金要加多少（每月、一份租補）。網站的租補試算用它算「扣掉租補後每月約付」。
//   可，+1000/月　可（租金+500）　可；加500/月　可+2500　可；可租補+2000　需+500元　+600/人　每份+500/月
//   可（租補加800、雙租補加1500）→ 800（只算一份）　可，雙租補+1000 → 0（一份不用加）
//   可（租金+5%）　可（+10%）　可（總租金+10%）（租金＋管理費）　可（租金x1.12）→ 換算成金額
//   可（租金是35000）／租補租金為20000 → 減掉原本租金
// 「租補：不可」或沒寫加價 → null（不動）
export function subsidyExtraOf(text, rent, mgmtFee = 0) {
  const lines = String(text || "").split(/\r?\n/).map((s) => s.trim());
  const line = lines.find((l) => /^租補\s*[:：]/.test(l));
  if (!line) return null;
  const v = line.replace(/^租補\s*[:：]\s*/, "");
  if (/^(?:可\s*(?:➡️?|→|->)\s*)?不可/.test(v)) return null;
  rent = Number(rent) || 0;
  const pct = v.match(/(總租金|租金)?\s*[+＋加]\s*(\d{1,2})\s*%/);
  if (pct) return rent ? Math.round(((pct[1] === "總租金" ? rent + (Number(mgmtFee) || 0) : rent) * Number(pct[2])) / 100) : null;
  const times = v.match(/[x×*]\s*1\.(\d{1,2})/);
  if (times) return rent ? Math.round((rent * Number(times[1].padEnd(2, "0"))) / 100) : null;
  const dbl = v.match(/^可?\s*[，,；;]?\s*雙租補\s*[+＋加]\s*\d/);
  if (dbl) return 0;
  const m = v.match(/(?:租補|房租|租金|需|可)?\s*[+＋加]\s*\$?(\d{3,5})/) || v.match(/^可?\s*[，,；;]?\s*(\d{3,4})\s*\/\s*人/);
  if (m) return Number(m[1]);
  // 「租補租金是 35000」：寫在租補欄或其他行
  const total = lines.join("\n").match(/租補(?:的)?租金(?:是|為|:|：)\s*\$?(\d{4,6})|租補\s*[:：]\s*可\s*[（(]\s*租金(?:是|為)\s*(\d{4,6})/);
  if (total && rent) { const t = Number(total[1] || total[2]); if (t > rent && t - rent <= rent) return t - rent; }
  return null;
}
