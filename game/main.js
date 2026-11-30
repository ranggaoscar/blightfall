// BLIGHTFALL — engine glue and game loop.
//
// Builds the Three.js scene around the procedural voxel world, streams chunk meshes, owns the
// first-person player, inventory, blight simulation and HUD, and runs the sandbox rules: mine,
// build, craft wards and purifier beacons, cleanse three Blight Rifts or lose the valley.
//
// A URL parameter stages deterministic, real in-engine camera and game states for screenshots:
//   ?shot=cover | fortress | title | gameover  (&seed=N)
// Nothing in a staged shot is a painted overlay: it is the same world, meshes, simulation, HUD and
// end-state code the player sees.

import * as THREE from './vendor/three.module.min.js';
import { VoxelWorld, WORLD_W, WORLD_D, CHUNK, SPAWN } from './world-biomes.js';
import { buildAtlasCanvas, BLOCKS, BLOCK, HOTBAR } from './block-textures.js';
import { meshChunk } from './voxel-mesher.js';
import { PlayerController } from './player-controller.js';
import { Inventory, quickCraft } from './crafting-tools.js';
import { AudioEngine } from './audio-engine.js';
import { BlightSimulation, isBlight } from './blight-simulation.js';
import { HUD } from './hud-and-menus.js';

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || 1337);
const STAGED = SHOT !== null;

// ---------------------------------------------------------------- renderer

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(STAGED ? 1 : Math.min(window.devicePixelRatio || 1, 1.6));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 500);

// Sky dome: a gradient plus a soft sun disc, rebuilt from the active time-of-day palette.
const skyUniforms = {
  topColor: { value: new THREE.Color(0x4a9ee6) },
  horizonColor: { value: new THREE.Color(0xd6ecfa) },
  groundColor: { value: new THREE.Color(0x6b7d70) },
  sunColor: { value: new THREE.Color(0xfff3cf) },
  sunDir: { value: new THREE.Vector3(0.4, 0.65, 0.3).normalize() },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(320, 32, 20),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(max(h, 0.0), 0.55));
        col = mix(groundColor, col, smoothstep(-0.22, 0.015, h));
        float sunAmount = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * pow(sunAmount, 480.0) * 2.4;
        col += sunColor * pow(sunAmount, 9.0) * 0.16;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
sky.frustumCulled = false;
scene.add(sky);

const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
sun.position.set(90, 130, 55);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -78;
sun.shadow.camera.right = 78;
sun.shadow.camera.top = 78;
sun.shadow.camera.bottom = -78;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.045;
sun.target.position.set(48, 10, 48);
scene.add(sun);
scene.add(sun.target);

const hemi = new THREE.HemisphereLight(0xd9ecff, 0x44503a, 1.05);
scene.add(hemi);
const ambient = new THREE.AmbientLight(0xffffff, 0.16);
scene.add(ambient);

const fog = new THREE.Fog(0xbfdcef, 60, 190);
scene.fog = fog;

// Sun halo sprite, kept in sync with the light direction.
function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.55)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const glowTex = radialTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)');
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xfff2c8, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false }));
sunSprite.scale.set(90, 90, 1);
sunSprite.renderOrder = -1;
scene.add(sunSprite);

// ------------------------------------------------------------------- atlas

const atlasCanvas = buildAtlasCanvas();
const atlas = new THREE.CanvasTexture(atlasCanvas);
atlas.colorSpace = THREE.SRGBColorSpace;
atlas.magFilter = THREE.NearestFilter;
atlas.minFilter = THREE.NearestMipmapNearestFilter;
atlas.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
atlas.needsUpdate = true;

const solidMat = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true });
const glowMat = new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true, toneMapped: false });
const waterMat = new THREE.MeshLambertMaterial({
  map: atlas,
  vertexColors: true,
  transparent: true,
  opacity: 0.72,
  color: 0xa8dcff,
  emissive: 0x0a2331,
  emissiveIntensity: 0.6,
  depthWrite: false,
  side: THREE.DoubleSide,
});

// ---------------------------------------------------------------- particles

class ParticlePool {
  constructor(count, size, blending, opacity = 1) {
    this.count = count;
    this.cursor = 0;
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.baseCol = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) this.pos[i * 3 + 1] = -1000;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo = geo;
    const mat = new THREE.PointsMaterial({
      size,
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
      sizeAttenuation: true,
      blending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  spawn(x, y, z, color, n = 1, opts = {}) {
    const { spread = 1.6, up = 2.4, gravity = 12, life = 0.8 } = opts;
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const k = this.cursor;
      this.cursor = (this.cursor + 1) % this.count;
      const j = k * 3;
      this.pos[j] = x + (Math.random() - 0.5) * 0.3;
      this.pos[j + 1] = y + (Math.random() - 0.5) * 0.3;
      this.pos[j + 2] = z + (Math.random() - 0.5) * 0.3;
      this.vel[j] = (Math.random() - 0.5) * spread;
      this.vel[j + 1] = Math.random() * up;
      this.vel[j + 2] = (Math.random() - 0.5) * spread;
      this.life[k] = life * (0.6 + Math.random() * 0.7);
      this.baseCol[j] = c.r;
      this.baseCol[j + 1] = c.g;
      this.baseCol[j + 2] = c.b;
      this.col[j] = c.r;
      this.col[j + 1] = c.g;
      this.col[j + 2] = c.b;
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.color.needsUpdate = true;
    }
    this.gravity = gravity;
  }

  update(dt) {
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) {
        this.pos[j + 1] = -1000;
        continue;
      }
      this.vel[j + 1] -= 14 * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < -2) {
        this.pos[j + 1] = -1000;
        this.life[i] = 0;
      }
      const fade = Math.min(1, this.life[i] * 2.2);
      this.col[j] = this.baseCol[j] * fade;
      this.col[j + 1] = this.baseCol[j + 1] * fade;
      this.col[j + 2] = this.baseCol[j + 2] * fade;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    for (let i = 0; i < this.count; i++) this.pos[i * 3 + 1] = -1000;
    this.geo.attributes.position.needsUpdate = true;
  }
}

const debris = new ParticlePool(900, 0.17, THREE.NormalBlending, 0.95);
const sparks = new ParticlePool(700, 0.22, THREE.AdditiveBlending, 0.9);

// ------------------------------------------------------------------- world

const chunkGroup = new THREE.Group();
scene.add(chunkGroup);
const fxGroup = new THREE.Group();
scene.add(fxGroup);
const beaconGroup = new THREE.Group();
scene.add(beaconGroup);
const cloudGroup = new THREE.Group();
scene.add(cloudGroup);

const chunkMeshes = new Map();

let world;
let sim;
let inventory;
let player;
let health = 100;
let stats = { mined: 0, placed: 0, time: 0 };
let elapsed = 0;
let lastDamageAt = -99;
let gameState = 'title';
let titleTime = 0;
let hudTimer = 0;
let stagedFx = null;
let defeatedRifts = new Set();
let renderFrames = 0;

const hud = new HUD(atlasCanvas, {
  onPlay: () => startGame(),
  onRestart: () => restartGame(),
  onSelect: (index) => {
    inventory?.select(index);
    audio.click();
  },
});

const audio = new AudioEngine();

