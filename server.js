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
<title>Chest Explorer</title>
<style>
  body { margin:0; font-family: Arial, sans-serif; background:#1b2a1b; color:#fff; display:flex; justify-content:center; align-items:center; min-height:100vh; }
  .card { background:#263a26; padding:24px; border-radius:12px; width:300px; text-align:center; }
  input[type=text], input[type=password] { width:90%; padding:8px; margin:6px 0; border-radius:6px; border:none; }
  button { padding:8px 14px; margin:6px 3px; border:none; border-radius:6px; background:#4caf50; color:#fff; cursor:pointer; }
  button:hover { background:#43a047; }
  #game { display:none; text-align:center; }
  canvas { background:#4a7a3a; border:4px solid #2e4a22; border-radius:8px; display:block; margin:0 auto; }
  #customize { display:none; position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:#263a26; padding:20px; border-radius:12px; border:2px solid #4caf50; z-index:5; }
  #msg, #note { color:#ffd54f; min-height:20px; }
  .swatch { display:inline-block; width:28px; height:28px; margin:3px; border-radius:50%; border:2px solid #fff; cursor:pointer; }
  .locked { opacity:0.25; cursor:not-allowed; }
  #log { width:640px; max-width:95vw; height:70px; margin:6px auto; background:#1b2a1b; border-radius:6px; overflow-y:auto; text-align:left; font-size:13px; padding:4px 8px; box-sizing:border-box; }
  #chatbox { width:480px; max-width:90vw; padding:6px; border-radius:6px; border:none; }
</style>
</head>
<body>

<div class="card" id="login">
  <h2>Chest Explorer</h2>
  <input type="text" id="user" placeholder="Name"><br>
  <input type="password" id="pass" placeholder="Password"><br>
  <label><input type="checkbox" id="remember"> Remember me</label><br>
  <button onclick="doLogin()">Log in</button>
  <button onclick="doRegister()">Create account</button>
  <p id="msg"></p>
</div>

<div id="game">
  <div>Player: <span id="who"></span> | Chests: <span id="count">0</span> | Online: <span id="online">1</span> | <button onclick="toggleCustomize()">Customize (C)</button> <button onclick="logout()">Log out</button></div>
  <canvas id="c" width="640" height="400"></canvas>
  <div id="note"></div>
  <div id="log"></div>
  <input type="text" id="chatbox" placeholder="Type a message and press Enter">
</div>

<div id="customize">
  <h3>Customize your character</h3>
  <div>Body color:</div><div id="colors"></div>
  <div>Hat:</div><div id="hats"></div>
  <button onclick="toggleCustomize()">Close</button>
</div>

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

const canvas = $('c'), ctx = canvas.getContext('2d');
const allColors = ['#e53935','#1e88e5','#43a047','#fdd835','#8e24aa','#fb8c00','#00acc1','#ec407a'];
const allHats = ['none','cap','crown','wizard','party'];

let ws, me, world = null, profile = null, customizeOpen = false;
let others = {};           // other players: name -> {x, y, tx, ty, color, hat}
let pos = { x: 100, y: 100 }; // my own position (pixels), moved locally for smoothness
const keys = {};
const SPEED = 170;         // pixels per second
const R = 12;              // player radius

function start(token) {
  $('login').style.display = 'none';
  $('game').style.display = 'block';
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'welcome') {
      me = m.me; world = m; profile = m.profile;
      pos = { x: m.spawn.x, y: m.spawn.y };
      $('who').textContent = me;
      refreshUI();
      requestAnimationFrame(loop);
    }
    if (m.type === 'players') {
      const seen = {};
      m.players.forEach(p => {
        seen[p.name] = true;
        if (p.name === me) { profile.color = p.color; profile.hat = p.hat; return; }
        const o = others[p.name];
        if (o) { o.tx = p.x; o.ty = p.y; o.color = p.color; o.hat = p.hat; }
        else others[p.name] = { x: p.x, y: p.y, tx: p.x, ty: p.y, color: p.color, hat: p.hat };
      });
      Object.keys(others).forEach(n => { if (!seen[n]) delete others[n]; });
      $('online').textContent = m.players.length;
    }
    if (m.type === 'chest') {
      profile = m.profile; refreshUI();
      $('note').textContent = 'You found a new ' + m.chest.reward.type + '!';
      openCustomize(true);
    }
    if (m.type === 'chat') {
      const d = document.createElement('div');
      d.textContent = m.name + ': ' + m.text;
      $('log').appendChild(d); $('log').scrollTop = 99999;
    }
    if (m.type === 'error') { $('note').textContent = m.text; logout(); }
  };
  ws.onclose = () => $('note').textContent = 'Disconnected. Refresh to reconnect.';
}

function refreshUI() {
  $('count').textContent = profile.openedChests.length + ' / ' + world.chests.length;
  $('colors').innerHTML = '';
  allColors.forEach(col => {
    const s = document.createElement('span');
    const ok = profile.unlockedColors.includes(col);
    s.className = 'swatch' + (ok ? '' : ' locked');
    s.style.background = col;
    s.onclick = () => ok && ws.send(JSON.stringify({ type: 'customize', color: col }));
    $('colors').appendChild(s);
  });
  $('hats').innerHTML = '';
  allHats.forEach(h => {
    const b = document.createElement('button');
    const ok = profile.unlockedHats.includes(h);
    b.textContent = h;
    if (!ok) { b.className = 'locked'; b.disabled = true; }
    b.onclick = () => ws.send(JSON.stringify({ type: 'customize', hat: h }));
    $('hats').appendChild(b);
  });
}

function openCustomize(force) {
  customizeOpen = force === true ? true : !customizeOpen;
  $('customize').style.display = customizeOpen ? 'block' : 'none';
}
function toggleCustomize() { openCustomize(); }

// ---------- Collision (same rule as the server) ----------
function hitsObstacle(x, y) {
  if (x < R || y < R || x > world.W - R || y > world.H - R) return true;
  for (const o of world.obstacles) {
    const dx = x - o.x, dy = y - o.y;
    if (dx*dx + dy*dy < (o.r + R) * (o.r + R)) return true;
  }
  return false;
}

// ---------- Main loop ----------
let last = performance.now(), lastSent = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (document.activeElement.tagName !== 'INPUT') {
    let dx = 0, dy = 0;
    if (keys['arrowleft'] || keys['a']) dx -= 1;
    if (keys['arrowright'] || keys['d']) dx += 1;
    if (keys['arrowup'] || keys['w']) dy -= 1;
    if (keys['arrowdown'] || keys['s']) dy += 1;
    if (dx || dy) {
      const len = Math.hypot(dx, dy);
      const nx = pos.x + (dx / len) * SPEED * dt;
      const ny = pos.y + (dy / len) * SPEED * dt;
      if (!hitsObstacle(nx, pos.y)) pos.x = nx;
      if (!hitsObstacle(pos.x, ny)) pos.y = ny;
    }
  }

  // tell the server where I am (about 15 times a second)
  if (now - lastSent > 66 && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'pos', x: Math.round(pos.x), y: Math.round(pos.y) }));
    lastSent = now;
  }

  // glide other players toward their latest position
  Object.values(others).forEach(o => {
    o.x += (o.tx - o.x) * Math.min(1, dt * 12);
    o.y += (o.ty - o.y) * Math.min(1, dt * 12);
  });

  draw();
  requestAnimationFrame(loop);
}

