// BLIGHTFALL — the living blight.
//
// Three Blight Rifts grow outward, block by block, corrupting grass, wood, stone and anything the
// player builds. Each converted block remembers what it was, so a Purifier Beacon's golden dome can
// heal it back. Wards resist. Corrupted blocks hurt the player on contact. Purify (or collapse) all
// three rifts to win; let corruption reach 100%, let it touch the Sanctuary Heart, or lose all HP
// and the run ends.

import { BLOCK, BLOCKS } from './block-textures.js';

const CONVERTIBLE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 10, 11]);
const BLIGHT_IDS = new Set([14, 15, 16]);
const MAX_CORRUPTION = 1800;
const RIFT_MAX_HP = 100;
const BEACON_RADIUS = 9;
const BEACON_RIFT_RANGE = 15;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isBlight(id) {
  return BLIGHT_IDS.has(id);
}

export class BlightSimulation {
  constructor(world, callbacks = {}, seed = 99) {
    this.world = world;
    this.cb = callbacks;
    this.rand = mulberry32(seed);
    this.rifts = world.riftSites.map((site, i) => ({
      id: i,
      x: site.x,
      y: site.y,
      z: site.z,
      hp: RIFT_MAX_HP,
      maxHp: RIFT_MAX_HP,
      cleared: false,
      pulse: this.rand() * Math.PI * 2,
      spread: 0,
    }));
    this.originals = new Map();
    this.live = [];
    this.beacons = [];
    this.tickTimer = 0;
    this.tickInterval = 1.4;
    this.purified = 0;
    this.riftsCleared = 0;
    this.heartLost = false;
    this.collapsed = false;
    this.hurtCooldown = 0;
    this.spores = [];
    this.guessOriginals();
  }

  /** Rebuilds corruption bookkeeping for blight the world generator already placed. */
  guessOriginals() {
    const w = this.world;
    for (let y = 0; y < w.h; y++) {
      for (let z = 0; z < w.d; z++) {
        for (let x = 0; x < w.w; x++) {
          const id = w.get(x, y, z);
          if (!isBlight(id)) continue;
          const key = w.index(x, y, z);
          let original = BLOCK.grass.id;
          if (id === BLOCK.rotwood.id) original = BLOCK.log.id;
          else if (id === BLOCK.crust.id) original = BLOCK.stone.id;
          else if (w.get(x, y + 1, z) === 0) original = BLOCK.grass.id;
          this.originals.set(key, original);
          this.live.push(key);
        }
      }
    }
  }

  get corruptedCount() {
    return this.originals.size;
  }

  get corruptionPercent() {
    return Math.min(100, (this.originals.size / MAX_CORRUPTION) * 100);
  }

  get riftsRemaining() {
    return this.rifts.filter((r) => !r.cleared).length;
  }

  get activeBeacons() {
    return this.beacons;
  }

  isBlightAt(x, y, z) {
    return isBlight(this.world.get(x, y, z));
  }

  /** Corruption form for a given original block at a location. */
  blightFormFor(originalId, x, y, z) {
    if (originalId === BLOCK.log.id || originalId === BLOCK.planks.id || originalId === BLOCK.leaves.id || originalId === BLOCK.lantern.id) {
      return BLOCK.rotwood.id;
    }
    if (originalId === BLOCK.grass.id || originalId === BLOCK.dirt.id || originalId === BLOCK.sand.id || originalId === BLOCK.crystal.id) {
      return this.world.get(x, y + 1, z) === 0 ? BLOCK.blight.id : BLOCK.crust.id;
    }
    return BLOCK.crust.id;
  }

  /** Converts one block, remembering its original. Returns true when something changed. */
  corrupt(x, y, z, fromRift = true) {
    const w = this.world;
    const id = w.get(x, y, z);
    if (!CONVERTIBLE.has(id)) return false;
    const key = w.index(x, y, z);
    if (this.originals.has(key)) return false;
    const form = this.blightFormFor(id, x, y, z);
    this.originals.set(key, id);
    this.live.push(key);
    w.set(x, y, z, form);
    if (fromRift && this.rand() < 0.14) {
      this.spores.push({ x: x + 0.5, y: y + 0.8, z: z + 0.5, life: 1, t: this.rand() * 6 });
    }
    this.cb.onCorrupt?.(x, y, z, form);
    return true;
  }

