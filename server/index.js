import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';
import { WebSocketServer } from 'ws';
import { RealArenaEngine } from '../client/src/shared/gameEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const CLIENT_DIST = path.resolve(__dirname, '../client/dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream'
};

function getLanIps() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function handleRequest(req, res) {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: engine.rooms.size }));
    return;
  }

  if (fs.existsSync(CLIENT_DIST)) {
    const cleanUrl = (req.url || '/').split('?')[0];
    let filePath = path.join(CLIENT_DIST, cleanUrl === '/' ? 'index.html' : cleanUrl);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(CLIENT_DIST, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Real Arena Gateway Server running. Run npm run build in client/ for static dist.');
}

const socketsByPlayer = new Map();

const engine = new RealArenaEngine(
  (playerId, envelope) => {
    const ws = socketsByPlayer.get(playerId);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(envelope));
    }
  },
  (roomCode, envelope, excludeId = null) => {
    const room = engine.rooms.get(roomCode);
    if (!room) return;
    const raw = JSON.stringify(envelope);
    for (const p of room.players.values()) {
      if (p.isBot || p.playerId === excludeId) continue;
      const ws = socketsByPlayer.get(p.playerId);
      if (ws && ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }
);

function attachWsHandler(wss) {
  wss.on('connection', (ws, req) => {
    const playerId = 'plr_' + Math.random().toString(36).slice(2, 10);
    socketsByPlayer.set(playerId, ws);

    const remoteIp = req.socket.remoteAddress || '127.0.0.1';
    const ipPrefix = remoteIp.split('.').slice(0, 3).join('.') || '127.0.0';
    engine.registerConnection(playerId, { ipPrefix });

    ws.send(
      JSON.stringify(
        engine.envelope('WELCOME_HANDSHAKE', null, 'server_auth', {
          playerId
        })
      )
    );

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        engine.handleMessage(playerId, msg);
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on('close', () => {
      socketsByPlayer.delete(playerId);
      engine.handleDisconnect(playerId);
    });
  });
}

const httpServer = http.createServer(handleRequest);
const wssHttp = new WebSocketServer({ server: httpServer, path: '/ws' });
attachWsHandler(wssHttp);

setInterval(() => engine.tick(Date.now()), 50);

httpServer.listen(PORT, '0.0.0.0', async () => {
  console.log(`[RealArena] HTTP/WS listening on http://localhost:${PORT}`);

  try {
    const lanIps = getLanIps();
    const altNames = [
      { type: 2, value: 'localhost' },
      { type: 7, ip: '127.0.0.1' },
      ...lanIps.map((ip) => ({ type: 7, ip }))
    ];
    const pems = await selfsigned.generate(
      [{ name: 'commonName', value: lanIps[0] || 'localhost' }],
      {
        days: 30,
        keySize: 2048,
        extensions: [{ name: 'subjectAltName', altNames }]
      }
    );

    const httpsServer = https.createServer({ key: pems.private, cert: pems.cert }, handleRequest);
    const wssHttps = new WebSocketServer({ server: httpsServer, path: '/ws' });
    attachWsHandler(wssHttps);

    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      console.log(`[RealArena] HTTPS/WSS listening on https://localhost:${HTTPS_PORT}`);
      for (const ip of lanIps) {
        console.log(`[RealArena] Phone Wi-Fi URL: https://${ip}:${HTTPS_PORT}`);
      }
    });
  } catch (err) {
    console.error('[RealArena] HTTPS startup failed:', err?.message || err);
  }
});