// ---------- Drawing ----------
function draw() {
  const cw = canvas.width, ch = canvas.height;
  const camX = Math.max(0, Math.min(world.W - cw, pos.x - cw / 2));
  const camY = Math.max(0, Math.min(world.H - ch, pos.y - ch / 2));

  ctx.fillStyle = '#4a7a3a';
  ctx.fillRect(0, 0, cw, ch);

  // grass pattern
  ctx.fillStyle = '#4f8240';
  const T = 50;
  for (let gx = Math.floor(camX / T) * T; gx < camX + cw; gx += T)
    for (let gy = Math.floor(camY / T) * T; gy < camY + ch; gy += T)
      if (((gx / T) + (gy / T)) % 2 === 0) ctx.fillRect(gx - camX, gy - camY, T, T);

  // map edge
  ctx.strokeStyle = '#2e4a22'; ctx.lineWidth = 6;
  ctx.strokeRect(-camX, -camY, world.W, world.H);

  // trees and rocks
  world.obstacles.forEach(o => {
    const x = o.x - camX, y = o.y - camY;
    if (x < -60 || y < -60 || x > cw + 60 || y > ch + 60) return;
    ctx.fillStyle = '#5d4037'; ctx.fillRect(x - 4, y + o.r - 6, 8, 14);
    ctx.fillStyle = '#2e5a1e'; ctx.beginPath(); ctx.arc(x, y, o.r, 0, 7); ctx.fill();
  });

  // chests
  world.chests.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    const x = c.x - camX, y = c.y - camY;
    ctx.fillStyle = '#8d6e63'; ctx.fillRect(x - 14, y - 10, 28, 20);
    ctx.fillStyle = '#ffca28'; ctx.fillRect(x - 14, y - 2, 28, 4); ctx.fillRect(x - 2, y - 6, 4, 8);
  });

  // other players, then me on top
  Object.keys(others).forEach(n => drawPlayer(n, others[n].x - camX, others[n].y - camY, others[n].color, others[n].hat));
  drawPlayer(me, pos.x - camX, pos.y - camY, profile.color, profile.hat);

  // minimap
  const mw = 120, mh = Math.round(120 * world.H / world.W), mx = cw - mw - 10, my = 10;
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.strokeRect(mx, my, mw, mh);
  world.chests.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    ctx.fillStyle = '#ffca28'; ctx.fillRect(mx + c.x / world.W * mw - 1.5, my + c.y / world.H * mh - 1.5, 3, 3);
  });
  Object.values(others).forEach(o => {
    ctx.fillStyle = '#90caf9'; ctx.fillRect(mx + o.x / world.W * mw - 2, my + o.y / world.H * mh - 2, 4, 4);
  });
  ctx.fillStyle = '#fff'; ctx.fillRect(mx + pos.x / world.W * mw - 2, my + pos.y / world.H * mh - 2, 4, 4);
}

