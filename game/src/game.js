// Crystal Bloom Quarry — a 2D voxel sandbox with a twist.
//
// Dig through a seeded block world, place blocks, and bring up gems. The twist: you can plant
// crystal seeds on solid ground; they sprout and bloom into harvestable gem crystals, growing
// faster beside water. Sand falls, water flows, lava kills — and burns any crystal it touches.
// Collect 8 gems before the clock runs out.
//
// Controls: A/D or ←/→ move · W/↑/Space jump · mouse click dig · right-click place ·
// 1–4 choose block (dirt, stone, sand, seed) · R restart · Enter start.

const TILE = 24;
const W = 64;
const H = 36;
const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, SAND = 4, WATER = 5, LAVA = 6,
  ORE = 7, SEED = 8, SPROUT = 9, CRYSTAL = 10, BEDROCK = 11;
const SOLID = new Set([GRASS, DIRT, STONE, SAND, ORE, CRYSTAL, BEDROCK]);
const GOAL_GEMS = 8;
const TIME_LIMIT = 240;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const seedParam = Number(params.get('seed') || 7) >>> 0;
const shot = params.get('shot') || '';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(seedParam || 7);
const tileHash = (x, y) => {
  let h = (x * 374761393 + y * 668265263 + seedParam * 974634) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

let world = new Uint8Array(W * H);
const idx = (x, y) => y * W + x;
const inB = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
const get = (x, y) => (inB(x, y) ? world[idx(x, y)] : BEDROCK);
const set = (x, y, v) => { if (inB(x, y)) world[idx(x, y)] = v; };

function generate() {
  world = new Uint8Array(W * H);
  const base = 11;
  for (let x = 0; x < W; x++) {
    const surf = base + Math.round(Math.sin(x * 0.22 + seedParam) * 2 + (rng() - 0.5) * 2);
    for (let y = surf; y < H; y++) {
      let t = STONE;
      if (y === surf) t = GRASS;
      else if (y <= surf + 3) t = DIRT;
      else if (rng() < 0.06) t = SAND;
      set(x, y, t);
    }
    set(x, H - 1, BEDROCK);
  }
  // gem ore clusters, richer with depth
  for (let i = 0; i < 46; i++) {
    const x = 1 + Math.floor(rng() * (W - 2));
    const y = 16 + Math.floor(rng() * (H - 19));
    if (get(x, y) === STONE) set(x, y, ORE);
    if (rng() < 0.4 && get(x + 1, y) === STONE) set(x + 1, y, ORE);
  }
  // water pockets
  for (let i = 0; i < 5; i++) {
    const x = 3 + Math.floor(rng() * (W - 8));
    const y = 13 + Math.floor(rng() * 8);
    for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 2; dy++)
      if (get(x + dx, y + dy) !== BEDROCK) set(x + dx, y + dy, WATER);
  }
  // lava pools near the bottom
  for (let i = 0; i < 4; i++) {
    const x = 3 + Math.floor(rng() * (W - 9));
    const y = H - 4 - Math.floor(rng() * 2);
    for (let dx = 0; dx < 4; dx++) set(x + dx, y, LAVA);
  }
}

const player = { x: 0, y: 0, vx: 0, vy: 0, w: 16, h: 30, face: 1, onGround: false, dead: false };
let state = 'title'; // title | play | end
let endReason = '';
let gems = 0;
let timeLeft = TIME_LIMIT;
let selected = 0; // 0 dirt, 1 stone, 2 sand, 3 seed
const inv = { dirt: 4, stone: 0, sand: 0, seed: 6 };
let tick = 0;
let lastTs = 0;
let message = '';
let messageUntil = 0;

function spawnPlayer() {
  const sx = 6;
  let sy = 0;
  while (sy < H && !SOLID.has(get(sx, sy))) sy++;
  player.x = sx * TILE + 4;
  player.y = (sy - 2) * TILE;
  player.vx = 0; player.vy = 0; player.dead = false;
}

function reset() {
  generate();
  gems = 0;
  timeLeft = TIME_LIMIT;
  inv.dirt = 4; inv.stone = 0; inv.sand = 0; inv.seed = 6;
  selected = 0;
  spawnPlayer();
}

