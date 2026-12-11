// 本地持久化：构筑、装备收藏、最近查价记录。
// 默认只保存在本机（localStorage），不上传；需要跨设备时用「设置 → 备份与还原」导出 JSON，
// 或在接入云端同步后端后由 sync 层接管（接口见 exportAll / importAll）。

const K = {
  builds: "eccn:builds:v1",
  watch: "eccn:watch:v1",
  recent: "eccn:recent:v1",
  settings: "eccn:settings:v1"
};

export const BACKUP_VERSION = 1;

function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function write(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}

const itemKey = (item) => item.name || (item.base && (item.base.zh || item.base.en)) || "未命名";
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const store = {
  builds: {
    all: () => read(K.builds, []),
    get(id) { return read(K.builds, []).find((b) => b.id === id) || null; },
    save(build) {
      const list = read(K.builds, []);
      const i = list.findIndex((b) => b.id === build.id);
      build.updatedAt = Date.now();
      if (i >= 0) list[i] = { ...list[i], ...build };
      else { build.id = build.id || uid("b"); build.createdAt = build.createdAt || Date.now(); list.unshift(build); }
      write(K.builds, list.slice(0, 80));
      return build;
    },
    rename(id, title) {
      const list = read(K.builds, []);
      const b = list.find((x) => x.id === id);
      if (b) { b.title = title; b.updatedAt = Date.now(); write(K.builds, list); }
      return b || null;
    },
    remove(id) { write(K.builds, read(K.builds, []).filter((b) => b.id !== id)); },
    clear() { write(K.builds, []); }
  },

  watch: {
    all: () => read(K.watch, []),
    has(item) { return read(K.watch, []).some((x) => x.key === itemKey(item)); },
    /** 收藏/取消收藏，返回操作后的列表 */
    toggle(item) {
      const list = read(K.watch, []);
      const key = itemKey(item);
      const i = list.findIndex((x) => x.key === key);
      if (i >= 0) list.splice(i, 1);
      else list.unshift({ id: uid("w"), key, item, note: "", price: item.priceText || "", addedAt: Date.now() });
      write(K.watch, list.slice(0, 100));
      return list;
    },
    removeById(id) { write(K.watch, read(K.watch, []).filter((x) => x.id !== id)); },
    note(id, text) {
      const list = read(K.watch, []);
      const x = list.find((y) => y.id === id);
      if (x) { x.note = String(text || "").slice(0, 200); write(K.watch, list); }
      return list;
    },
    clear() { write(K.watch, []); }
  },

  recent: {
    all: () => read(K.recent, []),
    push(entry) {
      const list = read(K.recent, []);
      list.unshift({ ...entry, at: Date.now() });
      write(K.recent, list.slice(0, 40));
    },
    clear() { write(K.recent, []); }
  }
};

/** 导出全部本地数据为可读 JSON（用于换机、备份、接入云端） */
export function exportAll() {
  return {
    app: "exile-cn",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    builds: store.builds.all(),
    watch: store.watch.all(),
    recent: store.recent.all(),
    settings: (() => { try { return JSON.parse(localStorage.getItem(K.settings) || "{}"); } catch { return {}; } })()
  };
}

/**
 * 还原备份。
 * @param {object|string} data JSON 对象或文本
 * @param {{merge?:boolean, withSettings?:boolean}} opts merge=true 时按 id/名称合并，false 时覆盖
 */
export function importAll(data, opts = {}) {
  const { merge = true, withSettings = false } = opts;
  let obj = data;
  if (typeof data === "string") { try { obj = JSON.parse(data); } catch { return { ok: false, error: "不是合法的 JSON" }; } }
  if (!obj || typeof obj !== "object") return { ok: false, error: "备份内容为空" };

  const incoming = {
    builds: Array.isArray(obj.builds) ? obj.builds : [],
    watch: Array.isArray(obj.watch) ? obj.watch : [],
    recent: Array.isArray(obj.recent) ? obj.recent : []
  };

  let counts = { builds: 0, watch: 0, recent: 0 };

  if (merge) {
    const builds = store.builds.all();
    for (const b of incoming.builds) {
      if (!b || !b.id) continue;
      const i = builds.findIndex((x) => x.id === b.id);
      if (i >= 0) builds[i] = { ...builds[i], ...b };
      else builds.unshift(b);
      counts.builds++;
    }
    write(K.builds, builds.slice(0, 80));

    const watch = store.watch.all();
    for (const w of incoming.watch) {
      if (!w || !w.key) continue;
      if (!watch.some((x) => x.key === w.key)) { watch.push(w); counts.watch++; }
    }
    write(K.watch, watch.slice(0, 100));

    const recent = store.recent.all();
    for (const r of incoming.recent) {
      if (!r) continue;
      recent.push(r); counts.recent++;
    }
    recent.sort((a, b) => (b.at || 0) - (a.at || 0));
    write(K.recent, recent.slice(0, 40));
  } else {
    write(K.builds, incoming.builds.slice(0, 80));
    write(K.watch, incoming.watch.slice(0, 100));
    write(K.recent, incoming.recent.slice(0, 40));
    counts = { builds: incoming.builds.length, watch: incoming.watch.length, recent: incoming.recent.length };
  }

  if (withSettings && obj.settings && typeof obj.settings === "object") {
    write(K.settings, obj.settings);
  }

  return { ok: true, counts };
}
