// 物件標題與網站上的「位置」欄。kaze 的規則：
//   標題：有社區名稱就用社區名稱；沒有就用最近的地標、鄰近交通站點；再沒有就用物件優點。
//   位置：同上（社區名稱或最近的地標／交通），不寫路名、門牌，最多寫到行政區。
//   網站上的「位置」會顯示成「台中市北區，○○社區・近○○」，所以 location 這裡不含縣市和行政區。
// import.mjs 新增物件、以及 --fix-place 修正已上傳的物件時都用這裡。

// ---------- 截圖辨識常見錯字 ----------
const FIX = [
  [/兵[運軍漣連]|捷[軍漣連]|[兵捷]運/g, "捷運"], [/(台中|臺中)\s*[痰次茲亨]\s*[車亨轉還]?站/g, "台中火車站"], [/[痰]\s*[車亨轉還]站/g, "火車站"],
  [/亨站|[証還]站|轉站/g, "車站"], [/太[了]?\s*[原蕪允匠其穆][亨和]?(?=車站|火車站|站|商圈|$)/g, "太原"], [/太了原/g, "太原"],
  [/五\s*[柜樣橫克磋欄雁矽權]\s*(?:還)?/g, "五權"], [/文心中[落貳沙著]/g, "文心中清"], [/典德|興德/g, "崇德"], [/文[開凍莘]高中/g, "文華高中"],
  [/新[洶當光]三越|新光三越/g, "新光三越"], [/百貸/g, "百貨"], [/商[回固]/g, "商圈"], [/斷園道/g, "綠園道"], [/[途逢][申四皿甲]/g, "逢甲"],
  [/中與/g, "中興"], [/六學/g, "大學"], [/[著蒜]武/g, "精武"], [/沙產/g, "沙鹿"], [/淡口/g, "漢口"], [/誠三SOGO/g, "廣三SOGO"], [/點孝/g, "忠孝"],
  [/鳥日/g, "烏日"], [/尖子/g, "潭子"], [/頭家說/g, "頭家厝"], [/[其甚]美/g, "勤美"], [/澄落/g, "澄清"], [/茲濱/g, "慈濟"], [/體膏/g, "體育"],
  [/膏德園道/g, "育德園道"], [/永湳/g, "水湳"], [/科博館公/g, "科博館"], [/大壤/g, "大墩"], [/中呈公園/g, "中正公園"], [/工學台痰/g, "台中火車站"],
  [/餐術/g, "藝術"], [/信義/g, "信義"], [/台鐵\s*/g, "台鐵"], [/齋光/g, "惠文"], [/落[水永]/g, "清水"], [/鴉魚山|敬魚山|柳魚山/g, "鰲峰山"],
];
export const norm = (s) => FIX.reduce((a, [r, t]) => a.replace(r, t), String(s || ""));

