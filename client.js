// ============================================================================
// IMPOSTOR A BORDO — cliente
// ============================================================================

const EMOJIS = ['🐱','🐶','🐸','🐼','🐧','🦊','🐵','🐰','🐯','🦁','🐮','🐷','🐔','🦄','🐙','🦖','🐨','🐺','🦝','🐹'];
const COLORS = ['#e74c3c','#3498db','#2ecc71','#f1c40f','#9b59b6','#e67e22','#1abc9c','#ecf0f1','#34495e','#ff69b4','#7f8c8d','#00bcd4','#c0392b','#27ae60','#f39c12'];

let ws = null;
let me = { id: null, name: '', emoji: '🐱', color: '#e74c3c', role: 'crew', alive: true };
let room = { code: null, mode: 'normal', hostId: null, players: [] };
let players = {}; // id -> {id,name,emoji,color,x,y,alive,isHost}
let myTasks = [];
let tasksProgress = { done: 0, total: 0 };
let deadBodies = {}; // bodyId -> {x,y,name}
let impostorIds = [];
let gameState = 'lobby';
let keysDown = {};
let killCooldownUntil = 0;
let currentMeeting = null;
let myVoteTarget = null;

// ---------------------------------------------------------------------------
// Layout do mapa (deve bater com TASK_STATIONS do servidor)
// ---------------------------------------------------------------------------
const ROOM_LAYOUT = [
  { id: 'cafeteria', name: 'Cafeteria', x: 380, y: 40, w: 240, h: 160, emoji: '🍽️' },
  { id: 'cozinha', name: 'Cozinha', x: 40, y: 40, w: 180, h: 140, emoji: '🍳' },
  { id: 'comunicacoes', name: 'Comunicações', x: 780, y: 40, w: 180, h: 140, emoji: '📡' },
  { id: 'laboratorio', name: 'Laboratório', x: 40, y: 280, w: 180, h: 140, emoji: '🧪' },
  { id: 'oficina', name: 'Oficina', x: 780, y: 280, w: 180, h: 140, emoji: '🛠️' },
  { id: 'energia', name: 'Energia', x: 40, y: 520, w: 180, h: 140, emoji: '🔋' },
  { id: 'navegacao', name: 'Navegação', x: 780, y: 520, w: 180, h: 140, emoji: '🧭' },
  { id: 'armazem', name: 'Armazém', x: 380, y: 520, w: 240, h: 140, emoji: '📦' },
];

const TASK_STATIONS = {
  cozinha_fogao:      { x: 90,  y: 90,  room: 'Cozinha',        label: 'Cozinhar', emoji: '🍳', type: 'sequence' },
  cozinha_lixo:       { x: 170, y: 150, room: 'Cozinha',        label: 'Levar o lixo', emoji: '🗑️', type: 'hold' },
  comunicacoes_antena:{ x: 870, y: 100, room: 'Comunicações',   label: 'Alinhar antena', emoji: '📡', type: 'simon' },
  laboratorio_amostra:{ x: 130, y: 340, room: 'Laboratório',    label: 'Analisar amostra', emoji: '🧪', type: 'hold' },
  oficina_motor:      { x: 870, y: 340, room: 'Oficina',        label: 'Calibrar motor', emoji: '⚙️', type: 'sequence' },
  energia_fios:       { x: 130, y: 580, room: 'Energia',        label: 'Conectar fios', emoji: '🔌', type: 'simon' },
  navegacao_curso:    { x: 870, y: 580, room: 'Navegação',      label: 'Definir curso', emoji: '🧭', type: 'sequence' },
  armazem_caixas:     { x: 500, y: 580, room: 'Armazém',        label: 'Organizar caixas', emoji: '📦', type: 'hold' },
  cafeteria_dados:    { x: 500, y: 120, room: 'Cafeteria',      label: 'Enviar dados', emoji: '💾', type: 'simon' },
};
const EMERGENCY_SPOT = { x: 500, y: 90 };

