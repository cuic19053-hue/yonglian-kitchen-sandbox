// Standalone pages keep files and revisions in the browser for this path.
// IndexedDB serializes read/write transactions across tabs without a server.
export function localStore(area, status, validate) {
  let revision = null;
  const opened = new Promise((resolve, reject) => {
    const req = indexedDB.open("yl-17:" + location.pathname + ":" + area, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("history", { keyPath: "revision" });
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(Error("浏览器未允许离线存档"));
  });
  async function run(name, mode, perform) {
    const db = await opened;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(name, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || Error("离线存档失败"));
      perform(tx.objectStore(name), value => { result = value; }, reject);
    });
  }
  const latest = (store, cb) => {
    const req = store.openCursor(null, "prev");
    req.onsuccess = () => cb(req.result?.value);
  };
  function get(name, key) {
    return run(name, "readonly", (store, done) => {
      const req = store.get(key);
      req.onsuccess = () => done(req.result);
    });
  }
  return {
    get savedRevision() { return revision; },
    async load() {
      const last = await run("history", "readonly", latest);
      revision = last?.revision || 0;
      status(last ? "已恢复离线记录 · 仅本浏览器与当前路径" : "离线演示 · 仅存本浏览器与当前路径");
      return last?.state;
    },
    async save(state, label) {
      const copy = structuredClone(state);
      status("正在保存离线记录…");
      await run("history", "readwrite", (store, done, reject) => {
        latest(store, last => {
          if (revision !== (last?.revision || 0)) {
            reject(Object.assign(Error("另一页面已保存更新"), { status:409 }));
            return;
          }
          try { validate?.(last?.state, copy); }
          catch (error) { reject(Object.assign(error,{status:409})); return; }
          const next = revision + 1;
          const req = store.add({ revision:next, label, at:new Date().toISOString(), state:copy });
          req.onsuccess = () => { revision = next; };
        });
      });
      status("已保存离线记录 · 仅本浏览器与当前路径");
    },
    async putFile(file) {
      const id = crypto.randomUUID();
      await run("files", "readwrite", store => store.add(file, id));
      return { id, name:file.name, size:file.size, type:file.type, lastModified:file.lastModified };
    },
    getFile: ref => get("files", ref.id),
    async readRevision(number) { return (await get("history", number))?.state; },
    history({ query="", before=Infinity, limit=100 } = {}) {
      return run("history","readonly", (store, done) => {
        const rows = [];
        const req = store.openCursor(null,"prev");
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return done(rows);
          const {revision, at, label} = cursor.value;
          if (revision < before && (label.includes(query) || query === "#" + revision || query === String(revision)))
            rows.push({ revision, at, label });
          if (rows.length === limit) return done(rows);
          cursor.continue();
        };
      });
    },
  };
}

