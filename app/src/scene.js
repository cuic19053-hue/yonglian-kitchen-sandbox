import * as T from "three";
import { createField } from "./field.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  yardEnvironment,
  yardSurfaces,
  batchModel,
  contactPatch,
} from "./render-materials.js";
import {
  fitWorkshop,
  fitFleetLivery,
  makeSign,
  surfaceGrain,
} from "./equipment.js";
import { buildTotes } from "./cold-store.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export function createScene(host, layout, onNode, onManual, onVehicle) {
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(Math.max(1.35, devicePixelRatio), 1.8));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.setClearColor(0, 0);
  host.prepend(renderer.domElement);
  const cam = new T.OrthographicCamera(-16, 16, 9, -9, 0.1, 180);
  const ctl = new OrbitControls(cam, renderer.domElement);
  ctl.enableDamping = true;
  ctl.enablePan = false;
  ctl.minZoom = 0.65;
  ctl.maxZoom = 2.8;
  ctl.maxPolarAngle = Math.PI * 0.445;
  ctl.minPolarAngle = 0.05;
  let flight = null,
    dirty = true;
  ctl.addEventListener("start", () => {
    flight = null;
    onManual();
  });
  ctl.addEventListener("change", () => (dirty = true));
  const hemi = new T.HemisphereLight(0xd5e2e7, 0x718270, 1.05);
  scene.add(hemi);
  const environment = yardEnvironment(renderer);
  scene.environment = environment.reflections;
  scene.environmentRotation.y = 1.35;
  scene.environmentIntensity = 0.7;
  const surfaces = yardSurfaces(() => (dirty = true));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.83;
  const sun = new T.DirectionalLight(0xffefdb, 2.1);
  sun.position.set(-9, 19, 12);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -22,
    right: 22,
    top: 21,
    bottom: -21,
    far: 65,
  });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.00035;
  scene.add(sun);
  const ground = new T.Mesh(
    new T.PlaneGeometry(120, 120),
    new T.ShadowMaterial({ color: 0x465d69, opacity: 0.13 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.74;
  ground.receiveShadow = true;
  scene.add(ground);
  const model = new T.Group();
  scene.add(model);
  const materials = new Map(),
    cube = new T.BoxGeometry(),
    cyl = new T.CylinderGeometry(1, 1, 1, 24),
    leaf = new T.IcosahedronGeometry(1, 1);
  const panelCube = new T.BoxGeometry(1, 1, 1, 6, 3, 5);
  const grain = surfaceGrain();
  const metallic = new Set([
    0x637e88, 0x879b9d, 0xc4d1cc, 0xc9d4d4, 0x8da6a5, 0xa6b6b8, 0xb6c4c5,
    0xa3b9bc, 0x80939d,
  ]);
  const textured = new Set([
    0x465a62, 0xc1c8bf, 0x8e9c9d, 0xc9c6ad, 0xe1dbb8, 0xabc9d5, 0xe5e8df,
  ]);
  function mat(color) {
    if (color === 0x465a62) return surfaces.road;
    if (color === 0xc1c8bf) return surfaces.apron;
    if (!materials.has(color))
      materials.set(
        color,
        new T.MeshStandardMaterial({
          color,
          roughness: metallic.has(color) ? 0.32 : 0.76,
          metalness: metallic.has(color) ? 0.64 : 0,
          map: textured.has(color) ? grain : null,
        }),
      );
    return materials.get(color);
  }
  function part(p, geo, x, y, z, w, h, d, color) {
    const o = new T.Mesh(geo, mat(color));
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    o.castShadow = true;
    o.receiveShadow = true;
    p.add(o);
    return o;
  }
  function box(p, x, y, z, w, h, d, c) {
    return part(
      p,
      Math.max(w, h, d) > 3.8 ? panelCube : cube,
      x,
      y,
      z,
      w,
      h,
      d,
      c,
    );
  }
  function round(p, x, y, z, r, h, c) {
    return part(p, cyl, x, y, z, r, h, r, c);
  }
  function group(x = 0, z = 0) {
    const g = new T.Group();
    g.position.set(x, 0, z);
    model.add(g);
    return g;
  }
  function tree(x, z, s = 1) {
    const g = group(x, z);
    g.scale.setScalar(s);
    box(g, 0, 0.055, 0, 0.78, 0.1, 0.78, 0xc8cbc0);
    round(g, 0, 0.62, 0, 0.1, 1.2, 0x785f47);
    part(g, leaf, 0, 1.55, 0, 0.72, 0.95, 0.67, 0x487b58);
    part(g, leaf, -0.25, 1.35, 0.15, 0.53, 0.62, 0.51, 0x618461);
  }
  const steel = 0x637e88,
    white = 0xe4e9e4,
    frame = 0x557584,
    dark = 0x405664,
    ice = 0x7399ac,
    wall = 0xe5e8df;
  const W = layout.width,
    D = layout.depth;
  box(model, 0, -0.52, 0, W - 0.2, 0.28, D - 0.2, 0x8e9fa4);
  box(model, 0, -0.29, 0, W, 0.28, D, 0xd5dcdb);
  box(model, 0, -0.1, 0, W, 0.16, D, 0xc1c8bf);
  box(model, 0, -0.002, 2.25, W - 0.18, 0.056, 2.78, 0x465a62);
  box(model, 6.55, 0.012, -1.96, 2.1, 0.06, 7.8, 0x465a62);
  for (let x = -12.1; x < 12.4; x += 1.5)
    box(model, x, 0.035, 2.25, 0.76, 0.014, 0.065, 0xe0e2d8);
  for (let z = -5.15; z < 1.1; z += 1.45)
    box(model, 6.55, 0.048, z, 0.06, 0.014, 0.75, white);
  for (const z of [0.88, 3.6])
    box(model, 0, 0.05, z, W - 0.2, 0.13, 0.11, 0xdde0d4);
  for (let i = 0; i < 6; i++)
    box(model, 5.48, 0.06, 1.1 + i * 0.39, 0.68, 0.014, 0.19, white);
  for (let x = -5.6; x < 5.7; x += 2.1)
    box(model, x, 0.018, 5.55, 0.07, 0.028, 2.02, white);
  box(model, 0.15, 0.02, 6.6, 11.6, 0.03, 0.055, white);
  for (const [x, z, s] of [
    [-12.28, -5.9, 0.92],
    [-12.29, -3.9, 0.82],
    [-12.32, -1.8, 0.9],
    [-11.9, 5.5, 0.85],
    [11.9, -6.4, 0.8],
    [11.9, -0.9, 1.05],
    [12, 5.9, 0.92],
    [6.6, 6, 0.8],
    [-4.6, 6.65, 0.72],
    [0.1, 6.72, 0.8],
    [4.6, 6.6, 0.78],
    [4.9, -6, 0.9],
  ])
    tree(x, z, s);
  const nodes = layout.nodes;
  const buildings = [];
  function zone(id) {
    const [x, z] = nodes[id].position;
    const g = group(x, z);
    buildings.push(g);
    return g;
  }
  function slab(g, w, d, c) {
    box(g, 0, 0.16, 0, w, 0.34, d, 0x8e9c9d);
    box(g, 0, 0.36, 0, w - 0.06, 0.08, d - 0.08, c);
  }
  function industrial(g, w, d, shade) {
    slab(g, w, d, shade);
    box(g, 0, 1.76, -d / 2 + 0.07, w, 2.74, 0.17, wall);
    box(g, 0, 3.18, -d / 2 + 0.07, w + 0.08, 0.16, 0.24, frame);
    for (let x = -w / 2 + 0.2; g !== cold && x < w / 2; x += 1.2) {
      box(g, x + 0.33, 2.35, -d / 2 + 0.18, 0.86, 0.73, 0.07, ice);
      box(g, x + 0.33, 2.35, -d / 2 + 0.24, 0.035, 0.74, 0.045, white);
      box(g, x + 0.33, 1.96, -d / 2 + 0.22, 0.98, 0.075, 0.12, steel);
    }
    for (const x of [-w / 2 + 0.1, w / 2 - 0.1])
      for (const z of [-d / 2 + 0.12, d / 2 - 0.12])
        box(g, x, 1.86, z, 0.13, 2.95, 0.14, frame);
    box(g, 0, 3.29, d / 2 - 0.12, w, 0.16, 0.16, frame);
    for (const x of [-w / 2 + 0.1, w / 2 - 0.1])
      box(g, x, 3.29, 0, 0.15, 0.16, d, frame);
    box(g, 0, 0.58, d / 2 - 0.1, w, 0.36, 0.14, wall);
  }
  const cold = zone("cold");
  industrial(cold, 5.25, 5.7, 0xabc9d5);
  box(cold, -2.55, 1.83, 0, 0.19, 2.9, 5.7, 0xa4bdc8);
  for (let z = -2.4; z < 2.7; z += 0.27)
    box(cold, -2.65, 1.8, z, 0.055, 2.93, 0.047, 0xc4d4db);
  for (let z = -1.55; z < 2; z += 1.65) {
    for (let x = -1.65; x < 1.7; x += 1.2) {
      for (const post of [-0.39, 0, 0.39])
        box(cold, x + post, 0.482, z, 0.12, 0.15, 0.9, 0x877454);
      for (const slat of [-0.361, -0.18, 0, 0.18, 0.361])
        box(cold, x, 0.582, z + slat, 1.04, 0.052, 0.15, 0xb29973);
    }
  }
  for (const y of [0.49, 0.65])
    box(cold, 0, y, -2.7, 5.18, 0.042, 0.065, steel);
  for (let x = -2.4; x < 2.55; x += 0.62) {
    box(cold, x, 1.75, -2.716, 0.015, 2.53, 0.021, 0x94a7a7);
    for (const y of [0.8, 2.94])
      box(cold, x + 0.026, y, -2.69, 0.026, 0.026, 0.024, steel);
  }
  const prep = zone("prep");
  industrial(prep, 5.7, 5.7, 0xe1dbb8);
  for (let x = -2.55; x < 2.7; x += 0.76)
    box(prep, x, 0.405, 0, 0.023, 0.009, 5.5, 0xc5c6b1);
  for (let z = -2.44; z < 2.6; z += 0.76)
    box(prep, 0, 0.405, z, 5.53, 0.009, 0.025, 0xc5c6b1);
  function table(g, x, z, w, d) {
    for (const a of [-1, 1])
      for (const b of [-1, 1])
        box(
          g,
          x + a * (w / 2 - 0.09),
          0.77,
          z + b * (d / 2 - 0.09),
          0.09,
          0.77,
          0.09,
          steel,
        );
    box(g, x, 1.18, z, w, 0.14, d, 0xc4d1cc);
    box(g, x, 0.64, z, w - 0.16, 0.08, d - 0.15, 0x8da6a5);
  }
  for (const x of [-1.48])
    for (const z of [-1.35, 0.82]) {
      table(prep, x, z, 1.75, 0.94);
      for (let i = 0; i < 3; i++) {
        box(prep, x - 0.55 + i * 0.53, 1.29, z, 0.43, 0.065, 0.64, 0x789193);
        box(
          prep,
          x - 0.55 + i * 0.53,
          1.34,
          z,
          0.31,
          0.08,
          0.45,
          i === 1 ? 0x88a468 : 0xd9aa65,
        );
      }
    }
  for (let i = 0; i < 3; i++) {
    round(prep, -1.9 + i * 1.63, 0.94, -2.2, 0.47, 1, white);
    round(prep, -1.9 + i * 1.63, 1.48, -2.2, 0.49, 0.12, steel);
  }
  box(prep, 0, 2.66, -1.87, 4.5, 0.39, 0.93, 0xa6b6b8);
  for (let i = 0; i < 2; i++)
    round(prep, -1.1 + i * 2.2, 3.05, -1.87, 0.18, 0.56, steel);
  const dock = zone("dock");
  industrial(dock, 5.87, 4.2, 0xc9c6ad);
  for (let i = 0; i < 2; i++) {
    const x = -1.4 + i * 2.55;
    box(dock, x, 1.48, -1.93, 1.94, 2.1, 0.1, 0x80939d);
    for (let k = 0; k < 9; k++)
      box(dock, x, 0.55 + k * 0.23, -1.86, 1.9, 0.047, 0.07, 0xb2bfc0);
    box(dock, x, 2.65, -1.8, 1.06, 0.29, 0.1, 0xe5b958);
  }
  for (const [x, z, n] of [
    [-1.7, 0.65, 3],
    [0.55, -0.2, 2],
    [1.7, 0.84, 2],
  ]) {
    box(dock, x, 0.5, z, 1, 0.18, 0.89, 0x9d7f53);
    for (let j = 0; j < n; j++) {
      box(dock, x, 0.78 + j * 0.42, z, 0.95, 0.4, 0.84, 0xc7975d);
      box(dock, x, 0.8 + j * 0.42, z, 0.16, 0.41, 0.85, 0xe3c393);
    }
  }
  for (let x = -2.48; x < 2.6; x += 0.52) {
    const b = box(dock, x, 0.585, 2.11, 0.26, 0.3, 0.035, 0xd7ac50);
    b.rotation.z = -0.24;
  }
  function facility(id, w, d, floors, color, roof) {
    const g = zone(id);
    slab(g, w + 0.7, d + 0.58, 0xd6d6c3);
    const h = floors * 0.93;
    box(g, 0, 0.4 + h / 2, 0, w, h, d, color);
    for (let j = 0; j < floors; j++) {
      for (let x = -w / 2 + 0.5; x < w / 2 - 0.2; x += 0.82) {
        box(g, x, 0.86 + j * 0.93, d / 2 + 0.018, 0.6, 0.51, 0.055, 0x426778);
        box(g, x, 0.86 + j * 0.93, d / 2 + 0.049, 0.04, 0.51, 0.038, white);
      }
      for (let z = -d / 2 + 0.48; z < d / 2 - 0.12; z += 0.74)
        box(g, w / 2 + 0.025, 0.86 + j * 0.93, z, 0.04, 0.53, 0.45, 0x547487);
      box(g, 0, 1.27 + j * 0.93, 0, w + 0.08, 0.1, d + 0.1, 0xd7d6c8);
    }
    box(g, 0, 0.52 + h, 0, w + 0.33, 0.23, d + 0.29, roof);
    box(g, 0, 0.73 + h, -0.2, 1.05, 0.31, 0.66, 0xc4cdd0);
    for (let j = 0; j < 5; j++)
      box(g, -0.4 + j * 0.2, 0.897 + h, -0.2, 0.09, 0.015, 0.5, steel);
    box(g, 0.12, 0.87, d / 2 + 0.06, 0.56, 0.9, 0.09, dark);
    box(g, 0.12, 1.43, d / 2 + 0.29, 1.1, 0.1, 0.72, roof);
    return g;
  }
  const school = facility("school", 3.96, 2.62, 3, 0xdbc99f, 0x516c78);
  makeSign(school, "学校 A · 收餐区", 0.15, 2.18, 1.36, 2.1, 0.28, "#516d71");
  for (let j = 0; j < 5; j++)
    box(school, -1.81 + j * 0.85, 1.9, 1.34, 0.07, 2.82, 0.11, 0xc5b99f);
  for (let k = 0; k < 2; k++)
    box(
      school,
      1.53,
      0.17 + k * 0.12,
      1.74 - k * 0.1,
      0.84,
      0.13,
      0.51,
      0xb2b5ae,
    );
  facility("hall", 3.65, 1.99, 1, 0xd8ccab, 0x7f9a92);
  facility("station", 3.3, 1.81, 1, 0xd8dbcc, 0x8298a3);
  const reserve = facility("reserve", 3.93, 2.03, 1, 0xdadfcf, 0x6e8c7b);
  fitWorkshop(
    { box, round, part, leaf },
    { cold, prep, dock, reserve },
    layout,
  );
  // Perimeter mesh, lane lights and the marked dock apron give the yard scale.
  for (let x = -12.35; x < 12.7; x += 1.45)
    box(model, x, 0.53, -7.18, 0.055, 1.06, 0.055, steel);
  for (let y of [0.3, 0.65, 0.99])
    box(model, 0, y, -7.18, 25.1, 0.032, 0.035, steel);
  for (let x of [-10.7, -0.2, 10.65]) {
    round(model, x, 1.37, 0.55, 0.058, 2.74, steel);
    box(model, x, 2.74, 0.84, 0.09, 0.075, 0.68, steel);
    box(model, x, 2.68, 1.13, 0.26, 0.09, 0.37, 0xd7dcd4);
  }
  for (let x = -11.5; x < 4.7; x += 0.45)
    box(model, x, 0.056, 0.63, 0.26, 0.012, 0.11, 0xd6c270);
  for (const [x, z] of [
    [-5.15, 6.7],
    [5.2, -5.4],
    [11.7, 1.0],
  ]) {
    box(model, x, 0.1, z, 1.35, 0.16, 0.62, 0xaab0a4);
    for (let j = 0; j < 5; j++)
      part(
        model,
        leaf,
        x - 0.46 + 0.23 * j,
        0.43,
        z,
        0.29,
        0.34,
        0.25,
        0x67816b,
      );
  }
  for (let i = 0; i < 3; i++) {
    const g = group(-3.85 + i * 0.84, 4.87);
    box(g, 0, 0.28, 0, 0.69, 0.38, 1.21, 0x81929b);
    box(g, 0, 0.56, 0.03, 0.56, 0.27, 0.63, 0x637f88);
    box(g, 0, 0.705, 0.01, 0.5, 0.055, 0.4, [0x8e9fa0, 0x8c9e88, 0xb3b2a8][i]);
    for (const x of [-0.31, 0.31])
      for (const z of [-0.34, 0.34]) {
        const wheel = round(g, x, 0.2, z, 0.14, 0.1, dark);
        wheel.rotation.z = Math.PI / 2;
      }
  }
  const buildingBounds = buildings.map((g) =>
    new T.Box3().setFromObject(g).expandByScalar(0.12),
  );
  batchModel(model, { ambient: true });
  const toteBank = new T.Group();
  toteBank.position.copy(cold.position);
  const simplifyTotes = buildTotes(toteBank);
  scene.add(toteBank);
  // On a sustained slow GPU keep the printed maps and baked occlusion. Matte
  // surfaces can use diffuse lighting while moving; metal and glass stay glossy.
  const matteSurfaces = model.children
    .filter(
      ({ material }) =>
        material.isMeshStandardMaterial &&
        material.roughness >= 0.45 &&
        material.metalness < 0.3,
    )
    .map((mesh) => {
      const original = mesh.material;
      const diffuse = new T.MeshLambertMaterial({
        color: original.color,
        map: original.map,
        vertexColors: original.vertexColors,
        emissive: original.emissive,
        emissiveIntensity: original.emissiveIntensity,
        side: original.side,
      });
      return { mesh, original, diffuse };
    });
  function setMotionDetail(coarse) {
    simplifyTotes(coarse);
    for (const { mesh, original, diffuse } of matteSurfaces)
      mesh.material = coarse ? diffuse : original;
  }

  const palletShadow = contactPatch(1.28, 1.19, 0.49);
  const palletShadows = new T.InstancedMesh(
    palletShadow.geometry,
    palletShadow.material,
    9,
  );
  let palletIndex = 0;
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 3; col++) {
      palletShadow.position.set(-1.65 + col * 1.2, 0.41, -1.55 + row * 1.65);
      palletShadow.updateMatrix();
      palletShadows.setMatrixAt(palletIndex++, palletShadow.matrix);
    }
  toteBank.add(palletShadows);
  const truckMaterials = new Map();
  function truck(c) {
    const g = new T.Group();
    scene.add(g);
    g.scale.setScalar(0.94);
    box(g, 0, 0.4, 0, 2.68, 0.2, 0.98, dark);
    box(g, -0.36, 0.53, 0, 1.94, 0.09, 1.12, steel);
    box(g, -0.36, 1.46, 0, 1.98, 0.09, 1.15, 0xe0e9df);
    box(g, 0.58, 0.99, 0, 0.07, 0.92, 1.1, 0xdce5dc);
    for (const side of [-1, 1])
      box(g, -0.36, 0.99, side * 0.54, 1.94, 0.92, 0.055, 0xe6ece3);
    const doors = [];
    for (const side of [-1, 1]) {
      const door = new T.Group();
      door.position.set(-1.34, 0.99, side * 0.55);
      g.add(door);
      box(door, 0, 0, -side * 0.27, 0.055, 0.88, 0.53, 0xd6ded7);
      box(door, -0.045, 0.01, -side * 0.35, 0.032, 0.74, 0.034, steel);
      for (let y of [-0.29, 0.29])
        box(door, -0.046, y, -side * 0.07, 0.03, 0.055, 0.17, dark);
      doors.push(door);
    }
    g.userData.doors = doors;
    for (const z of [-0.25, 0.25])
      for (const y of [0.68, 0.96]) {
        box(g, -1.01, y, z, 0.55, 0.24, 0.43, 0x8caa92);
        box(g, -1.01, y + 0.14, z, 0.58, 0.047, 0.46, 0xc2cbb8);
      }
    fitFleetLivery(g);
    const painted = mat(c);
    painted.roughness = 0.28;
    painted.metalness = 0.26;
    function shell(x, y, z, w, h, d, r, material) {
      const obj = new T.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), material);
      obj.position.set(x, y, z);
      g.add(obj);
      return obj;
    }
    shell(1.0, 0.75, 0, 0.81, 0.68, 1.05, 0.09, painted);
    const glass = mat(0x29444b);
    glass.roughness = 0.14;
    glass.metalness = 0.48;
    const windshield = shell(0.985, 1.133, 0, 0.62, 0.46, 0.982, 0.075, glass);
    windshield.rotation.z = 0.13;
    shell(0.93, 1.385, 0, 0.69, 0.082, 1.04, 0.034, painted);
    shell(1.385, 0.566, 0, 0.095, 0.122, 1.06, 0.035, mat(dark));
    for (const side of [-1, 1]) {
      box(g, 0.65, 1.15, side * 0.48, 0.06, 0.4, 0.061, c);
      box(g, 1.23, 1.15, side * 0.467, 0.041, 0.4, 0.046, c).rotation.z = 0.14;
      box(g, 0.82, 0.94, side * 0.529, 0.13, 0.024, 0.023, dark);
      box(g, 1.3, 1.015, side * 0.2, 0.023, 0.017, 0.3, dark).rotation.x =
        side * 0.16;
      shell(1.385, 0.77, side * 0.401, 0.052, 0.15, 0.2, 0.025, mat(0xf3e5b8));
    }
    for (let j = 0; j < 4; j++)
      box(g, 1.413, 0.64 + j * 0.043, 0, 0.022, 0.025, 0.56, dark);

    const wheelHeight = 0.25;
    for (const x of [-0.92, 0.99])
      for (const z of [-0.52, 0.52]) {
        const w = round(g, x, wheelHeight, z, 0.295, 0.16, 0x222c2c);
        w.rotation.x = Math.PI / 2;
        const hub = round(g, x, wheelHeight, z * 1.16, 0.172, 0.032, 0x9ba9a8);
        hub.rotation.x = Math.PI / 2;
        const rim = round(g, x, wheelHeight, z * 1.2, 0.072, 0.02, 0x556067);
        rim.rotation.x = Math.PI / 2;
        for (let bolt = 0; bolt < 6; bolt++) {
          const a = (bolt * Math.PI) / 3;
          box(
            g,
            x + 0.107 * Math.cos(a),
            wheelHeight + 0.107 * Math.sin(a),
            z * 1.21,
            0.027,
            0.027,
            0.015,
            0xb5bcb8,
          );
        }
      }
    // Reefer evaporator, door hinges, bumper, reflectors and cab mirrors.
    box(g, 0.67, 1.33, 0, 0.18, 0.49, 0.75, 0xd4dcd9);
    for (let j = 0; j < 5; j++)
      box(g, 0.77, 1.17 + j * 0.07, 0, 0.022, 0.025, 0.61, steel);

    box(g, -1.39, 0.48, 0, 0.12, 0.09, 1.1, dark);
    for (const z of [-0.43, 0.43]) {
      box(g, -1.38, 0.61, z, 0.025, 0.12, 0.12, 0xa65341);

      box(g, 0.99, 1.16, z * 1.4, 0.14, 0.12, 0.09, dark);
    }
    for (const zz of [-0.558, 0.558]) {
      box(g, -0.365, 0.566, zz, 1.96, 0.059, 0.036, steel);
      box(g, -0.365, 1.415, zz, 1.96, 0.044, 0.036, steel);
      for (let xx = -1.14; xx < 0.58; xx += 0.23)
        box(g, xx, 0.584, zz * 1.032, 0.045, 0.016, 0.007, 0xebc27e);
    }
    for (const door of doors) {
      g.remove(door);
      batchModel(door, { shared: truckMaterials });
    }
    batchModel(g, { shared: truckMaterials });
    g.add(...doors);
    // Keep the sun map strictly static in the field. Vehicles carry their own contact shadows.
    g.traverse((o) => {
      if (o.isMesh) o.castShadow = false;
    });
    const shadow = contactPatch(3.55, 1.74, 0.61);
    shadow.position.set(-0.07, -0.038, 0.015);
    g.add(shadow);
    return g;
  }
  function doors(g, open) {
    g.userData.doors.forEach(
      (door, i) => (door.rotation.y = open ? (i === 0 ? 1 : -1) * 1.75 : 0),
    );
  }
  const trucks = new Map(),
    route = new T.Group();
  scene.add(route);
  const routeMat = new T.MeshBasicMaterial({ color: 0xd85834 }),
    calmMat = new T.MeshBasicMaterial({ color: 0x33838a });
  const predictedRoute = new T.Group();
  scene.add(predictedRoute);
  let forecast = null,
    forecastTruck = null,
    forecastKey = "";
  const forecastMaterial = new T.MeshBasicMaterial({ color: 0x267567 });
  // A packet travels from parent to child in the cylinder's local UV direction.
  // The field clock freezes the pulse along with vehicle motion on pause.
  const pulseTime = { value: 0 },
    pulseActive = { value: 0 };
  for (const material of [routeMat, calmMat, forecastMaterial]) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.pulseTime = pulseTime;
      shader.uniforms.pulseActive = pulseActive;
      shader.vertexShader =
        "varying float progress;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nprogress=uv.y;",
        );
      shader.fragmentShader =
        "varying float progress;uniform float pulseTime;uniform float pulseActive;\n" +
        shader.fragmentShader.replace(
          "#include <color_fragment>",
          "#include <color_fragment>\nfloat signal=1.-smoothstep(.0,.22,fract(pulseTime-progress));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.4,1.16,.48),signal*pulseActive);",
        );
    };
  }
  function clearPreview() {
    if (!forecast) return;
    forecast = null;
    forecastKey = "";
    predictedRoute.visible = false;
    if (forecastTruck) forecastTruck.visible = false;
    route.visible = true;
    for (const g of trucks.values()) g.visible = true;
    tagState = "";
    dirty = true;
  }
  function preview(result, motion) {
    forecast = { result, motion };
    route.visible = false;
    predictedRoute.visible = true;
    crateOutline.visible = false;
    batchLabel.hidden = true;
    for (const g of trucks.values()) g.visible = false;
    if (!forecastTruck) forecastTruck = truck(0x639674);
    forecastTruck.visible = Boolean(result.departure) && motion.vehiclePresent;
    forecastTruck.position.set(motion.position[0], 0.09, motion.position[1]);
    forecastTruck.rotation.y = -motion.heading;
    doors(forecastTruck, ["装车复核", "交接中"].includes(motion.state));
    truckLabel.textContent = result.vehicle + " · " + motion.state;
    truckLabel.disabled = true;
    const destinations = result.stops.filter((s) => s.qty).map((s) => s.site);
    const key = [result.source, ...destinations].join("-");
    if (key !== forecastKey) {
      forecastKey = key;
      predictedRoute.children.forEach((o) => o.geometry.dispose());
      predictedRoute.clear();
      let source = result.source;
      for (const site of destinations) {
        const [x, z] = layout.roads[source],
          [xx, zz] = layout.roads[site];
        const pts = [
          [x, 0.2, z],
          [x, 0.2, layout.roadZ],
          [xx, 0.2, layout.roadZ],
          [xx, 0.2, zz],
        ];
        for (let i = 1; i < pts.length; i++)
          tube(
            new T.Vector3(...pts[i - 1]),
            new T.Vector3(...pts[i]),
            forecastMaterial,
            predictedRoute,
          );
        source = site;
      }
      for (const [id, el] of labels) {
        el.className =
          "map-label" +
          (id === result.source || destinations.includes(id)
            ? " predicted"
            : "");
        el.querySelector("span").textContent = nodes[id].name;
      }
    }
    dirty = true;
  }
  let tagState = "",
    selected = "school",
    lastSnap,
    lastTrace;
  const labels = new Map();
  function makeLabel(id, name) {
    const el = document.createElement("button");
    el.className = "map-label";
    el.innerHTML = "<i></i><span></span>";
    el.querySelector("span").textContent = name;
    el.setAttribute("aria-label", "查看" + name + "记录");
    el.addEventListener("click", () => onNode(id));
    host.append(el);
    labels.set(id, el);
  }
  Object.entries(nodes).forEach(([id, n]) => makeLabel(id, n.name));
  const batchLabel = document.createElement("button");
  batchLabel.className = "batch-pin";
  host.append(batchLabel);
  batchLabel.onclick = () => onNode(lastTrace.storage.node);
  const crateOutline = new T.LineSegments(
    new T.EdgesGeometry(new T.BoxGeometry(1.08, 0.91, 0.95)),
    new T.LineBasicMaterial({ color: 0xd1932c }),
  );
  scene.add(crateOutline);
  const truckLabel = document.createElement("button");
  truckLabel.type = "button";
  truckLabel.className = "truck-label";
  host.append(truckLabel);
  truckLabel.title = "查看车辆载单";
  truckLabel.onclick = () => {
    if (!forecast && lastTrace)
      onVehicle(lastTrace.records.find((r) => r.vehicle).vehicle);
  };
  function tube(a, b, material, container = route) {
    const delta = b.clone().sub(a),
      len = delta.length();
    if (len < 0.001) return;
    const o = new T.Mesh(
      new T.CylinderGeometry(0.075, 0.075, len, 8),
      material,
    );
    o.position.copy(a).lerp(b, 0.5);
    o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
    container.add(o);
  }
  function line(points, material) {
    for (let i = 1; i < points.length; i++)
      tube(
        new T.Vector3(...points[i - 1]),
        new T.Vector3(...points[i]),
        material,
      );
  }
  function setData(tr, snap, sel) {
    lastSnap = snap;
    lastTrace = tr;
    selected = sel;
    const storage = tr.storage,
      base = storage && nodes[storage.node]?.position;
    crateOutline.visible = Boolean(
      base && snap.seen.some((r) => r.id === tr.root),
    );
    batchLabel.hidden = !crateOutline.visible;
    if (crateOutline.visible) {
      crateOutline.position.set(
        base[0] + storage.offset[0],
        1.05,
        base[1] + storage.offset[1],
      );
      batchLabel.textContent =
        tr.batch + (snap.seen.some((r) => r.type === "出库") ? " 原库位" : "");
      batchLabel.title = "原始库位 " + storage.slot;
    }
    snap.vehicles.forEach((v, i) => {
      if (!trucks.has(v.id)) trucks.set(v.id, truck(i ? 0xc3a963 : 0x679fb4));
      const g = trucks.get(v.id);
      g.position.set(v.position[0], 0.09, v.position[1] + i * 0.45);
      g.rotation.y = -v.heading;
      doors(g, v.state === "交接中");
    });
    const key = tr.batch + snap.seen.map((r) => r.id).join() + snap.alert + sel;
    if (tagState !== key) {
      tagState = key;
      route.children.forEach((o) => {
        o.geometry.dispose();
        if (o.isRingMarker) o.material.dispose();
      });
      route.clear();
      const mt = snap.alert ? routeMat : calmMat;
      const done = new Set(snap.seen.map((r) => r.node));
      const pt = (id) => [
        nodes[id].position[0],
        0.46,
        nodes[id].position[1] + 1.68,
      ];
      for (const rec of snap.seen) {
        if (!rec.parent) continue;
        const parent = snap.seen.find((r) => r.id === rec.parent);
        if (!parent || parent.node === rec.node) continue;
        if (rec.type === "签收") {
          const [ax, az] = layout.roads[parent.node],
            [bx, bz] = layout.roads[rec.site];
          line(
            [
              pt(parent.node),
              [ax, 0.18, az],
              [ax, 0.18, layout.roadZ],
              [bx, 0.18, layout.roadZ],
              [bx, 0.18, bz],
              [nodes[rec.site].position[0], 0.19, bz],
            ],
            mt,
          );
        } else line([pt(parent.node), pt(rec.node)], mt);
      }
      for (const [id, el] of labels) {
        const s = snap.sites.find((s) => s.id === id);
        el.className =
          "map-label" +
          (s && snap.alert ? " danger" : done.has(id) ? " traced" : "") +
          (id === sel ? " chosen" : "");
        el.querySelector("span").textContent =
          nodes[id].name +
          (s?.status === "待核查"
            ? " · 待核查"
            : s && !snap.alert && s.status !== "未出库"
              ? " · " + s.status
              : "");
        if (s && snap.alert) {
          const [x, z] = nodes[id].position;
          const ring = new T.Mesh(
            new T.RingGeometry(0.43, 0.58, 36),
            new T.MeshBasicMaterial({ color: 0xdf5838, side: T.DoubleSide }),
          );
          ring.isRingMarker = true;
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(x, 0.41, z + 1.73);
          route.add(ring);
        }
      }
    }
    const id = tr.records.find((r) => r.vehicle)?.vehicle;
    truckLabel.textContent = "冷链车 " + id;
    truckLabel.disabled = false;
    dirty = true;
  }
  const target = new T.Vector3(0, 0.98, 0),
    viewing = new T.Vector3(12, 18.4, 30);
  function fly(to, offset, zoom, instant = false) {
    if (instant) {
      ctl.target.copy(to);
      cam.position.copy(to).add(offset);
      cam.zoom = zoom;
      cam.updateProjectionMatrix();
      ctl.update();
      dirty = true;
      return;
    }
    flight = {
      at: performance.now(),
      from: ctl.target.clone(),
      to: to.clone(),
      eye: cam.position.clone(),
      end: to.clone().add(offset),
      zoom: cam.zoom,
      nextZoom: zoom,
    };
  }
  function home(top = false, instant = false) {
    fly(target, top ? new T.Vector3(0.1, 37, 4) : viewing, 1, instant);
  }
  function focus(id) {
    const p = nodes[id]?.position;
    if (!p) return;
    fly(
      new T.Vector3(p[0] * 0.91, 0.75, p[1] * 0.9),
      id === "school" ? new T.Vector3(-8, 14, 21) : new T.Vector3(7, 14, 22),
      1.8,
    );
  }
  let field;
  function resize() {
    field?.size();
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const span = Math.max(32.5 / (w / h), 15.65);
    cam.left = (-span * w) / h / 2;
    cam.right = -cam.left;
    cam.top = span / 2;
    cam.bottom = -cam.top;
    cam.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(host);
  home(false, true);
  resize();
  function place(el, x, y, z) {
    const p = new T.Vector3(x, y, z).project(cam);
    el.style.left = (p.x * 0.5 + 0.5) * 100 + "%";
    el.style.top = (-p.y * 0.5 + 0.5) * 100 + "%";
    el.hidden = Math.abs(p.x) > 0.96 || Math.abs(p.y) > 0.94;
  }
  // Match taps on the model's facilities to the same records as label selection.
  let press;
  renderer.domElement.addEventListener(
    "pointerdown",
    (e) => (press = [e.clientX, e.clientY]),
  );
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (
      field?.active ||
      !press ||
      Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 5
    )
      return;
    const rect = host.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      ),
      cam,
    );
    const hits = ray.intersectObjects(model.children);
    if (!hits.length) return;
    const p = hits[0].point,
      near = Object.entries(nodes)
        .map(([id, n]) => [
          id,
          Math.hypot(p.x - n.position[0], p.z - n.position[1]),
        ])
        .sort((a, b) => a[1] - b[1])[0];
    if (near[1] < 2.8) onNode(near[0]);
  });
  function renderFrame(now) {
    requestAnimationFrame(renderFrame);
    if (field?.active) {
      const repaint = field.advance(now);
      pulseTime.value = field.effectTime * 0.85;
      pulseActive.value = 1;
      if (repaint || dirty) renderer.render(scene, field.cam);
      dirty = false;
      return;
    }
    if (flight) {
      const t = Math.min(1, (now - flight.at) / 780),
        e = t * t * (3 - 2 * t);
      ctl.target.lerpVectors(flight.from, flight.to, e);
      cam.position.lerpVectors(flight.eye, flight.end, e);
      cam.zoom = T.MathUtils.lerp(flight.zoom, flight.nextZoom, e);
      cam.updateProjectionMatrix();
      dirty = true;
      if (t === 1) flight = null;
    }
    ctl.update();
    if (!dirty) return;
    dirty = false;
    renderer.render(scene, cam);
    const origin = new T.Vector3().project(cam),
      north = new T.Vector3(0, 0, -1).project(cam);
    document.getElementById("north").style.transform =
      "rotate(" +
      Math.atan2(
        (north.x - origin.x) * host.clientWidth,
        (north.y - origin.y) * host.clientHeight,
      ) +
      "rad)";
    if (crateOutline.visible)
      place(batchLabel, crateOutline.position.x, 2.02, crateOutline.position.z);
    for (const [id, n] of Object.entries(nodes))
      place(labels.get(id), n.position[0], n.anchor + 0.45, n.position[1]);
    if (forecast) {
      place(
        truckLabel,
        forecast.motion.position[0],
        1.75,
        forecast.motion.position[1] + 0.8,
      );
    } else if (lastSnap) {
      const id = lastTrace.records.find((r) => r.vehicle)?.vehicle,
        g = trucks.get(id);
      if (g) place(truckLabel, g.position.x, 0.65, g.position.z + 1.22);
    }
  }
  requestAnimationFrame(renderFrame);
  return {
    enterField(handler) {
      flight = null;
      field ??= createField(
        scene,
        renderer,
        ctl,
        layout,
        host,
        { sun, hemi, sky: environment.sky },
        buildingBounds,
        setMotionDetail,
      );
      field.enter(handler);
      resize();
      return field;
    },
    exitField() {
      if (field?.active) field.exit();
      pulseActive.value = 0;
      resize();
      dirty = true;
    },
    setData,
    home,
    focus,
    preview,
    clearPreview,
    stop() {
      flight = null;
    },
    zoom(by) {
      cam.zoom = T.MathUtils.clamp(cam.zoom * by, 0.65, 2.8);
      cam.updateProjectionMatrix();
      dirty = true;
    },
  };
}
