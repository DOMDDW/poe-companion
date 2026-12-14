// 流放配装台 · 主逻辑
// 三块：构筑导入与 BD 总价、天赋树（PoE1/PoE2）、设置与构筑库

import { decodeBuild, extractCode } from "./lib/pob.js";
import { priceItem, quickParse, RARITY_LABEL } from "./lib/price.js";
import { buildBaseIndex } from "./lib/item-parser.js";
import {
  GAME_LIST, loadTree, nodePosition, startNodeFor, validateAllocation,
  summarize, allowedFor, gameInfo
} from "./lib/tree.js";
import {
  loadSettings, saveSettings, marketEnabled, proxyBase, loadMarket,
  getCurrency, freshness
} from "./lib/market.js";
import { store, exportAll, importAll } from "./lib/store.js";
import { calcBuild, health, buildPanels, apiBase, setApiBase } from "./lib/calc.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("zh-CN") : "—");

let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------------- 全局状态 ----------------
let game = loadSettings().game || "poe1";
let basesJson = null;
let market = null;              // 行情视图（未配代理时为 null）
let currentBuild = null;        // 导入/新建的构筑
let rows = [];                  // 装备行：{ id, text, quick, chaos, source, note, override }
const LAST_KEY = "pobcalc.last";
let lastCode = "";              // 最近一次导入的原始分享码，供「精确计算」复用
try { lastCode = localStorage.getItem(LAST_KEY) || ""; } catch {}

// ---------------- 启动 ----------------
async function boot() {
  bindTabs();
  bindGameSwitch();
  bindBuild();
  bindTree();
  bindCalc();
  bindMore();

  market = await loadMarket(game);
  if (market) renderProxyStatus("已连接行情");

  try {
    basesJson = await (await fetch("./data/bases.json")).json();
    buildBaseIndex(basesJson);
  } catch { basesJson = null; }

  await ensureTree();
  renderBuildList();
  renderProxyStatus();
  $("#import-status").textContent = market
    ? "已接入行情，导入构筑会自动取暗金价。"
    : "未配置行情代理：暗金价会显示为离线估算，稀有装请手动填价。";
}
// 注意：boot 必须放在文件末尾调用——它内部会用到下方的 canvas / tree 等 const，
// 提前调用会命中 TDZ（Cannot access 'canvas' before initialization）。

// ---------------- 标签 / 游戏切换 ----------------
function bindTabs() {
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + b.dataset.view));
    if (b.dataset.view === "tree") requestAnimationFrame(() => fitTree());
  }));
}

function bindGameSwitch() {
  const paint = () => document.querySelectorAll(".game").forEach((b) => b.classList.toggle("active", b.dataset.game === game));
  paint();
  document.querySelectorAll(".game").forEach((b) => b.addEventListener("click", async () => {
    if (b.dataset.game === game) return;
    game = b.dataset.game;
    saveSettings({ game });
    paint();
    market = await loadMarket(game);
    syncTreeWithGame();
    if (currentBuild) toast("游戏已切换，构筑需重新导入");
    setImportStatus(`${gameInfo(game).label} · 天赋树 ${gameInfo(game).version}`);
  }));
}

const setImportStatus = (t) => { $("#import-status").textContent = t || ""; };

// ---------------- 构筑导入 + BD 总价 ----------------
function bindBuild() {
  $("#btn-import").onclick = doImport;
  $("#btn-new").onclick = () => {
    currentBuild = { game, title: "新建构筑", className: "", level: 0, passives: [], skills: [], items: [], format: "手动" };
    rows = [];
    showBuild();
    syncTreeWithGame();
    toast("已清空，可逐件添加装备");
  };
  $("#btn-sample").onclick = () => {
    $("#pob-input").value = SAMPLE_XML.replace(/\s+/g, " ").trim();
    toast("已填入示例说明，真实使用请粘贴 PoB 码");
  };
  $("#btn-reprice").onclick = () => { priceAll({ force: true }); };
  $("#btn-copy-json").onclick = copyList;
  $("#btn-goto-calc").onclick = () => {
    document.querySelector('.tab[data-view="calc"]').click();
    if (lastCode) { $("#calc-input").value = lastCode; runCalc(lastCode); }
    else toast("先导入一份构筑");
  };
  $("#btn-save").onclick = saveBuild;
  $("#btn-export").onclick = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    download(exportAll(), `流放配装备份-${stamp}.json`);
  };
  $("#btn-import-file").onclick = () => $("#file-import").click();
  $("#file-import").onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = importAll(await f.text(), { merge: true, withSettings: false });
    e.target.value = "";
    toast(r.ok ? `已导入 ${r.counts.builds} 个构筑` : "导入失败：" + r.error);
    renderBuildList();
  };
}

