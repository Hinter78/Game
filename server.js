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

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chest Explorer 3D</title>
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
  <div id="cross"></div>
  <div id="hud"><span id="who"></span> | Chests: <span id="chestcount">0</span> | Coins: <span id="coins">0</span> | Online: <span id="online">1</span></div>
  <div id="note"></div>
  <div id="log"></div>
  <input type="text" id="chatbox" placeholder="Type a message, Enter to send">
  <div id="help">WASD move | Shift run | Space jump | Mouse look | C customize | T chat | Esc free mouse</div>
  <div id="click">Click to play</div>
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
const CAPE_COLORS = { red:0xc62828, blue:0x1565c0, gold:0xffc107, rainbow:0xab47bc };

// ---------- State ----------
let ws, me, world = null, profile = null, customizeOpen = false, chatOpen = false;
let scene, camera, renderer, clock;
const others = {};      // name -> { group, tx, ty, tz, tyaw, look }
const chestMeshes = {}; // id -> mesh
const coinMeshes = {};  // id -> mesh
const keys = {};
const player = { x:0, y:0, z:0, vy:0, yaw:0, pitch:0, onGround:true };
let myAvatar = null, trailTimer = 0;
const particles = [];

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
    me = m.me; world = m; profile = m.profile;
    player.x = m.spawn.x; player.z = m.spawn.z; player.y = groundAt(player.x, player.z);
    $('who').textContent = me;
    initThree();
    refreshUI();
    animate();
  }
  if (m.type === 'players') syncPlayers(m.players);
  if (m.type === 'coins') { updateCoins(m.coins); }
  if (m.type === 'chest') {
    profile = m.profile; refreshUI(); removeChest(m.chest.id);
    flash('Chest opened! You unlocked a new ' + m.chest.reward.type + ': ' + m.chest.reward.value);
    document.exitPointerLock && document.exitPointerLock();
    setTimeout(() => openCustomize(true), 250);
  }
  if (m.type === 'coinget') { profile.coins = m.total; $('coins').textContent = m.total; removeCoin(m.id); }
  if (m.type === 'chat') {
    const d = document.createElement('div');
    d.textContent = m.name + ': ' + m.text;
    $('log').appendChild(d);
    while ($('log').children.length > 6) $('log').removeChild($('log').firstChild);
  }
  if (m.type === 'error') { $('note').textContent = m.text; logout(); }
}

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

  // terrain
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
    else c.setHSL(0.27 + Math.sin(x * 0.05) * 0.02, 0.5, 0.33 + (h + 6) * 0.012);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));

  // lake
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(world.lake.r, 48),
    new THREE.MeshLambertMaterial({ color: 0x2a8fd6, transparent: true, opacity: 0.8 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(world.lake.x, groundAt(world.lake.x, world.lake.z) - 0.6, world.lake.z);
  scene.add(lake);

  // trees and rocks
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

  // chests
  world.chests.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1, 1.1), new THREE.MeshLambertMaterial({ color: 0x8d5a2b }));
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.4, 1.2), new THREE.MeshLambertMaterial({ color: 0xa8702f }));
    lid.position.y = 0.7;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.1, 1.25), new THREE.MeshLambertMaterial({ color: 0xffca28 }));
    band.position.y = 0.3;
    const glow = new THREE.PointLight(0xffd54f, 1.2, 14);
    glow.position.y = 1.5;
    g.add(body, lid, band, glow);
    g.position.set(c.x, groundAt(c.x, c.z) + 0.5, c.z);
    scene.add(g);
    chestMeshes[c.id] = g;
  });

  updateCoins(world.coins);

  // clouds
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
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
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

  // face drawn on a little canvas texture on the front of the head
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
  g.userData = { legL, legR, appearance: JSON.stringify([p.color, p.skin, p.hat, p.face, p.cape]) };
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
  x.fillStyle = '#fff'; x.font = 'bold 32px Arial'; x.textAlign = 'center'; x.fillText(name, 128, 44);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  s.scale.set(3, 0.75, 1); s.position.y = 3.7; return s;
}

