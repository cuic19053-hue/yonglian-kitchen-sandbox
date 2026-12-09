import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { makeSign } from "./equipment.js";

const cube = new T.BoxGeometry(),
  ball = new T.SphereGeometry(1, 18, 12);
const paint = (color, roughness = 0.53, metalness = 0.1) =>
  new T.MeshStandardMaterial({ color, roughness, metalness });
const metal = paint("#c6d0c8", 0.24, 0.94),
  brushed = paint("#919f99", 0.32, 0.87),
  graphite = paint("#263b3b"),
  ivory = paint("#dfddcd");
function piece(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const o = new T.Mesh(geometry, material);
  o.scale.set(sx, sy, sz);
  o.position.set(x, y, z);
  parent.add(o);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}
function box(p, m, x, y, z, w, h, d) {
  return piece(p, cube, m, x, y, z, w, h, d);
}
function soft(p, m, x, y, z, w, h, d, r = 0.06) {
  return piece(p, new RoundedBoxGeometry(w, h, d, 3, r), m, x, y, z);
}
function group(p) {
  const g = new T.Group();
  p.add(g);
  return g;
}
function rect(w, h, r) {
  const path = new T.Shape(),
    x = -w / 2,
    y = -h / 2;
  path.moveTo(x + r, y);
  path.lineTo(-x - r, y);
  path.quadraticCurveTo(-x, y, -x, y + r);
  path.lineTo(-x, -y - r);
  path.quadraticCurveTo(-x, -y, -x - r, -y);
  path.lineTo(x + r, -y);
  path.quadraticCurveTo(x, -y, x, -y - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  return path;
}
function basin(p, x, z, w, h, r) {
  const section = [
    [1, 0.245],
    [0.977, 0.248],
    [0.948, 0.194],
    [0.902, 0.07],
    [0.85, 0.04],
  ];
  const loops = section.map(([s, y]) =>
    rect(w * s, h * s, r * s)
      .getPoints(10)
      .slice(0, -1)
      .map((v) => [x + v.x, y, z - v.y]),
  );
  const vertices = [],
    index = [];
  for (const loop of loops) for (const v of loop) vertices.push(...v);
  const count = loops[0].length;
  for (let i = 0; i < loops.length - 1; i++)
    for (let a = 0; a < count; a++) {
      const b = (a + 1) % count,
        j = i * count;
      index.push(
        j + a,
        j + b,
        j + count + a,
        j + b,
        j + count + b,
        j + count + a,
      );
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const steel = metal.clone();
  steel.side = T.DoubleSide;
  piece(p, geo, steel, 0, 0, 0);
  const floor = new T.ShapeGeometry(rect(w * 0.855, h * 0.855, r * 0.85));
  floor.rotateX(-Math.PI / 2);
  piece(p, floor, brushed, x, 0.044, z);
}
function generator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function instances(p, geo, material, samples) {
  const mesh = new T.InstancedMesh(geo, material, samples.length),
    dummy = new T.Object3D();
  samples.forEach((s, i) => {
    dummy.position.set(...s.p);
    dummy.rotation.set(...(s.r || [0, 0, 0]));
    dummy.scale.set(...s.s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    if (s.color) mesh.setColorAt(i, new T.Color(s.color));
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  p.add(mesh);
  return mesh;
}
function trayScene() {
  const root = new T.Group(),
    food = group(root),
    random = generator(17);
  const pockets = [
    [-1.25, 0, 1.89, 2.72, 0.28],
    [1, 0.72, 2.35, 1.29, 0.24],
    [1, -0.79, 2.35, 1.36, 0.24],
  ];
  const surface = rect(5, 3.34, 0.28);
  for (const [x, z, w, h, r] of pockets) {
    const points = rect(w, h, r)
      .getPoints(10)
      .map((v) => new T.Vector2(v.x + x, v.y - z));
    surface.holes.push(new T.Path(points));
    basin(root, x, z, w, h, r);
  }
  const rim = new T.ExtrudeGeometry(surface, {
    depth: 0.025,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.023,
    bevelThickness: 0.023,
    curveSegments: 12,
  });
  rim.rotateX(-Math.PI / 2);
  piece(root, rim, metal, 0, 0.219, 0);
  soft(root, brushed, 0, -0.012, 0, 4.89, 0.085, 3.21, 0.04);
  // Each grain follows the surface of a mound inside the rice compartment.
  const grains = [];
  const riceColors = ["#fbf0cb", "#fff8df", "#efe0b6", "#f8f3d9"];
  piece(food, ball, paint("#e8dbb8", 0.8), -1.25, 0.12, 0, 0.83, 0.38, 1.18);
  for (let i = 0; i < 1050; i++) {
    const a = random() * Math.PI * 2,
      r = Math.sqrt(random());
    grains.push({
      p: [
        -1.25 + Math.cos(a) * r * 0.84,
        0.12 + 0.39 * Math.sqrt(1 - r * r) + random() * 0.028,
        Math.sin(a) * r * 1.17,
      ],
      s: [0.038, 0.026, 0.085],
      r: [random(), a + random(), random() * 0.6],
      color: riceColors[i % 4],
    });
  }
  instances(
    food,
    new T.IcosahedronGeometry(1, 1),
    paint("#ffffff", 0.7),
    grains,
  );
  const chicken = [],
    peppers = [],
    seeds = [];
  const glaze = ["#914218", "#c6732d", "#854724", "#b9632d"];
  piece(food, ball, paint("#814827", 0.25), 1, 0.07, 0.71, 1.02, 0.052, 0.52);
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 7; col++) {
      const x = 0.03 + col * 0.3 + random() * 0.12,
        z = 0.35 + row * 0.29 + random() * 0.11;
      chicken.push({
        p: [x, 0.21 + random() * 0.08, z],
        s: [
          0.26 + random() * 0.15,
          0.2 + random() * 0.14,
          0.26 + random() * 0.1,
        ],
        r: [random() * 0.7, random() * 4, random() * 0.5],
        color: glaze[col % 4],
      });
      for (let j = 0; j < 4; j++)
        seeds.push({
          p: [
            x + random() * 0.19 - 0.09,
            0.398 + random() * 0.02,
            z + random() * 0.15 - 0.075,
          ],
          s: [0.017, 0.009, 0.036],
          r: [0, random() * 6, 0],
          color: j === 0 ? "#66442b" : "#f1ce8d",
        });
      if ((row + col) % 2 === 0)
        peppers.push({
          p: [x, 0.4, z],
          s: [0.08, 0.035, 0.15],
          r: [0.1, random() * 6, 0.12],
          color: col % 2 ? "#cc4c29" : "#749645",
        });
    }
  instances(
    food,
    new RoundedBoxGeometry(1, 1, 1, 3, 0.27),
    paint("#ffffff", 0.26, 0.025),
    chicken,
  );
  instances(food, cube, paint("#ffffff", 0.4), peppers);
  instances(food, ball, paint("#ffffff", 0.7), seeds);
  const veg = [],
    stems = [],
    buds = [];
  for (let i = 0; i < 13; i++) {
    const x = 0.07 + (i % 5) * 0.42 + random() * 0.11,
      z = -1.14 + Math.floor(i / 5) * 0.3;
    stems.push({
      p: [x, 0.18, z],
      s: [0.105, 0.28, 0.12],
      r: [0.2, 0, 0.1],
      color: "#91aa4c",
    });
    for (let j = 0; j < 8; j++) {
      const a = j * 2.4,
        bx = x + Math.cos(a) * 0.115,
        bz = z + Math.sin(a) * 0.095,
        by = 0.3 + random() * 0.065;
      veg.push({
        p: [bx, by, bz],
        s: [0.116, 0.107, 0.124],
        color: ["#38602d", "#38683a", "#446834", "#345832"][j % 4],
      });
      for (let k = 0; k < 12; k++) {
        const angle = k * 2.4,
          r = 0.09 * Math.sqrt(random());
        buds.push({
          p: [
            bx + Math.cos(angle) * r,
            by + 0.098 * Math.sqrt(1 - (r / 0.1) ** 2),
            bz + Math.sin(angle) * r,
          ],
          s: [0.035, 0.032, 0.039],
          color: ["#416637", "#678544", "#3b653a"][k % 3],
        });
      }
    }
  }
  instances(
    food,
    new T.IcosahedronGeometry(1, 0),
    paint("#ffffff", 0.83),
    buds,
  );
  instances(food, ball, paint("#ffffff", 0.7), stems);
  instances(food, new T.IcosahedronGeometry(1, 1), paint("#ffffff", 0.9), veg);
  const chop = paint("#cd9a60", 0.45);
  for (const z of [1.91, 2.04]) {
    const stick = piece(
      root,
      new T.CylinderGeometry(0.052, 0.027, 4.0, 14),
      chop,
      -0.07,
      0.1,
      z,
    );
    stick.rotation.z = Math.PI / 2;
    stick.rotation.x = 0.025;
  }
  soft(root, graphite, -1.52, 0.012, 1.98, 0.31, 0.13, 0.42, 0.045);
  return { root, food };
}
export function vehicleModel() {
  const g = new T.Group(),
    cab = paint("#bed8bd", 0.32, 0.35),
    glass = paint("#15363c", 0.16, 0.65),
    rubber = paint("#202a2b", 0.91),
    lamp = paint("#f4dca1");
  soft(g, graphite, 0, 0.5, 0, 5.2, 0.28, 1.53);
  soft(g, cab, 1.95, 1.15, 0, 1.1, 1.06, 1.5, 0.15);
  soft(g, cab, 2.44, 0.87, 0, 0.55, 0.62, 1.43, 0.12);
  soft(g, glass, 2.29, 1.43, 0, 0.61, 0.55, 1.32, 0.09);
  soft(g, cab, 2.14, 1.74, 0, 0.95, 0.09, 1.52, 0.04);
  for (const side of [-1, 1]) {
    box(g, glass, 1.94, 1.46, side * 0.758, 0.51, 0.38, 0.025);
    box(g, brushed, 1.85, 1.12, side * 0.77, 0.2, 0.04, 0.026);
    box(g, metal, 2.6, 0.89, side * 0.52, 0.28, 0.18, 0.28);
    box(g, lamp, 2.72, 0.91, side * 0.53, 0.045, 0.12, 0.21);
    box(g, graphite, 2.68, 0.71, 0, 0.03, 0.18, 1.04);
    for (const x of [-1.68, 1.93]) {
      const tire = piece(
        g,
        new T.CylinderGeometry(0.44, 0.44, 0.27, 32),
        rubber,
        x,
        0.45,
        side * 0.76,
      );
      tire.rotation.x = Math.PI / 2;
      const hub = piece(
        g,
        new T.CylinderGeometry(0.245, 0.245, 0.025, 24),
        brushed,
        x,
        0.45,
        side * 0.911,
      );
      hub.rotation.x = Math.PI / 2;
    }
  }
  const bed = group(g);
  soft(bed, brushed, -0.61, 0.8, 0, 3.75, 0.18, 1.62);
  box(bed, ivory, -0.61, 1.42, -0.78, 3.75, 1.24, 0.075);
  for (const x of [-2.46, 1.24])
    for (const z of [-0.76, 0.76])
      box(bed, metal, x, 1.41, z, 0.065, 1.18, 0.065);
  box(bed, metal, -0.61, 2.02, -0.76, 3.75, 0.06, 0.06);
  box(bed, metal, -0.61, 2.02, 0.76, 3.75, 0.06, 0.06);
  return { root: g, bed };
}
function cargoScene(rows, capacity) {
  const truck = vehicleModel(),
    batches = [];
  const total = rows.reduce(
    (s, r) => s + Math.ceil(r.dispatched / capacity),
    0,
  );
  const columns = Math.ceil(total / 4),
    step = Math.min(0.72, 3.5 / columns);
  let cell = 0;
  for (const row of rows) {
    const crates = group(truck.bed);
    const body = paint("#91b5a3"),
      rim = paint("#c1dabd", 0.35, 0.25);
    for (let j = 0; j < Math.ceil(row.dispatched / capacity); j++, cell++) {
      const col = Math.floor(cell / 4),
        layer = Math.floor((cell % 4) / 2),
        lane = cell % 2;
      const x = -2.31 + (col + 0.5) * step,
        y = 0.9 + layer * 0.47,
        z = -0.36 + lane * 0.7;
      soft(crates, body, x, y + 0.19, z, step * 0.89, 0.37, 0.63, 0.044);
      box(crates, rim, x, y + 0.375, z, step * 0.92, 0.059, 0.65);
      box(crates, graphite, x, y + 0.23, z + 0.319, step * 0.37, 0.055, 0.014);
    }
    batches.push({ batch: row.batch, body, rim });
  }
  makeSign(truck.bed, "冷链配送", -0.6, 0.7, 0.825, 1.1, 0.24, "#235248");
  return { root: truck.root, batches };
}
function replayScene(layout) {
  const root = new T.Group(),
    ground = paint("#344f4b"),
    road = paint("#536765"),
    roof = paint("#627674"),
    wall = paint("#cccfb9"),
    light = paint("#c3d88c"),
    windows = paint("#395557", 0.26, 0.52);
  soft(root, ground, 0, -0.37, 0, layout.width, 0.66, layout.depth, 0.24);
  const lanes = (x1, z1, x2, z2) => {
    box(
      root,
      road,
      (x1 + x2) / 2,
      0.005,
      (z1 + z2) / 2,
      Math.max(0.68, Math.abs(x2 - x1)),
      0.06,
      Math.max(0.68, Math.abs(z2 - z1)),
    );
  };
  lanes(-12, layout.roadZ, 12, layout.roadZ);
  for (const [x, z] of Object.values(layout.roads))
    lanes(x, layout.roadZ, x, z);
  for (let x = -11; x < 12; x += 1.1)
    box(root, light, x, 0.05, layout.roadZ, 0.42, 0.02, 0.065);
  for (const [key, node] of Object.entries(layout.nodes)) {
    const [x, z] = node.position,
      w = ["cold", "prep", "dock"].includes(key) ? 4.2 : 3.2,
      d = key === "school" ? 2.5 : 1.9,
      h = key === "school" ? 2.25 : 1.2;
    soft(root, wall, x, h / 2, z, w, h, d, 0.09);
    soft(root, roof, x, h + 0.06, z, w + 0.19, 0.16, d + 0.14, 0.05);
    for (let i = 0; i < 5; i++)
      for (const level of key === "school" ? [0.65, 1.56] : [0.65])
        box(
          root,
          windows,
          x - w * 0.37 + i * w * 0.18,
          level,
          z + d / 2,
          0.34,
          0.34,
          0.065,
        );
    box(root, brushed, x - w * 0.23, h + 0.24, z, 0.67, 0.23, 0.65);
    if (key === "school")
      makeSign(root, "学校 A", x, h + 0.59, z + d / 2, 2.1, 0.69, "#416153");
  }
  const mark = new T.Mesh(
    new T.RingGeometry(0.68, 0.84, 48),
    new T.MeshBasicMaterial({ color: "#ffe49d", side: T.DoubleSide }),
  );
  mark.rotation.x = -Math.PI / 2;
  root.add(mark);
  const car = vehicleModel().root;
  box(car, ivory, -0.61, 1.45, 0, 3.73, 1.18, 1.54);
  car.scale.setScalar(0.62);
  root.add(car);
  const track = new T.Line(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: "#ffe199" }),
  );
  root.add(track);
  const signs = new Map();
  function trackVehicle(model) {
    const [x, z] = model.vehicle.position;
    car.position.set(x, 0.1, z);
    car.rotation.y = -model.vehicle.heading;
    mark.position.set(x, 0.12, z);
    mark.scale.setScalar(1.94);
    track.geometry.dispose();
    track.geometry = new T.BufferGeometry();
    if (model.trail.length)
      track.geometry.setFromPoints(
        [...model.trail, model.vehicle.position].map(
          ([a, b]) => new T.Vector3(a, 0.093, b),
        ),
      );
    if (!signs.has(model.vehicle.id))
      signs.set(
        model.vehicle.id,
        makeSign(
          root,
          model.vehicle.id,
          0,
          0,
          0,
          2.3,
          0.72,
          "#6d4a27",
          "#fff6d5",
        ),
      );
    for (const [id, sign] of signs) {
      sign.visible = id === model.vehicle.id;
      if (sign.visible) sign.position.set(x, 2.0, z);
    }
  }
  return { root, trackVehicle };
}
export function createExhibit(host, layout, manifestRows, boxCapacity) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  host.append(renderer.domElement);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.89;
  const world = new T.Scene(),
    cam = new T.PerspectiveCamera(31, 1, 0.05, 150);
  const generator = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment(),
    environment = generator.fromScene(room, 0.04);
  world.environment = environment.texture;
  world.environmentIntensity = 0.63;
  room.dispose();
  generator.dispose();
  world.add(new T.HemisphereLight("#f6f5df", "#45524a", 0.8));
  const sun = new T.DirectionalLight("#fff2d3", 2.8);
  sun.position.set(-4, 7, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
  sun.shadow.normalBias = 0.019;
  world.add(sun);
  const rim = new T.DirectionalLight("#aad8d5", 1.3);
  rim.position.set(2, 4, -4);
  world.add(rim);
  const tray = trayScene(),
    cargo = cargoScene(manifestRows, boxCapacity),
    map = replayScene(layout);
  map.root.scale.setScalar(0.245);
  world.add(tray.root, cargo.root, map.root);
  const platform = group(world);
  soft(
    platform,
    paint("#263c39", 0.47, 0.5),
    0,
    -0.23,
    0,
    6.05,
    0.28,
    4.78,
    0.12,
  );
  soft(platform, brushed, 0, -0.37, 0, 5.98, 0.065, 4.71, 0.03);
  for (let j = 0; j < 19; j++)
    box(
      platform,
      j % 5 === 0 ? ivory : brushed,
      -2.69 + j * 0.3,
      -0.081,
      -2.22,
      0.014,
      0.015,
      j % 5 === 0 ? 0.14 : 0.07,
    );
  const contact = new T.Mesh(
    new T.PlaneGeometry(22, 22),
    new T.ShadowMaterial({ opacity: 0.26 }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = -0.42;
  contact.receiveShadow = true;
  world.add(contact);
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.18;
  controls.maxPolarAngle = 1.39;
  controls.rotateSpeed = 0.72;
  const dirs = {
    bell: [2.35, 5.8, 6.3],
    cargo: [3.15, 2.5, 6.9],
    replay: [2.1, 6.3, 6.9],
  };
  let mode = "",
    filled = 1,
    targetFill = 1,
    dirty = true,
    frame = 0,
    comparison = null,
    distance = 7,
    camOffset = new T.Vector3();
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  function invalidate() {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(render);
  }
  function render() {
    frame = 0;
    controls.update();
    const previous = filled;
    filled = reduce.matches
      ? targetFill
      : T.MathUtils.lerp(filled, targetFill, 0.16);
    if (Math.abs(filled - targetFill) < 0.003) filled = targetFill;
    if (filled !== previous) {
      tray.food.scale.y = Math.max(0.001, filled);
      tray.food.visible = filled > 0.004;
      dirty = true;
    }
    if (dirty) {
      if (comparison && mode === "bell") {
        const width = host.clientWidth,
          height = host.clientHeight,
          divider = Math.round((width * comparison.split) / 100);
        renderer.setScissorTest(true);
        tray.food.scale.y = 1;
        tray.food.visible = comparison.original;
        renderer.setScissor(0, 0, divider, height);
        renderer.render(world, cam);
        tray.food.visible = comparison.current;
        renderer.setScissor(divider, 0, width - divider, height);
        renderer.render(world, cam);
        renderer.setScissorTest(false);
        tray.food.visible = filled > 0.004;
        tray.food.scale.y = Math.max(0.001, filled);
      } else renderer.render(world, cam);
      dirty = false;
    }
    if (filled !== targetFill) invalidate();
  }
  controls.addEventListener("change", invalidate);
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const previous = distance;
    distance = Math.max(8.6, (7.4 / Math.max(0.6, cam.aspect)) * 1.6);
    if (mode) {
      camOffset
        .copy(cam.position)
        .sub(controls.target)
        .multiplyScalar(distance / previous);
      cam.position.copy(controls.target).add(camOffset);
      controls.update();
    }
    invalidate();
  }
  new ResizeObserver(resize).observe(host);
  resize();
  function home() {
    controls.target.set(
      0,
      mode === "cargo" ? 0.9 : 0,
      mode === "bell" ? 0.22 : 0,
    );
    cam.position
      .fromArray(dirs[mode])
      .normalize()
      .multiplyScalar(distance)
      .add(controls.target);
    controls.update();
    invalidate();
  }
  return {
    home,
    update(model) {
      if (mode !== model.mode) {
        mode = model.mode;
        tray.root.visible = mode === "bell";
        cargo.root.visible = mode === "cargo";
        map.root.visible = mode === "replay";
        platform.visible = mode !== "replay";
        home();
      }
      comparison = model.comparison ?? null;
      if (mode === "bell") {
        targetFill = model.filled ? 1 : 0;
      }
      if (mode === "cargo")
        for (const b of cargo.batches) {
          const selected = b.batch === model.batch;
          b.body.color.set(
            selected ? (model.alert ? "#e88d50" : "#80bca0") : "#546969",
          );
          b.rim.color.set(
            selected ? (model.alert ? "#ffcc84" : "#d3f1b2") : "#7a8a83",
          );
        }
      if (mode === "replay") {
        map.trackVehicle(model);
      }
      invalidate();
    },
  };
}