const SAMPLE_XML = "示例：把 PoB「导出 → 分享码」得到的整段长码粘进来即可（以 eNq / eJx 开头的那种），PoE2 用 PoB2 导出的码同样支持。";

async function doImport() {
  const picked = extractCode($("#pob-input").value);
  if (picked.kind === "empty") { toast("请先粘贴分享码"); return; }
  if (picked.kind === "unknown") { toast("识别不了这段内容，请粘贴 PoB 完整分享码"); return; }
  if (picked.kind === "short") {
    setImportStatus("短码（pobb.in）需要联网换取完整码，浏览器直连会被跳域拦；请改用 PoB 里的「分享码」完整长码。");
    return;
  }

  setImportStatus("正在解码…");
  const r = await decodeBuild(picked.code);
  if (!r.ok) { setImportStatus("导入失败：" + r.error); toast("导入失败"); return; }

  currentBuild = r.build;
  lastCode = picked.code;
  try { localStorage.setItem(LAST_KEY, lastCode); } catch {}
  if (r.build.game && r.build.game !== game) {
    game = r.build.game;
    saveSettings({ game });
    document.querySelectorAll(".game").forEach((b) => b.classList.toggle("active", b.dataset.game === game));
    await syncTreeWithGame();
  }
  rows = (r.build.items || []).map((it) => ({ id: it.id, text: it.text, quick: quickParse(it.text), chaos: null, source: "待估价", note: "", override: null }));
  showBuild();
  syncTreeWithGame(r.build.passives);
  await priceAll();
  setImportStatus(`已导入 ${r.build.format}：${rows.length} 件装备、${(r.build.passives || []).length} 个天赋点`);
  toast("构筑已导入");
}

function showBuild() {
  $("#build-card").hidden = false;
  $("#build-title").textContent = currentBuild?.title || "未命名构筑";
  const meta = [
    gameInfo(game).label,
    currentBuild?.className || "未指定职业",
    currentBuild?.ascendancy || "",
    currentBuild?.level ? currentBuild.level + " 级" : "",
    currentBuild?.format || ""
  ].filter(Boolean).join(" · ");
  $("#build-meta").textContent = meta;

  const skills = currentBuild?.skills || [];
  $("#skill-card").hidden = !skills.length;
  $("#skill-list").innerHTML = skills.slice(0, 40).map((s) => `<span class="chip">${esc(s)}</span>`).join("");

  renderRows();
  recalcTotal();
}

function renderRows() {
  const box = $("#item-list");
  if (!rows.length) { box.innerHTML = `<div class="hint">这个构筑里没有装备文本（PoB 只导出已填写的部位）。</div>`; return; }
  box.innerHTML = rows.map((r, i) => {
    const q = r.quick || {};
    const price = Number.isFinite(r.override) ? r.override : r.chaos;
    const cls = ["item", q.rarity === "unique" ? "unique" : "", price == null ? "missing" : ""].filter(Boolean).join(" ");
    return `<div class="${cls}" data-i="${i}">
      <div>
        <div class="nm">${esc(q.name || "（未识别名称）")}</div>
        <div class="sub">${esc(RARITY_LABEL[q.rarity] || "未知")} · ${esc(q.baseType || q.itemClass || "—")}${q.ilvl ? " · iLvl " + q.ilvl : ""}</div>
      </div>
      <div class="price">
        <input inputmode="decimal" data-price="${i}" value="${price == null ? "" : Math.round(price)}" placeholder="价格">
        <span class="unit">C</span>
      </div>
      <div class="src">${esc(r.source)}${r.note ? " · " + esc(r.note) : ""}</div>
    </div>`;
  }).join("");

  box.querySelectorAll("[data-price]").forEach((inp) => {
    inp.onchange = () => {
      const i = Number(inp.dataset.price);
      const v = inp.value.trim();
      rows[i].override = v === "" ? null : Math.max(0, Number(v) || 0);
      recalcTotal();
    };
  });
}

