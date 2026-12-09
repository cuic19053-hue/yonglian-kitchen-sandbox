import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  kitchenLighting,
  fitEquipment,
  workshopRenderer,
  reflectWorkshop,
  brushedSteel,
  crateLid,
  conveyorSurface,
  broth,
  steamTexture,
} from "./line-finishes.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { vehicleModel } from "./show-scene.js";
import { makeSign } from "./equipment.js";
import normalFloor from "./assets/epoxy-normal.webp?inline";
import floorGrain from "./assets/concrete-rough.webp?inline";
import { lotSize, stations } from "./line-engine.js";

const metal = brushedSteel(),
  white = "#e5e9eb",
  base = "#293238",
  rubber = "#141a1e";
const blue = "#386378",
  jade = "#13859c",
  orange = "#ed9116";
const mint = new T.MeshBasicMaterial({ color: "#7ee9ac", toneMapped: false });
const amber = new T.MeshBasicMaterial({ color: "#ff9d22", toneMapped: false });
const stopLight = new T.MeshBasicMaterial({ color: 0xff3447 });
const cold = new T.MeshBasicMaterial({ color: new T.Color(2.1, 2.5, 2.7) });
const glass = new T.MeshStandardMaterial({
  color: 0xc1d9e6,
  emissive: 0xa6d1ef,
  emissiveIntensity: 1.2,
  metalness: 0.25,
  roughness: 0.22,
});
const cube = new T.BoxGeometry();
const rounded = new RoundedBoxGeometry(1, 1, 1, 1, 0.07);
const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 32);
const palette = new Map();
const lid = crateLid();
const cover = rounded.clone();
const { position, uv } = cover.attributes;
for (let i = 0; i < position.count; i++) {
  uv.setXY(i, position.getX(i) + 0.5, 0.5 - position.getZ(i));
}

