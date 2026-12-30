import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  Quaternion,
  RepeatWrapping,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { type Bend, bendFrame, bendingMesh } from "./bend";
import { type BackupPose, type Pose, ramp } from "./choreography";

const chocolate = new MeshPhysicalMaterial({
  color: 0x5a2a12,
  roughness: 0.42,
  clearcoat: 0.45,
  clearcoatRoughness: 0.28,
  sheen: 0.4,
  sheenColor: 0xb0673a,
  sheenRoughness: 0.5,
});
const chocolateCut = new MeshPhysicalMaterial({ color: 0x43200f, roughness: 0.6 });
const caramel = new MeshPhysicalMaterial({
  color: 0xe59020,
  roughness: 0.2,
  clearcoat: 1,
  clearcoatRoughness: 0.12,
  // Light gets into caramel; this stands in for it.
  emissive: 0x6a2c00,
  emissiveIntensity: 0.4,
});
const white = new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.45, clearcoat: 0.3 });
const eyeWhite = new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, clearcoat: 1 });
const black = new MeshPhysicalMaterial({ color: 0x120806, roughness: 0.12, clearcoat: 1 });
const red = new MeshPhysicalMaterial({ color: 0xd3121f, roughness: 0.35, clearcoat: 0.6 });
const mouthDark = new MeshStandardMaterial({ color: 0x3a060a, roughness: 0.6, side: DoubleSide });
const tongue = new MeshPhysicalMaterial({
  color: 0xe8505a,
  roughness: 0.35,
  clearcoat: 0.5,
  side: DoubleSide,
});
const teeth = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, side: DoubleSide });
const gold = new MeshPhysicalMaterial({
  color: 0xf0b13c,
  metalness: 1,
  roughness: 0.36,
  emissive: 0x4a2c00,
  flatShading: true,
});
export const goldFoil = new MeshPhysicalMaterial({
  color: 0xf5b840,
  metalness: 1,
  roughness: 0.3,
  emissive: 0x6a4000,
  side: DoubleSide,
});
const kraft = new MeshStandardMaterial({ color: 0xb3987a, roughness: 0.92 });
const kraftDark = new MeshStandardMaterial({ color: 0x977c60, roughness: 0.95, side: DoubleSide });

const HEIGHT = 1.285;

/** Half the outline of a Rolo, from the middle of its base, up its side, to the middle of its top. */
const outline = () => {
  const path = new Path();
  path.moveTo(0, 0).lineTo(0.9, 0);
  path.quadraticCurveTo(1, 0, 1, 0.07).quadraticCurveTo(1, 0.13, 0.965, 0.16);
  path.quadraticCurveTo(0.945, 0.18, 0.94, 0.22).lineTo(0.8, 1.14);
  path.quadraticCurveTo(0.78, 1.27, 0.68, 1.28).lineTo(0.64, 1.28);
  // The raised rim, the ring inside it, and the button in the middle.
  path.quadraticCurveTo(0.585, 1.28, 0.57, 1.235).quadraticCurveTo(0.555, 1.2, 0.51, 1.2);
  path.lineTo(0.43, 1.2).quadraticCurveTo(0.39, 1.2, 0.37, 1.235);
  path.quadraticCurveTo(0.35, 1.265, 0.3, 1.265).quadraticCurveTo(0.255, 1.265, 0.235, 1.24);
  path.quadraticCurveTo(0.215, 1.22, 0.17, 1.225).quadraticCurveTo(0.08, 1.24, 0, HEIGHT - 0.04);
  return path;
};

/** How far out the side is at a height, on the straight part of it. */
const sideAt = (y: number) => 0.94 - (y - 0.22) * 0.152;
const SIDE_TILT = Math.atan(0.152);

/** Smooth all over: extruded shapes come with a crease at every facet. */
const smoothed = (geometry: BufferGeometry) => {
  geometry.deleteAttribute("normal");
  geometry.deleteAttribute("uv");
  const merged = mergeVertices(geometry, 1e-4);
  merged.computeVertexNormals();
  return merged;
};

