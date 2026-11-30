// BLIGHTFALL — chunk mesher.
//
// Walks every voxel in a 16 x 16 column, emits only faces that touch a non-solid neighbour, and
// bakes per-vertex ambient occlusion plus a directional face shade into the vertex colours. Solid,
// glowing and water blocks go into separate buffers so the renderer can give each its own material.

import { BLOCKS, faceTile, tileUV } from './block-textures.js';
import { CHUNK, WORLD_H } from './world-biomes.js';

const FACES = [
  { key: 'px', n: [1, 0, 0], verts: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.9 },
  { key: 'nx', n: [-1, 0, 0], verts: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.82 },
  { key: 'py', n: [0, 1, 0], verts: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 1.0 },
  { key: 'ny', n: [0, -1, 0], verts: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.52 },
  { key: 'pz', n: [0, 0, 1], verts: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.76 },
  { key: 'nz', n: [0, 0, -1], verts: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.7 },
];

const AO_LEVEL = [0.44, 0.62, 0.8, 1.0];

function blockOccludes(id) {
  return id !== 0 && id !== 9;
}

function tint(x, y, z, id) {
  // Subtle per-column colour variance keeps big grass fields from looking flat.
  let n = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  n = (n ^ (n >>> 13)) >>> 0;
  const v = 0.94 + (n % 1000) / 1000 * 0.11;
  if (id === 7) return v * 0.97;
  return v;
}

function faceTileFor(id, faceKey) {
  if (faceKey === 'py') return faceTile(id, 'top');
  if (faceKey === 'ny') return faceTile(id, 'bottom');
  return faceTile(id, 'side');
}

/** Collects one geometry's arrays. */
class Buffer {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.vertices = 0;
  }
  face(world, x, y, z, id, face, lowerTop) {
    const tile = faceTileFor(id, face.key);
    const { u0, u1, v0, v1 } = tileUV(tile);
    const uvCorners = [
      [face.uv[0][0] ? u1 : u0, face.uv[0][1] ? v1 : v0],
      [face.uv[1][0] ? u1 : u0, face.uv[1][1] ? v1 : v0],
      [face.uv[2][0] ? u1 : u0, face.uv[2][1] ? v1 : v0],
      [face.uv[3][0] ? u1 : u0, face.uv[3][1] ? v1 : v0],
    ];
    const normalAxes = face.n.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
    const glow = BLOCKS[id].glow === true;
    for (let i = 0; i < 4; i++) {
      const c = face.verts[i];
      let ox = c[0];
      let oy = c[1];
      let oz = c[2];
      if (lowerTop && oy === 1) oy = lowerTop;
      this.pos.push(x + ox, y + oy, z + oz);
      this.nor.push(face.n[0], face.n[1], face.n[2]);
      this.uv.push(uvCorners[i][0], uvCorners[i][1]);
      // Ambient occlusion from the three blocks around this corner on the face's outer layer.
      const a = normalAxes[0];
      const b = normalAxes[1];
      const signA = c[a] === 1 ? 1 : -1;
      const signB = c[b] === 1 ? 1 : -1;
      const off1 = [0, 0, 0];
      const off2 = [0, 0, 0];
      const off3 = [0, 0, 0];
      off1[a] = signA;
      off2[b] = signB;
      off3[a] = signA;
      off3[b] = signB;
      const nx = x + face.n[0];
      const ny = y + face.n[1];
      const nz = z + face.n[2];
      const s1 = blockOccludes(world.get(nx + off1[0], ny + off1[1], nz + off1[2])) ? 1 : 0;
      const s2 = blockOccludes(world.get(nx + off2[0], ny + off2[1], nz + off2[2])) ? 1 : 0;
      const cr = blockOccludes(world.get(nx + off3[0], ny + off3[1], nz + off3[2])) ? 1 : 0;
      const aoIndex = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
      const ao = AO_LEVEL[aoIndex];
      let light = glow ? 0.82 + ao * 0.18 : face.shade * ao;
      light *= tint(x, y, z, id);
      this.col.push(light, light * (glow ? 1 : 0.985), light * (glow ? 1 : 0.955));
    }
    const v = this.vertices;
    this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    this.vertices += 4;
  }
}

/**
 * Meshes one chunk column. Returns {solid, glow, water}, each either null or plain attribute arrays.
 */
export function meshChunk(world, cx, cz) {
  const solid = new Buffer();
  const glow = new Buffer();
  const water = new Buffer();
  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;

  for (let y = 0; y < WORLD_H; y++) {
    for (let z = z0; z < z0 + CHUNK; z++) {
      for (let x = x0; x < x0 + CHUNK; x++) {
        const id = world.get(x, y, z);
        if (id === 0) continue;
        const block = BLOCKS[id];
        const isWater = block.liquid === true;
        const target = isWater ? water : block.glow ? glow : solid;
        for (const face of FACES) {
          const nid = world.get(x + face.n[0], y + face.n[1], z + face.n[2]);
          if (isWater) {
            if (nid !== 0) continue;
            // Only the river surface and its visible banks need water faces.
            target.face(world, x, y, z, id, face, 0.88);
          } else {
            if (blockOccludes(nid)) continue;
            target.face(world, x, y, z, id, face, 0);
          }
        }
      }
    }
  }

  const wrap = (b) => (b.vertices === 0 ? null : { positions: b.pos, normals: b.nor, uvs: b.uv, colors: b.col, indices: b.idx });
  return { solid: wrap(solid), glow: wrap(glow), water: wrap(water) };
}
