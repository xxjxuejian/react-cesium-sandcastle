// 原创教学模型。只用球体的缩放、旋转和位移组合零件，无外部模型、贴图或依赖。
// 在前端仓库执行 node scripts/create-quadcopter.mjs 即可重新生成本地 glTF 文件。
import { mkdirSync, writeFileSync } from "node:fs";

// 所有零件共用一个单位球网格，坐标同时也是向外的单位法线。
const vertices = [];
const indices = [];
const rows = 12;
const columns = 24;
for (let row = 0; row <= rows; row++) {
  const latitude = Math.PI * (row / rows - 0.5);
  for (let column = 0; column <= columns; column++) {
    const angle = (2 * Math.PI * column) / columns;
    const radius = Math.cos(latitude);
    vertices.push(
      radius * Math.cos(angle),
      Math.sin(latitude),
      radius * Math.sin(angle),
    );
    if (row === rows || column === columns) continue;
    const a = row * (columns + 1) + column;
    const b = a + columns + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
}

const materials = [];
const meshes = [];
const nodes = [];
function paint(name, color) {
  const material = materials.length;
  materials.push({
    name,
    pbrMetallicRoughness: {
      baseColorFactor: color,
      metallicFactor: 0.12,
      roughnessFactor: 0.65,
    },
    // 给机壳和机头适量自发光，避免背光或夜间视角下丢失朝向标记。
    emissiveFactor: color.slice(0, 3).map((channel) => channel * 0.48),
    alphaMode: color[3] < 1 ? "BLEND" : "OPAQUE",
  });
  return (
    meshes.push({
      primitives: [
        { attributes: { POSITION: 0, NORMAL: 0 }, indices: 1, material },
      ],
    }) - 1
  );
}
const carbon = paint("Carbon", [0.018, 0.033, 0.07, 1]);
const white = paint("Shell", [0.94, 0.97, 1, 1]);
const orange = paint("Nose", [1, 0.2, 0.006, 1]);
const glass = paint("Lens", [0.04, 0.55, 0.96, 1]);
const rotor = paint("Rotor disk", [0.035, 0.065, 0.13, 0.42]);

// glTF 的 +Y 朝上、+Z 朝前，长度用米，亮橙色标记前机臂和机头。
function part(mesh, translation, scale, yaw = 0) {
  nodes.push({
    mesh,
    translation,
    scale,
    rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
  });
}
part(carbon, [0, 0, 0], [0.13, 0.075, 0.22]);
part(white, [0, 0.04, 0], [0.124, 0.073, 0.21]);
part(orange, [0, 0.07, 0.12], [0.08, 0.031, 0.1]);
part(carbon, [0, -0.035, 0.202], [0.064, 0.057, 0.052]);
part(glass, [0, -0.035, 0.246], [0.032, 0.032, 0.015]);
for (const x of [-1, 1]) {
  for (const z of [-1, 1]) {
    const angle = Math.atan2(x, z);
    part(carbon, [x * 0.135, 0, z * 0.135], [0.029, 0.028, 0.224], angle);
    part(
      z > 0 ? orange : white,
      [x * 0.24, 0.012, z * 0.24],
      [0.032, 0.027, 0.065],
      angle,
    );
    part(carbon, [x * 0.28, 0.02, z * 0.28], [0.052, 0.068, 0.052]);
    part(rotor, [x * 0.28, 0.092, z * 0.28], [0.205, 0.005, 0.205]);
    part(carbon, [x * 0.28, 0.093, z * 0.28], [0.199, 0.007, 0.024], angle);
    part(
      z > 0 ? orange : white,
      [x * 0.28, 0.101, z * 0.28],
      [0.03, 0.018, 0.03],
    );
  }
}

// 位置和三角形索引直接内嵌在 glTF 中，换电脑时只需携带一个文件。
const positions = Buffer.from(new Float32Array(vertices).buffer);
const triangles = Buffer.from(new Uint16Array(indices).buffer);
const data = Buffer.concat([positions, triangles]);
const gltf = {
  asset: {
    version: "2.0",
    generator: "react-cesium-sandcastle / scripts/create-quadcopter.mjs",
  },
  scene: 0,
  scenes: [{ nodes: nodes.map((_, index) => index) }],
  nodes,
  meshes,
  materials,
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: vertices.length / 3,
      type: "VEC3",
      min: [-1, -1, -1],
      max: [1, 1, 1],
    },
    {
      bufferView: 1,
      componentType: 5123,
      count: indices.length,
      type: "SCALAR",
    },
  ],
  bufferViews: [
    { buffer: 0, byteLength: positions.length, target: 34962 },
    {
      buffer: 0,
      byteOffset: positions.length,
      byteLength: triangles.length,
      target: 34963,
    },
  ],
  buffers: [
    {
      byteLength: data.length,
      uri: "data:application/octet-stream;base64," + data.toString("base64"),
    },
  ],
};
mkdirSync("public/models", { recursive: true });
writeFileSync("public/models/quadcopter.gltf", JSON.stringify(gltf) + "\n");