async function priceAll({ force = false } = {}) {
  if (!rows.length) { recalcTotal(); return; }
  if (force) market = await loadMarket(game, { force: true });

  // 第一步：先用本地口径兜一遍（稀有装词缀权重、无行情时的暗金估算）
  for (const r of rows) {
    const p = priceItem(r.text, { game, basesJson, market: null });
    r.chaos = p.chaos;
    r.source = p.source;
    r.note = p.note;
    r.unique = p.unique;
  }

  // 第二步：有代理就把暗金换成交易站真实挂单价（一次导入只打一趟）
  if (market) {
    const names = [...new Set(rows.filter((r) => r.unique && r.quick?.name).map((r) => r.quick.name))];
    if (names.length) {
      setImportStatus(`正在向交易站查价：${names.length} 件暗金…`);
      const px = await market.prices(names, { force });
      let hit = 0;
      for (const r of rows) {
        if (!r.unique || !r.quick?.name) continue;
        const p = px[r.quick.name];
        if (p && Number.isFinite(p.chaos)) {
          r.chaos = p.chaos;
          r.source = "交易站 · 混沌挂单中位价";
          r.note = `${p.sample} 条挂单 · ${p.low}–${p.high} C`;
          hit++;
        } else if (!Number.isFinite(r.chaos)) {
          r.source = p?.error ? "取价失败" : "交易站无在售";
          r.note = p?.error || "可手动填实际成交价";
        }
      }
      setImportStatus(`行情已更新：${hit}/${names.length} 件暗金取到挂单价 · ${freshness(market.updated)}`);
    }
  } else if (force) {
    toast("未配置代理，无法取实时行情");
  }

  const priced = rows.filter((r) => Number.isFinite(r.chaos)).length;
  renderRows();
  recalcTotal(priced);
}

function recalcTotal(pricedOverride) {
  const priced = Number.isFinite(pricedOverride)
    ? pricedOverride
    : rows.filter((r) => Number.isFinite(Number.isFinite(r.override) ? r.override : r.chaos)).length;
  const total = rows.reduce((sum, r) => {
    const v = Number.isFinite(r.override) ? r.override : r.chaos;
    return sum + (Number.isFinite(v) ? v : 0);
  }, 0);

  const divine = market?.currency?.divineInChaos;
  const divText = divine && total > 0 ? ` ≈ ${(total / divine).toFixed(1)} 神圣` : "";
  $("#build-total").textContent = priced ? num(total) + " 混沌" : "待定价";
  const missing = rows.length - priced;
  const parts = [];
  if (priced) parts.push(`${priced} 件已定价`);
  if (divine) parts.push(`换算 1 神圣 ≈ ${num(divine)} 混沌`);
  if (missing > 0) parts.push(`${missing} 件未定价，手动填入即计入总价`);
  if (market?.updated) parts.push(`行情 ${freshness(market.updated)}`);
  $("#build-total-note").textContent = [divText.trim(), ...parts].filter(Boolean).join(" · ");
}

async function copyList() {
  const lines = rows.map((r) => {
    const v = Number.isFinite(r.override) ? r.override : r.chaos;
    return `${r.quick?.name || "?"}\t${Number.isFinite(v) ? Math.round(v) : "—"}`;
  });
  const text = [`${currentBuild?.title || "构筑"}（${gameInfo(game).label}）`, ...lines, `合计\t${$("#build-total").textContent}`].join("\n");
  try { await navigator.clipboard.writeText(text); toast("清单已复制"); }
  catch { toast("浏览器不允许写剪贴板"); }
}

function saveBuild() {
  if (!currentBuild) { toast("先导入一个构筑"); return; }
  const title = prompt("构筑名", currentBuild.title || "未命名构筑");
  if (title == null) return;
  store.builds.save({
    ...currentBuild,
    title: title.trim() || currentBuild.title,
    game,
    rows: rows.map((r) => ({ name: r.quick?.name, chaos: Number.isFinite(r.override) ? r.override : r.chaos })),
    total: rows.reduce((s, r) => s + (Number.isFinite(r.override) ? r.override : (r.chaos || 0)), 0),
    savedAt: Date.now()
  });
  renderBuildList();
  toast("已存到构筑库");
}

function renderBuildList() {
  const list = store.builds.all();
  const box = $("#build-list");
  if (!list.length) { box.innerHTML = `<div class="hint">还没有保存的构筑。</div>`; return; }
  box.innerHTML = list.map((b) => `<div class="item">
    <div><div class="nm">${esc(b.title || "未命名")}</div>
    <div class="sub">${esc(gameInfo(b.game || "poe1").label)} · ${esc(b.className || "—")} · ${(b.items || []).length || (b.rows || []).length} 件 · ${b.total ? num(b.total) + " 混沌" : "未定价"}</div></div>
    <div class="price"><button data-open="${esc(b.id)}">载入</button><button data-del="${esc(b.id)}">删</button></div>
  </div>`).join("");
  box.querySelectorAll("[data-open]").forEach((el) => el.onclick = () => loadSaved(el.dataset.open));
  box.querySelectorAll("[data-del]").forEach((el) => el.onclick = () => {
    if (confirm("删除这个构筑？")) { store.builds.remove(el.dataset.del); renderBuildList(); }
  });
}