// ---------- 地標清單 ----------
// 台中常見地標（正式名稱），用來從記事裡挑「最近的地標／交通站點」。
// 記事很多是截圖辨識的文字，錯字多，所以只認得清單裡的地標，認不出來寧可不寫。
const MRT = ["北屯總站", "舊社", "松竹", "四維國小", "文心崇德", "文心中清", "文華高中", "文心櫻花", "市政府", "水安宮", "文心森林公園", "南屯", "豐樂公園", "大慶", "九張犁", "九德", "烏日"];
const TRA = { 台中: "台中火車站", 臺中: "台中火車站", 太原: "太原車站", 精武: "精武車站", 五權: "五權車站", 大慶: "大慶車站", 松竹: "松竹車站", 頭家厝: "頭家厝車站", 潭子: "潭子車站", 新烏日: "新烏日車站", 沙鹿: "沙鹿車站", 清水: "清水車站", 豐原: "豐原車站", 大甲: "大甲車站", 龍井: "龍井車站", 追分: "追分車站", 成功: "成功車站", 后里: "后里車站", 栗林: "栗林車站", 大肚: "大肚車站" };
const PLACES = [
  // [比對用的寫法, 顯示名稱]
  [/高鐵(?:台中|臺中)?站|(?:台中|臺中)高鐵站?|烏日高鐵/, "高鐵台中站"],
  [/中友(?:和)?百貨|中友商圈/, "中友百貨"], [/新光三越/, "新光三越"], [/大遠百|台中大人?遠百|新光遠百/, "台中大遠百"], [/廣三\s*SOGO|SOGO\s*百貨|廣三崇光/i, "廣三SOGO"],
  [/勤美(?:誠品)?(?:綠園道)?/, "勤美誠品綠園道"], [/草悟道/, "草悟道"], [/秋紅谷/, "秋紅谷"], [/國家歌劇院/, "台中國家歌劇院"], [/(?:國立)?(?:臺灣|台灣)?美術館|國美館/, "國立臺灣美術館"],
  [/科博館|自然科學博物館/, "科博館"], [/審計新村/, "審計新村"], [/文心森林公園/, "文心森林公園"], [/台中公園|臺中公園|中山公園/, "台中公園"], [/北屯兒童公園/, "北屯兒童公園"],
  [/馬卡龍公園/, "馬卡龍公園"], [/豐樂(?:雕塑)?公園/, "豐樂雕塑公園"], [/坪林森林公園/, "坪林森林公園"], [/美術園道/, "美術園道"], [/金典綠園道/, "金典綠園道"], [/中央公園/, "台中中央公園"],
  [/(?:國立)?中興大學/, "中興大學"], [/逢甲大學/, "逢甲大學"], [/東海大學/, "東海大學"], [/靜宜大學/, "靜宜大學"], [/中國醫藥?大學(?!附)/, "中國醫藥大學"], [/中山醫學?大學/, "中山醫學大學"],
  [/(?:台中|臺中)科(?:技)?大(?:學)?|中科大/, "台中科技大學"], [/朝陽科(?:技)?大/, "朝陽科技大學"], [/弘光科(?:技)?大/, "弘光科技大學"], [/僑光科(?:技)?大/, "僑光科技大學"], [/修平科(?:技)?大/, "修平科技大學"],
  [/嶺東科(?:技)?大/, "嶺東科技大學"], [/亞洲大學/, "亞洲大學"], [/勤益科(?:技)?大/, "勤益科技大學"], [/體育(?:運動)?大學/, "臺灣體育運動大學"], [/(?:台中|臺中)?教育大學/, "台中教育大學"], [/中台科(?:技)?大/, "中台科技大學"],
  [/(?:台中|臺中)?榮總|榮民總醫院/, "台中榮總"], [/中國醫(?:藥大學)?附(?:設)?醫院|中國醫藥大學附設醫院/, "中國醫藥大學附設醫院"], [/林新醫院/, "林新醫院"], [/澄清醫院/, "澄清醫院"], [/光田(?:綜合)?醫院/, "光田醫院"],
  [/童綜合醫院/, "童綜合醫院"], [/(?:台中)?慈濟醫院/, "台中慈濟醫院"], [/仁愛醫院/, "仁愛醫院"], [/台安醫院|臺安醫院/, "台安醫院"], [/中山醫(?:學大學)?附(?:設)?醫院/, "中山醫學大學附設醫院"], [/國軍(?:台中|臺中)?總醫院|803/, "國軍臺中總醫院"], [/(?:衛福部)?(?:台中|臺中)醫院/, "台中醫院"],
  [/(?:南屯|北屯|台中|臺中|大雅)?好市多|COSTCO/i, "好市多"], [/IKEA/i, "IKEA"], [/LaLaport/i, "LaLaport台中"], [/文心秀泰/, "文心秀泰"], [/站前秀泰|秀泰生活(?:台中)?站前/, "站前秀泰"], [/漢神洲際/, "漢神洲際購物廣場"],
  [/一中(?:街)?(?:商圈|夜市)|一中街/, "一中商圈"], [/逢甲(?:商圈|夜市)/, "逢甲夜市"], [/東海(?:商圈|夜市)/, "東海商圈"], [/大慶夜市/, "大慶夜市"], [/忠孝(?:路)?夜市/, "忠孝夜市"], [/中華路夜市/, "中華路夜市"], [/旱溪夜市/, "旱溪夜市"], [/東山夜市/, "東山夜市"],
  [/七期(?:商圈|重劃區)?/, "七期商圈"], [/市政商圈|台中市政府|臺中市政府|(?<!捷運)市政府(?!站|捷運)/, "台中市政府"], [/水湳經貿園區|水湳商圈|水湳市場/, "水湳"], [/中科商圈|中科園區|中部科學園區|(?<![台體])中科(?![大技])/, "中科"], [/高美濕地/, "高美濕地"], [/鰲峰山(?:運動)?公園/, "鰲峰山運動公園"], [/洲際棒球場/, "洲際棒球場"], [/麗寶樂園/, "麗寶樂園"],
  [/崇德商圈/, "崇德商圈"], [/漢口商圈/, "漢口商圈"], [/軍功商圈/, "軍功商圈"], [/大墩商圈/, "大墩商圈"], [/青海商圈/, "青海商圈"], [/公益(?:路)?商圈/, "公益商圈"], [/塗城商圈/, "塗城商圈"], [/靜宜商圈/, "靜宜商圈"], [/中國醫商圈/, "中國醫商圈"],
  [/第二市場/, "第二市場"], [/建國市場/, "建國市場"], [/一心市場/, "一心市場"], [/向上市場/, "向上市場"], [/南屯市場/, "南屯市場"], [/水湳市場/, "水湳市場"],
];
export function matchLandmarks(s) {
  // 回傳 [{name, pos, kind}]，kind 0=捷運/火車/高鐵、1=其他
  const out = [];
  for (const st of MRT) {
    const re = new RegExp(`捷運\\s*${st}(?:捷運)?站?|${st}\\s*捷運站|${st}站`, "g");
    for (const m of s.matchAll(re)) if (!(st === "市政府" && !/捷運|站/.test(m[0])) && !(st.length <= 2 && !/捷運/.test(m[0]))) out.push({ name: `捷運${st}站`, pos: m.index, kind: 0 });
  }
  for (const [k, v] of Object.entries(TRA)) {
    const re = new RegExp(`(?:台鐵|臺鐵)?${k}(?:火)?車站|台鐵${k}站`, "g");
    for (const m of s.matchAll(re)) out.push({ name: v, pos: m.index, kind: 0 });
  }
  for (const [re, name] of PLACES) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of s.matchAll(g)) out.push({ name, pos: m.index, kind: name === "高鐵台中站" ? 0 : 1 });
  }
  // 同一處同時被兩個規則認到時，留下比較長、比較具體的（例如「捷運文心森林公園站」勝過「文心森林公園」）
  out.sort((a, b) => a.pos - b.pos || a.kind - b.kind || b.name.length - a.name.length);
  return out.filter((x, i, a) => !a.slice(0, i).some((y) => y.pos === x.pos || (x.name.length < y.name.length && y.name.includes(x.name) && Math.abs(y.pos - x.pos) < 6)));
}

