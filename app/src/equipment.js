import * as T from "three";

// World-space signs and material grain stay readable when the camera enters a bay.
export function makeSign(
  group,
  text,
  x,
  y,
  z,
  w,
  h,
  bg = "#24584b",
  fg = "#edf3df",
  angle = 0,
) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = Math.max(64, Math.round((512 * h) / w));
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = fg;
  ctx.font =
    "600 " +
    Math.floor(Math.min(c.height * 0.67, 455 / Array.from(text).length)) +
    'px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(text, c.width / 2, c.height / 2, c.width - 18);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshStandardMaterial({ map: tex, roughness: 0.66 }),
  );
  mesh.position.set(x, y, z);
  mesh.rotation.y = angle;
  group.add(mesh);
  return mesh;
}
// Both box sides use the same baked fleet livery, oriented for a viewer on that side.
let fleetPanel;
export function fitFleetLivery(group) {
  if (!fleetPanel) {
    const canvas = document.createElement("canvas");
    canvas.width = 768;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#e6ece3";
    ctx.fillRect(0, 0, 768, 320);
    ctx.fillStyle = "#255b46";
    ctx.beginPath();
    ctx.moveTo(0, 245);
    ctx.lineTo(469, 245);
    ctx.lineTo(576, 210);
    ctx.lineTo(768, 210);
    ctx.lineTo(768, 285);
    ctx.lineTo(0, 285);
    ctx.fill();
    ctx.fillStyle = "#bd934c";
    ctx.fillRect(0, 290, 768, 7);
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#184b39";
    ctx.font = 'bold 85px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText("永联央厨", 55, 124);
    ctx.font = '500 32px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText("冷 链 配 送", 61, 193);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    fleetPanel = new T.MeshStandardMaterial({
      map,
      roughness: 0.48,
      metalness: 0.08,
    });
  }
  const sheet = new T.PlaneGeometry(1.88, 0.79);
  for (const sign of [-1, 1]) {
    const panel = new T.Mesh(sheet, fleetPanel);
    panel.position.set(-0.36, 0.99, sign * 0.572);
    panel.rotation.y = sign === 1 ? 0 : Math.PI;
    group.add(panel);
  }
}
export function surfaceGrain() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d"),
    img = ctx.createImageData(128, 128);
  let n = 7729;
  for (let i = 0; i < img.data.length; i += 4) {
    n = (n * 16807) % 2147483647;
    const g = 204 + (n % 51);
    img.data[i] = g;
    img.data[i + 1] = g;
    img.data[i + 2] = g;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new T.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}
