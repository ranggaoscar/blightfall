// BLIGHTFALL — procedural voxel world.
//
// One 96 x 48 x 96 world, generated from a seed: rolling meadows, a winding river with a pond,
// briarwood groves, riftstone cliffs and a natural stone arch, sun-crystal veins under the surface, and
// the Sanctuary Heart monument at the centre. Three Blight Rift sites are carved out for the
// simulation to grow from. Every block change marks its chunk dirty for the mesher.

export const WORLD_W = 96;
export const WORLD_H = 48;
export const WORLD_D = 96;
export const CHUNK = 16;
export const SEA_LEVEL = 13;
export const SPAWN = { x: 48, z: 60 };
export const HEART_POS = { x: 48, z: 48 };
export const RIFT_SITES = [
  { x: 14, z: 70 },
  { x: 68, z: 62 },
  { x: 62, z: 22 },
];

const AIR = 0;
const GRASS = 1;
const DIRT = 2;
const STONE = 3;
const COBBLE = 4;
const LOG = 5;
const PLANKS = 6;
const LEAVES = 7;
const SAND = 8;
const WATER = 9;
const CRYSTAL = 10;
const LANTERN = 11;
const WARD = 12;
const BLIGHT = 14;
const CRUST = 16;

function hash2(seed, x, y) {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(seed, x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash2(seed, xi, yi);
  const b = hash2(seed, xi + 1, yi);
  const c = hash2(seed, xi, yi + 1);
  const d = hash2(seed, xi + 1, yi + 1);
  return (a + (b - a) * xf) * (1 - yf) + (c + (d - c) * xf) * yf;
}

function fbm(seed, x, y, octaves = 4) {
  let total = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    total += valueNoise(seed + i * 131, x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return total / norm;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function riverCenter(z) {
  return 30.5 + Math.sin(z * 0.075) * 5.2 + Math.sin(z * 0.021 + 1.3) * 3;
}

export class VoxelWorld {
  constructor(seed = 1337) {
    this.seed = seed | 0;
    this.w = WORLD_W;
    this.h = WORLD_H;
    this.d = WORLD_D;
    this.blocks = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
    this.heightMap = new Int16Array(WORLD_W * WORLD_D);
    this.dirty = new Set();
    this.trees = [];
    this.building = true;
    this.heart = { x: HEART_POS.x, y: 0, z: HEART_POS.z };
    this.riftSites = [];
    this.generate();
    this.building = false;
  }

  index(x, y, z) {
    return x + z * WORLD_W + y * WORLD_W * WORLD_D;
  }

  inBounds(x, y, z) {
    return x >= 0 && x < WORLD_W && y >= 0 && y < WORLD_H && z >= 0 && z < WORLD_D;
  }

  get(x, y, z) {
    if (y < 0) return STONE;
    if (y >= WORLD_H) return AIR;
    if (x < 0 || x >= WORLD_W || z < 0 || z >= WORLD_D) return STONE;
    return this.blocks[this.index(x, y, z)];
  }

  set(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return false;
    const i = this.index(x, y, z);
    if (this.blocks[i] === id) return false;
    this.blocks[i] = id;
    if (!this.building) {
      this.dirty.add(`${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`);
    }
    return true;
  }

  heightAt(x, z) {
    x = Math.max(0, Math.min(WORLD_W - 1, x | 0));
    z = Math.max(0, Math.min(WORLD_D - 1, z | 0));
    return this.heightMap[x + z * WORLD_W];
  }

  surfaceY(x, z) {
    for (let y = WORLD_H - 1; y >= 0; y--) {
      const b = this.get(x, y, z);
      if (b !== AIR && b !== WATER) return y;
    }
    return 0;
  }

  isSolid(x, y, z) {
    const b = this.get(x, y, z);
    if (b === AIR || b === WATER) return false;
    return true;
  }

  markAllDirty() {
    for (let cx = 0; cx < WORLD_W / CHUNK; cx++) {
      for (let cz = 0; cz < WORLD_D / CHUNK; cz++) this.dirty.add(`${cx},${cz}`);
    }
  }

  terrainHeight(x, z) {
    const s = this.seed;
    let h = 16.2 + fbm(s, x * 0.042, z * 0.042, 4) * 10.5;
    const ridge = smoothstep(0.54, 0.86, fbm(s + 77, x * 0.019, z * 0.019, 3));
    h += ridge * 11;
    // Eastern riftstone highlands: cliffs and shelves.
    h += smoothstep(56, 94, x) * (5 + fbm(s + 311, x * 0.06, z * 0.06, 2) * 9);
    // Soft bowl around spawn so the Sanctuary sits on a calm plateau.
    const dc = Math.hypot(x - HEART_POS.x, z - HEART_POS.z);
    h = h * (0.72 + 0.28 * smoothstep(6, 26, dc)) + 3.2 * (1 - smoothstep(6, 26, dc));
    // A grassy vantage ridge south of spawn, looking north over river and valley.
    const dVista = Math.hypot((x - 45) * 0.82, z - 86);
    h += 7.5 * (1 - smoothstep(2, 20, dVista));
    // River channel, broad and readable from the spawn ridge.
    const dRiver = Math.abs(x - riverCenter(z));
    if (dRiver < 9.5) h = Math.min(h, 9.4 + dRiver * 0.48);
    // Pond in the south-east meadow.
    const dPond = Math.hypot((x - 76) * 0.95, (z - 18) * 1.1);
    if (dPond < 10) h = Math.min(h, 11 + dPond * 0.3);
    return Math.max(6, h);
  }

  generate() {
    const s = this.seed;
    const setRaw = (x, y, z, id) => {
      if (this.inBounds(x, y, z)) this.blocks[this.index(x, y, z)] = id;
    };
    const getRaw = (x, y, z) => (this.inBounds(x, y, z) ? this.blocks[this.index(x, y, z)] : AIR);

    // --- Terrain columns -------------------------------------------------
    for (let z = 0; z < WORLD_D; z++) {
      for (let x = 0; x < WORLD_W; x++) {
        const h = Math.floor(this.terrainHeight(x, z));
        this.heightMap[x + z * WORLD_W] = h;
        const river = Math.abs(x - riverCenter(z));
        const pond = Math.hypot((x - 76) * 0.95, (z - 18) * 1.1);
        const shore = river < 10.5 || pond < 12;
        for (let y = 0; y <= h; y++) {
          let id = STONE;
          if (y >= h - 3) id = y === h ? GRASS : DIRT;
          if (shore && y >= h - 3 && h <= SEA_LEVEL + 3) id = y === h ? SAND : DIRT;
          setRaw(x, y, z, id);
          if (y <= SEA_LEVEL && (river < 8 || pond < 9.5) && y > h - 6) {
            if (getRaw(x, y, z) === AIR || y > h) setRaw(x, y, z, WATER);
          }
        }
        for (let y = h + 1; y <= SEA_LEVEL; y++) {
          if (river < 8 || pond < 9.5) setRaw(x, y, z, WATER);
        }
      }
    }

    // Carve a few shallow caves under the highlands so ores peek out.
    for (let i = 0; i < 26; i++) {
      const cx = 8 + ((hash2(s, i, 3) * (WORLD_W - 16)) | 0);
      const cz = 8 + ((hash2(s, i, 9) * (WORLD_D - 16)) | 0);
      const cy = 6 + ((hash2(s, i, 17) * 9) | 0);
      const r = 1.4 + hash2(s, i, 21) * 1.8;
      for (let y = cy - 3; y <= cy + 3; y++) {
        for (let x = Math.floor(cx - 4); x <= cx + 4; x++) {
          for (let z = Math.floor(cz - 4); z <= cz + 4; z++) {
            if (Math.hypot(x - cx, (y - cy) * 1.5, z - cz) < r) {
              if (y < this.heightAt(x, z) - 1) setRaw(x, y, z, AIR);
            }
          }
        }
      }
    }

    // --- Sun-crystal veins ----------------------------------------------
    const vein = (cx, cy, cz, size) => {
      for (let i = 0; i < size; i++) {
        const x = cx + Math.round((hash2(s, cx + i, cz) - 0.5) * 4);
        const y = cy + Math.round((hash2(s, cy, cz + i) - 0.5) * 3);
        const z = cz + Math.round((hash2(s, cz, cx + i) - 0.5) * 4);
        if (getRaw(x, y, z) === STONE) setRaw(x, y, z, CRYSTAL);
      }
    };
    for (let i = 0; i < 120; i++) {
      const x = 5 + ((hash2(s + 51, i, 1) * (WORLD_W - 10)) | 0);
      const z = 5 + ((hash2(s + 51, i, 2) * (WORLD_D - 10)) | 0);
      const h = this.heightAt(x, z);
      const y = 4 + ((hash2(s + 51, i, 3) * Math.max(2, h - 8)) | 0);
      vein(x, y, z, 3 + ((hash2(s + 51, i, 4) * 5) | 0));
    }
    // Guaranteed starter pockets near spawn.
    [[56, 58], [40, 58], [54, 66]].forEach(([x, z], i) => {
      const h = this.heightAt(x, z);
      vein(x, h - 3, z, 12 + i * 3);
      vein(x + 2, h - 5, z + 1, 6);
    });

    // --- Natural stone arch over the river ------------------------------
    this.buildArch(27, 71, 13, 5);
    this.buildArch(76, 40, 10, 4, true);

    // --- Trees ------------------------------------------------------------
    for (let i = 0; i < 240; i++) {
      const x = 4 + ((hash2(s + 900, i, 5) * (WORLD_W - 8)) | 0);
      const z = 4 + ((hash2(s + 900, i, 6) * (WORLD_D - 8)) | 0);
      if (Math.hypot(x - HEART_POS.x, z - HEART_POS.z) < 12) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 6) continue;
      if (RIFT_SITES.some((r) => Math.hypot(x - r.x, z - r.z) < 10)) continue;
      if (Math.abs(x - riverCenter(z)) < 10) continue;
      if (Math.hypot((x - 76) * 0.95, (z - 18) * 1.1) < 12) continue;
      const h = this.heightAt(x, z);
      if (getRaw(x, h, z) !== GRASS) continue;
      if (getRaw(x, h + 1, z) !== AIR) continue;
      if (this.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4.2)) continue;
      this.plantTree(x, h + 1, z, 4 + ((hash2(s + 1, x, z) * 3) | 0), setRaw, getRaw);
      this.trees.push({ x, z });
    }
    // A denser grove on the west bank, seen from the spawn ridge.
    for (let z = 40; z < 92; z += 5) {
      for (let x = 8; x < 24; x += 5) {
        const jx = x + ((hash2(s + 12, x, z) * 4) | 0) - 2;
        const jz = z + ((hash2(s + 22, x, z) * 4) | 0) - 2;
        if (Math.abs(jx - riverCenter(jz)) < 10) continue;
        const h = this.heightAt(jx, jz);
        if (getRaw(jx, h, jz) !== GRASS || getRaw(jx, h + 1, jz) !== AIR) continue;
        if (this.trees.some((t) => Math.hypot(t.x - jx, t.z - jz) < 4)) continue;
        this.plantTree(jx, h + 1, jz, 4 + ((hash2(s + 31, jx, jz) * 3) | 0), setRaw, getRaw);
        this.trees.push({ x: jx, z: jz });
      }
    }

    // --- Boulders and a fallen log ---------------------------------------
    for (let i = 0; i < 26; i++) {
      const x = 4 + ((hash2(s + 300, i, 8) * (WORLD_W - 8)) | 0);
      const z = 4 + ((hash2(s + 300, i, 9) * (WORLD_D - 8)) | 0);
      if (Math.hypot(x - HEART_POS.x, z - HEART_POS.z) < 14) continue;
      const h = this.heightAt(x, z);
      if (getRaw(x, h, z) !== GRASS) continue;
      const r = 1 + (hash2(s + 300, i, 7) * 2) | 0;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dy = 0; dy <= r; dy++) {
            if (Math.hypot(dx, dy * 1.4, dz) <= r + 0.3 && !(dx === 0 && dz === 0 && dy === 0)) {
              setRaw(x + dx, h + dy, z + dz, dy === 0 ? COBBLE : STONE);
            }
          }
        }
      }
    }

    // --- Sanctuary Heart monument ----------------------------------------
    this.buildSanctuary(setRaw, getRaw);

    // --- Blight rift craters ---------------------------------------------
    for (const site of RIFT_SITES) {
      const y = this.heightAt(site.x, site.z);
      this.riftSites.push({ x: site.x, y, z: site.z });
      for (let dx = -5; dx <= 5; dx++) {
        for (let dz = -5; dz <= 5; dz++) {
          const dist = Math.hypot(dx, dz);
          if (dist > 4.2) continue;
          const x = site.x + dx;
          const z = site.z + dz;
          const top = this.surfaceY(x, z);
          if (dist < 2.2) {
            for (let yy = top; yy > top - 3; yy--) setRaw(x, yy, z, yy === top ? BLIGHT : CRUST);
            if (dist < 1.2) setRaw(x, top + 1, z, CRUST);
          } else {
            setRaw(x, top, z, hash2(s, x, z) > 0.5 ? BLIGHT : CRUST);
            if (hash2(s, z, x) > 0.72) setRaw(x, top - 1, z, CRUST);
          }
        }
      }
      // A jagged obsidian spire at the heart of each rift.
      for (let y = 0; y < 5; y++) {
        setRaw(site.x, y + this.heightAt(site.x, site.z) + 1, site.z, y < 3 ? CRUST : BLIGHT);
        if (y < 2) {
          setRaw(site.x + 1, y + this.heightAt(site.x, site.z) + 1, site.z, CRUST);
          setRaw(site.x, y + this.heightAt(site.x, site.z) + 1, site.z + 1, CRUST);
        }
      }
    }

    // --- Spawn clearing and path to the Sanctuary -------------------------
    const spawnH = this.heightAt(SPAWN.x, SPAWN.z);
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 6; dz++) {
        const x = SPAWN.x + dx;
        const z = SPAWN.z + dz;
        const h = this.heightAt(x, z);
        for (let y = h + 1; y < h + 6; y++) setRaw(x, y, z, AIR);
        setRaw(x, h, z, GRASS);
      }
    }
    for (let z = 48; z <= SPAWN.z; z++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = SPAWN.x + dx;
        const h = this.heightAt(x, z);
        if (getRaw(x, h, z) !== WATER) setRaw(x, h, z, dx === 0 ? COBBLE : GRASS);
      }
    }
    this.heart = { x: HEART_POS.x, y: this.heightAt(HEART_POS.x, HEART_POS.z) + 4, z: HEART_POS.z };
    this.heightMap[SPAWN.x + SPAWN.z * WORLD_W] = spawnH;
  }

  plantTree(x, y, z, trunkHeight, setRaw, getRaw) {
    for (let ty = 0; ty < trunkHeight; ty++) setRaw(x, y + ty, z, LOG);
    const top = y + trunkHeight - 1;
    for (let dy = -2; dy <= 1; dy++) {
      const radius = dy === 1 ? 1 : dy === -2 ? 1.6 : 2.4;
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          const d = Math.hypot(dx, dz, dy * 0.9);
          if (d > radius + 0.4) continue;
          if (dx === 0 && dz === 0 && dy < 1) continue;
          if (getRaw(x + dx, top + dy, z + dz) === AIR) setRaw(x + dx, top + dy, z + dz, LEAVES);
        }
      }
    }
    setRaw(x, top + 2, z, LEAVES);
  }

  buildArch(cx, cz, span, height, rotated = false) {
    const y = this.heightAt(cx, cz) + height;
    const set = (x, yy, z, id) => this.set(x, yy, z, id);
    for (let i = -span; i <= span; i++) {
      for (let t = -1; t <= 1; t++) {
        const x = rotated ? cx + t : cx + i;
        const z = rotated ? cz + i : cz + t;
        const lift = Math.round(Math.cos((i / span) * Math.PI * 0.5) ** 2 * 2.5);
        set(x, y + lift, z, i % 3 === 0 ? COBBLE : STONE);
        if (Math.abs(i) > span * 0.55) {
          set(x, y + lift - 1, z, STONE);
          if (Math.abs(i) > span * 0.8) set(x, y + lift - 2, z, STONE);
        }
      }
    }
    // Mossy lip and crystal specks on the arch.
    set(cx, y + 3, cz, GRASS);
    set(cx + 1, y + 3, cz, CRYSTAL);
  }

  buildSanctuary(setRaw, getRaw) {
    const cx = HEART_POS.x;
    const cz = HEART_POS.z;
    const base = this.heightAt(cx, cz) - 1;
    const R = 6;
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        const d = Math.hypot(dx, dz);
        if (d > R) continue;
        const x = cx + dx;
        const z = cz + dz;
        const top = d > R - 3 ? COBBLE : d > 2 ? COBBLE : WARD;
        setRaw(x, base + 1, z, top);
        for (let y = base + 2; y <= base + 7; y++) setRaw(x, y, z, AIR);
        this.heightMap[x + z * WORLD_W] = base + 1;
      }
    }
    // Four pillars with lantern crowns.
    for (const [dx, dz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) {
      for (let y = base + 2; y <= base + 5; y++) setRaw(cx + dx, y, cz + dz, y === base + 5 ? LANTERN : COBBLE);
      setRaw(cx + dx, base + 6, cz + dz, WARD);
    }
    // Heart plinth. Not warded: the Heart is what the player is defending.
    for (let y = base + 2; y <= base + 4; y++) setRaw(cx, y, cz, COBBLE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        setRaw(cx + dx, base + 2, cz + dz, WARD);
      }
    }
    setRaw(cx, base + 5, cz, 17); // heart block
    // Lamp posts flanking the south approach.
    for (const dx of [-3, 3]) {
      for (let y = base + 2; y <= base + 4; y++) setRaw(cx + dx, y, cz + 7, LOG);
      setRaw(cx + dx, base + 5, cz + 7, LANTERN);
    }
    this.heart = { x: cx, y: base + 5, z: cz };
  }

  /** The bounding-box collision test used by the player controller. */
  collides(minX, minY, minZ, maxX, maxY, maxZ) {
    const x0 = Math.floor(minX);
    const x1 = Math.floor(maxX);
    const y0 = Math.floor(minY);
    const y1 = Math.floor(maxY);
    const z0 = Math.floor(minZ);
    const z1 = Math.floor(maxZ);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (this.isSolid(x, y, z)) return true;
        }
      }
    }
    return false;
  }
}
