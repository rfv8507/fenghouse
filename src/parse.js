// 把 LINE 傳來的物件文字（記事本格式或「欄位：內容」格式）整理成物件欄位。
// 只回傳有讀到的欄位；看不懂的地方放進 warnings，讓小幫手回覆時提醒。

export const PARKING_TYPES = ["平面式", "機械式上層", "機械式中層", "機械式下層", "機械式平移"];

const DISTRICTS = [
  "北屯區", "西屯區", "南屯區", "太平區", "大里區", "霧峰區", "烏日區", "豐原區", "后里區", "石岡區",
  "東勢區", "和平區", "新社區", "潭子區", "大雅區", "神岡區", "大肚區", "沙鹿區", "龍井區", "梧棲區",
  "清水區", "大甲區", "外埔區", "大安區", "中區", "東區", "南區", "西區", "北區",
];

// 特色：[網站上的名稱, 判斷用的寫法]
const FEATURES = [
  ["可養貓", /可(?:養)?貓|貓咪?可/],
  ["可養寵物", /可(?:養)?寵(?:物)?|可(?:養)?狗|寵物可|寵物友善/],
  ["可開伙", /可開伙|可炊|可煮|可開火|明火/],
  ["有電梯", /電梯/],
  ["有陽台", /陽台/],
  ["可申請租補", /租補|租屋補助|租金補貼/],
  ["可入籍", /入籍|設籍|遷戶籍/],
  ["可短租", /短租/],
  ["近捷運", /近捷運|捷運.{0,6}(?:步行|走路|分鐘)/],
  ["近公車", /公車/],
  ["高樓層", /高樓層/],
];
const EQUIPMENT = [
  ["冷氣", /冷氣/], ["洗衣機", /洗衣機/], ["冰箱", /冰箱/], ["熱水器", /熱水器/], ["天然瓦斯", /天然氣|天然瓦斯/],
  ["網路", /網路|wifi|wi-fi/i], ["床", /床(?!頭)/], ["衣櫃", /衣櫃|衣櫥/], ["沙發", /沙發/], ["第四台", /第四台/],
  ["電視", /(?<!有線)電視(?!櫃|牆|台)/], ["桌椅", /桌椅|書桌|餐桌/],
];
const INCLUDES = [["管理費", /管理費/], ["水費", /水/], ["電費", /電(?!梯)/], ["網路費", /網路|網/], ["瓦斯費", /瓦斯/], ["清潔費", /清潔/]];
// 「車位」或「停車」開始，到逗號、句號或下一個欄位為止（括號內的月租也算進來）
const PARK_SEG = /(?:(?:無|沒有|不含)\s*)?(?<!機)(?:車位|停車位?)[^,。;\n]*?(?:\([^)]*\)|(?=[,。;\n]|\s+(?:租金|管理費|可|不可|限|⚠)|$))/g;
// 物件狀態：上架中（網站看得到）和下架（網站看不到）分兩組。Worker、LINE 小幫手、後台共用這一份
// 收斡旋＝客人在談條件，照常上架；沒定＝收定後有一方反悔，重新招租，也照常上架
// 收定、簽約＝下架；簽約要填租約期間，到期前 2 週 LINE 小幫手會提醒
export const ON_MARKET = ["上架", "收斡旋", "沒定"];
export const OFF_MARKET = ["收定", "簽約", "自租下", "自住下", "禁上各大平台", "不合作", "暫不行銷"];
export const STATUSES = [...ON_MARKET, ...OFF_MARKET];
export const isOnMarket = (s) => ON_MARKET.includes(s);
const STATUS_WORDS = STATUSES;

const CN_NUM = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const toHalf = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/[／]/g, "/").replace(/[：]/g, ":").replace(/[，]/g, ",").replace(/[（]/g, "(").replace(/[）]/g, ")")
  .replace(/[Ｆｆ]/g, "F").replace(/　/g, " ");
const cnDigits = (s) => s.replace(/([一二兩三四五六七八九])(?=\s*[房廳衛])/g, (c) => CN_NUM[c]);

// "22,000"、"2.2萬"、"22000元" → 22000
export function money(s) {
  if (s == null) return "";
  const m = String(s).replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(萬|k|K)?/);
  if (!m) return "";
  let n = Number(m[1]);
  if (m[2] === "萬") n *= 10000;
  if (m[2] === "k" || m[2] === "K") n *= 1000;
  return Math.round(n);
}

// 「7706/季」「3萬/年」換算成每月（四捨五入）；沒寫期間就當每月
// 地址統一寫法：臺→台，「數字-數字」→「之」（630-1號→630之1號、3F-8→3樓之8、號5-8→號5樓之8、4F→4樓）
export const tidyAddress = (a) => toHalf(String(a || "")).trim().replace(/^臺中市/, "台中市")
  .replace(/(\d+)\s*-\s*(\d+)\s*號/g, "$1之$2號")
  .replace(/號\s*(\d{1,2})\s*-\s*(\d+)(?![\d樓F])/gi, "號$1樓之$2")
  .replace(/(\d+)\s*F/gi, "$1樓")
  .replace(/樓\s*-\s*(\d+)/g, "樓之$1");
