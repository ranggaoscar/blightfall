// BLIGHTFALL — first-person player controller.
//
// Pointer-lock mouse look, WASD movement with collision against the voxel world, sprint, crouch
// with edge protection, jumping, swimming, a DDA voxel raycast for block selection, and held-to-mine
// / right-click-to-place interaction. The game supplies an `actions` object for inventory, particles,
// audio and guessing the world's reactions; the controller owns the physical feel.

import * as THREE from './vendor/three.module.min.js';

const EYE_STAND = 1.62;
const EYE_CROUCH = 1.06;
const HEIGHT_STAND = 1.78;
const HEIGHT_CROUCH = 1.2;
const RADIUS = 0.31;

export class PlayerController {
  constructor(camera, world, actions) {
    this.camera = camera;
    this.world = world;
    this.actions = actions;
    this.pos = new THREE.Vector3(48, 30, 60);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.05;
    this.onGround = false;
    this.crouching = false;
    this.sprinting = false;
    this.inWater = false;
    this.keys = Object.create(null);
    this.mouse = { left: false, right: false };
    this.target = null;
    this.mining = null;
    this.placeCooldown = 0;
    this.swingTime = 0;
    this.bob = 0;
    this.bobEnabled = true;
    this.enabled = true;
    this.frozen = false;
    this.walkCycle = 0;
  }

  reset(spawn) {
    this.pos.set(spawn.x, spawn.y, spawn.z);
    this.vel.set(0, 0, 0);
    this.yaw = spawn.yaw ?? 0;
    this.pitch = spawn.pitch ?? -0.06;
    this.onGround = false;
    this.mining = null;
    this.target = null;
    this.swingTime = 0;
    this.bob = 0;
  }

  get eyeHeight() {
    return this.crouching ? EYE_CROUCH : EYE_STAND;
  }

  get bodyHeight() {
    return this.crouching ? HEIGHT_CROUCH : HEIGHT_STAND;
  }

