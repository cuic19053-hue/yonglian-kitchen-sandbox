import * as T from "three";
import { fitInspectionKit } from "./inspection-kit.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// The walk-through and desk share one renderer, one set of vehicles and one plant.
export function createField(
  scene,
  renderer,
  orbit,
  layout,
  host,
  lights,
  buildings,
  setMotionDetail,
) {
  const cam = new T.PerspectiveCamera(64, 1, 0.045, 220);
  cam.rotation.order = "YXZ";
  scene.add(cam);
  const { inspection: nav, nodes } = layout;
  const step = new T.Vector3(),
    look = new T.Vector3(),
    desired = new T.Vector3();
  const environment = new T.Group(),
    beacon = new T.Group();
  environment.visible = false;
  scene.add(environment);
  environment.add(beacon);
  const kit = fitInspectionKit(environment, cam, layout);
  const ringMat = new T.MeshBasicMaterial({
    color: 0xffb64c,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new T.Mesh(new T.RingGeometry(0.44, 0.48, 48), ringMat);
  ring.rotation.x = -Math.PI / 2;
  beacon.add(ring);
  const halo = ring.clone();
  halo.material = ringMat.clone();
  beacon.add(halo);
  const glow = new T.Mesh(
    new T.CylinderGeometry(0.45, 0.45, 1.8, 24, 1, true),
    new T.ShaderMaterial({
      uniforms: { tint: { value: new T.Color(0xffb13e) } },
      vertexShader:
        "varying float v; void main(){v=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "uniform vec3 tint;varying float v;void main(){gl_FragColor=vec4(tint,.21*pow(1.-v,2.));}",
      depthWrite: false,
      transparent: true,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
    }),
  );
  glow.position.y = 0.9;
  beacon.add(glow);
  const roofMat = new T.MeshStandardMaterial({
    color: 0x38544e,
    metalness: 0.35,
    roughness: 0.68,
  });
  const ribMat = new T.MeshStandardMaterial({
    color: 0x5b716a,
    metalness: 0.48,
    roughness: 0.61,
  });
  const distantMat = new T.MeshStandardMaterial({
    color: 0x3e524e,
    roughness: 0.92,
  });
  const warmMat = new T.MeshBasicMaterial({
    color: 0xffdb8e,
    toneMapped: false,
  });
  const liner = new T.MeshStandardMaterial({
    color: 0xb4c2bd,
    metalness: 0.32,
    roughness: 0.43,
  });
  const diffuser = new T.MeshBasicMaterial({
    color: 0xe8f7ff,
    toneMapped: false,
  });
  const cube = new T.BoxGeometry(),
    cyl = new T.CylinderGeometry(1, 1, 1, 16);
  const batches = new Map();
  function piece(geo, mat, x, y, z, w, h, d) {
    const transform = new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion(),
      new T.Vector3(w, h, d),
    );
    const list = batches.get(mat) || [];
    list.push(geo.clone().applyMatrix4(transform));
    batches.set(mat, list);
  }
  for (const [id, w, d] of [
    ["cold", 5.55, 5.96],
    ["prep", 5.96, 5.95],
    ["dock", 6.1, 4.55],
  ]) {
    const [x, z] = nodes[id].position;
    piece(cube, roofMat, x, 3.53, z, w, 0.14, d);
    for (let xx = -w / 2 + 0.15; xx < w / 2; xx += 0.44)
      piece(cube, ribMat, x + xx, 3.62, z, 0.045, 0.068, d);
    piece(cube, warmMat, x, 3.35, z + d / 2 - 0.13, w - 0.32, 0.045, 0.052);
    piece(cube, liner, x, 3.446, z, w - 0.12, 0.024, d - 0.1);
    for (let zz = -d / 2 + 0.55; zz < d / 2; zz += 0.57)
      piece(cube, ribMat, x, 3.423, z + zz, w - 0.14, 0.014, 0.017);
    const tube = id === "cold" ? diffuser : warmMat;
    for (const xx of [-1.56, 1.41]) {
      piece(cube, ribMat, x + xx, 3.37, z, 0.3, 0.091, 2.36);
      piece(cube, tube, x + xx, 3.305, z, 0.21, 0.047, 2.2);
      for (const edge of [-1, 1])
        piece(cube, liner, x + xx, 3.31, z + edge * 1.13, 0.27, 0.08, 0.085);
    }
    const lamp = new T.PointLight(
      id === "cold" ? 0xe2f4ff : 0xffe7ba,
      id === "cold" ? 18 : 12,
      7,
      2,
    );
    lamp.position.set(x, 3.05, z + 0.68);
    environment.add(lamp);
  }
  const [cx, cz] = nodes.cold.position;
  // Flush insulated wall joints are visible from the aisle, at their real depth.
  for (let z = cz - 2.37; z < cz + 2.6; z += 0.46) {
    piece(cube, ribMat, cx - 2.437, 1.78, z, 0.018, 2.74, 0.012);
  }
  piece(cube, liner, cx - 2.424, 0.71, cz, 0.027, 0.51, 5.58);
  piece(cube, ribMat, cx - 2.403, 0.98, cz, 0.03, 0.035, 5.58);
  // Windowed partition lets the operator see into the packing bay.
  piece(cube, liner, cx + 2.52, 0.84, cz, 0.125, 0.9, 5.45);
  piece(cube, liner, cx + 2.52, 2.89, cz, 0.125, 0.84, 5.45);
  for (let z = cz - 2.62; z < cz + 2.9; z += 1.32)
    piece(cube, ribMat, cx + 2.52, 1.84, z, 0.15, 1.2, 0.055);
  piece(cube, ribMat, cx + 2.52, 1.31, cz, 0.16, 0.075, 5.45);
  for (let i = 0; i < 18; i++) {
    const x = ((i % 9) - 4) * 8.1,
      z = i < 9 ? -26 : 27,
      h = 3 + ((i * 7) % 5);
    piece(cube, distantMat, x, h / 2 - 0.7, z, 6.7, h, 6.3);
    for (let j = -2; j <= 2; j++)
      piece(
        cube,
        ribMat,
        x + j * 1.2,
        h - 0.98,
        z + (i < 9 ? 3.18 : -3.18),
        0.9,
        0.52,
        0.06,
      );
    if (i % 3 === 0) {
      piece(cyl, ribMat, x + 3.35, 2.2, z + 1.4, 1.2, 5.9, 1.2);
      piece(cyl, ribMat, x + 3.8, 5.4, z - 0.52, 0.22, 8.5, 0.22);
    }
  }
  piece(cube, distantMat, 0, -0.84, 0, 190, 0.2, 190);
  for (const [m, geos] of batches) {
    const o = new T.Mesh(mergeGeometries(geos), m);
    o.receiveShadow = true;
    o.castShadow = m === ribMat || m === roofMat || m === liner;
    environment.add(o);
    geos.forEach((g) => g.dispose());
  }
  const fxLight = new T.PointLight(0xfcc786, 2.5, 4.5, 2);
  environment.add(fxLight);
  const keys = new Set();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let active = false,
    paused = false,
    mode = "walk",
    targetId = null,
    path = [],
    drag = null,
    touch = [0, 0],
    frameHandler = null;
  let tracking = null,
    cue = 0,
    phase = 0,
    lastStamp = 0,
    slow = 0,
    idle = 0,
    still = false,
    constrained = false,
    changed = true,
    dpr = 1,
    priorDpr = 1,
    glide = null,
    snapshot;
  const eye = 1.74;
  let scannedBatch = "",
    scannedId = "";
  function size() {
    changed = true;
    cam.aspect = host.clientWidth / Math.max(1, host.clientHeight);
    cam.updateProjectionMatrix();
  }
  function aimNode(id) {
    const [x, z] = nodes[id].position;
    cam.lookAt(x, 1.36, z);
  }
  function enter(onFrame) {
    snapshot = {
      fog: scene.fog,
      background: scene.background,
      backgroundIntensity: scene.backgroundIntensity,
      backgroundBlurriness: scene.backgroundBlurriness,
    };
    scene.background = lights.sky;
    scene.backgroundRotation.copy(scene.environmentRotation);
    scene.backgroundIntensity = 0.72;
    scene.backgroundBlurriness = 0.065;
    active = true;
    paused = false;
    mode = "walk";
    frameHandler = onFrame;
    tracking = null;
    glide = null;
    path = [];
    keys.clear();
    touch = [0, 0];
    lastStamp = 0;
    slow = 0;
    idle = 0;
    still = false;
    constrained = false;
    changed = true;
    orbit.enabled = false;
    environment.visible = true;
    scene.fog = new T.FogExp2(0xabbab1, 0.018);
    lights.sun.color.setHex(0xffd19a);
    lights.sun.position.set(-10, 10.4, 8);
    lights.sun.intensity = 2.55;
    lights.hemi.intensity = 0.65;
    renderer.toneMappingExposure = 0.94;
    priorDpr = renderer.getPixelRatio();
    dpr = Math.min(
      devicePixelRatio,
      1.35,
      1600 / Math.max(1, host.clientWidth),
    );
    renderer.setPixelRatio(dpr);
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    cam.visible = true;
    cam.position.set(nav.spawn[0] + 4, 6.2, nav.spawn[1] + 5);
    aimNode("cold");
    size();
  }
  function exit() {
    setMotionDetail(false);
    active = false;
    paused = false;
    cam.visible = false;
    environment.visible = false;
    keys.clear();
    touch = [0, 0];
    path = [];
    glide = null;
    drag = null;
    frameHandler = null;
    orbit.enabled = true;
    scene.fog = snapshot.fog;
    scene.background = snapshot.background;
    scene.backgroundIntensity = snapshot.backgroundIntensity;
    scene.backgroundBlurriness = snapshot.backgroundBlurriness;
    lights.sun.color.setHex(0xffefdb);
    lights.sun.position.set(-9, 19, 12);
    lights.sun.intensity = 2.1;
    lights.hemi.intensity = 1.05;
    renderer.toneMappingExposure = 0.83;
    // The desk uses a different sun angle, but its buildings remain static.
    renderer.shadowMap.needsUpdate = true;
    renderer.setPixelRatio(priorDpr);
  }
  function target(id, storage) {
    if (id !== targetId || storage) changed = true;
    targetId = id;
    kit.markSlot(id, storage);
    beacon.visible = Boolean(id);
    if (!id) return;
    const [x, z] = nodes[id].position;
    const [dx, dz] = storage?.node === id ? storage.offset : [0, 1.15];
    beacon.position.set(x + dx, 0.49, z + dz);
    fxLight.position.set(x + dx, 2.18, z + dz + 0.85);
  }
  function canWalk(x, z) {
    return nav.walkways.some(
      ([xmin, xmax, zmin, zmax]) =>
        x >= xmin && x <= xmax && z >= zmin && z <= zmax,
    );
  }
  function settle() {
    if (!glide || mode !== "walk") return;
    cam.position.copy(glide.end);
    cam.lookAt(glide.at);
    glide = null;
  }
  function move(dx, dz) {
    if (canWalk(cam.position.x + dx, cam.position.z)) cam.position.x += dx;
    if (canWalk(cam.position.x, cam.position.z + dz)) cam.position.z += dz;
  }
  function distance() {
    if (!targetId) return Infinity;
    const [x, z] = nav.stops[targetId];
    return Math.hypot(cam.position.x - x, cam.position.z - z);
  }
  function guide() {
    if (!targetId || mode !== "walk") return;
    const [x, z] = nav.stops[targetId],
      [jx, jz] = nav.junction;
    settle();
    path = [];
    if (cam.position.z < 0) path.push([cam.position.x, jz]);
    if (z < 0) path.push([jx, jz], [jx, z]);
    else path.push([cam.position.x, jz], [x, jz]);
    path.push([x, z]);
    keys.clear();
  }
  function walkAt(id) {
    mode = "walk";
    path = [];
    tracking = null;
    if (targetId !== id) target(id);
    const [x, z] = nav.stops[id];
    const destination = new T.Vector3(x + 0.32, eye, z + 0.49);
    const [nx, nz] = nodes[id].position;
    transition(destination, new T.Vector3(nx, 1.38, nz), 1.5);
  }
  function transition(to, at, seconds) {
    cam.getWorldDirection(look);
    look.multiplyScalar(5).add(cam.position);
    glide = {
      start: cam.position.clone(),
      end: to,
      from: look.clone(),
      at,
      elapsed: 0,
      duration: reduced ? 0.01 : seconds,
    };
  }
  function overview() {
    mode = "overview";
    target(null);
    path = [];
    tracking = null;
    transition(new T.Vector3(12, 12.8, 18), new T.Vector3(0, 0.4, -1.4), 1.1);
  }
  // Find the roof clearance along the actual sight line, including a camera easing
  // between two good poses. This keeps foreground buildings out of the truck shot.
  const sightRay = new T.Ray(),
    intersection = new T.Vector3(),
    fromAbove = new T.Vector3(),
    candidate = new T.Vector3();
  function clearance(eye, subject) {
    fromAbove.set(subject.x, 1, subject.z);
    sightRay.origin.copy(fromAbove);
    sightRay.direction.set(eye.x - subject.x, 0, eye.z - subject.z);
    const length = sightRay.direction.length();
    if (length < 0.01) return eye.y;
    sightRay.direction.multiplyScalar(1 / length);
    let height = eye.y;
    for (const box of buildings) {
      if (
        box.containsPoint(fromAbove) ||
        !sightRay.intersectBox(box, intersection)
      )
        continue;
      const factor = fromAbove.distanceTo(intersection) / length;
      if (factor < 0.03 || factor > 1) continue;
      height = Math.max(
        height,
        subject.y + (box.max.y + 0.3 - subject.y) / factor,
      );
    }
    return height;
  }
  let external = false;
  function chase(motion, plan, t, hood) {
    mode = "ride";
    glide = null;
    target(null);
    const first = plan.stops[0];
    const schoolDock = layout.roads[first.site];
    const holding =
      first.arrival &&
      t >=
        Number(first.arrival.slice(0, 2)) * 60 + Number(first.arrival.slice(3));
    if (hood && motion.vehiclePresent) {
      const [x, z] = motion.position,
        dx = Math.cos(motion.heading),
        dz = Math.sin(motion.heading);
      external = false;
      tracking = {
        to: new T.Vector3(x + dx * 0.32, 1.83, z + dz * 0.32),
        at: new T.Vector3(x + dx * 6, 1.06, z + dz * 6),
      };
      return;
    }
    const [x, z] = holding ? schoolDock : motion.position;
    const dir = motion.state === "在途" ? motion.heading : 0;
    external = true;
    const at = holding
      ? new T.Vector3(
          nodes[first.site].position[0],
          1.65,
          nodes[first.site].position[1],
        )
      : new T.Vector3(x, 1.02, z);
    let score = Infinity;
    for (const side of [1, -1]) {
      for (const angle of [0.86, 0.3, 1.34]) {
        const yaw = dir + side * angle;
        candidate.set(
          x + 4.2 * Math.cos(yaw),
          holding ? 3.15 : 2.08,
          z + 4.2 * Math.sin(yaw),
        );
        const ideal = candidate.y;
        candidate.y = clearance(candidate, at);
        const cost =
          (candidate.y - ideal) * 5 +
          Math.abs(angle - 0.86) +
          0.07 * cam.position.distanceTo(candidate);
        if (cost < score) {
          desired.copy(candidate);
          score = cost;
        }
      }
    }
    tracking = { to: desired.clone(), at };
  }
  function setPaused(flag) {
    paused = flag;
    changed = true;
    keys.clear();
    touch = [0, 0];
    drag = null;
    lastStamp = 0;
  }
  const canvas = renderer.domElement;
  canvas.addEventListener("pointerdown", (e) => {
    if (!active || paused || mode !== "walk") return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    path = [];
    settle();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    changed = true;
    cam.rotation.y -= (e.clientX - drag.x) * 0.004;
    cam.rotation.x = T.MathUtils.clamp(
      cam.rotation.x - (e.clientY - drag.y) * 0.0034,
      -1.12,
      1.12,
    );
    cam.rotation.z = 0;
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(event, () => (drag = null));
  function advance(now) {
    const dt = Math.min(0.14, lastStamp ? (now - lastStamp) / 1000 : 0);
    lastStamp = now;
    if (paused) return false;
    const moving = Boolean(
      glide ||
      keys.size ||
      path.length ||
      drag ||
      touch[0] ||
      touch[1] ||
      cue > 0 ||
      mode === "ride",
    );
    if (moving) {
      idle = 0;
      if (still) {
        renderer.setPixelRatio(dpr);
        setMotionDetail(constrained);
        still = false;
      }
    } else idle += dt;
    if (!still && idle > 0.32) {
      renderer.setPixelRatio(
        Math.min(
          Math.max(1.2, devicePixelRatio),
          1.75,
          2200 / Math.max(1, host.clientWidth),
        ),
      );
      changed = true;
      still = true;
      setMotionDetail(false);
    }
    let paint = moving || changed || !still;
    slow = moving && dt > 0.065 ? slow + 1 : 0;
    if (slow >= 6 && (!constrained || dpr > 0.6)) {
      constrained = true;
      dpr = Math.min(dpr, Math.max(0.6, dpr * 0.82));
      renderer.setPixelRatio(dpr);
      setMotionDetail(true);
      slow = 0;
    }
    if (glide) {
      glide.elapsed += dt;
      const f = Math.min(1, glide.elapsed / glide.duration),
        e = f * f * (3 - 2 * f);
      cam.position.lerpVectors(glide.start, glide.end, e);
      look.lerpVectors(glide.from, glide.at, e);
      cam.lookAt(look);
      if (f >= 1) glide = null;
    } else if (mode === "walk") {
      const forward =
        Number(keys.has("KeyW") || keys.has("ArrowUp")) -
        Number(keys.has("KeyS") || keys.has("ArrowDown")) +
        touch[1];
      const side =
        Number(keys.has("KeyD") || keys.has("ArrowRight")) -
        Number(keys.has("KeyA") || keys.has("ArrowLeft")) +
        touch[0];
      if (forward || side) {
        path = [];
        const norm = Math.max(1, Math.hypot(forward, side)),
          speed = (dt * 3.4) / norm,
          yaw = cam.rotation.y;
        move(
          (-Math.sin(yaw) * forward + Math.cos(yaw) * side) * speed,
          (-Math.cos(yaw) * forward - Math.sin(yaw) * side) * speed,
        );
      } else if (path.length) {
        const [x, z] = path[0],
          dx = x - cam.position.x,
          dz = z - cam.position.z,
          dist = Math.hypot(dx, dz);
        const ratio = Math.min(1, (dt * 5.4) / Math.max(0.001, dist));
        move(dx * ratio, dz * ratio);
        if (targetId) {
          const [nx, nz] = nodes[targetId].position;
          look.set(nx, 1.4, nz);
          cam.lookAt(look);
        }
        if (dist < 0.07) path.shift();
      }
    } else if (mode === "ride" && tracking) {
      cam.position.lerp(tracking.to, 1 - Math.exp(-dt * 4.5));
      if (external) cam.position.y = clearance(cam.position, tracking.at);
      cam.lookAt(tracking.at);
    }
    if (moving || !still) phase += dt;
    cue = Math.max(0, cue - dt);
    kit.update(mode === "walk", cam.aspect, cue, phase);
    const pulse = reduced ? 0.35 : (phase % 1.8) / 1.8;
    halo.scale.setScalar(1 + pulse * 1.4 + cue);
    halo.material.opacity = (1 - pulse) * 0.5;
    fxLight.intensity = targetId ? 2.5 + cue * 2.2 : 0;
    frameHandler?.(dt);
    paint = paint || changed;
    changed = false;
    return paint;
  }
  function worldMarker() {
    if (!targetId) return null;
    step.copy(beacon.position);
    step.y += 1.38;
    step.project(cam);
    return {
      x: (step.x * 0.5 + 0.5) * 100,
      y: (0.5 - step.y * 0.5) * 100,
      visible:
        step.z > 0 &&
        step.z < 1 &&
        Math.abs(step.x) < 0.88 &&
        Math.abs(step.y) < 0.65,
    };
  }
  return {
    cam,
    enter,
    exit,
    size,
    advance,
    target,
    guide,
    walkAt,
    overview,
    chase,
    distance,
    worldMarker,
    setPaused,
    key(code, down) {
      down ? keys.add(code) : keys.delete(code);
      if (down) settle();
    },
    touch(x, z) {
      touch = [x, z];
      settle();
    },
    scanner(batch, id) {
      scannedBatch = batch;
      scannedId = id;
      changed = true;
      kit.record(batch, id);
    },
    scan() {
      changed = true;
      cue = 1;
      kit.record(scannedBatch, scannedId, true);
    },
    get effectTime() {
      return phase;
    },
    get active() {
      return active;
    },
    get paused() {
      return paused;
    },
    get auto() {
      return Boolean(path.length);
    },
    get heading() {
      return -cam.rotation.y;
    },
    get position() {
      return cam.position;
    },
  };
}
