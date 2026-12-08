/* ============================================================================
   Hexhaven — Serverless Peer-to-Peer Multiplayer Transport
   - Online (GitHub Pages / HTTPS): Trystero WebRTC over public Nostr relays (wss://:443)
   - Offline / Same-origin fallback (Localhost / multi-tab testing): BroadcastChannel bus
   ============================================================================ */

const APP_ID = 'hexhaven-p2p-room-v2';
const PUBLIC_DIR_ROOM = 'hexhaven-public-directory-v2';
const TRYSTERO_URLS = [
  'https://esm.run/trystero@0.26.0',
  'https://cdn.jsdelivr.net/npm/trystero@0.26.0/+esm',
];

export function roomConfig(env = import.meta.env || {}) {
  const config = { appId: APP_ID, relayConfig: { redundancy: 3 } };
  if (env.VITE_SIGNALING_RELAYS) {
    const urls = JSON.parse(env.VITE_SIGNALING_RELAYS);
    if (!Array.isArray(urls) || !urls.length || urls.some(url => !/^wss:\/\//.test(url))) throw new Error('VITE_SIGNALING_RELAYS must be a JSON array of wss:// URLs.');
    config.relayConfig.urls = urls;
  }
  if (env.VITE_WEBRTC_ICE_SERVERS) {
    const iceServers = JSON.parse(env.VITE_WEBRTC_ICE_SERVERS);
    if (!Array.isArray(iceServers) || !iceServers.length || iceServers.some(server => !server.urls)) throw new Error('VITE_WEBRTC_ICE_SERVERS must be a JSON array of RTCIceServer objects.');
    config.rtcConfig = { iceServers, iceCandidatePoolSize: 2 };
  }
  return config;
}

function makePeerId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 12; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function createLocalBusProvider() {
  const localSelfId = makePeerId();
  const hasBC = typeof BroadcastChannel === 'function';

  function joinRoom(_config, roomId) {
    const bc = hasBC ? new BroadcastChannel(`islebuilder_local_${roomId}`) : null;
    const peers = new Set();
    const lastSeen = new Map();
    const joinCbs = new Set();
    const leaveCbs = new Set();
    const actionHandlers = new Map();
    let closed = false;

    const emitJoin = (pid) => {
      lastSeen.set(pid, Date.now());
      if (!peers.has(pid)) {
        peers.add(pid);
        joinCbs.forEach((cb) => cb(pid));
      }
    };
    const emitLeave = (pid) => {
      lastSeen.delete(pid);
      if (peers.delete(pid)) {
        leaveCbs.forEach((cb) => cb(pid));
      }
    };

    const onMsg = (ev) => {
      if (closed) return;
      const msg = ev.data;
      if (!msg || msg.from === localSelfId) return;
      if (msg.target && msg.target !== localSelfId) return;

      if (msg.sys === 'hello') {
        emitJoin(msg.from);
        if (bc) bc.postMessage({ sys: 'ack', from: localSelfId, target: msg.from });
      } else if (msg.sys === 'ack') {
        emitJoin(msg.from);
      } else if (msg.sys === 'bye') {
        emitLeave(msg.from);
      } else if (msg.ns) {
        emitJoin(msg.from);
        const list = actionHandlers.get(msg.ns);
        if (list) list.forEach((fn) => fn(msg.payload, msg.from));
      }
    };

    if (bc) {
      bc.addEventListener('message', onMsg);
      bc.postMessage({ sys: 'hello', from: localSelfId });
    }

    const heartbeat = bc
      ? setInterval(() => {
          if (!closed) {
            bc.postMessage({ sys: 'hello', from: localSelfId });
            for (const [peerId, seen] of lastSeen) if (Date.now() - seen > 10000) emitLeave(peerId);
          }
        }, 2200)
      : null;

    return {
      onPeerJoin(cb) {
        joinCbs.add(cb);
        peers.forEach((p) => cb(p));
      },
      onPeerLeave(cb) {
        leaveCbs.add(cb);
      },
      getPeers() {
        const obj = {};
        peers.forEach((p) => (obj[p] = true));
        return obj;
      },
      makeAction(ns) {
        if (!actionHandlers.has(ns)) actionHandlers.set(ns, new Set());
        const send = (payload, target) => {
          if (closed || !bc) return;
          bc.postMessage({ ns, payload, from: localSelfId, target: target || null });
        };
        const listen = (fn) => {
          actionHandlers.get(ns).add(fn);
        };
        return [send, listen];
      },
      leave() {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        if (bc) {
          try {
            bc.postMessage({ sys: 'bye', from: localSelfId });
            bc.close();
          } catch {
            // ignore
          }
        }
        peers.clear();
      },
    };
  }

  return {
    kind: 'local',
    selfId: localSelfId,
    joinRoom,
  };
}

let cachedProviderPromise = null;

async function resolveProvider() {
  if (cachedProviderPromise) return cachedProviderPromise;
  cachedProviderPromise = (async () => {
    const canTryRemote =
      typeof location !== 'undefined' &&
      (location.protocol === 'https:' || location.protocol === 'http:') &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);

    const localDev = import.meta.env?.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('transport') === 'local';
    if (canTryRemote && !localDev) {
      for (const url of TRYSTERO_URLS) {
        try {
          const mod = await Promise.race([
            import(/* @vite-ignore */ url),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
          ]);
          if (mod && typeof mod.joinRoom === 'function') {
            return {
              kind: 'online',
              selfId: mod.selfId || makePeerId(),
              joinRoom: (cfg, id) => {
                const room = mod.joinRoom({ ...cfg, ...roomConfig() }, id);
                return {
                  makeAction: (...args) => room.makeAction(...args),
                  getPeers: () => room.getPeers(),
                  onPeerJoin: (callback) => { room.onPeerJoin = callback; Object.keys(room.getPeers()).forEach(callback); },
                  onPeerLeave: (callback) => { room.onPeerLeave = callback; },
                  leave: () => room.leave(),
                };
              },
            };
          }
        } catch {
          // Try next CDN mirror or fall back to local tab bus
        }
      }
    }
    if (canTryRemote && !localDev) throw new Error('signaling_unavailable');
    return createLocalBusProvider();
  })().catch((error) => { cachedProviderPromise = null; throw error; });
  return cachedProviderPromise;
}

function bindAction(room, name) {
  const res = room.makeAction(name);
  if (Array.isArray(res)) {
    return {
      send: (data, target) => res[0](data, target),
      listen: (cb) => res[1](cb),
    };
  }
  return {
    send: (data, target) => res.send(data, target ? { target } : undefined),
    listen: (cb) => {
      res.onMessage = (data, meta) => cb(data, (meta && (meta.peerId || meta.userId)) || meta);
    },
  };
}

export class IslandNet {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.provider = null;
    this.room = null;
    this.dirRoom = null;
    this.dirTimer = null;
    this.dirAdPayload = null;
    this._dirPubSend = null;
    this.sendC2H = null;
    this.sendH2C = null;
    this.sendFX = null;
    this.isHost = false;
    this.roomCode = null;
    this.selfId = null;
    this.hostPeerId = null;
    this._lastSeen = new Map(); this._heartbeatTimer = null; this._sendHello = null;
    const wake = () => {
      if (!this.room) return;
      if (this.isHost) { this._lastSeen.clear(); Object.keys(this.room.getPeers()).forEach(id => this._lastSeen.set(id, Date.now())); }
      else this._lastHostSeen = Date.now();
      this._sendHeartbeat?.(); this._sendHello?.(this.hostPeerId);
    };
    if (typeof window !== 'undefined') window.addEventListener('online', wake);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  }

  _bindHeartbeat() {
    const room = this.room, heartbeat = bindAction(room, 'heartbeat');
    this._lastHostSeen = Date.now();
    Object.keys(room.getPeers()).forEach(id => this._lastSeen.set(id, Date.now()));
    heartbeat.listen((msg, peerId) => {
      if (this.isHost) this._lastSeen.set(peerId, Date.now());
      else if (peerId === this.hostPeerId) this._lastHostSeen = Date.now();
      if (msg?.ping) heartbeat.send({ pong: 1 }, peerId);
    });
    this._sendHeartbeat = () => heartbeat.send({ ping: 1 }, this.isHost ? undefined : this.hostPeerId);
    this._heartbeatTimer = setInterval(() => {
      if (this.room !== room) return;
      const now = Date.now();
      const timeout = typeof document !== 'undefined' && document.hidden ? 120000 : 45000;
      if (this.isHost) {
        for (const [peerId, seen] of this._lastSeen) if (now - seen > timeout) {
          this._lastSeen.delete(peerId); this.cb.onPeerLeave?.(peerId);
        }
      } else if (this.hostPeerId && now - this._lastHostSeen > timeout) {
        this._lastHostSeen = now; this.cb.onHostLost?.(); return;
      }
      this._sendHeartbeat();
    }, 5000);
  }

  async init() {
    this.provider = await resolveProvider();
    this.selfId = this.provider.selfId;
    return {
      kind: this.provider.kind,
      selfId: this.selfId,
    };
  }

  generateRoomCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  async hostRoom(code, adInfo = null) {
    this.leaveAll();
    await this.init();
    this.isHost = true;
    this.roomCode = code;
    this.hostPeerId = this.selfId;

    this.room = this.provider.joinRoom({ appId: APP_ID }, `room-${code}`);
    const c2h = bindAction(this.room, 'c2h');
    const h2c = bindAction(this.room, 'h2c');
    const fx = bindAction(this.room, 'fx');
    this.sendH2C = h2c.send;
    this.sendFX = fx.send;

    c2h.listen((msg, peerId) => {
      this._lastSeen.set(peerId, Date.now());
      if (this.cb.onHostReceive) this.cb.onHostReceive(msg, peerId);
    });
    fx.listen((msg, peerId) => {
      if (this.cb.onRemoteFx) this.cb.onRemoteFx(msg, peerId);
    });
    this.room.onPeerJoin((peerId) => {
      this._lastSeen.set(peerId, Date.now());
      if (this.cb.onPeerJoin) this.cb.onPeerJoin(peerId);
    });
    this.room.onPeerLeave((peerId) => {
      this._lastSeen.delete(peerId);
      if (this.cb.onPeerLeave) this.cb.onPeerLeave(peerId);
    });

    this._bindHeartbeat();
    this.updateDirectoryAd(adInfo);
    return this.provider.kind;
  }

  updateDirectoryAd(adInfo) {
    this.dirAdPayload = adInfo && adInfo.open ? { ...adInfo, ts: Date.now() } : null;
    if (!this.isHost || !this.provider) return;

    if (this.dirAdPayload) {
      if (!this.dirRoom) {
        this.dirRoom = this.provider.joinRoom({ appId: APP_ID }, PUBLIC_DIR_ROOM);
        const pub = bindAction(this.dirRoom, 'pub');
        const seek = bindAction(this.dirRoom, 'seek');
        this._dirPubSend = pub.send;

        const sendAd = (target) => {
          if (this.dirAdPayload && this._dirPubSend) {
            this._dirPubSend({ ...this.dirAdPayload, ts: Date.now() }, target);
          }
        };
        seek.listen((_req, peerId) => sendAd(peerId));
        this.dirRoom.onPeerJoin((peerId) => sendAd(peerId));
        sendAd();
        this.dirTimer = setInterval(() => sendAd(), 15000);
      } else if (this._dirPubSend) {
        this._dirPubSend({ ...this.dirAdPayload, ts: Date.now() });
      }
    } else {
      this._closeDirectory();
    }
  }

  _closeDirectory() {
    if (this.dirTimer) {
      clearInterval(this.dirTimer);
      this.dirTimer = null;
    }
    if (this.dirRoom) {
      if (this._dirPubSend && this.roomCode) {
        try {
          this._dirPubSend({ code: this.roomCode, closed: true });
        } catch {
          // ignore
        }
      }
      try {
        this.dirRoom.leave();
      } catch {
        // ignore
      }
      this.dirRoom = null;
      this._dirPubSend = null;
    }
  }

  async joinRoomByCode(code, playerName, timeoutMs = 9500, resumeToken = null) {
    this.leaveAll();
    await this.init();
    this.isHost = false;
    this.roomCode = code;
    this.hostPeerId = null;

    return new Promise((resolve, reject) => {
      let settled = false;
      let helloTimer = null;
      let timeoutId = null;
      this._cancelJoin = () => {
        if (settled) return;
        settled = true; clearInterval(helloTimer); clearTimeout(timeoutId); reject(new Error('cancelled'));
      };

      this.room = this.provider.joinRoom({ appId: APP_ID }, `room-${code}`);
      const c2h = bindAction(this.room, 'c2h');
      const h2c = bindAction(this.room, 'h2c');
      const fx = bindAction(this.room, 'fx');
      this.sendC2H = c2h.send;
      this.sendFX = fx.send;

      const sendHello = (target) => {
        if (this.sendC2H) {
          this.sendC2H({ t: 'hello', name: playerName, clientId: this.selfId, resumeToken }, target);
        }
      };

      this._sendHello = sendHello;
      this.room.onPeerJoin((peerId) => {
        sendHello(peerId);
      });

      this.room.onPeerLeave((peerId) => {
        if (peerId === this.hostPeerId && this.cb.onHostLost) {
          this.cb.onHostLost();
        }
      });

      h2c.listen((msg, peerId) => {
        if (this.hostPeerId && peerId !== this.hostPeerId) return;
        if (msg && msg.t === 'reject') {
          if (!settled) {
            settled = true;
            clearInterval(helloTimer);
            clearTimeout(timeoutId);
            this.leaveAll();
            reject(new Error(msg.reason || 'rejected'));
          }
          return;
        }
        if (msg && msg.t === 'state') {
          this.hostPeerId = peerId; this._lastHostSeen = Date.now();
          if (!settled) {
            settled = true;
            clearInterval(helloTimer);
            clearTimeout(timeoutId);
            this._cancelJoin = null;
            resolve({ kind: this.provider.kind, state: msg });
          }
          if (this.cb.onGuestState) this.cb.onGuestState(msg);
        }
      });

      fx.listen((msg, peerId) => {
        if (peerId !== this.hostPeerId) return;
        if (this.cb.onRemoteFx) this.cb.onRemoteFx(msg, peerId);
      });

      this._bindHeartbeat();
      sendHello();
      helloTimer = setInterval(() => sendHello(), 2500);
      timeoutId = setTimeout(() => {
        if (!settled) {
          settled = true;
          clearInterval(helloTimer);
          this.leaveAll();
          reject(new Error('timeout'));
        }
      }, timeoutMs);
    });
  }

  async findRandomPublicRoom(waitMs = 4500) {
    await this.init();
    return new Promise((resolve, reject) => {
      let done = false;
      const dir = this.provider.joinRoom({ appId: APP_ID }, PUBLIC_DIR_ROOM);
      const pub = bindAction(dir, 'pub');
      const seek = bindAction(dir, 'seek');

      const cleanup = () => {
        try {
          dir.leave();
        } catch {
          // ignore
        }
      };

      pub.listen((ad) => {
        if (done || !ad || ad.closed || !ad.open) return;
        if (!ad.code || ad.count >= ad.maxPlayers) return;
        done = true;
        clearInterval(seekTimer);
        clearTimeout(timer);
        cleanup();
        resolve(ad);
      });

      dir.onPeerJoin((peerId) => {
        seek.send({ ask: 1 }, peerId);
      });
      seek.send({ ask: 1 });
      const seekTimer = setInterval(() => seek.send({ ask: 1 }), 2500);
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          clearInterval(seekTimer);
          cleanup();
          reject(new Error('no_public_room'));
        }
      }, waitMs);
    });
  }

  broadcastState(statePayload, targetPeerId) {
    if (this.isHost && this.sendH2C) {
      this.sendH2C({ t: 'state', ...statePayload }, targetPeerId);
    }
  }

  sendReject(targetPeerId, reason) {
    if (this.isHost && this.sendH2C) {
      this.sendH2C({ t: 'reject', reason }, targetPeerId);
    }
  }

  sendGuestAction(actPayload) {
    if (!this.isHost && this.sendC2H) {
      this.sendC2H(actPayload, this.hostPeerId);
    }
  }

  broadcastFx(fxPayload, targetPeerId = null) {
    if (this.sendFX) {
      this.sendFX(fxPayload, targetPeerId);
    }
  }

  leaveAll() {
    this._cancelJoin?.(); this._cancelJoin = null;
    clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; this._lastSeen.clear(); this._sendHeartbeat = null; this._sendHello = null;
    this._closeDirectory();
    if (this.room) {
      try {
        this.room.leave();
      } catch {
        // ignore
      }
    }
    this.room = null;
    this.sendC2H = null;
    this.sendH2C = null;
    this.sendFX = null;
    this.isHost = false;
    this.roomCode = null;
    this.hostPeerId = null;
  }
}
