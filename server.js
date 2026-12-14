const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
app.use(express.json());

// ---------- Storage ----------
const DB_FILE = path.join(__dirname, 'db.json');
let db = { users: {}, tokens: {} };
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db));

function hashPw(pw, salt) {
  return crypto.scryptSync(pw, salt, 32).toString('hex');
}
// ---------- Option lists (must match the page) ----------
const COLORS = ['#e53935','#1e88e5','#43a047','#fdd835','#8e24aa','#fb8c00','#00acc1','#ec407a','#ffffff','#212121'];
const SKINS = ['#ffe0b2','#f1c27d','#c68642','#8d5524','#5c3a21','#b7e4c7'];
const HATS = ['none','cap','crown','wizard','party','tophat','halo'];
const FACES = ['smile','cool','happy','wink','angry'];
const CAPES = ['none','red','blue','gold','rainbow'];
const TRAILS = ['none','sparkle','fire','hearts'];
const PETS = ['none','dog','cat','bunny','dragon'];
const EMOTES = ['wave','dance','cheer','sit'];

// ---------- World ----------
const SIZE = 400;
const lake = { x: 60, z: -50, r: 40 };
const spawn = { x: 0, z: 0 };

function groundAt(x, z) {
  return Math.sin(x * 0.02) * 2.2 + Math.cos(z * 0.025) * 2.2 + Math.sin((x + z) * 0.01) * 3;
}
function inLake(x, z) {
  const dx = x - lake.x, dz = z - lake.z;
  return dx * dx + dz * dz < lake.r * lake.r;
}

let seed = 12345;
function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }

// Houses: one per spot, claimed by the first player to press H beside it
const houses = [
  { id: 0, x: -80, z: 70 }, { id: 1, x: -110, z: 30 }, { id: 2, x: -60, z: -90 },
  { id: 3, x: 90, z: 90 }, { id: 4, x: 130, z: 40 }, { id: 5, x: -140, z: -40 }
].map(h => ({ ...h, r: 5, owner: null, locked: false, invited: [] }));

// Caves: a dark mouth in the ground you walk into, with a treasure chest deep inside
const caves = [
  { id: 0, x: -150, z: 120, r: 14 },
  { id: 1, x: 150, z: -120, r: 14 }
];

const obstacles = [];
while (obstacles.length < 260) {
  const x = (rnd() - 0.5) * (SIZE - 20);
  const z = (rnd() - 0.5) * (SIZE - 20);
  if (inLake(x, z)) continue;
  if (Math.hypot(x - spawn.x, z - spawn.z) < 12) continue;
  if (houses.some(h => Math.hypot(h.x - x, h.z - z) < h.r + 6)) continue;
  if (caves.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 4)) continue;
  const tree = rnd() < 0.75;
  const s = 0.8 + rnd() * 0.8;
  obstacles.push({ kind: tree ? 'tree' : 'rock', x: +x.toFixed(1), z: +z.toFixed(1), s: +s.toFixed(2), r: tree ? 0.9 * s : 1.3 * s });
}

function freeSpot() {
  for (let i = 0; i < 200; i++) {
    const x = (rnd() - 0.5) * (SIZE - 30);
    const z = (rnd() - 0.5) * (SIZE - 30);
    if (inLake(x, z)) continue;
    if (houses.some(h => Math.hypot(h.x - x, h.z - z) < h.r + 3)) continue;
    if (caves.some(c => Math.hypot(c.x - x, c.z - z) < c.r + 3)) continue;
    if (obstacles.some(o => Math.hypot(o.x - x, o.z - z) < o.r + 2)) continue;
    return { x: +x.toFixed(1), z: +z.toFixed(1) };
  }
  return { x: 10, z: 10 };
}
// Twenty-six surface chests (same as before)
const allRewards = [
  { type: 'color', value: '#1e88e5' }, { type: 'hat', value: 'cap' },
  { type: 'color', value: '#43a047' }, { type: 'face', value: 'cool' },
  { type: 'hat', value: 'crown' }, { type: 'cape', value: 'red' },
  { type: 'color', value: '#fdd835' }, { type: 'trail', value: 'sparkle' },
  { type: 'hat', value: 'wizard' }, { type: 'face', value: 'happy' },
  { type: 'color', value: '#8e24aa' }, { type: 'cape', value: 'blue' },
  { type: 'hat', value: 'party' }, { type: 'color', value: '#fb8c00' },
  { type: 'face', value: 'wink' }, { type: 'hat', value: 'tophat' },
  { type: 'trail', value: 'fire' }, { type: 'color', value: '#00acc1' },
  { type: 'cape', value: 'gold' }, { type: 'face', value: 'angry' },
  { type: 'hat', value: 'halo' }, { type: 'trail', value: 'hearts' },
  { type: 'color', value: '#ec407a' }, { type: 'cape', value: 'rainbow' },
  { type: 'color', value: '#ffffff' }, { type: 'color', value: '#212121' },
];
const chests = allRewards.map((r, i) => ({ id: i, ...freeSpot(), reward: r }));

// Deep cave treasure: rarer pets, one per cave, found at the very back
const caveTreasure = [
  { id: 100, cave: 0, dx: 0, dz: -10, reward: { type: 'pet', value: 'dragon' } },
  { id: 101, cave: 1, dx: 0, dz: -10, reward: { type: 'pet', value: 'cat' } }
].map(t => ({ ...t, x: caves[t.cave].x + t.dx, z: caves[t.cave].z + t.dz }));

// Common pets are bought with coins
const PET_PRICES = { dog: 25, bunny: 40 };

// Fishing: stand at the lake edge and press F
const FISH = [
  { name: 'Minnow', coins: 1, weight: 50 },
  { name: 'Trout', coins: 3, weight: 30 },
  { name: 'Bass', coins: 5, weight: 15 },
  { name: 'Golden Carp', coins: 25, weight: 5 }
];
function rollFish() {
  const total = FISH.reduce((a, f) => a + f.weight, 0);
  let r = Math.random() * total;
  for (const f of FISH) { if ((r -= f.weight) <= 0) return f; }
  return FISH[0];
}
function nearLakeEdge(x, z) {
  const d = Math.hypot(x - lake.x, z - lake.z);
  return d > lake.r - 3 && d < lake.r + 6;
}

// Coins respawn about 40 seconds after being collected
const coins = [];
for (let i = 0; i < 60; i++) coins.push({ id: i, ...freeSpot(), taken: 0 });
const activeCoins = () => coins.filter(c => !c.taken).map(c => ({ id: c.id, x: c.x, z: c.z }));

