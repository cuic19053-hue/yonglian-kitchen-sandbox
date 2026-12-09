import * as T from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import radiance from "./assets/yard-light.hdr?url&inline";
import asphaltUrl from "./assets/asphalt.webp?inline";
import concreteUrl from "./assets/concrete.webp?inline";
import roughUrl from "./assets/concrete-rough.webp?inline";

// The same embedded panorama supplies the outdoor background and filtered specular light.
export function yardEnvironment(renderer) {
  return environmentFromHDR(renderer,radiance);
}

export function environmentFromHDR(renderer,radiance) {
  const bytes = Uint8Array.from(
    atob(radiance.substring(radiance.indexOf(",") + 1)),
    (c) => c.charCodeAt(0),
  );
  const { data, width, height, type } = new HDRLoader().parse(bytes.buffer);
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat, type);
  Object.assign(texture, {
    mapping: T.EquirectangularReflectionMapping,
    colorSpace: T.LinearSRGBColorSpace,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    flipY: true,
  });
  texture.needsUpdate = true;
  const pmrem = new T.PMREMGenerator(renderer);
  const filtered = pmrem.fromEquirectangular(texture);
  pmrem.dispose();
  return { sky: texture, reflections: filtered.texture };
}

export function yardSurfaces(invalidate) {
  const loader = new T.TextureLoader();
  function repeat(url, color) {
    const map = loader.load(url, invalidate);
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = 4;
    if (color) map.colorSpace = T.SRGBColorSpace;
    return map;
  }
  const concrete = repeat(concreteUrl, true),
    rough = repeat(roughUrl, false),
    asphalt = repeat(asphaltUrl, true);
  const road = new T.MeshStandardMaterial({
    map: asphalt,
    color: 0xa9ada5,
    roughnessMap: rough,
    roughness: 0.72,
    metalness: 0.05,
  });
  const apron = new T.MeshStandardMaterial({
    map: concrete,
    color: 0xc4c9ba,
    roughnessMap: rough,
    roughness: 0.98,
  });
  road.userData.tileSize = 2.85;
  apron.userData.tileSize = 2.75;
  return { road, apron };
}

// Meter-scaled planar UVs avoid stretching one photograph over an entire yard.
function projectUV(geometry, scale) {
  const { position: p, normal: n, uv } = geometry.attributes;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    if (Math.abs(n.getY(i)) > 0.65) uv.setXY(i, x / scale, -z / scale);
    else if (Math.abs(n.getX(i)) > 0.65) uv.setXY(i, z / scale, y / scale);
    else uv.setXY(i, x / scale, y / scale);
  }
}

// A coarse solid grid is only used while baking. The GPU gets regular vertex colours.
function visibilityGrid(objects) {
  const cell = 0.18,
    nx = 164,
    ny = 42,
    nz = 100,
    ox = (-nx * cell) / 2,
    oy = -0.9,
    oz = (-nz * cell) / 2;
  const occupied = new Uint8Array(nx * ny * nz);
  const bounds = new T.Box3();
  for (const o of objects) {
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    bounds.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    const a = bounds.min,
      b = bounds.max;
    if (b.x - a.x < 0.06 || b.y - a.y < 0.09 || b.z - a.z < 0.06) continue;
    const x0 = Math.max(0, Math.ceil((a.x - ox) / cell - 0.5)),
      x1 = Math.min(nx, Math.ceil((b.x - ox) / cell - 0.5));
    for (
      let z = Math.max(0, Math.ceil((a.z - oz) / cell - 0.5));
      z < Math.min(nz, Math.ceil((b.z - oz) / cell - 0.5));
      z++
    )
      for (
        let y = Math.max(0, Math.ceil((a.y - oy) / cell - 0.5));
        y < Math.min(ny, Math.ceil((b.y - oy) / cell - 0.5));
        y++
      ) {
        const start = (z * ny + y) * nx;
        if (x0 < x1) occupied.fill(1, start + x0, start + x1);
      }
  }
  const directions = [];
  for (let i = 0; i < 18; i++) {
    const y = 1 - (2 * (i + 0.5)) / 18,
      r = Math.sqrt(1 - y * y),
      angle = i * 2.399963;
    directions.push([Math.cos(angle) * r, y, Math.sin(angle) * r]);
  }
  const distances = [0.22, 0.47, 0.88, 1.55],
    weights = [1, 0.84, 0.6, 0.34];
  return (x, y, z, ax, ay, az) => {
    let shade = 0,
      total = 0;
    for (const [dx, dy, dz] of directions) {
      const alignment = dx * ax + dy * ay + dz * az;
      if (alignment <= 0) continue;
      total += alignment;
      for (let j = 0; j < distances.length; j++) {
        const d = distances[j];
        const u = Math.floor((x + ax * 0.135 + dx * d - ox) / cell),
          v = Math.floor((y + ay * 0.135 + dy * d - oy) / cell),
          w = Math.floor((z + az * 0.135 + dz * d - oz) / cell);
        if (
          u >= 0 &&
          v >= 0 &&
          w >= 0 &&
          u < nx &&
          v < ny &&
          w < nz &&
          occupied[(w * ny + v) * nx + u]
        ) {
          shade += alignment * weights[j];
          break;
        }
      }
    }
    return 1 - (0.64 * shade) / total;
  };
}