function drawPlayer(name, x, y, color, hat) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(x, y + 14, 12, 5, 0, 0, 7); ctx.fill();
  ctx.fillStyle = color; ctx.fillRect(x - 10, y - 4, 20, 20);
  ctx.fillStyle = '#ffe0b2'; ctx.beginPath(); ctx.arc(x, y - 8, 9, 0, 7); ctx.fill();
  ctx.fillStyle = '#000'; ctx.fillRect(x - 4, y - 10, 2, 3); ctx.fillRect(x + 2, y - 10, 2, 3);
  if (hat === 'cap')    { ctx.fillStyle='#1565c0'; ctx.fillRect(x - 9, y - 18, 18, 6); ctx.fillRect(x - 9, y - 14, 24, 3); }
  if (hat === 'crown')  { ctx.fillStyle='#ffd600'; ctx.fillRect(x - 9, y - 18, 18, 6); ctx.fillRect(x - 9, y - 22, 4, 5); ctx.fillRect(x - 2, y - 22, 4, 5); ctx.fillRect(x + 5, y - 22, 4, 5); }
  if (hat === 'wizard') { ctx.fillStyle='#4527a0'; ctx.beginPath(); ctx.moveTo(x, y - 30); ctx.lineTo(x + 10, y - 14); ctx.lineTo(x - 10, y - 14); ctx.fill(); }
  if (hat === 'party')  { ctx.fillStyle='#ec407a'; ctx.beginPath(); ctx.moveTo(x, y - 26); ctx.lineTo(x + 8, y - 14); ctx.lineTo(x - 8, y - 14); ctx.fill(); }
  ctx.fillStyle = '#fff'; ctx.font = '11px Arial'; ctx.textAlign = 'center';
  ctx.fillText(name, x, y + 30);
}

// ---------- Keyboard ----------
window.addEventListener('keydown', e => {
  if (!world) return;
  if (document.activeElement.tagName === 'INPUT') {
    if (e.key === 'Enter' && document.activeElement.id === 'chatbox') {
      const v = $('chatbox').value.trim();
      if (v) ws.send(JSON.stringify({ type: 'chat', text: v }));
      $('chatbox').value = '';
    }
    return;
  }
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'c') openCustomize();
  if (k.startsWith('arrow')) e.preventDefault();
});
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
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

// ---------- World (pixels) ----------
const W = 1600, H = 1000;
const R = 12;
const spawn = { x: 100, y: 100 };

// Trees and rocks: a hand-placed ring of obstacles plus a scattered forest
const obstacles = [
  { x: 300, y: 200, r: 24 }, { x: 340, y: 240, r: 22 }, { x: 700, y: 150, r: 26 },
  { x: 900, y: 300, r: 24 }, { x: 950, y: 340, r: 22 }, { x: 1200, y: 180, r: 26 },
  { x: 1400, y: 300, r: 24 }, { x: 500, y: 450, r: 26 }, { x: 540, y: 490, r: 22 },
  { x: 800, y: 550, r: 28 }, { x: 1100, y: 500, r: 24 }, { x: 1150, y: 540, r: 22 },
  { x: 1450, y: 600, r: 26 }, { x: 250, y: 650, r: 24 }, { x: 300, y: 690, r: 22 },
  { x: 650, y: 750, r: 26 }, { x: 1000, y: 800, r: 24 }, { x: 1300, y: 850, r: 28 },
  { x: 1500, y: 900, r: 24 }, { x: 150, y: 850, r: 26 }, { x: 450, y: 900, r: 24 },
  { x: 850, y: 900, r: 22 }, { x: 600, y: 300, r: 22 }, { x: 1250, y: 700, r: 24 },
];