function blockedAt(x, z) {
  for (const o of obstacles) {
    const dx = x - o.x, dz = z - o.z, r = o.r + 0.5;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

// ---------- Accounts ----------
function newUser(salt, pw) {
  return {
    salt, pw,
    color: '#e53935', skin: '#ffe0b2', hat: 'none', face: 'smile', cape: 'none', trail: 'none', pet: 'none',
    unlockedColors: ['#e53935'], unlockedHats: ['none'], unlockedFaces: ['smile'],
    unlockedCapes: ['none'], unlockedTrails: ['none'], unlockedPets: ['none'],
    openedChests: [], coins: 0, v3: true
  };
}

// Bring older accounts up to date so nobody loses their login
function upgrade(u) {
  if (!u.skin) u.skin = '#ffe0b2';
  if (!u.face) u.face = 'smile';
  if (!u.cape) u.cape = 'none';
  if (!u.trail) u.trail = 'none';
  if (!u.pet) u.pet = 'none';
  if (!u.unlockedFaces) u.unlockedFaces = ['smile'];
  if (!u.unlockedCapes) u.unlockedCapes = ['none'];
  if (!u.unlockedTrails) u.unlockedTrails = ['none'];
  if (!u.unlockedPets) u.unlockedPets = ['none'];
  if (typeof u.coins !== 'number') u.coins = 0;
  if (!u.unlockedColors) u.unlockedColors = ['#e53935'];
  if (!u.unlockedHats) u.unlockedHats = ['none'];
  if (!u.openedChests) u.openedChests = [];
  if (!u.v3) { u.openedChests = []; u.v3 = true; }
}
Object.values(db.users).forEach(upgrade);
save();

app.post('/api/register', (req, res) => {
  const { name, password } = req.body || {};
  if (!name || !password || name.length > 16 || password.length < 4) {
    return res.json({ error: 'Name up to 16 characters and password of at least 4.' });
  }
  if (db.users[name]) return res.json({ error: 'That name is taken.' });
  const salt = crypto.randomBytes(16).toString('hex');
  db.users[name] = newUser(salt, hashPw(password, salt));
  save();
  res.json({ ok: true });
});

app.post('/api/login', (req, res) => {
  const { name, password, remember } = req.body || {};
  const u = db.users[name];
  if (!u || hashPw(password || '', u.salt) !== u.pw) return res.json({ error: 'Wrong name or password.' });
  const token = crypto.randomBytes(24).toString('hex');
  db.tokens[token] = { name, remember: !!remember };
  save();
  res.json({ ok: true, token });
});

app.post('/api/session', (req, res) => {
  const t = db.tokens[(req.body || {}).token];
  if (!t) return res.json({ error: 'Session expired.' });
  res.json({ ok: true, name: t.name });
});
const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<​title>Chest Explorer 3D<​/title>
<style>
  html, body { margin:0; height:100%; overflow:hidden; font-family: Arial, sans-serif; background:#102010; color:#fff; }
  #login { position:fixed; inset:0; display:flex; justify-content:center; align-items:center; background:linear-gradient(#5aa9e6,#bfe3a3); z-index:20; }
  .card { background:#263a26ee; padding:24px; border-radius:14px; width:300px; text-align:center; }
  input[type=text], input[type=password] { width:90%; padding:8px; margin:6px 0; border-radius:6px; border:none; }
  button { padding:8px 14px; margin:4px 3px; border:none; border-radius:6px; background:#4caf50; color:#fff; cursor:pointer; }
  button:hover { background:#43a047; }
  #msg { color:#ffd54f; min-height:20px; }
  #game { display:none; position:fixed; inset:0; }
  #three { position:absolute; inset:0; }
  #hud { position:absolute; top:8px; left:8px; background:#0008; padding:6px 10px; border-radius:8px; font-size:14px; }
  #cross { position:absolute; top:50%; left:50%; width:10px; height:10px; margin:-5px 0 0 -5px; border:2px solid #fffc; border-radius:50%; pointer-events:none; }
  #note { position:absolute; top:60px; width:100%; text-align:center; color:#ffd54f; font-size:20px; text-shadow:0 0 6px #000; pointer-events:none; }
  #help { position:absolute; bottom:8px; left:8px; background:#0008; padding:6px 10px; border-radius:8px; font-size:12px; }
  #log { position:absolute; bottom:44px; left:8px; width:340px; max-height:130px; overflow:hidden; font-size:13px; text-shadow:0 0 4px #000; }
  #chatbox { position:absolute; bottom:8px; left:8px; width:340px; padding:6px; border-radius:6px; border:none; display:none; }
  #click { position:absolute; inset:0; display:flex; justify-content:center; align-items:center; font-size:22px; background:#0006; cursor:pointer; text-shadow:0 0 6px #000; }
  #customize { display:none; position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:#263a26f2; padding:18px; border-radius:14px; border:2px solid #4caf50; z-index:10; width:420px; max-width:92vw; max-height:90vh; overflow-y:auto; }
  #preview { width:140px; height:170px; background:#9bd0f0; border-radius:10px; display:block; margin:0 auto 8px; }
  .sec { margin:6px 0 2px; font-weight:bold; text-align:left; }
  .row { text-align:left; }
  .swatch { display:inline-block; width:26px; height:26px; margin:3px; border-radius:50%; border:2px solid #fff; cursor:pointer; vertical-align:middle; }
  .swatch.sel { border-color:#ffd54f; box-shadow:0 0 6px #ffd54f; }
  .opt { margin:2px; padding:5px 9px; background:#3b5a3b; }
  .opt.sel { background:#ffb300; color:#000; }
  .locked { opacity:0.25; cursor:not-allowed; }
  #stamwrap { position:absolute; bottom:44px; right:12px; width:180px; height:14px; background:#0008; border-radius:8px; overflow:hidden; border:1px solid #fff4; }
  #stambar { height:100%; width:100%; background:#66bb6a; transition:background 0.2s; }
  #stamlabel { position:absolute; bottom:60px; right:12px; font-size:12px; text-shadow:0 0 4px #000; }
  #emotes { position:absolute; bottom:8px; right:12px; background:#0008; padding:6px 10px; border-radius:8px; font-size:12px; }
  #housepanel { display:none; position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:#263a26f2; padding:18px; border-radius:14px; border:2px solid #4caf50; z-index:10; width:340px; max-width:92vw; text-align:left; }
  #housepanel input { width:60%; }
  #housepanel .inv { margin:2px 0; }
  #prompt { position:absolute; bottom:90px; width:100%; text-align:center; font-size:18px; color:#fff; text-shadow:0 0 6px #000; pointer-events:none; }
  #cavedark { position:absolute; inset:0; pointer-events:none; background:radial-gradient(circle at center, transparent 18%, #000 80%); opacity:0; transition:opacity 0.4s; }
</style>
</head>
<body>

<div id="login"><div class="card">
  <h2>Chest Explorer 3D</h2>
  <input type="text" id="user" placeholder="Name"><br>
  <input type="password" id="pass" placeholder="Password"><br>
  <label><input type="checkbox" id="remember"> Remember me</label><br>
  <button onclick="doLogin()">Log in</button>
  <button onclick="doRegister()">Create account</button>
  <p id="msg"></p>
</div></div>

<div id="game">
  <div id="three"></div>
  <div id="cavedark"></div>
  <div id="cross"></div>
  <div id="hud"><​span id="who"><​/span> | Chests: <​span id="chestcount">0<​/span> | Coins: <​span id="coins">0<​/span> | Online: <​span id="online">1<​/span></div>
  <div id="note"></div>
  <div id="prompt"></div>
  <div id="log"></div>
  <input type="text" id="chatbox" placeholder="Type a message, Enter to send">
  <div id="stamlabel">Stamina</div>
  <div id="stamwrap"><div id="stambar"></div></div>
  <div id="emotes">1 wave | 2 dance | 3 cheer | 4 sit</div>
  <div id="help">WASD move | Shift sprint | Space jump | Mouse look | C customize | T chat | F fish at lake | H house | Esc free mouse</div>
  <div id="click">Click to play</div>
</div>

<div id="housepanel">
  <h3 style="margin:0 0 6px" id="housetitle">House</h3>
  <div id="housebody"></div>
  <button onclick="closeHouse()">Close</button>
</div>

<div id="customize">
  <h3 style="margin:0 0 6px">Customize your character</h3>
  <canvas id="preview" width="280" height="340"></canvas>
  <div class="sec">Body color</div><div class="row" id="colors"></div>
  <div class="sec">Skin tone</div><div class="row" id="skins"></div>
  <div class="sec">Hat</div><div class="row" id="hats"></div>
  <div class="sec">Face</div><div class="row" id="faces"></div>
  <div class="sec">Cape</div><div class="row" id="capes"></div>
  <div class="sec">Trail effect</div><div class="row" id="trails"></div>
  <div class="sec">Pet (coins or deep cave treasure)</div><div class="row" id="pets"></div>
  <button onclick="toggleCustomize()">Close</button> <button onclick="logout()">Log out</button>
</div>

<script src="https://unpkg.com/three@0.160.0/build/three.min.js"></script>
<script>
const TOKEN_KEY = 'ce_token';
const $ = id => document.getElementById(id);
const say = t => $('msg').textContent = t;

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
async function doRegister() {
  const r = await api('/api/register', { name: $('user').value.trim(), password: $('pass').value });
  say(r.error || 'Account created! Now log in.');
}
async function doLogin() {
  const r = await api('/api/login', { name: $('user').value.trim(), password: $('pass').value, remember: $('remember').checked });
  if (r.error) return say(r.error);
  if ($('remember').checked) localStorage.setItem(TOKEN_KEY, r.token);
  else { localStorage.removeItem(TOKEN_KEY); sessionStorage.setItem(TOKEN_KEY, r.token); }
  start(r.token);
}
function logout() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  location.reload();
}
window.addEventListener('load', async () => {
  const t = localStorage.getItem(TOKEN_KEY);
  if (!t) return;
  const r = await api('/api/session', { token: t });
  if (r.ok) start(t); else localStorage.removeItem(TOKEN_KEY);
});

// ---------- Option lists (must match the server) ----------
const COLORS = ['#e53935','#1e88e5','#43a047','#fdd835','#8e24aa','#fb8c00','#00acc1','#ec407a','#ffffff','#212121'];
const SKINS = ['#ffe0b2','#f1c27d','#c68642','#8d5524','#5c3a21','#b7e4c7'];
const HATS = ['none','cap','crown','wizard','party','tophat','halo'];
const FACES = ['smile','cool','happy','wink','angry'];
const CAPES = ['none','red','blue','gold','rainbow'];
const TRAILS = ['none','sparkle','fire','hearts'];
const PETS = ['none','dog','cat','bunny','dragon'];
const EMOTE_KEYS = { '1':'wave', '2':'dance', '3':'cheer', '4':'sit' };
const CAPE_COLORS = { red:0xc62828, blue:0x1565c0, gold:0xffc107, rainbow:0xab47bc };
const PET_COLORS = { dog:0xc68642, cat:0x9e9e9e, bunny:0xffffff, dragon:0x43a047 };

// ---------- State ----------
let ws, me, world = null, profile = null, customizeOpen = false, chatOpen = false, houseOpen = -1;
let scene, camera, renderer, clock;
const others = {};
const chestMeshes = {};
const coinMeshes = {};
const bubbles = {};      // name -> { sprite, until }
const keys = {};
const player = { x:0, y:0, z:0, vy:0, yaw:0, pitch:0, onGround:true };
let myAvatar = null, trailTimer = 0, myEmote = null, myEmoteUntil = 0;
let stamina = 100, exhausted = false, inCave = -1;
let houseData = [], housePosts = [];
let pet = null, petKind = 'none';
const particles = [];
const caveLights = [];

function start(token) {
  $('login').style.display = 'none';
  $('game').style.display = 'block';
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', token }));
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => { $('note').textContent = 'Disconnected. Refresh to reconnect.'; };
}

function handle(m) {
  if (m.type === 'welcome') {
    me = m.me; world = m; profile = m.profile; houseData = m.houses;
    player.x = m.spawn.x; player.z = m.spawn.z; player.y = groundAt(player.x, player.z);
    $('who').textContent = me;
    initThree();
    refreshUI();
    animate();
  }
  if (m.type === 'players') syncPlayers(m.players);
  if (m.type === 'coins') { updateCoins(m.coins); }
  if (m.type === 'houses') { houseData = m.houses; drawHouses(); if (houseOpen >= 0) renderHousePanel(); }
  if (m.type === 'housemsg') flash(m.text);
  if (m.type === 'profile') { profile = m.profile; refreshUI(); drawPreview(); rebuildPet(); }
  if (m.type === 'chest') {
    profile = m.profile; refreshUI(); removeChest(m.chest.id);
    flash('Treasure found! You unlocked a new ' + m.chest.reward.type + ': ' + m.chest.reward.value);
    document.exitPointerLock && document.exitPointerLock();
    setTimeout(() => openCustomize(true), 250);
  }
  if (m.type === 'coinget') { profile.coins = m.total; $('coins').textContent = m.total; if (m.id >= 0) removeCoin(m.id); refreshUI(); }
  if (m.type === 'fishresult') {
    if (m.ok) { profile.coins = m.total; $('coins').textContent = m.total; flash('You caught a ' + m.name + '! +' + m.coins + ' coins'); }
    else flash(m.text);
    fishing = false;
  }
  if (m.type === 'chat') {
    const d = document.createElement('div');
    d.textContent = m.name + ': ' + m.text;
    $('log').appendChild(d);
    while ($('log').children.length > 6) $('log').removeChild($('log').firstChild);
    showBubble(m.name, m.text);
  }
  if (m.type === 'error') { $('note').textContent = m.text; logout(); }
}

let fishing = false;
function flash(t) {
  $('note').textContent = t;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { $('note').textContent = ''; }, 3500);
}

// ---------- Terrain (same formula as the server) ----------
function groundAt(x, z) {
  return Math.sin(x * 0.02) * 2.2 + Math.cos(z * 0.025) * 2.2 + Math.sin((x + z) * 0.01) * 3;
}
function inLake(x, z) {
  const dx = x - world.lake.x, dz = z - world.lake.z;
  return dx*dx + dz*dz < world.lake.r * world.lake.r;
}
function nearLakeEdge(x, z) {
  const d = Math.hypot(x - world.lake.x, z - world.lake.z);
  return d > world.lake.r - 3 && d < world.lake.r + 6;
}
function caveAt(x, z) {
  for (const c of world.caves) if (Math.hypot(x - c.x, z - c.z) < c.r) return c.id;
  return -1;
}
// ---------- Three.js scene ----------
function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 60, 260);
  camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 600);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  $('three').appendChild(renderer.domElement);
  clock = new THREE.Clock();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x446644, 0.9));
  const sun = new THREE.DirectionalLight(0xfff2cc, 0.8);
  sun.position.set(100, 200, 50);
  scene.add(sun);
  window.sun = sun;

  const size = world.size, seg = 120;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = groundAt(x, z);
    pos.setY(i, h);
    const c = new THREE.Color();
    if (inLake(x, z)) c.set(0xd8c48a);
    else if (caveAt(x, z) >= 0) c.setHSL(0.08, 0.25, 0.18);
    else c.setHSL(0.27 + Math.sin(x * 0.05) * 0.02, 0.5, 0.33 + (h + 6) * 0.012);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));

  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(world.lake.r, 48),
    new THREE.MeshLambertMaterial({ color: 0x2a8fd6, transparent: true, opacity: 0.8 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(world.lake.x, groundAt(world.lake.x, world.lake.z) - 0.6, world.lake.z);
  scene.add(lake);

  // fishing dock marker
  const dock = new THREE.Mesh(new THREE.BoxGeometry(3, 0.2, 6), new THREE.MeshLambertMaterial({ color: 0x8d6e63 }));
  dock.position.set(world.lake.x - world.lake.r - 1, groundAt(world.lake.x - world.lake.r, world.lake.z) + 0.2, world.lake.z);
  dock.rotation.y = Math.PI / 2;
  scene.add(dock);

  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6d4c41 });
  const leafMat = new THREE.MeshLambertMaterial({ color: 0x2e7d32 });
  const leafMat2 = new THREE.MeshLambertMaterial({ color: 0x388e3c });
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x8d8d8d });
  world.obstacles.forEach((o, i) => {
    const y = groundAt(o.x, o.z);
    if (o.kind === 'tree') {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, 3 * o.s, 6), trunkMat);
      t.position.set(o.x, y + 1.5 * o.s, o.z); scene.add(t);
      const l1 = new THREE.Mesh(new THREE.ConeGeometry(2.2 * o.s, 4 * o.s, 7), i % 2 ? leafMat : leafMat2);
      l1.position.set(o.x, y + 4.2 * o.s, o.z); scene.add(l1);
      const l2 = new THREE.Mesh(new THREE.ConeGeometry(1.6 * o.s, 3 * o.s, 7), i % 2 ? leafMat2 : leafMat);
      l2.position.set(o.x, y + 6 * o.s, o.z); scene.add(l2);
    } else {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.3 * o.s, 0), rockMat);
      r.position.set(o.x, y + 0.6 * o.s, o.z); r.rotation.set(i, i * 2, 0); scene.add(r);
    }
  });

  // surface chests
  world.chests.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    makeChest(c, 0xffd54f);
  });
  // deep cave treasure, in glowing purple chests
  world.caveTreasure.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    makeChest(c, 0xb388ff);
  });

  buildCaves();
  drawHouses();
  updateCoins(world.coins);

  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
  for (let i = 0; i < 18; i++) {
    const cl = new THREE.Group();
    for (let j = 0; j < 4; j++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(6 + Math.random() * 5, 8, 6), cloudMat);
      b.position.set(j * 8 - 12, Math.random() * 3, Math.random() * 5);
      cl.add(b);
    }
    cl.position.set((Math.random() - 0.5) * size, 70 + Math.random() * 25, (Math.random() - 0.5) * size);
    cl.userData.speed = 1 + Math.random() * 2;
    scene.add(cl);
    (initThree.clouds = initThree.clouds || []).push(cl);
  }

  myAvatar = makeAvatar(profile);
  setupPreview();
  rebuildPet();
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}

