import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { backupAt, beatAt, clamp01, cues, heroAt, ramp, springTo } from "./choreography";
import { goldFoil, makeBackup, makeHero, makePack, makeStage } from "./models";

/*
 * The dancing Rolo in the ⌘K menu: a roll of Rolos lands on a sheet of corrugated board, pops
 * open, and one of them dances while the small ones back it up. Loaded only when asked for,
 * three.js included.
 */

const STAGE = { width: 8.6, depth: 4 };
const PACK = new Vector3(-2.75, 0, -0.95);
const HERO = new Vector3(0, 0, 0.15);

const BACKUP: ReadonlyArray<{
  readonly cut: boolean;
  readonly at: readonly [x: number, z: number];
  readonly size: number;
}> = [
  { cut: false, at: [-3.65, 0.75], size: 0.46 },
  { cut: true, at: [-2.2, 1.15], size: 0.58 },
  { cut: true, at: [2.1, 1.2], size: 0.58 },
  { cut: false, at: [3.6, 0.7], size: 0.46 },
  { cut: false, at: [3, -1.2], size: 0.62 },
];

/** Soft boxes of light in a dark room, for the chocolate and the foil to reflect. */
const makeStudio = () => {
  const room = new Scene();
  room.background = new Color(0x2a211c);
  const panel = (
    color: number,
    power: number,
    size: readonly [number, number],
    at: readonly [number, number, number],
  ) => {
    const light = new Mesh(
      new PlaneGeometry(...size),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }),
    );
    light.position.set(...at);
    light.lookAt(0, 0, 0);
    room.add(light);
  };
  panel(0xfff1e0, 9, [6, 3], [-4, 6, 5]);
  panel(0xffffff, 5, [1.6, 7], [7, 2, 2]);
  panel(0xffc890, 7, [2, 6], [-7, 2, -3]);
  panel(0xffe2c4, 4, [8, 2], [0, 5, -7]);
  panel(0xffffff, 1.2, [10, 3], [0, -2, 9]);
  return room;
};