  /** Restores one block. */
  purify(x, y, z) {
    const w = this.world;
    const key = w.index(x, y, z);
    const original = this.originals.get(key);
    if (original === undefined) return false;
    this.originals.delete(key);
    this.purified++;
    w.set(x, y, z, original);
    this.cb.onPurify?.(x, y, z, original);
    return true;
  }

  /** Removes corruption bookkeeping when the player mines a blighted block away. */
  scrub(x, y, z) {
    const key = this.world.index(x, y, z);
    if (!this.originals.has(key)) return false;
    this.originals.delete(key);
    this.purified++;
    return true;
  }

  findNearbyCorrupted(cx, cy, cz, radius, limit, out = []) {
    for (const key of this.originals.keys()) {
      const x = key % this.world.w;
      const z = Math.floor(key / this.world.w) % this.world.d;
      const y = Math.floor(key / (this.world.w * this.world.d));
      if (Math.hypot(x - cx, (y - cy) * 1.1, z - cz) <= radius) {
        out.push(key);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  registerBeacon(x, y, z) {
    this.beacons = this.beacons.filter((b) => !(b.x === x && b.y === y && b.z === z));
    this.beacons.push({ x, y, z, radius: BEACON_RADIUS, age: 0, pulse: 0 });
    return this.beacons[this.beacons.length - 1];
  }

  removeBeacon(x, y, z) {
    this.beacons = this.beacons.filter((b) => !(b.x === x && b.y === y && b.z === z));
  }

  clearBeacons() {
    this.beacons = [];
  }

  /** Runs one simulation tick. Called on an interval by update(). */
  tick() {
    const w = this.world;
    this.compactLive();

    // --- Spread -----------------------------------------------------------
    const active = this.rifts.filter((r) => !r.cleared);
    const attempts = 6;
    for (let n = 0; n < attempts; n++) {
      if (this.live.length === 0) break;
      const key = this.live[(this.rand() * this.live.length) | 0];
      if (!this.originals.has(key)) continue;
      const x = key % w.w;
      const z = Math.floor(key / w.w) % w.d;
      const y = Math.floor(key / (w.w * w.d));
      // Prefer spreading sideways and up, like a creeping mould.
      const roll = this.rand();
      let nx = x;
      let ny = y;
      let nz = z;
      if (roll < 0.35) nx += this.rand() < 0.5 ? 1 : -1;
      else if (roll < 0.68) nz += this.rand() < 0.5 ? 1 : -1;
      else if (roll < 0.86) ny += 1;
      else ny -= 1;
      this.corrupt(nx, ny, nz);
    }

    // Rifts actively feed the nearest frontier, so the growth reads as sourced from them.
    for (const rift of active) {
      for (let n = 0; n < 2; n++) {
        const angle = this.rand() * Math.PI * 2;
        const dist = 1.5 + this.rand() * 5.5;
        const x = Math.round(rift.x + Math.cos(angle) * dist);
        const z = Math.round(rift.z + Math.sin(angle) * dist);
        const y = w.surfaceY(x, z);
        this.corrupt(x, y, z);
        this.corrupt(x, y + 1, z);
      }
      rift.spread += 1;
    }

    // --- Purifying domes ---------------------------------------------------
    for (const beacon of this.beacons) {
      beacon.age += this.tickInterval;
      const targets = this.findNearbyCorrupted(beacon.x, beacon.y, beacon.z, beacon.radius, 5, []);
      for (const key of targets) {
        const x = key % w.w;
        const z = Math.floor(key / w.w) % w.d;
        const y = Math.floor(key / (w.w * w.d));
        this.purify(x, y, z);
        this.cb.onDomeSpark?.(x + 0.5, y + 0.6, z + 0.5);
      }
      // The dome corrodes the rift itself.
      for (const rift of this.rifts) {
        if (rift.cleared) continue;
        const d = Math.hypot(rift.x - beacon.x, (rift.y - beacon.y) * 0.6, rift.z - beacon.z);
        if (d < BEACON_RIFT_RANGE) {
          rift.hp = Math.max(0, rift.hp - 8 * this.tickInterval);
          this.cb.onRiftHit?.(rift, d);
          if (rift.hp <= 0) this.clearRift(rift);
        }
      }
    }

    // --- Heart and player damage ------------------------------------------
    const heart = this.world.heart;
    if (!this.heartLost) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dz = -3; dz <= 3; dz++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (isBlight(w.get(heart.x + dx, heart.y + dy, heart.z + dz))) {
              this.heartLost = true;
              this.cb.onHeartLost?.();
              break;
            }
          }
        }
      }
    }