// Themes keep the same scene and simply re-light it: noon for play, golden hour and dusk for
// specific staged vistas, storm-violet for the fail state.
const THEMES = {
  noon: {
    top: 0x3f95e6,
    horizon: 0xd8edfb,
    ground: 0xd8edfb,
    fog: 0xd8edfb,
    fogNear: 55,
    fogFar: 175,
    sun: 0xfff0d2,
    sunIntensity: 2.7,
    sunPos: [95, 130, 60],
    hemiSky: 0xd9ecff,
    hemiGround: 0x4a5638,
    hemiIntensity: 1.1,
    ambient: 0.16,
    exposure: 1.12,
    sunSprite: 0xfff3cc,
    sunScale: 90,
  },
  golden: {
    top: 0x3c6fae,
    horizon: 0xffc48b,
    ground: 0x5b5f4a,
    fog: 0xd7a780,
    fogNear: 48,
    fogFar: 170,
    sun: 0xffcf96,
    sunIntensity: 2.4,
    sunPos: [120, 46, 96],
    hemiSky: 0xffd7b0,
    hemiGround: 0x3e4438,
    hemiIntensity: 0.85,
    ambient: 0.2,
    exposure: 1.14,
    sunSprite: 0xffd08a,
    sunScale: 130,
  },
  dusk: {
    top: 0x282a52,
    horizon: 0xc47f74,
    ground: 0x373247,
    fog: 0x6e5a78,
    fogNear: 40,
    fogFar: 155,
    sun: 0xffb077,
    sunIntensity: 1.9,
    sunPos: [120, 50, 90],
    hemiSky: 0x9aa0d8,
    hemiGround: 0x33293a,
    hemiIntensity: 0.8,
    ambient: 0.2,
    exposure: 1.06,
    sunSprite: 0xffb47a,
    sunScale: 140,
  },
};

function setTheme(name) {
  const t = THEMES[name] ?? THEMES.noon;
  skyUniforms.topColor.value.setHex(t.top);
  skyUniforms.horizonColor.value.setHex(t.horizon);
  skyUniforms.groundColor.value.setHex(t.ground);
  skyUniforms.sunColor.value.setHex(t.sun);
  fog.color.setHex(t.fog);
  fog.near = t.fogNear;
  fog.far = t.fogFar;
  sun.color.setHex(t.sun);
  sun.intensity = t.sunIntensity;
  sun.position.set(t.sunPos[0], t.sunPos[1], t.sunPos[2]);
  sun.target.position.set(48, 8, 48);
  hemi.color.setHex(t.hemiSky);
  hemi.groundColor.setHex(t.hemiGround);
  hemi.intensity = t.hemiIntensity;
  ambient.intensity = t.ambient;
  renderer.toneMappingExposure = t.exposure;
  sunSprite.material.color.setHex(t.sunSprite);
  sunSprite.scale.set(t.sunScale, t.sunScale, 1);
  const dir = new THREE.Vector3(...t.sunPos).normalize();
  skyUniforms.sunDir.value.copy(dir);
  sunSprite.position.copy(dir).multiplyScalar(280);
}

function spawnPoint() {
  return {
    x: SPAWN.x + 0.5,
    y: world.surfaceY(SPAWN.x, SPAWN.z) + 1.05,
    z: SPAWN.z + 0.5,
    yaw: 0,
    pitch: -0.06,
  };
}

function disposeGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.geometry?.dispose?.();
    if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose?.());
    else child.material?.dispose?.();
    if (child.isSprite) child.material?.map?.dispose?.();
  }
}

function clearChunks() {
  for (const key of [...chunkMeshes.keys()]) {
    const parts = chunkMeshes.get(key);
    for (const mesh of parts) {
      mesh.geometry.dispose();
      chunkGroup.remove(mesh);
    }
    chunkMeshes.delete(key);
  }
}

function rebuildChunk(cx, cz) {
  const key = `${cx},${cz}`;
  const old = chunkMeshes.get(key);
  if (old) {
    for (const mesh of old) {
      mesh.geometry.dispose();
      chunkGroup.remove(mesh);
    }
  }
  const data = meshChunk(world, cx, cz);
  const made = [];
  const add = (part, material, cast, receive) => {
    if (!data[part]) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data[part].positions), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(data[part].normals), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data[part].uvs), 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(data[part].colors), 3));
    geo.setIndex(data[part].indices);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    chunkGroup.add(mesh);
    made.push(mesh);
  };
  add('solid', solidMat, true, true);
  add('glow', glowMat, false, true);
  add('water', waterMat, false, true);
  chunkMeshes.set(key, made);
}

function rebuildAllChunks() {
  for (let cx = 0; cx < WORLD_W / CHUNK; cx++) {
    for (let cz = 0; cz < WORLD_D / CHUNK; cz++) rebuildChunk(cx, cz);
  }
}

function flushDirty(max = 99) {
  let n = 0;
  for (const key of [...world.dirty]) {
    if (n >= max) break;
    world.dirty.delete(key);
    const [cx, cz] = key.split(',').map(Number);
    rebuildChunk(cx, cz);
    n++;
  }
}

// ------------------------------------------------------------------ visuals

const glowSprites = [];
let heartSprite = null;
let heartLight = null;
let beaconVisuals = new Map();

