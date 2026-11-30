// BLIGHTFALL — inventory, hotbar and quick-crafting.
//
// The player carries counts of every block kind and nine hotbar slots. Mining adds to the counts;
// placing spends them. `C` quick-crafts in priority order: first Ward Stone (the blight-proof
// building block), then the Purifier Beacon that pushes the corruption back.

import { BLOCK, BLOCK_COUNT, BLOCKS, HOTBAR } from './block-textures.js';

export const RECIPES = [
  {
    id: BLOCK.ward.id,
    name: 'Ward Stone',
    cost: { stone: 3, crystal: 1 },
    blurb: 'Blight cannot cross it.',
  },
  {
    id: BLOCK.beacon.id,
    name: 'Purifier Beacon',
    cost: { crystal: 6, planks: 4, stone: 6 },
    blurb: 'Projects a dome that heals the land.',
  },
];

const KEY_TO_ID = Object.fromEntries(BLOCKS.map((b) => [b.key, b.id]));

export class Inventory {
  constructor() {
    this.counts = new Int32Array(BLOCK_COUNT);
    this.selected = 0;
    this.counts[BLOCK.grass.id] = 24;
    this.counts[BLOCK.stone.id] = 20;
    this.counts[BLOCK.cobble.id] = 12;
    this.counts[BLOCK.planks.id] = 14;
    this.counts[BLOCK.log.id] = 8;
    this.counts[BLOCK.leaves.id] = 8;
    this.counts[BLOCK.sand.id] = 10;
    this.counts[BLOCK.ward.id] = 3;
    this.counts[BLOCK.crystal.id] = 4;
    this.counts[BLOCK.beacon.id] = 0;
    this.craftCursor = 0;
  }

  get selectedId() {
    return HOTBAR[this.selected];
  }

  get selectedBlock() {
    return BLOCKS[this.selectedId];
  }

  select(index) {
    if (index < 0 || index >= HOTBAR.length) return false;
    this.selected = index;
    return true;
  }

  cycle(direction) {
    this.selected = (this.selected + direction + HOTBAR.length) % HOTBAR.length;
    return this.selected;
  }

  count(keyOrId) {
    const id = typeof keyOrId === 'string' ? KEY_TO_ID[keyOrId] : keyOrId;
    return this.counts[id] ?? 0;
  }

  add(keyOrId, amount = 1) {
    const id = typeof keyOrId === 'string' ? KEY_TO_ID[keyOrId] : keyOrId;
    if (id === undefined) return;
    this.counts[id] = Math.min(999, (this.counts[id] ?? 0) + amount);
  }

  take(keyOrId, amount = 1) {
    const id = typeof keyOrId === 'string' ? KEY_TO_ID[keyOrId] : keyOrId;
    if (!this.counts[id] || this.counts[id] < amount) return false;
    this.counts[id] -= amount;
    return true;
  }

  canAfford(cost) {
    return Object.entries(cost).every(([key, amount]) => this.count(key) >= amount);
  }

  pay(cost) {
    if (!this.canAfford(cost)) return false;
    for (const [key, amount] of Object.entries(cost)) this.add(key, -amount);
    return true;
  }

  countInHotbar(index) {
    return this.counts[HOTBAR[index]] ?? 0;
  }
}

/** Attempts the next affordable recipe, alternating Ward Stone and Purifier Beacon each press. */
export function quickCraft(inventory) {
  for (let step = 0; step < RECIPES.length; step++) {
    const index = (inventory.craftCursor + step) % RECIPES.length;
    const recipe = RECIPES[index];
    if (!inventory.canAfford(recipe.cost)) continue;
    inventory.pay(recipe.cost);
    inventory.add(recipe.id, 1);
    inventory.craftCursor = (index + 1) % RECIPES.length;
    const costText = Object.entries(recipe.cost)
      .map(([key, amount]) => `${amount} ${BLOCKS[KEY_TO_ID[key]].name.toLowerCase()}`)
      .join(' + ');
    return { ok: true, id: recipe.id, name: recipe.name, message: `Crafted ${recipe.name} (${costText})` };
  }
  const missing = RECIPES.flatMap((recipe) =>
    Object.entries(recipe.cost)
      .filter(([key, amount]) => inventory.count(key) < amount)
      .map(([key, amount]) => `${amount - inventory.count(key)} more ${BLOCKS[KEY_TO_ID[key]].name.toLowerCase()}`)
  );
  const unique = [...new Set(missing)].slice(0, 3);
  return { ok: false, message: `Crafting needs ${unique.join(' + ')}` };
}
