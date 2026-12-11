// 天赋树引擎（PoE1 / PoE2 共用）
//
// 两代导出的差异：
//   1) groups：PoE1 是对象（id → 组），PoE2 是数组（下标即组 id）。
//   2) 邻接：PoE1 用 out / in 两个 id 数组，PoE2 用 connections: [{ id, orbit }]。
//   3) 角度：PoE2 的 constants.orbitAnglesByOrbit 直接给出每个轨道每个位置的角度；
//      PoE1 没有，按 90° 起点 + 360/skillsPerOrbit 推算。
// 其余（node 的 group/orbit/orbitIndex/stats/isKeystone）两边一致。

// 本地打包优先；仓库里若还没生成数据文件，回落到 CDN（两处都带 CORS，浏览器可直连）。
const GAMES = {
  poe1: {
    label: "流放之路 1", version: "3.30",
    tree: "./data/tree/poe1-3.30.json",
    cdn: "https://cdn.jsdelivr.net/gh/grindinggear/skilltree-export@3.30.0/data.json"
  },
  poe2: {
    label: "流放之路 2", version: "0.5",
    tree: "./data/tree/poe2-0.5.json",
    cdn: "https://cdn.jsdelivr.net/gh/PathOfBuildingCommunity/PathOfBuilding-PoE2@dev/src/TreeData/0_5/tree.json"
  }
};

export const GAME_LIST = Object.entries(GAMES).map(([id, g]) => ({ id, ...g }));
export const gameInfo = (id) => GAMES[id] || GAMES.poe1;

const cache = new Map();

export async function loadTree(game) {
  if (cache.has(game)) return cache.get(game);
  const g = gameInfo(game);

  let raw = null;
  try {
    const res = await fetch(g.tree);
    if (res.ok) raw = await res.json();
  } catch { /* 本地文件缺失，走 CDN */ }

  if (!raw && g.cdn) {
    const res = await fetch(g.cdn);
    if (!res.ok) throw new Error(`${g.label} 天赋树加载失败（本地缺失，CDN HTTP ${res.status}）`);
    raw = await res.json();
  }
  if (!raw) throw new Error(`${g.label} 天赋树数据不可用`);

  const tree = normalize(raw, g);
  cache.set(game, tree);
  return tree;
}

function groupTable(raw) {
  const map = new Map();
  const src = raw.groups || {};
  if (Array.isArray(src)) {
    src.forEach((g, i) => { if (g) map.set(String(i), g); });
  } else {
    for (const [id, g] of Object.entries(src)) map.set(String(id), g);
  }
  return map;
}

/**
 * 单节点坐标：组原点 + 极坐标。
 * 角度优先取 constants.orbitAnglesByOrbit（PoE2 官方给足），否则按 90° 基准推算。
 * 屏幕坐标 y 向下，故取 -sin。
 */
function placeNode(node, groups, constants) {
  const g = groups.get(String(node.group));
  if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) return null;
  const orbit = node.orbit ?? 0;
  if (!orbit) return { x: g.x, y: g.y };

  const radii = constants.orbitRadii || [];
  const r = radii[orbit];
  if (!Number.isFinite(r)) return null;

  let ang;
  const table = constants.orbitAnglesByOrbit?.[orbit];
  if (Array.isArray(table) && Number.isFinite(table[node.orbitIndex ?? 0])) {
    ang = table[node.orbitIndex ?? 0];
  } else {
    const per = (constants.skillsPerOrbit || [])[orbit];
    if (!Number.isFinite(per) || !per) return null;
    ang = ((90 - (360 / per) * (node.orbitIndex ?? 0)) * Math.PI) / 180;
  }
  return { x: g.x + r * Math.cos(ang), y: g.y - r * Math.sin(ang) };
}

function neighborsOf(n) {
  if (Array.isArray(n.out) || Array.isArray(n.in)) return [...(n.out || []), ...(n.in || [])].map(String);
  if (Array.isArray(n.connections)) return n.connections.map((c) => (typeof c === "object" ? String(c.id) : String(c)));
  return [];
}