function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}
function part(parent, color, x, y, z, w, h, d, shape = cube) {
  if (typeof color === "string" && !palette.has(color)) {
    palette.set(
      color,
      new T.MeshStandardMaterial({
        color,
        roughness: 0.44,
        metalness: 0.19,
      }),
    );
  }
  const mesh = new T.Mesh(shape, palette.get(color) || color);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// Batch the fixed frame, pipes and racks by material. Moving lots stay independent.
function bake(root) {
  const batches = new Map();
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  root.traverse((o) => {
    if (
      !o.isMesh ||
      Array.isArray(o.material) ||
      (o.material.map && o.material !== lid) ||
      o.userData.dynamic
    )
      return;
    const geometry = o.geometry.index
      ? o.geometry.toNonIndexed()
      : o.geometry.clone();
    geometry.applyMatrix4(
      new T.Matrix4().multiplyMatrices(inverse, o.matrixWorld),
    );
    if (!batches.has(o.material)) batches.set(o.material, []);
    batches.get(o.material).push({ geometry, o });
  });
  for (const [material, items] of batches) {
    const combined = new T.Mesh(
      mergeGeometries(items.map((item) => item.geometry)),
      material,
    );
    combined.receiveShadow = combined.castShadow = true;
    root.add(combined);
    for (const { geometry, o } of items) {
      geometry.dispose();
      o.removeFromParent();
    }
  }
}
function tray(parent, x, y, z, color = jade) {
  const g = group(parent, x, y, z);
  part(g, color, 0, 0.105, 0, 0.59, 0.21, 0.43, rounded);
  part(g, lid, 0, 0.225, 0, 0.61, 0.045, 0.45, cover);
  part(g, rubber, 0, 0.134, 0.218, 0.2, 0.055, 0.012);
  return g;
}
function belt(parent, surface, x, z, length, angle = 0) {
  const g = group(parent, x, 0, z);
  g.rotation.y = angle;
  part(g, rubber, 0, 0.71, 0, length, 0.18, 0.84);
  const map = surface.clone();
  map.repeat.x = length / 1.52;
  const deck = part(
    g,
    new T.MeshStandardMaterial({ map, roughness: 0.39, metalness: 0.36 }),
    0,
    0.82,
    0,
    length,
    0.79,
    1,
    new T.PlaneGeometry(),
  );
  deck.rotation.x = -Math.PI / 2;
  deck.castShadow = false;
  for (const side of [-1, 1]) {
    part(g, metal, 0, 0.735, side * 0.45, length, 0.21, 0.065);
    part(g, cold, 0, 0.765, side * 0.486, length, 0.022, 0.01);
    for (const end of [-1, 1]) {
      const axle = end * (length / 2 - 0.1);
      part(
        g,
        base,
        axle,
        0.7,
        side * 0.49,
        0.15,
        0.055,
        0.15,
        cylinder,
      ).rotation.x = Math.PI / 2;
      part(
        g,
        metal,
        axle,
        0.7,
        side * 0.52,
        0.085,
        0.04,
        0.085,
        cylinder,
      ).rotation.x = Math.PI / 2;
    }
    for (let a = -length / 2 + 0.24; a < length / 2; a += 1.32) {
      part(g, base, a, 0.34, side * 0.37, 0.095, 0.68, 0.095);
      part(g, metal, a, 0.05, side * 0.37, 0.19, 0.1, 0.18);
    }
  }
  return map;
}
function scanner(parent, x, z, color) {
  const g = group(parent, x, 0, z);
  for (const side of [-1, 1]) {
    part(g, white, 0, 0.81, side * 0.55, 0.85, 1.6, 0.18, rounded);
    part(g, base, 0, 0.34, side * 0.65, 0.77, 0.61, 0.05);
  }
  part(g, color, 0, 1.68, 0, 0.92, 0.31, 1.32, rounded);
  part(g, cold, 0, 1.49, 0, 0.63, 0.04, 0.98);
  part(g, rubber, 0, 1.19, 0.66, 0.51, 0.32, 0.08);
  const meter = part(
    g,
    mint,
    -0.18,
    1.2,
    0.71,
    0.36,
    0.115,
    0.012,
    cube.clone().translate(0.5, 0, 0),
  );
  meter.userData.dynamic = true;
  meter.castShadow = false;
  for (let i = 0; i < 5; i++)
    part(g, rubber, 0, 0.21 + i * 0.065, 0.681, 0.49, 0.024, 0.014);
  for (const side of [-1, 1]) {
    part(g, metal, side * 0.346, 0.87, 0.65, 0.047, 0.43, 0.04);
    part(g, base, side * 0.33, 1.84, 0, 0.048, 0.018, 0.91);
  }
  part(g, amber, 0.245, 0.936, 0.66, 0.08, 0.035, 0.08, cylinder).rotation.x =
    Math.PI / 2;
  part(g, base, 0.31, 1.98, -0.46, 0.087, 0.4, 0.087);
  const lenses = [mint, amber, stopLight].map((color, i) => {
    const lamp = part(
      g,
      rubber,
      0.31,
      2.2 + i * 0.143,
      -0.46,
      0.14,
      0.13,
      0.14,
      cylinder,
    );
    lamp.userData.dynamic = true;
    lamp.castShadow = false;
    return { lamp, color };
  });
  part(g, rubber, 0.31, 2.575, -0.46, 0.15, 0.04, 0.15, cylinder);
  meter.userData.indicate = (row, fault = false) => {
    const state = fault ? 2 : row.queue ? 1 : row.active.length ? 0 : -1;
    lenses.forEach(({ lamp, color }, i) => {
      lamp.material = i === state ? color : palette.get(rubber);
    });
  };
  return meter;
}
function boundary(root, x, z, w, d, color) {
  for (const sign of [-1, 1]) {
    part(root, color, x, 0.014, z + (sign * d) / 2, w, 0.025, 0.037);
    part(root, color, x + (sign * w) / 2, 0.014, z, 0.037, 0.025, d);
  }
}
// Three rows of six trays, with the front of the queue beside the scanner inlet.
function reviewRack(scene) {
  const frame = group(scene, 0, 0, -0.14);
  part(frame, metal, -3.28, 0.77, -0.08, 4.46, 0.12, 1.79, rounded);
  for (const x of [-5.27, -1.29]) {
    for (const z of [-0.76, 0.6])
      part(frame, base, x, 0.36, z, 0.09, 0.72, 0.09);
  }
  const slots = [];
  const inlet = new T.Vector3(-1.76, 0.83, 1.46);
  for (let row = 0; row < 3; row++) {
    const z = 0.47 - row * 0.55;
    part(frame, base, -3.28, 0.84, z, 4.36, 0.034, 0.515);
    for (let col = 0; col < 6; col++) {
      const x = -1.48 - (row % 2 ? 5 - col : col) * 0.72;
      slots.push(new T.Vector3(x, 0.86, z + frame.position.z));
      part(frame, cold, x, 0.86, z + 0.227, 0.28, 0.008, 0.024);
    }
  }
  bake(frame);
  const strip = part(frame, mint, -3.28, 0.78, 0.82, 4.31, 0.043, 0.012);
  frame.traverse((o) => (o.castShadow = false));
  const trays = slots.map(() => {
    const box = tray(scene, 0, 0, 0, orange);
    box.traverse((o) => (o.castShadow = false));
    return box;
  });
  function update(row) {
    strip.material = row.waiting.length ? amber : mint;
    const slide = T.MathUtils.smoothstep(row.active[0] ?? 0, 0.84, 1);
    trays.forEach((box, i) => {
      box.userData.lot = row.waiting[i];
      box.visible = i < row.waiting.length;
      if (!box.visible) return;
      box.position.copy(slots[i]);
      box.position.lerp(slots[i - 1] ?? inlet, slide);
    });
  }
  return { trays, update };
}
const kettleCenters = [1.58, 3.61, 5.64];
const steel = "#48535a";
const safetyYellow = "#efaa29";
const enamel = "#147c93";

function guardrail(plant, x, z, length, alongZ = false) {
  const rail = group(plant, x, 0, z);
  if (alongZ) rail.rotation.y = Math.PI / 2;
  for (const y of [0.34, 0.67]) {
    part(
      rail,
      safetyYellow,
      0,
      y,
      0,
      0.065,
      length,
      0.065,
      cylinder,
    ).rotation.z = Math.PI / 2;
  }
  const spans = Math.ceil(length / 1.75);
  for (let i = 0; i <= spans; i++) {
    const u = length * (i / spans - 0.5);
    part(rail, base, u, 0.045, 0, 0.22, 0.09, 0.22);
    part(rail, safetyYellow, u, 0.36, 0, 0.085, 0.68, 0.085, cylinder);
    part(rail, rubber, u, 0.49, 0, 0.088, 0.09, 0.088, cylinder);
  }
}

// The loading lane runs out of the production area into the rest of the hall.
function workshop(plant) {
  const paint = "#d7e0df";
  for (const z of [-5.65, 5.58, 7.68]) {
    part(plant, safetyYellow, 0, 0.005, z, 44, 0.01, 0.08);
  }
  for (const x of [-8.27, 8.27, 10.3])
    part(plant, safetyYellow, x, 0.005, -1.6, 0.08, 0.01, 14.37);
  for (let x = -20; x < 20; x += 4) {
    for (const dir of [-1, 1])
      part(
        plant,
        paint,
        x,
        0.008,
        6.64 + dir * 0.22,
        0.74,
        0.012,
        0.13,
      ).rotation.y = -dir * 0.69;
  }
  for (let i = 0; i < 11; i++)
    part(plant, paint, 9.29, 0.01, 5.21 - i * 0.31, 1.59, 0.016, 0.15);
  // Recessed drainage grates along the line.
  for (const x of [-7.93, 7.99]) {
    part(plant, rubber, x, 0.006, 0, 0.22, 0.014, 10.5);
    for (let n = 0; n < 105; n++)
      part(plant, metal, x, 0.017, -5.2 + n * 0.1, 0.2, 0.01, 0.054);
  }
  guardrail(plant, 3.33, 5.3, 6.25);
  guardrail(plant, 8.1, 0.54, 3.38, true);
  guardrail(plant, -8.09, -1.53, 5.9, true);
  guardrail(plant, -3.54, 5.32, 2.8);
  for (const x of [-10.6, 10.6]) {
    guardrail(plant, x, x < 0 ? -1.4 : 0, x < 0 ? 7 : 9.8, true);
    for (let n = 0; n < 3; n++) {
      const z = -3.6 + n * 2.6;
      part(plant, steel, x + Math.sign(x) * 1.4, 0.7, z, 2, 1.4, 2.2);
      for (let j = 0; j < 7; j++)
        part(
          plant,
          metal,
          x + Math.sign(x) * 1.4,
          1.43,
          z - 0.9 + j * 0.3,
          1.8,
          0.06,
          0.13,
        );
    }
  }
}

function backWall(plant) {
  // Rear bays, clerestory glazing and exposed utility header.
  for (let bay = -9; bay < 9; bay++) {
    const x = bay * 4;
    part(plant, steel, x, 2.84, -5.86, 0.26, 5.68, 0.38);
    part(plant, base, x, 2.84, -5.65, 0.36, 5.68, 0.07);
    part(plant, "#65727b", x + 2, 1.62, -6, 3.94, 3.24, 0.12);
    part(plant, enamel, x + 2, 0.48, -5.92, 3.92, 0.95, 0.05);
    part(plant, base, x + 2, 4.57, -6, 3.94, 2.62, 0.14);
    for (let n = 0; n < 6; n++) {
      const pane = x + 0.43 + n * 0.63;
      part(plant, glass, pane, 4.85, -5.91, 0.574, 1.29, 0.046);
      part(plant, cold, pane, 4.69, -5.88, 0.57, 0.043, 0.016);
    }
    part(plant, steel, x + 2, 5.61, -5.87, 4, 0.16, 0.41);
    part(plant, steel, x + 2, 6.75, -6, 4, 2.2, 0.16);
    part(plant, base, x, 6.61, -5.86, 0.24, 2.1, 0.46);
    for (const y of [5.92, 6.24]) {
      part(
        plant,
        metal,
        x + 2,
        y,
        -5.36,
        0.145,
        4,
        0.145,
        cylinder,
      ).rotation.z = Math.PI / 2;
      part(plant, base, x, y, -5.36, 0.2, 0.1, 0.2, cylinder).rotation.z =
        Math.PI / 2;
    }
    part(plant, base, x, 5.79, -5.58, 0.14, 0.14, 0.82);
    part(plant, enamel, x + 2, 3.81, -5.15, 4, 0.71, 0.35);
    for (const y of [3.46, 4.17])
      part(plant, base, x + 2, y, -5.15, 4, 0.078, 0.56);
    if (x !== 0) part(plant, steel, x, 3.81, -4.95, 0.1, 0.75, 0.14);
    part(plant, cold, x + 2, 3.36, -5.04, 2.9, 0.06, 0.14);
  }
  for (const x of [-8.39, 8.39]) {
    part(plant, steel, x, 2.32, -5.07, 0.36, 4.64, 0.4);
    part(plant, base, x, 0.17, -5.07, 0.58, 0.34, 0.62);
    for (let i = 0; i < 7; i++)
      part(
        plant,
        i % 2 ? rubber : safetyYellow,
        x,
        0.42 + i * 0.16,
        -5.07,
        0.38,
        0.16,
        0.42,
      );
  }
  makeSign(
    plant,
    "永联央厨   /   热厨分装线",
    -1.3,
    3.82,
    -4.86,
    5.4,
    0.72,
    "#0d6478",
    "#ffffff",
  );
  for (const x of [-9.72, 9.72]) {
    part(plant, steel, x, 1.1, -5.2, 1.22, 2.2, 0.6, rounded);
    for (const dx of [-0.31, -0.08, 0.15, 0.37]) {
      part(plant, metal, x + dx, 2.78, -5.13, 0.06, 1.3, 0.06, cylinder);
      part(plant, base, x + dx, 2.34, -5.13, 0.087, 0.13, 0.087, cylinder);
    }
  }
  for (let i = 0; i < 9; i++) {
    const x = -8 + i * 2;
    part(plant, base, x, 1.37, -5.37, 0.17, 2.76, 0.22);
    if (i < 8) {
      part(plant, "#859097", x + 1, 1.32, -5.43, 1.94, 2.6, 0.11);
      for (let k = 0; k < 5; k++)
        part(
          plant,
          "#a3adb1",
          x + 0.22 + k * 0.39,
          1.35,
          -5.36,
          0.035,
          2.53,
          0.04,
        );
      part(plant, cold, x + 1, 2.48, -5.17, 1.6, 0.051, 0.08);
    }
  }
  part(plant, base, 0, 2.8, -5.37, 16.4, 0.16, 0.37);
  part(plant, metal, 0, 2.9, -5.38, 16.4, 0.06, 0.41);
  for (const y of [2.83, 3.04]) {
    part(plant, metal, 0, y, -5, 0.14, 15.8, 0.14, cylinder).rotation.z =
      Math.PI / 2;
    for (let x = -7.5; x <= 7.5; x += 1.5)
      part(plant, base, x, y, -5, 0.18, 0.08, 0.18, cylinder).rotation.z =
        Math.PI / 2;
  }
  for (const x of [-7.75, -1.28, 7.71]) {
    part(plant, metal, x, 1.53, -5, 0.17, 3.06, 0.17, cylinder);
    for (const y of [0.66, 2.01, 2.8])
      part(plant, blue, x, y, -5, 0.23, 0.14, 0.23, cylinder);
  }
  bake(plant);
}

function buildPlant(plant, surface) {
  workshop(plant);
  for (const x of [-6.85, -4.68, -2.5]) {
    for (const side of [-1, 1])
      part(plant, base, x + side * 0.9, 2.56, -4.47, 0.07, 0.32, 1.12);
    part(plant, metal, x, 2.68, -4.44, 2.13, 0.08, 1.1);
    part(plant, cold, x, 2.61, -3.86, 1.86, 0.05, 0.05);
  }
  // Fresh produce shelving and stainless prep tables.
  for (const x of [-6.76, -4.65, -2.54]) {
    for (const offset of [-0.97, 0.97])
      for (const z of [-4.87, -3.91])
        part(plant, base, x + offset, 1.24, z, 0.084, 2.48, 0.084);
    for (let level = 0; level < 3; level++) {
      const y = 0.23 + level * 0.73;
      part(plant, metal, x, y, -4.39, 2.06, 0.1, 1.16);
      part(plant, orange, x, y, -3.79, 2.04, 0.08, 0.04);
    }
  }
  part(plant, metal, -6.37, 0.43, -1.56, 2.18, 0.86, 1.99, rounded);
  for (let j = 0; j < 3; j++) {
    const x = -7.02 + j * 0.65;
    part(plant, base, x, 0.87, -1.58, 0.59, 0.046, 1.55);
    for (const side of [-1, 1]) {
      part(plant, metal, x + 0.285 * side, 0.93, -1.58, 0.024, 0.12, 1.58);
      part(plant, metal, x, 0.93, -1.58 + 0.78 * side, 0.58, 0.12, 0.024);
    }
  }
  const prep = belt(plant, surface, -1.74, -1.68, 7.36);
  const prepMeter = scanner(plant, -3.35, -1.68, blue);

  // Cooking kettles, vent hood, utility pipes and ovens.
  const lip = new T.TorusGeometry(0.76, 0.043, 10, 64);
  const pot = new T.CylinderGeometry(0.5, 0.49, 1, 64);
  const liquid = [];
  for (const [index, x] of kettleCenters.entries()) {
    for (const [y, w, h, c] of [
      [0.3, 1.35, 0.52, base],
      [0.92, 1.7, 0.86, metal],
      [0.56, 1.72, 0.045, base],
      [0.61, 1.72, 0.025, metal],
      [1.29, 1.72, 0.035, rubber],
      [1.37, 1.77, 0.12, metal],
      [1.434, 1.55, 0.024, rubber],
    ])
      part(plant, c, x, y, -3.22, w, h, w, pot);
    part(plant, metal, x, 1.45, -3.22, 1, 1, 1, lip).rotation.x = Math.PI / 2;
    const soup = part(
      plant,
      broth(Math.round(x * 100), index),
      x,
      1.45,
      -3.22,
      1,
      1,
      1,
      new T.CircleGeometry(0.712, 64),
    );
    soup.rotation.x = -Math.PI / 2;
    soup.castShadow = false;
    liquid.push(soup);
    // Hinges and raised lids leave a clear view of the active kettle.
    const hinge = group(plant, x, 1.49, -3.98);
    hinge.rotation.x = -[1.23, 0.52, 1.46][index];
    part(hinge, metal, 0, 0, 0.76, 1.51, 0.06, 1.51, pot);
    part(hinge, metal, 0, 0.044, 0.76, 1.4, 0.05, 1.4, pot);
    part(hinge, metal, 0, -0.036, 0.76, 0.92, 0.028, 0.92, pot);
    for (const side of [-1, 1]) {
      part(hinge, base, side * 0.19, 0.116, 1.17, 0.04, 0.125, 0.05);
      part(hinge, base, side * 0.17, 0.012, 0.102, 0.09, 0.066, 0.34);
    }
    part(hinge, rubber, 0, 0.181, 1.17, 0.48, 0.061, 0.069, rounded);
    part(plant, metal, x, 1.47, -4.015, 0.12, 0.6, 0.12, cylinder).rotation.z =
      Math.PI / 2;
    part(
      plant,
      metal,
      x + 0.41,
      0.83,
      -2.42,
      0.105,
      0.3,
      0.105,
      cylinder,
    ).rotation.x = Math.PI / 2;
    part(plant, metal, x + 0.41, 0.72, -2.28, 0.102, 0.3, 0.102, cylinder);
    part(plant, blue, x + 0.41, 0.94, -2.29, 0.23, 0.048, 0.06, rounded);

    for (let i = 0; i < 12; i++) {
      const angle = (i * Math.PI) / 6;
      part(
        plant,
        metal,
        x + Math.cos(angle) * 0.81,
        1.44,
        -3.22 + Math.sin(angle) * 0.81,
        0.052,
        0.04,
        0.052,
        cylinder,
      );
    }
    for (const side of [-1, 1]) {
      part(
        plant,
        metal,
        x + side * 0.8,
        1.02,
        -3.18,
        0.16,
        0.24,
        0.46,
        rounded,
      );
      part(plant, rubber, x + side * 0.53, 0.18, -2.68, 0.16, 0.36, 0.16);
    }
    part(plant, white, x + 0.48, 1.62, -3.75, 0.07, 0.32, 0.07, cylinder);
    part(plant, metal, x + 0.48, 1.79, -3.59, 0.07, 0.07, 0.4);
    part(plant, white, x, 0.76, -2.36, 0.6, 0.4, 0.17, rounded);
    part(plant, base, x, 0.79, -2.26, 0.43, 0.24, 0.03);
    for (let i = 0; i < 3; i++)
      part(
        plant,
        i === 2 ? amber : mint,
        x - 0.13 + i * 0.13,
        0.79,
        -2.24,
        0.075,
        0.085,
        0.01,
      );
    part(
      plant,
      metal,
      x - 0.37,
      1.12,
      -2.44,
      0.18,
      0.04,
      0.18,
      cylinder,
    ).rotation.x = Math.PI / 2;
    part(
      plant,
      cold,
      x - 0.37,
      1.12,
      -2.414,
      0.139,
      0.012,
      0.139,
      cylinder,
    ).rotation.x = Math.PI / 2;
    part(plant, base, x - 0.356, 1.138, -2.406, 0.018, 0.08, 0.01).rotation.z =
      -0.63;
    part(plant, metal, x - 0.78, 1.53, -4.28, 0.11, 2.95, 0.11, cylinder);
    part(plant, metal, x - 0.78, 2.06, -3.93, 0.11, 0.11, 0.73);
  }
  part(plant, metal, 3.55, 2.7, -4.59, 6.6, 0.53, 0.92, rounded);
  part(plant, base, 3.55, 2.55, -4.11, 6.39, 0.18, 0.03);
  for (const x of kettleCenters)
    part(plant, cold, x, 2.697, -4.114, 1.74, 0.048, 0.065);
  for (let i = 0; i < 30; i++)
    part(plant, metal, 0.52 + i * 0.21, 2.55, -4.08, 0.045, 0.18, 0.04);
  for (const x of [1.41, 5.68]) {
    part(plant, metal, x, 3.27, -4.66, 0.8, 0.64, 0.65);
    part(plant, metal, x, 3.59, -5.07, 0.8, 0.38, 1.48);
    for (const h of [2.98, 3.14, 3.5])
      part(plant, base, x, h, -4.66, 0.84, 0.034, 0.69);
  }
  for (const z of [-3.88, -2.36]) {
    part(plant, metal, 7.19, 1.12, z, 1.22, 2.24, 1.37, rounded);
    for (let i = 0; i < 12; i++)
      part(plant, base, 7.803, 0.3 + 0.06 * i, z, 0.012, 0.024, 0.78);
    part(plant, base, 7.795, 1.81, z, 0.036, 0.41, 0.315);
    part(plant, metal, 7.68, 1.24, z + 0.745, 0.073, 0.98, 0.09, rounded);
    part(plant, rubber, 7.13, 1.14, z + 0.7, 0.91, 1.72, 0.05);
    for (let i = 0; i < 6; i++)
      part(plant, metal, 7.09, 0.69 + i * 0.21, z + 0.74, 0.68, 0.042, 0.03);
    part(plant, mint, 7.26, 1.83, z + 0.747, 0.41, 0.09, 0.04);
  }
  const transfer = belt(plant, surface, 2.46, -0.78, 1.91, Math.PI / 2);
  const packing = belt(plant, surface, 2.33, 1.46, 8.25);
  const packMeter = scanner(plant, 2.85, 1.46, jade);
  const dispatchBelt = belt(plant, surface, -3.87, 1.46, 4.15);
  const dispatchMeter = scanner(plant, -4.24, 1.46, blue);
  makeSign(
    plant,
    "出库复核",
    -4.24,
    1.68,
    2.13,
    0.86,
    0.25,
    "#15344c",
    "#d8f5ff",
  );
  for (const x of [-5.81, -2.03]) {
    part(plant, orange, x, 0.47, 2.06, 0.12, 0.94, 0.12, cylinder);
    part(plant, cold, x, 0.93, 2.06, 0.13, 0.08, 0.13, cylinder);
  }
  boundary(plant, 3.01, 3.86, 6.19, 2.05, "#8facbe");
  for (let i = 0; i < 11; i++)
    part(plant, "#8facbe", 0.21 + i * 0.54, 0.02, 4.68, 0.23, 0.012, 0.046);
  // Dispatch lane, staging pallets and refrigerated truck.
  for (const z of [2.41, 5.01]) {
    part(plant, "#f2c56f", -4, 0.015, z, 7.4, 0.024, 0.057);
    for (let i = 0; i < 4; i++)
      part(plant, white, -7.42 + i * 0.33, 0.017, z - 0.26, 0.15, 0.03, 0.31);
  }
  for (let i = 0; i < 9; i++)
    part(plant, white, -7.39 + i * 0.81, 0.02, 3.77, 0.48, 0.02, 0.047);
  {
    const x = -6.93;
    part(plant, "#be9155", x, 0.13, 1.19, 1.48, 0.21, 1.51);
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 2; k++)
        for (let l = 0; l < 2; l++)
          tray(
            plant,
            x - 0.34 + l * 0.68,
            0.24 + j * 0.26,
            0.86 + k * 0.59,
            blue,
          );
  }
  const { root: truck, bed } = vehicleModel();
  bed.rotation.y = Math.PI;
  bed.position.x = -1.22;
  truck.position.set(-3.8, 0, 3.75);
  truck.rotation.y = Math.PI;
  const shell = group(truck);
  part(shell, white, -0.62, 1.51, 0, 3.78, 1.43, 1.72, rounded);
  const rim = new T.TorusGeometry(0.245, 0.027, 6, 32);
  for (const side of [-1, 1]) {
    for (const x of [-1.68, 1.93]) {
      part(truck, metal, x, 0.45, side * 0.932, 1, 1, 1, rim);
      part(
        truck,
        metal,
        x,
        0.45,
        side * 0.95,
        0.18,
        0.067,
        0.18,
        cylinder,
      ).rotation.x = Math.PI / 2;
      for (let n = 0; n < 8; n++) {
        const theta = (n * Math.PI) / 4;
        part(
          truck,
          rubber,
          x + 0.17 * Math.cos(theta),
          0.45 + 0.17 * Math.sin(theta),
          side * 0.93,
          0.066,
          0.016,
          0.066,
          cylinder,
        ).rotation.x = Math.PI / 2;
      }
    }
    part(truck, base, 1.96, 1.04, side * 0.758, 0.75, 0.012, 0.013);
    part(truck, base, 1.56, 1.22, side * 0.757, 0.009, 0.79, 0.012);
    part(truck, rubber, 1.91, 0.955, side * 0.763, 0.14, 0.05, 0.019);
    for (const y of [0.87, 2.14])
      part(shell, metal, -0.61, y, side * 0.87, 3.73, 0.061, 0.052);
    for (const x of [-2.37, 1.12])
      part(shell, metal, x, 1.51, side * 0.871, 0.063, 1.29, 0.044);
    for (let n = 0; n < 9; n++)
      part(
        shell,
        n % 2 ? "#cd5834" : white,
        -2.29 + n * 0.404,
        0.94,
        side * 0.888,
        0.367,
        0.066,
        0.017,
      );
    for (const x of [-2.46, -1.98, -1.52]) {
      part(shell, metal, x, 1.56, side * 0.876, 0.028, 0.98, 0.018);
    }
    part(truck, rubber, 2.13, 1.4, side * 0.92, 0.12, 0.28, 0.13, rounded);
    part(truck, metal, 2.16, 1.46, side * 0.83, 0.046, 0.05, 0.35);
    part(truck, amber, -2.5, 0.82, side * 0.65, 0.04, 0.12, 0.18);
  }
  for (const z of [-0.73, -0.32, 0.32, 0.73]) {
    part(shell, metal, -2.528, 1.53, z, 0.038, 1.35, 0.043);
    for (const y of [0.99, 1.65, 2.1])
      part(shell, base, -2.556, y, z, 0.025, 0.06, 0.105);
  }
  part(shell, rubber, -2.52, 1.48, 0, 0.02, 1.38, 0.02);
  for (let i = 0; i < 6; i++)
    part(shell, "#a5bfca", -0.63, 2.22, -0.62 + i * 0.245, 3.38, 0.036, 0.035);
  part(shell, base, 1.325, 1.811, 0, 0.18, 0.65, 1.35, rounded);
  for (let i = 0; i < 5; i++)
    part(shell, metal, 1.427, 1.62 + i * 0.096, 0, 0.03, 0.041, 1.28);
  part(shell, enamel, -0.62, 1.16, -0.872, 3.55, 0.14, 0.025);
  part(shell, safetyYellow, -0.62, 1.06, -0.872, 3.55, 0.034, 0.025);
  makeSign(
    shell,
    "永 联 央 厨",
    -0.62,
    1.68,
    -0.895,
    2.55,
    0.56,
    "#e8eaeb",
    "#142b32",
    Math.PI,
  );
  for (const x of [-0.8, -7.7])
    for (const z of [2.53, 4.96]) {
      part(plant, orange, x, 0.32, z, 0.15, 0.64, 0.15, cylinder);
      part(plant, rubber, x, 0.43, z, 0.16, 0.14, 0.16, cylinder);
    }
  shell.removeFromParent();
  bake(shell);
  bake(truck);
  truck.add(shell);
  // Only the floor contact shadow moves with the truck.
  truck.traverse((o) => (o.castShadow = false));
  bake(plant);
  return {
    truck,
    shell,
    prep,
    transfer,
    packing,
    dispatchBelt,
    liquid,
    prepMeter,
    packMeter,
    dispatchMeter,
  };
}