  /** Unit forward vector from yaw/pitch. */
  forward(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  addLook(dx, dy, sensitivity = 0.0022) {
    if (!this.enabled) return;
    this.yaw -= dx * sensitivity;
    this.pitch -= dy * sensitivity;
    const limit = Math.PI / 2 - 0.02;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch));
  }

  applyCamera(dt) {
    const eye = this.eyeHeight;
    let bobY = 0;
    let bobX = 0;
    if (this.bobEnabled) {
      const speed = Math.hypot(this.vel.x, this.vel.z);
      this.walkCycle += dt * (2.5 + speed * 1.5);
      const amount = this.onGround ? Math.min(1, speed / 4.4) : 0;
      bobY = Math.sin(this.walkCycle * 2) * 0.045 * amount;
      bobX = Math.cos(this.walkCycle) * 0.03 * amount;
    }
    this.camera.position.set(this.pos.x + bobX, this.pos.y + eye + bobY, this.pos.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  /** Collision helper: is there ground within `depth` under the given point? */
  groundAt(x, z, y, depth = 0.35) {
    for (const [ox, oz] of [[0, 0], [0.22, 0], [-0.22, 0], [0, 0.22], [0, -0.22]]) {
      if (this.world.isSolid(Math.floor(x + ox), Math.floor(y - depth), Math.floor(z + oz))) return true;
    }
    return false;
  }

  update(dt) {
    if (!this.enabled) {
      this.applyCamera(dt);
      return;
    }
    const keys = this.keys;
    const forward = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    const strafe = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    this.crouching = !!(keys.ControlLeft || keys.ControlRight);
    const wantsSprint = !!(keys.ShiftLeft || keys.ShiftRight) && forward > 0 && !this.crouching;

    const feetBlock = this.world.get(Math.floor(this.pos.x), Math.floor(this.pos.y + 0.4), Math.floor(this.pos.z));
    const headBlock = this.world.get(Math.floor(this.pos.x), Math.floor(this.pos.y + this.eyeHeight), Math.floor(this.pos.z));
    this.inWater = feetBlock === 9 || headBlock === 9;

    if (this.inWater && keys.Space) this.vel.y = Math.max(this.vel.y, 3.4);

    const targetSpeed = this.crouching ? 2.15 : this.sprinting ? 6.3 : this.inWater ? 2.7 : 4.35;
    if (wantsSprint) this.sprinting = true;
    if (!wantsSprint || forward <= 0) this.sprinting = false;
    const speed = this.sprinting ? 6.3 : targetSpeed;

    let wishX = 0;
    let wishZ = 0;
    if (forward !== 0 || strafe !== 0) {
      const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const r = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      wishX = f.x * forward + r.x * strafe;
      wishZ = f.z * forward + r.z * strafe;
      const len = Math.hypot(wishX, wishZ) || 1;
      wishX = (wishX / len) * speed;
      wishZ = (wishZ / len) * speed;
    }

    const control = this.onGround ? 14 : this.inWater ? 6 : 3.5;
    const blend = Math.min(1, dt * control);
    this.vel.x += (wishX - this.vel.x) * blend;
    this.vel.z += (wishZ - this.vel.z) * blend;
    if (wishX === 0 && wishZ === 0 && this.onGround) {
      this.vel.x *= Math.max(0, 1 - dt * 12);
      this.vel.z *= Math.max(0, 1 - dt * 12);
    }

    if (this.inWater) {
      this.vel.y -= 9 * dt;
      this.vel.y = Math.max(this.vel.y, -3.2);
      if (keys.Space) this.vel.y = 3.2;
    } else {
      this.vel.y -= 26 * dt;
      this.vel.y = Math.max(this.vel.y, -32);
      if (keys.Space && this.onGround) {
        this.vel.y = 8.7;
        this.onGround = false;
        this.actions.onJump?.();
      }
    }

    this.moveWithCollisions(dt);

    if (!this.frozen) this.updateInteraction(dt);
    this.applyCamera(dt);
    if (this.swingTime > 0) this.swingTime = Math.max(0, this.swingTime - dt);
  }

  /** Steps the body through the world one axis at a time and resolves collisions. */
  moveWithCollisions(dt) {
    const r = RADIUS;
    const h = this.bodyHeight;
    const p = this.pos;

    const collidesAt = (x, y, z) =>
      this.world.collides(x - r, y, z - r, x + r, y + h, z + r);

    // Horizontal movement with crouch edge safety and one-block auto-step.
    const dx = this.vel.x * dt;
    const dz = this.vel.z * dt;
    const tryAxis = (axis, delta) => {
      if (delta === 0) return false;
      const before = p[axis];
      p[axis] += delta;
      if (!collidesAt(p.x, p.y, p.z)) return true;
      // Auto-step up a single block.
      if (this.onGround) {
        p[axis] = before;
        const raised = p.y + 1.02;
        p[axis] += delta;
        if (!collidesAt(p.x, raised, p.z) && !collidesAt(p.x, raised + 0.02, p.z)) {
          p.y = raised;
          return true;
        }
        p[axis] = before;
        return false;
      }
      p[axis] = before;
      return false;
    };

    const stepX = tryAxis('x', dx);
    const stepZ = tryAxis('z', dz);
    if (!stepX) this.vel.x *= 0.1;
    if (!stepZ) this.vel.z *= 0.1;

    // Crouching: refuse to walk off an edge.
    if (this.crouching && this.onGround && !this.inWater) {
      if (!this.groundAt(p.x, p.z, p.y, 0.4)) {
        const support = this.groundAt(this.pos.x - (stepX ? dx : 0), p.z - (stepZ ? dz : 0), p.y, 0.4);
        if (!support) {
          if (stepX) {
            p.x -= dx;
            this.vel.x = 0;
          }
          if (stepZ) {
            p.z -= dz;
            this.vel.z = 0;
          }
        }
      }
    }

    p.y += this.vel.y * dt;
    if (collidesAt(p.x, p.y, p.z)) {
      if (this.vel.y < 0) {
        // Land exactly on the block surface.
        p.y = Math.floor(p.y) + 1.0001;
        let guard = 0;
        while (collidesAt(p.x, p.y, p.z) && guard++ < 4) p.y += 0.05;
        if (!this.onGround) this.actions.onLand?.(Math.abs(this.vel.y));
        this.onGround = true;
      } else {
        p.y = Math.floor(p.y + this.bodyHeight) - this.bodyHeight - 0.001;
        this.onGround = false;
      }
      this.vel.y = 0;
    } else {
      this.onGround = false;
    }

    // Ground probe just under the feet, so standing still still counts as grounded.
    if (!this.onGround && this.vel.y <= 0 && this.groundAt(p.x, p.z, p.y, 0.08)) {
      this.onGround = true;
      this.vel.y = 0;
    }

    if (p.y < -20) {
      p.y = 40;
      this.vel.set(0, 0, 0);
    }
  }

  /** DDA voxel raycast from the eye. Returns hit block and the face normal entered through. */
  raycast(maxDist = 6.2) {
    const origin = new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
    const dir = this.forward(new THREE.Vector3());
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);
    const stepX = dir.x > 0 ? 1 : -1;
    const stepY = dir.y > 0 ? 1 : -1;
    const stepZ = dir.z > 0 ? 1 : -1;
    const tDeltaX = Math.abs(1 / (dir.x || 1e-9));
    const tDeltaY = Math.abs(1 / (dir.y || 1e-9));
    const tDeltaZ = Math.abs(1 / (dir.z || 1e-9));
    let tMaxX = ((stepX > 0 ? x + 1 - origin.x : origin.x - x) || 1e-6) * tDeltaX;
    let tMaxY = ((stepY > 0 ? y + 1 - origin.y : origin.y - y) || 1e-6) * tDeltaY;
    let tMaxZ = ((stepZ > 0 ? z + 1 - origin.z : origin.z - z) || 1e-6) * tDeltaZ;
    let normal = [0, 0, 0];
    let traveled = 0;
    for (let i = 0; i < 80; i++) {
      const id = this.world.get(x, y, z);
      if (id !== 0 && id !== 9) return { x, y, z, id, normal };
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        traveled = tMaxX;
        x += stepX;
        tMaxX += tDeltaX;
        normal = [-stepX, 0, 0];
      } else if (tMaxY < tMaxZ) {
        traveled = tMaxY;
        y += stepY;
        tMaxY += tDeltaY;
        normal = [0, -stepY, 0];
      } else {
        traveled = tMaxZ;
        z += stepZ;
        tMaxZ += tDeltaZ;
        normal = [0, 0, -stepZ];
      }
      if (traveled > maxDist) break;
    }
    return null;
  }

  updateInteraction(dt) {
    this.target = this.raycast(6.2);
    this.placeCooldown = Math.max(0, this.placeCooldown - dt);

    // Mining: hold left mouse.
    if (this.mouse.left && this.target) {
      const key = `${this.target.x},${this.target.y},${this.target.z}`;
      if (!this.mining || this.mining.key !== key) {
        this.mining = { key, x: this.target.x, y: this.target.y, z: this.target.z, id: this.target.id, progress: 0 };
      }
      const block = this.actions.blockTime?.(this.target.id) ?? 0.6;
      if (Number.isFinite(block)) {
        this.mining.progress += dt / block;
        this.swingTime = 0.28;
        this.actions.crack?.(this.mining.progress, this.target);
        if (this.mining.progress >= 1) {
          this.actions.breakBlock?.(this.target.x, this.target.y, this.target.z, this.target.id);
          this.mining = null;
          this.placeCooldown = 0.14;
        }
      }
    } else {
      this.mining = null;
      this.actions.crack?.(0, null);
    }

    // Placement: right mouse or E, rate limited.
    if ((this.mouse.right || this.keys.KeyE) && this.target && this.placeCooldown <= 0) {
      const n = this.target.normal;
      const px = this.target.x + n[0];
      const py = this.target.y + n[1];
      const pz = this.target.z + n[2];
      const current = this.world.get(px, py, pz);
      if (current === 0 || current === 9) {
        // Do not brick yourself in.
        const r = RADIUS;
        const h = this.bodyHeight;
        const intersect =
          px + 1 > this.pos.x - r && px < this.pos.x + r &&
          pz + 1 > this.pos.z - r && pz < this.pos.z + r &&
          py + 1 > this.pos.y && py < this.pos.y + h;
        if (!intersect) {
          const placed = this.actions.placeBlock?.(px, py, pz, this.target);
          if (placed) {
            this.placeCooldown = 0.2;
            this.swingTime = 0.24;
          }
        }
      }
      this.placeCooldown = Math.max(this.placeCooldown, 0.12);
    }
  }

  /** The currently targeted cell, for the selection wireframe. */
  get selection() {
    return this.target;
  }
}