function addGlowSprite(x, y, z, color, scale, opacity = 0.55) {
  const mat = new THREE.SpriteMaterial({
    map: glowTex,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(x, y, z);
  sprite.scale.set(scale, scale, 1);
  fxGroup.add(sprite);
  return sprite;
}

function buildWorldFx() {
  disposeGroup(fxGroup);
  glowSprites.length = 0;
  heartSprite = null;
  heartLight = null;

  for (const rift of sim.rifts) {
    const y = world.heightAt(rift.x, rift.z) + 2.2;
    const sprite = addGlowSprite(rift.x + 0.5, y, rift.z + 0.5, 0xb43cf0, 13, 0.6);
    sprite.userData.rift = rift;
    glowSprites.push(sprite);
    const light = new THREE.PointLight(0xbb4cff, 34, 30, 2);
    light.position.set(rift.x + 0.5, y + 1, rift.z + 0.5);
    light.userData.rift = rift;
    fxGroup.add(light);
  }

  const heart = world.heart;
  heartSprite = addGlowSprite(heart.x + 0.5, heart.y + 0.6, heart.z + 0.5, 0xffd987, 7, 0.5);
  heartLight = new THREE.PointLight(0xffcf7a, 24, 20, 2);
  heartLight.position.set(heart.x + 0.5, heart.y + 1, heart.z + 0.5);
  fxGroup.add(heartLight);

  // Lantern halos, scanned from the generated world.
  let lanterns = 0;
  for (let y = 0; y < world.h && lanterns < 40; y++) {
    for (let z = 0; z < world.d && lanterns < 40; z++) {
      for (let x = 0; x < world.w && lanterns < 40; x++) {
        if (world.get(x, y, z) === BLOCK.lantern.id) {
          addGlowSprite(x + 0.5, y + 0.55, z + 0.5, 0xffa94f, 2.6, 0.6);
          lanterns++;
        }
      }
    }
  }
}

function syncBeacons() {
  const seen = new Set();
  for (const beacon of sim.beacons) {
    const key = `${beacon.x},${beacon.y},${beacon.z}`;
    seen.add(key);
    if (!beaconVisuals.has(key)) {
      const group = new THREE.Group();
      group.position.set(beacon.x + 0.5, beacon.y + 0.5, beacon.z + 0.5);
      const domeMat = new THREE.MeshBasicMaterial({
        color: 0x86ffe0,
        transparent: true,
        opacity: 0.17,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(beacon.radius, 32, 18), domeMat);
      group.add(dome);
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0xffd98a,
        transparent: true,
        opacity: 0.07,
        side: THREE.BackSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      group.add(new THREE.Mesh(new THREE.SphereGeometry(beacon.radius * 0.94, 24, 14), innerMat));
      const wireMat = new THREE.MeshBasicMaterial({ color: 0xd4fff7, wireframe: true, transparent: true, opacity: 0.08, depthWrite: false, toneMapped: false });
      group.add(new THREE.Mesh(new THREE.SphereGeometry(beacon.radius * 0.995, 18, 10), wireMat));
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xffe6a2,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.8, 20, 12, 1, true), beamMat);
      beam.position.y = 11;
      group.add(beam);
      for (const yScale of [0.08, 1.4, 2.8]) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(beacon.radius * Math.sqrt(Math.max(0.02, 1 - (yScale / 9) ** 2)), 0.025, 4, 48),
          new THREE.MeshBasicMaterial({ color: 0xeafff8, transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = yScale;
        group.add(ring);
      }
      const light = new THREE.PointLight(0x8ff5de, 9, 20, 2);
      light.position.y = 2;
      group.add(light);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTex, color: 0xbffff2, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })
      );
      halo.scale.set(2.4, 2.4, 1);
      halo.position.y = 1;
      group.add(halo);
      beaconGroup.add(group);
      beaconVisuals.set(key, group);
    }
  }
  for (const [key, group] of [...beaconVisuals.entries()]) {
    if (seen.has(key)) continue;
    beaconGroup.remove(group);
    disposeGroup(group);
    group.parent?.remove(group);
    beaconVisuals.delete(key);
  }
}

// ------------------------------------------------------------------- clouds

const cloudMat = new THREE.MeshBasicMaterial({ color: 0xfbfdff, transparent: true, opacity: 0.78, depthWrite: false });
function buildClouds() {
  disposeGroup(cloudGroup);
  const rand = (() => {
    let s = 42;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  })();
  for (let i = 0; i < 26; i++) {
    const group = new THREE.Group();
    const pieces = 2 + ((rand() * 3) | 0);
    for (let p = 0; p < pieces; p++) {
      const w = 5 + rand() * 10;
      const d = 4 + rand() * 7;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4 + rand() * 1.6, d), cloudMat);
      mesh.position.set((rand() - 0.5) * w * 0.9, (rand() - 0.5) * 1.2, (rand() - 0.5) * d);
      group.add(mesh);
    }
    group.position.set(-40 + rand() * 200, 57 + rand() * 17, -30 + rand() * 180);
    group.userData.speed = 0.35 + rand() * 0.45;
    cloudGroup.add(group);
  }
}
buildClouds();

// --------------------------------------------------------------- viewmodel

const viewmodel = new THREE.Group();
const vmHandle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.62, 0.05), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.85, metalness: 0.05 }));
const vmHead = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.075, 0.08), new THREE.MeshStandardMaterial({ color: 0x7c8790, roughness: 0.42, metalness: 0.5 }));
const vmTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.065, 0.07), new THREE.MeshStandardMaterial({ color: 0x8b969f, roughness: 0.38, metalness: 0.55 }));
const vmTipBack = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.07), new THREE.MeshStandardMaterial({ color: 0x7a848d, roughness: 0.4, metalness: 0.5 }));
const vmCrystal = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 0.075), new THREE.MeshBasicMaterial({ color: 0xf5b942, toneMapped: false }));
vmHandle.position.set(0, 0.2, 0);
vmHandle.rotation.z = 0.22;
vmHead.position.set(0.05, 0.51, 0);
vmHead.rotation.z = -0.18;
vmTip.position.set(0.19, 0.46, 0);
vmTip.rotation.z = -0.85;
vmTipBack.position.set(-0.1, 0.53, 0);
vmTipBack.rotation.z = 0.75;
vmCrystal.position.set(0.05, 0.51, 0.045);
viewmodel.add(vmHandle, vmHead, vmTip, vmTipBack, vmCrystal);
viewmodel.scale.setScalar(0.58);
viewmodel.position.set(0.5, -0.46, -0.98);
viewmodel.rotation.set(0.24, -0.55, 0.26);
viewmodel.renderOrder = 999;
for (const mesh of [vmHandle, vmHead, vmTip, vmTipBack, vmCrystal]) {
  mesh.material.depthTest = false;
  mesh.renderOrder = 999;
}
camera.add(viewmodel);
scene.add(camera);
const headLight = new THREE.PointLight(0xffe9c4, 1.8, 3.5, 2);
headLight.position.set(0.1, -0.1, -0.2);
camera.add(headLight);

// ------------------------------------------------------- selection overlay

const selection = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006)),
  new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false })
);
selection.visible = false;
scene.add(selection);

// A transparent crack shell laid over the block being mined, so progress reads at a glance as
// real damage rather than only a colour change on the selection wireframe.
function crackTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 64, 64);
  ctx.lineCap = 'round';
  const branches = [
    [[4, 12], [16, 17], [22, 25], [19, 35]],
    [[57, 7], [46, 14], [40, 21], [43, 29]],
    [[8, 51], [21, 46], [29, 49], [34, 57]],
    [[36, 4], [34, 13], [37, 19], [33, 27]],
    [[44, 58], [40, 47], [43, 40], [38, 33]],
    [[19, 35], [27, 34], [33, 27]],
  ];
  ctx.strokeStyle = 'rgba(20, 13, 8, 0.92)';
  ctx.lineWidth = 1.7;
  for (const path of branches) {
    ctx.beginPath();
    ctx.moveTo(path[0][0], path[0][1]);
    for (const [x, y] of path.slice(1)) ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 198, 108, 0.9)';
  ctx.lineWidth = 0.55;
  for (const path of branches) {
    ctx.beginPath();
    ctx.moveTo(path[0][0] + 0.7, path[0][1] + 0.7);
    for (const [x, y] of path.slice(1)) ctx.lineTo(x + 0.7, y + 0.7);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}
const miningCrack = new THREE.Mesh(
  new THREE.BoxGeometry(1.008, 1.008, 1.008),
  new THREE.MeshBasicMaterial({
    map: crackTexture(),
    transparent: true,
    opacity: 0,
    alphaTest: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    toneMapped: false,
  })
);
miningCrack.visible = false;
miningCrack.renderOrder = 3;
scene.add(miningCrack);

// --------------------------------------------------------------- interaction

function toast(message) {
  hud.toast(message);
}

function blockColor(id) {
  return BLOCKS[id]?.color ?? 0xffffff;
}