// 比對用：去掉縣市、行政區、空白和括號註記，只留「路段巷弄號樓之幾」
export const addressKey = (a) => tidyAddress(a).replace(/\s+/g, "").replace(/\(.*?\)/g, "")
  .replace(/^(台中市|臺中市)/, "").replace(/^[一-龥]{1,3}區/, "").replace(/^台中市/, "");

// 管理費：「2400（雙月繳）」「12339（三個月繳一次，4113/月）」「雙月繳約9500，一年繳52463」「7706/季（年繳打9折）」
// 回傳 { fee: 每月金額, period: 繳法 }。數字後面沒寫單位的，當成每月金額（記事本習慣先寫每月、括號再寫總額）
export function parseMgmt(text) {
  const t = String(text || "").replace(/,/g, "");
  // 「前半年不用繳」「前3個月免繳」是優惠，不是繳法，判斷繳法時先拿掉
  const tp = t.replace(/前\s*(?:半年|[一二三四五六\d]+\s*個?月)[^，,）)]*?(?:不用繳|免繳|免收|免費|不收)/g, "");
  const period = /雙月|兩個月|2\s*個月/.test(tp) ? "雙月繳" : /季|三個月|3\s*個月/.test(tp) ? "季繳"
    : /半年|六個月|6\s*個月/.test(tp) ? "半年繳" : /年繳|一年|\/\s*年|每年/.test(tp) ? "年繳" : "";
  // 明寫每月多少：「=一個月1468」「4113/月」「每月2200」
  const perMonth = t.match(/[=＝]\s*(?:一個月|每月|月)\s*(\d+)/) || t.match(/(\d+)\s*元?\s*\/\s*月/) || t.match(/每月\s*(\d+)/);
  if (perMonth) return { fee: Number(perMonth[1]), period };
  // 「一年繳52463」→ ÷12（比「雙月繳約9500」準）
  const year = t.match(/(?:一年|年繳)\D{0,3}(\d{3,})/);
  if (year && !/\d+\s*元?\s*\/\s*季/.test(t)) return { fee: Math.round(Number(year[1]) / 12), period };
  // 「雙月繳約9500」「季繳5193」：金額直接寫在繳法後面＝整期的錢
  const lead = t.match(/(雙月繳?|兩個月繳?|季繳?|半年繳?)\s*(?:約|共|為)?\s*(\d+)/);
  const first = t.match(/\d+(?:\.\d+)?\s*萬?\s*元?\s*(?:\/\s*(?:月|季|半年|年)|每(?:月|季|年))?/);
  if (lead && (!first || t.indexOf(lead[2]) <= t.indexOf(first[0]))) {
    const div = /雙月|兩個月/.test(lead[1]) ? 2 : /季/.test(lead[1]) ? 3 : 6;
    return { fee: Math.round(Number(lead[2]) / div), period };
  }
  return { fee: first ? monthly(first[0]) : "", period };
}

export function monthly(s) {
  const n = money(s);
  if (n === "") return "";
  const v = String(s);
  if (/\/\s*季|每季|一季/.test(v)) return Math.round(n / 3);
  if (/\/\s*半年|每半年/.test(v)) return Math.round(n / 6);
  if (/\/\s*年|每年/.test(v)) return Math.round(n / 12);
  return n;
}

// 判斷某個寫法在文字中是「可以」、「不可」還是「待確認」
function judge(text, re) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let result = null;
  for (const m of text.matchAll(g)) {
    const before = text.slice(Math.max(0, m.index - 4), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 5);
    if (/(待確認|待問|再確認)\s*:?\s*$/.test(before)) { result = "ask"; continue; }
    if (/(不|禁|無|沒有|勿)\s*$/.test(before) || /^\s*(:|：)?\s*(不可|不行|no|NO|✗|×|❌)/.test(after)) result = result || "no";
    else if (/^\s*(\?|？|待確認|待問|再確認|確認中)/.test(after)) result = "ask";
    else result = "yes";
  }
  return result;
}

function parseParking(line, out, warn) {
  if (/(無|沒有|不含|不提供)\s*車位|車位\s*:?\s*(無|沒有)\s*$|^車位\s*(無|沒有)/.test(line.trim())) { out.parking = ""; out.parkingFee = ""; return; }
  let type = "";
  if (/平移/.test(line)) type = "機械式平移";
  else if (/上層|機械式?上|機上/.test(line)) type = "機械式上層";
  else if (/下層|機械式?下|機下/.test(line)) type = "機械式下層";
  else if (/中層|機械式?中|機中/.test(line)) type = "機械式中層";
  else if (/平面|平車/.test(line)) type = "平面式";
  else if (/機械/.test(line)) warn.push("車位是機械式，但看不出是上層、中層、下層還是平移，請補上");
  else warn.push("有寫車位，但看不出是平面式還是機械式，請補上");
  if (type) out.parking = type;
  const fee = line.match(/(\d[\d,]*(?:\.\d+)?\s*萬?)\s*元?\s*(?:\/\s*月|每月|一個月)/) || line.match(/(?:另租|另計|加|\+)\s*(\d[\d,]*)/) || line.match(/(\d[\d,]{2,})\s*元/);
  if (fee && !/含車位|車位含|含在租金/.test(line)) out.parkingFee = money(fee[1]);
  else if (type) out.parkingFee = "";
}