function makeChest(c, glowColor) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1, 1.1), new THREE.MeshLambertMaterial({ color: glowColor === 0xb388ff ? 0x4a2c7a : 0x8d5a2b }));
  const lid = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.4, 1.2), new THREE.MeshLambertMaterial({ color: glowColor === 0xb388ff ? 0x6a3fa8 : 0xa8702f }));
  lid.position.y = 0.7;
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.1, 1.25), new THREE.MeshLambertMaterial({ color: glowColor }));
  band.position.y = 0.3;
  const glow = new THREE.PointLight(glowColor, 1.4, 14);
  glow.position.y = 1.5;
  g.add(body, lid, band, glow);
  g.position.set(c.x, groundAt(c.x, c.z) + 0.5, c.z);
  scene.add(g);
  chestMeshes[c.id] = g;
}

// ---------- Caves with lanterns ----------
function buildCaves() {
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x5d5d63 });
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
  world.caves.forEach(c => {
    const gy = groundAt(c.x, c.z);
    // a ring of boulders makes the walls, with a gap at the front (south) as the entrance
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.35) continue;
      const rx = c.x + Math.cos(a) * c.r, rz = c.z + Math.sin(a) * c.r;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), rockMat);
      rock.position.set(rx, groundAt(rx, rz) + 1.6, rz);
      rock.scale.y = 1.8; rock.rotation.set(i, i * 2, 0);
      scene.add(rock);
    }
    // a rock roof so the inside is dark
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(c.r + 1, c.r + 1, 1, 20), rockMat);
    roof.position.set(c.x, gy + 7, c.z);
    scene.add(roof);
    // lanterns along the way in
    for (let i = 0; i < 4; i++) {
      const lx = c.x + (i % 2 ? 5 : -5), lz = c.z + 10 - i * 5;
      const lan = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.6, 6), new THREE.MeshLambertMaterial({ color: 0x4e342e }));
      post.position.y = 0.8;
      const flame = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), lanternMat);
      flame.position.y = 1.8;
      const light = new THREE.PointLight(0xffa726, 1.6, 16);
      light.position.y = 1.9;
      lan.add(post, flame, light);
      lan.position.set(lx, groundAt(lx, lz), lz);
      scene.add(lan);
      caveLights.push(light);
    }
  });
}