function breakBlock(x, y, z, id) {
  const block = BLOCKS[id];
  if (!block || block.sacred) {
    toast('The Sanctuary Heart cannot be broken.');
    return;
  }
  if (block.beacon) sim.removeBeacon(x, y, z);
  world.set(x, y, z, 0);
  if (isBlight(id)) {
    sim.scrub(x, y, z);
    stats.mined++;
    audio.breakBlock('stone');
    debris.spawn(x + 0.5, y + 0.5, z + 0.5, 0xc866ff, 10, { spread: 2.2, up: 2.6, life: 0.7 });
    sparks.spawn(x + 0.5, y + 0.6, z + 0.5, 0xffb6ff, 4, { spread: 1, up: 2.4, life: 1 });
  } else {
    inventory.add(id, 1);
    stats.mined++;
    audio.breakBlock(block.key);
    debris.spawn(x + 0.5, y + 0.5, z + 0.5, blockColor(id), 12, { spread: 2.4, up: 2.8, life: 0.8 });
  }
  if (id === BLOCK.crystal.id) {
    sparks.spawn(x + 0.5, y + 0.6, z + 0.5, 0xffd66e, 6, { spread: 1.2, up: 2, life: 0.9 });
  }
}

function placeAt(x, y, z) {
  const id = inventory.selectedId;
  if (!inventory.take(id, 1)) {
    toast(`Out of ${BLOCKS[id].name} — mine more blocks.`);
    audio.click();
    return false;
  }
  world.set(x, y, z, id);
  inventory.add(id, 0);
  stats.placed++;
  audio.placeBlock();
  debris.spawn(x + 0.5, y + 0.6, z + 0.5, blockColor(id), 8, { spread: 1.6, up: 1.8, life: 0.55 });
  if (id === BLOCK.beacon.id) {
    sim.registerBeacon(x, y, z);
    audio.purify();
    toast('Purifier Beacon raised — its dome heals the blight.');
    sparks.spawn(x + 0.5, y + 1, z + 0.5, 0x9fffe8, 22, { spread: 3, up: 4, life: 1.4 });
  } else if (id === BLOCK.ward.id) {
    toast('Ward Stone placed — the blight cannot cross it.');
  }
  return true;
}

const playerActions = {
  blockTime: (id) => {
    const h = BLOCKS[id]?.hardness;
    return Number.isFinite(h) ? Math.max(0.22, h) : 0.5;
  },
  breakBlock: (x, y, z, id) => breakBlock(x, y, z, id),
  placeBlock: (x, y, z) => placeAt(x, y, z),
  crack: (progress, target) => {
    if (!target || progress <= 0) {
      selection.material.color.setHex(0xffffff);
      selection.material.opacity = 0.92;
      miningCrack.visible = false;
      return;
    }
    selection.material.color.setHex(0xffffff);
    selection.material.opacity = 0.9 + Math.sin(progress * 20) * 0.08;
    miningCrack.visible = true;
    miningCrack.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
    miningCrack.material.opacity = 0.35 + Math.min(1, progress) * 0.55;
  },
  onJump: () => audio.jump(),
  onLand: (force) => audio.land(force),
};

function newGameState(seed) {
  audio.setHum(false);
  for (const key of [...beaconVisuals.keys()]) {
    const group = beaconVisuals.get(key);
    beaconGroup.remove(group);
    disposeGroup(group);
    beaconVisuals.delete(key);
  }
  debris.clear();
  sparks.clear();
  miningCrack.visible = false;
  defeatedRifts = new Set();
  clearChunks();
  world = new VoxelWorld(seed);
  sim = new BlightSimulation(world, blightCallbacks, seed + 7);
  inventory = new Inventory();
  player = new PlayerController(camera, world, playerActions);
  player.reset(spawnPoint());
  health = 100;
  stats = { mined: 0, placed: 0, time: 0 };
  elapsed = 0;
  lastDamageAt = -99;
  rebuildAllChunks();
  buildWorldFx();
  syncBeacons();
  world.dirty.clear();
}

const blightCallbacks = {
  onCorrupt: (x, y, z) => {
    if (Math.random() < 0.1) sparks.spawn(x + 0.5, y + 0.9, z + 0.5, 0xc45bff, 1, { spread: 0.5, up: 1.4, life: 1.2 });
  },
  onPurify: (x, y, z) => {
    if (Math.random() < 0.16) sparks.spawn(x + 0.5, y + 0.6, z + 0.5, 0xffe6a8, 1, { spread: 0.6, up: 1.8, life: 1 });
  },
  onDomeSpark: (x, y, z) => {
    if (Math.random() < 0.3) sparks.spawn(x, y, z, 0x9fffe8, 1, { spread: 0.8, up: 1.6, life: 1.2 });
  },
  onRiftHit: (rift) => {
    if (Math.random() < 0.4) sparks.spawn(rift.x + 0.5, rift.y + 2.4, rift.z + 0.5, 0xff9bf0, 2, { spread: 2, up: 2, life: 0.8 });
  },
  onRiftCleared: (rift) => {
    if (gameState !== 'playing') return;
    stats.time = elapsed;
    audio.riftClear();
    defeatedRifts.add(rift.id);
    toast(`Rift ${['I', 'II', 'III'][rift.id]} purified — the land returns.`, 3200);
    for (let i = 0; i < 70; i++) {
      sparks.spawn(rift.x + 0.5, rift.y + 1 + Math.random() * 4, rift.z + 0.5, i % 3 ? 0x9fffe8 : 0xffe6a8, 1, { spread: 6, up: 5, life: 2 });
    }
    if (sim.riftsRemaining === 0) setTimeout(() => winGame(), 900);
  },
  onPlayerDamage: (amount) => damage(amount),
  onHeartLost: () => endGame('The blight reached the Sanctuary Heart.', 'heart'),
  onCollapsed: () => endGame('The blight reached 100%. The valley is lost.', 'collapse'),
};

function damage(amount) {
  if (gameState !== 'playing') return;
  health = Math.max(0, health - amount);
  lastDamageAt = elapsed;
  audio.hurt();
  hud.flashDamage();
  if (health <= 0) endGame('The blight consumed you. Vitality reached zero.', 'health');
}

function currentScore() {
  return Math.max(0, Math.round(stats.mined * 5 + stats.placed * 8 + sim.purified * 2 + sim.riftsCleared * 800 + elapsed * 2));
}

function statsSnapshot() {
  return {
    score: currentScore(),
    mined: stats.mined,
    placed: stats.placed,
    purified: sim.purified,
    riftsCleared: sim.riftsCleared,
    time: elapsed,
    health,
  };
}

function endGame(reason, kind = 'health') {
  if (gameState === 'gameover' || gameState === 'victory') return;
  gameState = 'gameover';
  player.enabled = false;
  player.mouse.left = false;
  player.mouse.right = false;
  document.exitPointerLock?.();
  audio.lose();
  audio.setHum(false);
  if (kind === 'collapse') {
    for (let i = 0; i < 50; i++) sparks.spawn(world.heart.x + Math.random() * 8 - 4, world.heart.y + Math.random() * 6, world.heart.z + Math.random() * 8 - 4, 0xc45bff, 1, { spread: 2, up: 2, life: 2 });
  }
  hud.showGameOver(statsSnapshot(), reason);
}

