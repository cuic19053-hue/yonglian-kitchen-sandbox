import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

function surface(width, height, draw) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  draw(c.getContext("2d"), width, height);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function barcode(ctx, seed, x, y, w, h) {
  const bits = Array.from(seed).flatMap((c) =>
    c.charCodeAt(0).toString(2).padStart(8, "0").split(""),
  );
  ctx.fillStyle = "#172721";
  bits.forEach((b, i) => {
    if (b === "1")
      ctx.fillRect(x + (i * w) / bits.length, y, Math.ceil(w / bits.length), h);
  });
}
export function fitInspectionKit(environment, cam, layout) {
  const waybill = surface(400, 140, (c) => {
    c.fillStyle = "#e3e2cb";
    c.fillRect(0, 0, 400, 140);
    c.fillStyle = "#18342b";
    c.fillRect(0, 0, 400, 34);
    c.fillStyle = "#edf3e3";
    c.font = "bold 21px sans-serif";
    c.fillText("永联央厨  /  冷藏周转", 12, 25);
    barcode(c, "YLSC-COLD", 16, 47, 166, 65);
    c.fillStyle = "#1d302b";
    c.font = "bold 27px sans-serif";
    c.fillText("冷藏原料", 207, 81);
    c.font = "16px sans-serif";
    c.fillText("入库复核 / 冷藏区", 207, 109);
  });
  const plane = new T.PlaneGeometry(1, 1);
  function plates(material, transforms) {
    const m = new T.InstancedMesh(plane, material, transforms.length);
    transforms.forEach(([x, y, z, w, h], i) =>
      m.setMatrixAt(
        i,
        new T.Matrix4().compose(
          new T.Vector3(x, y, z),
          new T.Quaternion(),
          new T.Vector3(w, h, 1),
        ),
      ),
    );
    environment.add(m);
  }
  const bills = [],
    [cx, cz] = layout.nodes.cold.position;
  for (let z = -1.55; z < 2; z += 1.65)
    for (let x = -1.65; x < 1.7; x += 1.2)
      for (let k = 0; k < 2; k++) {
        bills.push([
          cx + x - 0.21,
          0.79 + 0.393 * k,
          cz + z + 0.428,
          0.34,
          0.115,
        ]);
      }
  plates(new T.MeshStandardMaterial({ map: waybill, roughness: 0.78 }), bills);
  function banner(text, node, y, z, width, bg) {
    const texture = surface(768, 120, (c) => {
      c.fillStyle = bg;
      c.fillRect(0, 0, 768, 120);
      c.fillStyle = "#edbb68";
      c.fillRect(0, 0, 13, 120);
      c.fillStyle = "#f4f0de";
      c.font = "bold 63px sans-serif";
      c.fillText(text, 37, 81);
    });
    plates(new T.MeshStandardMaterial({ map: texture, roughness: 0.7 }), [
      [
        layout.nodes[node].position[0],
        y,
        layout.nodes[node].position[1] + z,
        width,
        (width * 120) / 768,
      ],
    ]);
  }

  banner("热厨区　成品分装", "prep", 2.96, -2.51, 3.45, "#385347");
  banner("月台　装车复核", "dock", 3.0, -1.82, 3.4, "#345547");
  const slotInk = surface(512, 192, () => {});
  const holder = new T.Group();
  environment.add(holder);
  holder.visible = false;
  const clip = new T.Mesh(
    new T.BoxGeometry(0.042, 0.27, 0.038),
    new T.MeshStandardMaterial({
      color: 0x6f817b,
      metalness: 0.62,
      roughness: 0.36,
    }),
  );
  clip.position.y = -0.145;
  holder.add(clip);
  const slot = new T.Mesh(
    new T.PlaneGeometry(0.78, 0.29),
    new T.MeshStandardMaterial({ map: slotInk, roughness: 0.71 }),
  );
  holder.add(slot);
  let slotName = "";
  function markSlot(id, storage) {
    holder.visible = id === "cold" && storage?.node === id;
    if (!holder.visible) return;
    slotName = storage.slot;
    holder.position.set(
      cx + storage.offset[0],
      1.65,
      cz + storage.offset[1] + 0.36,
    );
  }
  const tool = new T.Group();
  cam.add(tool);
  tool.rotation.set(-0.29, -0.29, -0.13);
  const hard = new T.MeshStandardMaterial({
    color: 0x2a3934,
    roughness: 0.65,
    metalness: 0.17,
  });
  const rubber = new T.MeshStandardMaterial({
    color: 0x16201e,
    roughness: 0.86,
  });
  const gold = new T.MeshStandardMaterial({
    color: 0xc68b47,
    metalness: 0.23,
    roughness: 0.55,
  });
  function box(x, y, z, w, h, d, material, r = 0.01) {
    const m = new T.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), material);
    m.position.set(x, y, z);
    tool.add(m);
    return m;
  }
  box(0, 0, 0, 0.201, 0.297, 0.047, rubber, 0.017);
  box(0, 0, 0.02, 0.181, 0.278, 0.023, hard);
  box(-0.098, 0.035, 0, 0.012, 0.059, 0.024, gold, 0.004);
  box(0.097, -0.025, 0, 0.012, 0.04, 0.024, gold, 0.003);
  for (let i = -1; i <= 1; i++)
    box(
      i * 0.045,
      -0.107,
      0.036,
      0.033,
      0.016,
      0.008,
      i ? rubber : gold,
      0.003,
    );
  box(0, 0.12, 0.037, 0.074, 0.009, 0.004, rubber, 0.002);
  const screws = new T.MeshStandardMaterial({
    color: 0x75837f,
    roughness: 0.3,
    metalness: 0.84,
  });
  for (const sx of [-0.079, 0.079])
    for (const sy of [-0.123, 0.125]) {
      const fastener = new T.Mesh(
        new T.CylinderGeometry(0.0038, 0.0038, 0.0017, 8),
        screws,
      );
      fastener.rotation.x = Math.PI / 2;
      fastener.position.set(sx, sy, 0.0325);
      tool.add(fastener);
    }
  const light = new T.Mesh(
    new T.PlaneGeometry(0.014, 0.003),
    new T.MeshBasicMaterial({ color: 0xb8e7ab, toneMapped: false }),
  );
  light.position.set(0.061, 0.117, 0.033);
  tool.add(light);
  const tex = surface(384, 466, () => {});
  const screen = new T.Mesh(
    new T.PlaneGeometry(0.152, 0.185),
    new T.MeshBasicMaterial({ map: tex, toneMapped: false }),
  );
  screen.position.set(0, 0.012, 0.033);
  tool.add(screen);
  function record(batch, id, confirmed = false) {
    if (holder.visible) {
      const label = slotInk.image.getContext("2d");
      label.fillStyle = "#e8ddad";
      label.fillRect(0, 0, 512, 192);
      label.fillStyle = "#28433e";
      label.fillRect(0, 0, 512, 50);
      label.fillStyle = "#eef4e5";
      label.font = "bold 31px sans-serif";
      label.fillText("冷藏货位　" + slotName, 22, 36);
      label.fillStyle = "#243b31";
      label.font = "bold 99px monospace";
      label.fillText(batch, 20, 156);
      barcode(label, id, 270, 79, 214, 73);
      slotInk.needsUpdate = true;
    }
    const c = tex.image.getContext("2d");
    c.fillStyle = "#142b24";
    c.fillRect(0, 0, 384, 466);
    c.fillStyle = "#c5dabb";
    c.font = "bold 26px sans-serif";
    c.fillText("永联 · 批次查验", 20, 46);
    c.fillStyle = "#537461";
    c.fillRect(18, 65, 348, 3);
    c.fillStyle = "#e6ebd5";
    c.font = "bold 91px monospace";
    c.fillText(batch, 16, 160);
    c.fillStyle = "#b8d4ba";
    c.font = "bold 37px monospace";
    c.fillText(id, 20, 214);
    c.fillStyle = "#cbd6bc";
    c.fillRect(20, 246, 344, 101);
    barcode(c, id, 32, 257, 320, 76);
    c.fillStyle = confirmed ? "#b5db9a" : "#f3bc67";
    c.fillRect(20, 368, 344, 66);
    c.fillStyle = "#253829";
    c.font = "bold 30px sans-serif";
    c.fillText(confirmed ? "✓ 已核对" : "待查验", 36, 412);
    tex.needsUpdate = true;
  }
  function update(show, aspect, cue, t) {
    tool.visible = show;
    if (!show) return;
    const scale = aspect < 1 ? 0.73 : 1;
    tool.scale.setScalar(scale);
    tool.position.set(
      Math.min(0.37, 0.33 * aspect) - 0.055 * scale,
      -0.234 - 0.06 * cue + Math.sin(t * 1.4) * 0.002,
      -0.66,
    );
  }
  return { record, update, markSlot };
}
