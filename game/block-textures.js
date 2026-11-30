// BLIGHTFALL — procedural pixel-art texture atlas.
//
// A single 256x256 canvas holds sixteen-by-sixteen 16px tiles, drawn in code with no image files.
// Every block face in the game is one of these tiles, sampled with nearest-neighbour filtering so
// the world keeps crisp voxel pixels at any distance.

export const TILE = 16;
export const ATLAS_COLS = 16;
export const ATLAS_SIZE = TILE * ATLAS_COLS;

/** Tile indices in the atlas. */
export const TILES = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  COBBLE: 4,
  LOG_SIDE: 5,
  LOG_TOP: 6,
  PLANKS: 7,
  LEAVES: 8,
  SAND: 9,
  WATER: 10,
  CRYSTAL: 11,
  LANTERN: 12,
  WARD: 13,
  BEACON: 14,
  MYCELIUM_TOP: 15,
  BLIGHT_SIDE: 16,
  ROTWOOD: 17,
  BLIGHT_CRUST: 18,
  HEART: 19,
  RUNE: 20,
  GLOW_GRASS: 21,
};

/**
 * Block registry. `tex` names the atlas tile for each face group; `glow` blocks are meshed into the
 * unlit emissive pass; `blight` is the corrupted form the simulation swaps in for each block.
 */
export const BLOCKS = [
  { id: 0, key: 'air', name: 'Air', solid: false, transparent: true, tex: {}, color: 0x000000 },
  { id: 1, key: 'grass', name: 'Verdant Grass', solid: true, tex: { top: TILES.GRASS_TOP, side: TILES.GRASS_SIDE, bottom: TILES.DIRT }, hardness: 0.38, color: 0x6cbb42, blight: 14 },
  { id: 2, key: 'dirt', name: 'Loam', solid: true, tex: { all: TILES.DIRT }, hardness: 0.32, color: 0x7c5739, blight: 16 },
  { id: 3, key: 'stone', name: 'Riftstone', solid: true, tex: { all: TILES.STONE }, hardness: 0.72, color: 0x8d8f96, blight: 16 },
  { id: 4, key: 'cobble', name: 'Cobbled Riftstone', solid: true, tex: { all: TILES.COBBLE }, hardness: 0.66, color: 0x7f8089, blight: 16 },
  { id: 5, key: 'log', name: 'Briarwood Log', solid: true, tex: { top: TILES.LOG_TOP, side: TILES.LOG_SIDE, bottom: TILES.LOG_TOP }, hardness: 0.56, color: 0x6b482b, blight: 15 },
  { id: 6, key: 'planks', name: 'Briarwood Planks', solid: true, tex: { all: TILES.PLANKS }, hardness: 0.46, color: 0xb98b55, blight: 15 },
  { id: 7, key: 'leaves', name: 'Briarwood Leaves', solid: true, tex: { all: TILES.LEAVES }, hardness: 0.22, color: 0x3d8f35, blight: 15 },
  { id: 8, key: 'sand', name: 'River Sand', solid: true, tex: { all: TILES.SAND }, hardness: 0.3, color: 0xe2d29b, blight: 16 },
  { id: 9, key: 'water', name: 'River Water', solid: false, transparent: true, liquid: true, tex: { all: TILES.WATER }, hardness: Infinity, color: 0x2f83d2 },
  { id: 10, key: 'crystal', name: 'Sun-Crystal Ore', solid: true, glow: true, tex: { all: TILES.CRYSTAL }, hardness: 1.05, color: 0xffc74f, blight: 14 },
  { id: 11, key: 'lantern', name: 'Ember Lantern', solid: true, glow: true, tex: { top: TILES.LOG_TOP, side: TILES.LANTERN, bottom: TILES.LOG_TOP }, hardness: 0.4, color: 0xffb04a, blight: 15 },
  { id: 12, key: 'ward', name: 'Ward Stone', solid: true, tex: { all: TILES.WARD }, hardness: 1.25, color: 0x9fdbd6, ward: true },
  { id: 13, key: 'beacon', name: 'Purifier Beacon', solid: true, glow: true, tex: { all: TILES.BEACON }, hardness: 1.0, color: 0x7ef0d0, beacon: true },
  { id: 14, key: 'blight', name: 'Blight Mycelium', solid: true, glow: true, tex: { top: TILES.MYCELIUM_TOP, side: TILES.BLIGHT_SIDE, bottom: TILES.BLIGHT_CRUST }, hardness: 0.5, color: 0xa63ce0, blight: true },
  { id: 15, key: 'rotwood', name: 'Rot-Wood', solid: true, glow: true, tex: { top: TILES.LOG_TOP, side: TILES.ROTWOOD, bottom: TILES.LOG_TOP }, hardness: 0.42, color: 0x6a2f7a, blight: true },
  { id: 16, key: 'crust', name: 'Blight Crust', solid: true, glow: true, tex: { all: TILES.BLIGHT_CRUST }, hardness: 0.75, color: 0x7d2fa8, blight: true },
  { id: 17, key: 'heart', name: 'Sanctuary Heart', solid: true, glow: true, tex: { all: TILES.HEART }, hardness: Infinity, color: 0xffe09a, sacred: true },
];
BLOCKS.forEach((b, i) => {
  if (b.id !== i) throw new Error('block id mismatch at ' + i);
});

