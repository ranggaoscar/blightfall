# BLIGHTFALL

[![make.fun competition](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/c/make-minecraft-01)
[![make.fun rank](https://make.fun/badge/make-minecraft-01/ranggaoscar/blightfall/rank.svg)](https://make.fun/c/make-minecraft-01)
[![make.fun reward](https://make.fun/badge/make-minecraft-01/ranggaoscar/blightfall/reward.svg)](https://make.fun/c/make-minecraft-01)

BLIGHTFALL is a browser voxel sandbox with a living-blight twist. Explore a procedural valley, mine
Sun-Crystal, build with the land's blocks, and defend the Sanctuary Heart from three spreading Blight
Rifts. Corruption eats terrain and player builds; craft Ward Stones to hold it back and Purifier
Beacons to heal the land and destroy the rifts.

## Run locally

Requires Node.js 22.18 or newer and a desktop browser.

```bash
node serve.ts
```

Open <http://localhost:8080>. All game files, including the vendored Three.js build, are local; the
game makes no network requests at runtime.

## Controls

- **WASD** move · **Space** jump · **Shift** sprint · **Ctrl** crouch
- **Mouse** look · **LMB** mine · **RMB / E** place
- **1–9 / wheel** select hotbar slot · **C** craft Ward Stone / Purifier Beacon
- **R** restart after a win or loss · **M** mute