async function loadSaved(id) {
  const b = store.builds.get(id);
  if (!b) return;
  game = b.game || "poe1";
  saveSettings({ game });
  document.querySelectorAll(".game").forEach((x) => x.classList.toggle("active", x.dataset.game === game));
  currentBuild = b;
  rows = (b.items || []).map((it) => ({ id: it.id, text: it.text || "", quick: quickParse(it.text || ""), chaos: null, source: "待估价" }));
  document.querySelector('.tab[data-view="build"]').click();
  showBuild();
  await syncTreeWithGame(b.passives || []);
  if (rows.length) await priceAll();
  toast("已载入：" + (b.title || "构筑"));
}

function download(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------- 天赋树 ----------------
const canvas = $("#tree-canvas");
const ctx = canvas.getContext("2d");
let tree = null, allocated = new Set(), startId = null;
let view = { scale: 0.05, x: 0, y: 0 };
let searchHits = new Set(), searchOn = false;
let currentAsc = "";

function bindTree() {
  $("#sel-class").onchange = (e) => { currentAsc = ""; fillAsc(); resetTree(); };
  $("#sel-asc").onchange = (e) => { currentAsc = e.target.value; resetTree(); };
  $("#btn-zin").onclick = () => { view.scale = Math.min(1.5, view.scale * 1.3); drawTree(); };
  $("#btn-zout").onclick = () => { view.scale = Math.max(0.02, view.scale / 1.3); drawTree(); };
  $("#btn-fit").onclick = fitTree;
  $("#btn-clear").onclick = () => { allocated = new Set(); if (startId) allocated.add(startId); updateTreeStats(); drawTree(); };
  $("#tree-search").oninput = onSearch;

  let pts = new Map(), panStart = null, pinch = null, moved = false;
  canvas.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    moved = false;
    if (pts.size === 1) panStart = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.scale }; panStart = null; }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      view.scale = Math.min(1.5, Math.max(0.02, pinch.s * (d / pinch.d)));
      moved = true; drawTree(); return;
    }
    if (panStart) {
      const dx = e.clientX - panStart.x, dy = e.clientY - panStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      view.x = panStart.vx + dx; view.y = panStart.vy + dy; drawTree();
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!moved && tree) onTap(e);
    panStart = null;
  });
  canvas.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); panStart = null; pinch = null; });
  window.addEventListener("resize", () => drawTree());
}

async function ensureTree(passives) {
  const info = gameInfo(game);
  $("#tree-hint").textContent = `加载 ${info.label} 天赋树 ${info.version}…`;
  try {
    tree = await loadTree(game);
    fillClassSelect();
    fillAsc();
    if (passives && passives.length) {
      allocated = new Set(passives.map(String));
      startId = smallestNodeId(allocated);
    } else {
      resetTree();
    }
    $("#tree-hint").textContent = `${info.label} ${info.version} · ${tree.stats.total} 节点`;
    fitTree();
    updateTreeStats();
  } catch (e) {
    $("#tree-hint").textContent = "天赋树加载失败：" + e.message;
  }
}

/** 导入的构筑没有起点标记：取最小的节点号当锚点，用户可点击换起点 */
function smallestNodeId(set) {
  const ids = [...set].filter((id) => tree.nodes.has(id)).map(Number).sort((a, b) => a - b);
  return ids.length ? String(ids[0]) : null;
}

async function syncTreeWithGame(passives) {
  allocated = new Set();
  startId = null;
  await ensureTree(passives);
}

function fillClassSelect() {
  const list = tree?.classes || [];
  $("#sel-class").innerHTML = list.map((c) => `<option value="${esc(c.name)}">${esc(CLASS_ZH[c.name] || c.name)}</option>`).join("");
}

function fillAsc() {
  const cls = tree?.classes.find((c) => c.name === $("#sel-class").value);
  const ascs = cls?.ascendancies || [];
  $("#sel-asc").innerHTML = `<option value="">不选升华</option>` + ascs.map((a) => `<option value="${esc(a.name)}">${esc(CLASS_ZH[a.name] || a.name)}</option>`).join("");
  currentAsc = "";
}