export function createLine(host, pins, select, enablePacker, inspect) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  host.append(renderer.domElement);
  const scene = new T.Scene();
  const viewDistance = 22;
  const camera = new T.PerspectiveCamera(40, 1, 0.25, 115);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 5;
  controls.maxDistance = 37;
  controls.maxPolarAngle = 1.32;
  controls.minPolarAngle = 0.02;
  controls.enableDamping = true;
  scene.environment = kitchenLighting(renderer);
  scene.environmentIntensity = 0.59;
  scene.environmentRotation.y = 1.48;
  const sun = new T.DirectionalLight(0xfff5e6, 2.7);
  sun.position.set(-11, 16, -5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -13,
    right: 13,
    top: 13,
    bottom: -13,
    near: 1,
    far: 52,
  });
  sun.shadow.normalBias = 0.02;
  sun.shadow.bias = -0.0002;
  const rim = new T.DirectionalLight(0xc5e2ef, 1.32);
  rim.position.set(5, 6, -9);
  scene.add(sun, rim, new T.HemisphereLight(0xdef4ff, 0x6889be, 0.32));
  scene.background = new T.Color(0x272d31);
  scene.fog = new T.Fog(0x272d31, 35, 65);
  const rear = group(scene);
  backWall(rear);
  const plant = group(scene);
  const surface = conveyorSurface();
  const {
    prep,
    transfer,
    packing,
    dispatchBelt,
    liquid,
    prepMeter,
    packMeter,
    dispatchMeter,
    truck,
    shell,
  } = buildPlant(plant, surface);
  const loader = new T.TextureLoader();
  function floorTexture(url) {
    const texture = loader.load(url, () => {
      dirty = true;
    });
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.repeat.set(18, 18);
    texture.anisotropy = 4;
    return texture;
  }
  const grain = floorTexture(floorGrain);
  const finish = floorTexture(normalFloor);
  finish.repeat.set(30, 30);
  const floor = new T.Mesh(
    new T.PlaneGeometry(140, 140),
    new T.MeshStandardMaterial({
      color: 0x697885,
      roughnessMap: grain,
      roughness: 0.46,
      normalMap: finish,
      normalScale: new T.Vector2(0.55, 0.55),
      metalness: 0.18,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const contact = document.createElement("canvas");
  contact.width = contact.height = 128;
  const c = contact.getContext("2d");
  const shade = c.createRadialGradient(64, 64, 8, 64, 64, 64);
  shade.addColorStop(0, "#000000ed");
  shade.addColorStop(0.54, "#000000ac");
  shade.addColorStop(1, "#00000000");
  c.fillStyle = shade;
  c.fillRect(0, 0, 128, 128);
  const shadowMap = new T.CanvasTexture(contact);
  function pool(x, y, z, w, d, color, opacity, light = false) {
    const mat = new T.MeshBasicMaterial({
      map: shadowMap,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: light ? T.AdditiveBlending : T.NormalBlending,
    });
    const plane = new T.Mesh(new T.PlaneGeometry(w, d), mat);
    plane.position.set(x, y, z);
    plane.rotation.x = -Math.PI / 2;
    scene.add(plane);
    return plane;
  }
  pool(0, 0.006, -5.1, 26, 3.2, 0x000000, 0.76);
  for (const [x, z, w, d] of [
    [-4.5, -4, 10, 4],
    [-6.37, -1.56, 3.6, 3.5],
    [1.25, 1.46, 16, 2.4],
    [-2, -1.68, 10, 2],
    [7.19, -3, 2.5, 5],
    ...kettleCenters.map((x) => [x, -3.22, 3.3, 3]),
  ])
    pool(x, 0.008, z, w, d, 0x000000, 0.83);
  pool(1.1, 0.012, 1.43, 16, 2, 0xffffff, 0.1, true);
  pool(-2, 0.012, -1.68, 8, 1.75, 0xc8ecff, 0.12, true);
  const workLight = new T.PointLight(0xd5f3ff, 7, 5.8);
  workLight.position.set(3.61, 3.1, -2.07);
  const prepLight = new T.PointLight(0xeaf7ff, 12, 6);
  prepLight.position.set(-4.6, 2.8, -2.6);
  scene.add(workLight, prepLight);
  reflectWorkshop(renderer, scene, metal);
  scene.add(truck);
  const truckShadow = pool(-3.8, 0.008, 3.75, 7.8, 3.5, 0x000000, 0.83);
  const cargo = [];
  function dock(state) {
    truck.position.x = truckShadow.position.x =
      -3.8 - 8 * (state?.exit ?? 0) ** 2;
    shell.visible = !state || state.exit > 0;
    const count = shell.visible ? 0 : state.count;
    while (cargo.length < count) {
      const box = tray(truck, 0, 0, 0, cargo.length % 2 ? jade : blue);
      box.traverse((o) => (o.castShadow = false));
      cargo.push(box);
    }
    const columns = Math.max(1, Math.min(5, Math.ceil(count / 2)));
    const layers = Math.ceil(count / (2 * columns));
    cargo.forEach((box, i) => {
      const movement = T.MathUtils.smoothstep(
        (state?.progress ?? 0) * count - i,
        0,
        1,
      );
      box.visible = i < count && movement > 0;
      if (!box.visible) return;
      const layer = Math.floor(i / (2 * columns));
      const x = 1.12 - (((Math.floor(i / 2) % columns) + 0.5) * 3.45) / columns;
      const y = 0.9 + layer * (1.08 / layers);
      box.scale.set(0.99, Math.min(1.9, 4 / layers), 1.43);
      box.position.set(
        T.MathUtils.lerp(-3.15, x, movement),
        y + Math.sin(movement * Math.PI) * 0.39,
        i % 2 ? 0.35 : -0.35,
      );
    });
  }
  const bay = group(scene);
  const decal = makeSign(
    bay,
    "＋ 备用打包位",
    3.08,
    0.031,
    3.77,
    3.1,
    0.76,
    "#30373b",
    "#f7f8ef",
  );
  decal.rotation.x = -Math.PI / 2;
  for (const x of [0.14, 5.88])
    for (const z of [3.04, 4.61]) {
      part(bay, safetyYellow, x, 0.032, z, 0.06, 0.029, 0.44);
      part(
        bay,
        safetyYellow,
        x < 3 ? x + 0.2 : x - 0.2,
        0.032,
        z < 4 ? z - 0.2 : z + 0.2,
        0.42,
        0.031,
        0.058,
      );
    }
  const extra = group(scene);
  const auxiliary = belt(extra, surface, 3, 3.8, 5.6);
  const packer = group(extra, 2.85, 0, 3.8);
  const auxMeter = scanner(packer, 0, 0, jade);
  bake(packer);
  packer.removeFromParent();
  bake(extra);
  extra.add(packer);
  const warning = group(scene);
  boundary(warning, 6.13, -0.04, 3.49, 1.98, amber);
  const heat = new T.Mesh(
    new T.PlaneGeometry(3.48, 1.95),
    new T.MeshBasicMaterial({
      color: 0xff5b12,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  heat.rotation.x = -Math.PI / 2;
  heat.position.set(6.13, 0.03, -0.04);
  warning.add(heat);
  const lamp = new T.PointLight(0xff671f, 16, 4);
  lamp.position.set(6.1, 1.85, 0.05);
  warning.add(lamp);
  const guide = new T.PointLight(0x55c8e5, 9, 4);
  guide.position.set(2.85, 2.3, 3.82);
  extra.add(guide);
  extra.traverse((o) => (o.castShadow = false));
  const fault = group(scene);
  const alarm = new T.MeshBasicMaterial({ color: 0xff394e });
  boundary(fault, 3, 3.8, 5.9, 1.68, alarm);
  const faultLight = new T.PointLight(0xff132e, 26, 4.2);
  faultLight.position.set(2.85, 1.8, 3.8);
  fault.add(faultLight);
  const alertSign = makeSign(
    fault,
    "×  设备停机",
    2.85,
    3.22,
    3.8,
    2.75,
    0.63,
    "#8d182a",
    "#fffafa",
  );
  alertSign.rotation.x = -0.58;
  const crates = Array.from({ length: 45 }, (_, i) =>
    tray(
      scene,
      5 + (i % 4) * 0.74,
      0.06 + Math.floor(i / 12) * 0.27,
      -0.64 + (Math.floor(i / 4) % 3) * 0.59,
      orange,
    ),
  );
  for (const g of crates) g.traverse((o) => (o.castShadow = false));
  // A single dispatch job represents ten meals. Its position, status light
  // and focus ring are all reconstructed from the same clock when rewinding.
  const outgoing = tray(scene, 0, 0, 0, orange);
  const rack = reviewRack(scene);
  outgoing.traverse((o) => (o.castShadow = false));

  let tracked = null;
  const callout = document.getElementById("lot-callout");
  outgoing.scale.set(1.24, 1.3, 1.24);
  const signal = part(scene, mint, -5.87, 1.19, 1.46, 0.085, 0.075, 1.06);
  const glow = new T.PointLight(0xff8028, 4, 2.2);
  const ring = new T.Mesh(
    new T.RingGeometry(0.59, 0.64, 56),
    new T.MeshBasicMaterial({
      color: 0xffb95a,
      side: T.DoubleSide,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 5;
  scene.add(ring, glow);
  const vapor = new T.Group();
  scene.add(vapor);
  const cloudTexture = steamTexture();
  const wisps = Array.from({ length: 18 }, () => {
    const cloud = new T.Sprite(
      new T.SpriteMaterial({
        map: cloudTexture,
        toneMapped: false,
        depthWrite: false,
        transparent: true,
      }),
    );
    vapor.add(cloud);
    return cloud;
  });
  const routes = [
    [
      [-5.3, 0.93, -1.68],
      [1.24, 0.93, -1.68],
      [1.24, 0.93, -2.31],
    ],
    [
      [2.44, 1.06, -2.28],
      [2.44, 1.06, -0.57],
      [4.1, 1.06, -0.57],
      [4.1, 1.06, 1.46],
    ],
    [
      [4.1, 1.06, 1.46],
      [-1.58, 1.06, 1.46],
      [-1.58, 1.06, 2.42],
    ],
    [
      [4.1, 1.06, 1.46],
      [4.1, 1.06, 3.8],
      [0.17, 1.06, 3.8],
      [0.17, 1.06, 1.46],
    ],
  ].map((points) => {
    const path = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
      false,
      "catmullrom",
      0.11,
    );
    const line = new T.Mesh(new T.TubeGeometry(path, 64, 0.014, 6), mint);
    scene.add(line);
    const dots = Array.from({ length: 6 }, () =>
      part(scene, cold, 0, 0, 0, 0.11, 0.11, 0.11, rounded),
    );
    dots.forEach((dot) => (dot.castShadow = false));
    return { line, path, dots };
  });
  const moving = [
    tray(scene, 0, 0, 0, blue),
    tray(scene, 0, 0, 0, jade),
    tray(scene, 0, 0, 0, jade),
  ];
  moving.forEach((g) => g.traverse((o) => (o.castShadow = false)));
  const anchors = [
    [-5.5, 3.4, -3.6],
    [4.5, 3.95, -3.2],
    [6.3, 1.8, 0.35],
    [-4.21, 2.15, 1.47],
  ];
  const labels = anchors.map((pos, i) => {
    const b = document.createElement("button");
    b.onclick = () => select(i);
    pins.append(b);
    return { pos: new T.Vector3(...pos), b };
  });
  let pair = null,
    stacked = false,
    width = 0,
    height = 0;
  let flight = null,
    focus = -1,
    previous = 0,
    live = false,
    dirty = true;
  let inset = 0,
    targetInset = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const readout = document.querySelector(".readout");
  const flow = document.getElementById("flow");
  const opsRail = document.getElementById("ops-rail");
  let railWidth = 0,
    opsWidth = 0;
  function resize() {
    railWidth =
      flow.offsetHeight && host.clientWidth > 850
        ? readout.offsetLeft + readout.offsetWidth
        : 0;
    opsWidth = opsRail.offsetWidth ? host.clientWidth - opsRail.offsetLeft : 0;
    width = host.clientWidth;
    height = host.clientHeight;
    stacked =
      pair &&
      getComputedStyle(host).getPropertyValue("--stacked").trim() === "1";
    const w = pair && !stacked ? width / 2 : width,
      h = stacked ? height / 2 : height;
    renderer.setSize(width, height, false);
    frameCamera(w, h);
  }
  function frameCamera(w = width, h = height) {
    const reserved = pair || w <= 850 ? 0 : inset;
    // Pin the factory between the progress panel and the right-hand tools.
    const rail = pair || tracked ? 0 : railWidth;
    const left = rail ? rail + 6 : 0;
    const right = rail ? Math.max(78, opsWidth, reserved) : reserved;
    const span = tracked ? 6.6 : 10.4;
    const half = pair
      ? Math.max(8.65, (11.4 * h) / w)
      : Math.max(
          rail ? (6.15 * h) / (h - 220) : 7.32,
          (span * h) / (w - left - right),
        );
    // Leave room for the two result headers on short landscape screens.
    const pairLift = !stacked && h < 460 ? -0.7 : 0.45;
    const lift = tracked
      ? 0
      : pair
        ? pairLift
        : rail
          ? (half * 63) / h
          : Math.min(0.8, (half * 48) / h);
    // Keep the controls and focus point aligned across unequal side panels.
    camera.fov = T.MathUtils.radToDeg(2 * Math.atan(half / viewDistance));
    camera.setViewOffset(
      w,
      h,
      (right - left) / 2,
      (lift * h) / (2 * half),
      w,
      h,
    );
    dirty = true;
  }
  const stationViews = [
    { target: [-4.98, 1.18, -2.96], direction: [9, 10, 21] },
    { target: [3.61, 1.41, -3.22], direction: [-9, 8.6, 21] },
    { target: [3.57, 0.73, 1.6], direction: [6, 19, 24] },
    { target: [-3.65, 0.68, 0.87], direction: [2.25, 29, 8] },
    { target: [-3.85, 1.1, 3.75], direction: [10, 11, 21] },
  ];
  function view(index, instant = false) {
    focus = index;
    const station = stationViews[index];
    let target = new T.Vector3(0, 0.75, 0);
    let offset =
      width < 640 ? new T.Vector3(18, 21, 21) : new T.Vector3(7.5, 14.4, 26);
    let magnification = 1;
    if (index === -2) {
      offset.set(0, 31, 0.72);
      magnification = 0.97;
    } else if (station) {
      target.fromArray(station.target);
      offset.fromArray(station.direction);
      magnification = pair ? 2.02 : 1.88;
      if (index === 4) magnification = width < 610 ? 2.5 : 2.96;
      if (pair && index === 3) magnification = 2.7;
      if (!pair && index < 2 && width > 710) magnification = 2.65;
    }
    if (tracked) {
      target.copy(ring.position);
      if (index < 2) offset.set(7, 14, 23);
      magnification = 2.35;
    }
    flight = {
      target,
      position: offset.setLength(viewDistance / magnification).add(target),
    };
    if (instant || reduced.matches) move(1);
  }
  // Translate both ends of the camera rig to follow the lot while preserving
  // the viewing angle and zoom chosen with the orbit controls.
  function followLot() {
    const delta = ring.position.clone().sub(flight?.target ?? controls.target);
    if (delta.lengthSq() < 0.000001) return;
    flight ??= {
      target: controls.target.clone(),
      position: camera.position.clone(),
    };
    flight.target.copy(ring.position);
    flight.position.add(delta);
    if (reduced.matches) move(1);
  }
  function move(f) {
    controls.target.lerp(flight.target, f);
    camera.position.lerp(flight.position, f);
    if (camera.position.distanceTo(flight.position) < 0.005) flight = null;
    dirty = true;
  }
  controls.addEventListener("start", () => {
    flight = null;
    focus = -1;
    dirty = true;
  });
  controls.addEventListener("change", () => (dirty = true));
  let slowFrames = 0;
  function render(now) {
    const dt = now - previous;
    if (dt < 30 || document.hidden) return;
    previous = now;
    if (flight) move(1 - Math.exp(-Math.min(dt, 250) / 170));
    controls.update();
    if (!pair && (inset !== targetInset || (inset && dirty))) {
      inset +=
        (targetInset - inset) * (reduced.matches ? 1 : 1 - Math.exp(-dt / 105));
      if (Math.abs(inset - targetInset) < 0.6) inset = targetInset;
      frameCamera();
    }
    if (!dirty && (!live || reduced.matches)) return;
    dirty = false;
    // Measure sustained playback only. Retain full detail for paused inspection.
    if (slowFrames < 4) {
      slowFrames = live && dt > 72 && dt < 2000 ? slowFrames + 1 : 0;
    }
    const fastPreview = slowFrames >= 4 && live;
    // Cut away the tall window wall when orbiting behind the processing line.
    rear.visible = camera.position.z >= controls.target.z;
    if (pair) {
      const w = stacked ? width : Math.floor(width / 2);
      const h = stacked ? Math.floor(height / 2) : height;
      renderer.setScissorTest(true);
      pair.forEach(({ rows, t, plan }, i) => {
        const x = stacked ? 0 : w * i,
          y = stacked ? h * (1 - i) : 0;
        renderer.setViewport(x, y, w, h);
        renderer.setScissor(x, y, w, h);
        apply(rows, t, plan);
        renderView(w, h, fastPreview);
      });
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      return;
    }
    renderView(width, height, fastPreview);
    if (tracked) {
      const point = ring.position.clone().project(camera);
      const x = ((1 + point.x) * width) / 2;
      const y = ((1 - point.y) * height) / 2;
      const distance = -ring.position
        .clone()
        .applyMatrix4(camera.matrixWorldInverse).z;
      const radius =
        (0.64 * ring.scale.x * height * camera.projectionMatrix.elements[5]) /
        (2 * distance);
      const top = y - radius - 24;
      callout.style.visibility =
        top < (height < 400 ? 84 : 104) || y > height || Math.abs(point.x) > 0.9
          ? "hidden"
          : "visible";
      callout.style.left = x + "px";
      callout.style.top = top + "px";
      return;
    }
    const narrow = host.clientWidth < 630;
    const placed = [];
    for (const [i, { pos, b }] of labels.entries()) {
      const p = pos.clone().project(camera);
      const x = ((1 + p.x) * host.clientWidth) / 2;
      const y = ((1 - p.y) * host.clientHeight) / 2 - (narrow ? 9 : 18);
      const width = b.offsetWidth || (i === 2 ? 115 : 60);
      const left = Math.max(
        width / 2 + 5,
        Math.min(host.clientWidth - width / 2 - 5, x),
      );
      const top = Math.max(narrow ? 160 : 112, y);
      const overlaps = placed.some(
        (r) =>
          Math.abs(left - r.left) < (width + r.width) / 2 + 3 &&
          Math.abs(top - r.top) < 36,
      );
      b.style.visibility =
        (focus >= 0 && focus !== i) ||
        overlaps ||
        Math.abs(p.x) > 1.05 ||
        Math.abs(p.y) > 1
          ? "hidden"
          : "visible";
      if (b.style.visibility === "visible") placed.push({ left, top, width });
      b.style.left = left + "px";
      b.style.top = top + "px";
    }
  }
  // Click the actual equipment or slide the spare scanner along its own rails.
  const canvas = renderer.domElement;
  const ray = new T.Raycaster();
  const slidePlane = new T.Plane(new T.Vector3(0, 1, 0), -1.5);
  const cursor = new T.Vector3();
  let press = null;
  function pointRay(e) {
    const r = canvas.getBoundingClientRect();
    let x = (e.clientX - r.left) / r.width;
    let y = (e.clientY - r.top) / r.height;
    let side;
    if (pair) {
      side = Number((stacked ? y : x) >= 0.5);
      if (stacked) y = 2 * y - side;
      else x = 2 * x - side;
    }
    ray.setFromCamera(new T.Vector2(2 * x - 1, 1 - 2 * y), camera);
    return side;
  }
  function movable() {
    return (
      !pair &&
      extra.visible &&
      !document.body.classList.contains("guiding") &&
      ray.intersectObject(packer, true).length > 0
    );
  }
  function slide(x) {
    packer.position.x = T.MathUtils.clamp(x, 0.95, 5.05);
    guide.position.x = packer.position.x;
    dirty = true;
  }
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (
        tracked ||
        e.button !== 0 ||
        !e.isPrimary ||
        document.body.classList.contains("guiding")
      ) {
        press = null;
        return;
      }
      pointRay(e);
      const dragging = movable() && ray.ray.intersectPlane(slidePlane, cursor);
      press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dragging,
        offset: packer.position.x - cursor.x,
      };
      if (dragging) {
        flight = null;
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = "grabbing";
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  canvas.addEventListener("pointermove", (e) => {
    if (tracked || pair || document.body.classList.contains("guiding")) return;
    pointRay(e);
    if (!press) {
      canvas.style.cursor = movable()
        ? "ew-resize"
        : bay.visible && ray.intersectObject(decal).length
          ? "pointer"
          : "";
      return;
    }
    if (!press.dragging || e.pointerId !== press.id) return;
    if (ray.ray.intersectPlane(slidePlane, cursor))
      slide(cursor.x + press.offset);
  });
  function release(e) {
    if (!press || e.pointerId !== press.id) return;
    const start = press;
    press = null;
    canvas.style.cursor = "";
    if (
      e.type === "pointercancel" ||
      Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5
    )
      return;
    if (tracked) return;
    if (start.dragging) {
      select(2);
      return;
    }
    const side = pointRay(e);
    // Both viewports share the same meshes. Restore the clicked plan before picking.
    if (pair) {
      const { rows, t, plan } = pair[side];
      apply(rows, t, plan);
      scene.updateMatrixWorld(true);
    }
    if (
      !pair &&
      ray
        .intersectObject(truck, true)
        .some((hit) => hit.object.visible && hit.object.parent.visible)
    ) {
      document.getElementById("fleet-open").click();
      return;
    }
    const parcels = [...crates, ...rack.trays, ...moving, outgoing].filter(
      (g) => g.visible,
    );
    const hit = ray.intersectObjects(
      extra.visible ? [plant, extra, ...parcels] : [plant, ...parcels],
      true,
    )[0];
    const lot = hit?.object.parent.userData.lot;
    if (Number.isInteger(lot) && lot >= 0) {
      inspect(lot, side);
      return;
    }
    if (pair) return;
    if (
      bay.visible &&
      (!hit || hit.point.y < 0.15) &&
      ray.intersectObject(decal).length
    ) {
      enablePacker();
      return;
    }
    if (!hit || hit.point.y < 0.15) return;
    const { x, z } = hit.point;
    const back = z < -0.97;
    select(back ? (x < 0.1 ? 0 : 1) : x < -1.75 ? 3 : 2);
  }
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  const renderView = workshopRenderer(renderer, scene, camera);
  fitEquipment(plant, rear)
    .then(() => {
      renderer.shadowMap.needsUpdate = true;
      dirty = true;
    })
    .catch((error) => console.warn("车间附属模型未加载", error));
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(flow);
  observer.observe(opsRail);
  resize();
  view(-1, true);
  controls.update();
  renderer.setAnimationLoop(render);
  function advance(map, meter, turns, progress) {
    // Whole turns keep the seam continuous from one job to the next.
    map.offset.x = turns * (progress ?? 0);
    meter.visible = progress !== undefined;
    meter.scale.x = 0.36 * (progress ?? 0);
  }
  function runEquipment(rows, t) {
    const cooking = rows[1].active[0];
    advance(prep, prepMeter, -4, rows[0].active[0]);
    transfer.offset.x = cooking ?? 0;
    advance(packing, packMeter, 5, rows[2].active[0]);
    advance(auxiliary, auxMeter, 3, rows[2].active[1]);
    advance(dispatchBelt, dispatchMeter, 3, rows[3].active[0]);
    vapor.visible = cooking !== undefined;
    for (const [i, soup] of liquid.entries()) {
      soup.visible = vapor.visible;
      soup.rotation.z =
        (i === 1 ? -1 : 1) * (rows[1].done / lotSize + (cooking ?? 0)) * 0.46;
    }
    if (!vapor.visible) return;
    wisps.forEach((cloud, i) => {
      const phase = (t / 96 + i * 0.237) % 1;
      const drift = phase * 5.2 + i * 1.53;
      const width = (0.67 + phase * 0.74) * (i % 3 === 1 ? 0.68 : 1);
      cloud.position.set(
        kettleCenters[i % 3] + 0.24 * Math.sin(drift),
        1.49 + phase * 1.27,
        -3.22 + 0.25 * Math.cos(drift) - phase * 0.42,
      );
      cloud.scale.set(width, width * 1.44, 1);
      cloud.material.rotation = 0.36 * Math.sin(drift);
      cloud.material.opacity =
        (i % 3 === 1 ? 0.22 : 0.44) * Math.sin(Math.PI * phase);
    });
  }
  function apply(rows, t, plan) {
    const offline = plan.faultAt != null && t >= plan.faultAt;
    const activePlan =
      plan.resume && t < plan.resume.time ? plan.resume.plan : plan;
    const open = activePlan.extra && t >= activePlan.opening;
    fault.visible = offline;
    prepMeter.userData.indicate(rows[0]);
    packMeter.userData.indicate(rows[2]);
    auxMeter.userData.indicate(rows[2], offline);
    dispatchMeter.userData.indicate(rows[3]);
    guide.visible = !offline;
    faultLight.intensity = offline ? 28 + 6 * Math.sin(t / 45) : 0;
    lamp.intensity = 16 + Math.min(22, rows[2].queue / 12);
    heat.material.opacity = 0.22 + Math.min(0.35, rows[2].queue / 900);
    const dispatch = rows[3];
    const progress = dispatch.active[0];
    outgoing.visible = progress !== undefined;
    const lastBatch = dispatch.processing[0] === plan.events[3].length - 1;
    const finished = dispatch.done === plan.demand;
    ring.scale.setScalar(1);
    ring.visible = outgoing.visible && lastBatch;
    glow.visible = ring.visible || finished;
    signal.material = finished ? mint : amber;
    glow.color.set(finished ? 0x42ffcb : 0xff8028);
    glow.position.set(-5.75, 1.58, 1.46);
    if (outgoing.visible) {
      const x = -1.76 - progress * 4.08;
      outgoing.position.set(x, 0.83, 1.46);
      glow.position.x = x;
      ring.position.set(x, 1.03, 1.46);
    }
    runEquipment(rows, t);
    extra.visible = open || offline || rows[2].active[1] !== undefined;
    bay.visible = !extra.visible && !pair;
    if (!open && canvas.style.cursor === "ew-resize") canvas.style.cursor = "";

    const queue = rows[2].queue;
    warning.visible = queue > 0;
    crates.forEach((c, i) => {
      c.visible = i < rows[2].waiting.length;
      c.userData.lot = rows[2].waiting[i];
    });
    rack.update(dispatch);
    outgoing.userData.lot = dispatch.processing[0];
    if (!pair)
      labels.forEach(({ b }, i) => {
        const s = rows[i];
        const name = stations[i].name;
        const text =
          i === 3 && s.done === plan.demand
            ? "全部出库"
            : s.queue
              ? name + " · 积压 " + s.queue + " 份"
              : i === 2 && open
                ? "打包 · 双工位"
                : name;
        const caption =
          i === 2 && offline ? "停机 1 台 · 排队 " + s.queue + " 份" : text;
        b.classList.toggle("fault", i === 2 && offline);
        if (b.textContent !== caption) b.textContent = caption;
        b.classList.toggle("hot", s.queue > 0);
      });
    routes.forEach(({ dots, line, path }, i) => {
      line.visible =
        i === 3
          ? open && rows[2].done < plan.demand
          : rows[i].active.length > 0 || rows[i].queue > 0;
      dots.forEach((dot, j) => {
        dot.visible = line.visible;
        if (line.visible)
          dot.position.copy(path.getPointAt((t / 162 + j / dots.length) % 1));
      });
    });
    moving.forEach((g, i) => {
      const station = i === 0 ? 0 : 2;
      const lane = i === 0 ? 0 : i - 1;
      const progress = rows[station].active[lane];
      g.userData.lot = rows[station].processing[lane];
      g.visible = progress !== undefined;
      if (g.visible)
        g.position.set(
          i === 0
            ? -5 + progress * 5.9
            : i === 1
              ? 5.92 - progress * 7.6
              : 5.3 - progress * 5.02,
          0.83,
          [-1.68, 1.46, 3.8][i],
        );
    });
    if (tracked) {
      const { step, index, done } = tracked;
      ring.visible = true;
      ring.material.color.set(done ? 0x55f4cf : 0xffb95a);
      if (done) {
        // Top front-right tray on the dispatch pallet.
        ring.position.set(-6.59, 0.89, 1.45);
        ring.scale.setScalar(0.76);
      } else if (step.waiting) {
        ring.scale.setScalar(0.72);
        const trays = step.station === 3 ? rack.trays : crates;
        const slot = rows[step.station].waiting.indexOf(index);
        // Long queues exceed the physical tray slots in the schematic.
        if (step.station === 1) ring.position.set(1.6, 1.4, -3.22);
        else
          ring.position.copy(trays[Math.min(slot, trays.length - 1)].position);
      } else if (step.station === 0) ring.position.copy(moving[0].position);
      else if (step.station === 1) ring.position.set(3.61, 1.56, -3.22);
      else if (step.station === 2)
        ring.position.copy(moving[step.lane + 1].position);
      else ring.position.copy(outgoing.position);
      ring.position.y += 0.16;
      glow.visible = true;
      glow.position.copy(ring.position);
      glow.position.y += 0.55;
      glow.color.copy(ring.material.color);
    } else ring.material.color.set(0xffb95a);
  }
  return {
    view,
    resetLayout() {
      slide(2.85);
    },
    reserve(amount) {
      targetInset = amount;
      dirty = true;
    },
    update(rows, t, plan, playing, comparison, trace = null, loading = null) {
      dock(loading);
      const stepChanged = tracked?.step !== trace?.step;
      const changed =
        Boolean(pair) !== Boolean(comparison) ||
        Boolean(tracked) !== Boolean(trace);
      tracked = trace;
      pair = comparison;
      if (changed) resize();
      live = playing;
      if (!pair) apply(rows, t, plan);
      if (tracked) {
        if (stepChanged) view(tracked.step.station);
        else followLot();
      }
      dirty = true;
    },
  };
}
