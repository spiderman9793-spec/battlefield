import { PROTOCOL_VERSION } from '../shared/catalog.js';
import { RealArenaEngine } from '../shared/gameEngine.js';

export class NetworkClient {
  constructor() {
    this.ws = null;
    this.localEngine = null;
    this.localInterval = null;
    this.playerId = 'plr_' + Math.random().toString(36).slice(2, 10);
    this.roomCode = null;
    this.seq = 1;
    this.clockOffsetMs = 0;
    this.rttMs = 0;
    this.transportMode = 'CONNECTING'; // 'WSS' | 'LOCAL_LOOPBACK'
    this.listeners = new Set();
    this.pingTimer = null;
  }

  onMessage(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emitLocal(envelope) {
    for (const fn of this.listeners) fn(envelope);
  }

  async connect() {
    if (this.transportMode === 'WSS' && this.ws?.readyState === WebSocket.OPEN) return 'WSS';
    if (this.transportMode === 'LOCAL_LOOPBACK') return 'LOCAL_LOOPBACK';

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${location.host}/ws`;

    return new Promise((resolve) => {
      let settled = false;
      const fallbackTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this._activateLocalLoopback();
          resolve('LOCAL_LOOPBACK');
        }
      }, 1500);

      try {
        const ws = new WebSocket(wsUrl);
        this.ws = ws;

        ws.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(fallbackTimer);
          this.transportMode = 'WSS';
          this._startClockSync();
          resolve('WSS');
        };

        ws.onmessage = (ev) => {
          try {
            const env = JSON.parse(ev.data);
            if (env.type === 'WELCOME_HANDSHAKE' && env.payload?.playerId) {
              this.playerId = env.payload.playerId;
            }
            if (env.type === 'ROOM_CREATE_RES' || env.type === 'ROOM_JOIN_RES') {
              this.roomCode = env.room_code || env.payload?.roomState?.roomCode || null;
              if (env.payload?.selfPlayerId) this.playerId = env.payload.selfPlayerId;
            }
            if (env.type === 'CLOCK_PONG') {
              const now = Date.now();
              this.rttMs = Math.max(0, now - env.payload.clientSendTsMs);
              this.clockOffsetMs = env.payload.serverRxTsMs + this.rttMs / 2 - now;
            }
            this.emitLocal(env);
          } catch {
            // ignore
          }
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(fallbackTimer);
            this._activateLocalLoopback();
            resolve('LOCAL_LOOPBACK');
          }
        };

        ws.onclose = () => {
          if (this.transportMode === 'WSS') {
            clearInterval(this.pingTimer);
            this._activateLocalLoopback();
          }
        };
      } catch {
        settled = true;
        clearTimeout(fallbackTimer);
        this._activateLocalLoopback();
        resolve('LOCAL_LOOPBACK');
      }
    });
  }

  _activateLocalLoopback() {
    if (this.localEngine) return;
    this.transportMode = 'LOCAL_LOOPBACK';
    this.localEngine = new RealArenaEngine(
      (targetId, env) => {
        if (targetId === this.playerId) {
          queueMicrotask(() => this.emitLocal(env));
        }
      },
      (roomCode, env) => {
        queueMicrotask(() => this.emitLocal(env));
      }
    );
    this.localEngine.registerConnection(this.playerId, { ipPrefix: '127.0.0' });
    this.localInterval = setInterval(() => this.localEngine.tick(Date.now()), 50);
    this.emitLocal({
      protocol_version: PROTOCOL_VERSION,
      msg_id: 'local_welcome',
      type: 'WELCOME_HANDSHAKE',
      seq: 0,
      client_ts_ms: Date.now(),
      server_ts_ms: Date.now(),
      room_code: null,
      sender_id: 'server_auth',
      payload: { playerId: this.playerId, transport: 'LOCAL_LOOPBACK' }
    });
  }

  _startClockSync() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send('CLOCK_PING', { pingSeq: this.seq, clientSendTsMs: Date.now() });
      }
    }, 5000);
  }

  send(type, payload = {}) {
    const env = {
      protocol_version: PROTOCOL_VERSION,
      msg_id: 'msg_' + Math.random().toString(36).slice(2, 12),
      type,
      seq: this.seq++,
      client_ts_ms: Date.now(),
      server_ts_ms: null,
      room_code: this.roomCode,
      sender_id: this.playerId,
      payload
    };

    if (this.transportMode === 'WSS' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(env));
    } else if (this.localEngine) {
      this.localEngine.handleMessage(this.playerId, env);
      if (type === 'ROOM_CREATE_REQ' || type === 'ROOM_JOIN_REQ') {
        // Keep roomCode synced from response
      }
    }
  }
}