// Combine colour variants with the same surface finish, while retaining textured signs.
// Door leaves are batched separately so their pivots remain available to the simulation.
export function batchModel(root, { ambient = false, shared } = {}) {
  root.updateWorldMatrix(true, true);
  const objects = [];
  root.traverse((o) => {
    if (o.isMesh) objects.push(o);
  });
  const visibility = ambient ? visibilityGrid(objects) : null;
  const inverse = new T.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map(),
    matrices = new T.Matrix4();
  const palette = shared || new Map();
  for (const object of objects) {
    const mat = object.material;
    const key = [
      mat.type,
      mat.roughness,
      mat.metalness,
      mat.map?.uuid,
      mat.roughnessMap?.uuid,
      mat.emissive?.getHex(),
      mat.emissiveIntensity,
      mat.side,
    ].join("/");
    if (!palette.has(key)) {
      const m = mat.clone();
      m.color.set(0xffffff);
      m.vertexColors = true;
      palette.set(key, m);
    }
    matrices.multiplyMatrices(inverse, object.matrixWorld);
    const geometry = object.geometry.index
      ? object.geometry.toNonIndexed()
      : object.geometry.clone();
    geometry.applyMatrix4(matrices);
    if (mat.userData.tileSize) projectUV(geometry, mat.userData.tileSize);
    const { position, normal } = geometry.attributes;
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const ao = visibility
        ? visibility(
            position.getX(i),
            position.getY(i),
            position.getZ(i),
            normal.getX(i),
            normal.getY(i),
            normal.getZ(i),
          )
        : 1;
      colors[i * 3] = mat.color.r * ao;
      colors[i * 3 + 1] = mat.color.g * ao;
      colors[i * 3 + 2] = mat.color.b * ao;
    }
    geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(geometry);
  }
  root.clear();
  for (const [key, geos] of buckets) {
    const mesh = new T.Mesh(mergeGeometries(geos), palette.get(key));
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    geos.forEach((g) => g.dispose());
  }
}

// A feathered contact patch travels with objects whose shadow-map pass is static.
let contactTexture;
export function contactPatch(width, depth, opacity = 0.42) {
  if (!contactTexture) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d"),
      image = ctx.createImageData(96, 96);
    for (let y = 0; y < 96; y++)
      for (let x = 0; x < 96; x++) {
        const dx = (x - 47.5) / 47.5,
          dz = (y - 47.5) / 47.5;
        const edge = Math.pow(Math.pow(dx, 4) + Math.pow(dz, 4), 0.25);
        const u = T.MathUtils.clamp((1 - edge) / 0.54, 0, 1),
          i = (y * 96 + x) * 4;
        image.data.set([17, 25, 24, Math.round(255 * u * u * (3 - 2 * u))], i);
      }
    ctx.putImageData(image, 0, 0);
    contactTexture = new T.CanvasTexture(canvas);
    contactTexture.colorSpace = T.SRGBColorSpace;
  }
  const mesh = new T.Mesh(
    new T.PlaneGeometry(width, depth),
    new T.MeshBasicMaterial({
      map: contactTexture,
      transparent: true,
      depthWrite: false,
      opacity,
      toneMapped: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}