export const BLOCK = Object.fromEntries(BLOCKS.map((b) => [b.key, b]));
export const BLOCK_COUNT = BLOCKS.length;

/** Blocks the player can hold. */
export const HOTBAR = [
  BLOCK.grass.id,
  BLOCK.stone.id,
  BLOCK.cobble.id,
  BLOCK.planks.id,
  BLOCK.log.id,
  BLOCK.leaves.id,
  BLOCK.sand.id,
  BLOCK.ward.id,
  BLOCK.beacon.id,
];

export function isOpaque(id) {
  const b = BLOCKS[id];
  return b !== undefined && b.solid;
}

/** Returns the atlas tile for `blockId` on the given face. */
export function faceTile(blockId, face) {
  const tex = BLOCKS[blockId].tex;
  if (tex.all !== undefined) return tex.all;
  return tex[face] ?? tex.side ?? 0;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function rgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function shade(hex, amount) {
  const [r, g, b] = rgb(hex);
  const f = 1 + amount;
  return [Math.max(0, Math.min(255, r * f)), Math.max(0, Math.min(255, g * f)), Math.max(0, Math.min(255, b * f))];
}

function tilePixels(ctx, index, paint) {
  const ox = (index % ATLAS_COLS) * TILE;
  const oy = Math.floor(index / ATLAS_COLS) * TILE;
  const img = ctx.createImageData(TILE, TILE);
  const data = img.data;
  const put = (x, y, c, a = 255) => {
    if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
    const i = (y * TILE + x) * 4;
    data[i] = c[0];
    data[i + 1] = c[1];
    data[i + 2] = c[2];
    data[i + 3] = a;
  };
  const rand = rng(index * 7919 + 12345);
  paint(put, rand);
  ctx.putImageData(img, ox, oy);
}

function speckle(put, rand, base, count, spread, alpha = 255) {
  for (let i = 0; i < count; i++) {
    const x = (rand() * TILE) | 0;
    const y = (rand() * TILE) | 0;
    put(x, y, shade(base, (rand() - 0.5) * spread), alpha);
  }
}

function baseFill(put, rand, hex, spread = 0.16) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      put(x, y, shade(hex, (rand() - 0.5) * spread));
    }
  }
}

/**
 * Draws the whole atlas. Returns the canvas; the caller wraps it in a THREE.CanvasTexture.
 */