function parseFloor(s, out) {
  let m = s.match(/(\d+)\s*(?:F|樓)?\s*\/\s*(\d+)\s*(?:F|樓)?/);
  // 樓層比總樓層高＝頂樓加蓋
  if (m) { out.floor = Number(m[1]); out.totalFloors = Number(m[2]); if (out.floor > out.totalFloors) out.rooftop = true; return true; }
  m = s.match(/(?:總樓層|共)\s*(\d+)\s*(?:F|樓|層)/);
  if (m) out.totalFloors = Number(m[1]);
  m = s.match(/(?:^|[^\d/])(\d{1,2})\s*(?:F|樓)(?!\s*\/)/);
  if (m && !/頂/.test(s.slice(Math.max(0, m.index - 2), m.index + 1))) { out.floor = Number(m[1]); return true; }
  return !!out.totalFloors;
}

function parseLayout(s, out) {
  s = cnDigits(s);
  // 「4+1房」＝4 房再加 1 間（書房、和室等），算 5 房
  // 房、廳、衛分開找（記事本常寫成「3房2廳1廚2衛」）
  const m = s.match(/(\d+(?:\s*\+\s*\d+)?)\s*房/);
  if (m) {
    const r = m[1].replace(/\s/g, "");
    const seg = s.slice(m.index, m.index + 30).split("\n")[0];
    const hall = seg.match(/(\d+)\s*廳/), bath = seg.match(/(\d+)\s*衛/);
    out.rooms = r.split("+").reduce((a, b) => a + Number(b), 0);
    out.layout = `${r}房${hall ? hall[1] + "廳" : ""}${bath ? bath[1] + "衛" : ""}`;
    if (!out.type) out.type = "整層住家";
  }
  if (/分租套房/.test(s)) { out.type = "分租套房"; out.rooms = out.rooms || 1; }
  else if (/套房/.test(s) && !m) { out.type = "獨立套房"; out.rooms = 1; out.layout = out.layout || "套房"; }
  else if (/雅房/.test(s)) { out.type = "雅房"; out.rooms = out.rooms || 1; out.layout = out.layout || "雅房"; }
  else if (/整層/.test(s)) out.type = "整層住家";
}

const KEYS = {
  title: /^(標題|名稱|物件名稱)$/, id: /^(編號|物件編號)$/, address: /^(地址|位置)$/, district: /^(區域|行政區|區)$/,
  mrt: /^(捷運|捷運站)$/, type: /^(類型|房型)$/, building: /^(型態|建物|建物型態)$/, layout: /^(格局|房數)$/,
  sizePing: /^(坪數|室內坪數|面積)$/, floor: /^(樓層)$/, totalFloors: /^(總樓層)$/, rent: /^(租金|月租|價格|租)$/,
  mgmtFee: /^(管理費)$/, parking: /^(車位|停車位|停車)$/, parkingFee: /^(車位費|車位另租|車位租金)$/, gender: /^(性別|性別限制)$/,
  features: /^(特色)$/, equipment: /^(設備|附加設備|家具家電)$/, includes: /^(租金含|租金包含|包含|含)$/, pending: /^(待確認)$/,
  description: /^(說明|介紹|物件介紹|描述)$/, note: /^(備註|內部備註)$/, landlord: /^(房東|屋主|房東電話)$/, status: /^(狀態)$/,
  pets: /^(寵物|養寵物)$/, cook: /^(開伙)$/,
  community: /^(房號|社區|社區名稱|案名)$/, subsidy: /^(租補|租屋補助)$/, household: /^(入籍|設籍)$/,
  water: /^(水費)$/, power: /^(電費)$/, gas: /^(瓦斯|瓦斯費)$/, internet: /^(網路|網路費)$/,
  facilities: /^(公設)$/, traffic: /^(鄰近交通|交通)$/, facing: /^(座向|坐向|朝向)$/, built: /^(成屋日期|完工日期|建築完工|屋齡)$/,
  garbage: /^(垃圾代收)$/,
  lineHolder: /^(誰有賴|誰有屋主賴|屋主賴|有賴)$/, developer: /^(開發|開發業務)$/,
};