    if (this.corruptionPercent >= 100 && !this.collapsed) {
      this.collapsed = true;
      this.cb.onCollapsed?.();
    }
  }

  compactLive() {
    if (this.live.length > 64 && this.live.length > this.originals.size * 1.6) {
      const next = [];
      for (const key of this.live) if (this.originals.has(key)) next.push(key);
      this.live = next;
    }
  }

  clearRift(rift) {
    if (rift.cleared) return;
    rift.cleared = true;
    this.riftsCleared++;
    const w = this.world;
    const baseY = w.heightAt(rift.x, rift.z);
    // Collapse the spire and grow a small purified glade.
    for (let y = baseY; y <= baseY + 7; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (isBlight(w.get(rift.x + dx, y, rift.z + dz))) {
            this.originals.delete(w.index(rift.x + dx, y, rift.z + dz));
            w.set(rift.x + dx, y, rift.z + dz, 0);
          }
        }
      }
    }
    const targets = this.findNearbyCorrupted(rift.x, baseY + 2, rift.z, 8, 60, []);
    for (const key of targets) {
      const x = key % w.w;
      const z = Math.floor(key / w.w) % w.d;
      const y = Math.floor(key / (w.w * w.d));
      this.purify(x, y, z);
    }
    w.set(rift.x, baseY, rift.z, BLOCK.beacon.id);
    w.set(rift.x, baseY + 1, rift.z, BLOCK.crystal.id);
    this.cb.onRiftCleared?.(rift);
  }

  /** Per-frame update: ticks the simulation, vents spores and hurts the player. */
  update(dt, player) {
    this.tickTimer += dt;
    let guard = 0;
    while (this.tickTimer >= this.tickInterval && guard++ < 4) {
      this.tickTimer -= this.tickInterval;
      this.tick();
    }

    // Spore particles drift upward and fade; the renderer drains this list.
    for (const s of this.spores) {
      s.life -= dt * 0.5;
      s.y += dt * 0.55;
      s.t += dt;
    }
    if (this.spores.length > 220) this.spores.splice(0, this.spores.length - 220);
    this.spores = this.spores.filter((s) => s.life > 0);

    if (!player || this.finished) return;

    // Contact damage from corrupt blocks around the player's body.
    this.hurtCooldown -= dt;
    if (this.hurtCooldown <= 0) {
      const w = this.world;
      const px = Math.floor(player.pos.x);
      const py = Math.floor(player.pos.y);
      const pz = Math.floor(player.pos.z);
      let touching = false;
      for (let dy = 0; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1 && !touching; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (isBlight(w.get(px + dx, py + dy, pz + dz))) {
              touching = true;
              break;
            }
          }
        }
      }
      let nearRift = false;
      for (const rift of this.rifts) {
        if (rift.cleared) continue;
        if (Math.hypot(rift.x - player.pos.x, rift.z - player.pos.z) < 3.2) nearRift = true;
      }
      if (touching || nearRift) {
        this.hurtCooldown = 0.75;
        this.cb.onPlayerDamage?.(touching ? 5 : 4);
      }
    }
  }

  /** Staging helper: spread corruption in a circle so a scene reads dramatically. */
  forceCorruptArea(cx, cz, radius, density = 0.85) {
    const w = this.world;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const d = Math.hypot(dx, dz);
        if (d > radius) continue;
        if (this.rand() > density * (1 - (d / radius) * 0.35)) continue;
        const x = cx + dx;
        const z = cz + dz;
        const top = w.surfaceY(x, z);
        this.corrupt(x, top, z);
        if (d < radius * 0.6) {
          this.corrupt(x, top - 1, z);
          this.corrupt(x, top + 1, z);
        }
      }
    }
  }

  /** Staging helper: a stable tick loop that does not depend on wall-clock time. */
  advance(seconds, player = null) {
    const steps = Math.round(seconds / this.tickInterval);
    for (let i = 0; i < steps; i++) this.tick();
    if (player) this.update(0, player);
  }

  stats() {
    return {
      corrupted: this.originals.size,
      corruption: this.corruptionPercent,
      purified: this.purified,
      riftsCleared: this.riftsCleared,
      riftsRemaining: this.riftsRemaining,
      beacons: this.beacons.length,
    };
  }
}

export { MAX_CORRUPTION, BEACON_RADIUS, BLIGHT_IDS, isBlight };