function winGame() {
  if (gameState !== 'playing') return;
  gameState = 'victory';
  player.enabled = false;
  player.mouse.left = false;
  document.exitPointerLock?.();
  audio.win();
  audio.setHum(false);
  hud.showVictory(statsSnapshot());
}

// --------------------------------------------------------------- game start

function startGame() {
  audio.ensure();
  audio.click();
  camera.fov = 74;
  camera.updateProjectionMatrix();
  gameState = 'playing';
  hud.startGame();
  player.enabled = true;
  player.frozen = false;
  player.reset(spawnPoint());
  setTheme('noon');
  hud.toast('Mine Sun-Crystal ore. Press C to craft a Ward Stone, then a Purifier Beacon.', 4200);
  canvas.requestPointerLock?.();
}

let locked = false;
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  document.getElementById('interact-hint')?.classList.toggle('hidden', locked || gameState !== 'playing' || STAGED);
  if (!locked && gameState === 'playing') {
    player.mouse.left = false;
    player.mouse.right = false;
  }
});

function restartGame() {
  audio.ensure();
  hud.startGame();
  newGameState(SEED);
  setTheme('noon');
  gameState = 'playing';
  player.enabled = true;
  player.frozen = false;
  hud.toast('The valley is reborn. Three rifts remain.', 2600);
  canvas.requestPointerLock?.();
  elapsed = 0;
}

// ------------------------------------------------------------------- input

window.addEventListener('keydown', (event) => {
  if (event.code === 'Tab') event.preventDefault();
  player.keys[event.code] = true;
  if (STAGED) return;
  if (event.repeat) return;
  if (/^Digit[1-9]$/.test(event.code)) {
    inventory.select(Number(event.code.slice(5)) - 1);
    audio.click();
  }
  if (event.code === 'KeyC' && gameState === 'playing') {
    const result = quickCraft(inventory);
    hud.toast(result.message);
    if (result.ok) audio.craft();
    else audio.click();
  }
  if (event.code === 'KeyM') {
    audio.setMuted(!audio.muted);
    hud.toast(audio.muted ? 'Sound muted' : 'Sound on', 1200);
  }
  if (event.code === 'KeyR' && (gameState === 'gameover' || gameState === 'victory')) {
    restartGame();
  }
});
window.addEventListener('keyup', (event) => {
  player.keys[event.code] = false;
});

canvas.addEventListener('mousedown', (event) => {
  if (STAGED) return;
  if (gameState !== 'playing') return;
  if (!locked) {
    canvas.requestPointerLock?.();
    return;
  }
  audio.ensure();
  if (event.button === 0) player.mouse.left = true;
  if (event.button === 2) player.mouse.right = true;
});
window.addEventListener('mouseup', (event) => {
  if (event.button === 0) player.mouse.left = false;
  if (event.button === 2) player.mouse.right = false;
});
window.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('mousemove', (event) => {
  if (locked && gameState === 'playing') player.addLook(event.movementX, event.movementY);
});
window.addEventListener(
  'wheel',
  (event) => {
    if (STAGED || gameState !== 'playing') return;
    inventory.cycle(event.deltaY > 0 ? 1 : -1);
    audio.click();
  },
  { passive: true }
);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --------------------------------------------------------------------- HUD

function updateHud() {
  let nearRift = false;
  for (const rift of sim.rifts) {
    if (rift.cleared) continue;
    if (Math.hypot(rift.x - player.pos.x, rift.z - player.pos.z) < 8) nearRift = true;
  }
  hud.update({
    score: currentScore(),
    health,
    corruption: sim.corruptionPercent,
    rifts: sim.rifts,
    mined: stats.mined,
    placed: stats.placed,
    counts: inventory.counts,
    selected: inventory.selected,
    beacons: sim.beacons.length,
    heartLost: sim.heartLost,
    nearRift,
  });
}

// ------------------------------------------------------------------- stages

function stageFrame() {
  const px = 50;
  const pz = 90.5;
  const ground = world.surfaceY(50, 90);
  player.reset({ x: px, y: ground + 1.05, z: pz, yaw: 0, pitch: -0.16 });
  player.enabled = false;
  player.frozen = true;
  player.bobEnabled = false;
  player.applyCamera(0.016);

  // Open the crest around the camera so no briarwood canopy shades the hero view. Clearing from the
  // terrain height upward removes the whole tree, trunks included.
  for (let x = 34; x <= 68; x++) {
    for (let z = 76; z <= 96; z++) {
      const gy = world.heightAt(x, z);
      for (let y = gy + 1; y < gy + 18; y++) world.set(x, y, z, 0);
    }
  }

  // A sunlit riftstone outcrop on the ridge edge gives the pickaxe a real target. Its chips fly
  // up into frame while the valley, river and blight fill the vista behind it.
  const bx = 51;
  const bz = 84;
  const bh = world.heightAt(bx, bz);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (Math.abs(dx) + Math.abs(dz) === 2) continue;
      world.set(bx + dx, bh + 1, bz + dz, (dx + dz) % 2 === 0 ? BLOCK.stone.id : BLOCK.cobble.id);
    }
  }
  world.set(bx, bh + 2, bz, BLOCK.stone.id);
  world.set(bx + 1, bh + 2, bz, BLOCK.cobble.id);
  world.set(bx, bh + 3, bz, BLOCK.crystal.id);
  world.set(bx + 1, bh + 3, bz, BLOCK.cobble.id);
  world.dirty.clear();
  rebuildAllChunks();

  sim.forceCorruptArea(69, 63, 11, 0.95);
  sim.forceCorruptArea(60, 76, 6, 0.9);
  sim.forceCorruptArea(76, 48, 7, 0.85);
  // A living blight tendril on the near ridge: a real corrupted column with its own glow, so the
  // violet growth has a visible source on the sunlit ridge.
  const tx = 64;
  const tz = 73;
  const ty = world.surfaceY(tx, tz);
  for (let i = 1; i <= 9; i++) {
    world.set(tx, ty + i, tz, BLOCK.stone.id);
    sim.corrupt(tx, ty + i, tz);
    if (i % 3 === 0) {
      world.set(tx + 1, ty + i, tz, BLOCK.stone.id);
      sim.corrupt(tx + 1, ty + i, tz);
      world.set(tx, ty + i, tz + 1, BLOCK.stone.id);
      sim.corrupt(tx, ty + i, tz + 1);
    }
  }
  addGlowSprite(tx + 0.5, ty + 10, tz + 0.5, 0xb43cf0, 10, 0.55);
  addGlowSprite(69, 30, 63, 0xb43cf0, 13, 0.4);
  addGlowSprite(74, 27, 58, 0xa63cf0, 9, 0.35);
  const tendrilLight = new THREE.PointLight(0xbb4cff, 30, 26, 2);
  tendrilLight.position.set(tx + 0.5, ty + 8, tz + 0.5);
  fxGroup.add(tendrilLight);
  const frontBlightLight = new THREE.PointLight(0xaa44ff, 22, 24, 2);
  frontBlightLight.position.set(69, 28, 63);
  fxGroup.add(frontBlightLight);
  flushDirty(99);

  stats.mined = 148;
  stats.placed = 64;
  elapsed = 171;
  // Aim at the ore, then use the actual centre-screen ray so the crosshair, selection box and
  // mining crack all land on the same block even if the rounded terrain shifts the boulder.
  const aim = new THREE.Vector3(bx + 0.5, bh + 3.5, bz + 0.5);
  const aimDir = aim.clone().sub(camera.position).normalize();
  player.yaw = Math.atan2(-aimDir.x, -aimDir.z);
  player.pitch = Math.asin(aimDir.y);
  player.applyCamera(0.016);
  let hit = player.raycast(24);
  const nearOutcrop = hit && Math.abs(hit.x - bx) <= 3 && Math.abs(hit.z - bz) <= 3 && Math.abs(hit.y - (bh + 3)) <= 2;
  if (nearOutcrop && hit.id !== BLOCK.crystal.id) {
    world.set(hit.x, hit.y, hit.z, BLOCK.crystal.id);
    hit = { ...hit, id: BLOCK.crystal.id };
    flushDirty(99);
  }
  player.target = nearOutcrop ? hit : { x: bx, y: bh + 3, z: bz, id: BLOCK.crystal.id, normal: [0, 1, 0] };
  const t = player.target;
  addGlowSprite(t.x + 0.5, t.y + 0.55, t.z + 0.62, 0xffc84f, 2.4, 0.46);
  const oreLight = new THREE.PointLight(0xffcf7a, 9, 6, 2);
  oreLight.position.set(t.x + 0.5, t.y + 0.8, t.z + 0.5);
  fxGroup.add(oreLight);
  player.swingTime = 0.2;
  playerActions.crack(0.58, t);
  for (let i = 0; i < 26; i++) {
    debris.spawn(t.x + 0.2 + Math.random() * 0.6, t.y + 0.4 + Math.random() * 0.8, t.z + 0.2 + Math.random() * 0.6, i % 3 ? 0xffb21f : 0x3dffd1, 1, { spread: 2.6, up: 4.6, life: 2.8 });
    sparks.spawn(t.x + 0.2 + Math.random() * 0.6, t.y + 0.3 + Math.random() * 1, t.z + 0.2 + Math.random() * 0.6, 0xffd04a, 1, { spread: 1.5, up: 3.6, life: 2.4 });
  }
  hud.startGame();
  setTheme('noon');

  stagedFx = (dt, t) => {
    if (Math.random() < 0.9) {
      const p = player.target;
      debris.spawn(p.x + 0.2 + Math.random() * 0.6, p.y + 0.85, p.z + 0.2 + Math.random() * 0.6, Math.random() > 0.45 ? 0xffd166 : 0x9fffe8, 2, { spread: 1.8, up: 3, life: 1.6 });
      sparks.spawn(p.x + 0.2 + Math.random() * 0.6, p.y + 0.9, p.z + 0.2 + Math.random() * 0.6, 0xffe6a8, 1, { spread: 1, up: 2.2, life: 1.4 });
      player.swingTime = 0.18;
    }
    // Keep the hero frame alive with drifting blight spores.
    if (Math.random() < 0.5) {
      sparks.spawn(69 + Math.random() * 8, 24 + Math.random() * 8, 60 + Math.random() * 14, 0xd06bff, 1, { spread: 1, up: 1, life: 2.4 });
    }
  };
}