function say(text) { message = text; messageUntil = tick + 150; }

function solidAtPx(px, py) {
  return SOLID.has(get(Math.floor(px / TILE), Math.floor(py / TILE)));
}
function collides(x, y, w, h) {
  return solidAtPx(x, y) || solidAtPx(x + w - 1, y) || solidAtPx(x, y + h - 1) || solidAtPx(x + w - 1, y + h - 1)
    || solidAtPx(x, y + h / 2) || solidAtPx(x + w - 1, y + h / 2);
}
function inTile(kind) {
  const cx = Math.floor((player.x + player.w / 2) / TILE);
  const cy = Math.floor((player.y + player.h / 2) / TILE);
  return get(cx, cy) === kind || get(cx, cy + 1) === kind;
}

const keys = new Set();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'Enter' && state === 'title') { reset(); state = 'play'; }
  if (e.code === 'KeyR' && state !== 'title') { reset(); state = 'play'; }
  if (e.code === 'Digit1') selected = 0;
  if (e.code === 'Digit2') selected = 1;
  if (e.code === 'Digit3') selected = 2;
  if (e.code === 'Digit4') selected = 3;
});
addEventListener('keyup', (e) => keys.delete(e.code));

function tileFromEvent(e) {
  const r = canvas.getBoundingClientRect();
  const px = (e.clientX - r.left) * (canvas.width / r.width);
  const py = (e.clientY - r.top) * (canvas.height / r.height);
  return { tx: Math.floor(px / TILE), ty: Math.floor(py / TILE), px, py };
}
function reachOk(tx, ty) {
  const cx = player.x + player.w / 2, cy = player.y + player.h / 2;
  const dx = tx * TILE + TILE / 2 - cx, dy = ty * TILE + TILE / 2 - cy;
  return dx * dx + dy * dy <= (4.2 * TILE) * (4.2 * TILE);
}
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (state === 'title') { reset(); state = 'play'; return; }
  if (state !== 'play') return;
  const { tx, ty } = tileFromEvent(e);
  if (!inB(tx, ty) || !reachOk(tx, ty)) return;
  const t = get(tx, ty);
  if (e.button === 0) {
    // dig
    if (t === BEDROCK || t === AIR || t === WATER || t === LAVA) return;
    set(tx, ty, AIR);
    if (t === ORE || t === CRYSTAL) {
      gems++;
      if (t === CRYSTAL && rng() < 0.6) inv.seed++;
      say(t === ORE ? 'Gem ore! +' + gems + '/' + GOAL_GEMS : 'Crystal harvested! +' + gems + '/' + GOAL_GEMS);
      if (gems >= GOAL_GEMS) { state = 'end'; endReason = 'win'; }
    } else if (t === GRASS || t === DIRT) inv.dirt++;
    else if (t === STONE) inv.stone++;
    else if (t === SAND) inv.sand++;
    else if (t === SEED || t === SPROUT) inv.seed++;
  } else if (e.button === 2) {
    // place
    if (t !== AIR && t !== WATER) return;
    const px0 = Math.floor(player.x / TILE), py0 = Math.floor(player.y / TILE);
    if (tx === px0 && (ty === py0 || ty === py0 + 1)) return; // not inside the player
    if (selected === 3) {
      if (inv.seed > 0 && SOLID.has(get(tx, ty + 1))) { set(tx, ty, SEED); inv.seed--; }
      else if (inv.seed <= 0) say('No seeds left — harvest a crystal for more');
      else say('Seeds need solid ground below');
    } else {
      const kind = [DIRT, STONE, SAND][selected];
      const key = ['dirt', 'stone', 'sand'][selected];
      if (inv[key] > 0) { set(tx, ty, kind); inv[key]--; }
      else say('No ' + key + ' — dig some first');
    }
  }
});