// ---------- Houses ----------
function drawHouses() {
  housePosts.forEach(o => scene.remove(o));
  housePosts = [];
  houseData.forEach(h => {
    const g = new THREE.Group();
    const gy = groundAt(h.x, h.z);
    const wallColor = h.owner ? (h.locked ? 0xb71c1c : 0x66bb6a) : 0xbcaaa4;
    const wallMat = new THREE.MeshLambertMaterial({ color: wallColor });
    const hw = h.r - 0.5;
    // four walls, with a door gap in the south wall
    const north = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 3.2, 0.4), wallMat); north.position.set(0, 1.6, -hw);
    const east = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.2, hw * 2), wallMat); east.position.set(hw, 1.6, 0);
    const west = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.2, hw * 2), wallMat); west.position.set(-hw, 1.6, 0);
    const southL = new THREE.Mesh(new THREE.BoxGeometry(hw - 0.9, 3.2, 0.4), wallMat); southL.position.set(-(hw + 0.9) / 2 - 0.45, 1.6, hw);
    const southR = new THREE.Mesh(new THREE.BoxGeometry(hw - 0.9, 3.2, 0.4), wallMat); southR.position.set((hw + 0.9) / 2 + 0.45, 1.6, hw);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(hw * 1.5, 2.2, 4), new THREE.MeshLambertMaterial({ color: 0x6d4c41 }));
    roof.position.y = 4.3; roof.rotation.y = Math.PI / 4;
    g.add(north, east, west, southL, southR, roof);
    // name sign
    const label = h.owner ? (h.owner + (h.locked ? ' (locked)' : '')) : 'House for sale: press H';
    const sign = nameTag(label.slice(0, 22));
    sign.position.set(0, 6.2, 0);
    g.add(sign);
    g.position.set(h.x, gy, h.z);
    scene.add(g);
    housePosts.push(g);
  });
}

function houseNear(x, z) {
  for (const h of houseData) if (Math.hypot(x - h.x, z - h.z) < h.r + 5) return h;
  return null;
}
function houseBlockedAt(x, z) {
  for (const h of houseData) {
    if (!h.locked || !h.owner) continue;
    if (h.owner === me || h.invited.includes(me)) continue;
    if (Math.hypot(x - h.x, z - h.z) < h.r) return true;
  }
  return false;
}

// the house panel (press H next to a house)
function openHouse(h) {
  houseOpen = h.id;
  document.exitPointerLock && document.exitPointerLock();
  $('housepanel').style.display = 'block';
  renderHousePanel();
}
function closeHouse() { houseOpen = -1; $('housepanel').style.display = 'none'; }
function houseAct(action, name) { ws.send(JSON.stringify({ type: 'house', id: houseOpen, action, name })); }
function renderHousePanel() {
  const h = houseData.find(x => x.id === houseOpen);
  if (!h) return closeHouse();
  const b = $('housebody'); b.innerHTML = '';
  const add = (tag, text, fn) => { const e = document.createElement(tag); e.textContent = text; if (fn) e.onclick = fn; b.appendChild(e); return e; };
  $('housetitle').textContent = h.owner ? (h.owner + "'s house") : 'Empty house';
  if (!h.owner) { add('button', 'Claim this house', () => houseAct('claim')); return; }
  if (h.owner !== me) { add('div', h.locked ? 'Locked. Only invited friends can enter.' : 'Open. Anyone can walk in.'); return; }
  add('button', h.locked ? 'Unlock house' : 'Lock house', () => houseAct(h.locked ? 'unlock' : 'lock'));
  add('button', 'Give up house', () => houseAct('abandon'));
  add('div', 'Invited friends:');
  h.invited.forEach(n => { const d = add('div', n + '  (tap to remove)', () => houseAct('uninvite', n)); d.className = 'inv'; d.style.cursor = 'pointer'; });
  const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = 'Friend name'; inp.id = 'invname';
  inp.addEventListener('keydown', e => e.stopPropagation());
  b.appendChild(inp);
  add('button', 'Invite', () => { const v = $('invname').value.trim(); if (v) houseAct('invite', v); });
}

function updateCoins(list) {
  const ids = {};
  list.forEach(c => {
    ids[c.id] = true;
    if (coinMeshes[c.id]) return;
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, 0.12, 16),
      new THREE.MeshLambertMaterial({ color: 0xffd700, emissive: 0x665500 })
    );
    m.rotation.x = Math.PI / 2;
    m.position.set(c.x, groundAt(c.x, c.z) + 1.2, c.z);
    scene.add(m);
    coinMeshes[c.id] = m;
  });
  Object.keys(coinMeshes).forEach(id => { if (!ids[id]) removeCoin(id); });
}
function removeCoin(id) { const m = coinMeshes[id]; if (m) { scene.remove(m); delete coinMeshes[id]; } }
function removeChest(id) { const m = chestMeshes[id]; if (m) { scene.remove(m); delete chestMeshes[id]; } }
// ---------- Avatars ----------
function makeAvatar(p) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.5), new THREE.MeshLambertMaterial({ color: p.color }));
  body.position.y = 1.15; g.add(body);
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.7, 0.4), new THREE.MeshLambertMaterial({ color: 0x37474f }));
  const legR = legL.clone(); legL.position.set(-0.22, 0.35, 0); legR.position.set(0.22, 0.35, 0); g.add(legL, legR);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshLambertMaterial({ color: p.skin }));
  head.position.y = 2.1; g.add(head);

  // arms, so emotes like waving have something to move
  const armMat = new THREE.MeshLambertMaterial({ color: p.color });
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.9, 0.3), armMat);
  const armR = armL.clone();
  armL.geometry.translate(0, -0.35, 0); armR.geometry = armL.geometry;
  armL.position.set(-0.6, 1.6, 0); armR.position.set(0.6, 1.6, 0);
  g.add(armL, armR);

  const fc = document.createElement('canvas'); fc.width = fc.height = 64;
  drawFace(fc.getContext('2d'), p.face);
  const ft = new THREE.CanvasTexture(fc);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.66), new THREE.MeshBasicMaterial({ map: ft, transparent: true }));
  face.position.set(0, 2.1, 0.355); g.add(face);

  addHat(g, p.hat);

  if (p.cape && p.cape !== 'none') {
    const col = p.cape === 'rainbow' ? 0xab47bc : CAPE_COLORS[p.cape];
    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.2, 0.06), new THREE.MeshLambertMaterial({ color: col }));
    cape.position.set(0, 1.2, -0.3); cape.rotation.x = 0.12; cape.name = 'cape';
    cape.userData.rainbow = p.cape === 'rainbow';
    g.add(cape);
  }
  g.userData = { legL, legR, armL, armR, body, appearance: JSON.stringify([p.color, p.skin, p.hat, p.face, p.cape]) };
  return g;
}