export function fitWorkshop(kit, zones, layout) {
  const { box, round, part, leaf } = kit,
    { cold, prep, dock, reserve } = zones;
  const steel = 0x879b9d,
    dark = 0x3f5660,
    bright = 0xc9d4d4,
    amber = 0xe1b355;
  function fan(g, x, y, z, r) {
    const rim = round(g, x, y, z, r, 0.1, dark);
    rim.rotation.x = Math.PI / 2;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.3;
      const blade = box(
        g,
        x + Math.cos(a) * r * 0.41,
        y + Math.sin(a) * r * 0.41,
        z + 0.061,
        r * 0.78,
        r * 0.21,
        0.04,
        steel,
      );
      blade.rotation.z = a + 0.36;
    }
    const hub = round(g, x, y, z + 0.089, r * 0.18, 0.04, bright);
    hub.rotation.x = Math.PI / 2;
    const grille = new T.MeshStandardMaterial({
      color: 0x8d9c9c,
      metalness: 0.64,
      roughness: 0.34,
    });
    for (const radius of [0.29, 0.49, 0.69, 0.9]) {
      const guard = new T.Mesh(
        new T.TorusGeometry(radius * r, 0.009, 5, 36),
        grille,
      );
      guard.position.set(x, y, z + 0.12);
      g.add(guard);
    }
    for (let spoke = 0; spoke < 4; spoke++) {
      const angle = (spoke * Math.PI) / 4;
      box(g, x, y, z + 0.12, r * 1.92, 0.014, 0.018, steel).rotation.z = angle;
    }
  }
  // A ceiling-mounted twin-fan evaporator, insulated panels and crate shelving.
  box(cold, 0.8, 2.66, -2.47, 2.25, 0.83, 0.59, 0xd4dcd9);
  fan(cold, 0.28, 2.65, -2.15, 0.31);
  fan(cold, 1.29, 2.65, -2.15, 0.31);
  for (let x = -2.38; x < 2.5; x += 0.6)
    box(cold, x, 1.78, -2.7, 0.022, 2.58, 0.028, 0xacbfc1);
  for (let z = -2.09; z <= 2.32; z += 1.65) {
    for (let x of [-2.24, 1.35])
      box(cold, x, 1.25, z, 0.078, 1.67, 0.078, 0x668693);
    box(cold, -0.43, 0.59, z, 3.68, 0.09, 0.09, 0xd1a85f);
  }
  box(cold, -1.28, 2.5, -2.59, 1.77, 0.54, 0.1, 0x455d58);
  makeSign(cold, layout.labels.cold, -1.28, 2.5, -2.531, 1.69, 0.47, "#1c423d");
  // Insulated supply line, return line and clamp saddles.
  for (const [r, y] of [
    [0.062, 2.11],
    [0.039, 1.91],
  ]) {
    const pipe = round(cold, 0.72, y, -2.51, r, 3.27, 0x778989);
    pipe.rotation.z = Math.PI / 2;
    for (const x of [-0.7, 0.37, 1.53])
      box(cold, x, y, -2.51, 0.054, r * 2.4, r * 2.36, steel);
  }
  makeSign(prep, layout.labels.prep, 0.15, 3.04, -2.7, 2.1, 0.36);
  // A stainless packing belt with side rails, rollers, meal trays and control panel.
  box(prep, 1.02, 1.04, 0.46, 1.18, 0.32, 3.55, steel);
  for (const side of [-1, 1]) {
    box(prep, 1.02 + side * 0.59, 1.25, 0.46, 0.06, 0.13, 3.55, bright);
    for (const z of [-0.95, 1.95])
      box(prep, 1.02 + side * 0.47, 0.72, z, 0.085, 0.71, 0.085, dark);
  }
  for (let z = -1.18; z < 2.18; z += 0.19) {
    const roller = round(prep, 1.02, 1.22, z, 0.065, 1.06, 0xb6c4c5);
    roller.rotation.z = Math.PI / 2;
  }
  for (const z of [-0.94, 0.01, 0.96, 1.88]) {
    box(prep, 1.02, 1.32, z, 0.77, 0.09, 0.55, 0xdce5dd);
    box(prep, 0.85, 1.38, z, 0.27, 0.06, 0.37, 0xc89561);
    box(prep, 1.18, 1.38, z, 0.29, 0.05, 0.36, 0x86a46a);
  }
  box(prep, 1.93, 1.19, 1.12, 0.11, 0.98, 0.12, dark);
  const console = box(prep, 1.93, 1.71, 1.12, 0.6, 0.39, 0.11, steel);
  console.rotation.x = -0.15;
  makeSign(prep, "分装复核", 1.93, 1.72, 1.19, 0.5, 0.23, "#254b4b", "#ccebc9");
  for (let j = 0; j < 3; j++) {
    const x = -1.9 + j * 1.63;
    round(prep, x, 1.6, -2.2, 0.33, 0.13, 0xa3b9bc);
    box(prep, x, 1.7, -2.2, 0.16, 0.1, 0.1, dark);
    box(prep, x + 0.42, 1.27, -1.91, 0.25, 0.35, 0.14, steel);
    box(prep, x + 0.42, 1.3, -1.825, 0.18, 0.14, 0.02, 0x527b78);
  }
  for (let j = 0; j < 10; j++)
    box(prep, -2.05 + j * 0.44, 2.62, -1.39, 0.28, 0.12, 0.035, dark);
  // Nested sealed meal totes on a roll cage plus a staged manual pallet truck.
  for (const x of [-0.74, 0.04])
    for (const z of [0.47, 1.53]) {
      round(dock, x, 0.48, z, 0.095, 0.14, dark);
      box(dock, x, 1.13, z, 0.045, 1.24, 0.045, steel);
    }
  for (const y of [0.59, 0.99, 1.4]) {
    box(dock, -0.35, y, 1.0, 0.89, 0.07, 1.19, steel);
    box(dock, -0.35, y + 0.16, 1.0, 0.7, 0.25, 0.93, 0x6e8f79);
    box(dock, -0.35, y + 0.31, 1.0, 0.75, 0.055, 0.97, 0xc4cdb8);
  }
  for (const x of [1.34, 1.7])
    box(dock, x, 0.48, -0.68, 0.12, 0.1, 0.95, amber);
  box(dock, 1.52, 0.58, -1.11, 0.55, 0.23, 0.29, amber);
  const handle = box(dock, 1.52, 1.02, -1.22, 0.06, 0.85, 0.06, dark);
  handle.rotation.x = -0.19;
  box(dock, 1.52, 1.44, -1.31, 0.34, 0.08, 0.08, dark);
  makeSign(dock, layout.labels.dock, 0, 3.0, -1.94, 2.02, 0.41);
  for (const x of [-2.47, 2.46]) {
    round(dock, x, 0.42, 2.46, 0.1, 0.79, amber);
    round(dock, x, 0.55, 2.46, 0.105, 0.12, dark);
  }
  for (let j = 0; j < 2; j++)
    makeSign(
      dock,
      "收发 " + (j + 1),
      -1.4 + j * 2.55,
      2.65,
      -1.735,
      0.93,
      0.23,
      "#d0a84d",
      "#3c4339",
    );
  makeSign(reserve, layout.labels.reserve, 0, 1.83, 1.04, 1.7, 0.27, "#3b6250");
  // Roof chiller with two visible top fans on the reserve store.
  box(reserve, -1.08, 2.1, -0.18, 0.68, 0.32, 1.1, bright);
  for (const z of [-0.46, 0.08])
    round(reserve, -1.08, 2.28, z, 0.22, 0.036, dark);
  function worker(g, x, z, coat, vest = false) {
    const body = new T.Group();
    body.position.set(x, 0.4, z);
    g.add(body);
    for (const a of [-0.13, 0.13]) {
      box(body, a, 0.22, 0, 0.15, 0.4, 0.16, 0x566d72);
      box(body, a, 0.07, 0.045, 0.17, 0.12, 0.25, dark);
      const arm = box(body, a * 1.9, 0.66, 0.06, 0.12, 0.32, 0.14, coat);
      arm.rotation.x = -0.43;
    }
    box(body, 0, 0.59, 0, 0.4, 0.52, 0.23, coat);
    if (vest) {
      box(body, 0, 0.64, 0.122, 0.38, 0.32, 0.026, amber);
      box(body, 0, 0.62, 0.14, 0.37, 0.055, 0.023, white);
    }
    part(body, leaf, 0, 1.01, 0, 0.16, 0.19, 0.15, 0xc9ad8c);
    part(body, leaf, 0, 1.16, 0, 0.186, 0.135, 0.18, vest ? amber : 0xe8ede8);
  }
  const white = 0xe2e9df;
  worker(prep, -0.24, 0.18, white);
  worker(dock, -2.2, 1.51, 0x82a59a, true);
}
