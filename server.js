// ============================================================================
// IMPOSTOR A BORDO — servidor LAN
// Servidor HTTP + WebSocket escrito com módulos nativos do Node (sem libs
// externas), para poder rodar em qualquer rede local sem precisar de "npm
// install". Serve os arquivos estáticos de /public e gerencia todas as salas,
// jogadores, papéis, tarefas, mortes, reuniões e votação.
// ============================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ----------------------------------------------------------------------------
// Servidor HTTP estático
// ----------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, urlPath);

  // Impede sair da pasta public
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Acesso negado');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Não encontrado');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ----------------------------------------------------------------------------
// Implementação mínima de WebSocket (RFC 6455) — sem dependências externas
// ----------------------------------------------------------------------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
}

function encodeFrame(payloadStr) {
  const payload = Buffer.from(payloadStr, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

// Decodifica frames recebidos (podem vir múltiplos/parciais no mesmo chunk TCP)
function makeFrameParser(onMessage, onClose) {
  let buffer = Buffer.alloc(0);

  return function feed(chunk) {
    buffer = Buffer.concat([buffer, chunk]);

    while (true) {
      if (buffer.length < 2) return;
      const b0 = buffer[0];
      const b1 = buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buffer.length < offset + 2) return;
        len = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (len === 127) {
        if (buffer.length < offset + 8) return;
        len = Number(buffer.readBigUInt64BE(offset));
        offset += 8;
      }

      let maskKey = null;
      if (masked) {
        if (buffer.length < offset + 4) return;
        maskKey = buffer.slice(offset, offset + 4);
        offset += 4;
      }

      if (buffer.length < offset + len) return; // frame incompleto, espera mais dados

      let payload = buffer.slice(offset, offset + len);
      if (masked) {
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ maskKey[i % 4];
        payload = unmasked;
      }

      buffer = buffer.slice(offset + len);

      if (opcode === 0x8) { // close
        onClose();
        return;
      } else if (opcode === 0x1) { // texto
        onMessage(payload.toString('utf8'));
      }
      // outros opcodes (ping/pong/binário) são ignorados nesta implementação simples
    }
  };
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }

  const accept = acceptKey(key);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const conn = {
    socket,
    send(obj) {
      try { socket.write(encodeFrame(JSON.stringify(obj))); } catch (e) { /* socket fechado */ }
    },
  };

  const feed = makeFrameParser(
    (msg) => handleMessage(conn, msg),
    () => handleClose(conn)
  );

  socket.on('data', feed);
  socket.on('error', () => handleClose(conn));
  socket.on('close', () => handleClose(conn));

  onConnection(conn);
});

server.listen(PORT, '0.0.0.0', () => {
  const nets = require('os').networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  console.log('====================================================');
  console.log('  IMPOSTOR A BORDO — servidor rodando!');
  console.log(`  Neste computador: http://localhost:${PORT}`);
  ips.forEach((ip) => console.log(`  Na rede local:    http://${ip}:${PORT}`));
  console.log('  Compartilhe o link "Na rede local" com quem for jogar.');
  console.log('====================================================');
});

// ============================================================================
// LÓGICA DO JOGO
// ============================================================================

const ROOMS = new Map(); // codigo -> room

const MODES = {
  normal: { maxPlayers: 10, impostorRatio: 0.2, minImpostors: 1, maxImpostors: 3, revealImpostor: false, meetings: true },
  escondeesconde: { maxPlayers: 15, impostorRatio: 1 / 15, minImpostors: 1, maxImpostors: 1, revealImpostor: true, meetings: false },
};

// Layout do mapa — usado apenas para posição inicial / referência de tarefas.
// As coordenadas reais das estações de tarefa vivem no cliente, mas mantemos
// aqui uma lista dos IDs válidos para não confiar cegamente no cliente.
const TASK_STATIONS = [
  'cozinha_fogao', 'cozinha_lixo', 'comunicacoes_antena', 'laboratorio_amostra',
  'oficina_motor', 'energia_fios', 'navegacao_curso', 'armazem_caixas',
  'cafeteria_dados',
];

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function createRoom() {
  let code;
  do { code = randomCode(); } while (ROOMS.has(code));
  const room = {
    code,
    players: new Map(), // id -> player
    mode: 'normal',
    hostId: null,
    state: 'lobby', // lobby | playing | meeting | ended
    tasksTotal: 0,
    tasksDone: 0,
    meeting: null,
    startedAt: null,
    hideSeekTimer: null,
  };
  ROOMS.set(code, room);
  return room;
}

