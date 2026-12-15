// 物件介紹（網站公開）：統一格式「物件特色：A｜B｜C」＋生活機能＋交通＋坪數／公設／垃圾代收
// 物件特色從記事的優點清單（｜分隔）挑出來，統一用詞、固定順序
export const VOCAB = [
  // [比對（含截圖辨識常見錯字）, 統一用詞, 類別順序]
  [/空間.{0,2}(?:寬|大|太)|大空間|使用空間|坪數大|空間大好利用|空間寬敞/, "空間寬敞", 1],
  [/格.方正/, "格局方正", 1], [/樓中樓/, "樓中樓", 1], [/稀有房型/, "稀有房型", 1], [/挑高/, "挑高", 1], [/拉門/, "有拉門", 1],
  [/間間[開辣痞關]窗|剛剛痞窗/, "間間開窗", 2], [/落地[窗密]/, "落地窗", 2], [/大窗戶|窗戶大/, "大窗戶", 2],
  [/(?:通[風國轅圖點園]).{0,2}(?:採|探)[光沈當洶]|(?:採|探)[光沈當洶].{0,2}通[風國轅圖點園]/, "通風採光佳", 2],
  [/(?:採|探)[光沈當洶](?:佳|好|充足|良好|優)/, "採光佳", 2], [/通[風國轅圖點園]佳|通[風國轅圖點園]良好/, "通風佳", 2],
  [/高樓層|高樓視野|景觀|視野/, "高樓視野", 2], [/無限.距/, "無限棟距", 2], [/次頂樓/, "次頂樓", 2], [/綠意|綠景|公園第一排/, "綠意環繞", 2], [/環境(?:寧靜|清幽|安靜)|安靜/, "環境安靜", 2],
  [/乾.分離/, "乾濕分離", 3], [/雙衛|兩衛/, "雙衛浴", 3], [/浴缸|浴[拭]|洽拭/, "有浴缸", 3], [/[衛卻浴][浴室]?[開辣痞關]窗/, "衛浴開窗", 3], [/(?:免治|智能)馬./, "免治馬桶", 3],
  [/可[開辣關]伙|明火|可開火/, "可開伙", 4], [/中島/, "中島廚房", 4], [/[洗類農對糯]碗機|洗晚農/, "洗碗機", 4], [/IH./, "IH爐", 4],
  [/前後陽台/, "前後陽台", 5], [/雙陽台|兩個陽台/, "雙陽台", 5], [/(?:超)?大(?:工作|後)?陽台|超太陽台/, "大陽台", 5], [/獨[洗立]?[洗曬蝦曙]|獨立洗曬|陽台獨洗/, "獨立洗曬", 5],
  [/全新裝[潢漢]|新裝潢|全新整修/, "全新裝潢", 6], [/質感裝[潢漢]|[著精]美裝潢|質感/, "質感裝潢", 6], [/全新整理|整理乾淨|乾淨[曲明]意/, "全新整理", 6], [/首[批次][入八信六]住|全新[入八信]住|全新交屋|全新完工|首次出租/, "首次出租", 6], [/輕屋齡|新成屋/, "輕屋齡", 6],
  [/[傢家宗][俱具].?[全齊]|[傢家]具全配|傢俱全配/, "家具齊全", 7], [/[挫擒拎][包][入八信六人]{1,2}住/, "拎包入住", 7], [/木質地板|本質地板|全室.?地板|木地板/, "木質地板", 7],
  [/系統[櫃樞極槿權]/, "系統櫃", 7], [/大衣[櫃樞極槿權]|更衣室/, "大衣櫃", 7], [/收[納細幼].{0,2}多|收[納細]空間/, "收納空間多", 7], [/掀床/, "掀床收納", 7], [/氣密窗/, "氣密窗", 7],
  [/變頻冷氣|分離式?冷氣|間間有?冷氣/, "冷氣", 7], [/雙門.?冰箱/, "雙門冰箱", 7], [/遮光窗./, "遮光窗簾", 7], [/淨水器|飲水機/, "淨水器", 7],
  [/平面車位|附車位|含車位|車位/, "有車位", 8], [/電梯|免[爬叻號呷嘿]梯/, "有電梯", 8], [/24小時.{0,3}管理|管理員/, "24小時管理", 8], [/包裹代收|包彭代收/, "包裹代收", 8], [/垃圾代[收牙]|垃圾估收/, "垃圾代收", 8],
  [/戶數.{0,2}(?:單|少)|住戶單/, "戶數單純", 8], [/包[水永].{0,2}網路|包網路|網路.{0,3}第四台/, "包網路第四台", 8], [/可租補|可租宰|租補/, "可申請租補", 8], [/寵物友|衫物友/, "寵物友善", 8],
  [/生活機能|機能[佳好便]/, "生活機能佳", 9], [/交通便利/, "交通便利", 9],
];
export function perksFrom(text) {
  const segs = [];
  for (const l of String(text).split("\n")) {
    if (/^\s*(?:⚠️|開發|帶看|地址|房號)/.test(l)) continue;
    if (/[｜|]/.test(l)) segs.push(...l.split(/[｜|]/).map((s) => s.trim()).filter(Boolean));
    // 沒用｜分隔的優點行（空白、/ 分隔或整串連在一起）：不是「欄位：值」而且至少對到兩個優點才算
    else if (!/^[^：:]{1,10}[：:]/.test(l) && VOCAB.filter(([re]) => re.test(l)).length >= 2) segs.push(...l.split(/[\/／、]/).map((s) => s.trim()).filter(Boolean));
  }
  const got = new Map();
  for (const s of segs) for (const [re, name, cat] of VOCAB) if (re.test(s) && !got.has(name)) { got.set(name, cat); }
  // 「通風採光佳」已涵蓋「採光佳」「通風佳」
  if (got.has("通風採光佳")) { got.delete("採光佳"); got.delete("通風佳"); }
  if (got.has("採光佳") && got.has("通風佳")) { got.delete("採光佳"); got.delete("通風佳"); got.set("通風採光佳", 2); }
  if (got.has("前後陽台") || got.has("雙陽台")) got.delete("大陽台");
  const order = VOCAB.map((v) => v[1]);
  return [...got.keys()].sort((a, b) => got.get(a) - got.get(b) || order.indexOf(a) - order.indexOf(b));
}