const solid = (geometry: BufferGeometry, material: MeshStandardMaterial) => {
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/** Something stuck to the side of a body, `angle` round from the front. */
interface Stuck {
  readonly at: Vector3;
  readonly turn: Quaternion;
  readonly part: Group;
}

const stickTo = (body: Group, angle: number, y: number, out = 0): Stuck => {
  const r = sideAt(y) + out;
  const part = new Group();
  body.add(part);
  return {
    at: new Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r),
    turn: new Quaternion()
      .setFromAxisAngle(new Vector3(0, 1, 0), angle)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -SIDE_TILT)),
    part,
  };
};

const follow = (bend: Bend, stuck: ReadonlyArray<Stuck>) => {
  for (const { at, turn, part } of stuck) {
    bendFrame(bend, at, part.position, part.quaternion);
    part.quaternion.multiply(turn);
  }
};

const makeEye = (size: number) => {
  const eye = new Group();
  const ball = solid(new SphereGeometry(1, 32, 24), eyeWhite);
  ball.scale.set(0.17, 0.225, 0.09);
  const pupil = new Mesh(new SphereGeometry(1, 24, 18), black);
  pupil.scale.set(0.095, 0.135, 0.05);
  const glint = new Mesh(new SphereGeometry(1, 12, 10), eyeWhite);
  glint.scale.set(0.034, 0.042, 0.018);
  eye.add(ball, pupil, glint);
  eye.scale.setScalar(size);
  const look = (x: number, y: number) => {
    pupil.position.set(x, y, 0.057);
    glint.position.set(x - 0.035, y + 0.055, 0.103);
  };
  look(0, 0);
  return { eye, look };
};

/** Shuts for a moment every few seconds. `offset` keeps a group from blinking as one. */
const blink = (t: number, offset: number) => {
  const phase = (t + offset) % 2.7;
  return phase < 0.14 ? 0.1 + 0.9 * Math.abs(phase / 0.07 - 1) : 1;
};

