// The server is authoritative. Keep only explicitly confirmed, unacknowledged
// movements on this browser, scoped to its anonymous local workspace.
export function createRiceRecovery() {
  let db;
  async function open(token) {
    if (db) return db.name;
    const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode("rice/"+token));
    const scope = Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,"0")).join("");
    db = await new Promise((resolve,reject)=>{
      const req = indexedDB.open("yl-17:unconfirmed:"+scope,1);
      req.onupgradeneeded = () => req.result.createObjectStore("pending",{keyPath:"operation"});
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(Error("无法读取本机待核凭证，请检查浏览器存储权限"));
    });
    return db.name;
  }
  function run(mode, action) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("pending",mode);
      const req=action(tx.objectStore("pending"));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(Error("本机待核凭证存储失败，请检查浏览器空间"));
    });
  }
  const remove = operation => run("readwrite",s=>s.delete(operation));
  const receipt = request => request.state.handover.receipts.at(-1);
  const recorded = (state,id) => [state?.handover,...(state?.otherOrders || [])]
    .some(h=>h?.receipts?.some(r=>r.id===id));
  async function recover(latest, submit, read) {
    const pending = await run("readonly",s=>s.getAll());
    let message = "";
    for (const request of pending) {
      const r = receipt(request);
      const action = [r.order,r.version,"行 "+r.line,r.action,r.quantity || "",r.quantity ? r.unit : ""].filter(Boolean).join(" ");
      if (!recorded(latest.state,r.id) && latest.revision===request.base) {
        // Same request ID and base as the original click. Never rebase it.
        try { await submit(request); }
        catch (error) {
          if ([400,413,507].includes(error.status)) await remove(request.operation);
          if (error.status!==409) throw error;
        }
        latest = await read();
      }
      if (!recorded(latest.state,r.id)) {
        await remove(request.operation);
        throw Object.assign(Error("记录已更新，上次「"+action+"」未找到相同凭证，已停止重试。凭证号 "+r.id),{status:409});
      }
      await remove(request.operation);
      message = "已恢复关页前的确认 · " + action + " · 已核对凭证";
    }
    return {latest,message};
  }
  return {
    open, recover, remove,
    stage:request=>run("readwrite",s=>s.put(request)),
  };
}