function emojiFallback() { return ['🐱','🐶','🐸','🐼','🐧','🦊','🐵','🐰','🐯','🦁','🐮','🐷','🐔','🦄','🐙'][Math.floor(Math.random()*15)]; }

function publicPlayer(p) {
  return { id: p.id, name: p.name, emoji: p.emoji, color: p.color, alive: p.alive, x: p.x, y: p.y, isHost: p.isHost };
}

function broadcast(room, obj) {
  for (const p of room.players.values()) p.conn.send(obj);
}

function sendLobby(room) {
  broadcast(room, {
    type: 'lobbyUpdate',
    code: room.code,
    mode: room.mode,
    hostId: room.hostId,
    players: [...room.players.values()].map(publicPlayer),
    modes: MODES,
  });
}

function aliveCrew(room) {
  return [...room.players.values()].filter((p) => p.alive && p.role === 'crew');
}
function aliveImpostors(room) {
  return [...room.players.values()].filter((p) => p.alive && p.role === 'impostor');
}

function checkWinConditions(room) {
  if (room.state !== 'playing' && room.state !== 'meeting') return;
  const crew = aliveCrew(room);
  const imp = aliveImpostors(room);

  if (imp.length === 0) return endGame(room, 'crew', 'Todos os impostores foram eliminados!');
  if (imp.length >= crew.length) return endGame(room, 'impostor', 'Os impostores dominaram a nave!');
  if (room.tasksTotal > 0 && room.tasksDone >= room.tasksTotal) return endGame(room, 'crew', 'Todas as tarefas foram concluídas!');
}

function endGame(room, winner, reason) {
  room.state = 'ended';
  if (room.hideSeekTimer) { clearInterval(room.hideSeekTimer); room.hideSeekTimer = null; }
  broadcast(room, {
    type: 'gameOver',
    winner,
    reason,
    roles: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, role: p.role, alive: p.alive })),
  });
}

function assignTasks(room) {
  const modeCfg = MODES[room.mode];
  room.tasksTotal = 0;
  const crew = [...room.players.values()].filter((p) => p.role === 'crew');
  for (const p of room.players.values()) {
    if (p.role === 'crew') {
      const count = 5;
      const shuffled = [...TASK_STATIONS].sort(() => Math.random() - 0.5);
      p.tasks = shuffled.slice(0, count).map((id) => ({ id, done: false }));
      room.tasksTotal += p.tasks.length;
    } else {
      // impostores recebem tarefas falsas (visuais, não contam para o total)
      const shuffled = [...TASK_STATIONS].sort(() => Math.random() - 0.5);
      p.tasks = shuffled.slice(0, 5).map((id) => ({ id, done: false, fake: true }));
    }
  }
}

function startGame(room) {
  const modeCfg = MODES[room.mode];
  const players = [...room.players.values()];
  const n = players.length;
  let numImpostors = room.mode === 'escondeesconde'
    ? 1
    : Math.min(modeCfg.maxImpostors, Math.max(modeCfg.minImpostors, Math.round(n * modeCfg.impostorRatio)));
  numImpostors = Math.min(numImpostors, Math.max(1, Math.floor(n / 2) - (room.mode === 'normal' ? 1 : 0)));
  numImpostors = Math.max(1, numImpostors);

  const shuffled = [...players].sort(() => Math.random() - 0.5);
  shuffled.forEach((p, i) => {
    p.role = i < numImpostors ? 'impostor' : 'crew';
    p.alive = true;
    p.x = 500 + (Math.random() * 80 - 40);
    p.y = 120 + (Math.random() * 40 - 20);
    p.killCooldownUntil = 0;
    p.emergencyUsed = false;
  });

  assignTasks(room);
  room.state = 'playing';
  room.tasksDone = 0;
  room.startedAt = Date.now();
  room.deadBodies = [];

  const impostorIds = shuffled.filter((p) => p.role === 'impostor').map((p) => p.id);

  for (const p of room.players.values()) {
    p.conn.send({
      type: 'gameStart',
      mode: room.mode,
      you: {
        id: p.id,
        role: p.role,
        tasks: p.tasks,
      },
      // no modo esconde-esconde, o impostor é revelado a todos; no normal, só os
      // próprios impostores sabem quem são os outros impostores.
      impostorIds: (room.mode === 'escondeesconde' || p.role === 'impostor') ? impostorIds : [],
      players: [...room.players.values()].map(publicPlayer),
      tasksTotal: room.tasksTotal,
    });
  }

  if (room.mode === 'escondeesconde') {
    room.hideSeekEndsAt = Date.now() + 5 * 60 * 1000; // 5 minutos
    broadcast(room, { type: 'timer', endsAt: room.hideSeekEndsAt, label: 'Sobreviva!' });
    room.hideSeekTimer = setInterval(() => {
      if (room.state !== 'playing') { clearInterval(room.hideSeekTimer); return; }
      if (Date.now() >= room.hideSeekEndsAt) {
        clearInterval(room.hideSeekTimer);
        endGame(room, 'crew', 'Os tripulantes sobreviveram até o fim do tempo!');
      }
    }, 1000);
  }
}