// ---------------------------------------------------------------------------
// Telas
// ---------------------------------------------------------------------------
function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ---------------------------------------------------------------------------
// Tela de entrada
// ---------------------------------------------------------------------------
const emojiPicker = document.getElementById('emoji-picker');
EMOJIS.forEach((e, i) => {
  const btn = document.createElement('div');
  btn.className = 'emoji-opt' + (i === 0 ? ' selected' : '');
  btn.textContent = e;
  btn.onclick = () => {
    document.querySelectorAll('.emoji-opt').forEach((el) => el.classList.remove('selected'));
    btn.classList.add('selected');
    me.emoji = e;
  };
  emojiPicker.appendChild(btn);
});
me.emoji = EMOJIS[0];
me.color = COLORS[Math.floor(Math.random() * COLORS.length)];

document.getElementById('btn-create-room').onclick = () => connectAndJoin(null);
document.getElementById('btn-join-room').onclick = () => {
  const code = document.getElementById('input-room-code').value.trim().toUpperCase();
  if (!code) { showJoinError('Digite o código da sala.'); return; }
  connectAndJoin(code);
};

function showJoinError(msg) {
  document.getElementById('join-error').textContent = msg;
}

function connectAndJoin(roomCode) {
  const name = document.getElementById('input-name').value.trim() || 'Jogador';
  me.name = name;
  showJoinError('');

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'join', name: me.name, emoji: me.emoji, color: me.color, roomCode }));
  };
  ws.onmessage = (ev) => handleServerMessage(JSON.parse(ev.data));
  ws.onclose = () => {
    if (gameState !== 'lobby-not-connected') {
      alert('Conexão com o servidor perdida.');
      location.reload();
    }
  };
  ws.onerror = () => showJoinError('Não foi possível conectar ao servidor.');
}

// ---------------------------------------------------------------------------
// Mensagens do servidor
// ---------------------------------------------------------------------------
function handleServerMessage(msg) {
  switch (msg.type) {
    case 'error':
      showJoinError(msg.message);
      break;
    case 'joined':
      me.id = msg.id;
      room.code = msg.roomCode;
      showScreen('screen-lobby');
      document.getElementById('lobby-code').textContent = msg.roomCode;
      break;
    case 'lobbyUpdate':
      room.mode = msg.mode;
      room.hostId = msg.hostId;
      room.players = msg.players;
      renderLobby();
      break;
    case 'gameStart':
      startGameUI(msg);
      break;
    case 'playerMoved': {
      const p = players[msg.id];
      if (p) { p.x = msg.x; p.y = msg.y; }
      break;
    }
    case 'playerKilled': {
      const p = players[msg.id];
      if (p) p.alive = false;
      deadBodies[msg.bodyId] = { x: msg.x, y: msg.y, id: msg.bodyId };
      break;
    }
    case 'playerTagged': {
      const p = players[msg.id];
      if (p) p.alive = false;
      if (msg.id === me.id) me.alive = false;
      break;
    }
    case 'playerLeft': {
      msg.players.forEach((pl) => { if (players[pl.id]) Object.assign(players[pl.id], pl); });
      break;
    }
    case 'tasksProgress':
      tasksProgress = { done: msg.done, total: msg.total };
      updateTasksHud();
      break;
    case 'yourTasks':
      myTasks = msg.tasks;
      renderTaskList();
      break;
    case 'timer':
      startCountdown(msg.endsAt, msg.label);
      break;
    case 'meetingStart':
      openMeeting(msg);
      break;
    case 'votingStart':
      currentMeeting.phase = 'voting';
      document.getElementById('meeting-title').textContent = '🗳️ Hora de Votar!';
      startMeetingTimer(msg.votingMs);
      renderVoteGrid();
      break;
    case 'chatMessage': {
      const chatBox = document.getElementById('meeting-chat');
      const p = document.createElement('p');
      p.textContent = `${msg.emoji} ${msg.from}: ${msg.text}`;
      chatBox.appendChild(p);
      chatBox.scrollTop = chatBox.scrollHeight;
      break;
    }
    case 'voteCast':
      break;
    case 'meetingResult':
      closeMeetingShowResult(msg);
      break;
    case 'gameOver':
      showGameOver(msg);
      break;
  }
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.onclick = () => {
    if (room.hostId !== me.id) return;
    ws.send(JSON.stringify({ type: 'setMode', mode: btn.dataset.mode }));
  };
});
document.getElementById('btn-start-game').onclick = () => ws.send(JSON.stringify({ type: 'startGame' }));