const chests = [
  { id: 0,  x: 250,  y: 300, reward: { type: 'color', value: '#1e88e5' } },
  { id: 1,  x: 1450, y: 100, reward: { type: 'hat',   value: 'cap' } },
  { id: 2,  x: 800,  y: 650, reward: { type: 'color', value: '#43a047' } },
  { id: 3,  x: 1500, y: 800, reward: { type: 'hat',   value: 'crown' } },
  { id: 4,  x: 100,  y: 900, reward: { type: 'color', value: '#fdd835' } },
  { id: 5,  x: 900,  y: 150, reward: { type: 'hat',   value: 'wizard' } },
  { id: 6,  x: 1350, y: 450, reward: { type: 'color', value: '#8e24aa' } },
  { id: 7,  x: 400,  y: 550, reward: { type: 'hat',   value: 'party' } },
  { id: 8,  x: 1000, y: 920, reward: { type: 'color', value: '#fb8c00' } },
  { id: 9,  x: 600,  y: 100, reward: { type: 'color', value: '#00acc1' } },
  { id: 10, x: 1200, y: 620, reward: { type: 'color', value: '#ec407a' } },
];

function hitsObstacle(x, y) {
  if (x < R || y < R || x > W - R || y > H - R) return true;
  for (const o of obstacles) {
    const dx = x - o.x, dy = y - o.y;
    if (dx * dx + dy * dy < (o.r + R) * (o.r + R)) return true;
  }
  return false;
}

// ---------- Accounts ----------
app.post('/api/register', (req, res) => {
  const { name, password } = req.body || {};
  if (!name || !password || name.length > 16 || password.length < 4) {
    return res.json({ error: 'Name up to 16 characters and password of at least 4.' });
  }
  if (db.users[name]) return res.json({ error: 'That name is taken.' });
  const salt = crypto.randomBytes(16).toString('hex');
  db.users[name] = {
    salt, pw: hashPw(password, salt),
    color: '#e53935', hat: 'none',
    unlockedColors: ['#e53935'], unlockedHats: ['none'], openedChests: []
  };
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
const online = new Map(); // ws -> { name, x, y }

function profileOf(u) {
  return { color: u.color, hat: u.hat, unlockedColors: u.unlockedColors, unlockedHats: u.unlockedHats, openedChests: u.openedChests };
}

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const ws of online.keys()) if (ws.readyState === 1) ws.send(text);
}

function playersList() {
  return [...online.values()].map(p => {
    const u = db.users[p.name];
    return { name: p.name, x: Math.round(p.x), y: Math.round(p.y), color: u.color, hat: u.hat };
  });
}

// Send everyone's positions about 15 times a second, only when something changed
let dirty = false;
setInterval(() => {
  if (dirty) { broadcast({ type: 'players', players: playersList() }); dirty = false; }
}, 66);

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const t = db.tokens[m.token];
      if (!t) return ws.send(JSON.stringify({ type: 'error', text: 'Please log in again.' }));
      for (const [other, p] of online) if (p.name === t.name) { other.close(); online.delete(other); }
      online.set(ws, { name: t.name, x: spawn.x, y: spawn.y });
      const u = db.users[t.name];
      ws.send(JSON.stringify({ type: 'welcome', me: t.name, W, H, spawn, obstacles, chests, profile: profileOf(u) }));
      dirty = true;
      return;
    }

    const me = online.get(ws);
    if (!me) return;
    const u = db.users[me.name];

    if (m.type === 'pos') {
      const x = Number(m.x), y = Number(m.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      // reject teleporting and walking through trees
      if (Math.hypot(x - me.x, y - me.y) > 120) return;
      if (hitsObstacle(x, y)) return;
      me.x = x; me.y = y;
      dirty = true;

      const chest = chests.find(c => !u.openedChests.includes(c.id) && Math.hypot(c.x - x, c.y - y) < 26);
      if (chest) {
        u.openedChests.push(chest.id);
        if (chest.reward.type === 'color') u.unlockedColors.push(chest.reward.value);
        else u.unlockedHats.push(chest.reward.value);
        save();
        ws.send(JSON.stringify({ type: 'chest', chest, profile: profileOf(u) }));
      }
    }

    if (m.type === 'customize') {
      if (m.color && u.unlockedColors.includes(m.color)) u.color = m.color;
      if (m.hat && u.unlockedHats.includes(m.hat)) u.hat = m.hat;
      save();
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
server.listen(PORT, () => console.log('Chest Explorer running on port ' + PORT));