function syncPlayers(list) {
  const seen = {};
  list.forEach(p => {
    if (p.name === me) { profile.color = p.color; profile.skin = p.skin; profile.hat = p.hat; profile.face = p.face; profile.cape = p.cape; profile.trail = p.trail; drawPreview(); return; }
    seen[p.name] = true;
    let o = others[p.name];
    const sig = JSON.stringify([p.color, p.skin, p.hat, p.face, p.cape]);
    if (o && o.group.userData.appearance !== sig) { scene.remove(o.group); o = null; delete others[p.name]; }
    if (!o) {
      const g = makeAvatar(p);
      g.add(nameTag(p.name));
      g.position.set(p.x, p.y, p.z);
      scene.add(g);
      o = others[p.name] = { group: g, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, trail: p.trail, moving: 0 };
    }
    o.tx = p.x; o.ty = p.y; o.tz = p.z; o.tyaw = p.yaw; o.trail = p.trail;
  });
  Object.keys(others).forEach(n => { if (!seen[n]) { scene.remove(others[n].group); delete others[n]; } });
  $('online').textContent = list.length;
}

// ---------- Trail particles ----------
function spawnParticle(x, y, z, kind) {
  const color = kind === 'fire' ? (Math.random() < 0.5 ? 0xff7043 : 0xffca28) : kind === 'hearts' ? 0xff4081 : 0xfff59d;
  const m = new THREE.Mesh(new THREE.SphereGeometry(kind === 'hearts' ? 0.14 : 0.1, 6, 6), new THREE.MeshBasicMaterial({ color, transparent: true }));
  m.position.set(x + (Math.random() - 0.5) * 0.5, y + 0.3, z + (Math.random() - 0.5) * 0.5);
  m.userData = { life: 1, vy: 0.6 + Math.random() };
  scene.add(m); particles.push(m);
}

// ---------- Character preview in the customizer ----------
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
  $('chestcount').textContent = profile.openedChests.length + ' / ' + world.chests.length;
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
}
function openCustomize(force) {
  customizeOpen = force === true ? true : !customizeOpen;
  $('customize').style.display = customizeOpen ? 'block' : 'none';
  if (customizeOpen) { document.exitPointerLock && document.exitPointerLock(); refreshUI(); }
}
function toggleCustomize() { openCustomize(); }

// ---------- Input ----------
$('click').addEventListener('click', () => {
  if (customizeOpen) return;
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
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'c') openCustomize();
  if ((k === 't' || k === 'enter') && !customizeOpen) { e.preventDefault(); openChat(); }
  if (k === ' ') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function openChat() { document.exitPointerLock && document.exitPointerLock(); $('chatbox').style.display = 'block'; $('chatbox').focus(); }
function closeChat() { $('chatbox').value = ''; $('chatbox').style.display = 'none'; $('chatbox').blur(); }

// ---------- Game loop ----------
let lastSent = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;

  // movement
  const canMove = !customizeOpen && document.activeElement !== $('chatbox');
  let fx = 0, fz = 0;
  if (canMove) {
    if (keys['w'] || keys['arrowup']) fz -= 1;
    if (keys['s'] || keys['arrowdown']) fz += 1;
    if (keys['a'] || keys['arrowleft']) fx -= 1;
    if (keys['d'] || keys['arrowright']) fx += 1;
  }
  const speed = (keys['shift'] ? 15 : 9) * (inLake(player.x, player.z) ? 0.5 : 1);
  let moving = false;
  if (fx || fz) {
    const len = Math.hypot(fx, fz); fx /= len; fz /= len;
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const dx = (fx * cos + fz * sin) * speed * dt;
    const dz = (-fx * sin + fz * cos) * speed * dt;
    if (!blockedAt(player.x + dx, player.z)) player.x += dx;
    if (!blockedAt(player.x, player.z + dz)) player.z += dz;
    moving = true;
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

  // day and night (a full cycle every 4 minutes)
  const cyc = (t % 240) / 240 * Math.PI * 2;
  const day = Math.max(0, Math.sin(cyc) * 0.5 + 0.55);
  const sky = new THREE.Color().setHSL(0.58, 0.55, 0.06 + day * 0.5);
  scene.background = sky; scene.fog.color = sky;
  window.sun.intensity = 0.15 + day * 0.8;
  window.sun.position.set(Math.cos(cyc) * 200, Math.sin(cyc) * 200 + 40, 50);

  // clouds drift
  (initThree.clouds || []).forEach(c => { c.position.x += c.userData.speed * dt; if (c.position.x > world.size / 2) c.position.x = -world.size / 2; });

  // spin coins and chests
  Object.values(coinMeshes).forEach(m => { m.rotation.z += dt * 3; });
  Object.values(chestMeshes).forEach((m, i) => { m.rotation.y += dt * 0.6; m.children[0].position.y = Math.sin(t * 2 + i) * 0.05; });

  // my own pickups are checked on the server, but show a hint when near a chest
  // other players glide to their latest position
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
    if (o.trail && o.trail !== 'none' && sp > 0.05 && Math.random() < 0.5) spawnParticle(g.position.x, g.position.y, g.position.z, o.trail);
  });

  // my own trail
  if (profile.trail && profile.trail !== 'none' && moving) {
    trailTimer += dt;
    if (trailTimer > 0.05) { trailTimer = 0; spawnParticle(player.x, player.y, player.z, profile.trail); }
  }

  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.userData.life -= dt * 1.4;
    p.position.y += p.userData.vy * dt;
    p.material.opacity = Math.max(0, p.userData.life);
    if (p.userData.life <= 0) { scene.remove(p); particles.splice(i, 1); }
  }

  // tell the server where I am
  const now = performance.now();
  if (now - lastSent > 66 && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'pos', x: +player.x.toFixed(2), y: +player.y.toFixed(2), z: +player.z.toFixed(2), yaw: +player.yaw.toFixed(2) }));
    lastSent = now;
  }

  renderer.render(scene, camera);

  // spin the preview
  if (customizeOpen && pAvatar) { pAvatar.rotation.y += dt * 0.8; pRen.render(pScene, pCam); }
}