function resetTree() {
  if (!tree) return;
  allocated = new Set();
  startId = null;
  $("#tree-hint").textContent = "点击一个天赋点作为起点，再向外扩展";
  updateTreeStats();
  drawTree();
}

/** 真实节点范围：官方导出的 min_x/max_x 比实际节点大很多，直接用它会让树偏小偏下 */
function treeExtent() {
  if (tree._extent) return tree._extent;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n);
    if (!p) continue;
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  if (!Number.isFinite(x0)) return tree.bounds;
  const mx = (x1 - x0) * 0.06 + 400, my = (y1 - y0) * 0.06 + 400;
  tree._extent = { minX: x0 - mx, maxX: x1 + mx, minY: y0 - my, maxY: y1 + my };
  return tree._extent;
}

function fitTree() {
  if (!tree) return;
  const b = treeExtent();
  const cw = canvas.clientWidth || 320, ch = canvas.clientHeight || 400;
  view.scale = Math.min(cw / (b.maxX - b.minX), ch / (b.maxY - b.minY));
  view.x = cw / 2 - ((b.minX + b.maxX) / 2) * view.scale;
  view.y = ch / 2 + ((b.minY + b.maxY) / 2) * view.scale;
  drawTree();
}

const SX = (x) => x * view.scale + view.x;
const SY = (y) => -y * view.scale + view.y;

function drawTree() {
  if (!tree) return;
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) { canvas.width = cw * dpr; canvas.height = ch * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = "#0e0c0a"; ctx.fillRect(0, 0, cw, ch);

  const pad = 60, visible = [];
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n);
    if (!p) continue;
    const x = SX(p.x), y = SY(p.y);
    if (x < -pad || x > cw + pad || y < -pad || y > ch + pad) continue;
    visible.push({ n, x, y });
  }

  ctx.lineWidth = Math.max(1, 2 * view.scale);
  for (const { n, x, y } of visible) {
    for (const nb of tree.adj.get(n.id) || []) {
      if (nb < n.id) continue;
      const m = tree.nodes.get(nb); if (!m) continue;
      const p = nodePosition(tree, m); if (!p) continue;
      const on = allocated.has(n.id) && allocated.has(nb);
      ctx.strokeStyle = on ? "#c8a45c" : "rgba(200,180,150,.16)";
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(SX(p.x), SY(p.y)); ctx.stroke();
    }
  }

  for (const { n, x, y } of visible) {
    const r = (n.isKeystone ? 12 : n.isNotable ? 9 : 6.5) * Math.max(0.7, Math.min(2, view.scale * 12));
    const on = allocated.has(n.id);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
    ctx.fillStyle = n.id === startId ? "#8a6c33" : on ? "#e5c37a" : n.isKeystone ? "#4a3b22" : n.isNotable ? "#3b3226" : "#2c2620";
    ctx.fill();
    ctx.lineWidth = 1.4; ctx.strokeStyle = on ? "#f0d9a0" : "rgba(220,200,160,.32)"; ctx.stroke();
    if (on && n.id !== startId) { ctx.fillStyle = "#12100d"; ctx.beginPath(); ctx.arc(x, y, r * 0.34, 0, 7); ctx.fill(); }
    if (searchOn && searchHits.has(n.id)) {
      ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 7);
      ctx.strokeStyle = "#6ea8ff"; ctx.lineWidth = 2; ctx.stroke();
      if (searchHits.size <= 12) {
        ctx.fillStyle = "#dfe8f6"; ctx.font = "12px -apple-system,PingFang SC,sans-serif";
        ctx.fillText(n.name, x + r + 5, y + 4);
      }
    }
  }
}

function nearest(cx, cy, radius = 24) {
  let best = null, bd = radius * radius;
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n); if (!p) continue;
    const d = (SX(p.x) - cx) ** 2 + (SY(p.y) - cy) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

function onTap(e) {
  const rect = canvas.getBoundingClientRect();
  const node = nearest(e.clientX - rect.left, e.clientY - rect.top);
  if (!node) return;
  showNode(node);

  if (!startId) {
    startId = node.id;
    allocated = new Set([node.id]);
    $("#tree-hint").textContent = `起点：${node.name || node.id}`;
    updateTreeStats(); drawTree(); return;
  }
  if (allocated.has(node.id)) {
    if (node.id === startId) { toast("起点不能取消"); return; }
    const next = new Set(allocated); next.delete(node.id);
    const v = validateAllocation(tree, startId, [...next]);
    if (v.orphaned.length) { toast(`会断开 ${v.orphaned.length} 个点`); return; }
    allocated = next;
  } else {
    const ascSet = allowedFor(tree, currentAsc);
    if (ascSet && node.ascendancyName && !ascSet.has(node.id)) { toast("不在当前升华区"); return; }
    allocated.add(node.id);
    const v = validateAllocation(tree, startId, [...allocated]);
    if (v.orphaned.length) { allocated.delete(node.id); toast("与已点路径不连通"); drawTree(); return; }
  }
  updateTreeStats(); drawTree();
}