function normalize(raw, meta) {
  const groups = groupTable(raw);
  const constants = raw.constants || {};
  const nodes = new Map();
  let dropped = 0, decorative = 0;

  for (const [id, n] of Object.entries(raw.nodes || {})) {
    if (n.isOnlyImage) { decorative++; continue; }        // 纯贴图占位节点（PoE2 有 300+）
    const gid = n.group ?? "";
    const g = groups.get(String(gid));
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) { dropped++; continue; }
    const node = {
      id: String(id),
      name: n.name || "",
      group: String(gid),
      orbit: n.orbit ?? 0,
      orbitIndex: n.orbitIndex ?? 0,
      stats: n.stats || [],
      isKeystone: !!n.isKeystone,
      isNotable: !!n.isNotable,
      isAscendancyStart: !!n.isAscendancyStart,
      isMasteryEffect: !!n.isMasteryEffect,
      isJewelSocket: !!n.isJewelSocket,
      isAttribute: !!n.isAttribute,
      isMultipleChoice: !!n.isMultipleChoiceOption,
      ascendancyName: n.ascendancyName || "",
      flavour: n.flavourText || "",
      nb: neighborsOf(n)
    };
    const pos = placeNode(node, groups, constants);
    if (!pos) { dropped++; continue; }
    node.pos = pos;
    nodes.set(node.id, node);
  }

  const adj = new Map();
  for (const node of nodes.values()) {
    adj.set(node.id, node.nb.filter((x) => x !== node.id && nodes.has(x)));
  }

  return {
    ...meta,
    nodes,
    adj,
    groups,
    constants,
    classes: raw.classes || [],
    bounds: {
      minX: raw.min_x ?? -20000, maxX: raw.max_x ?? 20000,
      minY: raw.min_y ?? -20000, maxY: raw.max_y ?? 20000
    },
    stats: { total: nodes.size, dropped, decorative }
  };
}

export function nodePosition(tree, node) {
  if (!node) return null;
  return node.pos || placeNode(node, tree.groups, tree.constants);
}

/** 职业起点：两代导出都没有可靠的「普通天赋起点」字段，交由用户点击设定；升华起点可精确给出 */
export function startNodeFor(tree, className, ascendancyName) {
  if (!ascendancyName) return null;
  const lc = String(ascendancyName).toLowerCase();
  const hits = [...tree.nodes.values()].filter((n) => n.isAscendancyStart && n.ascendancyName);
  const exact = hits.find((n) => n.ascendancyName === ascendancyName);
  if (exact) return exact.id;
  const fuzzy = hits.find((n) => lc.includes(n.ascendancyName.toLowerCase()));
  return fuzzy ? fuzzy.id : null;
}

/** 连通性校验：从起点出发能否到达全部已分配节点 */
export function validateAllocation(tree, startId, allocated) {
  const set = new Set(allocated.map(String));
  const seen = new Set();
  if (startId && tree.nodes.has(startId)) {
    const q = [startId];
    seen.add(startId);
    while (q.length) {
      const cur = q.shift();
      for (const nb of tree.adj.get(cur) || []) {
        if (!seen.has(nb) && (set.has(nb) || nb === startId)) { seen.add(nb); q.push(nb); }
      }
    }
  }
  return { reachable: seen, orphaned: [...set].filter((id) => !seen.has(id)) };
}

/** 粗粒度属性汇总，不做 PoB 级数值计算 */
export function summarize(tree, allocated) {
  const t = { str: 0, dex: 0, int: 0, allAttr: 0, life: 0, es: 0, mana: 0, res: 0, keystone: 0, jewel: 0, notable: 0, misc: 0 };
  const keystones = [];
  for (const id of allocated) {
    const n = tree.nodes.get(String(id));
    if (!n) continue;
    if (n.isKeystone) { t.keystone++; keystones.push(n.name); }
    if (n.isJewelSocket) t.jewel++;
    if (n.isNotable) t.notable++;
    if (!n.stats.length) { t.misc++; continue; }
    for (const s of n.stats) {
      let m;
      if ((m = s.match(/\+(\d+) to maximum Life/))) { t.life += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to maximum Energy Shield/))) { t.es += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to maximum Mana/))) { t.mana += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to Strength/))) { t.str += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to Dexterity/))) { t.dex += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to Intelligence/))) { t.int += +m[1]; continue; }
      if ((m = s.match(/\+(\d+) to all Attributes/))) { t.allAttr += +m[1]; continue; }
      if (/Resistan/.test(s)) { t.res++; continue; }
      t.misc++;
    }
  }
  return { tally: t, keystones };
}

/** 升华区过滤：选了升华就只允许该升华的节点（普通节点不受限由调用方判断） */
export function allowedFor(tree, ascendancyName) {
  if (!ascendancyName) return null;
  const set = new Set();
  for (const n of tree.nodes.values()) if (n.ascendancyName === ascendancyName) set.add(n.id);
  return set.size ? set : null;
}
