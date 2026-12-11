// PoB / PoB2 分享码解码
//
// 两代导出的编码一致：base64 → zlib(deflate) → XML。差异只在 XML 内容：
//   PoE1: <PathOfBuilding><Build className="Ranger" ascendClassName="Deadeye"/><Tree><Spec><Nodes><Node id="..."/></Nodes></Spec></Tree><Items><Item id="1">文本</Item>...
//   PoE2: 结构相同，根节点与部分字段名有变化（Build/PassiveSpec），装备文本直接放在 <Item> 元素正文里。
// 关键点：装备必须取元素**正文**（整段复制文本），只取 name 属性是拿不到词缀、定不了价的。

export function base64ToBytes(b64) {
  const s = String(b64).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const bin = typeof atob === "function" ? atob(s + pad) : Buffer.from(s + pad, "base64").toString("binary");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function inflate(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("当前环境不支持解压（需要较新的浏览器）");
  const tryFormat = async (fmt) => {
    const ds = new DecompressionStream(fmt);
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  };
  try { return await tryFormat("deflate"); }
  catch { return await tryFormat("deflate-raw"); }
}

const ENT = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
const decodeEnt = (s) => s.replace(/&(lt|gt|quot|#39|amp);/g, (m) => ENT[m]);

/** 从粘贴内容里识别出裸码：支持整段 URL、pobb.in 短链、带空白的长码 */
export function extractCode(input) {
  const raw = String(input || "").trim();
  if (!raw) return { kind: "empty" };
  const short = raw.match(/(?:pobb\.in|poe\.ninja\/pob)\/([A-Za-z0-9_-]{4,20})/);
  if (short) return { kind: "short", code: short[1] };
  const cleaned = raw.replace(/\s+/g, "");
  if (cleaned.length < 40) return { kind: "short", code: cleaned };
  if (!/^[A-Za-z0-9+/=_-]+$/.test(cleaned)) return { kind: "unknown" };
  return { kind: "full", code: cleaned };
}

/** 抓 <Items> 里每个 <Item> 的正文（含换行），这是定价的唯一依据 */
function extractItems(xml) {
  const items = [];
  const re = /<Item\b([^>]*)>([\s\S]*?)<\/Item>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1] || "";
    const idm = attrs.match(/\bid="([^"]*)"/);
    const text = decodeEnt(m[2]).replace(/\r\n/g, "\n").trim();
    if (text) items.push({ id: idm ? idm[1] : String(items.length + 1), text });
  }
  return items;
}

function attr(xml, tag, name) {
  const re = new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`, "i");
  const m = xml.match(re);
  return m ? decodeEnt(m[1]) : "";
}

function parseBuild(xml) {
  const game = /PathOfBuilding2|poe2|PoE2/i.test(xml.slice(0, 4000)) ? "poe2" : "poe1";

  const passives = [];
  const nodeRe = /<Node\b[^>]*\bid="(\d+)"[^>]*\/?>/g;
  let m;
  while ((m = nodeRe.exec(xml))) passives.push(m[1]);

  const skills = [];
  const skillRe = /<Skill\b[^>]*\b(enabled|label|mainActiveSkill)="?([^">]*)"?[^>]*>/g;
  while ((m = skillRe.exec(xml))) { if (m[2] && m[2] !== "true") skills.push(m[2]); }
  const gemRe = /<Gem\b[^>]*\bnameSpec="([^"]+)"/g;
  while ((m = gemRe.exec(xml))) skills.push(m[1]);

  const items = extractItems(xml);
  const ascendancy = attr(xml, "Build", "ascendClassName") || attr(xml, "Build", "ascendancy");

  return {
    game,
    format: game === "poe2" ? "PoB2 XML" : "PoB XML",
    title: attr(xml, "Build", "name") || attr(xml, "Stream", "title") || "",
    className: attr(xml, "Build", "className") || attr(xml, "Build", "class") || "",
    ascendancy: ascendancy ? ascendancy.split(",")[0].trim() : "",
    level: Number(attr(xml, "Build", "level")) || undefined,
    passives: [...new Set(passives)],
    skills: [...new Set(skills)],
    items
  };
}

/** 解码分享码 → 构筑（含每件装备的完整复制文本） */
export async function decodeBuild(code) {
  let bytes;
  try { bytes = base64ToBytes(code); } catch { return { ok: false, error: "分享码不是合法 base64" }; }
  if (bytes.length < 8) return { ok: false, error: "分享码太短，可能被截断" };

  let text;
  try { text = await inflate(bytes); }
  catch (e) { return { ok: false, error: "解压失败：" + (e?.message || e) }; }

  const head = text.trimStart().slice(0, 3);
  if (head.startsWith("{")) {
    try { return { ok: true, build: parseJson(JSON.parse(text)) }; }
    catch { return { ok: false, error: "JSON 构筑解析失败" }; }
  }
  if (!text.trimStart().startsWith("<")) {
    return { ok: false, error: `解压后不是 XML（首字符 ${text.trimStart().slice(0, 1) || "空"}）` };
  }
  try { return { ok: true, build: parseBuild(text) }; }
  catch (e) { return { ok: false, error: "解析构筑失败：" + (e?.message || e) }; }
}

/** PoB 另有一种 JSON 导出（PoB2 的 "Export → JSON"），字段位置不固定，做宽容读取 */
function parseJson(obj) {
  const b = obj.build || obj;
  const items = [];
  const rawItems = obj.items || b.items || [];
  if (Array.isArray(rawItems)) {
    rawItems.forEach((it, i) => {
      if (typeof it === "string") items.push({ id: String(i + 1), text: it });
      else if (it && typeof it === "object") {
        const text = it.text || it.raw || it.itemText || (it.name ? `${it.rarity || "Rare"}\n${it.name}\n${it.baseType || ""}` : "");
        if (text) items.push({ id: String(it.id ?? i + 1), text });
      }
    });
  }
  return {
    game: /poe2|pathofexile2/i.test(JSON.stringify(obj).slice(0, 2000)) ? "poe2" : "poe1",
    format: "PoB JSON",
    title: b.title || b.name || "",
    className: b.className || b.class || "",
    ascendancy: b.ascendancyName || b.ascendClassName || "",
    level: Number(b.level) || undefined,
    passives: (b.tree?.skills || b.passives || []).map(String),
    skills: (b.skills || []).map((s) => (typeof s === "string" ? s : s.name || s.skill || "")).filter(Boolean),
    items
  };
}