function renderLobby() {
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === room.mode));
  const maxPlayers = room.mode === 'escondeesconde' ? 15 : 10;
  document.getElementById('lobby-max').textContent = maxPlayers;
  document.getElementById('lobby-count').textContent = room.players.length;

  const list = document.getElementById('lobby-players');
  list.innerHTML = '';
  room.players.forEach((p) => {
    const chip = document.createElement('div');
    chip.className = 'player-chip';
    chip.innerHTML = `<span class="dot" style="background:${p.color}"></span> ${p.emoji} ${p.name} ${p.isHost ? '<span class="host-tag">HOST</span>' : ''}`;
    list.appendChild(chip);
  });

  const isHost = room.hostId === me.id;
  document.getElementById('btn-start-game').style.display = isHost ? 'block' : 'none';
  document.getElementById('lobby-hint').style.display = isHost ? 'none' : 'block';
  document.querySelectorAll('.mode-btn').forEach((b) => b.disabled = !isHost);
}

// ---------------------------------------------------------------------------
// Início de jogo
// ---------------------------------------------------------------------------
function startGameUI(msg) {
  gameState = 'playing';
  me.role = msg.you.role;
  me.alive = true;
  myTasks = msg.you.tasks;
  impostorIds = msg.impostorIds || [];
  tasksProgress = { done: 0, total: msg.tasksTotal };
  deadBodies = {};

  players = {};
  msg.players.forEach((p) => { players[p.id] = { ...p }; });

  showScreen('screen-game');
  document.getElementById('screen-game').classList.add('active');

  const roleHud = document.getElementById('hud-role');
  roleHud.textContent = me.role === 'impostor' ? '🔪 Você é IMPOSTOR' : '🛠️ Você é Tripulante';
  roleHud.className = me.role === 'impostor' ? 'role-impostor' : 'role-crew';

  const banner = document.getElementById('impostor-banner');
  if (msg.mode === 'escondeesconde') {
    const impNames = msg.players.filter((p) => impostorIds.includes(p.id)).map((p) => `${p.emoji} ${p.name}`).join(', ');
    banner.textContent = `🙈 O impostor é: ${impNames}`;
    banner.classList.remove('hidden');
    setTimeout(() => banner.classList.add('hidden'), 6000);
  } else if (me.role === 'impostor' && impostorIds.length > 1) {
    const partner = msg.players.find((p) => impostorIds.includes(p.id) && p.id !== me.id);
    if (partner) {
      banner.textContent = `🤝 Seu parceiro impostor: ${partner.emoji} ${partner.name}`;
      banner.classList.remove('hidden');
      setTimeout(() => banner.classList.add('hidden'), 6000);
    }
  } else {
    banner.classList.add('hidden');
  }

  document.getElementById('btn-kill').classList.toggle('hidden', me.role !== 'impostor' || msg.mode === 'escondeesconde');
  document.getElementById('btn-emergency').classList.toggle('hidden', msg.mode === 'escondeesconde');

  updateTasksHud();
  renderTaskList();
  document.getElementById('hud-timer').textContent = '';

  requestAnimationFrame(gameLoop);
}

function updateTasksHud() {
  if (me.role === 'impostor') {
    document.getElementById('hud-tasks').textContent = '🎭 Finja fazer suas tarefas';
  } else {
    document.getElementById('hud-tasks').textContent = `📋 Tarefas: ${tasksProgress.done}/${tasksProgress.total}`;
  }
}

function renderTaskList() {
  const ul = document.getElementById('task-list');
  ul.innerHTML = '';
  myTasks.forEach((t) => {
    const station = TASK_STATIONS[t.id];
    const li = document.createElement('li');
    li.className = t.done ? 'done' : '';
    li.textContent = `${station.emoji} ${station.label} — ${station.room}`;
    ul.appendChild(li);
  });
}

function startCountdown(endsAt, label) {
  const el = document.getElementById('hud-timer');
  function tick() {
    const remaining = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
    const m = Math.floor(remaining / 60), s = remaining % 60;
    el.textContent = `${label} ${m}:${String(s).padStart(2, '0')}`;
    if (remaining > 0 && gameState === 'playing') requestAnimationFrame(tick);
  }
  tick();
}

