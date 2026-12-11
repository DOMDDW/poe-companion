import sys

p = "app.js"
s = open(p, encoding="utf-8").read()

old = '''function fitTree() {
  if (!tree) return;
  const b = tree.bounds;
  const cw = canvas.clientWidth || 320, ch = canvas.clientHeight || 400;
  view.scale = Math.min(cw / (b.maxX - b.minX + 2000), ch / (b.maxY - b.minY + 2000));'''

new = '''/** 真实节点范围：官方导出的 min_x/max_x 比实际节点大很多，直接用它会让树偏小偏下 */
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
  view.scale = Math.min(cw / (b.maxX - b.minX), ch / (b.maxY - b.minY));'''

if new.split("\n")[0] in s:
    print("already patched")
    sys.exit(0)
if old not in s:
    print("anchor not found")
    sys.exit(1)

open(p, "w", encoding="utf-8").write(s.replace(old, new, 1))
print("patched app.js")