function drawFace(c, face) {
  c.clearRect(0, 0, 64, 64);
  c.fillStyle = '#222'; c.strokeStyle = '#222'; c.lineWidth = 4; c.lineCap = 'round';
  if (face === 'cool') {
    c.fillRect(8, 20, 20, 12); c.fillRect(36, 20, 20, 12); c.fillRect(26, 24, 12, 4);
  } else if (face === 'wink') {
    c.beginPath(); c.arc(20, 26, 4, 0, 7); c.fill();
    c.beginPath(); c.moveTo(38, 26); c.lineTo(52, 26); c.stroke();
  } else if (face === 'angry') {
    c.beginPath(); c.arc(20, 30, 4, 0, 7); c.arc(44, 30, 4, 0, 7); c.fill();
    c.beginPath(); c.moveTo(10, 18); c.lineTo(28, 24); c.moveTo(54, 18); c.lineTo(36, 24); c.stroke();
  } else {
    c.beginPath(); c.arc(20, 26, 4, 0, 7); c.arc(44, 26, 4, 0, 7); c.fill();
  }
  c.beginPath();
  if (face === 'angry') { c.arc(32, 52, 10, Math.PI * 1.1, Math.PI * 1.9); }
  else if (face === 'happy') { c.arc(32, 38, 14, 0.1 * Math.PI, 0.9 * Math.PI); c.fillStyle = '#c62828'; c.fill(); }
  else { c.arc(32, 38, 12, 0.15 * Math.PI, 0.85 * Math.PI); }
  c.stroke();
}

function addHat(g, hat) {
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  if (hat === 'cap') {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.25, 0.78), mat(0x1565c0)); a.position.y = 2.55;
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.08, 0.4), mat(0x0d47a1)); b.position.set(0, 2.45, 0.5);
    g.add(a, b);
  }
  if (hat === 'crown') {
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.25, 8), mat(0xffd600)); a.position.y = 2.55; g.add(a);
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 4), mat(0xffd600));
      const ang = i / 5 * Math.PI * 2; s.position.set(Math.cos(ang) * 0.33, 2.78, Math.sin(ang) * 0.33); g.add(s);
    }
  }
  if (hat === 'wizard') {
    const a = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.1, 10), mat(0x4527a0)); a.position.y = 3.0;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.06, 12), mat(0x311b92)); b.position.y = 2.47;
    g.add(a, b);
  }
  if (hat === 'party') {
    const a = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 10), mat(0xec407a)); a.position.y = 2.85; g.add(a);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mat(0xffee58)); b.position.y = 3.33; g.add(b);
  }
  if (hat === 'tophat') {
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.7, 12), mat(0x111111)); a.position.y = 2.8;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 12), mat(0x111111)); b.position.y = 2.47;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.12, 12), mat(0xc62828)); c.position.y = 2.55;
    g.add(a, b, c);
  }
  if (hat === 'halo') {
    const a = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.05, 8, 24), new THREE.MeshBasicMaterial({ color: 0xfff176 }));
    a.rotation.x = Math.PI / 2; a.position.y = 2.75; g.add(a);
  }
}

function nameTag(name) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.5)'; x.fillRect(0, 8, 256, 48);
  x.fillStyle = '#fff'; x.font = 'bold 28px Arial'; x.textAlign = 'center'; x.fillText(name, 128, 44);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(3, 0.75, 1); s.position.y = 3.7; return s;
}

// ---------- Speech bubbles ----------
function bubbleSprite(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(255,255,255,0.95)';
  x.beginPath(); x.roundRect(8, 8, 496, 90, 24); x.fill();
  x.beginPath(); x.moveTo(236, 96); x.lineTo(256, 122); x.lineTo(276, 96); x.fill();
  x.fillStyle = '#222'; x.font = 'bold 30px Arial'; x.textAlign = 'center';
  const t = text.length > 34 ? text.slice(0, 33) + '...' : text;
  x.fillText(t, 256, 63);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(5, 1.25, 1); s.position.y = 4.9; s.renderOrder = 10;
  return s;
}
function showBubble(name, text) {
  const target = name === me ? myAvatar : (others[name] && others[name].group);
  if (!target) return;
  if (bubbles[name]) { bubbles[name].parent && bubbles[name].parent.remove(bubbles[name].sprite); }
  const s = bubbleSprite(text);
  target.add(s);
  bubbles[name] = { sprite: s, parent: target, until: performance.now() + 5000 };
}

// ---------- Emotes ----------
function applyEmote(g, emote, t, moving) {
  const u = g.userData;
  if (!emote) { u.armL.rotation.set(0, 0, 0); u.armR.rotation.set(0, 0, 0); g.children.forEach(ch => {}); g.userData.sitting = false; return; }
  if (emote === 'wave') { u.armR.rotation.z = Math.PI - 0.4 + Math.sin(t * 12) * 0.5; u.armL.rotation.set(0, 0, 0); }
  if (emote === 'dance') {
    u.armL.rotation.z = -2.2 + Math.sin(t * 8) * 0.6; u.armR.rotation.z = 2.2 - Math.sin(t * 8) * 0.6;
    g.position.y += Math.abs(Math.sin(t * 8)) * 0.25; g.rotation.y += 0.08;
  }
  if (emote === 'cheer') { u.armL.rotation.z = -2.8; u.armR.rotation.z = 2.8; g.position.y += Math.abs(Math.sin(t * 10)) * 0.4; }
  if (emote === 'sit') { u.armL.rotation.x = -0.6; u.armR.rotation.x = -0.6; u.legL.rotation.x = -1.4; u.legR.rotation.x = -1.4; g.position.y -= 0.35; }
}

// ---------- Pet ----------
function makePet(kind) {
  const g = new THREE.Group();
  const col = PET_COLORS[kind] || 0xffffff;
  const mat = new THREE.MeshLambertMaterial({ color: col });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.8), mat); body.position.y = 0.4; g.add(body);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.38, 0.4), mat); head.position.set(0, 0.7, 0.45); g.add(head);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
  const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), eyeMat); e1.position.set(-0.1, 0.76, 0.66);
  const e2 = e1.clone(); e2.position.x = 0.1; g.add(e1, e2);
  for (const [x, z] of [[-0.18, -0.3], [0.18, -0.3], [-0.18, 0.3], [0.18, 0.3]]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.25, 0.12), mat); l.position.set(x, 0.12, z); g.add(l);
  }
  if (kind === 'dog' || kind === 'cat') {
    const ear1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.1), mat); ear1.position.set(-0.14, 0.97, 0.45);
    const ear2 = ear1.clone(); ear2.position.x = 0.14; g.add(ear1, ear2);
  }
  if (kind === 'bunny') {
    const ear1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.08), mat); ear1.position.set(-0.1, 1.05, 0.45);
    const ear2 = ear1.clone(); ear2.position.x = 0.1; g.add(ear1, ear2);
  }
  if (kind === 'dragon') {
    const wingMat = new THREE.MeshLambertMaterial({ color: 0x1b5e20 });
    const w1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.4), wingMat); w1.position.set(-0.45, 0.65, 0); w1.name = 'wingL';
    const w2 = w1.clone(); w2.position.x = 0.45; w2.name = 'wingR'; g.add(w1, w2);
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.2, 6), new THREE.MeshLambertMaterial({ color: 0xffeb3b })); horn.position.set(0, 1.0, 0.45); g.add(horn);
  }
  return g;
}
function rebuildPet() {
  if (pet) { scene.remove(pet); pet = null; }
  petKind = profile.pet || 'none';
  if (petKind === 'none') return;
  pet = makePet(petKind);
  pet.position.set(player.x + 1.5, player.y, player.z + 1.5);
  scene.add(pet);
}

function syncPlayers(list) {
  const seen = {};
  list.forEach(p => {
    if (p.name === me) { profile.color = p.color; profile.skin = p.skin; profile.hat = p.hat; profile.face = p.face; profile.cape = p.cape; profile.trail = p.trail; profile.pet = p.pet; if (petKind !== (p.pet || 'none')) rebuildPet(); drawPreview(); return; }
    seen[p.name] = true;
    let o = others[p.name];
    const sig = JSON.stringify([p.color, p.skin, p.hat, p.face, p.cape]);
    if (o && o.group.userData.appearance !== sig) { scene.remove(o.group); o = null; delete others[p.name]; }
    if (!o) {
      const g = makeAvatar(p);
      g.add(nameTag(p.name));
      g.position.set(p.x, p.y, p.z);
      scene.add(g);
      o = others[p.name] = { group: g, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, trail: p.trail, emote: null, pet: null, petKind: 'none' };
    }
    o.tx = p.x; o.ty = p.y; o.tz = p.z; o.tyaw = p.yaw; o.trail = p.trail; o.emote = p.emote;
    if (o.petKind !== (p.pet || 'none')) {
      if (o.pet) scene.remove(o.pet);
      o.petKind = p.pet || 'none';
      o.pet = o.petKind === 'none' ? null : makePet(o.petKind);
      if (o.pet) { o.pet.position.set(p.x + 1.5, p.y, p.z + 1.5); scene.add(o.pet); }
    }
  });
  Object.keys(others).forEach(n => { if (!seen[n]) { scene.remove(others[n].group); if (others[n].pet) scene.remove(others[n].pet); delete others[n]; } });
  $('online').textContent = list.length;
}