// ---------------------------------------------------------------------------
// Loop de jogo / movimento / canvas
// ---------------------------------------------------------------------------
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const SPEED = 3.4;
let lastSend = 0;

window.addEventListener('keydown', (e) => { keysDown[e.key.toLowerCase()] = true; });
window.addEventListener('keyup', (e) => { keysDown[e.key.toLowerCase()] = false; });

function myPos() {
  const p = players[me.id];
  return p ? p : { x: 500, y: 400 };
}

function gameLoop() {
  if (gameState !== 'playing') return;

  if (!document.getElementById('overlay-task').classList.contains('hidden') ||
      !document.getElementById('overlay-meeting').classList.contains('hidden')) {
    draw();
    requestAnimationFrame(gameLoop);
    return;
  }

  const p = players[me.id];
  if (p && me.alive) {
    let dx = 0, dy = 0;
    if (keysDown['w'] || keysDown['arrowup']) dy -= 1;
    if (keysDown['s'] || keysDown['arrowdown']) dy += 1;
    if (keysDown['a'] || keysDown['arrowleft']) dx -= 1;
    if (keysDown['d'] || keysDown['arrowright']) dx += 1;
    if (dx || dy) {
      const len = Math.hypot(dx, dy);
      p.x = Math.max(15, Math.min(985, p.x + (dx / len) * SPEED));
      p.y = Math.max(15, Math.min(685, p.y + (dy / len) * SPEED));
      const now = Date.now();
      if (now - lastSend > 40) { lastSend = now; ws.send(JSON.stringify({ type: 'move', x: p.x, y: p.y })); }
    }
  }

  updateContextButtons();
  draw();
  requestAnimationFrame(gameLoop);
}

function nearestStation() {
  const pos = myPos();
  let best = null, bestDist = 55;
  for (const [id, st] of Object.entries(TASK_STATIONS)) {
    const d = Math.hypot(st.x - pos.x, st.y - pos.y);
    if (d < bestDist) { bestDist = d; best = id; }
  }
  return best;
}

function nearestPlayer(excludeSelf = true, aliveOnly = true) {
  const pos = myPos();
  let best = null, bestDist = 70;
  for (const p of Object.values(players)) {
    if (excludeSelf && p.id === me.id) continue;
    if (aliveOnly && !p.alive) continue;
    const d = Math.hypot(p.x - pos.x, p.y - pos.y);
    if (d < bestDist) { bestDist = d; best = p; }
  }
  return best;
}

function nearestBody() {
  const pos = myPos();
  let best = null, bestDist = 60;
  for (const b of Object.values(deadBodies)) {
    const d = Math.hypot(b.x - pos.x, b.y - pos.y);
    if (d < bestDist) { bestDist = d; best = b; }
  }
  return best;
}

function updateContextButtons() {
  if (!me.alive) {
    document.getElementById('btn-interact').classList.add('hidden');
    document.getElementById('btn-kill').classList.add('hidden');
    document.getElementById('btn-report').classList.add('hidden');
    return;
  }

  const myTask = myTasks.find((t) => !t.done && nearestStation() === t.id);
  document.getElementById('btn-interact').classList.toggle('hidden', !myTask);
  if (myTask) document.getElementById('btn-interact').onclick = () => openTaskMinigame(myTask);

  if (me.role === 'impostor' && room.mode !== 'escondeesconde') {
    const target = nearestPlayer();
    const onCooldown = Date.now() < killCooldownUntil;
    const killBtn = document.getElementById('btn-kill');
    killBtn.classList.toggle('hidden', !target || onCooldown);
    if (target) killBtn.onclick = () => { ws.send(JSON.stringify({ type: 'kill', targetId: target.id })); killCooldownUntil = Date.now() + 25000; };
  } else if (me.role === 'impostor' && room.mode === 'escondeesconde') {
    const target = nearestPlayer();
    if (target) {
      document.getElementById('btn-interact').classList.remove('hidden');
      if (!myTask) document.getElementById('btn-interact').onclick = () => ws.send(JSON.stringify({ type: 'tagHideSeek', targetId: target.id }));
    }
  }

  const body = nearestBody();
  document.getElementById('btn-report').classList.toggle('hidden', !body);
  if (body) document.getElementById('btn-report').onclick = () => ws.send(JSON.stringify({ type: 'reportBody', bodyId: body.id }));
}

