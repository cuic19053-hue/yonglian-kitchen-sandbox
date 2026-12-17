// The page owns its business state. This panel only coordinates user-visible
// loading, saving and version selection with the shared workspace client.
import { historyList } from "./workspace-history.js";
import { openWorkspace } from "./workspace-store.js";

export function createWorkspacePanel(area, host, snapshot, restore, options = {}) {
  const controls = document.createElement("div");
  controls.className = "workspace-controls";
  controls.innerHTML = `
    <button type="button" data-history>查看历史</button>
    <select aria-label="历史版本" hidden></select>
    <button type="button" data-open hidden>打开版本</button>
    <span role="status" data-history-message></span>
    <span role="status" data-workspace-status></span>`;
  host.append(controls);
  const select = controls.querySelector("select");
  const history = controls.querySelector("[data-history]");
  const open = controls.querySelector("[data-open]");
  let reading = true;
  let write = Promise.resolve();
  function status(message) {
    document.querySelectorAll("[data-workspace-status]").forEach(node => {
      node.textContent = message;
    });
  }
  const store = (options.store || openWorkspace)(area, status);
  const wait = document.createElement("dialog");
  wait.setAttribute("aria-label", "读取工作记录");
  wait.innerHTML = '<p role="status">正在读取工作记录…</p>';
  wait.oncancel = event => event.preventDefault();
  document.body.append(wait);

  async function load(revision) {
    reading = true;
    wait.showModal();
    try {
      await write;
      const saved = revision == null ? await store.load() : await store.readRevision(revision);
      if (saved && revision != null && options.preview) {
        options.preview(saved, revision);
      } else if (saved) {
        await restore(saved);
        if (revision != null) status("已打开历史版本，后续操作将保存为新版本");
      } else if (revision != null) status("未找到所选版本");
    } catch (error) {
      status("无法读取工作记录，可继续当前演示 · " + error.message);
      if (revision == null) options.failure?.(error);
    } finally {
      reading = false;
      wait.close();
    }
  }
  const versions = historyList({
    host: controls, select, open, message: controls.querySelector("[data-history-message]"),
    read: async options => { await write; return store.history(options); },
  });
  history.onclick = () => {
    select.hidden = open.hidden = false;
    return versions.show();
  };
  open.onclick = () => load(Number(select.value));
  return {
    store, load, status,
    get reading() { return reading; },
    save(label, changes, saveOptions) {
      if (reading) return;
      const state = snapshot();
      if (!state) return false;
      write = store.save({ ...state, ...changes }, label, saveOptions).then(() => {
        options.written?.();
        return true;
      }).catch(error => {
        status("未保存 · " + error.message);
        options.failure?.(error);
        return false;
      });
      return write;
    },
  };
}