// ---------- 社區、地標、優點 ----------
// 物件標題與「位置」：有社區名稱用社區名稱；沒有就用最近的地標／交通站點；再沒有就用物件優點。
// 位置最多寫到行政區，不寫路名、門牌。
const ROAD = /[路街巷弄]|大道(?![^\s]*(?:社區|大樓))/;
const BAD_NAME = /戶|電梯|[一二兩三四五六七八九十\d]梯|[左右]手?邊|[左右]轉|樓梯|大門|進門|進去|出來|上樓|上去|走進|正對|面對|對面|裡面|那間|那扇|[共整]\s*\d*\s*間|^無|^沒有|^待確|^-$|^不?詳|門牌|鑰匙|密碼|頂加|分租|夾層|套房|雅房|透天|樓中樓|採光|開窗|陽台|^近|^\d|號$|(?<!大)樓$|號\d|^[A-Za-z]$|屋主|房東|代管|同業|帶看|有賴|照片|電話|^[A-Za-z一二三四五六七八九十\d]?[室房]$|[A-Z]室$|^(?:一層|共|左右|每層)[\d一二兩三四五六七八九十]+間|整棟|自租下|自住下|不確定|旁邊|^走到|情侶|上來|第[一二三\d]間|裝修|還在|^店面|^[\u4e00-\u9fa5]{0,2}間$/;
const STRIP = (s) => s.replace(/[（(【\[].*$/, "").replace(/^[\s:：、,，.。-]+|[\s:：、,，.。\-~]+$/g, "").trim();

export function communityOf(text, fields = {}) {
  const lines = String(text).split("\n");
  const cands = [];
  for (const l of lines) {
    const m = l.match(/^\s*(?:房號|社區名稱|社區|案名|建案)\s*[:：]\s*(.*)$/);
    if (!m) continue;
    const raw = m[1].trim();
    cands.push(raw.replace(/[（(].*$/, ""));
    for (const p of raw.matchAll(/[（(]([^（()）]*)[)）]?/g)) cands.push(p[1]);
  }
  for (let c of cands) {
    c = STRIP(c)
      .replace(/[\/\s]*[A-Za-z0-9一二三四五六七八九十]{1,3}\s*棟.*$/, "")   // 富旺心海城/A棟
      .replace(/\s*[\/,，、]?\s*\d+\s*(?:F|樓|層).*$/i, "")              // 荷蘭村4樓
      .replace(/\s+[A-Za-z]?\d+[A-Za-z]?\d*(?:[-~][\dA-Za-z]+)?$/, "")     // 櫻花大櫻國2 6D2
      .replace(/\s*[甲乙丙丁戊己]\s*[梯座]$/, "").replace(/\s*\/\s*[\dA-Za-z\-]+$/, "")
      .replace(/\s+\d+\s*室$|\s+[\d、,，]+$|\s+[A-Za-z]$/, "")                 // 梅川鴻運金 801室、日生國強 201、301、興大優景 D
      .replace(/([\u4e00-\u9fa5])\d+[A-Za-z](?:-\d+)?$|([\u4e00-\u9fa5])\d+-\d+$/, "$1$2") // 恆詠4B、文清苑1C、大都會別墅社區7-2
      .replace(/[\/,，、\s]+$/, "").trim();
    if (!c || BAD_NAME.test(c)) continue;
    if (/^[\dA-Za-z\s,、\-~#.]+$/.test(c) && !/[A-Za-z]{3,}/.test(c)) continue;   // 401、3B、11F-4
    if (ROAD.test(c) && /\d/.test(c)) continue;                                  // 像地址
    if (/[一-龥]/.test(c) && c.replace(/[^一-龥A-Za-z]/g, "").length < 2) continue;
    return c;
  }
  return "";
}

export function landmarkOf(text, fields = {}) {
  const t = norm(String(text));
  // 1) 「鄰近交通」那一行寫的就是最近的站點
  const tr = t.match(/^\s*(?:鄰近交通|交通)[^:：\n]*[:：]\s*(.+)$/m);
  if (tr) { const m = matchLandmarks(tr[1]); if (m.length) return m[0].name; }
  // 2) 其他行（「近」清單、生活機能），捷運／火車站優先，再來是最先列出的地標
  const body = t.split("\n").filter((l) => !/^\s*(?:⚠️|開發|帶看|地址|房號|租金|注意事項)/.test(l)).join("\n");
  const local = { 第二市場: /中區|西區|北區/, 建國市場: /東區|南區|中區/, 一心市場: /北區/, 向上市場: /西區|南屯區/, 南屯市場: /南屯區/, 水湳市場: /北屯區|西屯區|北區/ };
  const m = matchLandmarks(body).filter((x) => !local[x.name] || local[x.name].test(fields.district || ""));
  if (!m.length) return "";
  return (m.find((x) => x.kind === 0) || m[0]).name;
}

// 物件優點：從記事的優點清單裡挑最吸引人的一個（依下面順序），找不到才用整理好的特色標籤
const PERKS = [
  [/全新裝潢|新裝潢|全新整修/, "全新裝潢"], [/首次出租|首租|首批入住|新成屋|全新交屋/, "首次出租"], [/寵物友善|可養?寵|可養?狗|寵物可/, "可養寵物"], [/可養?貓/, "可養貓"],
  [/景觀|視野/, "景觀戶"], [/邊間/, "邊間"], [/採光[佳好優]|採光通風|通風採光/, "採光佳"], [/樓中樓/, "樓中樓"], [/大陽台|雙陽台/, "大陽台"], [/(?:附|含|有)\s*(?:平面|機械|坡道)?車位|附車位/, "附車位"],
  [/拎包入住|家具齊全|傢俱齊全/, "家具齊全"], [/格局方正/, "格局方正"], [/可開伙|明火/, "可開伙"], [/獨洗曬|獨立洗曬|獨立陽台/, "獨立洗曬"], [/乾濕分離/, "乾濕分離"], [/包水電/, "包水電"]
];
export function perkOf(fields = {}, text = "") {
  const lines = norm(String(text)).split("\n").filter((l) => /[｜|]/.test(l) && !/^\s*(?:⚠️|開發|帶看)/.test(l)).join("\n");
  for (const [re, name] of PERKS) if (re.test(lines)) return name;
  const f = (fields.features || []).map((x) => String(x).trim()).filter((x) => x && x.length <= 8 && !ROAD.test(x));
  const order = ["可養寵物", "可養貓", "可養狗", "有車位", "可申請租補", "可入籍", "有電梯", "有陽台"];
  return f.sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99)[0] || "";
}

function kindOf(l, text) {
  const raw = (String(text).match(/建物型態[:：]\s*([^\n/／]*)/) || [])[1]?.trim() || "";
  const kind = !l.type || l.type === "整層住家" ? l.layout || l.type : l.type === "其他" ? raw || l.layout : l.type;
  return [l.building === "透天厝" && !/透天/.test(kind || "") ? "透天" : "", kind || ""].filter(Boolean).join(" ");
}

export function placeOf(text, fields = {}) {
  const community = communityOf(text, fields);
  const landmark = landmarkOf(text, fields);
  const city = (String(fields.address || "").match(/^(台中市|臺中市|[一-龥]{2}[市縣])/) || [])[1]?.replace("臺", "台") || fields.city || "台中市";
  const district = fields.district || "";
  const kind = kindOf(fields, text);
  let title;
  if (community) title = [community, kind].filter(Boolean).join(" ");
  else if (landmark) title = [`近${landmark}`, kind].filter(Boolean).join(" ");
  else title = [district, perkOf(fields, text), kind].filter(Boolean).join(" ");
  const location = [community, landmark && `近${landmark}`].filter(Boolean).join("・");
  return { title, location, community, landmark, city, district };
}

// ---------- 樓層 ----------
// 「總樓層」那一行常見寫法：5/12、1~4/4（整棟或多層）、2、3、5/5（房間分在幾層）、1/2、2/2、B1-4/4、3、4、5、6/5（6樓頂加）
// 回傳 floor（最低的那層，給篩選用）、totalFloors、floorText（多層時的文字，例如「1~4」「2、3、5」）、rooftop（頂樓加蓋）
const fl = (s) => (/^B/i.test(s) ? s.toUpperCase() : /^M$/i.test(s) ? "夾層" : /^R/i.test(s) ? "頂樓" : String(Number(s)));
const FLOOR_TOKEN = "(?:B?\\d+|M|RF?)";
export function floorInfo(text, fields = {}) {
  const t = String(text);
  const raw = (t.match(/^\s*(?:總樓層|樓層)[^:：\n]*[:：]\s*([^\n]*)/m) || [])[1] || "";
  const addr = (t.match(/^\s*地址[:：]\s*([^\n]*)/m) || [])[1] || "";
  const rooftopWord = /頂加|頂樓加蓋|加蓋/.test(raw + addr);
  if (/整棟/.test(raw)) { const tot = (raw.match(/\/\s*(\d+)/) || [])[1]; return { floorText: "整棟", ...(tot ? { totalFloors: Number(tot) } : {}) }; }
  let line = raw.replace(/[（(].*$/, "").replace(/總樓層|樓層|樓|層|(?<=\d)F|^F/gi, "").replace(/(?<=\d)F/gi, "").replace(/\s+/g, "").replace(/[～〜]/g, "~").replace(/[－—–]/g, "-").replace(/[，,．.＋+及和]/g, "、");
  let floors = [], range = null, total = "";
  const pairs = [...line.matchAll(new RegExp(`(${FLOOR_TOKEN})\\/(\\d+)`, "gi"))];
  if (pairs.length > 1) {            // 1/2、2/2、1/4~4/4
    floors = pairs.map((m) => fl(m[1]));
    total = pairs[pairs.length - 1][2];
    if (/~|-|至/.test(line.replace(/\d+\/\d+/g, "#").replace(/B#/gi, "#"))) range = [floors[0], floors[floors.length - 1]];
  } else {
    const [left, right = ""] = line.split("/");
    total = (right.match(/^\d+/) || [""])[0];
    const r = left.match(new RegExp(`^(${FLOOR_TOKEN})(?:~|-|至)(${FLOOR_TOKEN})$`, "i"));
    if (r) { range = [fl(r[1]), fl(r[2])]; floors = range; }
    else floors = left.split("、").filter((x) => new RegExp(`^${FLOOR_TOKEN}$`, "i").test(x)).map(fl);
    // 沒寫「/總樓層」：單一個數字分不出是樓層還是總樓層，不動；整棟透天寫 1~4 的，總樓層就是最高那層
    if (!line.includes("/")) {
      if (floors.length < 2) return {};
      if (range && fields.building === "透天厝" && /^\d+$/.test(range[1])) total = range[1];
    }
  }
  if (!floors.length) return {};
  if (floors.length === 1 && !/^\d+$|^B/.test(floors[0])) return { floorText: floors[0], ...(total ? { totalFloors: Number(total) } : {}), ...(floors[0] === "頂樓" ? { rooftop: true } : {}) };
  const nums = floors.map((x) => (/^B/.test(x) ? 0 : x === "夾層" ? 1 : x === "頂樓" ? Number(total || 0) + 1 : Number(x)));
  const top = Math.max(...nums), low = Math.min(...nums);
  const out = { floor: low || 1, totalFloors: total ? Number(total) : "" };
  if (range) out.floorText = range[1] === "夾層" ? `${range[0]}樓＋夾層` : `${range[0]}~${range[1]}`;
  else if (floors.length > 1) out.floorText = floors.join("、");
  if (rooftopWord || (out.totalFloors && top > out.totalFloors)) out.rooftop = true;
  return out;
}