// 附加設備欄已經會列的就不放進特色
const IN_EQUIPMENT = ["冷氣", "雙門冰箱", "淨水器"];
// 舊介紹裡保留的行（其他像帶看方式、完工日期、座向都不放）
const KEEP = /^(?:坪數|公設|垃圾代收|各房租金)\s*[:：]/;
const ROAD = /[路街]|大道|\d+\s*[巷弄號]/;

// matchLandmarks 由 import.mjs 傳進來（place.mjs），避免互相 import
export function descriptionOf(text, fields = {}, matchLandmarks = () => []) {
  const lines = [];
  // 「租補：不可」（或「可➡️不可」）時，優點清單裡舊的「可租補」不算
  const noSubsidy = /^\s*租補\s*[:：]\s*(?:可\s*(?:➡️?|→|->)\s*)?不可/m.test(String(text));
  const perks = perksFrom(text).filter((s) => !IN_EQUIPMENT.includes(s) && !(noSubsidy && s === "可申請租補"));
  if (perks.length) lines.push(`物件特色：${perks.join("｜")}`);
  const lms = [...new Set(matchLandmarks(text).map((m) => m.name))].filter((n) => !ROAD.test(n)).slice(0, 4);
  if (lms.length) lines.push(`生活機能：近${lms.join("、")}`);
  const old = String(fields.description || "").split("\n").map((l) => l.trim());
  const traffic = old.find((l) => /^交通\s*[:：]/.test(l));
  if (traffic) {
    const v = traffic.replace(/^交通\s*[:：]\s*/, "").replace(/\s*\/\s*/g, "／");
    if (v && !ROAD.test(v) && !/待確|帶看補/.test(v)) lines.push(closeParen(`交通：${v}`));
  }
  for (const l of old) if (KEEP.test(l) && !/[:：]\s*(?:無|待確)?\s*$/.test(l)) lines.push(closeParen(l.replace(/\s*:\s*/, "：")));
  return lines.join("\n");
}
// 記事常寫「(騎車5分鐘」漏了右括號
function closeParen(s) {
  const open = (s.match(/[（(]/g) || []).length, close = (s.match(/[）)]/g) || []).length;
  return open > close ? s.replace(/\(/g, "（").replace(/\)/g, "）") + "）".repeat(open - close) : s;
}

// 後台的介紹是不是之前匯入自動產生的（每一行都來自記事原文、或是匯入程式產生的欄位行）；不是的話＝有人手動改過，不要蓋掉
const AUTO_LINE = /^(?:坪數|公設|垃圾代收|各房租金|交通|完工日期|座向|管理費|物件特色|生活機能)\s*[:：]/;
export function isAutoDescription(desc, text) {
  const flat = String(text).replace(/\s+/g, "");
  return String(desc || "").split("\n").map((l) => l.trim()).filter(Boolean).every((l) => AUTO_LINE.test(l) || flat.includes(l.replace(/\s+/g, "")));
}