function blockedAt(x, z) {
  for (const o of world.obstacles) {
    const dx = x - o.x, dz = z - o.z, r = o.r + 0.5;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}
</script>
</body>
</html>`;

app.get('/', (req, res) => res.type('html').send(PAGE));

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

// A small seeded random so the world is the same every time the server starts
let seed = 12345;
function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }

const obstacles = [];
while (obstacles.length < 260) {
  const x = (rnd() - 0.5) * (SIZE - 20);
  const z = (rnd() - 0.5) * (SIZE - 20);
  if (inLake(x, z)) continue;
  if (Math.hypot(x - spawn.x, z - spawn.z) < 12) continue;
  const tree = rnd() < 0.75;
  const s = 0.8 + rnd() * 0.8;
  obstacles.push({ kind: tree ? 'tree' : 'rock', x: +x.toFixed(1), z: +z.toFixed(1), s: +s.toFixed(2), r: tree ? 0.9 * s : 1.3 * s });
}

function freeSpot() {
  for (let i = 0; i < 200; i++) {
    const x = (rnd() - 0.5) * (SIZE - 30);
    const z = (rnd() - 0.5) * (SIZE - 30);
    if (inLake(x, z)) continue;
    if (obstacles.some(o => Math.hypot(o.x - x, o.z - z) < o.r + 2)) continue;
    return { x: +x.toFixed(1), z: +z.toFixed(1) };
  }
  return { x: 10, z: 10 };
}

// Twenty-six chests, each unlocking something new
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
    color: '#e53935', skin: '#ffe0b2', hat: 'none', face: 'smile', cape: 'none', trail: 'none',
    unlockedColors: ['#e53935'], unlockedHats: ['none'], unlockedFaces: ['smile'],
    unlockedCapes: ['none'], unlockedTrails: ['none'],
    openedChests: [], coins: 0, v3: true
  };
}

// Bring older accounts up to date so nobody loses their login
function upgrade(u) {
  if (!u.skin) u.skin = '#ffe0b2';
  if (!u.face) u.face = 'smile';
  if (!u.cape) u.cape = 'none';
  if (!u.trail) u.trail = 'none';
  if (!u.unlockedFaces) u.unlockedFaces = ['smile'];
  if (!u.unlockedCapes) u.unlockedCapes = ['none'];
  if (!u.unlockedTrails) u.unlockedTrails = ['none'];
  if (typeof u.coins !== 'number') u.coins = 0;
  if (!u.unlockedColors) u.unlockedColors = ['#e53935'];
  if (!u.unlockedHats) u.unlockedHats = ['none'];
  if (!u.openedChests) u.openedChests = [];
  // the old chests were on a different map, so chests start fresh on this one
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

// ---------- Live game ----------
const online = new Map(); // ws -> { name, x, y, z, yaw }

function profileOf(u) {
  return {
    color: u.color, skin: u.skin, hat: u.hat, face: u.face, cape: u.cape, trail: u.trail,
    unlockedColors: u.unlockedColors, unlockedHats: u.unlockedHats, unlockedFaces: u.unlockedFaces,
    unlockedCapes: u.unlockedCapes, unlockedTrails: u.unlockedTrails,
    openedChests: u.openedChests, coins: u.coins
  };
}

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const ws of online.keys()) if (ws.readyState === 1) ws.send(text);
}

function playersList() {
  return [...online.values()].map(p => {
    const u = db.users[p.name];
    return { name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw, color: u.color, skin: u.skin, hat: u.hat, face: u.face, cape: u.cape, trail: u.trail };
  });
}

// Send everyone's positions about 15 times a second, only when something changed
let dirty = false;
setInterval(() => {
  if (dirty) { broadcast({ type: 'players', players: playersList() }); dirty = false; }
}, 66);

// Bring collected coins back after a while
setInterval(() => {
  const now = Date.now();
  let changed = false;
  coins.forEach(c => { if (c.taken && now - c.taken > 40000) { c.taken = 0; changed = true; } });
  if (changed) broadcast({ type: 'coins', coins: activeCoins() });
}, 5000);

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const t = db.tokens[m.token];
      if (!t || !db.users[t.name]) return ws.send(JSON.stringify({ type: 'error', text: 'Please log in again.' }));
      for (const [other, p] of online) if (p.name === t.name) { other.close(); online.delete(other); }
      const y = groundAt(spawn.x, spawn.z);
      online.set(ws, { name: t.name, x: spawn.x, y, z: spawn.z, yaw: 0 });
      const u = db.users[t.name];
      ws.send(JSON.stringify({
        type: 'welcome', me: t.name, size: SIZE, lake, spawn, obstacles,
        chests: chests.map(c => ({ id: c.id, x: c.x, z: c.z, reward: c.reward })),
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
      // reject teleporting, leaving the map, and walking through trees
      if (Math.hypot(x - me.x, z - me.z) > 8) return;
      if (Math.abs(x) > SIZE / 2 || Math.abs(z) > SIZE / 2) return;
      if (blockedAt(x, z)) return;
      me.x = x; me.y = y; me.z = z; me.yaw = yaw;
      dirty = true;

      // chests
      const chest = chests.find(c => !u.openedChests.includes(c.id) && Math.hypot(c.x - x, c.z - z) < 2.5);
      if (chest) {
        u.openedChests.push(chest.id);
        const r = chest.reward;
        if (r.type === 'color' && !u.unlockedColors.includes(r.value)) u.unlockedColors.push(r.value);
        if (r.type === 'hat' && !u.unlockedHats.includes(r.value)) u.unlockedHats.push(r.value);
        if (r.type === 'face' && !u.unlockedFaces.includes(r.value)) u.unlockedFaces.push(r.value);
        if (r.type === 'cape' && !u.unlockedCapes.includes(r.value)) u.unlockedCapes.push(r.value);
        if (r.type === 'trail' && !u.unlockedTrails.includes(r.value)) u.unlockedTrails.push(r.value);
        u.coins += 5;
        save();
        ws.send(JSON.stringify({ type: 'chest', chest: { id: chest.id, reward: r }, profile: profileOf(u) }));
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
      save();
      ws.send(JSON.stringify({ type: 'profile', profile: profileOf(u) }));
      dirty = true;
    }

    if (m.type === 'chat') {
      const text = String(m.text || '').slice(0, 80);
      if (text) broadcast({ type: 'chat', name: me.name, text });
    }
  });

  ws.on('close', () => {
    online.delete(ws);
    dirty = true;
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chest Explorer 3D running on port ' + PORT));
