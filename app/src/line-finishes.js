import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { N8AOPass } from "n8ao";
import { environmentFromHDR } from "./render-materials.js";
import highBay from "./assets/workshop.hdr?url&inline";
import onionModel from "./assets/onion.glb?url&inline";
import potatoModel from "./assets/sweet-potato.glb?url&inline";
import crateModel from "./assets/produce-crate.glb?url&inline";
import panelModel from "./assets/distribution-box.glb?url&inline";

// Keep the offline model deterministic, including the surface details at each zoom.
function randomSeries(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function canvasContext(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
}
export function kitchenLighting(renderer) {
  const { sky, reflections } = environmentFromHDR(renderer, highBay);
  sky.dispose();
  return reflections;
}

// Capture the stationary equipment once. The service lights and window strips
// reflect in the steel without drawing six additional views on each frame.
export function reflectWorkshop(renderer, scene, steel) {
  const generator = new T.PMREMGenerator(renderer);
  const lights = new T.Group();
  const diffuser = new T.MeshBasicMaterial({
    color: new T.Color(7.8, 8.1, 8.4),
  });
  const sheet = new T.BoxGeometry();
  for (const x of [-6, -2, 2, 6, 10]) {
    const strip = new T.Mesh(sheet, diffuser);
    strip.scale.set(0.42, 0.14, 12);
    strip.position.set(x, 5.5, 0);
    lights.add(strip);
    const window = new T.Mesh(sheet, diffuser);
    window.scale.set(1.6, 4, 0.2);
    window.position.set(x, 2.2, 8);
    lights.add(window);
  }
  scene.add(lights);
  const probe = generator.fromScene(scene, 0, 0.13, 52, {
    size: 128,
    position: new T.Vector3(2.9, 1.32, -1.72),
  });
  lights.removeFromParent();
  sheet.dispose();
  diffuser.dispose();
  generator.dispose();
  steel.envMap = probe.texture;
  steel.envMapIntensity = 1.14;
  steel.needsUpdate = true;
}

// Both split-screen views share the same target. Only the output pass writes to the active viewport.
export function workshopRenderer(renderer, scene, camera) {
  if (!renderer.extensions.has("EXT_color_buffer_float")) {
    return () => renderer.render(scene, camera);
  }
  const occlusion = new N8AOPass(scene, camera, 2, 2);
  occlusion.setQualityMode("Low");
  occlusion.beautyRenderTarget.samples = Math.min(
    4,
    renderer.capabilities.maxSamples,
  );
  Object.assign(occlusion.configuration, {
    aoRadius: 0.93,
    intensity: 4.5,
    distanceFalloff: 0.75,
    halfRes: true,
    gammaCorrection: false,
    depthMips: false,
  });
  const buffer = new T.WebGLRenderTarget(2, 2, {
    type: T.HalfFloatType,
    depthBuffer: false,
  });
  const output = new OutputPass();
  output.renderToScreen = true;
  const preview = new T.WebGLRenderTarget(2, 2, { type: T.HalfFloatType });
  return (w, h, fastPreview) => {
    if (fastPreview) {
      const density = Math.min(1, Math.sqrt(360000 / (w * h)));
      preview.setSize(
        Math.max(2, Math.round(w * density)),
        Math.max(2, Math.round(h * density)),
      );
      renderer.setRenderTarget(preview);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      output.render(renderer, null, preview);
      return;
    }
    const density = Math.min(
      renderer.getPixelRatio(),
      Math.sqrt(2200000 / (w * h)),
    );
    const width = Math.max(2, Math.round((w * density) / 2) * 2);
    const height = Math.max(2, Math.round((h * density) / 2) * 2);
    if (buffer.width !== width || buffer.height !== height) {
      buffer.setSize(width, height);
      occlusion.setSize(width, height);
    }
    occlusion.render(renderer, buffer);
    output.render(renderer, null, buffer);
  };
}

export async function fitEquipment(plant, rear) {
  const loader = new GLTFLoader();
  const [crates, cabinets, onions, potatoes] = await Promise.all(
    [crateModel, panelModel, onionModel, potatoModel].map((url) =>
      loader.loadAsync(url),
    ),
  );
  const prototype = crates.scene.children[0];
  const boxes = new T.InstancedMesh(prototype.geometry, prototype.material, 27);
  boxes.receiveShadow = boxes.castShadow = true;
  const pose = new T.Object3D();
  pose.scale.set(1.9, 1.87, 1.38);
  pose.rotation.y = Math.PI / 2;
  let index = 0;
  for (const x of [-6.76, -4.65, -2.54]) {
    for (let level = 0; level < 3; level++) {
      for (let column = -1; column <= 1; column++) {
        pose.position.set(x + 0.61 * column, 0.28 + level * 0.73, -4.36);
        pose.updateMatrix();
        boxes.setMatrixAt(index, pose.matrix);
        boxes.setColorAt(
          index,
          new T.Color(["#89b9d2", "#b3e2aa", "#ffca75"][level]),
        );
        index++;
      }
    }
  }
  prototype.material.color.set(0xffffff);
  plant.add(boxes);
  const random = randomSeries(671);
  for (const [row, source] of [onions, potatoes, onions].entries()) {
    const food = source.scene.children[0];
    const pieces = new T.InstancedMesh(food.geometry, food.material, 24);
    pieces.castShadow = pieces.receiveShadow = true;
    for (let i = 0; i < pieces.count; i++) {
      const size = 1.76 + random() * 0.51;
      pose.position.set(
        -7.18 + row * 0.65 + (i % 3) * 0.16 + random() * 0.035,
        row === 1 ? 0.996 : 0.901,
        -2.18 + Math.floor(i / 3) * 0.17 + random() * 0.04,
      );
      pose.rotation.set(
        row === 1 ? 1.52 : random() * 0.24,
        random() * 6.28,
        random() * 0.32,
      );
      pose.scale.setScalar(size);
      pose.updateMatrix();
      pieces.setMatrixAt(i, pose.matrix);
    }
    plant.add(pieces);
  }
  for (const x of [-9.72, 9.72]) {
    const panel = cabinets.scene.clone();
    panel.scale.setScalar(2.7);
    panel.position.set(x, 1.39, -4.76);
    panel.traverse((object) => {
      if (object.isMesh) object.castShadow = object.receiveShadow = true;
    });
    rear.add(panel);
  }
}

export function brushedSteel() {
  const ctx = canvasContext(256, 256);
  const random = randomSeries(61);
  for (let y = 0; y < 256; y++) {
    const value = Math.round(195 + random() * 60);
    ctx.fillStyle = `rgb(${value},${value},${value})`;
    ctx.fillRect(0, y, 256, 1);
    ctx.fillStyle = "#ffffff29";
    ctx.fillRect(random() * 256, y, random() * 120, 1);
  }
  const finish = new T.CanvasTexture(ctx.canvas);
  finish.anisotropy = 4;
  return new T.MeshStandardMaterial({
    color: 0xc1d1dc,
    metalness: 0.9,
    roughness: 0.2,
    roughnessMap: finish,
    bumpMap: finish,
    bumpScale: 0.006,
  });
}

// One seamless section of the slatted conveyor. Each lane owns its UV offset.
export function conveyorSurface() {
  const ctx = canvasContext(512, 256);
  for (let i = 0; i < 8; i++) {
    const x = i * 64;
    const sheen = ctx.createLinearGradient(x, 0, x + 64, 0);
    for (const [at, color] of [
      [0, "#112331"],
      [0.09, "#2d4659"],
      [0.17, "#a4bbc7"],
      [0.31, "#708e9f"],
      [0.86, "#526b7a"],
      [0.96, "#253d52"],
      [1, "#112331"],
    ])
      sheen.addColorStop(at, color);
    ctx.fillStyle = sheen;
    ctx.fillRect(x, 0, 64, 256);
    ctx.fillStyle = "#263f4c";
    for (const y of [12, 234]) ctx.fillRect(x + 26, y, 12, 10);
  }
  for (const y of [30, 216]) {
    ctx.fillStyle = "#cae5ef";
    ctx.fillRect(11, y, 45, 10);
    ctx.fillRect(75, y, 45, 10);
  }
  const texture = new T.CanvasTexture(ctx.canvas);
  texture.wrapS = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function broth(seed, batch) {
  const ctx = canvasContext(256, 256);
  const random = randomSeries(seed);
  const base = ctx.createRadialGradient(106, 108, 24, 128, 128, 128);
  const [center, edge] = [
    ["#dac68a", "#b6975f"],
    ["#ae5721", "#783916"],
    ["#d7ac57", "#8f7229"],
  ][batch];
  base.addColorStop(0, center);
  base.addColorStop(1, edge);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);
  const pieces = [
    ["#e9cf88", "#ece6ca", "#c99050", "#9c753f", "#fff0b9"],
    ["#e59b51", "#c77839", "#9e330f", "#b94218", "#fab66b"],
    ["#55823a", "#97a34a", "#d99639", "#4c622b", "#f9e19e"],
  ][batch];
  for (let i = 0; i < 155; i++) {
    ctx.save();
    ctx.translate(random() * 256, random() * 256);
    ctx.rotate(random() * Math.PI);
    ctx.fillStyle = pieces[i % pieces.length];
    ctx.globalAlpha = 0.55 + random() * 0.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 2 + random() * 11, 2 + random() * 4, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = "#fff5ce91";
  ctx.lineWidth = 1.8;
  for (let i = 0; i < 200; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 120 * (1 - random() ** 3);
    ctx.beginPath();
    ctx.arc(
      128 + Math.cos(angle) * radius,
      128 + Math.sin(angle) * radius,
      1 + random() * 4,
      0,
      4.6,
    );
    ctx.stroke();
  }
  const surface = new T.CanvasTexture(ctx.canvas);
  surface.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map: surface,
    bumpMap: surface,
    bumpScale: 0.012,
    roughness: 0.32,
  });
}

