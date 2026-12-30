import {
  type BufferGeometry,
  type Material,
  Mesh,
  MeshDepthMaterial,
  Quaternion,
  RGBADepthPacking,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from "three";

/*
 * Bends and wrings a body along its height, in the vertex shader. `bendFrame` is the same sum
 * for a single point, which is how the eyes, mouth and arms stay stuck to a body as it moves.
 */

/** Per unit of height: x and y curve the body towards +x and +z, z turns it. */
export interface Bend {
  readonly value: Vector3;
}

const glsl = /* glsl */ `
uniform vec3 uBend;
mat3 bendTurn(float h) {
  float c = cos(uBend.z * h), s = sin(uBend.z * h);
  mat3 wring = mat3(c, 0., -s, 0., 1., 0., s, 0., c);
  float k = length(uBend.xy);
  if (k < 1e-4) return wring;
  vec2 d = uBend.xy / k;
  vec3 a = vec3(d.y, 0., -d.x);
  c = cos(k * h); s = sin(k * h);
  float t = 1. - c;
  return mat3(
    t * a.x * a.x + c, s * a.z, t * a.x * a.z,
    -s * a.z, c, s * a.x,
    t * a.x * a.z, -s * a.x, t * a.z * a.z + c
  ) * wring;
}
vec3 bendSpine(float h) {
  float k = length(uBend.xy);
  if (k < 1e-4) return vec3(0., h, 0.);
  vec2 d = uBend.xy / k * (1. - cos(k * h)) / k;
  return vec3(d.x, sin(k * h) / k, d.y);
}
`;

const bendVertices = (material: Material, bend: Bend) => {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uBend = bend;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${glsl}`)
      .replace(
        "#include <beginnormal_vertex>",
        "#include <beginnormal_vertex>\nobjectNormal = bendTurn(position.y) * objectNormal;",
      )
      .replace(
        "#include <begin_vertex>",
        "vec3 transformed = bendSpine(position.y) + bendTurn(position.y) * vec3(position.x, 0., position.z);",
      );
  };
  // Every bending material shares its kind's program; only the uniform differs.
  material.customProgramCacheKey = () => "bend";
};

/** A mesh that follows `bend`, and whose shadow does too. */
export const bendingMesh = (geometry: BufferGeometry, material: Material, bend: Bend) => {
  const own = material.clone();
  bendVertices(own, bend);
  const mesh = new Mesh(geometry, own);
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  bendVertices(depth, bend);
  mesh.customDepthMaterial = depth;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Its bounds are those of the unbent shape.
  mesh.frustumCulled = false;
  return mesh;
};

const UP = new Vector3(0, 1, 0);
const axis = new Vector3();
const wring = new Quaternion();

/** Where the point `at` of a body goes under `bend`, and which way it then faces. */
export const bendFrame = (
  { value }: Bend,
  at: Vector3,
  position: Vector3,
  turn: Quaternion,
): void => {
  const h = at.y;
  const k = Math.hypot(value.x, value.y);
  wring.setFromAxisAngle(UP, value.z * h);
  if (k < 1e-4) {
    turn.copy(wring);
    position.set(at.x, 0, at.z).applyQuaternion(turn);
    position.y += h;
    return;
  }
  const dx = value.x / k;
  const dz = value.y / k;
  turn.setFromAxisAngle(axis.set(dz, 0, -dx), k * h).multiply(wring);
  const out = (1 - Math.cos(k * h)) / k;
  position.set(at.x, 0, at.z).applyQuaternion(turn);
  position.x += dx * out;
  position.y += Math.sin(k * h) / k;
  position.z += dz * out;
};