function stepPlayer(dt) {
  const swim = inTile(WATER);
  const speed = swim ? 95 : 150;
  let ax = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) { ax -= 1; player.face = -1; }
  if (keys.has('KeyD') || keys.has('ArrowRight')) { ax += 1; player.face = 1; }
  player.vx = ax * speed;
  const jump = keys.has('KeyW') || keys.has('ArrowUp') || keys.has('Space');
  if (swim) {
    player.vy += 260 * dt;
    if (jump) player.vy = -120;
    player.vy = Math.max(-140, Math.min(150, player.vy));
  } else {
    player.vy += 900 * dt;
    if (jump && player.onGround) { player.vy = -330; player.onGround = false; }
    player.vy = Math.min(520, player.vy);
  }
  // horizontal
  let nx = player.x + player.vx * dt;
  if (!collides(nx, player.y, player.w, player.h)) player.x = nx;
  // vertical
  let ny = player.y + player.vy * dt;
  player.onGround = false;
  if (!collides(player.x, ny, player.w, player.h)) player.y = ny;
  else {
    if (player.vy > 0) player.onGround = true;
    player.vy = 0;
  }
  player.x = Math.max(0, Math.min(W * TILE - player.w, player.x));
  if (inTile(LAVA)) { player.dead = true; state = 'end'; endReason = 'lava'; }
}

function stepWorld() {
  // sand + water (bottom-up so stacks settle), crystal growth, lava burn
  for (let y = H - 2; y >= 0; y--) {
    for (let x = 0; x < W; x++) {
      const t = get(x, y);
      if (t === SAND) {
        const below = get(x, y + 1);
        if (below === AIR || below === WATER) { set(x, y + 1, SAND); set(x, y, below === WATER ? WATER : AIR); }
        else if (below === LAVA) set(x, y, AIR);
        else {
          const dir = rng() < 0.5 ? -1 : 1;
          if (get(x + dir, y) === AIR && (get(x + dir, y + 1) === AIR || get(x + dir, y + 1) === WATER)) {
            set(x + dir, y + 1, SAND); set(x, y, AIR);
          }
        }
      } else if (t === WATER) {
        const below = get(x, y + 1);
        if (below === AIR) { set(x, y + 1, WATER); set(x, y, AIR); }
        else if (below === LAVA) { set(x, y + 1, STONE); set(x, y, AIR); }
        else {
          const dir = rng() < 0.5 ? -1 : 1;
          if (get(x + dir, y) === AIR && get(x + dir, y + 1) !== AIR) { set(x + dir, y, WATER); set(x, y, AIR); }
        }
      } else if (t === SEED || t === SPROUT) {
        if (get(x, y + 1) === LAVA || get(x - 1, y) === LAVA || get(x + 1, y) === LAVA) { set(x, y, AIR); continue; }
        const nearWater = get(x - 1, y) === WATER || get(x + 1, y) === WATER || get(x, y - 1) === WATER;
        const p = nearWater ? 0.02 : 0.006;
        if (rng() < p) set(x, y, t === SEED ? SPROUT : CRYSTAL);
      } else if (t === CRYSTAL) {
        if (get(x - 1, y) === LAVA || get(x + 1, y) === LAVA || get(x, y + 1) === LAVA) set(x, y, AIR);
      }
    }
  }
}