/** A curved strip lying on a body of radius `radius`, reshaped by `set`. */
const makePatch = (radius: number, lift: number, material: MeshStandardMaterial) => {
  const across = 24;
  const down = 6;
  const geometry = new BufferGeometry();
  const positions = new Float32Array((across + 1) * (down + 1) * 3);
  const index: Array<number> = [];
  for (let i = 0; i < across; i++) {
    for (let j = 0; j < down; j++) {
      const a = i * (down + 1) + j;
      const b = a + down + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  const set = (halfWidth: number, edges: (u: number) => readonly [top: number, bottom: number]) => {
    let n = 0;
    for (let i = 0; i <= across; i++) {
      const u = (i / across) * 2 - 1;
      const [top, bottom] = edges(u);
      const angle = (u * halfWidth) / radius;
      for (let j = 0; j <= down; j++) {
        positions[n++] = Math.sin(angle) * (radius + lift);
        positions[n++] = top + (bottom - top) * (j / down);
        positions[n++] = Math.cos(angle) * (radius + lift) - radius;
      }
    }
    geometry.getAttribute("position").needsUpdate = true;
    geometry.computeVertexNormals();
  };
  return { mesh, set };
};

const makeMouth = (radius: number) => {
  const mouth = new Group();
  const inside = makePatch(radius, 0.012, mouthDark);
  const lick = makePatch(radius, 0.02, tongue);
  const bite = makePatch(radius, 0.026, teeth);
  mouth.add(inside.mesh, lick.mesh, bite.mesh);
  const set = (open: number) => {
    const width = 0.25 + 0.05 * open;
    const depth = 0.05 + 0.24 * open;
    const top = (u: number) => 0.07 * u * u;
    const bottom = (u: number) => top(u) - depth * Math.sqrt(Math.max(0, 1 - u * u)) - 0.004;
    inside.set(width, (u) => [top(u), bottom(u)]);
    bite.set(width * 0.86, (u) => {
      const v = u * 0.86;
      return [top(v) - 0.004, Math.max(bottom(v) + 0.006, top(v) - 0.015 - 0.045 * open)];
    });
    lick.mesh.visible = open > 0.25;
    lick.set(width * 0.6, (u) => {
      const v = u * 0.6;
      const floor = bottom(v) + 0.008;
      return [floor + depth * 0.42 * Math.sqrt(Math.max(0, 1 - u * u)), floor];
    });
  };
  return { mouth, set };
};

/** An arm or a leg: a tube along a curve, redrawn each frame like a rubber hose. */
const makeLimb = (length: number, radius: number) => {
  const along = 18;
  const around = 12;
  const positions = new Float32Array((along + 1) * (around + 1) * 3);
  const normals = new Float32Array(positions.length);
  const index: Array<number> = [];
  for (let i = 0; i < along; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * (around + 1) + j;
      const b = a + around + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setIndex(index);
  const mesh = solid(geometry, chocolate);
  mesh.frustumCulled = false;

  const reach = new Vector3();
  const side = new Vector3();
  const out = new Vector3();
  const elbow = new Vector3();
  const tangent = new Vector3();
  const normal = new Vector3();
  /** Joins `from` to `to`, bending towards `pole`. Leaves the direction it ends in in `end`. */
  const set = (from: Vector3, to: Vector3, pole: Vector3, end: Vector3) => {
    reach.subVectors(to, from);
    const distance = reach.length();
    side.crossVectors(reach, pole).normalize();
    out.crossVectors(side, reach).normalize();
    const slack = Math.sqrt(Math.max(0, length * length - distance * distance)) / 2;
    elbow
      .addVectors(from, to)
      .multiplyScalar(0.5)
      .addScaledVector(out, slack * 1.35);
    let n = 0;
    for (let i = 0; i <= along; i++) {
      const s = i / along;
      const r = 1 - s;
      tangent
        .set(0, 0, 0)
        .addScaledVector(from, -r)
        .addScaledVector(elbow, r - s)
        .addScaledVector(to, s)
        .normalize();
      if (i === along) end.copy(tangent);
      normal.crossVectors(side, tangent);
      for (let j = 0; j <= around; j++) {
        const angle = (j / around) * Math.PI * 2;
        const c = Math.cos(angle);
        const d = Math.sin(angle);
        for (const key of ["x", "y", "z"] as const) {
          const direction = normal[key] * c + side[key] * d;
          normals[n] = direction;
          positions[n++] =
            from[key] * r * r + elbow[key] * 2 * r * s + to[key] * s * s + direction * radius;
        }
      }
    }
    geometry.getAttribute("position").needsUpdate = true;
    geometry.getAttribute("normal").needsUpdate = true;
  };
  return { mesh, set };
};

const placed = (
  geometry: BufferGeometry,
  position: readonly [number, number, number],
  tilt = 0,
  scale: readonly [number, number, number] = [1, 1, 1],
) =>
  geometry.applyMatrix4(
    new Matrix4().compose(
      new Vector3(...position),
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), tilt),
      new Vector3(...scale),
    ),
  );

/** A white cartoon glove. The wrist is at the origin and the fingers point up +y. */
const makeGlove = (side: 1 | -1) => {
  const finger = (x: number, y: number, tilt: number, length = 0.15) =>
    placed(new CapsuleGeometry(0.058, length, 6, 14), [x, y, 0], tilt);
  return solid(
    mergeGeometries([
      placed(new SphereGeometry(1, 28, 20), [0, 0.15, 0], 0, [0.165, 0.17, 0.115]),
      finger(-0.115, 0.33, 0.3),
      finger(0, 0.37, 0, 0.17),
      finger(0.115, 0.33, -0.3),
      finger(side * 0.2, 0.17, -side * 0.95, 0.12),
      placed(new TorusGeometry(0.095, 0.045, 12, 28).rotateX(Math.PI / 2), [0, 0.01, 0]),
    ]),
    white,
  );
};

/** A red sneaker. The ankle is above the origin and the toes point to +z. */
const makeShoe = () => {
  const shoe = new Group();
  const sole = new Shape();
  sole.moveTo(-0.13, -0.16);
  sole.bezierCurveTo(-0.13, -0.3, 0.13, -0.3, 0.13, -0.16);
  sole.bezierCurveTo(0.13, 0, 0.19, 0.1, 0.19, 0.26);
  sole.bezierCurveTo(0.19, 0.5, -0.19, 0.5, -0.19, 0.26);
  sole.bezierCurveTo(-0.19, 0.1, -0.13, 0, -0.13, -0.16);
  const slab = smoothed(
    new ExtrudeGeometry(sole, {
      depth: 0.05,
      bevelSize: 0.025,
      bevelThickness: 0.025,
      bevelSegments: 4,
      curveSegments: 20,
    }),
  );
  // Drawn toes-up; laid flat, that turns the toes to the front.
  slab.rotateX(Math.PI / 2).translate(0, 0.075, 0);
  const half = (r: readonly [number, number, number], z: number, y = 0.07) =>
    placed(new SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), [0, y, z], 0, r);
  const upper = mergeGeometries([
    half([0.165, 0.2, 0.3], 0.1),
    placed(new CylinderGeometry(0.115, 0.145, 0.2, 28), [0, 0.18, -0.09]),
  ]);
  const trim = mergeGeometries([
    half([0.17, 0.135, 0.17], 0.27),
    placed(new TorusGeometry(0.108, 0.032, 10, 28).rotateX(Math.PI / 2), [0, 0.285, -0.09]),
    ...[0.07, 0.135].map((z, i) =>
      new CapsuleGeometry(0.02, 0.12, 4, 10)
        .rotateZ(Math.PI / 2)
        .translate(0, 0.277 - i * 0.012, z - 0.005),
    ),
  ]);
  shoe.add(solid(slab, white), solid(upper, red), solid(trim, white));
  return shoe;
};