function showNode(n) {
  const tags = [n.isKeystone ? "核心天赋" : "", n.isNotable ? "重要天赋" : "", n.isJewelSocket ? "珠宝孔" : "", n.ascendancyName || ""].filter(Boolean);
  const stats = (n.stats || []).join("\n");
  $("#node-info").innerHTML = `<b>${esc(n.name || "节点 " + n.id)}</b>${tags.length ? ` <span style="color:var(--dim)">· ${esc(tags.join(" · "))}</span>` : ""}
    <div class="node-stats">${stats ? esc(stats) : "（无直接词条）"}</div>`;
}

function updateTreeStats() {
  $("#alloc-count").textContent = "已点 " + allocated.size;
  if (!tree) return;
  const s = summarize(tree, allocated);
  const t = s.tally;
  const v = startId ? validateAllocation(tree, startId, [...allocated]) : null;
  $("#tree-stats").innerHTML = [
    `点数 <b>${allocated.size}</b>`,
    `重要 <b>${t.notable}</b>`,
    `核心 <b>${t.keystone}</b>`,
    `珠宝孔 <b>${t.jewel}</b>`,
    `生命 <b>${t.life}</b>`,
    `护盾 <b>${t.es}</b>`,
    `力量 <b>${t.str}</b>`,
    `敏捷 <b>${t.dex}</b>`,
    `智慧 <b>${t.int}</b>`,
    v && v.orphaned.length ? `<span style="color:var(--warn)">不连通 ${v.orphaned.length}</span>` : ""
  ].filter(Boolean).join("");
}

// ---------------- 搜索（英文字典 + 中文映射） ----------------
const TERMS = [
  ["生命", "life"], ["魔力", "mana"], ["护盾", "energy shield|shield"], ["护甲", "armour|armor"],
  ["闪避", "evasion"], ["抗性", "resistance"], ["格挡", "block"], ["暴击", "critical"],
  ["法术", "spell"], ["攻击", "attack"], ["攻速", "attack speed"], ["施法", "cast speed"],
  ["召唤", "minion"], ["投射物", "projectile"], ["移动", "movement"], ["范围", "area"],
  ["火焰", "fire"], ["冰冷", "cold"], ["闪电", "lightning"], ["混沌", "chaos"],
  ["物理", "physical"], ["元素", "elemental"], ["眩晕", "stun"], ["力量", "strength"],
  ["敏捷", "dexterity"], ["智慧", "intelligence"], ["吸血", "leech"], ["图腾", "totem"],
  ["陷阱", "trap"], ["地雷", "mine"], ["光环", "aura"], ["持续伤害", "damage over time"]
];

function expand(q) {
  const raw = q.toLowerCase();
  if (!/[\u4e00-\u9fa5]/.test(raw)) return [raw];
  const hits = TERMS.filter(([zh]) => raw.includes(zh)).flatMap(([, en]) => en.split("|"));
  return hits.length ? [...new Set(hits)] : [raw];
}

function onSearch(e) {
  const q = e.target.value.trim();
  searchHits = new Set();
  searchOn = !!q;
  if (!tree || !q) { $("#tree-search-count").textContent = ""; drawTree(); return; }

  const terms = expand(q);
  for (const n of tree.nodes.values()) {
    const hay = (n.name + " " + n.stats.join(" ")).toLowerCase();
    if (terms.some((t) => t && hay.includes(t))) searchHits.add(n.id);
  }
  $("#tree-search-count").textContent = searchHits.size ? searchHits.size + " 个" : "无匹配";
  if (searchHits.size) {
    const first = tree.nodes.get([...searchHits][0]);
    const p = nodePosition(tree, first);
    if (p) {
      view.scale = Math.max(view.scale, 0.2);
      view.x = canvas.clientWidth / 2 - p.x * view.scale;
      view.y = canvas.clientHeight / 2 - p.y * view.scale;
      showNode(first);
    }
  }
  drawTree();
}

const CLASS_ZH = {
  Marauder: "蛮族斗士", Ranger: "游侠", Witch: "女巫", Duelist: "决斗者", Templar: "圣堂", Shadow: "暗影", Scion: "兽杰",
  Warrior: "战士", Huntress: "猎侣", Mercenary: "雇佣兵", Monk: "武僧", Sorceress: "巫师", Druid: "德鲁伊"
};

