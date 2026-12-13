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
  canvas { background:#4a7a3a; border:4px solid #2e4a22; border-radius:8px; }
  #customize { display:none; position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); background:#263a26; padding:20px; border-radius:12px; border:2px solid #4caf50; z-index:5; }
  #msg, #note { color:#ffd54f; min-height:20px; }
  .swatch { display:inline-block; width:28px; height:28px; margin:3px; border-radius:50%; border:2px solid #fff; cursor:pointer; }
  .locked { opacity:0.25; cursor:not-allowed; }
  #log { width:480px; height:70px; margin:6px auto; background:#1b2a1b; border-radius:6px; overflow-y:auto; text-align:left; font-size:13px; padding:4px 8px; box-sizing:border-box; }
  #chatbox { width:380px; padding:6px; border-radius:6px; border:none; }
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
  <div>Player: <span id="who"></span> | Chests: <span id="count">0</span> | <button onclick="toggleCustomize()">Customize (C)</button> <button onclick="logout()">Log out</button></div>
  <canvas id="c" width="480" height="360"></canvas>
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
const TILE = 40;
const allColors = ['#e53935','#1e88e5','#43a047','#fdd835','#8e24aa','#fb8c00','#00acc1','#ec407a'];
const allHats = ['none','cap','crown','wizard','party'];

let ws, me, world = null, profile = null, players = [], customizeOpen = false;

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
      $('who').textContent = me;
      refreshUI(); draw();
    }
    if (m.type === 'players') { players = m.players; draw(); }
    if (m.type === 'chest') {
      profile = m.profile; refreshUI();
      $('note').textContent = 'You found a new ' + m.chest.reward.type + '!';
      openCustomize(true); draw();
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

function draw() {
  if (!world) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < world.ROWS; y++) for (let x = 0; x < world.COLS; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#4a7a3a' : '#4f8240';
    ctx.fillRect(x*TILE, y*TILE, TILE, TILE);
  }
  world.blocked.forEach(k => {
    const [x, y] = k.split(',').map(Number);
    ctx.fillStyle = '#2e5a1e'; ctx.beginPath(); ctx.arc(x*TILE+20, y*TILE+20, 16, 0, 7); ctx.fill();
    ctx.fillStyle = '#5d4037'; ctx.fillRect(x*TILE+17, y*TILE+28, 6, 10);
  });
  world.chests.forEach(c => {
    if (profile.openedChests.includes(c.id)) return;
    ctx.fillStyle = '#8d6e63'; ctx.fillRect(c.x*TILE+6, c.y*TILE+12, 28, 20);
    ctx.fillStyle = '#ffca28'; ctx.fillRect(c.x*TILE+6, c.y*TILE+20, 28, 4); ctx.fillRect(c.x*TILE+18, c.y*TILE+16, 4, 8);
  });
  players.forEach(p => drawPlayer(p));
}

function drawPlayer(p) {
  const px = p.x*TILE, py = p.y*TILE;
  ctx.fillStyle = p.color; ctx.fillRect(px+10, py+16, 20, 20);
  ctx.fillStyle = '#ffe0b2'; ctx.beginPath(); ctx.arc(px+20, py+12, 9, 0, 7); ctx.fill();
  ctx.fillStyle = '#000'; ctx.fillRect(px+16, py+10, 2, 3); ctx.fillRect(px+22, py+10, 2, 3);
  const h = p.hat;
  if (h === 'cap')    { ctx.fillStyle='#1565c0'; ctx.fillRect(px+11, py+2, 18, 6); ctx.fillRect(px+11, py+6, 24, 3); }
  if (h === 'crown')  { ctx.fillStyle='#ffd600'; ctx.fillRect(px+11, py+2, 18, 6); ctx.fillRect(px+11, py-2, 4, 5); ctx.fillRect(px+18, py-2, 4, 5); ctx.fillRect(px+25, py-2, 4, 5); }
  if (h === 'wizard') { ctx.fillStyle='#4527a0'; ctx.beginPath(); ctx.moveTo(px+20, py-8); ctx.lineTo(px+30, py+6); ctx.lineTo(px+10, py+6); ctx.fill(); }
  if (h === 'party')  { ctx.fillStyle='#ec407a'; ctx.beginPath(); ctx.moveTo(px+20, py-4); ctx.lineTo(px+28, py+6); ctx.lineTo(px+12, py+6); ctx.fill(); }
  ctx.fillStyle = '#fff'; ctx.font = '11px Arial'; ctx.textAlign = 'center';
  ctx.fillText(p.name, px+20, py+48 > canvas.height ? py-6 : py+48);
}

function send(dx, dy) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'move', dx, dy })); }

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
  if (k === 'arrowup' || k === 'w') send(0, -1);
  if (k === 'arrowdown' || k === 's') send(0, 1);
  if (k === 'arrowleft' || k === 'a') send(-1, 0);
  if (k === 'arrowright' || k === 'd') send(1, 0);
  if (k === 'c') openCustomize();
  if (k.startsWith('arrow')) e.preventDefault();
});
</script>
</body>
</html>`;

app.get('/', (req, res) => res.type('html').send(PAGE));

const DB_FILE = path.join(__dirname, 'db.json');
let db = { users: {}, tokens: {} };
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db));

function hashPw(pw, salt) {
  return crypto.scryptSync(pw, salt, 32).toString('hex');
}

const COLS = 12, ROWS = 9;
const chests = [
  { id: 0, x: 2,  y: 2, reward: { type: 'color', value: '#1e88e5' } },
  { id: 1, x: 9,  y: 1, reward: { type: 'hat',   value: 'cap' } },
  { id: 2, x: 5,  y: 6, reward: { type: 'color', value: '#43a047' } },
  { id: 3, x: 10, y: 7, reward: { type: 'hat',   value: 'crown' } },
  { id: 4, x: 1,  y: 7, reward: { type: 'color', value: '#fdd835' } },
  { id: 5, x: 6,  y: 3, reward: { type: 'hat',   value: 'wizard' } },
  { id: 6, x: 11, y: 4, reward: { type: 'color', value: '#8e24aa' } },
  { id: 7, x: 3,  y: 4, reward: { type: 'hat',   value: 'party' } },
];
const blocked = ['4,2','4,3','7,5','7,6','8,2','2,5','9,4','5,1','10,5'];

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

const online = new Map();

function publicProfile(name) {
  const u = db.users[name];
  return { color: u.color, hat: u.hat };
}

function broadcast(msg) {
  const text = JSON.stringify(msg);
  for (const ws of online.keys()) if (ws.readyState === 1) ws.send(text);
}

function playersList() {
  return [...online.values()].map(p => ({ name: p.name, x: p.x, y: p.y, ...publicProfile(p.name) }));
}

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const t = db.tokens[m.token];
      if (!t) return ws.send(JSON.stringify({ type: 'error', text: 'Please log in again.' }));
      for (const [other, p] of online) if (p.name === t.name) { other.close(); online.delete(other); }
      online.set(ws, { name: t.name, x: 0, y: 0 });
      const u = db.users[t.name];
      ws.send(JSON.stringify({
        type: 'welcome', me: t.name, chests, blocked, COLS, ROWS,
        profile: { color: u.color, hat: u.hat, unlockedColors: u.unlockedColors, unlockedHats: u.unlockedHats, openedChests: u.openedChests }
      }));
      broadcast({ type: 'players', players: playersList() });
      return;
    }

    const me = online.get(ws);
    if (!me) return;
    const u = db.users[me.name];

    if (m.type === 'move') {
      const nx = me.x + Math.sign(m.dx || 0), ny = me.y + Math.sign(m.dy || 0);
      if (Math.abs(m.dx || 0) + Math.abs(m.dy || 0) !== 1) return;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) return;
      if (blocked.includes(nx + ',' + ny)) return;
      me.x = nx; me.y = ny;
      const chest = chests.find(c => c.x === nx && c.y === ny && !u.openedChests.includes(c.id));
      if (chest) {
        u.openedChests.push(chest.id);
        if (chest.reward.type === 'color') u.unlockedColors.push(chest.reward.value);
        else u.unlockedHats.push(chest.reward.value);
        save();
        ws.send(JSON.stringify({
          type: 'chest', chest,
          profile: { color: u.color, hat: u.hat, unlockedColors: u.unlockedColors, unlockedHats: u.unlockedHats, openedChests: u.openedChests }
        }));
      }
      broadcast({ type: 'players', players: playersList() });
    }

    if (m.type === 'customize') {
      if (m.color && u.unlockedColors.includes(m.color)) u.color = m.color;
      if (m.hat && u.unlockedHats.includes(m.hat)) u.hat = m.hat;
      save();
      broadcast({ type: 'players', players: playersList() });
    }

    if (m.type === 'chat') {
      const text = String(m.text || '').slice(0, 80);
      if (text) broadcast({ type: 'chat', name: me.name, text });
    }
  });

  ws.on('close', () => {
    online.delete(ws);
    broadcast({ type: 'players', players: playersList() });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chest Explorer running on port ' + PORT));