/** Caramel poured over the top, with a few runs down the sides. */
const makeIcing = () => {
  const around = 160;
  const runs: ReadonlyArray<readonly [angle: number, length: number, width: number]> = [
    [-0.72, 0.34, 0.13],
    [0.5, 0.17, 0.12],
    [0.98, 0.42, 0.13],
    [1.75, 0.22, 0.15],
    [2.6, 0.4, 0.14],
    [3.5, 0.2, 0.17],
    [4.35, 0.36, 0.14],
    [5, 0.18, 0.12],
  ];
  const down = 44;
  const positions: Array<number> = [];
  const index: Array<number> = [];
  for (let i = 0; i <= around; i++) {
    const angle = (i / around) * Math.PI * 2;
    let reach = 0.1 + 0.018 * Math.sin(angle * 5 + 1);
    let fat = 0;
    for (const [at, length, width] of runs) {
      const off = Math.atan2(Math.sin(angle - at), Math.cos(angle - at)) / width;
      const near = Math.exp(-off * off * off * off * 1.4);
      reach = Math.max(reach, 0.1 + length * near);
      fat = Math.max(fat, near * Math.exp(-off * off));
    }
    for (let j = 0; j <= down; j++) {
      const v = j / down;
      // Across the top, over the shoulder, and down the side.
      const travel = v * (0.92 + reach);
      const thick =
        0.05 * Math.sqrt(Math.max(0, 1 - v ** 14)) + 0.03 * fat * v ** 6 * (1 - v ** 20);
      let r: number;
      let y: number;
      if (travel < 0.68) {
        r = travel;
        // The ring underneath shows through as a soft swell.
        const ring = Math.exp(-(((travel - 0.3) / 0.1) ** 2)) * 0.05;
        const rim = 0.045 * ramp(0.42, 0.66, travel);
        y = 1.225 + ring + rim + 0.01 * (travel / 0.68) ** 2 + thick;
      } else if (travel < 0.88) {
        const bend = ((travel - 0.68) / 0.2) * (Math.PI / 2 - SIDE_TILT);
        r = 0.68 + Math.sin(bend) * (0.108 + thick);
        y = 1.17 + Math.cos(bend) * (0.11 + thick);
      } else {
        y = 1.187 - (travel - 0.88);
        r = sideAt(y) - 0.004 + thick;
      }
      positions.push(Math.sin(angle) * r, y, Math.cos(angle) * r);
    }
  }
  for (let i = 0; i < around; i++) {
    for (let j = 0; j < down; j++) {
      const a = i * (down + 1) + j;
      const b = a + down + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(index);
  return smoothed(geometry);
};

const wholeRolo = () => new LatheGeometry(outline().getSpacedPoints(150), 96);

/** The star. `pose` moves every part of it. */
export const makeHero = () => {
  const root = new Group();
  const tumble = new Group();
  root.add(tumble);
  const body = new Group();
  tumble.add(body);
  const bend: Bend = { value: new Vector3() };
  body.add(bendingMesh(wholeRolo(), chocolate, bend), bendingMesh(makeIcing(), caramel, bend));

  const face = 0.74;
  const eyes = ([-1, 1] as const).map((side) => {
    const stuck = stickTo(body, side * 0.25, face, 0.005);
    const made = makeEye(1);
    stuck.part.add(made.eye);
    return { stuck, ...made };
  });
  const mouthAt = stickTo(body, 0, 0.44);
  const { mouth, set: setMouth } = makeMouth(sideAt(0.44));
  mouthAt.part.add(mouth);
  const stuck = [...eyes.map((eye) => eye.stuck), mouthAt];

  const HIP = 0.56;
  const CHEST = 0.72;
  const limbs = ([-1, 1] as const).map((side) => {
    const arm = makeLimb(1.05, 0.075);
    const leg = makeLimb(0.68, 0.085);
    const glove = makeGlove(side === 1 ? -1 : 1);
    const shoe = makeShoe();
    tumble.add(arm.mesh, leg.mesh, glove, shoe);
    return { side, arm, leg, glove, shoe };
  });

  const from = new Vector3();
  const to = new Vector3();
  const pole = new Vector3();
  const end = new Vector3();
  const turn = new Quaternion();
  const basis = new Matrix4();
  const across = new Vector3();
  const chest = new Vector3();

  const pose = (p: Pose, t: number) => {
    bend.value.set(p.bendX, p.bendZ, p.twist);
    const wide = 1 / Math.sqrt(p.stretch);
    body.scale.set(wide, p.stretch, wide);
    body.position.set(0, HIP + p.y, 0);
    follow(bend, stuck);
    for (const { eye, look } of eyes) {
      eye.scale.y = blink(t, 0.4);
      look(p.bendX * 0.12, p.handRY > 0.8 || p.handLY > 0.8 ? 0.03 : -0.01);
    }
    setMouth(p.mouth);

    // Turning over is about the middle.
    const middle = HIP + p.y + 0.65;
    tumble.rotation.x = p.flip;
    tumble.position.set(0, middle - middle * Math.cos(p.flip), -middle * Math.sin(p.flip));
    root.rotation.y = p.yaw;

    for (const { side, arm, leg, glove, shoe } of limbs) {
      const left = side === -1;
      bendFrame(bend, chest.set(side * 0.8, CHEST, 0.05), from, turn);
      from.multiply(body.scale).add(body.position);
      bendFrame(
        bend,
        chest.set(left ? p.handLX : p.handRX, CHEST, left ? p.handLZ : p.handRZ),
        to,
        turn,
      );
      to.multiply(body.scale).add(body.position);
      to.y += left ? p.handLY : p.handRY;
      // Never further than the arm is long.
      to.sub(from).clampLength(0.3, 1.02).add(from);
      arm.set(from, to, pole.set(side * 0.5, -1, -0.35), end);
      glove.position.copy(to);
      across.crossVectors(end, pole.set(0, 0, 1)).normalize();
      pole.crossVectors(across, end);
      glove.quaternion.setFromRotationMatrix(basis.makeBasis(across, end, pole));

      shoe.position.set(
        left ? p.footLX : p.footRX,
        left ? p.footLY : p.footRY,
        left ? p.footLZ : p.footRZ,
      );
      shoe.rotation.set(
        -(left ? p.footLPitch : p.footRPitch),
        left ? p.footLYaw : p.footRYaw,
        0,
        "YXZ",
      );
      from.set(side * 0.38 * wide, body.position.y + 0.06, 0);
      to.set(0, 0.24, -0.09).applyQuaternion(shoe.quaternion).add(shoe.position);
      leg.set(from, to, pole.set(side * 0.35, 0.05, 1), end);
    }
  };
  return { root, pose };
};

/** A small Rolo with eyes: whole, or cut in half to show the caramel. */
export const makeBackup = (cut: boolean) => {
  const root = new Group();
  const body = new Group();
  root.add(body);
  const bend: Bend = { value: new Vector3() };
  const eyes: Array<{ readonly stuck: Stuck; readonly eye: Group }> = [];
  const forward = cut ? 0.4 : 0;

  if (cut) {
    const points = outline().getSpacedPoints(110);
    // The back half, and the flat face where the front half was.
    const shell = new LatheGeometry(points, 56, Math.PI / 2, Math.PI);
    const flat = new ShapeGeometry(
      new Shape([...points, ...points.map(({ x, y }) => new Vector2(-x, y)).reverse()]),
    );
    const filling = new Shape();
    filling.moveTo(-0.62, 0.2);
    filling.bezierCurveTo(-0.4, 0.13, 0.4, 0.13, 0.62, 0.2);
    filling.bezierCurveTo(0.76, 0.24, 0.6, 0.72, 0.56, 0.92);
    filling.bezierCurveTo(0.52, 1.06, 0.2, 1.0, 0, 1.01);
    filling.bezierCurveTo(-0.2, 1.0, -0.52, 1.06, -0.56, 0.92);
    filling.bezierCurveTo(-0.6, 0.72, -0.76, 0.24, -0.62, 0.2);
    const goo = smoothed(
      mergeGeometries([
        new ExtrudeGeometry(filling, {
          depth: 0.02,
          bevelSize: 0.05,
          bevelThickness: 0.07,
          bevelSegments: 8,
          curveSegments: 20,
        }),
        // Some of it has got away.
        placed(new CapsuleGeometry(0.085, 0.14, 8, 18), [0.33, 0.13, 0.05]).toNonIndexed(),
        placed(
          new SphereGeometry(0.13, 24, 18),
          [0.33, 0.035, 0.08],
          0,
          [1, 0.55, 0.9],
        ).toNonIndexed(),
      ]),
    );
    for (const mesh of [
      bendingMesh(shell, chocolate, bend),
      bendingMesh(flat, chocolateCut, bend),
      bendingMesh(goo, caramel, bend),
    ]) {
      mesh.position.z = forward;
      body.add(mesh);
    }
  } else {
    body.add(bendingMesh(wholeRolo(), chocolate, bend));
  }

  for (const side of [-1, 1] as const) {
    const stuck = stickTo(body, side * 0.27, cut ? 0.66 : 0.72);
    if (cut) {
      stuck.at.set(side * 0.24, 0.66, 0.09);
      stuck.turn.identity();
    }
    const { eye } = makeEye(1.1);
    eye.position.z = forward;
    stuck.part.add(eye);
    eyes.push({ stuck, eye });
  }
  const smileAt = stickTo(body, 0, 0.42);
  if (cut) {
    smileAt.at.set(0, 0.4, 0.092);
    smileAt.turn.identity();
  }
  const { mouth, set } = makeMouth(cut ? 40 : sideAt(0.42));
  mouth.position.z = forward;
  set(0.35);
  smileAt.part.add(mouth);
  const stuck = [...eyes.map((eye) => eye.stuck), smileAt];

  const pose = (p: BackupPose, t: number, offset: number) => {
    bend.value.set(p.bendX, 0, p.twist);
    const wide = 1 / Math.sqrt(p.stretch);
    body.scale.set(wide, p.stretch, wide);
    root.rotation.y = p.yaw;
    follow(bend, stuck);
    for (const { eye } of eyes) eye.scale.y = 1.1 * blink(t, offset);
  };
  return { root, pose };
};

const canvasTexture = (
  width: number,
  height: number,
  draw: (g: CanvasRenderingContext2D) => void,
) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (g) draw(g);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
};

/** The paper sleeve round the pack: lettering up its length, twice round. */
const sleeveTexture = () =>
  canvasTexture(2048, 1024, (g) => {
    const shade = g.createLinearGradient(0, 0, 0, 1024);
    shade.addColorStop(0, "#5b2a14");
    shade.addColorStop(0.5, "#3d1a0c");
    shade.addColorStop(1, "#4d2210");
    g.fillStyle = shade;
    g.fillRect(0, 0, 2048, 1024);
    g.fillStyle = "#f0b13c";
    for (const y of [26, 978]) g.fillRect(0, y, 2048, 20);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    for (const x of [512, 1536]) {
      g.save();
      g.translate(x, 512);
      g.rotate(-Math.PI / 2);
      g.font = 'italic 900 330px "Inter Variable", "Arial Black", sans-serif';
      g.lineWidth = 58;
      g.strokeStyle = "#fff";
      g.strokeText("Rolo", 0, 10, 860);
      g.fillStyle = "#d3121f";
      g.fillText("Rolo", 0, 10, 860);
      g.restore();
    }
  });

/** Crushes a smooth shape a little, the same way each time, so foil catches the light. */
const crumple = (geometry: BufferGeometry, amount: number) => {
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const n = Math.sin(x * 23 + y * 31) * Math.sin(y * 19 - z * 27) * Math.sin(z * 21 + x * 17);
    const k = 1 + n * amount;
    at.setXYZ(i, x * k, y + n * amount * 0.5, z * k);
  }
  return geometry;
};