export function buildAtlasCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

  // Grass top: fresh green with darker clumps.
  tilePixels(ctx, TILES.GRASS_TOP, (put, rand) => {
    baseFill(put, rand, 0x66b83f, 0.26);
    for (let i = 0; i < 22; i++) {
      const x = (rand() * 16) | 0;
      const y = (rand() * 16) | 0;
      put(x, y, shade(0x488f2b, (rand() - 0.5) * 0.3));
      if (rand() > 0.5) put(x + 1, y, shade(0x79c94a, 0.1));
    }
    for (let i = 0; i < 5; i++) put((rand() * 16) | 0, (rand() * 16) | 0, shade(0x9fe06a, 0.1));
  });

  // Grass side: dirt with a jagged grass lip.
  tilePixels(ctx, TILES.GRASS_SIDE, (put, rand) => {
    baseFill(put, rand, 0x7c5739, 0.2);
    for (let x = 0; x < 16; x++) {
      const lip = 3 + ((rand() * 3) | 0) + (x % 5 === 0 ? 1 : 0);
      for (let y = 0; y < lip; y++) put(x, y, shade(0x5aa936, (rand() - 0.5) * 0.3));
      if (rand() > 0.55) put(x, lip, shade(0x4b8f2c, -0.1));
    }
    speckle(put, rand, 0x6b4a30, 20, 0.28);
    for (let i = 0; i < 4; i++) put((rand() * 16) | 0, 7 + ((rand() * 9) | 0), shade(0x94a08c, 0.05));
  });

  // Dirt.
  tilePixels(ctx, TILES.DIRT, (put, rand) => {
    baseFill(put, rand, 0x7a5436, 0.24);
    speckle(put, rand, 0x64452b, 26, 0.3);
    for (let i = 0; i < 5; i++) put((rand() * 16) | 0, (rand() * 16) | 0, shade(0x9a7a58, 0.08));
  });

  // Stone with cracks.
  tilePixels(ctx, TILES.STONE, (put, rand) => {
    baseFill(put, rand, 0x8b8d93, 0.2);
    speckle(put, rand, 0x72747b, 28, 0.24);
    let cx = 2;
    for (let y = 0; y < 16; y++) {
      put(cx, y, [104, 106, 113]);
      if (rand() > 0.55) cx += rand() > 0.5 ? 1 : -1;
      cx = Math.max(1, Math.min(14, cx));
    }
    for (let i = 0; i < 3; i++) {
      let x = (rand() * 16) | 0;
      let y = (rand() * 16) | 0;
      for (let s = 0; s < 4; s++) {
        put(x, y, [108, 110, 117]);
        x = Math.max(0, Math.min(15, x + (rand() > 0.5 ? 1 : 0)));
        y = Math.max(0, Math.min(15, y + (rand() > 0.5 ? 1 : -1)));
      }
    }
  });

  // Cobblestone: rounded stones separated by mortar.
  tilePixels(ctx, TILES.COBBLE, (put, rand) => {
    baseFill(put, rand, 0x55565c, 0.1);
    const stones = [
      [1, 1, 6, 5],
      [8, 1, 7, 6],
      [1, 7, 5, 8],
      [7, 8, 8, 7],
    ];
    for (const [sx, sy, sw, sh] of stones) {
      const stoneTone = (rand() - 0.5) * 0.12;
      for (let y = sy; y < sy + sh; y++) {
        for (let x = sx; x < sx + sw; x++) {
          const edge = x === sx || y === sy || x === sx + sw - 1 || y === sy + sh - 1;
          if (edge && rand() > 0.35) continue;
          put(x, y, shade(0x8f9198, stoneTone + (rand() - 0.5) * 0.22));
        }
      }
      put(sx + 1, sy + 1, shade(0xa8aab0, 0.08));
    }
    speckle(put, rand, 0x6b6d74, 10, 0.2);
  });

  // Briarwood log side.
  tilePixels(ctx, TILES.LOG_SIDE, (put, rand) => {
    baseFill(put, rand, 0x6c4a2c, 0.16);
    const stripes = [0, 3, 6, 9, 12, 15];
    for (const x of stripes) {
      for (let y = 0; y < 16; y++) put(x, y, shade(0x513521, (rand() - 0.5) * 0.15));
    }
    for (let i = 0; i < 16; i++) {
      const x = 1 + ((rand() * 14) | 0);
      const y = (rand() * 16) | 0;
      put(x, y, shade(0x8a6239, 0.1));
      put(x, y + 1, shade(0x5c3d24, 0.1));
    }
    // Knot.
    for (const [x, y] of [[7, 5], [8, 5], [7, 6], [8, 6]]) put(x, y, [66, 42, 25]);
    put(7, 5, [90, 62, 36]);
  });

  // Briarwood log top: growth rings.
  tilePixels(ctx, TILES.LOG_TOP, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = Math.hypot(x - 7.5, y - 7.5);
        const ring = Math.sin(d * 2.1) > 0.25 ? 0x8d6438 : 0x6e4b2c;
        const edge = d > 7.2;
        put(x, y, shade(edge ? 0x53381f : ring, (rand() - 0.5) * 0.1));
      }
    }
    for (let i = 0; i < 3; i++) put(7 + ((rand() * 3) | 0) - 1, 7 + ((rand() * 3) | 0) - 1, [58, 38, 21]);
  });

  // Briarwood planks.
  tilePixels(ctx, TILES.PLANKS, (put, rand) => {
    baseFill(put, rand, 0xb2854f, 0.14);
    for (let y = 0; y < 16; y++) {
      const row = Math.floor(y / 4);
      for (let x = 0; x < 16; x++) {
        let c = shade(0xb2854f, (rand() - 0.5) * 0.2);
        if (y % 4 === 3) c = [92, 64, 37];
        if ((row % 2 === 0 && x === 5) || (row % 2 === 1 && x === 12)) c = [98, 70, 42];
        if (rand() > 0.93) c = shade(0xc79a5f, 0.06);
        put(x, y, c);
      }
    }
    for (const [x, y] of [[3, 1], [10, 5], [7, 9], [14, 13]]) put(x, y, [120, 92, 58]);
  });

  // Briarwood leaves: clumped foliage with dark gaps.
  tilePixels(ctx, TILES.LEAVES, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = rand();
        let c = 0x3f9134;
        if (n > 0.78) c = 0x2e6d27;
        else if (n > 0.58) c = 0x56aa3f;
        else if (n > 0.38) c = 0x468f37;
        if (n < 0.06) c = 0x224f1d;
        put(x, y, shade(c, (rand() - 0.5) * 0.18));
      }
    }
    for (let i = 0; i < 7; i++) put((rand() * 16) | 0, (rand() * 16) | 0, [110, 196, 79]);
  });

  // Sand.
  tilePixels(ctx, TILES.SAND, (put, rand) => {
    baseFill(put, rand, 0xe3d29d, 0.12);
    speckle(put, rand, 0xcbb981, 30, 0.16);
    for (let i = 0; i < 6; i++) put((rand() * 16) | 0, (rand() * 16) | 0, [244, 236, 197]);
  });

  // Water: layered blue with pale wave glints.
  tilePixels(ctx, TILES.WATER, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const wave = Math.sin((x + y * 0.6) * 0.9) * 0.5 + 0.5;
        const c = wave > 0.72 ? 0x4d9fe0 : wave > 0.4 ? 0x2f7fd0 : 0x2568b4;
        put(x, y, shade(c, (rand() - 0.5) * 0.1));
      }
    }
    for (let i = 0; i < 4; i++) {
      const y = 2 + ((rand() * 12) | 0);
      const x = (rand() * 11) | 0;
      for (let k = 0; k < 3; k++) put(x + k, y, [151, 211, 247]);
    }
  });

  // Sun-crystal ore: riftstone speckled with amber crystals.
  tilePixels(ctx, TILES.CRYSTAL, (put, rand) => {
    baseFill(put, rand, 0x85878e, 0.18);
    speckle(put, rand, 0x6e7077, 18, 0.2);
    const clusters = [[4, 5], [10, 3], [8, 10], [3, 12]];
    for (const [cx, cy] of clusters) {
      for (let i = 0; i < 3; i++) {
        const x = cx + i - 1;
        put(x, cy, [255, 214, 108]);
        put(x, cy + 1, [255, 190, 66]);
        put(x, cy - 1, [255, 238, 170]);
      }
      put(cx, cy + 2, [205, 140, 40]);
      put(cx, cy - 2, [255, 249, 219]);
    }
    for (let i = 0; i < 4; i++) put((rand() * 16) | 0, (rand() * 16) | 0, [255, 246, 200]);
  });

  // Ember lantern: dark capped frame around a glowing core.
  tilePixels(ctx, TILES.LANTERN, (put, rand) => {
    baseFill(put, rand, 0x2c2016, 0.08);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x < 2 || x > 13 || y < 2 || y > 13;
        const core = x > 2 && x < 13 && y > 2 && y < 13;
        if (frame) {
          put(x, y, shade(0x4a3520, (rand() - 0.5) * 0.15));
        } else if (core) {
          const d = Math.hypot(x - 7.5, y - 7.5);
          const c = d < 2.2 ? 0xfff3c0 : d < 4 ? 0xffc148 : 0xd9801f;
          put(x, y, shade(c, (rand() - 0.5) * 0.12));
        }
      }
    }
    put(7, 0, [110, 82, 45]);
    put(8, 0, [110, 82, 45]);
  });

  // Ward stone: pale rune-carved slate that resists the blight.
  tilePixels(ctx, TILES.WARD, (put, rand) => {
    baseFill(put, rand, 0xa7b3b5, 0.1);
    speckle(put, rand, 0x8e9a9c, 18, 0.12);
    // Rune ring.
    for (let a = 0; a < 32; a++) {
      const t = (a / 32) * Math.PI * 2;
      put(((Math.cos(t) * 5 + 7.5) | 0), ((Math.sin(t) * 5 + 7.5) | 0), [70, 170, 176]);
    }
    for (const [x, y] of [[7, 4], [8, 4], [7, 5], [8, 5], [7, 9], [8, 9], [5, 8], [10, 8]]) put(x, y, [161, 245, 238]);
    put(7, 7, [208, 255, 246]);
    put(8, 7, [208, 255, 246]);
  });

  // Purifier Beacon: gold frame, radiant cyan gem.
  tilePixels(ctx, TILES.BEACON, (put, rand) => {
    baseFill(put, rand, 0x2b8f86, 0.12);
    for (let y = 2; y < 14; y++) {
      for (let x = 2; x < 14; x++) {
        const d = Math.hypot(x - 7.5, y - 7.5);
        if (d < 2) put(x, y, [235, 255, 246]);
        else if (d < 4.4) put(x, y, shade(0x5ef2d3, (rand() - 0.5) * 0.16));
        else put(x, y, shade(0x1d6f78, (rand() - 0.5) * 0.1));
      }
    }
    for (let i = 0; i < 16; i++) {
      put(i, 0, shade(0xffd77a, (rand() - 0.5) * 0.1));
      put(i, 15, shade(0xd8a747, (rand() - 0.5) * 0.1));
      put(0, i, shade(0xffd77a, (rand() - 0.5) * 0.1));
      put(15, i, shade(0xd8a747, (rand() - 0.5) * 0.1));
    }
  });

  // Blight mycelium top: pulsing violet mould.
  tilePixels(ctx, TILES.MYCELIUM_TOP, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = rand();
        let c = 0x7b2bb0;
        if (n > 0.82) c = 0xd05cf0;
        else if (n > 0.62) c = 0x9339c9;
        else if (n > 0.3) c = 0x6a2299;
        else c = 0x4b166d;
        put(x, y, shade(c, (rand() - 0.5) * 0.16));
      }
    }
    for (let i = 0; i < 5; i++) {
      const x = (rand() * 14) | 0;
      const y = (rand() * 14) | 0;
      put(x, y, [255, 122, 255]);
      put(x + 1, y + 1, [255, 190, 255]);
    }
  });

  // Blight side: creeping rot climbing a block face.
  tilePixels(ctx, TILES.BLIGHT_SIDE, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = rand();
        let c = 0x5c1c85;
        if (n > 0.7) c = 0x8b2fbe;
        if (n > 0.93) c = 0xe478ff;
        put(x, y, shade(c, (rand() - 0.5) * 0.18));
      }
    }
    for (let i = 0; i < 4; i++) {
      let x = (rand() * 16) | 0;
      for (let y = 0; y < 16; y++) {
        put(x, y, [188, 74, 235]);
        if (rand() > 0.72) put(x + (rand() > 0.5 ? 1 : -1), y, [122, 36, 160]);
      }
    }
    for (let i = 0; i < 6; i++) put((rand() * 16) | 0, (rand() * 16) | 0, [245, 176, 255]);
  });

  // Rot-wood: bark split by glowing magenta veins.
  tilePixels(ctx, TILES.ROTWOOD, (put, rand) => {
    baseFill(put, rand, 0x3d1f42, 0.2);
    for (let x = 0; x < 16; x += 3) {
      for (let y = 0; y < 16; y++) put(x, y, shade(0x280f2d, (rand() - 0.5) * 0.12));
    }
    for (let i = 0; i < 3; i++) {
      let x = 3 + ((rand() * 10) | 0);
      for (let y = 0; y < 16; y++) {
        put(x, y, [181, 62, 224]);
        if (rand() > 0.7) {
          x += rand() > 0.5 ? 1 : -1;
          x = Math.max(1, Math.min(14, x));
        }
      }
    }
    for (let i = 0; i < 5; i++) put((rand() * 16) | 0, (rand() * 16) | 0, [255, 141, 255]);
  });

  // Blight crust: near-black stone split by luminous cracks.
  tilePixels(ctx, TILES.BLIGHT_CRUST, (put, rand) => {
    baseFill(put, rand, 0x28102f, 0.22);
    speckle(put, rand, 0x1b0a20, 26, 0.2);
    for (let i = 0; i < 5; i++) {
      let x = (rand() * 16) | 0;
      let y = (rand() * 16) | 0;
      for (let s = 0; s < 6; s++) {
        put(x, y, [138, 44, 176]);
        if (rand() > 0.45) put(x, y, [214, 107, 255]);
        x = Math.max(0, Math.min(15, x + (rand() > 0.5 ? 1 : -1)));
        y = Math.max(0, Math.min(15, y + (rand() > 0.5 ? 1 : 0)));
      }
    }
  });

  // Sanctuary Heart: radiant amber crystal.
  tilePixels(ctx, TILES.HEART, (put, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = Math.hypot(x - 7.5, y - 7.5);
        let c;
        if (d < 2) c = 0xfffbe6;
        else if (d < 4) c = 0xffe9a8;
        else if (d < 6) c = 0xffc85c;
        else c = 0xc98a2c;
        put(x, y, shade(c, (rand() - 0.5) * 0.1));
      }
    }
    for (let i = 0; i < 4; i++) {
      const x = (rand() * 16) | 0;
      put(x, (rand() * 16) | 0, [255, 255, 255]);
    }
  });

  // Sanctuary rune stone (platform trim).
  tilePixels(ctx, TILES.RUNE, (put, rand) => {
    baseFill(put, rand, 0x9aa7a4, 0.1);
    for (let x = 0; x < 16; x++) {
      put(x, 0, [117, 137, 133]);
      put(x, 15, [117, 137, 133]);
    }
    for (const [x, y] of [[3, 4], [4, 4], [4, 5], [4, 6], [11, 5], [11, 6], [12, 6], [7, 9], [8, 9], [8, 10], [8, 11]]) put(x, y, [71, 190, 184]);
    put(8, 4, [198, 255, 247]);
  });

  // A second grass top, brighter, for sunlit meadows.
  tilePixels(ctx, TILES.GLOW_GRASS, (put, rand) => {
    baseFill(put, rand, 0x7ac94a, 0.2);
    for (let i = 0; i < 18; i++) {
      const x = (rand() * 16) | 0;
      const y = (rand() * 16) | 0;
      put(x, y, shade(0x9fe06a, 0.1));
      put(x, y + 1, shade(0x4f9b33, 0.1));
    }
  });

  return canvas;
}

/** UV rectangle for an atlas tile, and the same rect inset slightly to stop bleeding. */
export function tileUV(tile, inset = 0.0006) {
  const col = tile % ATLAS_COLS;
  const row = Math.floor(tile / ATLAS_COLS);
  const u0 = col / ATLAS_COLS + inset;
  const u1 = (col + 1) / ATLAS_COLS - inset;
  // CanvasTexture.flipY is true: canvas row 0 maps to v = 1.
  const v1 = 1 - row / ATLAS_COLS - inset;
  const v0 = 1 - (row + 1) / ATLAS_COLS + inset;
  return { u0, u1, v0, v1 };
}