/** The same number for the same `n`, anywhere from 0 to 1. */
const scatter = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Pieces of gold foil thrown up at each of `bursts`. */
const makeFoil = (bursts: ReadonlyArray<{ at: number; from: Vector3; pieces: number }>) => {
  const pieces = bursts.flatMap(({ at, from, pieces: count }, burst) =>
    Array.from({ length: count }, (_, i) => {
      const n = burst * 1000 + i;
      const angle = scatter(n) * Math.PI * 2;
      const out = 0.6 + scatter(n + 0.3) * 2.4;
      return {
        at,
        from,
        velocity: new Vector3(
          Math.cos(angle) * out,
          4.5 + scatter(n + 0.6) * 4,
          Math.sin(angle) * out * 0.6 + 0.5,
        ),
        axis: new Vector3(
          scatter(n + 0.1) - 0.5,
          scatter(n + 0.2) - 0.5,
          scatter(n + 0.4) - 0.5,
        ).normalize(),
        speed: 5 + scatter(n + 0.7) * 9,
        size: 0.6 + scatter(n + 0.8) * 0.8,
      };
    }),
  );
  const mesh = new InstancedMesh(new PlaneGeometry(0.13, 0.085), goldFoil, pieces.length);
  mesh.frustumCulled = false;
  const matrix = new Matrix4();
  const place = new Vector3();
  const turn = new Quaternion();
  const scale = new Vector3();
  const set = (t: number) => {
    pieces.forEach(({ at, from, velocity, axis, speed, size }, i) => {
      const age = t - at;
      // Thrown hard and slowed by the air, then fluttering down.
      const drag = (1 - Math.exp(-1.9 * Math.max(0, age))) / 1.9;
      place.copy(from).addScaledVector(velocity, drag);
      place.y -= 1.75 * (Math.max(0, age) - drag) * 1.6;
      place.x += Math.sin(age * 4 + i) * 0.12 * clamp01(age);
      const shown = age <= 0 ? 0 : size * (1 - ramp(2.4, 3.1, age));
      turn.setFromAxisAngle(axis, age * speed);
      mesh.setMatrixAt(i, matrix.compose(place, turn, scale.setScalar(shown)));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return { mesh, set };
};

/** From `from` to `to` by way of a jump `height` high, `s` of the way through. */
const leap = (out: Vector3, from: Vector3, to: Vector3, height: number, s: number) => {
  out.lerpVectors(from, to, s);
  out.y += 4 * height * s * (1 - s);
};

/** Sets the show up on `canvas`. `draw` draws the moment `t` seconds in. */
export const makeShow = (canvas: HTMLCanvasElement) => {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const studio = pmrem.fromScene(makeStudio(), 0.03);
  scene.environment = studio.texture;
  scene.environmentIntensity = 0.75;
  pmrem.dispose();

  scene.add(new HemisphereLight(0xfff4e6, 0x8a5a30, 0.5));
  const key = new DirectionalLight(0xfff6ea, 3);
  key.position.set(-3.5, 8, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 5, bottom: -4, near: 1, far: 20 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 5;
  const rim = new DirectionalLight(0xffb066, 2.2);
  rim.position.set(4, 4, -6);
  scene.add(key, rim);

  const world = new Group();
  scene.add(world);
  const hero = makeHero();
  const pack = makePack();
  const backup = BACKUP.map(({ cut }) => makeBackup(cut));
  world.add(
    makeStage(STAGE.width, STAGE.depth),
    hero.root,
    pack.root,
    ...backup.map(({ root }) => root),
  );
  const mouthOfPack = new Vector3(PACK.x, pack.capHeight, PACK.z);
  const foil = makeFoil([
    { at: cues.packPops, from: mouthOfPack, pieces: 70 },
    { at: cues.finale + 0.05, from: new Vector3(-3, 0.3, 1.2), pieces: 90 },
    { at: cues.finale + 0.05, from: new Vector3(3, 0.3, 1.2), pieces: 90 },
  ]);
  world.add(foil.mesh);

  const camera = new PerspectiveCamera(26, 1, 0.1, 100);
  const target = new Vector3();
  let distance = 16;
  let lift = 0;
  const resize = (width: number, height: number, ratio: number) => {
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Far enough back for the whole stage, and for the dancer to stand about half the page high.
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    distance = Math.max(5.4 / (tan * camera.aspect) + STAGE.depth / 2, 11.5);
    // The stage sits at the bottom of the page.
    lift = tan * distance - 1.25;
    camera.updateProjectionMatrix();
  };

  const from = new Vector3();
  const to = new Vector3();
  const draw = (t: number) => {
    const beat = beatAt(t);
    const dancing = ramp(0, 1, beat) * (1 - ramp(cues.finale - 0.3, cues.finale, t));

    const leaving = clamp01((t - cues.exit) / (cues.end - cues.exit));
    world.position.y = -6 * (1 - springTo(t - cues.stage, 9, 7)) - 9 * leaving ** 2;
    // The board gives when the pack lands on it.
    world.position.y -=
      0.12 *
      Math.exp(-7 * Math.max(0, t - cues.packLands)) *
      Math.sin(22 * Math.max(0, t - cues.packLands));

    const falling = clamp01((t - cues.packFalls) / (cues.packLands - cues.packFalls));
    const since = Math.max(0, t - cues.packLands);
    const jolt = Math.exp(-6 * since) * Math.sin(20 * since);
    // It swells just before it pops.
    const strain = ramp(cues.packLands + 0.2, cues.packPops, t) * (t < cues.packPops ? 1 : 0);
    const kick = t < cues.packPops ? 0 : Math.exp(-6 * (t - cues.packPops));
    const squash =
      1 - 0.14 * jolt - 0.1 * strain + 0.16 * kick - 0.035 * dancing * Math.cos(Math.PI * 2 * beat);
    pack.root.visible = t > cues.packFalls;
    pack.root.position.set(PACK.x, 12 * (1 - falling * falling), PACK.z);
    pack.root.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    pack.root.rotation.set(
      0,
      -1.3 + Math.sin(t * 60) * 0.03 * strain,
      0.12 * (1 - falling) + 0.06 * dancing * Math.sin(Math.PI * beat),
    );

    const popped = Math.max(0, t - cues.packPops);
    pack.cap.position.set(-1.9 * popped, pack.capHeight + 9 * popped - 9 * popped ** 2, -popped);
    pack.cap.rotation.set(popped * 5, 0, popped * 7);
    pack.cap.visible = popped < 1.4;

    const flight = clamp01((t - cues.packPops) / (cues.heroLands - cues.packPops));
    hero.root.visible = t > cues.packPops;
    leap(hero.root.position, from.copy(mouthOfPack).setY(1.6), HERO, 2.1, flight);
    const pose = heroAt(t);
    hero.root.position.x += pose.x;
    hero.root.scale.setScalar(0.4 + 0.9 * ramp(0, 0.85, flight));
    hero.pose(pose, t);

    backup.forEach(({ root, pose: dance }, i) => {
      const { at, size } = BACKUP[i]!;
      const start = cues.packPops + 0.12 + i * 0.1;
      const air = clamp01((t - start) / 0.75);
      const landed = Math.max(0, t - start - 0.75);
      const settle = Math.exp(-7 * landed) * Math.sin(16 * landed);
      const move = backupAt(t, i);
      root.visible = t > start;
      leap(root.position, from.copy(mouthOfPack).setY(1.9), to.set(at[0], 0, at[1]), 1.5, air);
      root.position.y += move.y;
      root.scale.setScalar(size * (0.7 + 0.3 * air));
      dance({ ...move, stretch: move.stretch - 0.35 * settle }, t, i * 0.53);
      // Turned in a little towards the star.
      root.rotation.y += -at[0] * 0.09;
      root.rotation.x = air < 1 ? Math.PI * 2 * air : 0;
    });

    foil.set(t);

    const drift = Math.sin(t * 0.45) * 0.05;
    camera.position.set(Math.sin(drift) * distance, 2.9 + lift, Math.cos(drift) * distance);
    camera.lookAt(target.set(0, lift, 0));
    renderer.render(scene, camera);
  };

  const dispose = () => {
    // The materials outlive the show; disposing them makes them let go of this renderer.
    scene.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      part.geometry.dispose();
      part.material.dispose();
      part.customDepthMaterial?.dispose();
    });
    foil.mesh.dispose();
    studio.dispose();
    renderer.dispose();
    // Hands the graphics memory back now, not when the page is next cleaned up.
    renderer.forceContextLoss();
  };
  return { resize, draw, dispose };
};

/** Ends the show that is on, if there is one. */
let stop: (() => void) | undefined;

/** Plays the show over the whole page, then clears it away. Escape ends it early. */
export const danceRolo = async () => {
  stop?.();
  // The lettering on the pack is drawn with it.
  await document.fonts.load('italic 900 40px "Inter Variable"').catch(() => []);
  // Another one may have started in the meantime.
  stop?.();
  const canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  // Over everything, dialogs included, and never in the way of a click.
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:100";
  const show = makeShow(canvas);
  document.body.appendChild(canvas);

  let ratio = Math.min(window.devicePixelRatio, 2);
  const fit = () => show.resize(window.innerWidth, window.innerHeight, ratio);
  fit();

  let frame = 0;
  const end = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", fit);
    window.removeEventListener("keydown", onKey);
    canvas.remove();
    show.dispose();
    if (stop === end) stop = undefined;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") end();
  };
  stop = end;
  window.addEventListener("resize", fit);
  window.addEventListener("keydown", onKey);

  // Drawn once before the clock starts, so the wait to compile it isn't taken from the show.
  show.draw(cues.heroLands);
  let start: number | undefined;
  let last = 0;
  let slow = 0;
  const step = (now: number) => {
    start ??= now;
    const t = (now - start) / 1000;
    if (t >= cues.end) return end();
    // A computer that can't keep up gets a coarser picture, not a jerky one.
    slow = now - last > 40 ? slow + 1 : 0;
    last = now;
    if (slow > 8 && ratio > 0.5) {
      ratio = Math.max(0.5, ratio * 0.7);
      slow = 0;
      fit();
    }
    show.draw(t);
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
};