// ---------------- 设置 ----------------
function bindMore() {
  const s = loadSettings();
  $("#set-proxy").value = s.proxyBase || "";
  $("#set-league").value = s.league || "";

  $("#set-proxy").onchange = () => { saveSettings({ proxyBase: $("#set-proxy").value.trim() }); renderProxyStatus(); };
  $("#set-league").onchange = () => { saveSettings({ league: $("#set-league").value.trim() }); };

  $("#btn-test-proxy").onclick = async () => {
    saveSettings({ proxyBase: $("#set-proxy").value.trim(), league: $("#set-league").value.trim() });
    renderProxyStatus("正在连接…");
    try {
      const c = await getCurrency(game, { force: true });
      market = await loadMarket(game, { force: true });
      renderProxyStatus(`连接成功：${c.league} · 1 神圣 ≈ ${num(c.divineInChaos)} 混沌 · ${freshness(c.updated)}`);
      toast("代理可用");
    } catch (e) {
      market = null;
      renderProxyStatus("连接失败：" + e.message, true);
      toast("代理不可用");
    }
  };

  $("#btn-refresh").onclick = async () => {
    if (!marketEnabled()) { renderProxyStatus("先填代理端点。", true); return; }
    renderProxyStatus("刷新中…");
    market = await loadMarket(game, { force: true });
    renderProxyStatus(market ? `已刷新 · ${freshness(market.updated)}` : "刷新失败，仍用本地缓存/离线估算", !market);
    if (currentBuild) priceAll({ force: true });
  };
}

function renderProxyStatus(extra, isError) {
  const el = $("#proxy-status");
  if (!marketEnabled()) { el.textContent = "未配置代理：全部为离线估算。"; el.style.color = "var(--dim)"; return; }
  el.textContent = extra || (market ? `已配置：${proxyBase()}` : "已配置代理端点，尚未成功拉取行情。");
  el.style.color = isError ? "var(--err)" : "var(--dim)";
}

// ---------------- 精确计算（后端 PoB 内核） ----------------
function bindCalc() {
  $("#calc-api").value = apiBase();
  if (lastCode) $("#calc-input").value = lastCode;
  $("#btn-calc-settings").onclick = () => {
    const box = $("#calc-settings");
    box.hidden = !box.hidden;
    $("#calc-api").value = apiBase();
  };
  $("#btn-calc-save").onclick = () => {
    setApiBase($("#calc-api").value);
    $("#calc-test-status").textContent = apiBase() ? `已保存：${apiBase()}` : "已清空，使用同源 /calc";
  };
  $("#btn-calc-test").onclick = async () => {
    setApiBase($("#calc-api").value);
    const el = $("#calc-test-status");
    el.textContent = "连接中…";
    try {
      const h = await health();
      el.textContent = h.ok ? `连接正常 · 内核：${h.engine || "PoB"}` : "服务返回异常";
      el.style.color = h.ok ? "var(--ok)" : "var(--err)";
    } catch (e) {
      el.textContent = "连接失败：" + (e.message || e);
      el.style.color = "var(--err)";
    }
  };
  $("#btn-calc").onclick = () => runCalc($("#calc-input").value);
  $("#btn-calc-current").onclick = () => {
    if (!lastCode) { setCalcStatus("还没有导入过构筑，先粘分享码或去「构筑」页导入。", true); return; }
    $("#calc-input").value = lastCode;
    runCalc(lastCode);
  };
}

function setCalcStatus(msg, isError) {
  const el = $("#calc-status");
  el.textContent = msg;
  el.style.color = isError ? "var(--err)" : "var(--dim)";
}

