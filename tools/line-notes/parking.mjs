// 記事裡「停車位」那一行 → 網站的車位類型（parking）和另租月費（parkingFee）。
//   停車位：有，平車B1-105（2000/月）          → 平面式，另租 2000
//   停車位：有, 平面亨位5號 (另計一個日3500…)    → 平面式，另租 3500（「亨」是辨識錯的「車」，「日」是「月」）
//   停車位：有，平車B2-314                    → 平面式，含在租金內
//   停車位：無，附近有月租停車場（2800/月）     → 沒有車位（附近停車場不算）
// 記事是從截圖辨識出來的文字，常有錯字（平亨、機梳、機柱、2000/邊、2000/有日…），這裡一併認得。
// 回傳 null＝看不出來，交給原本的判斷。

const LINE = /^\S{0,2}車位\s*[:：]\s*(.*)$|^停車\S{0,2}\s*[:：]\s*(.*)$/;

function lineOf(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LINE);
    if (!m) continue;
    const first = (m[1] ?? m[2] ?? "").replace(/\s+/g, " ").trim();
    // 下一行沒有「欄位：」就是同一行被截圖斷開
    const next = lines[i + 1] && !/[:：]/.test(lines[i + 1]) ? lines[i + 1].replace(/\s+/g, " ").trim() : "";
    return { first, all: next ? `${first} ${next}` : first };
  }
  return null;
}

function typeOf(s) {
  if (/平移/.test(s)) return "機械式平移";
  if (/機[械梳柱框]?\S{0,2}上|上層/.test(s)) return "機械式上層";
  if (/機[械梳柱框]?\S{0,2}下|下層/.test(s)) return "機械式下層";
  if (/機[械梳柱框]\S{0,2}中(?![庭心])|中層/.test(s)) return "機械式中層";   // 「機械中」＝機械式中層
  if (/平[車面聞齊較轉凍烹還訓劑硬擊章]|平\s*B\d/.test(s)) return "平面式";
  return "";
}

export function parkingOf(text) {
  const got = lineOf(text);
  if (got == null) return null;
  // 辨識錯字：亨／証＝車
  const fix = (s) => s.replace(/[亨証]/g, "車");
  const v = fix(got.all);
  if (/^(?:無|沒有|不提供|没有)/.test(v)) return { parking: "", parkingFee: "" };
  if (/^(?:待確|符確|待矽)/.test(v) && !/平車|平面|機[械梳柱框]/.test(v)) return null;
  // 機車位（機車、機訓、機劑、機古、機轉）不算汽車車位；機械車位常被辨識成 機梳、機柱、機框
  const carOnly = (s) => s.replace(/上下/g, "").replace(/機(?:車|訓|劑|古|轉|街)\S*?(?=[\s,，、;；/)]|機[上下械梳柱框]|平|$)/g, " ");
  const car = carOnly(v);
  // 類型先看第一行，看不出來才看接下去那行（下一行常是別的價目）
  let parking = typeOf(carOnly(fix(got.first))) || typeOf(car);
  if (!parking) {
    // 沒寫類型時（kaze 確認的規則）：
    //   機械車位沒寫上層／下層 → 看不出來（列給 kaze 補）
    //   地下室有編號（B2-153）、地下車庫、汽車停一樓且另租 → 平面式
    //   門口／一樓／庭院／樓下可停、或只有機車位 → 不算車位
    const fee = /另計|另租|\d{3,}\s*\/|[@$＄]/.test(car);
    if (/機/.test(car)) return null;   // 機械車位（或認不出的「機…」）沒寫上下層
    const head = v.replace(/^(?:有|附)?[\s,，;；、。]*/, "");
    if ((/^機(?:車|訓|劑|古|轉|街)/.test(head) || (/機(?:車|訓|劑|古|轉|街)/.test(v) && !/B\s*\d|地下/i.test(car))) && !/汽車|車位|平|另計|另租|\d{3,}\s*[\/元]/.test(car)) return { parking: "", parkingFee: "" };   // 只有機車位
    if (/B\s*\d|地下/i.test(car) || (/汽車/.test(car) && /[一1]樓/.test(car) && fee)) parking = "平面式";
    else if (/門口|[一1]樓|庭院|室外|樓下|空地/.test(car) && !fee) return { parking: "", parkingFee: "" };
    else return null;
  }
  // 月費：另計／另租／@／$／每個月 + 金額，或 金額 + /月（月常被辨識成 邊、日、自、覓）
  const noId = car.replace(/B\d+\s*[-.]?\s*[A-Z]?\d+[A-Z]?|\d+\s*號|\d+\s*樓|[\[(]\s*\d+\s*\)/gi, " ");
  if (/含車位|車位含|含在租金|租金含/.test(noId)) return { parking, parkingFee: "" };
  const m = noId.match(/(?:另計|另租|另外|月租|不租|租金\s*[+＋]|[@$＄#+＋]|每)\D{0,4}?(\d[\d,]{2,})/) || noId.match(/(\d[\d,]{2,})\s*元?\s*(?:\/|每|另計|一個)/);
  const fee = m ? Number(m[1].replace(/,/g, "")) : 0;
  return { parking, parkingFee: fee >= 300 && fee <= 20000 ? fee : "" };
}