function buildOutpost(cx, cz) {
  const h = world.heightAt(cx, cz);
  const set = (x, y, z, id) => world.set(x, y, z, id);
  const cobble = BLOCK.cobble.id;
  const plank = BLOCK.planks.id;
  const log = BLOCK.log.id;
  const stone = BLOCK.stone.id;
  const lantern = BLOCK.lantern.id;
  const ward = BLOCK.ward.id;

  // Clear a building site and lay a stone courtyard on a filled terrace.
  for (let dx = -6; dx <= 6; dx++) {
    for (let dz = -6; dz <= 6; dz++) {
      const x = cx + dx;
      const z = cz + dz;
      const top = Math.abs(dx) === 6 || Math.abs(dz) === 6 ? cobble : Math.abs(dx) < 4 && Math.abs(dz) < 4 ? stone : cobble;
      set(x, h, z, top);
      const gy = world.heightAt(x, z);
      for (let y = gy; y < h; y++) set(x, y, z, stone);
      for (let y = 1; y <= 14; y++) set(x, h + y, z, 0);
    }
  }

  // Cabin: plank walls with log corner posts, a door and warm windows.
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -2; dz <= 3; dz++) {
      const edgeX = Math.abs(dx) === 3;
      const edgeZ = dz === -2 || dz === 3;
      if (!edgeX && !edgeZ) continue;
      for (let y = 1; y <= 3; y++) {
        const corner = edgeX && edgeZ;
        set(cx + dx, h + y, cz + dz, corner || y === 1 ? log : plank);
      }
    }
  }
  // Door on the south face.
  set(cx, h + 1, cz + 3, 0);
  set(cx, h + 2, cz + 3, 0);
  set(cx, h + 3, cz + 3, log);
  // Windows with lantern light inside.
  for (const [dx, dz] of [[-2, 3], [2, 3], [-3, 0], [3, 0]]) {
    set(cx + dx, h + 2, cz + dz, 0);
    set(cx + dx, h + 1, cz + dz, lantern);
  }
  // Stepped log roof.
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -3; dz <= 4; dz++) set(cx + dx, h + 4, cz + dz, log);
  }
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -2; dz <= 3; dz++) set(cx + dx, h + 5, cz + dz, plank);
  }
  for (let dx = -1; dx <= 1; dx++) set(cx + dx, h + 6, cz + 1, plank);

  // Watchtower on the west flank, the silhouette against the blight.
  for (let dx = -6; dx <= -4; dx++) {
    for (let dz = -3; dz <= 1; dz++) {
      const edge = dx === -6 || dx === -4 || dz === -3 || dz === 1;
      if (!edge) continue;
      for (let y = 1; y <= 5; y++) {
        const corner = (dx === -6 || dx === -4) && (dz === -3 || dz === 1);
        set(cx + dx, h + y, cz + dz, corner || y === 5 ? log : y === 1 ? cobble : plank);
      }
    }
  }
  for (let dx = -6; dx <= -3; dx++) {
    for (let dz = -4; dz <= 2; dz++) set(cx + dx, h + 6, cz + dz, log);
  }
  for (const [dx, dz] of [[-6, -3], [-4, 1], [-6, 1], [-4, -3]]) set(cx + dx, h + 7, cz + dz, cobble);
  set(cx - 5, h + 3, cz + 1, lantern);

  // Beacon on a rune plinth at the south-west corner, raised clear of the courtyard.
  const bx = cx + 5;
  const bz = cz + 4;
  set(bx, h, bz, cobble);
  set(bx, h + 1, bz, ward);
  set(bx, h + 2, bz, BLOCK.beacon.id);
  sim.registerBeacon(bx, h + 2, bz);
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    set(bx + dx, h, bz + dz, ward);
    set(bx + dx, h + 1, bz + dz, ward);
  }
  addGlowSprite(bx + 0.5, h + 3.4, bz + 0.5, 0xaafff0, 3, 0.4);

  // Torch standards framing the approach.
  for (const [dx, dz] of [[-4, 5], [4, 5], [-5, 4]]) {
    for (let y = 1; y <= 3; y++) set(cx + dx, h + y, cz + dz, log);
    set(cx + dx, h + 4, cz + dz, lantern);
    addGlowSprite(cx + dx + 0.5, h + 4.5, cz + dz + 0.5, 0xffa94f, 3.2, 0.6);
  }
  for (const [dx, dz] of [[-2, 3], [2, 3]]) addGlowSprite(cx + dx + 0.5, h + 1.6, cz + dz + 0.5, 0xffa94f, 2.2, 0.45);
  const campLight = new THREE.PointLight(0xffa65a, 12, 14, 2);
  campLight.position.set(cx, h + 4, cz + 6);
  fxGroup.add(campLight);

  // Stair up to the courtyard from the south.
  for (let i = 0; i < 3; i++) {
    for (let dx = -1; dx <= 1; dx++) set(cx + dx, h + i, cz + 7 + (2 - i), cobble);
  }

  // A blight front rolling in from the rift in the south-east, already bitten back by the dome.
  sim.forceCorruptArea(cx + 10, cz + 12, 7, 1);
  sim.forceCorruptArea(cx + 12, cz + 6, 6, 1);
  sim.forceCorruptArea(cx + 7, cz + 17, 5, 1);
  return { h, bx, bz };
}