async function runCalc(input) {
  const picked = extractCode(input);
  if (picked.kind === "empty") { setCalcStatus("先粘一份 PoB 分享码。", true); return; }
  if (picked.kind === "unknown") { setCalcStatus("识别不了这段内容，需要 PoB 完整分享码。", true); return; }
  if (picked.kind === "short") { setCalcStatus("短码（pobb.in）需服务端换码，先用 PoB 里的完整长码。", true); return; }
  const isPoe2 = game === "poe2";
  if (isPoe2) setCalcStatus("流放 2 走 PoB2 内核，首次计算要冷启动，约 15–30 秒。", false);

  const btn = $("#btn-calc");
  btn.disabled = true;
  const origin = $("#calc-status").textContent;
  setCalcStatus(isPoe2 ? "流放 2 内核预热中，最长约 30 秒…" : "正在让 PoB 内核结算…");
  $("#calc-result").hidden = false;
  $("#calc-panels").innerHTML = '<div class="card calc-card"><div class="calc-loading"><span class="spinner"></span>计算中，冷启动约 5 秒（流放 2 约 30 秒）</div></div>';
  $("#calc-title").textContent = "计算中…";
  $("#calc-meta").textContent = "";
  $("#calc-skill").textContent = "—";
  $("#calc-dps").textContent = "—";
  $("#calc-sub").innerHTML = "";

  try {
    const r = await calcBuild(picked.code, { game });
    renderCalc(r);
    setCalcStatus(`已完成 · ${new Date().toLocaleTimeString("zh-CN")}`, false);
    lastCode = picked.code;
    try { localStorage.setItem(LAST_KEY, lastCode); } catch {}
  } catch (e) {
    $("#calc-panels").innerHTML = `<div class="card calc-card"><div class="calc-err">计算失败：${esc(e.message || e)}</div></div>`;
    $("#calc-title").textContent = "计算失败";
    setCalcStatus("计算失败：" + (e.message || e), true);
    if (!origin) setCalcStatus("计算失败：" + (e.message || e), true);
  } finally {
    btn.disabled = false;
  }
}

const CLASS_CN = {
  Scion: "贵族", Marauder: "野蛮人", Ranger: "游侠", Witch: "女巫", Duelist: "决斗者",
  Templar: "圣堂武僧", Shadow: "暗影", Assassin: "刺客", Guardian: "守护者", Chieftain: "酋长",
  Berserker: "狂战士", Deadeye: "神射手", Pathfinder: "追猎者", Raider: "侠客", Occultist: "秘术家",
  Elementalist: "元素使", Necromancer: "死灵师", Slayer: "处刑者", Gladiator: "角斗士",
  Champion: "冠军", Inquisitor: "审判官", Hierophant: "圣宗", Trickster: "诡术师", Saboteur: "破坏者",
  Ascendant: "贵族升华", Juggernaut: "勇士"
};
const cnClass = (s) => (s ? CLASS_CN[s] || s : "");

function renderCalc(r) {
  const b = r.build || {};
  $("#calc-title").textContent = b.name || currentBuild?.title || "已导入构筑";
  $("#calc-meta").textContent = [
    cnClass(b.class),
    b.ascendancy && b.ascendancy !== "None" ? cnClass(b.ascendancy) : "",
    b.level ? b.level + " 级" : "",
    gameInfo(r.game || game).label
  ].filter(Boolean).join(" · ");
  $("#calc-skill").textContent = b.mainSkill || "主技能未识别";

  const s = r.stats || {};
  const dps = s.TotalDPS;
  $("#calc-dps").textContent = !Number.isFinite(dps) || dps <= 0
    ? "0"
    : dps >= 1000 ? Math.round(dps).toLocaleString("zh-CN") : dps.toFixed(1);

  const sub = [];
  if (Number.isFinite(s.Life)) sub.push(`<span>生命 <b>${Math.round(s.Life).toLocaleString("zh-CN")}</b></span>`);
  if (Number.isFinite(s.EnergyShield)) sub.push(`<span>护盾 <b>${Math.round(s.EnergyShield).toLocaleString("zh-CN")}</b></span>`);
  if (Number.isFinite(s.TotalEHP)) sub.push(`<span>EHP <b>${Math.round(s.TotalEHP).toLocaleString("zh-CN")}</b></span>`);
  if (Number.isFinite(s.CombinedDPS)) sub.push(`<span>组合 DPS <b>${s.CombinedDPS >= 1000 ? Math.round(s.CombinedDPS).toLocaleString("zh-CN") : s.CombinedDPS.toFixed(1)}</b></span>`);
  $("#calc-sub").innerHTML = sub.join("");

  const panels = buildPanels(s);
  $("#calc-panels").innerHTML = panels.map((g) => `
    <div class="card calc-card">
      <h4>${esc(g.title)}</h4>
      ${g.note ? `<p class="note">${esc(g.note)}</p>` : ""}
      <div class="calc-grid">
        ${g.rows.map((row) => `<div class="calc-item${["TotalDPS", "TotalEHP", "Life", "EnergyShield"].includes(row.key) ? " hot" : ""}">
          <span class="k">${esc(row.label)}</span>
          <span class="v">${esc(row.value)}</span>
        </div>`).join("")}
      </div>
    </div>`).join("");
}
// ---------------- 入口 ----------------
boot();
