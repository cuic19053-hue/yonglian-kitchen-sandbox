// The selected line determines the visible group, including after a confirmation.
import { handoverLine } from "./rice-handover.js";

export function createRiceQueue(selectLine) {
  const select = document.getElementById("file-line");
  const rail = document.getElementById("queue-lines");
  const filters = [...document.querySelectorAll("[data-queue-status]")];
  let groups = new Map();

  select.onchange = () => selectLine(Number(select.value));
  for (const button of filters) {
    button.onclick = () => {
      const indices = groups.get(button.dataset.queueStatus);
      if (indices?.length && !indices.includes(Number(select.value))) selectLine(indices[0]);
    };
  }
  rail.onclick = event => {
    const button = event.target.closest("button");
    if (button) selectLine(Number(button.value));
  };

  return function renderQueue(lines, progress, selected, notes) {
    groups = new Map(filters.map(button => [button.dataset.queueStatus, []]));
    const states = lines.map((line, i) => handoverLine(line, progress[i]));
    const options = lines.map((line, i) => {
      const { status } = states[i];
      groups.get(status).push(i);
      const item = line.after || line.before;
      return new Option([status, "行 " + line.id, item?.name].filter(Boolean).join(" · "), String(i));
    });
    select.replaceChildren(...options);
    select.value = String(selected);
    const current = states[selected].status;
    for (const button of filters) {
      const status = button.dataset.queueStatus;
      const count = groups.get(status).length;
      document.getElementById(button.getAttribute("aria-describedby")).textContent = count;
      button.disabled = count === 0;
      button.setAttribute("aria-pressed", String(status === current));
    }
    const refocus = rail.contains(document.activeElement);
    const cards = groups.get(current).map(i => {
      const line = lines[i], state = states[i];
      const button = document.createElement("button");
      button.type = "button";
      button.value = i;
      button.setAttribute("aria-pressed", String(i === selected));
      const heading = document.createElement("strong");
      heading.textContent = "行 " + line.id + " · " + (line.after?.name || line.before?.name || "待核对商品");
      const action = document.createElement("span");
      action.textContent = line.blocked && notes.has(line.id) ? "已登记备注" : state.action || (line.changes.length ? "已交接" : "沿用原备货");
      button.append(heading, action);
      return button;
    });
    rail.replaceChildren(...cards);
    rail.hidden = lines.length === 1;
    const button = cards[groups.get(current).indexOf(selected)];
    const left = button.offsetLeft, right = left + button.offsetWidth;
    if (left < rail.scrollLeft) rail.scrollLeft = left;
    else if (right > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = right - rail.clientWidth;
    if (refocus) button.focus({ preventScroll: true });
  };
}
