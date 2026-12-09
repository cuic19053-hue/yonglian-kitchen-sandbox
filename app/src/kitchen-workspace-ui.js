// The page owns its business state. This panel only coordinates user-visible
// loading, saving and version selection with the shared workspace client.
import { openWorkspace } from "./workspace-store.js";

export function createWorkspacePanel(area, host, snapshot, restore) {
  const controls = document.createElement("div");
  controls.className = "workspace-controls";
  controls.innerHTML = `
    <button type="button" data-history>查看历史</button>
    <select aria-label="历史版本" hidden></select>
    <button type="button" data-open hidden>打开版本</button>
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
  const store = openWorkspace(area, status);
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
      if (saved) {
        await restore(saved);
        if (revision != null) status("已打开历史版本，后续操作将保存为新版本");
      } else if (revision != null) status("未找到所选版本");
    } catch (error) {
      status("无法读取工作记录，可继续当前演示 · " + error.message);
    } finally {
      reading = false;
      wait.close();
    }
  }
  history.onclick = async () => {
    history.disabled = open.disabled = true;
    try {
      await write;
      const versions = await store.history();
      select.replaceChildren(...versions.map(({ revision, at, label }) =>
        new Option([label || "工作记录", new Date(at).toLocaleString("zh-CN")].join(" · "), revision),
      ));
      select.hidden = open.hidden = !versions.length;
      if (!versions.length) status("暂无历史版本");
    } catch {
      status("无法读取历史版本，可继续当前演示");
    } finally {
      history.disabled = open.disabled = false;
    }
  };
  open.onclick = () => load(Number(select.value));
  return {
    store, load, status,
    get reading() { return reading; },
    save(label) {
      if (reading) return;
      const state = snapshot();
      if (!state) return;
      write = store.save(state, label).catch(error => status("未保存，可继续本页演示 · " + error.message));
    },
  };
}