function startMeeting(room, reason, calledBy, bodyId) {
  if (room.state !== 'playing') return;
  room.state = 'meeting';
  room.meeting = {
    reason, calledBy, bodyId,
    votes: {}, // voterId -> targetId | 'skip'
    phase: 'discussion',
  };
  broadcast(room, {
    type: 'meetingStart',
    reason,
    calledBy,
    bodyId,
    players: [...room.players.values()].map(publicPlayer),
    discussionMs: 20000,
    votingMs: 25000,
  });

  setTimeout(() => {
    if (!room.meeting) return;
    room.meeting.phase = 'voting';
    broadcast(room, { type: 'votingStart', votingMs: 25000 });
    setTimeout(() => resolveMeeting(room), 25000);
  }, 20000);
}

function resolveMeeting(room) {
  if (!room.meeting) return;
  const tally = {};
  for (const targetId of Object.values(room.meeting.votes)) {
    tally[targetId] = (tally[targetId] || 0) + 1;
  }
  let ejectedId = null;
  let maxVotes = 0;
  let tie = false;
  for (const [id, count] of Object.entries(tally)) {
    if (id === 'skip') continue;
    if (count > maxVotes) { maxVotes = count; ejectedId = id; tie = false; }
    else if (count === maxVotes && maxVotes > 0) { tie = true; }
  }
  const skipVotes = tally['skip'] || 0;
  if (tie || skipVotes >= maxVotes) ejectedId = null;

  let ejectedInfo = null;
  if (ejectedId && room.players.has(ejectedId)) {
    const p = room.players.get(ejectedId);
    p.alive = false;
    ejectedInfo = { id: p.id, name: p.name, role: p.role };
  }

  broadcast(room, {
    type: 'meetingResult',
    ejected: ejectedInfo,
    tally,
    players: [...room.players.values()].map(publicPlayer),
  });

  room.meeting = null;
  room.state = 'playing';
  checkWinConditions(room);
}

// ----------------------------------------------------------------------------
// Conexões
// ----------------------------------------------------------------------------
let nextId = 1;

function onConnection(conn) {
  conn.player = null; // preenchido após "join"
}

function handleClose(conn) {
  const p = conn.player;
  if (!p) return;
  const room = ROOMS.get(p.roomCode);
  if (!room) return;
  room.players.delete(p.id);

  if (room.players.size === 0) {
    if (room.hideSeekTimer) clearInterval(room.hideSeekTimer);
    ROOMS.delete(room.code);
    return;
  }

  if (room.hostId === p.id) {
    room.hostId = [...room.players.keys()][0];
    room.players.get(room.hostId).isHost = true;
  }

  if (room.state === 'lobby') {
    sendLobby(room);
  } else {
    broadcast(room, { type: 'playerLeft', id: p.id, players: [...room.players.values()].map(publicPlayer) });
    checkWinConditions(room);
  }
}

