// BLIGHTFALL — HUD and menus.
//
// Owns the DOM layer only: the title screen over the live world, the in-game objective / score /
// health / hotbar HUD, transient toasts, and the fail and victory cards with working restart
// buttons. The game calls `update(state)` every frame with authoritative values.

import { BLOCK, BLOCKS, HOTBAR, TILE } from './block-textures.js';

function q(id) {
  return document.getElementById(id);
}

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class HUD {
  constructor(atlasCanvas, callbacks = {}) {
    this.atlas = atlasCanvas;
    this.cb = callbacks;
    this.el = {
      hud: q('hud'),
      title: q('title-screen'),
      gameover: q('gameover-screen'),
      victory: q('victory-screen'),
      loading: q('loading'),
      play: q('play-button'),
      restart: q('restart-button'),
      restartWin: q('restart-win-button'),
      score: q('score-value'),
      health: q('health-value'),
      healthFill: q('health-fill'),
      corruption: q('corruption-value'),
      corruptionFill: q('corruption-fill'),
      mined: q('mined-value'),
      placed: q('placed-value'),
      heart: q('heart-line'),
      hotbar: q('hotbar'),
      selectedLabel: q('selected-label'),
      selectedCount: q('selected-count'),
      toast: q('toast'),
      warning: q('rift-warning'),
      reason: q('gameover-reason'),
      goScore: q('go-score'),
      goRifts: q('go-rifts'),
      goMined: q('go-mined'),
      goPlaced: q('go-placed'),
      goPurified: q('go-purified'),
      goTime: q('go-time'),
      winScore: q('win-score'),
      winMined: q('win-mined'),
      winPlaced: q('win-placed'),
      winPurified: q('win-purified'),
      winTime: q('win-time'),
      riftPips: Array.from(document.querySelectorAll('.rift-pip')),
      hint: q('hint-line'),
    };
    this.toastTimer = 0;
    this.flash = document.createElement('div');
    Object.assign(this.flash.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 0.35s ease',
      background: 'radial-gradient(ellipse at 50% 50%, transparent 42%, rgba(168, 26, 132, 0.5) 100%)',
      zIndex: '19',
    });
    q('app').appendChild(this.flash);
    this.slots = [];
    this.buildHotbar();
    this.el.play.addEventListener('click', () => this.cb.onPlay?.());
    this.el.restart.addEventListener('click', () => this.cb.onRestart?.());
    this.el.restartWin.addEventListener('click', () => this.cb.onRestart?.());
    this.el.hotbar.addEventListener('click', (event) => {
      const slot = event.target.closest('.slot');
      if (slot) this.cb.onSelect?.(Number(slot.dataset.index));
    });
  }

  buildHotbar() {
    this.el.hotbar.innerHTML = '';
    this.slots = HOTBAR.map((id, index) => {
      const block = BLOCKS[id];
      const slot = document.createElement('div');
      slot.className = `slot${id === BLOCK.beacon.id ? ' beacon-slot' : ''}`;
      slot.dataset.index = String(index);
      slot.title = block.name;
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      const tile = block.tex.side ?? block.tex.all ?? 0;
      const sx = (tile % 16) * TILE;
      const sy = Math.floor(tile / 16) * TILE;
      // A hint of top face above the side face gives each icon a blocky read.
      const top = block.tex.top ?? tile;
      const tsx = (top % 16) * TILE;
      const tsy = Math.floor(top / 16) * TILE;
      ctx.drawImage(this.atlas, tsx, tsy, TILE, TILE, 8, 4, 48, 20);
      ctx.drawImage(this.atlas, sx, sy, TILE, TILE, 8, 22, 48, 38);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(8, 22, 48, 3);
      slot.appendChild(canvas);
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(index + 1);
      slot.appendChild(num);
      const qty = document.createElement('span');
      qty.className = 'qty';
      qty.textContent = '0';
      slot.appendChild(qty);
      this.el.hotbar.appendChild(slot);
      return { slot, qty };
    });
  }

  hideLoading() {
    this.el.loading.classList.add('hidden');
  }

  showTitle() {
    this.el.title.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    this.el.gameover.classList.add('hidden');
    this.el.victory.classList.add('hidden');
    document.exitPointerLock?.();
  }

  startGame() {
    this.el.title.classList.add('hidden');
    this.el.gameover.classList.add('hidden');
    this.el.victory.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.el.heart.classList.remove('danger');
  }

  showGameOver(stats, reason) {
    this.el.hud.classList.add('hidden');
    this.el.gameover.classList.remove('hidden');
    this.el.reason.textContent = reason;
    this.el.goScore.textContent = stats.score.toLocaleString('en-US');
    this.el.goRifts.textContent = `${stats.riftsCleared} / 3`;
    this.el.goMined.textContent = stats.mined.toLocaleString('en-US');
    this.el.goPlaced.textContent = stats.placed.toLocaleString('en-US');
    this.el.goPurified.textContent = stats.purified.toLocaleString('en-US');
    this.el.goTime.textContent = formatTime(stats.time);
  }

  showVictory(stats) {
    this.el.hud.classList.add('hidden');
    this.el.victory.classList.remove('hidden');
    this.el.winScore.textContent = stats.score.toLocaleString('en-US');
    this.el.winMined.textContent = stats.mined.toLocaleString('en-US');
    this.el.winPlaced.textContent = stats.placed.toLocaleString('en-US');
    this.el.winPurified.textContent = stats.purified.toLocaleString('en-US');
    this.el.winTime.textContent = formatTime(stats.time);
  }

  toast(message, ms = 2400) {
    this.el.toast.textContent = message;
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), ms);
  }

  flashDamage() {
    this.flash.style.opacity = '1';
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.flash.style.opacity = '0';
    }, 160);
  }

  update(state) {
    this.el.score.textContent = Math.round(state.score).toLocaleString('en-US');
    this.el.health.textContent = String(Math.ceil(state.health));
    this.el.healthFill.style.width = `${Math.max(0, Math.min(100, state.health))}%`;
    this.el.healthFill.style.background =
      state.health > 55 ? 'linear-gradient(90deg,#4fd0a5,#a8f0c6)' : state.health > 25 ? 'linear-gradient(90deg,#e0a843,#f7dd8b)' : 'linear-gradient(90deg,#d9483b,#ff9b7b)';
    const corrupt = state.corruption;
    this.el.corruption.textContent = `${corrupt.toFixed(1)}%`;
    this.el.corruptionFill.style.width = `${Math.max(0.8, corrupt)}%`;
    this.el.corruptionFill.style.background =
      corrupt > 66 ? 'linear-gradient(90deg,#ff3d8b,#ff9bf0)' : 'linear-gradient(90deg,#7c35c9,#c76bff,#ff9bf0)';
    this.el.mined.textContent = state.mined.toLocaleString('en-US');
    this.el.placed.textContent = state.placed.toLocaleString('en-US');

    state.rifts.forEach((rift, i) => {
      const pip = this.el.riftPips[i];
      if (!pip) return;
      pip.classList.toggle('cleared', rift.cleared);
      pip.querySelector('.rift-state').textContent = rift.cleared ? 'Purified' : 'Blighted';
      pip.title = rift.cleared ? 'Rift purified' : `Rift integrity ${Math.max(0, Math.round(rift.hp))}% — raise a Purifier Beacon nearby`;
    });

    if (state.health < 30) this.el.heart.classList.add('danger');
    else this.el.heart.classList.remove('danger');
    this.el.heart.textContent = state.heartLost
      ? 'Sanctuary Heart · lost'
      : `Sanctuary Heart · ${state.beacons} beacon${state.beacons === 1 ? '' : 's'} active`;

    this.slots.forEach(({ slot, qty }, index) => {
      const id = HOTBAR[index];
      const count = state.counts[id] ?? 0;
      qty.textContent = String(count);
      slot.classList.toggle('active', index === state.selected);
      slot.classList.toggle('empty', count <= 0);
    });
    const selected = BLOCKS[HOTBAR[state.selected]];
    this.el.selectedLabel.querySelector('strong').textContent = selected.name;
    this.el.selectedCount.textContent = `×${state.counts[selected.id] ?? 0}`;

    const near = state.nearRift;
    this.el.warning.classList.toggle('hidden', !near);
  }
}

export { formatTime };
