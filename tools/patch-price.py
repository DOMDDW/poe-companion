import sys

def patch_file(path, pairs):
    s = open(path, encoding="utf-8").read()
    changed = False
    for old, new in pairs:
        if old in s:
            s = s.replace(old, new, 1)
            changed = True
    if changed:
        open(path, "w", encoding="utf-8").write(s)
    return changed

APP_OLD = '''async function priceAll({ force = false } = {}) {
  if (!rows.length) { recalcTotal(); return; }
  if (force) market = await loadMarket(game, { force: true });
  if (force && !market) toast("未配置代理，无法取实时行情");

  let priced = 0;
  for (const r of rows) {
    const p = priceItem(r.text, { game, basesJson, market });
    r.chaos = p.chaos;
    r.source = p.source;
    r.note = p.note;
    r.unique = p.unique;
    if (Number.isFinite(p.chaos)) priced++;
  }
  renderRows();
  recalcTotal(priced);
}'''

APP_NEW = '''async function priceAll({ force = false } = {}) {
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
}'''

HTML_OLD_1 = '<p class="hint">官方交易站和 poe.ninja 都不允许浏览器直连。配好代理后，暗金价格和通货换算才会走实时数据；没配就只显示离线估算，不会编造价格。</p>'
HTML_NEW_1 = '<p class="hint">官方交易站不允许浏览器直连（跳域）。填上代理地址后，暗金价取「混沌石挂单中位价」、通货走神圣换混沌；没配就只显示离线估算，不会编造价格。流放 2 的交易站需登录会话，暂不自动取价。</p>'
HTML_OLD_2 = '<input id="set-league" placeholder="留空 = 默认赛季">'
HTML_NEW_2 = '<input id="set-league" placeholder="留空 = Standard">'

a = patch_file("app.js", [(APP_OLD, APP_NEW)])
h = patch_file("index.html", [(HTML_OLD_1, HTML_NEW_1), (HTML_OLD_2, HTML_NEW_2)])
print("app.js changed:", a, "| index.html changed:", h)
if not a and not h:
    print("没有需要改的地方")