function spawnParticle(x, y, z, kind) {
  const color = kind === 'fire' ? (Math.random() < 0.5 ? 0xff7043 : 0xffca28) : kind === 'hearts' ? 0xff4081 : 0xfff59d;
  const m = new THREE.Mesh(new THREE.SphereGeometry(kind === 'hearts' ? 0.14 : 0.1, 6, 6), new THREE.MeshBasicMaterial({ color, transparent: true }));
  m.position.set(x + (Math.random() - 0.5) * 0.5, y + 0.3, z + (Math.random() - 0.5) * 0.5);
  m.userData = { life: 1, vy: 0.6 + Math.random() };
  scene.add(m); particles.push(m);
}

// ---------- Character preview ----------
let pScene, pCam, pRen, pAvatar;
function setupPreview() {
  pRen = new THREE.WebGLRenderer({ canvas: $('preview'), antialias: true, alpha: false });
  pRen.setSize(280, 340, false);
  pScene = new THREE.Scene(); pScene.background = new THREE.Color(0x9bd0f0);
  pScene.add(new THREE.HemisphereLight(0xffffff, 0x667766, 1.1));
  const d = new THREE.DirectionalLight(0xffffff, 0.6); d.position.set(2, 4, 3); pScene.add(d);
  pCam = new THREE.PerspectiveCamera(40, 280 / 340, 0.1, 50);
  pCam.position.set(0, 1.8, 6.2); pCam.lookAt(0, 1.7, 0);
  drawPreview();
}
function drawPreview() {
  if (!pScene) return;
  if (pAvatar) pScene.remove(pAvatar);
  pAvatar = makeAvatar(profile); pScene.add(pAvatar);
}

// ---------- Customizer UI ----------
function refreshUI() {
  $('chestcount').textContent = profile.openedChests.length + ' / ' + (world.chests.length + world.caveTreasure.length);
  $('coins').textContent = profile.coins;
  const send = (k, v) => ws.send(JSON.stringify({ type: 'customize', [k]: v }));
  function swatches(id, list, unlocked, cur, key) {
    const el = $(id); el.innerHTML = '';
    list.forEach(v => {
      const s = document.createElement('span');
      s.className = 'swatch' + (v === cur ? ' sel' : '') + (unlocked.includes(v) ? '' : ' locked');
      s.style.background = v;
      s.onclick = () => unlocked.includes(v) && send(key, v);
      el.appendChild(s);
    });
  }
  function options(id, list, unlocked, cur, key) {
    const el = $(id); el.innerHTML = '';
    list.forEach(v => {
      const b = document.createElement('button');
      b.className = 'opt' + (v === cur ? ' sel' : '') + (unlocked.includes(v) ? '' : ' locked');
      b.textContent = v;
      if (!unlocked.includes(v)) b.disabled = true;
      b.onclick = () => send(key, v);
      el.appendChild(b);
    });
  }
  swatches('colors', COLORS, profile.unlockedColors, profile.color, 'color');
  swatches('skins', SKINS, SKINS, profile.skin, 'skin');
  options('hats', HATS, profile.unlockedHats, profile.hat, 'hat');
  options('faces', FACES, profile.unlockedFaces, profile.face, 'face');
  options('capes', CAPES, profile.unlockedCapes, profile.cape, 'cape');
  options('trails', TRAILS, profile.unlockedTrails, profile.trail, 'trail');

  // pets: owned ones can be picked, common ones you don't own show a coin price, deep cave ones stay locked
  const pe = $('pets'); pe.innerHTML = '';
  PETS.forEach(v => {
    const owned = profile.unlockedPets.includes(v);
    const price = world.petPrices[v];
    const b = document.createElement('button');
    b.className = 'opt' + (v === profile.pet ? ' sel' : '') + (owned || price ? '' : ' locked');
    b.textContent = owned || !price ? v : v + ' (' + price + ' coins)';
    if (!owned && !price) b.disabled = true;
    b.onclick = () => owned ? send('pet', v) : ws.send(JSON.stringify({ type: 'buypet', pet: v }));
    pe.appendChild(b);
  });
}
function openCustomize(force) {
  customizeOpen = force === true ? true : !customizeOpen;
  $('customize').style.display = customizeOpen ? 'block' : 'none';
  if (customizeOpen) { document.exitPointerLock && document.exitPointerLock(); refreshUI(); }
}
function toggleCustomize() { openCustomize(); }