const TILE_COLORS = {
  [GRASS]: ['#57a84b', '#6fbf5e'], [DIRT]: ['#8a5a33', '#9c6a3f'], [STONE]: ['#7d8590', '#8f97a3'],
  [SAND]: ['#e3cf8f', '#ecd9a3'], [BEDROCK]: ['#3a3f47', '#454b54'], [ORE]: ['#7d8590', '#8f97a3'],
};
function drawTile(x, y, t) {
  const px = x * TILE, py = y * TILE;
  const v = tileHash(x, y);
  if (t === WATER) {
    ctx.fillStyle = 'rgba(46,116,214,0.78)';
    const wob = Math.sin(tick * 0.08 + x * 0.7) * 1.5;
    ctx.fillRect(px, py + 3 + wob, TILE, TILE - 3 - wob);
    ctx.fillStyle = 'rgba(160,210,255,0.5)';
    ctx.fillRect(px, py + 3 + wob, TILE, 2);
    return;
  }
  if (t === LAVA) {
    const g = 0.5 + 0.5 * Math.sin(tick * 0.12 + x * 1.3 + y);
    ctx.fillStyle = `rgb(${215 + Math.round(30 * g)},${86 + Math.round(40 * g)},18)`;
    ctx.fillRect(px, py, TILE, TILE);
    ctx.fillStyle = 'rgba(255,220,120,0.65)';
    ctx.fillRect(px + 3 + v * 12, py + 4 + ((x + y) % 3) * 6, 5, 3);
    return;
  }
  if (t === SEED || t === SPROUT || t === CRYSTAL) {
    // soil mound
    ctx.fillStyle = '#6e4525';
    ctx.fillRect(px + 3, py + TILE - 5, TILE - 6, 5);
    if (t === SEED) {
      ctx.fillStyle = '#bfe8ff';
      ctx.beginPath(); ctx.arc(px + 12, py + TILE - 8, 3.4, 0, Math.PI * 2); ctx.fill();
    } else if (t === SPROUT) {
      ctx.strokeStyle = '#7fd8ff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px + 12, py + TILE - 5); ctx.lineTo(px + 12, py + 10); ctx.stroke();
      ctx.fillStyle = '#aee6ff';
      ctx.beginPath(); ctx.moveTo(px + 12, py + 3); ctx.lineTo(px + 16, py + 11); ctx.lineTo(px + 8, py + 11); ctx.closePath(); ctx.fill();
    } else {
      const pulse = 0.5 + 0.5 * Math.sin(tick * 0.15 + x);
      ctx.fillStyle = `rgba(120,220,255,${0.25 + 0.2 * pulse})`;
      ctx.beginPath(); ctx.arc(px + 12, py + 11, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#9fe8ff';
      ctx.beginPath(); ctx.moveTo(px + 12, py + 1); ctx.lineTo(px + 19, py + 12); ctx.lineTo(px + 12, py + 20); ctx.lineTo(px + 5, py + 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e8fbff';
      ctx.beginPath(); ctx.moveTo(px + 12, py + 4); ctx.lineTo(px + 16, py + 12); ctx.lineTo(px + 12, py + 17); ctx.lineTo(px + 8, py + 12); ctx.closePath(); ctx.fill();
    }
    return;
  }
  const cols = TILE_COLORS[t] || ['#888', '#999'];
  ctx.fillStyle = v < 0.5 ? cols[0] : cols[1];
  ctx.fillRect(px, py, TILE, TILE);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(px, py + TILE - 3, TILE, 3);
  ctx.fillRect(px + TILE - 3, py, 3, TILE);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(px, py, TILE, 2);
  if (t === GRASS) { ctx.fillStyle = '#79cf67'; ctx.fillRect(px, py, TILE, 6); }
  if (t === DIRT || t === STONE) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(px + 4 + v * 12, py + 6 + v * 8, 4, 3);
    ctx.fillRect(px + 12 - v * 6, py + 14, 3, 3);
  }
  if (t === ORE) {
    ctx.fillStyle = '#5fe3ff';
    const sx = px + 5 + v * 8, sy = py + 5 + v * 6;
    ctx.beginPath(); ctx.moveTo(sx + 4, sy); ctx.lineTo(sx + 8, sy + 5); ctx.lineTo(sx + 4, sy + 10); ctx.lineTo(sx, sy + 5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c9f6ff';
    ctx.fillRect(sx + 3, sy + 3, 2, 2);
  }
}

function drawPlayer() {
  const x = Math.round(player.x), y = Math.round(player.y);
  const bob = player.onGround && Math.abs(player.vx) > 1 ? Math.sin(tick * 0.35) * 1.5 : 0;
  // legs
  ctx.fillStyle = '#3b4a6b';
  ctx.fillRect(x + 2, y + 20 + bob, 5, 10 - bob);
  ctx.fillRect(x + 9, y + 20 - bob, 5, 10 + bob);
  // body
  ctx.fillStyle = '#d97b2f';
  ctx.fillRect(x + 1, y + 10, 14, 11);
  // head
  ctx.fillStyle = '#f2c48d';
  ctx.fillRect(x + 2, y, 12, 10);
  ctx.fillStyle = '#5a3a1a';
  ctx.fillRect(x + 2, y, 12, 3);
  // eye
  ctx.fillStyle = '#222';
  ctx.fillRect(x + (player.face > 0 ? 10 : 4), y + 5, 2, 2);
  // pickaxe
  ctx.strokeStyle = '#8a5a33'; ctx.lineWidth = 3;
  const hx = x + (player.face > 0 ? 15 : 1), hy = y + 14;
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + player.face * 7, hy + 6); ctx.stroke();
  ctx.strokeStyle = '#c8ccd2'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(hx + player.face * 3, hy + 3); ctx.lineTo(hx + player.face * 10, hy + 1); ctx.stroke();
}

function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, '#7ec8f7'); g.addColorStop(0.45, '#bfe6ff'); g.addColorStop(0.62, '#eaf7ff'); g.addColorStop(1, '#2b2118');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // sun
  ctx.fillStyle = 'rgba(255,240,170,0.95)';
  ctx.beginPath(); ctx.arc(1380, 84, 42, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,240,170,0.25)';
  ctx.beginPath(); ctx.arc(1380, 84, 66, 0, Math.PI * 2); ctx.fill();
  // clouds (seeded, slow drift)
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 7; i++) {
    const cx = ((i * 260 + seedParam * 37 + tick * 0.12) % (canvas.width + 240)) - 120;
    const cy = 40 + (i % 3) * 34;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2); ctx.arc(cx + 24, cy + 4, 17, 0, Math.PI * 2); ctx.arc(cx - 24, cy + 5, 15, 0, Math.PI * 2);
    ctx.fill();
  }
  // underground darkness
  const ug = ctx.createLinearGradient(0, 300, 0, canvas.height);
  ug.addColorStop(0, 'rgba(20,12,6,0)'); ug.addColorStop(1, 'rgba(10,6,3,0.45)');
  ctx.fillStyle = ug;
  ctx.fillRect(0, 300, canvas.width, canvas.height - 300);
}

