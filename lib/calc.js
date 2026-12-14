// 精确计算 · 调用自建 PoB 计算服务（后端跑官方 Path of Building 内核）
//
// 返回的 stats 是 PoB 原生字段名，这里负责中文标签、分组和格式化。

const KEY = "pobcalc.api";

/** 服务地址：留空 = 与前端同源（反向代理到 /calc 时最省事） */
export function apiBase() {
  return (localStorage.getItem(KEY) || "").replace(/\/+$/, "");
}

export function setApiBase(v) {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (s) localStorage.setItem(KEY, s);
  else localStorage.removeItem(KEY);
}

export const GROUPS = [
  {
    title: "伤害",
    note: "由 PoB 内核按技能宝石、装备、天赋与配置逐项结算",
    keys: [
      ["TotalDPS", "总 DPS", "dps"],
      ["CombinedDPS", "组合 DPS（含持续/召唤）", "dps"],
      ["FullDPS", "全量 DPS（含全部技能组）", "dps0"],
      ["AverageHit", "平均命中伤害", "dps"],
      ["Speed", "施放 / 攻击频率", "rate"],
      ["CritChance", "暴击率", "pct"],
      ["CritMultiplier", "暴击伤害倍率", "mult"],
      ["HitChance", "命中率", "pct"],
      ["Accuracy", "命中值", "int"],
      ["Duration", "技能持续时间", "sec"],
      ["AreaOfEffectRadiusMetres", "范围半径", "m"],
      ["ManaCost", "技能耗蓝", "int"]
    ]
  },
  {
    title: "生命与防御",
    keys: [
      ["Life", "生命", "int"],
      ["LifeUnreserved", "未保留生命", "int"],
      ["EnergyShield", "能量护盾", "int"],
      ["Ward", "守护（Ward）", "int"],
      ["Mana", "法力", "int"],
      ["ManaUnreserved", "未保留法力", "int"],
      ["Armour", "护甲", "int"],
      ["Evasion", "闪避", "int"],
      ["BlockChance", "格挡率", "pct"],
      ["SpellBlockChance", "法术格挡率", "pct"],
      ["SpellSuppressionChance", "法术压制率", "pct"],
      ["TotalEHP", "有效生命 EHP", "int"]
    ]
  },
  {
    title: "最大可承受单次伤害",
    note: "按当前护甲、抗性、护盾与减伤结算，越高越抗揍",
    keys: [
      ["PhysicalMaximumHitTaken", "物理", "int"],
      ["FireMaximumHitTaken", "火焰", "int"],
      ["ColdMaximumHitTaken", "冰霜", "int"],
      ["LightningMaximumHitTaken", "闪电", "int"],
      ["ChaosMaximumHitTaken", "混沌", "int"]
    ]
  },
  {
    title: "抗性",
    note: "上限默认 75%，括号内为超出上限的部分",
    keys: [
      ["FireResist", "火焰抗性", "res"],
      ["ColdResist", "冰霜抗性", "res"],
      ["LightningResist", "闪电抗性", "res"],
      ["ChaosResist", "混沌抗性", "res"]
    ]
  },
  {
    title: "属性",
    keys: [
      ["Str", "力量", "int"],
      ["Dex", "敏捷", "int"],
      ["Int", "智慧", "int"]
    ]
  },
  {
    title: "其他",
    keys: [
      ["MovementSpeedMod", "移动速度", "move"],
      ["WarcrySpeed", "战吼速度", "rate"]
    ]
  }
];

export function fmt(kind, v) {
  if (!Number.isFinite(v)) return "—";
  switch (kind) {
    case "dps0": return v > 0 ? (v >= 1000 ? Math.round(v).toLocaleString("zh-CN") : v.toFixed(1)) : "—";
    case "pct": return v.toFixed(1).replace(/\.0$/, "") + "%";
    case "res": return `${Math.round(v)}%${v > 75 ? `（+${Math.round(v - 75)}）` : ""}`;
    case "dps": return v >= 1000 ? Math.round(v).toLocaleString("zh-CN") : v.toFixed(1);
    case "rate": return v.toFixed(2) + " 次/秒";
    case "mult": return v.toFixed(2) + "×";
    case "sec": return v.toFixed(2) + " 秒";
    case "m": return v.toFixed(1) + " 米";
    case "move": return "+" + Math.round((v - 1) * 100) + "%";
    case "int":
    default: return Math.round(v).toLocaleString("zh-CN");
  }
}

/** 把 stats 摊平成可渲染的卡片数据，跳过服务端没返回的字段 */
export function buildPanels(stats) {
  return GROUPS.map((g) => ({
    title: g.title,
    note: g.note || "",
    rows: g.keys
      .filter(([k]) => Number.isFinite(stats[k]))
      .map(([k, label, kind]) => ({ key: k, label, value: fmt(kind, stats[k]), raw: stats[k] }))
  })).filter((g) => g.rows.length);
}

export async function calcBuild(code, { game = "poe1", timeout = 180000 } = {}) {
  const base = apiBase();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${base}/calc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, game }),
      signal: ctrl.signal
    });
    const ct = res.headers.get("content-type") || "";
    const text = await res.text();
    if (!ct.includes("application/json")) {
      throw new Error((res.status === 404 || res.status === 405)
        ? "本站是静态托管，没有计算后端：点「服务设置」填自建服务地址"
        : `计算服务异常（HTTP ${res.status}）`);
    }
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`服务返回内容无法解析（HTTP ${res.status}）`); }
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("计算超时，构筑过大或服务未响应");
    if (e instanceof TypeError) throw new Error("连不上计算服务，检查「服务地址」或后端是否在跑");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function health() {
  const base = apiBase();
  const res = await fetch(`${base}/health`, { method: "GET" });
  return res.json();
}