document.getElementById('btn-emergency').onclick = () => {
  const pos = myPos();
  const d = Math.hypot(EMERGENCY_SPOT.x - pos.x, EMERGENCY_SPOT.y - pos.y);
  if (d > 90) { flashMessage('Vá até a Cafeteria para chamar uma reunião!'); return; }
  ws.send(JSON.stringify({ type: 'callMeeting' }));
};

function flashMessage(text) {
  const banner = document.getElementById('impostor-banner');
  banner.textContent = text;
  banner.classList.remove('hidden');
  setTimeout(() => banner.classList.add('hidden'), 2200);
}

// --------------------- desenho do mapa e jogadores ---------------------
function draw() {
  ctx.clearRect(0, 0, 1000, 700);

  // corredores
  ctx.fillStyle = '#131a33';
  ctx.fillRect(0, 0, 1000, 700);

  ROOM_LAYOUT.forEach((r) => {
    ctx.fillStyle = '#1b2547';
    roundRect(r.x, r.y, r.w, r.h, 14);
    ctx.fill();
    ctx.strokeStyle = '#2c3766';
    ctx.lineWidth = 2;
    roundRect(r.x, r.y, r.w, r.h, 14);
    ctx.stroke();
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#9aa3c7';
    ctx.textAlign = 'left';
    ctx.fillText(`${r.emoji} ${r.name}`, r.x + 10, r.y + 20);
  });

  // botão de emergência
  ctx.font = '30px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('🆘', EMERGENCY_SPOT.x, EMERGENCY_SPOT.y);

  // estações de tarefa
  Object.entries(TASK_STATIONS).forEach(([id, st]) => {
    const doneByMe = myTasks.find((t) => t.id === id && t.done);
    ctx.font = '24px sans-serif';
    ctx.globalAlpha = doneByMe ? 0.3 : 1;
    ctx.fillText(st.emoji, st.x, st.y);
    ctx.globalAlpha = 1;
  });

  // corpos
  Object.values(deadBodies).forEach((b) => {
    ctx.font = '26px sans-serif';
    ctx.fillText('💀', b.x, b.y + 8);
  });

  // jogadores
  Object.values(players).forEach((p) => {
    if (!p.alive) {
      ctx.globalAlpha = 0.35;
      ctx.font = '22px sans-serif';
      ctx.fillText('👻', p.x, p.y + 7);
      ctx.globalAlpha = 1;
      return;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
    ctx.fillStyle = p.color || '#e74c3c';
    ctx.fill();
    ctx.font = '20px sans-serif';
    ctx.fillText(p.emoji, p.x, p.y + 7);
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#eef1ff';
    ctx.fillText(p.name, p.x, p.y - 24);
  });
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Minigames de tarefa
// ---------------------------------------------------------------------------
function openTaskMinigame(task) {
  const station = TASK_STATIONS[task.id];
  document.getElementById('task-title').textContent = `${station.emoji} ${station.label}`;
  const content = document.getElementById('task-content');
  content.innerHTML = '';
  document.getElementById('overlay-task').classList.remove('hidden');

  function finish() {
    document.getElementById('overlay-task').classList.add('hidden');
    ws.send(JSON.stringify({ type: 'taskComplete', taskId: task.id }));
  }

  if (station.type === 'sequence') buildSequenceGame(content, finish);
  else if (station.type === 'hold') buildHoldGame(content, finish);
  else buildSimonGame(content, finish);
}

document.getElementById('btn-close-task').onclick = () => document.getElementById('overlay-task').classList.add('hidden');

function buildSequenceGame(content, finish) {
  const nums = [1, 2, 3, 4, 5].sort(() => Math.random() - 0.5);
  let next = 1;
  const hint = document.createElement('p');
  hint.className = 'hold-hint';
  hint.textContent = 'Clique nos números em ordem crescente.';
  content.appendChild(hint);
  const wrap = document.createElement('div');
  wrap.style.display = 'flex'; wrap.style.gap = '10px'; wrap.style.flexWrap = 'wrap'; wrap.style.justifyContent = 'center';
  nums.forEach((n) => {
    const btn = document.createElement('button');
    btn.className = 'seq-btn';
    btn.textContent = n;
    btn.onclick = () => {
      if (n === next) {
        btn.classList.add('used');
        next++;
        if (next > 5) setTimeout(finish, 200);
      } else {
        hint.textContent = 'Ops, ordem errada! Tente de novo.';
        next = 1;
        wrap.querySelectorAll('.seq-btn').forEach((b) => b.classList.remove('used'));
      }
    };
    wrap.appendChild(btn);
  });
  content.appendChild(wrap);
}

function buildHoldGame(content, finish) {
  const hint = document.createElement('p');
  hint.className = 'hold-hint';
  hint.textContent = 'Segure o botão até a barra encher.';
  const wrap = document.createElement('div');
  wrap.className = 'hold-bar-wrap';
  const bar = document.createElement('div');
  bar.className = 'hold-bar';
  wrap.appendChild(bar);
  const btn = document.createElement('button');
  btn.className = 'seq-btn';
  btn.style.width = '120px';
  btn.textContent = '✋ Segurar';

  let progress = 0, holding = false, raf = null;
  function step() {
    if (holding) {
      progress += 1.6;
      bar.style.width = Math.min(100, progress) + '%';
      if (progress >= 100) { finish(); return; }
    } else {
      progress = Math.max(0, progress - 2);
      bar.style.width = progress + '%';
    }
    raf = requestAnimationFrame(step);
  }
  btn.onmousedown = () => holding = true;
  btn.onmouseup = () => holding = false;
  btn.onmouseleave = () => holding = false;
  btn.ontouchstart = (e) => { e.preventDefault(); holding = true; };
  btn.ontouchend = () => holding = false;
  step();

  content.appendChild(hint);
  content.appendChild(wrap);
  content.appendChild(btn);
}

function buildSimonGame(content, finish) {
  const options = ['🔴', '🟢', '🔵', '🟡'];
  const sequence = Array.from({ length: 4 }, () => options[Math.floor(Math.random() * 4)]);
  let showIndex = 0, inputIndex = 0;

  const hint = document.createElement('p');
  hint.className = 'hold-hint';
  hint.textContent = 'Observe a sequência...';
  content.appendChild(hint);

  const wrap = document.createElement('div');
  wrap.style.display = 'flex'; wrap.style.gap = '10px';
  const btns = options.map((o) => {
    const b = document.createElement('button');
    b.className = 'simon-btn';
    b.textContent = o;
    b.disabled = true;
    wrap.appendChild(b);
    return b;
  });
  content.appendChild(wrap);

  function playSequence() {
    if (showIndex >= sequence.length) {
      hint.textContent = 'Agora repita a sequência!';
      btns.forEach((b) => b.disabled = false);
      return;
    }
    const emoji = sequence[showIndex];
    const btn = btns[options.indexOf(emoji)];
    btn.classList.add('flash');
    setTimeout(() => {
      btn.classList.remove('flash');
      showIndex++;
      setTimeout(playSequence, 250);
    }, 500);
  }
  setTimeout(playSequence, 600);

  btns.forEach((b, i) => {
    b.onclick = () => {
      if (options[i] === sequence[inputIndex]) {
        inputIndex++;
        if (inputIndex >= sequence.length) setTimeout(finish, 200);
      } else {
        hint.textContent = 'Errado! Observe de novo...';
        inputIndex = 0; showIndex = 0;
        btns.forEach((bb) => bb.disabled = true);
        setTimeout(playSequence, 700);
      }
    };
  });
}

// ---------------------------------------------------------------------------
// Reuniões / votação
// ---------------------------------------------------------------------------
function openMeeting(msg) {
  gameState = 'meeting';
  currentMeeting = { phase: 'discussion' };
  myVoteTarget = null;
  document.getElementById('meeting-chat').innerHTML = '';
  document.getElementById('meeting-title').textContent = msg.reason === 'body' ? '💀 Corpo encontrado!' : '🚨 Reunião de Emergência';
  document.getElementById('overlay-meeting').classList.remove('hidden');
  document.getElementById('overlay-task').classList.add('hidden');
  startMeetingTimer(msg.discussionMs);
  renderVoteGrid(true);
}

function startMeetingTimer(ms) {
  const endsAt = Date.now() + ms;
  const el = document.getElementById('meeting-timer');
  function tick() {
    const remaining = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
    el.textContent = remaining + 's';
    if (remaining > 0 && gameState === 'meeting') setTimeout(tick, 250);
  }
  tick();
}

document.getElementById('btn-send-chat').onclick = sendChat;
document.getElementById('meeting-chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
function sendChat() {
  const input = document.getElementById('meeting-chat-input');
  const text = input.value.trim();
  if (!text) return;
  ws.send(JSON.stringify({ type: 'chat', text }));
  input.value = '';
}

function renderVoteGrid(disabled) {
  const grid = document.getElementById('meeting-votes');
  grid.innerHTML = '';
  Object.values(players).forEach((p) => {
    const card = document.createElement('div');
    card.className = 'vote-card' + (disabled ? ' disabled' : '') + (!p.alive ? ' disabled' : '');
    card.innerHTML = `<span class="v-emoji">${p.emoji}</span>${p.name}${!p.alive ? ' 👻' : ''}`;
    if (!disabled && p.alive) {
      card.onclick = () => castVote(p.id, card);
    }
    grid.appendChild(card);
  });
  const skip = document.createElement('div');
  skip.className = 'vote-card' + (disabled ? ' disabled' : '');
  skip.innerHTML = `<span class="v-emoji">⏭️</span>Pular votação`;
  if (!disabled) skip.onclick = () => castVote('skip', skip);
  grid.appendChild(skip);
}

function castVote(targetId, cardEl) {
  if (myVoteTarget) return;
  if (!me.alive) return;
  myVoteTarget = targetId;
  document.querySelectorAll('.vote-card').forEach((c) => c.classList.add('disabled'));
  cardEl.classList.add('voted-for');
  ws.send(JSON.stringify({ type: 'vote', targetId }));
}

function closeMeetingShowResult(msg) {
  msg.players.forEach((pl) => { if (players[pl.id]) Object.assign(players[pl.id], pl); if (pl.id === me.id) me.alive = pl.alive; });
  const title = document.getElementById('meeting-title');
  if (msg.ejected) {
    title.textContent = `${msg.ejected.name} foi expulso(a) da nave! Era ${msg.ejected.role === 'impostor' ? 'IMPOSTOR 🔪' : 'Tripulante 🛠️'}.`;
  } else {
    title.textContent = 'Ninguém foi expulso. A nave segue em alerta...';
  }
  document.getElementById('meeting-votes').innerHTML = '';
  document.getElementById('meeting-timer').textContent = '';
  setTimeout(() => {
    document.getElementById('overlay-meeting').classList.add('hidden');
    gameState = 'playing';
    requestAnimationFrame(gameLoop);
  }, 3500);
}

// ---------------------------------------------------------------------------
// Fim de jogo
// ---------------------------------------------------------------------------
function showGameOver(msg) {
  gameState = 'ended';
  document.getElementById('overlay-meeting').classList.add('hidden');
  document.getElementById('overlay-task').classList.add('hidden');
  const title = document.getElementById('gameover-title');
  title.textContent = msg.winner === 'crew' ? '🛠️ Tripulantes venceram!' : '🔪 Impostores venceram!';
  document.getElementById('gameover-reason').textContent = msg.reason;
  const rolesEl = document.getElementById('gameover-roles');
  rolesEl.innerHTML = '';
  msg.roles.forEach((r) => {
    const chip = document.createElement('div');
    chip.className = 'player-chip' + (!r.alive ? ' dead' : '');
    chip.textContent = `${r.role === 'impostor' ? '🔪' : '🛠️'} ${r.name}`;
    rolesEl.appendChild(chip);
  });
  document.getElementById('overlay-gameover').classList.remove('hidden');
}

document.getElementById('btn-back-lobby').onclick = () => {
  document.getElementById('overlay-gameover').classList.add('hidden');
  showScreen('screen-lobby');
  gameState = 'lobby';
  if (room.hostId === me.id) ws.send(JSON.stringify({ type: 'leaveToLobby' }));
};