function handleMessage(conn, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }

  if (msg.type === 'join') {
    let room;
    if (msg.roomCode) {
      room = ROOMS.get(msg.roomCode.toUpperCase());
      if (!room) { conn.send({ type: 'error', message: 'Sala não encontrada.' }); return; }
      if (room.state !== 'lobby') { conn.send({ type: 'error', message: 'Essa partida já começou.' }); return; }
      if (room.players.size >= MODES[room.mode].maxPlayers) { conn.send({ type: 'error', message: 'Sala cheia.' }); return; }
    } else {
      room = createRoom();
    }

    const id = 'p' + (nextId++);
    const isHost = room.players.size === 0;
    const player = {
      id, conn, roomCode: room.code,
      name: (msg.name || 'Jogador').slice(0, 16),
      emoji: msg.emoji || emojiFallback(),
      color: msg.color || '#e74c3c',
      x: 500, y: 400,
      alive: true, role: 'crew', tasks: [],
      isHost, killCooldownUntil: 0, emergencyUsed: false,
    };
    if (isHost) room.hostId = id;
    room.players.set(id, player);
    conn.player = player;

    conn.send({ type: 'joined', id, roomCode: room.code, isHost });
    sendLobby(room);
    return;
  }

  const p = conn.player;
  if (!p) return;
  const room = ROOMS.get(p.roomCode);
  if (!room) return;

  switch (msg.type) {
    case 'setMode': {
      if (p.id !== room.hostId || room.state !== 'lobby') return;
      if (!MODES[msg.mode]) return;
      room.mode = msg.mode;
      sendLobby(room);
      break;
    }
    case 'startGame': {
      if (p.id !== room.hostId || room.state !== 'lobby') return;
      if (room.players.size < 4) { p.conn.send({ type: 'error', message: 'Mínimo de 4 jogadores para começar.' }); return; }
      startGame(room);
      break;
    }
    case 'move': {
      if (room.state !== 'playing' || !p.alive) return;
      if (typeof msg.x === 'number' && typeof msg.y === 'number') {
        p.x = Math.max(0, Math.min(1000, msg.x));
        p.y = Math.max(0, Math.min(700, msg.y));
        broadcast(room, { type: 'playerMoved', id: p.id, x: p.x, y: p.y });
      }
      break;
    }
    case 'taskComplete': {
      if (room.state !== 'playing' || !p.alive) return;
      const task = p.tasks.find((t) => t.id === msg.taskId && !t.done);
      if (!task) return;
      task.done = true;
      if (!task.fake) {
        room.tasksDone++;
        broadcast(room, { type: 'tasksProgress', done: room.tasksDone, total: room.tasksTotal });
      }
      p.conn.send({ type: 'yourTasks', tasks: p.tasks });
      checkWinConditions(room);
      break;
    }
    case 'kill': {
      if (room.state !== 'playing' || !p.alive || p.role !== 'impostor') return;
      if (Date.now() < p.killCooldownUntil) return;
      const target = room.players.get(msg.targetId);
      if (!target || !target.alive || target.role === 'impostor') return;
      const dist = Math.hypot(target.x - p.x, target.y - p.y);
      if (dist > 70) return;
      target.alive = false;
      room.deadBodies = room.deadBodies || [];
      const bodyId = 'body' + Date.now();
      room.deadBodies.push({ bodyId, x: target.x, y: target.y, name: target.name, victimId: target.id });
      p.killCooldownUntil = Date.now() + 25000;
      broadcast(room, { type: 'playerKilled', id: target.id, bodyId, x: target.x, y: target.y });
      checkWinConditions(room);
      break;
    }
    case 'reportBody': {
      if (room.state !== 'playing' || !p.alive) return;
      startMeeting(room, 'body', p.id, msg.bodyId);
      break;
    }
    case 'callMeeting': {
      if (room.state !== 'playing' || !p.alive) return;
      if (!MODES[room.mode].meetings) return;
      if (p.emergencyUsed) return;
      p.emergencyUsed = true;
      startMeeting(room, 'emergency', p.id, null);
      break;
    }
    case 'chat': {
      if (room.state !== 'meeting') return;
      if (!p.alive) return; // fantasmas não falam na reunião
      broadcast(room, { type: 'chatMessage', from: p.name, emoji: p.emoji, text: String(msg.text || '').slice(0, 200) });
      break;
    }
    case 'vote': {
      if (room.state !== 'meeting' || !room.meeting || room.meeting.phase !== 'voting') return;
      if (!p.alive) return;
      if (room.meeting.votes[p.id]) return;
      room.meeting.votes[p.id] = msg.targetId;
      broadcast(room, { type: 'voteCast', voterId: p.id });
      const aliveCount = [...room.players.values()].filter((pl) => pl.alive).length;
      if (Object.keys(room.meeting.votes).length >= aliveCount) {
        resolveMeeting(room);
      }
      break;
    }
    case 'tagHideSeek': { // toque do impostor no modo esconde-esconde
      if (room.state !== 'playing' || room.mode !== 'escondeesconde' || !p.alive || p.role !== 'impostor') return;
      const target = room.players.get(msg.targetId);
      if (!target || !target.alive || target.role === 'impostor') return;
      const dist = Math.hypot(target.x - p.x, target.y - p.y);
      if (dist > 60) return;
      target.alive = false;
      broadcast(room, { type: 'playerTagged', id: target.id });
      checkWinConditions(room);
      break;
    }
    case 'leaveToLobby': {
      if (p.id !== room.hostId) return;
      room.state = 'lobby';
      if (room.hideSeekTimer) clearInterval(room.hideSeekTimer);
      for (const pl of room.players.values()) { pl.alive = true; pl.role = 'crew'; }
      sendLobby(room);
      break;
    }
  }
}