// text：使用者傳來的文字。回傳 { fields, warnings, found }
export function parseListingText(raw, opts = {}) {
  const text = toHalf(String(raw || "")).replace(/\r/g, "");
  const rawLines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  // 「注意事項」那一行以下，以及 ⚠️ 開頭的行，都是給業務看的內部資訊：
  // 不放上網站，也不拿來判斷特色、設備（只有車位月租例外，因為會影響每月要付的錢）
  const cut = rawLines.findIndex((l) => /^注意事項/.test(l));
  const isNote = (l) => /^(⚠|❗|※|!)/.test(l);
  const notes = [...(cut >= 0 ? rawLines.slice(cut) : []), ...(cut >= 0 ? rawLines.slice(0, cut) : rawLines).filter(isNote)];
  const lines = (cut >= 0 ? rawLines.slice(0, cut) : rawLines).filter((l) => !isNote(l));
  const out = {};
  const warn = [];
  const features = new Set(), noFeatures = new Set(), pending = new Set(), equipment = new Set(), includes = new Set();
  const desc = [];
  const explicit = {};

  // 1. 「欄位：內容」
  const body = [];
  let lastKey = null;
  for (const line of lines) {
    const kv = line.match(/^([^:\d⚠※*]{1,20}?)\s*:\s*(.+)$/);
    const name = kv && kv[1].replace(/\(.*?\)|\(.*$|\$.*$/g, "").trim();
    const key = kv && Object.keys(KEYS).find((k) => KEYS[k].test(name));
    // 「租金：1A:11800」下一行「1B:12500」：多間不同價，接在租金後面
    if (lastKey === "rent" && /^[A-Za-z\d]{1,4}\s*:\s*\d[\d,]*\s*元?$/.test(line)) { explicit.rent += "、" + line; continue; }
    if (key) explicit[key] = kv[2].trim();
    // 沒寫「附加設備：」但整行是「全勾…」或「只勾…」，也當成設備欄位（只勾＝真的只有那些）
    else if (!explicit.equipment && /^(全勾|只勾)/.test(line)) explicit.equipment = line;
    else body.push(line);
    lastKey = key;
  }

  // 2. 自由文字（記事本格式）
  // 修改既有物件時，若只寫了「欄位：內容」，就只改那些欄位，不從內容裡猜其他欄位
  const all = opts.explicitOnly && Object.keys(explicit).length && !body.length ? "" : lines.join("\n");
  const free = body.join("\n");

  // 行政區
  const d = DISTRICTS.find((x) => all.includes(x)) ||
    DISTRICTS.filter((x) => x.length === 3).find((x) => new RegExp(x.slice(0, 2) + "(?![路街大區])").test(all));
  if (d) out.district = d;

  // 地址（「數字-數字」照原樣保留：號前面是「幾之幾號」，號或樓後面是「幾樓之幾」）
  const addr = free.match(/(?:台中市|臺中市)?[一-龥]{0,3}區?[一-龥]{1,8}(?:路|街|大道)(?:[一二三四五六七八九十\d]+段)?(?:\d+巷)?(?:\d+弄)?(?:\d+(?:\s*[-之]\s*\d+)?號(?:\s*\d{1,2}\s*-\s*\d+(?![\d樓F號]))?)?(?:\s*\d+\s*(?:樓|F)(?:\s*[-之]\s*\d+)?)?/i);
  if (addr) out.address = addr[0].replace(/^臺中市/, "台中市");

  // 格局、類型
  parseLayout(free, out);
  if (/頂樓加蓋|頂加/.test(all)) out.rooftop = true;
  if (/電梯大樓|大樓|華廈|社區/.test(free)) out.building = "電梯大樓";
  else if (/公寓/.test(free)) out.building = "公寓";
  else if (/透天/.test(free)) out.building = "透天厝";
  else if (/別墅/.test(free)) out.building = "別墅";
  if (/(僅|只)?限男/.test(all)) out.gender = "限男";
  else if (/(僅|只)?限女/.test(all)) out.gender = "限女";
  else if (/男女(皆|不拘|都)可|男女不限/.test(all)) out.gender = "男女皆可";

  // 坪數、樓層
  const size = free.match(/(\d+(?:\.\d+)?)\s*坪/);
  if (size) out.sizePing = Number(size[1]);
  for (const line of body) if (!/車位|管理費|租金/.test(line) && parseFloor(line, out)) break;

  // 捷運
  const mrt = all.match(/捷運\s*([一-龥]{2,6}?)站/);
  if (mrt) out.mrt = mrt[1] + "站";

  // 租金（先把管理費、車位、押金等其他金額拿掉再找）
  const strip = (l) => l.replace(PARK_SEG, " ").replace(/(管理費|押金|服務費|仲介費|電費|水費)\s*:?\s*\d[\d,.]*\s*(萬|元)?(\s*\/\s*(月|度))?/g, " ");
  let rent = body.map(strip).join("\n").match(/(?<![另出承轉位補])(?:租金|月租|租)\s*:?\s*(\d[\d,]*(?:\.\d+)?\s*萬?)/);
  if (!rent) for (const raw of body) {
    const line = strip(raw);
    rent = line.match(/(\d[\d,]*(?:\.\d+)?\s*萬?)\s*元?\s*(?:\/\s*月|\/m|每月)/i) || line.match(/(\d[\d,]{3,})\s*元/) || line.match(/(\d+(?:\.\d+)?\s*萬)/);
    if (rent) break;
  }
  // 最後才找單獨的數字（例如「南屯區 2房 15000」）
  if (!rent) for (const raw of body) {
    const line = strip(raw).replace(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, " ");
    const m = [...line.matchAll(/(?:^|[^\d.])(\d{1,3},\d{3}|\d{4,6})(?![\d.,]*\s*(?:坪|樓|F|號|巷|弄|-|年|cm))/gi)].map((x) => money(x[1])).find((n) => n >= 1000 && n <= 300000);
    if (m) { rent = [null, String(m)]; break; }
  }
  if (rent) out.rent = money(rent[1]);

  // 管理費
  if (/(含|包)管理費|管理費\s*(含|包含|已含)|免管理費|無管理費/.test(all)) { out.mgmtFee = ""; out.mgmtPeriod = ""; if (!/無管理費|免管理費/.test(all)) includes.add("管理費"); }
  else {
    const mg = free.match(/管理費\s*:?\s*(?:有\s*[,，]?\s*)?(\d[^\n]*)/);
    if (mg) { const r = parseMgmt(mg[1]); out.mgmtFee = r.fee; out.mgmtPeriod = r.fee ? r.period : ""; }
  }

  // 車位（記事本：車位後面括號寫月租＝可不租、另外計費；⚠️ 注意事項裡也可能有）
  // 有「停車位：…」欄位就以它為準，不從其他文字（例如「柱邊車位」）猜
  const hasParkKey = lines.some((l) => /^(停車位?|車位)\s*:/.test(l));
  const parkSegs = hasParkKey ? [] : body.flatMap((l) => l.match(PARK_SEG) || []);
  if (parkSegs.length) {
    const p = {}; const w = [];
    parseParking(parkSegs.join(" "), p, w);
    Object.assign(out, p);
    warn.push(...w);
  }
  // 注意事項裡寫的車位月租（例如「⚠️車位另租2000」）
  const noteSegs = notes.flatMap((l) => l.match(PARK_SEG) || []);
  if (noteSegs.length) {
    const p = {};
    parseParking(noteSegs.join(" "), p, []);
    if (!out.parking && p.parking) out.parking = p.parking;
    if (Number(p.parkingFee) > 0 && !(Number(out.parkingFee) > 0)) out.parkingFee = p.parkingFee;
    if (!out.parking && out.parkingFee) warn.push("注意事項有寫車位月租，但看不出是平面式還是機械式，請補上");
  }

  // 特色、設備、租金含
  for (const [name, re] of FEATURES) {
    const r = judge(all, re);
    if (r === "yes") features.add(name);
    else if (r === "no") noFeatures.add(name);
    else if (r === "ask") pending.add(name);
  }
  if (features.has("可養寵物")) features.add("可養貓");
  if (noFeatures.has("可養寵物") && !features.has("可養貓")) noFeatures.add("可養貓");
  // 「寵物待確認」「寵物?」
  if (/寵物\s*(?:是否可|可否)?\s*(?:待確認|待問|再確認|\?)/.test(all)) {
    pending.add("可養寵物"); features.delete("可養寵物");
    if (!features.has("可養貓")) pending.add("可養貓");
  }
  for (const [name, re] of EQUIPMENT) if (judge(all, re) === "yes") equipment.add(name);
  for (const seg of all.matchAll(/(?:租金)?(?:包含|含)([^,。.;\n()]{1,12})/g)) {
    if (/車位/.test(seg[1])) continue;
    for (const [name, re] of INCLUDES) if (re.test(seg[1])) includes.add(name);
  }

  // 房東電話（內部資料）
  // 「帶看方式：李先生0933406208」→「李先生0933406208」
  const phoneLine = rawLines.find((l) => /09\d{2}[-\s]?\d{3}[-\s]?\d{3}/.test(l));
  if (phoneLine) {
    const v = phoneLine.includes(":") ? phoneLine.slice(phoneLine.indexOf(":") + 1) : phoneLine;
    const m = v.match(/[^\s,:\d]{0,4}\s*09\d{2}[-\s]?\d{3}[-\s]?\d{3}/);
    if (m) out.landlord = m[0].trim();
  }

  // 網站上的介紹：只放特色、生活機能這類行（有「｜」分隔或 * 開頭）。
  // ⚠️ 注意事項常有帶看、東服等內部資訊，不放上網站（原文會留在內部備註）。
  for (const line of body) {
    if (/^(⚠|※|❗|!|🧧)|東服|報客資|底價|代理人|鑰匙|帶看|聯絡人|屋主|房東|電話|\d{4}-?\d{3}-?\d{3}/.test(line)) continue;
    if (/｜|\|/.test(line) || /^[*＊]/.test(line)) desc.push(line.replace(/^[*＊]\s*/, "").replace(/[｜|\s]+$/, ""));
  }

  // 進件日期：「115/12/3今日物件」→ 2026-12-03
  const day = all.match(/^(1\d{2})\/(\d{1,2})\/(\d{1,2})/m);
  if (day) out.listedAt = `${Number(day[1]) + 1911}-${day[2].padStart(2, "0")}-${day[3].padStart(2, "0")}`;

  // 標題：【】或「」包起來的字
  const t = all.match(/[【「]([^】」\n]{2,30})[】」]/);
  if (t) out.title = t[1].trim();

  // 3. 「欄位：內容」優先
  const e = explicit;
  if (e.title) out.title = e.title;
  if (e.id) out.id = e.id.toUpperCase();
  if (e.address) out.address = e.address;
  // 地址只存在後台（不在網站公開欄位裡），所以保留完整的門牌、樓層、之幾，方便幫客人確認是哪一間
  // 「數字-數字」照 kaze 的寫法統一成「之」：630-1號→630之1號、3F-8→3樓之8、號5-8→號5樓之8、4F→4樓（和匯入工具一致）
  if (out.address) out.address = tidyAddress(out.address);
  if (e.district) out.district = DISTRICTS.find((x) => x.startsWith(e.district.replace(/區$/, ""))) || e.district;
  if (e.mrt) out.mrt = e.mrt.endsWith("站") ? e.mrt : e.mrt + "站";
  if (e.type) parseLayout(e.type, out), (out.type = out.type || e.type);
  const TYPES = ["整層住家", "獨立套房", "分租套房", "雅房", "車位", "其他"];
  const rawType = (e.type || e.building || "").split(/[\/／]/)[0].trim();
  if (out.type && !TYPES.includes(out.type)) out.type = "其他";
  if (e.building) {
    out.building = /大樓|華廈|電梯/.test(e.building) ? "電梯大樓" : /透天/.test(e.building) ? "透天厝" : /公寓/.test(e.building) ? "公寓" : /別墅/.test(e.building) ? "別墅" : out.building || "";
    if (/整層|套房|雅房/.test(e.building)) parseLayout(e.building, out);
  }
  if (e.layout) parseLayout(e.layout, out);
  if (e.sizePing) {
    out.sizePing = Number(String(e.sizePing).match(/[\d.]+/)?.[0]) || "";
    const inner = e.sizePing.match(/(主附|室內)\s*:?\s*([\d.]+)/);
    if (inner) desc.unshift(`坪數：權狀約 ${out.sizePing} 坪，${inner[1]}約 ${Math.round(Number(inner[2]) * 10) / 10} 坪`);
  }
  if (e.floor) parseFloor(e.floor.includes("/") || /[F樓]/.test(e.floor) ? e.floor : e.floor + "F", out);
  // 記事本的「總樓層：9/15」是「所在樓層/總樓層」；「1~4/4」是整棟 1 到 4 樓
  if (e.totalFloors) {
    const v = e.totalFloors;
    const range = v.match(/(\d+)\s*[~～-]\s*(\d+)\s*\/\s*(\d+)/);
    const ab = v.match(/(\d+)\s*(?:F|樓)?\s*\/\s*(\d+)/);
    if (range) { out.floor = Number(range[1]); out.totalFloors = Number(range[3]); out.floorText = `${range[1]}~${range[2]}`; }
    else if (ab) parseFloor(v, out);
    else out.totalFloors = Number(v.match(/\d+/)?.[0]) || "";
  }
  // 沒寫所在樓層時，從地址的「5樓」補
  if (!out.floor) {
    const f = String(e.address || all).match(/號\s*(\d{1,2})\s*(?:F|樓|-\s*\d)/i) || String(e.address || "").match(/(\d{1,2})\s*樓/);
    if (f) out.floor = Number(f[1]);
  }
  if (out.floor && out.totalFloors && out.floor > out.totalFloors) out.rooftop = true;
  if (e.rent) {
    // 「1A:11800、1B:12500」→ 取最低價，各間價格寫進介紹
    const units = [...e.rent.matchAll(/([A-Za-z\d]{1,4})\s*:\s*(\d[\d,]*)/g)].map((x) => [x[1], money(x[2])]).filter(([, n]) => n >= 1000);
    const nums = units.length ? units.map(([, n]) => n) : [...e.rent.matchAll(/\d[\d,]*(?:\.\d+)?\s*萬?/g)].map((x) => money(x[0])).filter((n) => n >= 1000);
    if (nums.length) out.rent = Math.min(...nums);
    if (units.length > 1) desc.unshift(`各房租金：${units.map(([u, n]) => `${u} ${n.toLocaleString("en-US")} 元`).join("、")}`);
  }
  if (e.mgmtFee) {
    if (/含|包|無|免|0/.test(e.mgmtFee) && !/\d{2,}/.test(e.mgmtFee)) { out.mgmtFee = ""; out.mgmtPeriod = ""; if (/含|包/.test(e.mgmtFee)) includes.add("管理費"); }
    else {
      const m = e.mgmtFee.match(/\d[\d,.]*\s*萬?\s*元?\s*(?:\/\s*(?:月|季|半年|年)|每(?:月|季|年))?/);
      const r = parseMgmt(e.mgmtFee);
      out.mgmtFee = r.fee; out.mgmtPeriod = r.fee ? r.period : "";
      if (m && /季|年/.test(m[0])) desc.push(`管理費：${e.mgmtFee.replace(/^有\s*[,，]?\s*/, "")}`);
    }
  }
  if (e.parking) {
    const p = {}; const w = [];
    parseParking("車位 " + e.parking, p, w);
    Object.assign(out, p);
    for (const x of w) if (!warn.includes(x)) warn.push(x);
  }
  if (e.parkingFee) out.parkingFee = /含|無|0/.test(e.parkingFee) && !/\d{2,}/.test(e.parkingFee) ? "" : money(e.parkingFee);
  if (e.gender) out.gender = /男女|不限|皆可/.test(e.gender) ? "男女皆可" : /男/.test(e.gender) ? "限男" : /女/.test(e.gender) ? "限女" : e.gender;
  const list = (s) => s.split(/[,、\s/]+/).map((x) => x.trim()).filter(Boolean);
  if (e.features) for (const x of list(e.features)) {
    const hit = FEATURES.find(([n, re]) => n === x || re.test(x));
    if (hit) features.add(hit[0]);
  }
  if (e.equipment) {
    // 「全勾 除網路，第四台」＝全部都有，除了網路和第四台；「只勾冷氣、床」＝只有冷氣和床；「什麼都沒有」＝沒有
    equipment.clear();
    const v = e.equipment;
    if (/全勾|全配|全部|都有|齊全/.test(v)) {
      const except = v.split(/除|不含|沒有/).slice(1).join(" ");
      for (const [n, re] of EQUIPMENT) if (!re.test(except)) equipment.add(n);
    } else if (/只勾|只有|僅有|只附/.test(v)) {
      const only = v.split(/其他|其餘|以外/)[0];
      for (const [n, re] of EQUIPMENT) if (judge(only, re) === "yes") equipment.add(n);
    } else if (!/沒有|無/.test(v) || /\S{2,}[,、]/.test(v)) {
      for (const [n, re] of EQUIPMENT) if (judge(v, re) === "yes") equipment.add(n);
    }
  }
  if (e.includes) for (const x of list(e.includes)) { const hit = INCLUDES.find(([n, re]) => n === x || re.test(x)); if (hit) includes.add(hit[0]); }
  if (e.pending) for (const x of list(e.pending)) { const hit = FEATURES.find(([n, re]) => n === x || re.test(x)); pending.add(hit ? hit[0] : x); if (hit) features.delete(hit[0]); }
  if (e.pets) {
    const v = e.pets;
    const tgt = /貓/.test(v) && !/狗|寵/.test(v) ? ["可養貓"] : ["可養寵物", "可養貓"];
    if (/待|\?|確認/.test(v)) tgt.forEach((x) => { pending.add(x); features.delete(x); });
    else if (/不|禁|no|×/i.test(v)) tgt.forEach((x) => { noFeatures.add(x); features.delete(x); });
    else if (/可|ok|yes|✓/i.test(v)) tgt.forEach((x) => features.add(x));
  }
  if (e.cook) {
    if (/待|\?|確認/.test(e.cook)) { pending.add("可開伙"); features.delete("可開伙"); }
    else if (/不|禁/.test(e.cook)) { noFeatures.add("可開伙"); features.delete("可開伙"); }
    else features.add("可開伙");
  }
  if (e.community) {
    // 房號只寫「無」或房間號（401、4A、1A、1B）時不是社區名，不當標題
    const name = communityName(e.community);
    if (name) {
      out.community = name;
      if (!out.title) out.title = [name, out.layout || (out.type === "其他" ? rawType : out.type)].filter(Boolean).join(" ");
    }
  }
  const yes = (v) => /可|有|ok|yes|✓/i.test(v) && !/不可|不行|沒有|無|no|×/i.test(v);
  const no = (v) => /不可|不行|沒有|無|no|×/i.test(v);
  for (const [k, f] of [["subsidy", "可申請租補"], ["household", "可入籍"]]) {
    if (!e[k]) continue;
    if (/待/.test(e[k])) { pending.add(f); features.delete(f); }
    else if (no(e[k])) { noFeatures.add(f); features.delete(f); }
    else if (yes(e[k])) features.add(f);
  }
  for (const [k, f] of [["water", "水費"], ["power", "電費"], ["gas", "瓦斯費"], ["internet", "網路費"]]) {
    if (e[k] && /含|包/.test(e[k])) includes.add(f);
  }
  if (e.facilities) desc.push(`公設：${e.facilities}`);
  if (e.traffic) { desc.push(`交通：${e.traffic}`); out.landmark = landmarkFrom(e.traffic); }
  if (e.facing && !/待/.test(e.facing)) desc.push(`座向：${e.facing}`);
  if (e.built && !/待/.test(e.built)) desc.push(`完工日期：${e.built}`);
  if (e.garbage && /^有/.test(e.garbage)) desc.push("垃圾代收：有");
  if (e.description) desc.unshift(e.description);
  if (desc.length) out.description = stripPrivate(desc.join("\n"));
  if (e.note) out.note = e.note;
  if (e.landlord) out.landlord = e.landlord;
  const ag = agentsFrom(rawLines.join("\n"));
  const lh = e.lineHolder || ag.lineHolder, dv = e.developer || ag.developer;
  if (lh) out.lineHolder = lh.trim().slice(0, 60);
  if (dv) out.developer = dv.trim().slice(0, 60);
  if (/🈲\s*上?\s*各大平台|禁上各大平台/.test(rawLines.join("\n"))) out.status = "禁上各大平台";
  if (e.status) {
    const s = STATUS_WORDS.find((x) => e.status.includes(x));
    if (s) out.status = s; else warn.push(`狀態「${e.status}」看不懂，要用：${STATUS_WORDS.join("、")}`);
  }

  for (const x of noFeatures) features.delete(x);
  if (features.size) out.features = [...features];
  if (noFeatures.size) out.noFeatures = [...noFeatures];
  if (pending.size) out.pending = [...pending];
  if (equipment.size) out.equipment = [...equipment];
  if (includes.size) out.includes = [...includes];

  // 標題含路名（例如【西屯區環中路】）就不用，改用社區名稱、地標或交通
  if (out.title && hasRoad(out.title)) delete out.title;
  const loc = autoLocation(out);
  if (loc) out.location = loc;
  return { fields: out, warnings: warn };
}

// 誰有屋主的 LINE（帶看方式裡的「（Roxanne有賴」）、開發業務（「開發：Roxanne、建宏」）：只給後台看
export function agentsFrom(raw) {
  const t = toHalf(String(raw || ""));
  const lh = /\(\s*([^()\n]{1,30}?)\s*有\s*賴/.exec(t) || /([^\s():,]{1,20}?)\s*有\s*賴/.exec(t);
  const dv = /^\s*開發(?:業務)?\s*:\s*(.+)$/m.exec(t);
  return { lineHolder: lh ? lh[1].trim() : "", developer: dv ? dv[1].trim() : "" };
}

// ---------- 不能公開的內部資訊：帶看方式、鑰匙、密碼、房東屋主、電話、同業代號 ----------
export const PRIVATE_LINE = /帶看|看屋方式|看房方式|鑰匙|密碼|門禁|磁扣|感應扣|房東|屋主|代管|聯絡|電話|手機|東服|報客資|底價|代理人|社宅|進件|業務|同行|同業|紅包|有賴|開發[:：]|先生|小姐|太太|女士|line\s*id|有\s*[|｜]?\s*l?ine|0\d[\d\s-]{7,}|\d{8,}/i;
export const stripPrivate = (text) => String(text || "").split("\n").filter((x) => !PRIVATE_LINE.test(x) && !/^[\s|｜人$]*$/.test(x)).join("\n").trim();

// ---------- 標題與位置：網站上不出現路名，最多到行政區 ----------
// 規則：有社區名稱用社區名稱；沒有就用最近的地標或交通站點；再沒有就用行政區加物件優點
// 房號只寫「無」或房間號（401、4A、1A、1B）時不是社區名
export function communityName(raw) {
  const name = String(raw || "").replace(/[(（].*$/, "").replace(/\s*\d+\s*號.*$/, "").replace(/\s*\d+\s*(?:F|樓)(?:之\s*\d+)?.*$/i, "").trim();
  if (!name || name.length > 20) return "";
  if (/^(無|沒有|-|待確認|待補)$|^[\dA-Za-z\s,、.\-~]+(?:室|房|號|F)?$/i.test(name)) return "";
  if (/左|右|門|邊|出電梯|上樓|樓梯/.test(name) || hasRoad(name)) return "";
  return name;
}
export const isCommunity = (name) => !!communityName(name);
// 有沒有路名（○○路、○○街、○○大道、○段、○巷、○號）
export const hasRoad = (s) => {
  const t = String(s || "").replace(/商店街|老街|步行街|美食街|徒步街|網路|路易|鐵路|一路|路線/g, "");
  return /[\u4e00-\u9fa5](?:路|街|大道)(?!商圈|夜市|口)/.test(t) || /\d+\s*(?:巷|弄|號(?![樓棟館]))/.test(t);
};
// 網站上的標題：拿掉門牌、樓層；有路名或像房間指引（左邊、那扇門）就重新產生
export function publicTitle(l) {
  let t = String(l.title || "").replace(/\s*\d+\s*號(?![樓棟館])/g, "").replace(/\s*\d+\s*(?:F|樓)(?:之\s*\d+)?/gi, "").replace(/\s{2,}/g, " ").trim();
  if (!t || hasRoad(t) || /左|右邊|那扇門|出電梯/.test(t) || /^[\dA-Za-z\s,、.\-~]+(?:室)?\s/.test(t)) t = autoTitle(l);
  return t;
}
// 從「交通」那一行抓出地標：「廣三SOGO走路2分鐘」→ 廣三SOGO、「捷運文心中清站/步行1分鐘」→ 捷運文心中清站
export function landmarkFrom(text) {
  for (let seg of String(text || "").split(/[|｜,，、;；\n]+/)) {
    seg = seg.replace(/^\s*(?:鄰近)?交通[^:：]*[:：]/, "").trim().replace(/^(?:近|鄰近|靠近|距離?|離|步行到|走路到)/, "").trim();
    seg = seg.split(/[\/／(（]|走路|步行|徒步|騎車|機車|開車|汽車|車程|大約|約|\d+\s*(?:分|min|公里|km|公尺|米|m\b)|附近|旁邊?|很近|周邊/i)[0].replace(/[\d\s]+$/, "").trim();
    if (seg.length < 2 || seg.length > 14) continue;
    if (/交通便利|生活機能|方便|^無$|^待|^近$|^有$/.test(seg)) continue;
    if (/(?:路|街|大道|段|巷|弄)$/.test(seg) || (/號$/.test(seg) && !/^國道/.test(seg))) continue;
    return seg;
  }
  return "";
}
const mrtName = (m) => (m ? `捷運${String(m).replace(/^捷運/, "").replace(/站?$/, "站")}` : "");
// 網站上的「位置」：社區名稱 → 近地標 → 近捷運站（不放路名，行政區另外顯示）
export function autoLocation(l) {
  if (communityName(l.community)) return communityName(l.community);
  const lm = l.landmark || landmarkFrom(String(l.description || "").match(/^交通[:：](.*)$/m)?.[1]);
  if (lm) return `近${lm}`;
  if (l.mrt) return `近${mrtName(l.mrt)}`;
  return "";
}
const ADVANTAGES = ["可養寵物", "可養貓", "近捷運", "有電梯", "可開伙", "有陽台", "可申請租補", "可入籍", "高樓層"];
// 沒寫標題時自動產生，例如「中港晶華大樓 2房1廳1衛」、「近廣三SOGO 分租套房」、「北區 可養寵物 透天分租套房」
export function autoTitle(l) {
  const kind = l.type === "整層住家" || !l.type ? l.layout || l.type || "" : l.type;
  if (communityName(l.community)) return [communityName(l.community), kind].filter(Boolean).join(" ");
  const loc = autoLocation(l);
  if (loc) return [loc, kind].filter(Boolean).join(" ");
  const adv = ADVANTAGES.find((x) => (l.features || []).includes(x)) || (l.parking ? "含車位" : "");
  return [l.district || "", adv, `${l.building === "透天厝" ? "透天" : ""}${kind}`].filter(Boolean).join(" ");
}