/** A gold foil roll of Rolos in its sleeve. The twisted end at the top comes off. */
export const makePack = () => {
  const root = new Group();
  const R = 0.62;
  const foil = (points: ReadonlyArray<readonly [number, number]>) =>
    crumple(
      new LatheGeometry(
        points.map(([x, y]) => new Vector2(x, y)),
        48,
      ),
      0.05,
    );
  const sleeve = solid(
    new CylinderGeometry(R + 0.015, R + 0.015, 2.1, 64, 1, true),
    new MeshPhysicalMaterial({
      map: sleeveTexture(),
      roughness: 0.4,
      clearcoat: 0.5,
      clearcoatRoughness: 0.3,
    }),
  );
  sleeve.position.y = 1.4;
  const tube = solid(
    foil([
      [0, 0],
      [0.55, 0],
      [R, 0.06],
      [R, 0.2],
      [R, 0.35],
      [R - 0.02, 0.5],
      [R - 0.02, 2.3],
      [R, 2.45],
      [R, 2.55],
      [R + 0.01, 2.65],
      [R - 0.03, 2.72],
      [R - 0.08, 2.6],
      [R - 0.08, 2.2],
    ]),
    gold,
  );
  // Looking in from above, there is another one ready.
  const next = solid(wholeRolo(), chocolate);
  next.scale.setScalar(0.52);
  next.position.y = 1.9;
  const cap = solid(
    foil([
      [R + 0.02, 0],
      [R + 0.02, 0.12],
      [R - 0.04, 0.2],
      [0.4, 0.25],
      [0.16, 0.3],
      [0.1, 0.38],
      [0.16, 0.46],
      [0.3, 0.6],
      [0.36, 0.68],
    ]),
    goldFoil,
  );
  root.add(tube, sleeve, next, cap);
  return { root, cap, capHeight: 2.6 };
};

