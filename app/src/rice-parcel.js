// Original vector symbols for this simulator. No imported labels enter SVG markup.
const grain = `<path d="M37 57q7-9 6-19M42 44q-8-1-7-7 7 0 7 7m1-1q5-2 3-8-5 2-3 8m-2 6q-8 0-8-6 7-1 8 6m1 0q7 0 7-7-6 1-7 7m-4 4q-8 0-8-6 7 0 8 6m2 1q7 1 8-6-6 0-8 6" fill="var(--paper)" stroke="var(--paper)" stroke-width=".8"/>`;
const seal = `<path d="m32 43 9-5 10 5v9l-10 5-9-5zM32 43l9 5 10-5m-10 5v9" fill="none" stroke="var(--paper)" stroke-width="2"/>`;
const sack = mark => `
  <path fill="var(--side)" d="M18 8q17 2 41-1l5 2-1 6-1 3q8 12 9 41l-1 10 3 8-9 1q-15 5-38 1L9 78l3-8q-4-22 7-53z"/>
  <path fill="var(--paper)" d="M18 8q17 2 41-1l-2 10q9 24 5 55l3 5q-27 5-41 1l-13-1 2-8q-3-23 7-52z"/>
  <path fill="var(--side)" stroke="none" d="m20 16 38-2-1 5-25 1-8-2 3 6-5-6-6 16 1 3-3 22 4 11 9 7-14-2 1-5-2-12q0-25 8-42M55 19q7 30 3 48L46 78l15-3z"/>
  <path fill="var(--pack)" stroke="none" d="M19 9q17 2 40-1v5q-17 3-40 1zm-4 20q25 3 46-1l1 5q-27 4-48 0zm-1 33q14 3 47 0l-1 6q-24 4-46 0z"/>
  <path d="M21 12q18 1 36-1M18 31q19 3 41-1m-42 35q13 3 40 0" stroke="#fff9d9" stroke-width="1.1" stroke-dasharray="2 2"/>
  <path d="M18 16q17 1 44-1M25 18l-4 7m29-7 5 6M14 43l5-5m44-6-5 6m-3 28 7-8m-42 3-6-6m-2 16 8 3m49-6-4 5M60 18q9 25 6 45" fill="none" opacity=".55" stroke-width="1"/>
  <path d="m39 34 15 13-15 14-15-14Z" fill="var(--pack)" stroke="var(--pack)"/>
  <path d="m39 36 13 11-13 12-13-12Z" fill="none" stroke="var(--paper)" stroke-width=".8"/>
  <g transform="translate(4 6) scale(.87)">${mark}</g>
  <path d="M23 73h16m4 0h9" opacity=".6" stroke-width="1"/>`;
const carton = `
  <path d="m7 26 29-15 41 11v44L48 81 7 68Z" fill="#f2c782"/>
  <path d="m7 26 41 12 29-16-41-11Z" fill="#ffe0a5"/>
  <path d="M48 38v43l29-15V22Z" fill="#d79f5d"/>
  <path d="m21 19 41 12v16l5-3 4 1V25L32 13zM7 59l41 13 29-16v6L48 78 7 65Z" fill="var(--pack)" stroke="none"/>
  <path d="M14 36l22 7v17l-22-7z" fill="#fff8e1" stroke="none"/>
  <path d="m18 41 15 5m-15 0 11 4m-11 0 7 3m30 8V51l-3 5m3-5 3 2m8 2V45l-3 5m3-5 3 2" fill="none"/>`;
const bottle = `
  <path d="M34 9h16v12l10 9q4 5 4 17v24q0 10-22 10T20 71V40q0-7 5-11l9-8Z" fill="#ffcb4d"/>
  <path d="M34 13h15m-20 16h26M20 63q22 5 44 0M20 68q22 5 44 0M20 73q22 5 44 0" opacity=".55" fill="none"/>
  <rect x="32" y="6" width="20" height="10" rx="2" fill="var(--pack)"/>
  <path d="M20 37q25 4 44 0v21q-22 4-44 0Z" stroke="none" fill="var(--pack)"/>
  <path d="M25 71V35l10-12" fill="none" stroke="#fff7da" stroke-width="3" opacity=".75"/>
  <path d="M42 41q-12 16 0 16t0-16" fill="var(--paper)" stroke="none"/>`;

export function parcel(item) {
  const graphic = document.createElement("span");
  graphic.className = "parcel";
  graphic.setAttribute("aria-hidden", "true");
  const bag = /^(袋|包)$/.test(item.unit);
  const shape = bag ? sack(/[米麦谷面粮豆]/.test(item.name) ? grain : seal)
    : /^(桶|瓶)$/.test(item.unit) ? bottle : carton;
  graphic.innerHTML = `<svg viewBox="0 0 84 90" fill="none" stroke="var(--edge)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
    <ellipse cx="42" cy="80" rx="35" ry="5" fill="var(--edge)" stroke="none" opacity=".12"/>${shape}
  </svg>`;
  return graphic;
}

export function transferGraphic(item) {
  const lane = document.createElement("div");
  lane.className = "movement-path";
  lane.setAttribute("aria-hidden","true");
  lane.innerHTML = `
    <svg viewBox="0 0 42 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
      <path d="M3 38V3h36v35M1 18h40M1 34h40"/><path d="M8 7h11v11H8zm15 0h11v11H23zM8 23h11v11H8zm15 0h11v11H23z" fill="currentColor" opacity=".42"/>
    </svg>
    <div class="transfer-track"><div class="transfer-truck"></div></div>
    <svg viewBox="0 0 42 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
      <path d="M2 38h38M5 37V5h32v32M5 10h32M5 15h32M2 31h38M7 32v5m13-5v5m15-5v5"/>
      <path d="M11 19h20v12H11z" fill="currentColor" opacity=".4"/><path d="M18 19v5h5v-5"/>
    </svg>`;
  lane.querySelector(".transfer-truck").append(parcel(item));
  return lane;
}
