// 記事裡「附加設備」那一行 → 網站的設備清單（照 591 的附加設備項目）。
//   全勾                      ＝ 591 的設備全都有
//   全勾，除網路、第四台       ＝ 除了網路和第四台，其他都有
//   只勾冷氣、熱水器           ＝ 只有寫出來的那幾樣
//   無／什麼都沒有             ＝ 沒有
// 記事是從截圖辨識出來的文字，常有錯字（全色、綱路、佃路、天然互其、府水器、衣樞、點枯＝桌椅、闊發＝沙發、第4台…），這裡一併認得。

export const EQUIPMENT_591 = ["冰箱", "洗衣機", "電視", "冷氣", "熱水器", "床", "衣櫃", "第四台", "網路", "天然瓦斯", "沙發", "桌椅"];

const ITEM = [
  ["冰箱", /冰|箱/],
  ["洗衣機", /洗/],
  ["電視", /視/],
  ["冷氣", /冷/],
  ["熱水器", /水器|熱水/],
  ["床", /床/],
  ["衣櫃", /衣(?!機)|櫃|櫥|樞/],
  ["第四台", /四|第\s*4\s*台/],
  ["網路", /[網綱綑納負佃個][路絡]|網|wi-?fi/i],
  ["天然瓦斯", /[天太大表長][然狂鑽估]|[瓦互][斯其基節期]|瓦斯/],
  ["沙發", /沙|闊發/],
  ["桌椅", /桌|椅|[提困]\S?[枯棒榜襟枚]|[點泉上]\S?[枯析橋]|[裕夷]子/],
];

const LINE = /^\S{0,2}[供加]設備\s*[:：]?\s*(.*)$/;

function itemsIn(s) {
  return EQUIPMENT_591.filter((name) => ITEM.find(([n]) => n === name)[1].test(s));
}

// 回傳設備清單；記事裡沒有「附加設備」這行、或寫的是待確認／看不懂，就回傳 null（交給原本的判斷）
export function equipmentOf(text) {
  const line = String(text || "").split(/\r?\n/).map((l) => l.trim()).map((l) => l.match(LINE)).find(Boolean);
  if (!line) return null;
  const v = line[1].replace(/\s+/g, " ").replace(/^[(（_\s]+/, "").trim();
  if (!v || /待|符確|確認/.test(v) && !/全|只/.test(v)) return null;
  if (/^(?:無|沒有|皆無|都沒有|什麼都沒有|空屋)/.test(v)) return [];
  // 全勾（辨識常變成 全色、全名、全包），可能前面還有「一樓」
  const all = v.match(/^(?:\S{0,3}樓)?全(?![空無沒没新不])[^\s除(（,，]?/);
  if (all) {
    const rest = v.slice(all[0].length);
    // 「除」被辨識漏掉時（全勾 (沙發、天然瓦斯)），後面列的也當成「沒有」的
    // 但列出來的有冷氣，多半是「只勾」被辨識錯，當成只有這幾樣
    const hasExcept = /除|不含|沒有/.test(rest);
    if (!hasExcept && itemsIn(rest).includes("冷氣")) return itemsIn(rest);
    const except = hasExcept ? rest.split(/除了?|不含|沒有/).slice(1).join(" ") : rest;
    const gone = new Set(itemsIn(except));
    return EQUIPMENT_591.filter((n) => !gone.has(n));
  }
  // 只勾（辨識常變成 只色、只名、只鋁）或直接列出
  const listed = v.replace(/^(?:全不\S?)?[我]?只\S?/, "");
  if (/米$|^\d/.test(listed)) return null;     // 「12米」這種是別的欄位跑進來
  const got = itemsIn(listed);
  return got.length ? got : null;
}