// ---------- Input ----------
$('click').addEventListener('click', () => {
  if (customizeOpen || houseOpen >= 0) return;
  renderer.domElement.requestPointerLock();
});
document.addEventListener('pointerlockchange', () => {
  $('click').style.display = document.pointerLockElement ? 'none' : 'flex';
});
document.addEventListener('mousemove', e => {
  if (!document.pointerLockElement) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch -= e.movementY * 0.0022;
  player.pitch = Math.max(-1.4, Math.min(1.4, player.pitch));
});
addEventListener('keydown', e => {
  if (!world) return;
  if (document.activeElement === $('chatbox')) {
    if (e.key === 'Enter') {
      const v = $('chatbox').value.trim();
      if (v) ws.send(JSON.stringify({ type: 'chat', text: v }));
      closeChat();
    }
    if (e.key === 'Escape') closeChat();
    return;
  }
  if (document.activeElement && document.activeElement.id === 'invname') return;
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'c') openCustomize();
  if ((k === 't' || k === 'enter') && !customizeOpen && houseOpen < 0) { e.preventDefault(); openChat(); }
  if (k === ' ') e.preventDefault();
  if (customizeOpen || houseOpen >= 0) return;
  if (EMOTE_KEYS[k]) { ws.send(JSON.stringify({ type: 'emote', emote: EMOTE_KEYS[k] })); myEmote = EMOTE_KEYS[k]; myEmoteUntil = performance.now() + 3000; }
  if (k === 'f' && nearLakeEdge(player.x, player.z) && !fishing) { fishing = true; flash('Casting your line...'); setTimeout(() => ws.send(JSON.stringify({ type: 'fish' })), 1200 + Math.random() * 1500); }
  else if (k === 'f' && !nearLakeEdge(player.x, player.z)) flash('Stand at the edge of the lake to fish.');
  if (k === 'h') { const h = houseNear(player.x, player.z); if (h) openHouse(h); else flash('No house nearby.'); }
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function openChat() { document.exitPointerLock && document.exitPointerLock(); $('chatbox').style.display = 'block'; $('chatbox').focus(); }
function closeChat() { $('chatbox').value = ''; $('chatbox').style.display = 'none'; $('chatbox').blur(); }

function blockedAt(x, z) {
  for (const o of world.obstacles) {
    const dx = x - o.x, dz = z - o.z, r = o.r + 0.5;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return houseBlockedAt(x, z);
}

// ---------- Game loop ----------
let lastSent = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  const now = performance.now();

  // movement
  const canMove = !customizeOpen && houseOpen < 0 && document.activeElement !== $('chatbox');
  let fx = 0, fz = 0;
  if (canMove) {
    if (keys['w'] || keys['arrowup']) fz -= 1;
    if (keys['s'] || keys['arrowdown']) fz += 1;
    if (keys['a'] || keys['arrowleft']) fx -= 1;
    if (keys['d'] || keys['arrowright']) fx += 1;
  }
  const moving = !!(fx || fz);

  // sprint stamina: drains while sprinting, refills while not, and you must recover before sprinting again
  const wantSprint = keys['shift'] && moving && canMove;
  if (exhausted && stamina > 30) exhausted = false;
  const sprinting = wantSprint && !exhausted && stamina > 0;
  if (sprinting) { stamina -= 25 * dt; if (stamina <= 0) { stamina = 0; exhausted = true; } }
  else stamina = Math.min(100, stamina + (moving ? 12 : 22) * dt);
  $('stambar').style.width = stamina + '%';
  $('stambar').style.background = exhausted ? '#e53935' : stamina < 30 ? '#ffb300' : '#66bb6a';

  const speed = (sprinting ? 15 : 9) * (inLake(player.x, player.z) ? 0.5 : 1);
  if (moving) {
    const len = Math.hypot(fx, fz); fx /= len; fz /= len;
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const dx = (fx * cos + fz * sin) * speed * dt;
    const dz = (-fx * sin + fz * cos) * speed * dt;
    if (!blockedAt(player.x + dx, player.z)) player.x += dx;
    if (!blockedAt(player.x, player.z + dz)) player.z += dz;
    myEmote = null; fishing = fishing && false;
  }
  const lim = world.size / 2 - 2;
  player.x = Math.max(-lim, Math.min(lim, player.x));
  player.z = Math.max(-lim, Math.min(lim, player.z));
  const gy = groundAt(player.x, player.z);
  if (canMove && keys[' '] && player.onGround) { player.vy = 9; player.onGround = false; }
  player.vy -= 24 * dt;
  player.y += player.vy * dt;
  if (player.y <= gy) { player.y = gy; player.vy = 0; player.onGround = true; }

  // camera
  camera.position.set(player.x, player.y + 2.0, player.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;

  // day and night (a full cycle every 4 minutes), with lanterns that glow at night and inside caves
  const cyc = (t % 240) / 240 * Math.PI * 2;
  const day = Math.max(0, Math.sin(cyc) * 0.5 + 0.55);
  inCave = caveAt(player.x, player.z);
  const caveAmount = inCave >= 0 ? 1 : 0;
  const skyLight = 0.06 + day * 0.5;
  const sky = new THREE.Color().setHSL(0.58, 0.55, caveAmount ? 0.02 : skyLight);
  scene.background = sky; scene.fog.color = sky;
  window.sun.intensity = caveAmount ? 0.03 : 0.15 + day * 0.8;
  window.sun.position.set(Math.cos(cyc) * 200, Math.sin(cyc) * 200 + 40, 50);
  const lanternPower = caveAmount ? 1.8 : (day < 0.35 ? 1.4 : 0.15);
  caveLights.forEach((l, i) => { l.intensity += (lanternPower * (0.9 + Math.sin(t * 6 + i) * 0.1) - l.intensity) * Math.min(1, dt * 4); });
  $('cavedark').style.opacity = caveAmount ? 0.55 : 0;
  if (inCave !== animate.lastCave) { animate.lastCave = inCave; if (inCave >= 0) flash('You step into the cave. Follow the lanterns.'); }

  // prompts
  let prompt = '';
  if (nearLakeEdge(player.x, player.z)) prompt = 'Press F to fish';
  else { const h = houseNear(player.x, player.z); if (h) prompt = h.owner ? 'Press H for ' + h.owner + "'s house" : 'Press H to claim this house'; }
  $('prompt').textContent = prompt;

  (initThree.clouds || []).forEach(c => { c.position.x += c.userData.speed * dt; if (c.position.x > world.size / 2) c.position.x = -world.size / 2; });
  Object.values(coinMeshes).forEach(m => { m.rotation.z += dt * 3; });
  Object.values(chestMeshes).forEach((m, i) => { m.rotation.y += dt * 0.6; m.children[0].position.y = Math.sin(t * 2 + i) * 0.05; });

  // other players glide to their latest position and play their emotes
  Object.values(others).forEach(o => {
    const g = o.group;
    const dx = o.tx - g.position.x, dz = o.tz - g.position.z;
    const sp = Math.hypot(dx, dz);
    g.position.x += dx * Math.min(1, dt * 10);
    g.position.y += (o.ty - g.position.y) * Math.min(1, dt * 10);
    g.position.z += dz * Math.min(1, dt * 10);
    let dy = o.tyaw - g.rotation.y; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    g.rotation.y += dy * Math.min(1, dt * 10);
    const sw = Math.sin(t * 10) * Math.min(1, sp * 4) * 0.6;
    g.userData.legL.rotation.x = sw; g.userData.legR.rotation.x = -sw;
    const cape = g.getObjectByName('cape');
    if (cape) { cape.rotation.x = 0.12 + Math.min(0.6, sp * 0.8); if (cape.userData.rainbow) cape.material.color.setHSL((t * 0.3) % 1, 0.8, 0.55); }
    g.userData.armL.rotation.set(0, 0, 0); g.userData.armR.rotation.set(0, 0, 0);
    if (o.emote) applyEmote(g, o.emote, t, sp > 0.05);
    if (o.trail && o.trail !== 'none' && sp > 0.05 && Math.random() < 0.5) spawnParticle(g.position.x, g.position.y, g.position.z, o.trail);
    followPet(o.pet, g.position.x, g.position.y, g.position.z, dt, t);
  });

  // my own pet follows me
  followPet(pet, player.x, player.y, player.z, dt, t);

  // my own trail
  if (profile.trail && profile.trail !== 'none' && moving) {
    trailTimer += dt;
    if (trailTimer > 0.05) { trailTimer = 0; spawnParticle(player.x, player.y, player.z, profile.trail); }
  }

  // my own avatar is only used to carry my speech bubble, so keep it at my feet, hidden from my own camera
  if (myAvatar) { myAvatar.position.set(player.x, player.y, player.z); if (!myAvatar.parent) scene.add(myAvatar); myAvatar.visible = false; }
  if (myAvatar && bubbles[me] && bubbles[me].sprite.parent === myAvatar) { /* bubble shows on others' screens; mine is shown in the chat log */ }

  // speech bubbles fade
  Object.keys(bubbles).forEach(n => {
    const b = bubbles[n];
    if (now > b.until) { b.parent && b.parent.remove(b.sprite); delete bubbles[n]; }
  });

  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.userData.life -= dt * 1.4;
    p.position.y += p.userData.vy * dt;
    p.material.opacity = Math.max(0, p.userData.life);
    if (p.userData.life <= 0) { scene.remove(p); particles.splice(i, 1); }
  }

  // tell the server where I am
  if (now - lastSent > 66 && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'pos', x: +player.x.toFixed(2), y: +player.y.toFixed(2), z: +player.z.toFixed(2), yaw: +player.yaw.toFixed(2) }));
    lastSent = now;
  }

  renderer.render(scene, camera);
  if (customizeOpen && pAvatar) { pAvatar.rotation.y += dt * 0.8; pRen.render(pScene, pCam); }
}

