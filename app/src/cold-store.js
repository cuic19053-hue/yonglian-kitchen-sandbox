import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  mergeGeometries,
  mergeVertices,
} from "three/addons/utils/BufferGeometryUtils.js";

// Injection-moulded totes. Open handle slots, inset walls and overlapping lid lips
// retain their silhouette when the inspector approaches a pallet from the side.
function roundedPath(path, x, y, w, h, r) {
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y);
  path.quadraticCurveTo(x + w, y, x + w, y + r);
  path.lineTo(x + w, y + h - r);
  path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  path.lineTo(x + r, y + h);
  path.quadraticCurveTo(x, y + h, x, y + h - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
}
function totePanel(width, detailed) {
  const face = new T.Shape();
  roundedPath(face, -width / 2, -0.155, width, 0.31, 0.022);
  const handle = new T.Path();
  roundedPath(handle, -0.134, 0.076, 0.268, 0.055, 0.023);
  face.holes.push(handle);
  for (let i = 0; i < 6; i++) {
    const slot = new T.Path();
    roundedPath(
      slot,
      -width * 0.43 + i * width * 0.144,
      -0.103,
      width * 0.118,
      0.062,
      0.014,
    );
    face.holes.push(slot);
  }
  return new T.ExtrudeGeometry(face, {
    depth: 0.026,
    steps: 1,
    curveSegments: detailed ? 3 : 1,
    bevelEnabled: detailed,
    bevelSegments: 1,
    bevelThickness: 0.0035,
    bevelSize: 0.0035,
  });
}

function toteLevel(detailed) {
  const zone = new T.Group();
  const plastic = new T.MeshStandardMaterial({
    color: 0x3e6b64,
    roughness: 0.36,
    metalness: 0.05,
  });
  const lip = new T.MeshStandardMaterial({ color: 0x73988a, roughness: 0.43 });
  const lid = new T.MeshStandardMaterial({ color: 0xa5afa1, roughness: 0.46 });
  const deep = new T.MeshStandardMaterial({ color: 0x263c35, roughness: 0.78 });
  const bucket = new Map();
  const m = new T.Matrix4(),
    q = new T.Quaternion(),
    e = new T.Euler(),
    p = new T.Vector3(),
    scale = new T.Vector3(1, 1, 1);
  function part(geom, mat, x, y, z, yaw = 0) {
    const list = bucket.get(mat) || [];
    q.setFromEuler(e.set(0, yaw, 0));
    m.compose(p.set(x, y, z), q, scale);
    const copy = geom.index ? geom.toNonIndexed() : geom.clone();
    copy.applyMatrix4(m);
    list.push(copy);
    bucket.set(mat, list);
  }
  function box(mat, x, y, z, w, h, d, r = 0.006) {
    const geom = detailed
      ? new RoundedBoxGeometry(w, h, d, 1, r)
      : new T.BoxGeometry(w, h, d);
    part(geom, mat, x, y, z);
    geom.dispose();
  }
  const front = totePanel(0.92, detailed),
    side = totePanel(0.73, detailed);
  for (const sign of [-1, 1]) {
    part(front, plastic, 0, 0, sign * 0.39, sign < 0 ? Math.PI : 0);
    part(side, plastic, sign * 0.463, 0, 0, (sign * Math.PI) / 2);
    for (const xx of [-0.39, -0.185, 0.185, 0.39])
      box(lip, xx, -0.017, sign * 0.418, 0.019, 0.266, 0.013);
    for (let i = -1; i <= 1; i++)
      box(lip, sign * 0.489, -0.017, i * 0.225, 0.015, 0.266, 0.022);
  }
  box(deep, 0, -0.048, 0, 0.892, 0.18, 0.72, 0.012);
  box(plastic, 0, -0.159, 0, 0.973, 0.038, 0.818);
  box(deep, 0, 0.146, 0, 0.964, 0.019, 0.805);
  box(lid, 0, 0.173, 0, 0.993, 0.042, 0.849, 0.015);
  box(lid, 0, 0.198, 0, 0.943, 0.017, 0.797, 0.007);
  for (const xx of [-0.423, 0.423]) box(lid, xx, 0.21, 0, 0.028, 0.015, 0.758);
  for (let zz of [-0.29, 0.29]) box(lid, 0, 0.21, zz, 0.79, 0.014, 0.021);
  const poses = [];
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 3; col++)
      for (let tier = 0; tier < 2; tier++) {
        poses.push(
          new T.Matrix4().makeTranslation(
            -1.65 + col * 1.2,
            0.789 + tier * 0.393,
            -1.55 + row * 1.65,
          ),
        );
      }
  for (const [mat, parts] of bucket) {
    const combined = mergeGeometries(parts);
    const totes = new T.InstancedMesh(
      mergeVertices(combined),
      detailed ? mat : new T.MeshLambertMaterial({ color: mat.color }),
      poses.length,
    );
    combined.dispose();
    poses.forEach((matrix, i) => {
      totes.setMatrixAt(i, matrix);
      const tone = 1 - ((i * 17) % 6) * 0.018;
      totes.setColorAt(i, new T.Color(tone, tone, tone));
    });
    totes.castShadow = totes.receiveShadow = true;
    zone.add(totes);
    parts.forEach((g) => g.dispose());
  }
  front.dispose();
  side.dispose();
  return zone;
}

export function buildTotes(zone) {
  const totes = new T.LOD();
  totes.addLevel(toteLevel(true), 0);
  totes.addLevel(toteLevel(false), 10);
  zone.add(totes);
  return (coarse) => {
    totes.levels[1].distance = coarse ? 0 : 10;
  };
}
