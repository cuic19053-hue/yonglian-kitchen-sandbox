import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { vehicleModel } from "./show-scene.js";
import { makeSign } from "./equipment.js";
const colors = new Map(),
  cube = new T.BoxGeometry();
function material(c) {
  if (!colors.has(c))
    colors.set(
      c,
      new T.MeshStandardMaterial({
        color: c,
        roughness: 0.53,
        metalness: 0.15,
      }),
    );
  return colors.get(c);
}
function part(p, x, y, z, w, h, d, c, g = cube) {
  const o = new T.Mesh(g, material(c));
  o.scale.set(w, h, d);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  p.add(o);
  return o;
}
export function createFloor(host, pins, db, onStation, onBox) {
  const r = new T.WebGLRenderer({ alpha: true, antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  r.shadowMap.enabled = true;
  r.shadowMap.type = T.PCFSoftShadowMap;
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.84;
  host.append(r.domElement);
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera(-10, 10, 5, -5, 0.1, 100),
    controls = new OrbitControls(cam, r.domElement);
  controls.enablePan = false;
  controls.minZoom = 0.65;
  controls.maxZoom = 2.3;
  controls.minPolarAngle = 0.23;
  controls.maxPolarAngle = 1.33;
  controls.enableDamping = true;
  const room = new RoomEnvironment(),
    gen = new T.PMREMGenerator(r),
    env = gen.fromScene(room, 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.72;
  gen.dispose();
  room.dispose();
  scene.add(new T.HemisphereLight(0xfff6de, 0x68796b, 1.2));
  const sun = new T.DirectionalLight(0xfff0cf, 2.6);
  sun.position.set(-6, 13, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {
    left: -12,
    right: 12,
    top: 11,
    bottom: -11,
  });
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  const dark = "#395854",
    steel = "#91aaa2",
    white = "#e1e4d1",
    leaf = "#57766a",
    floor = "#9ca99a",
    yellow = "#e4ca7c",
    blue = "#668589";
  part(scene, 0, -0.45, 0, 17.4, 0.64, 7.8, dark);
  part(scene, 0, -0.08, 0, 17.6, 0.17, 7.9, floor);
  part(scene, 0, 0.016, 2.36, 17.55, 0.045, 2.5, "#526663");
  for (let x = -8.3; x <= 8.3; x += 0.83)
    part(scene, x, 0.047, 2.4, 0.38, 0.012, 0.038, white);
  for (const x of [-5.7, -0.05, 5.7]) {
    part(scene, x, 0.12, -0.72, 5.12, 0.23, 4.25, "#b8c1ab");
    part(scene, x, 1.31, -2.8, 5.15, 2.54, 0.16, white);
    part(scene, x, 2.56, -2.68, 5.25, 0.18, 0.39, leaf);
    for (const dx of [-2.45, 2.45])
      part(scene, x + dx, 1.35, -2.53, 0.14, 2.54, 0.18, steel);
    for (let k = 0; k < 5; k++)
      part(scene, x - 1.99 + k * 0.97, 1.5, -2.7, 0.025, 2.15, 0.04, "#a8b4a6");
  }
  // Picking rack, insulated sliding door, loading canopy, then a receiving counter.
  for (const x of [-7.8, -6.45])
    for (const z of [-1.86, -0.75])
      part(scene, x, 1.32, z, 0.1, 2.12, 0.1, steel);
  for (let i = 0; i < 3; i++) {
    const y = 0.5 + i * 0.78;
    part(scene, -7.12, y, -1.3, 1.61, 0.09, 1.35, steel);
    for (let j = 0; j < 2; j++) {
      part(
        scene,
        -7.53 + j * 0.72,
        y + 0.23,
        -1.41,
        0.54,
        0.34,
        0.57,
        "#c9a46c",
      );
      part(
        scene,
        -7.53 + j * 0.72,
        y + 0.23,
        -1.12,
        0.1,
        0.34,
        0.025,
        "#e3cba7",
      );
    }
  }
  part(scene, -4.92, 1.28, -2.63, 1.65, 2.05, 0.14, blue);
  part(scene, -4.84, 1.26, -2.48, 0.1, 0.47, 0.08, dark);
  for (const x of [-1.45, 1.5]) {
    part(scene, x, 1.21, -2.66, 1.72, 1.98, 0.16, steel);
    for (let i = 0; i < 10; i++)
      part(scene, x, 0.34 + i * 0.19, -2.55, 1.64, 0.021, 0.022, white);
  }
  part(scene, 0, 2.81, -2.18, 5.6, 0.12, 1.31, leaf);
  for (let i = 0; i < 7; i++)
    part(
      scene,
      -2.22 + i * 0.72,
      0.255,
      1.18,
      0.39,
      0.024,
      0.35,
      i % 2 ? dark : yellow,
    );
  for (let i = 0; i < 3; i++) {
    part(scene, 4.02 + i * 1.53, 1.67, -2.62, 1.29, 0.88, 0.08, blue);
    part(scene, 4.02 + i * 1.53, 1.67, -2.54, 0.044, 0.86, 0.07, white);
  }
  part(scene, 5.8, 1.11, -1.52, 4.1, 0.12, 0.82, steel);
  for (const x of [3.97, 7.6])
    for (const z of [-1.8, -1.25])
      part(scene, x, 0.69, z, 0.13, 0.79, 0.13, dark);
  for (const [x, txt] of [
    [-5.7, "备货 / 配餐"],
    [0, "车辆交接"],
    [5.7, "收餐 / 复点"],
  ])
    makeSign(scene, txt, x, 2.29, -2.58, 2.24, 0.36, "#30594b");
  const dockLight = part(scene, 0, 2.4, -2.45, 0.57, 0.16, 0.12, yellow);
  const truck = vehicleModel().root;
  truck.scale.setScalar(0.63);
  scene.add(truck);
  const slots = [],
    pickables = [],
    round = new RoundedBoxGeometry(1, 1, 1, 2, 0.07);
  const focus = new T.Mesh(
    new T.RingGeometry(0.35, 0.43, 36),
    new T.MeshBasicMaterial({
      color: "#ffcd68",
      side: T.DoubleSide,
      depthTest: false,
    }),
  );
  focus.rotation.x = -Math.PI / 2;
  focus.renderOrder = 3;
  scene.add(focus);
  for (let i = 0; i < Math.max(...db.jobs.map((j) => j.boxes)); i++) {
    const g = new T.Group();
    scene.add(g);
    const body = part(g, 0, 0.21, 0, 0.71, 0.41, 0.61, leaf, round);
    body.userData.index = i;
    const lid = part(g, 0, 0.43, 0, 0.74, 0.07, 0.64, steel, round);
    lid.userData.index = i;
    part(g, 0, 0.23, 0.305, 0.29, 0.12, 0.019, white);
    makeSign(
      g,
      String(i + 1).padStart(2, "0"),
      0,
      0.24,
      0.32,
      0.26,
      0.13,
      "#334c43",
    );
    slots.push({ g, body, lid });
    pickables.push(body, lid);
  }
  const anchors = [
    [-5.7, 3.1, -1.55],
    [0, 3.15, -2],
    [5.7, 3.05, -1.55],
  ];
  const labels = db.stations.map((s, i) => {
    const b = document.createElement("button");
    b.textContent = s.label;
    b.onclick = () => onStation(s.id);
    pins.append(b);
    return { b, pos: new T.Vector3(...anchors[i]), id: s.id };
  });
  const aim = new T.Vector3(),
    project = new T.Vector3(),
    offset = new T.Vector3();
  let frame = 0,
    dirty = true,
    flying = false,
    activeBox = -1;
  function request() {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function draw() {
    frame = 0;
    if (flying) {
      const d = aim.clone().sub(controls.target);
      if (d.length() < 0.015) flying = false;
      d.multiplyScalar(0.19);
      controls.target.add(d);
      cam.position.add(d);
    }
    controls.update();
    if (dirty) {
      r.render(scene, cam);
      dirty = false;
      for (const { b, pos } of labels) {
        project.copy(pos).project(cam);
        b.style.left = (project.x + 1) * 50 + "%";
        b.style.top = (1 - project.y) * 50 + "%";
      }
    }
    if (flying) request();
  }
  function home() {
    flying = false;
    cam.zoom = 1;
    cam.updateProjectionMatrix();
    controls.target.set(0, 0.64, -0.16);
    cam.position.set(3.1, 15.1, 21.4);
    controls.update();
    request();
  }
  controls.addEventListener("start", () => {
    flying = false;
  });
  controls.addEventListener("change", request);
  function size() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    r.setSize(w, h, false);
    const half = Math.max(4.08, (9.6 * h) / w);
    cam.top = half;
    cam.bottom = -half;
    cam.left = (-half * w) / h;
    cam.right = -cam.left;
    cam.updateProjectionMatrix();
    request();
  }
  const ray = new T.Raycaster();
  let down;
  r.domElement.addEventListener(
    "pointerdown",
    (e) => (down = [e.clientX, e.clientY]),
  );
  r.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5)
      return;
    const rect = r.domElement.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      cam,
    );
    const hit = ray.intersectObjects(
      pickables.filter((o) => o.parent.visible),
      false,
    )[0];
    if (hit) onBox(hit.object.userData.index);
  });
  new ResizeObserver(size).observe(host);
  size();
  home();
  return {
    home,
    focus(station) {
      const x = anchors[db.stations.findIndex((s) => s.id === station)][0];
      aim.set(x * 0.18, 0.78, -0.4);
      flying = true;
      request();
    },
    update(job, s, station, index) {
      activeBox = index;
      for (const l of labels) l.b.classList.toggle("chosen", l.id === station);
      const underway = ["road", "unload", "dispute", "done", "short"].includes(
        s.phase,
      );
      const tx = underway ? 0.1 + 3.6 * s.progress : 0.1;
      truck.position.set(tx, 0.055, 2.38);
      dockLight.material = material(s.phase === "dispute" ? yellow : leaf);
      slots.forEach(({ g, body, lid }, i) => {
        g.visible = Boolean(job && i < job.boxes && s.phase !== "future");
        if (!g.visible) return;
        let x,
          z,
          y,
          tint = leaf,
          whiteLid = "#b6cbb6";
        const held = s.phase === "dispute" && i === job.boxes - 1,
          returned = ["done", "short"].includes(s.phase) && i >= s.accepted;
        if (s.phase === "road") {
          x = tx - 1.46 + Math.floor(i / 2) * 0.45;
          z = 2.38 + (i % 2 ? -0.23 : 0.23);
          y = 0.62;
          g.scale.setScalar(0.63);
        } else {
          x =
            (s.phase === "pick" ? -5.45 : s.phase === "ready" ? 0 : 5.7) +
            ((i % 4) - 1.5) * 0.92;
          z = 0.1 + Math.floor(i / 4) * 0.82;
          y = 0.25;
          g.scale.setScalar(1);
          if (held || returned) {
            x = 3.94 + (i % 4) * 0.48;
            z = 1.34;
            y = 0.26;
            tint = held ? "#c58945" : "#9a5e48";
            whiteLid = held ? "#e9a549" : "#cf9068";
            if (returned) {
              x = tx - 1.25 + Math.floor((i - s.accepted) / 2) * 0.46;
              z = 2.38 + ((i - s.accepted) % 2 ? -0.23 : 0.23);
              y = 0.62;
              g.scale.setScalar(0.63);
            }
          } else if (s.phase === "dispute") {
            tint = "#82958a";
            whiteLid = "#668b79";
          }
        }
        body.material = material(tint);
        lid.material = material(whiteLid);
        g.position.set(x, y, z);
      });
      focus.visible = activeBox >= 0 && slots[activeBox]?.g.visible;
      if (focus.visible) {
        const g = slots[activeBox].g;
        focus.position.copy(g.position);
        focus.position.y += 0.485 * g.scale.y;
      }
      request();
    },
  };
}