// pets trot after their owner, stopping a couple of steps behind
function followPet(p, ox, oy, oz, dt, t) {
  if (!p) return;
  const dx = ox - p.position.x, dz = oz - p.position.z;
  const d = Math.hypot(dx, dz);
  if (d > 40) { p.position.set(ox + 1.5, oy, oz + 1.5); return; }
  if (d > 2.2) {
    const step = Math.min(d - 2, (d > 6 ? 16 : 8) * dt);
    p.position.x += dx / d * step; p.position.z += dz / d * step;
    p.rotation.y = Math.atan2(dx, dz);
    p.position.y = groundAt(p.position.x, p.position.z) + Math.abs(Math.sin(t * 14)) * 0.12;
  } else {
    p.position.y = groundAt(p.position.x, p.position.z);
  }
  const wl = p.getObjectByName('wingL'), wr = p.getObjectByName('wingR');
  if (wl && wr) { wl.rotation.z = Math.sin(t * 10) * 0.5; wr.rotation.z = -Math.sin(t * 10) * 0.5; }
}
</script>
</body>
</html>`;

app.get('/', (req, res) => res.type('html').send(PAGE));
// ---------- Live game ----------
const online = new Map(); // ws -> player state

function profileOf(u) {
  return {
    color: u.color, skin: u.skin, hat: u.hat, face: u.face, cape: u.cape, trail: u.trail, pet: u.pet,
    unlockedColors: u.unlockedColors, unlockedHats: u.unlockedHats, unlockedFaces: u.unlockedFaces,
    unlockedCapes: u.unlockedCapes, unlockedTrails: u.unlockedTrails, unlockedPets: u.unlockedPets,
    openedChests: u.openedChests, coins: u.coins
  };
}

function housesPublic() {
  return houses.map(h => ({ id: h.id, x: h.x, z: h.z, r: h.r, owner: h.owner, locked: h.locked, invited: h.invited }));
}

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const ws of online.keys()) if (ws.readyState === 1) ws.send(text);
}
function sendTo(name, msg) {
  const text = JSON.stringify(msg);
  for (const [ws, p] of online) if (p.name === name && ws.readyState === 1) ws.send(text);
}

function playersList() {
  return [...online.values()].map(p => {
    const u = db.users[p.name];
    return {
      name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
      color: u.color, skin: u.skin, hat: u.hat, face: u.face, cape: u.cape, trail: u.trail, pet: u.pet,
      emote: p.emote && Date.now() < p.emoteUntil ? p.emote : null
    };
  });
}

let dirty = false;
setInterval(() => {
  if (dirty) { broadcast({ type: 'players', players: playersList() }); dirty = false; }
}, 66);

setInterval(() => {
  const now = Date.now();
  let changed = false;
  coins.forEach(c => { if (c.taken && now - c.taken > 40000) { c.taken = 0; changed = true; } });
  if (changed) broadcast({ type: 'coins', coins: activeCoins() });
}, 5000);

// Can this player stand at (x, z)? Locked houses keep out everyone except owner and invited friends.
function houseBlocks(name, x, z) {
  for (const h of houses) {
    if (!h.locked || !h.owner) continue;
    if (h.owner === name || h.invited.includes(name)) continue;
    if (Math.hypot(x - h.x, z - h.z) < h.r) return true;
  }
  return false;
}

function giveReward(u, r) {
  if (r.type === 'color' && !u.unlockedColors.includes(r.value)) u.unlockedColors.push(r.value);
  if (r.type === 'hat' && !u.unlockedHats.includes(r.value)) u.unlockedHats.push(r.value);
  if (r.type === 'face' && !u.unlockedFaces.includes(r.value)) u.unlockedFaces.push(r.value);
  if (r.type === 'cape' && !u.unlockedCapes.includes(r.value)) u.unlockedCapes.push(r.value);
  if (r.type === 'trail' && !u.unlockedTrails.includes(r.value)) u.unlockedTrails.push(r.value);
  if (r.type === 'pet' && !u.unlockedPets.includes(r.value)) u.unlockedPets.push(r.value);
}

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const t = db.tokens[m.token];
      if (!t || !db.users[t.name]) return ws.send(JSON.stringify({ type: 'error', text: 'Please log in again.' }));
      for (const [other, p] of online) if (p.name === t.name) { other.close(); online.delete(other); }
      const y = groundAt(spawn.x, spawn.z);
      online.set(ws, { name: t.name, x: spawn.x, y, z: spawn.z, yaw: 0, emote: null, emoteUntil: 0, lastFish: 0, lastEmote: 0, lastChat: 0 });
      const u = db.users[t.name];
      ws.send(JSON.stringify({
        type: 'welcome', me: t.name, size: SIZE, lake, spawn, obstacles, caves,
        houses: housesPublic(), petPrices: PET_PRICES,
        chests: chests.map(c => ({ id: c.id, x: c.x, z: c.z, reward: c.reward })),
        caveTreasure: caveTreasure.map(c => ({ id: c.id, x: c.x, z: c.z, reward: c.reward })),
        coins: activeCoins(), profile: profileOf(u)
      }));
      dirty = true;
      return;
    }

    const me = online.get(ws);
    if (!me) return;
    const u = db.users[me.name];

    if (m.type === 'pos') {
      const x = Number(m.x), y = Number(m.y), z = Number(m.z), yaw = Number(m.yaw);
      if (![x, y, z, yaw].every(Number.isFinite)) return;
      if (Math.hypot(x - me.x, z - me.z) > 8) return;
      if (Math.abs(x) > SIZE / 2 || Math.abs(z) > SIZE / 2) return;
      if (blockedAt(x, z)) return;
      if (houseBlocks(me.name, x, z)) return;
      me.x = x; me.y = y; me.z = z; me.yaw = yaw;
      dirty = true;

      // surface chests
      const chest = chests.find(c => !u.openedChests.includes(c.id) && Math.hypot(c.x - x, c.z - z) < 2.5);
      if (chest) {
        u.openedChests.push(chest.id);
        giveReward(u, chest.reward);
        u.coins += 5;
        save();
        ws.send(JSON.stringify({ type: 'chest', chest: { id: chest.id, reward: chest.reward }, profile: profileOf(u) }));
      }

      // deep cave treasure
      const deep = caveTreasure.find(c => !u.openedChests.includes(c.id) && Math.hypot(c.x - x, c.z - z) < 2.5);
      if (deep) {
        u.openedChests.push(deep.id);
        giveReward(u, deep.reward);
        u.coins += 20;
        save();
        ws.send(JSON.stringify({ type: 'chest', chest: { id: deep.id, reward: deep.reward }, profile: profileOf(u) }));
      }

      // coins
      const coin = coins.find(c => !c.taken && Math.hypot(c.x - x, c.z - z) < 2);
      if (coin) {
        coin.taken = Date.now();
        u.coins += 1;
        save();
        ws.send(JSON.stringify({ type: 'coinget', id: coin.id, total: u.coins }));
        broadcast({ type: 'coins', coins: activeCoins() });
      }
    }

    if (m.type === 'customize') {
      if (m.color && COLORS.includes(m.color) && u.unlockedColors.includes(m.color)) u.color = m.color;
      if (m.skin && SKINS.includes(m.skin)) u.skin = m.skin;
      if (m.hat && HATS.includes(m.hat) && u.unlockedHats.includes(m.hat)) u.hat = m.hat;
      if (m.face && FACES.includes(m.face) && u.unlockedFaces.includes(m.face)) u.face = m.face;
      if (m.cape && CAPES.includes(m.cape) && u.unlockedCapes.includes(m.cape)) u.cape = m.cape;
      if (m.trail && TRAILS.includes(m.trail) && u.unlockedTrails.includes(m.trail)) u.trail = m.trail;
      if (m.pet && PETS.includes(m.pet) && u.unlockedPets.includes(m.pet)) u.pet = m.pet;
      save();
      ws.send(JSON.stringify({ type: 'profile', profile: profileOf(u) }));
      dirty = true;
    }

    // buy a common pet with coins
    if (m.type === 'buypet') {
      const price = PET_PRICES[m.pet];
      if (price && !u.unlockedPets.includes(m.pet) && u.coins >= price) {
        u.coins -= price;
        u.unlockedPets.push(m.pet);
        save();
        ws.send(JSON.stringify({ type: 'profile', profile: profileOf(u) }));
        ws.send(JSON.stringify({ type: 'coinget', id: -1, total: u.coins }));
      }
    }

    // chat and speech bubbles
    if (m.type === 'chat') {
      const now = Date.now();
      if (now - me.lastChat < 400) return;
      me.lastChat = now;
      const text = String(m.text || '').slice(0, 80);
      if (text) broadcast({ type: 'chat', name: me.name, text });
    }

    // emotes
    if (m.type === 'emote') {
      const now = Date.now();
      if (now - me.lastEmote < 800) return;
      if (!EMOTES.includes(m.emote)) return;
      me.lastEmote = now;
      me.emote = m.emote;
      me.emoteUntil = now + 3000;
      dirty = true;
      setTimeout(() => { dirty = true; }, 3100);
    }

    // fishing
    if (m.type === 'fish') {
      const now = Date.now();
      if (now - me.lastFish < 4000) return;
      if (!nearLakeEdge(me.x, me.z)) return ws.send(JSON.stringify({ type: 'fishresult', ok: false, text: 'Stand at the edge of the lake to fish.' }));
      me.lastFish = now;
      const f = rollFish();
      u.coins += f.coins;
      save();
      ws.send(JSON.stringify({ type: 'fishresult', ok: true, name: f.name, coins: f.coins, total: u.coins }));
    }

    // houses: claim, lock, unlock, invite, uninvite
    if (m.type === 'house') {
      const h = houses[Number(m.id)];
      if (!h) return;
      if (m.action === 'claim') {
        const already = houses.some(x => x.owner === me.name);
        if (h.owner || already) return ws.send(JSON.stringify({ type: 'housemsg', text: h.owner ? 'That house is already owned.' : 'You already own a house.' }));
        if (Math.hypot(me.x - h.x, me.z - h.z) > h.r + 4) return;
        h.owner = me.name;
      } else if (h.owner === me.name) {
        if (m.action === 'lock') h.locked = true;
        if (m.action === 'unlock') h.locked = false;
        if (m.action === 'invite') {
          const friend = String(m.name || '').slice(0, 16);
          if (db.users[friend] && friend !== me.name && !h.invited.includes(friend)) h.invited.push(friend);
        }
        if (m.action === 'uninvite') h.invited = h.invited.filter(n => n !== String(m.name));
        if (m.action === 'abandon') { h.owner = null; h.locked = false; h.invited = []; }
      } else return;
      broadcast({ type: 'houses', houses: housesPublic() });
    }
  });

  ws.on('close', () => {
    online.delete(ws);
    dirty = true;
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chest Explorer 3D running on port ' + PORT));