function panel(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function drawHUD() {
  ctx.fillStyle = 'rgba(13,21,38,0.82)';
  panel(14, 12, 430, 44, 10);
  ctx.fillStyle = '#5fe3ff';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('◆ Gems ' + gems + ' / ' + GOAL_GEMS, 28, 41);
  const mm = Math.floor(Math.max(0, timeLeft) / 60), ss = Math.floor(Math.max(0, timeLeft) % 60);
  ctx.fillStyle = timeLeft < 30 ? '#ff8a7a' : '#eaf4ff';
  ctx.fillText('⏱ ' + mm + ':' + String(ss).padStart(2, '0'), 190, 41);
  const names = ['Dirt ' + inv.dirt, 'Stone ' + inv.stone, 'Sand ' + inv.sand, 'Seed ' + inv.seed];
  ctx.font = 'bold 15px system-ui, sans-serif';
  names.forEach((n, i) => {
    const bx = 1090 + i * 108;
    ctx.fillStyle = selected === i ? 'rgba(95,227,255,0.9)' : 'rgba(13,21,38,0.82)';
    panel(bx, 12, 100, 44, 10);
    ctx.fillStyle = selected === i ? '#0d1526' : '#eaf4ff';
    ctx.fillText((i + 1) + ' ' + n, bx + 10, 41);
  });
  ctx.fillStyle = 'rgba(13,21,38,0.65)';
  panel(14, canvas.height - 40, 760, 30, 8);
  ctx.fillStyle = '#cfe6ff';
  ctx.font = '14px system-ui, sans-serif';
  ctx.fillText('A/D move · W/Space jump · click dig · right-click place · 1–4 select · R restart — seeds bloom faster beside water', 26, canvas.height - 20);
  if (message && tick < messageUntil) {
    ctx.font = 'bold 19px system-ui, sans-serif';
    const w = ctx.measureText(message).width + 36;
    ctx.fillStyle = 'rgba(13,21,38,0.88)';
    panel((canvas.width - w) / 2, 68, w, 40, 10);
    ctx.fillStyle = '#ffe9a8';
    ctx.fillText(message, (canvas.width - w) / 2 + 18, 95);
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(10,16,30,0.55)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9fe8ff';
  ctx.font = 'bold 74px system-ui, sans-serif';
  ctx.fillText('Crystal Bloom Quarry', canvas.width / 2, 300);
  ctx.fillStyle = '#eaf4ff';
  ctx.font = '24px system-ui, sans-serif';
  ctx.fillText('Dig for gem ore — or plant crystal seeds and let them bloom.', canvas.width / 2, 348);
  ctx.fillText('Seeds grow faster beside water. Lava burns crystals (and you).', canvas.width / 2, 382);
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9a8';
  ctx.fillText('Collect ' + GOAL_GEMS + ' gems in ' + (TIME_LIMIT / 60) + ' minutes', canvas.width / 2, 432);
  ctx.fillStyle = '#cfe6ff';
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillText('A/D move · W/Space jump · click dig · right-click place · 1–4 select block/seed', canvas.width / 2, 478);
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('Press Enter or click to start', canvas.width / 2, 545);
  ctx.textAlign = 'left';
}

function drawEnd() {
  ctx.fillStyle = 'rgba(10,16,30,0.62)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.font = 'bold 64px system-ui, sans-serif';
  if (endReason === 'win') {
    ctx.fillStyle = '#8dffb0';
    ctx.fillText('Quarry Complete!', canvas.width / 2, 330);
    ctx.fillStyle = '#eaf4ff';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText('You brought up ' + gems + ' gems with ' + Math.ceil(timeLeft) + ' seconds to spare.', canvas.width / 2, 382);
  } else {
    ctx.fillStyle = '#ff9a8a';
    ctx.fillText(endReason === 'lava' ? 'Into the Lava!' : 'Out of Time!', canvas.width / 2, 330);
    ctx.fillStyle = '#eaf4ff';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText('You collected ' + gems + ' of ' + GOAL_GEMS + ' gems. Plant seeds early, water them, dig deep.', canvas.width / 2, 382);
  }
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('Press R to play again', canvas.width / 2, 460);
  ctx.textAlign = 'left';
}

function render() {
  drawBackground();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = get(x, y);
    if (t !== AIR) drawTile(x, y, t);
  }
  if (state !== 'title') drawPlayer();
  if (state === 'play') drawHUD();
  if (state === 'title') drawTitle();
  if (state === 'end') { drawHUD(); drawEnd(); }
}

function frame(ts) {
  const dt = Math.min(0.033, lastTs ? (ts - lastTs) / 1000 : 0.016);
  lastTs = ts;
  tick++;
  if (state === 'play') {
    stepPlayer(dt);
    stepWorld();
    timeLeft -= dt;
    if (timeLeft <= 0 && state === 'play') { state = 'end'; endReason = 'time'; }
  } else if (state === 'title') {
    stepWorld();
  }
  render();
  requestAnimationFrame(frame);
}

// Screenshot scenes: deterministic staged states for ?shot=start|play|end&seed=N
function stageShot() {
  reset();
  if (shot === 'start') { state = 'title'; return; }
  state = 'play';
  // a dug shaft with crystals at every stage, water beside them, gems partly collected
  const sx = 20;
  for (let y = 10; y < 26; y++) { set(sx, y, AIR); set(sx + 1, y, AIR); }
  gems = 5; timeLeft = 151;
  inv.dirt = 9; inv.stone = 6; inv.sand = 3; inv.seed = 4;
  set(16, 13, SEED); set(17, 13, SPROUT); set(18, 13, CRYSTAL);
  set(24, 13, CRYSTAL); set(25, 13, SPROUT);
  for (let dx = 0; dx < 4; dx++) { set(27 + dx, 13, WATER); set(27 + dx, 14, WATER); }
  set(30, 13, SEED);
  player.x = sx * TILE + 6; player.y = 12 * TILE; player.face = 1;
  say('Crystal harvested! +5/' + GOAL_GEMS);
  messageUntil = tick + 100000;
  if (shot === 'end') { gems = GOAL_GEMS; timeLeft = 87; state = 'end'; endReason = 'win'; message = ''; }
  for (let i = 0; i < 30; i++) stepWorld();
}

if (shot) stageShot();
else reset();
requestAnimationFrame(frame);