export function crateLid() {
  const ctx = canvasContext(256, 192);
  ctx.fillStyle = "#dce9ed";
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = "#9eb4be";
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, 224, 160);
  ctx.fillStyle = "#f4fbff";
  ctx.fillRect(22, 22, 212, 148);
  ctx.fillStyle = "#077e73";
  ctx.fillRect(48, 0, 20, 192);
  ctx.fillStyle = "#203e50";
  for (const x of [115, 122, 131, 136, 148, 154, 165, 174, 181, 187, 197]) {
    ctx.fillRect(x, 68, (x % 5) + 2, 36);
  }
  ctx.fillRect(115, 114, 52, 6);
  ctx.fillStyle = "#8298a1";
  ctx.fillRect(174, 114, 25, 6);
  const map = new T.CanvasTexture(ctx.canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshStandardMaterial({ map, roughness: 0.43 });
}

export function steamTexture() {
  const ctx = canvasContext(128, 128);
  const random = randomSeries(47);
  for (let i = 0; i < 90; i++) {
    const y = 21 + random() * 85;
    const x = 64 + 14 * Math.sin(y / 14) + (random() - 0.5) * 38;
    const puff = ctx.createRadialGradient(x, y, 0, x, y, 4 + random() * 15);
    puff.addColorStop(0, "rgba(239,250,255,0.24)");
    puff.addColorStop(1, "rgba(239,250,255,0)");
    ctx.fillStyle = puff;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new T.CanvasTexture(ctx.canvas);
}