/** The stage: a sheet of corrugated board, its flutes showing along the front. */
export const makeStage = (width: number, depth: number) => {
  const root = new Group();
  const fibre = canvasTexture(512, 512, (g) => {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 512, 512);
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 2600; i++) {
      g.strokeStyle = random() > 0.5 ? "rgba(90,50,15,.13)" : "rgba(255,245,225,.3)";
      g.beginPath();
      const x = random() * 512;
      const y = random() * 512;
      g.moveTo(x, y);
      g.lineTo(x + (random() - 0.5) * 34, y + (random() - 0.5) * 7);
      g.stroke();
    }
  });
  fibre.wrapS = RepeatWrapping;
  fibre.wrapT = RepeatWrapping;
  fibre.repeat.set(3, 2);
  const paper = kraft.clone();
  paper.map = fibre;
  const thick = 0.07;
  const flute = 0.32;
  const top = solid(new BoxGeometry(width, thick, depth), paper);
  top.position.y = -thick / 2;
  const bottom = solid(new BoxGeometry(width, thick, depth), paper);
  bottom.position.y = -thick * 1.5 - flute;
  const wave: Array<Vector2> = [];
  const count = Math.round(width / 0.42);
  const steps = count * 14;
  const line = 0.05;
  for (const edge of [line / 2, -line / 2]) {
    const row: Array<Vector2> = [];
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const y = Math.sin(s * count * Math.PI * 2) * (flute / 2 - line / 2);
      row.push(new Vector2((s - 0.5) * (width - 0.02), y + edge));
    }
    wave.push(...(edge > 0 ? row : row.reverse()));
  }
  const medium = solid(
    new ExtrudeGeometry(new Shape(wave), { depth: depth - 0.08, bevelEnabled: false }),
    kraftDark,
  );
  medium.position.set(0, -thick - flute / 2, -(depth - 0.08) / 2);
  root.add(top, bottom, medium);
  return root;
};