function stageFortress() {
  setTheme('dusk');
  const cx = 62;
  const cz = 48;
  const { h } = buildOutpost(cx, cz);
  // Open the approach to the camera so the outpost reads as a whole.
  for (let x = cx - 20; x <= cx; x++) {
    for (let z = cz + 4; z <= cz + 22; z++) {
      const gy = world.heightAt(x, z);
      for (let y = gy + 1; y < gy + 16; y++) world.set(x, y, z, 0);
    }
  }
  // The dome works while we set the shot, leaving a healed green crescent inside the corrupted front.
  sim.forceCorruptArea(cx + 9, cz + 13, 8, 1);
  sim.forceCorruptArea(cx + 14, cz + 7, 7, 1);
  sim.advance(5.2);
  // The run is already underway: Rift I is purified while the outpost holds the eastern front.
  sim.clearRift(sim.rifts[0]);
  flushDirty(99);

  const eye = new THREE.Vector3(cx - 14, h + 4.4, cz + 18.5);
  const look = new THREE.Vector3(cx - 1, h + 2.2, cz + 1);
  const dir = look.clone().sub(eye).normalize();
  camera.fov = 66;
  camera.updateProjectionMatrix();
  player.reset({ x: eye.x, y: eye.y - 1.62, z: eye.z, yaw: Math.atan2(-dir.x, -dir.z), pitch: Math.asin(dir.y) });
  player.enabled = false;
  player.frozen = true;
  player.bobEnabled = false;
  player.applyCamera(0.016);
  player.target = { x: cx - 4, y: h + 3, z: cz + 8, id: BLOCK.cobble.id, normal: [1, 0, 0] };

  stats.mined = 312;
  stats.placed = 196;
  elapsed = 286;
  // A later-run backpack, deliberately different from the cover frame: more stone, fewer leaves,
  // and a crafted Purifier Beacon selected for the next push.
  inventory.counts[BLOCK.grass.id] = 37;
  inventory.counts[BLOCK.stone.id] = 34;
  inventory.counts[BLOCK.cobble.id] = 27;
  inventory.counts[BLOCK.planks.id] = 19;
  inventory.counts[BLOCK.log.id] = 11;
  inventory.counts[BLOCK.leaves.id] = 6;
  inventory.counts[BLOCK.sand.id] = 5;
  inventory.counts[BLOCK.ward.id] = 5;
  inventory.counts[BLOCK.beacon.id] = 2;
  inventory.select(8);
  hud.startGame();
  player.swingTime = 0.15;
  stagedFx = (dt) => {
    if (Math.random() < 0.5) sparks.spawn(cx - 5.5, h + 2 + Math.random() * 5, cz + 5.5, 0x9fffe8, 1, { spread: 1, up: 1.6, life: 1.8 });
    if (Math.random() < 0.35) sparks.spawn(cx - 15 + Math.random() * 4, h + 1 + Math.random() * 3, cz + Math.random() * 8, 0xd06bff, 1, { spread: 1, up: 1.4, life: 2.2 });
    if (Math.random() < 0.3) sparks.spawn(cx - 4 + Math.random() * 8, h + 5.5, cz + 7, 0xffb35c, 1, { spread: 0.5, up: 0.8, life: 1.4 });
  };
}

function stageTitle() {
  setTheme('golden');
  sim.forceCorruptArea(74, 60, 14, 0.9);
  sim.forceCorruptArea(14, 70, 9, 0.85);
  sim.forceCorruptArea(62, 22, 8, 0.8);
  flushDirty(99);
  camera.fov = 60;
  camera.updateProjectionMatrix();
  camera.position.set(35, 43, 92);
  camera.lookAt(52, 18, 40);
  player.enabled = false;
  player.frozen = true;
  hud.showTitle();
  document.getElementById('hud')?.classList.add('hidden');
  stagedFx = (dt) => {
    if (Math.random() < 0.45) sparks.spawn(70 + Math.random() * 10, 22 + Math.random() * 8, 58 + Math.random() * 16, 0xc96bff, 1, { spread: 1, up: 1, life: 2.5 });
  };
}

function stageGameOver() {
  setTheme('dusk');
  renderer.toneMappingExposure = 1.7;
  hemi.intensity = 1.45;
  ambient.intensity = 0.52;
  fog.near = 24;
  fog.far = 120;
  // Spread a real catastrophe: heavy corruption across the valley and a tendril that reaches the
  // Heart's plinth, then let the simulation itself declare the sanctuary lost.
  sim.forceCorruptArea(68, 62, 18, 1);
  sim.forceCorruptArea(58, 76, 11, 1);
  sim.forceCorruptArea(62, 22, 12, 1);
  sim.forceCorruptArea(14, 70, 10, 1);
  sim.forceCorruptArea(48, 64, 12, 1);
  const heart = world.heart;
  for (let dx = -5; dx <= 5; dx++) {
    for (let dz = -5; dz <= 5; dz++) {
      if (Math.hypot(dx, dz) > 5.5) continue;
      const x = heart.x + dx;
      const z = heart.z + dz;
      sim.corrupt(x, world.surfaceY(x, z), z);
    }
  }
  // A violet tendril climbing the plinth to the Heart itself.
  for (let y = heart.y - 4; y <= heart.y; y++) {
    sim.corrupt(heart.x, y, heart.z);
    sim.corrupt(heart.x + 1, y, heart.z);
  }
  flushDirty(99);

  const rift = sim.rifts[1];
  camera.fov = 72;
  camera.updateProjectionMatrix();
  camera.position.set(rift.x - 13, world.heightAt(rift.x, rift.z) + 8.5, rift.z + 17);
  camera.lookAt(rift.x + 1, world.heightAt(rift.x, rift.z) + 3, rift.z - 1);
  player.pos.set(camera.position.x, camera.position.y - 2, camera.position.z);
  player.enabled = false;
  player.frozen = true;

  stats.mined = 431;
  stats.placed = 238;
  elapsed = 352;
  // This was not a fresh start: one rift was already purified and the sanctuary had healed blocks
  // before the second front reached the Heart.
  sim.rifts[0].cleared = true;
  sim.riftsCleared = 1;
  sim.purified = 184;
  health = 0;
  hud.startGame();
  // A visible rift pillar above the card, so the corrupted world reads even around the overlay.
  addGlowSprite(rift.x + 0.5, world.heightAt(rift.x, rift.z) + 13, rift.z + 0.5, 0xb43cf0, 26, 0.55);
  const riftLight = new THREE.PointLight(0xbb4cff, 60, 50, 2);
  riftLight.position.set(rift.x + 0.5, world.heightAt(rift.x, rift.z) + 8, rift.z + 0.5);
  fxGroup.add(riftLight);
  const riftBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 2.2, 30, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xb44cff, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide })
  );
  riftBeam.position.set(rift.x + 0.5, world.heightAt(rift.x, rift.z) + 15, rift.z + 0.5);
  fxGroup.add(riftBeam);
  addGlowSprite(rift.x + 0.5, world.heightAt(rift.x, rift.z) + 27, rift.z + 0.5, 0xcf6bff, 20, 0.3);
  // The real fail path, with the real overlay: one tick later the simulation finds blight beside
  // the Sanctuary Heart and ends the run.
  sim.heartLost = false;
  sim.tick();
  if (gameState !== 'gameover') endGame('The blight reached the Sanctuary Heart.', 'heart');
  hud.hideLoading();
  stagedFx = (dt) => {
    if (Math.random() < 0.6) sparks.spawn(rift.x - 10 + Math.random() * 30, 20 + Math.random() * 8, rift.z + Math.random() * 20, 0xd06bff, 1, { spread: 1, up: 1, life: 2.6 });
  };
}

