// Vite embeds only the Lucide symbols used by the offline workbench.
const sources = import.meta.glob(
  "../node_modules/lucide/icons/{layers-3,box,git-compare-arrows,files,settings-2,map-pin,rotate-ccw,audio-lines,mic,sparkles,maximize-2,plus,minus,scan,rotate-3d,history,scan-line,chevrons-up-down,x,play,pause,chevron-right,triangle-alert,circle-check,warehouse,school,utensils,building-2,arrow-right,arrow-left,truck,clock-3,clipboard-list,orbit,route,crosshair,sliders-horizontal,network,package,search,circle-help,focus,file-check-2,panels-top-left,volume-2}.svg",
  { query: "?raw", import: "default", eager: true },
);
const icons = Object.fromEntries(
  Object.entries(sources).map(([path, svg]) => [
    path.split("/").pop().slice(0, -4),
    svg,
  ]),
);
export const icon = (name) => icons[name] || "";
export function paintIcons(root = document) {
  root
    .querySelectorAll("[data-i]")
    .forEach((el) => (el.innerHTML = icon(el.dataset.i)));
}