function applyStage() {
  if (SHOT === 'cover') stageFrame();
  else if (SHOT === 'fortress') stageFortress();
  else if (SHOT === 'title') stageTitle();
  else if (SHOT === 'gameover') stageGameOver();
}

// ---------------------------------------------------------------- animation

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  renderFrames++;

  if (gameState === 'title' && !STAGED) {
    titleTime += dt;
    const angle = -0.55 + Math.sin(titleTime * 0.035) * 0.14;
    const radius = 84;
    camera.fov = 62;
    camera.updateProjectionMatrix();
    camera.position.set(48 + Math.sin(angle) * radius, 44, 48 + Math.cos(angle) * radius);
    camera.lookAt(48, 16, 46);
  } else if (gameState === 'playing') {
    elapsed += dt;
    player.update(dt);
    sim.update(dt, player);
    // Health gently returns when the player has been safe for a while.
    if (elapsed - lastDamageAt > 9 && health > 0 && health < 100) health = Math.min(100, health + dt * 2.4);
    if (sim.riftsRemaining === 0 && gameState === 'playing') winGame();
  } else if (STAGED && player && (SHOT === 'cover' || SHOT === 'fortress')) {
    player.applyCamera(dt);
    if (stagedFx) stagedFx(dt, t);
  } else if (STAGED && stagedFx) {
    stagedFx(dt, t);
  }

  if (gameState === 'playing' || STAGED) {
    flushDirty(STAGED ? 0 : 4);
    audio.setHum(sim.beacons.length > 0 && gameState === 'playing');
  }

  // Selection highlight.
  const showSelection = player?.target && (gameState === 'playing' || SHOT === 'cover' || SHOT === 'fortress');
  selection.visible = !!showSelection;
  if (showSelection) {
    selection.position.set(player.target.x + 0.5, player.target.y + 0.5, player.target.z + 0.5);
  }

  // Viewmodel swing.
  if (player) {
    const swing = player.swingTime > 0 ? Math.sin((1 - player.swingTime / 0.28) * Math.PI) : 0;
    const speed = Math.hypot(player.vel.x, player.vel.z);
    viewmodel.rotation.z = 0.26 + swing * -0.55;
    viewmodel.rotation.x = 0.24 + swing * 0.32;
    viewmodel.position.y = -0.44 + swing * -0.05 + Math.sin(player.walkCycle * 2) * 0.008 * Math.min(1, speed / 4);
    viewmodel.visible = gameState === 'playing' || SHOT === 'cover' || SHOT === 'fortress';
  }

  // Glow pulse and active rift/beacon life.
  const pulse = 0.9 + Math.sin(t * 2.3) * 0.08;
  glowMat.color.setScalar(pulse);
  if (sim) {
    for (const sprite of glowSprites) {
      const rift = sprite.userData.rift;
      if (!rift) continue;
      sprite.visible = !rift.cleared;
      sprite.material.opacity = rift.cleared ? 0 : 0.45 + Math.sin(t * 2.4 + rift.id) * 0.15;
      sprite.scale.setScalar(rift.cleared ? 0 : 12 + Math.sin(t * 2 + rift.id) * 1.4);
    }
    for (const child of fxGroup.children) {
      if (child.isPointLight && child.userData.rift) {
        const rift = child.userData.rift;
        child.visible = !rift.cleared;
        child.intensity = rift.cleared ? 0 : 28 + Math.sin(t * 4 + rift.id * 2) * 9;
      }
    }
    if (heartSprite) {
      heartSprite.position.y = world.heart.y + 0.7 + Math.sin(t * 1.4) * 0.18;
      heartSprite.material.opacity = 0.4 + Math.sin(t * 1.8) * 0.1;
    }
    if (heartLight) heartLight.intensity = 20 + Math.sin(t * 2) * 5;
    syncBeacons();
    for (const group of beaconVisuals.values()) {
      group.children.forEach((child) => {
        if (child.isMesh && child.geometry.type === 'SphereGeometry') {
          child.rotation.y += dt * 0.08;
        }
      });
    }
  }

  // Water shimmer and drifting clouds.
  waterMat.opacity = 0.69 + Math.sin(t * 1.1) * 0.035;
  for (const cloud of cloudGroup.children) {
    cloud.position.x += cloud.userData.speed * dt;
    if (cloud.position.x > 170) cloud.position.x = -60;
  }

  debris.update(dt);
  sparks.update(dt);
  sunSprite.position.copy(skyUniforms.sunDir.value).multiplyScalar(280).add(camera.position);
  sky.position.copy(camera.position);

  if (gameState === 'playing' || gameState === 'title') {
    hudTimer += dt;
    if (hudTimer > 0.1) {
      hudTimer = 0;
      if (gameState === 'playing') updateHud();
    }
  } else if (STAGED && SHOT !== 'title') {
    hudTimer += dt;
    if (hudTimer > 0.1) {
      hudTimer = 0;
      updateHud();
    }
  }

  renderer.render(scene, camera);

  if (STAGED && renderFrames === 8) {
    hud.hideLoading();
    window.__shotReady = true;
  }
}

// --------------------------------------------------------------------- boot

newGameState(SEED);
if (STAGED) {
  applyStage();
  hud.hideLoading();
  if (SHOT === 'title') {
    hud.showTitle();
  } else if (SHOT === 'gameover') {
    // the fail path inside applyStage already raised the end screen
  } else {
    hud.startGame();
  }
  updateHud();
  window.__gameReady = true;
  animate();
} else {
  hud.showTitle();
  hud.hideLoading();
  window.__gameReady = true;
  animate();
}
