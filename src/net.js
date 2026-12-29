/* ============================================================================
   Hexhaven — Serverless Peer-to-Peer Multiplayer Transport
   - Default (HTTPS & localhost): Trystero WebRTC over curated Nostr relays (wss://:443)
     with MQTT backup and PeerJS (0.peerjs.com) fallback for direct room-code joins
   - Optional forced modes via Settings: Trystero (Nostr / MQTT / BitTorrent), PeerJS, Local
   - Offline fallback (?net=local or offline): Same-origin BroadcastChannel bus
   ============================================================================ */

const APP_ID = 'islebuilder-p2p-room-v1';
const PUBLIC_DIR_ROOM = 'islebuilder-public-directory-v1';
const PEERJS_ROOM_PREFIX = 'hexhaven-room-';
const PEERJS_PEER_PREFIX = 'pjs:';

export const NET_TRANSPORT_MODES = [
  'auto',
  'trystero_nostr',
  'trystero_mqtt',
  'trystero_torrent',
  'peerjs',
  'local',
];

export function normalizeNetTransportMode(mode) {
  return NET_TRANSPORT_MODES.includes(mode) ? mode : 'auto';
}

export const TRYSTERO_STRATEGY_URLS = {
  nostr: [
    'https://esm.run/@trystero-p2p/nostr@0.27.0',
    'https://cdn.jsdelivr.net/npm/@trystero-p2p/nostr@0.27.0/+esm',
  ],
  mqtt: [
    'https://esm.run/@trystero-p2p/mqtt@0.27.0',
    'https://cdn.jsdelivr.net/npm/@trystero-p2p/mqtt@0.27.0/+esm',
  ],
  torrent: [
    'https://esm.run/@trystero-p2p/torrent@0.27.0',
    'https://cdn.jsdelivr.net/npm/@trystero-p2p/torrent@0.27.0/+esm',
  ],
  nostr_legacy: ['https://esm.run/trystero@0.22.0/nostr'],
};

export const TRYSTERO_URLS = [
  ...TRYSTERO_STRATEGY_URLS.nostr,
  ...TRYSTERO_STRATEGY_URLS.mqtt,
  ...TRYSTERO_STRATEGY_URLS.nostr_legacy,
];

export const PEERJS_URLS = [
  'https://esm.run/peerjs@1.5.4',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm',
];

// Curated public Nostr relays vetted in @trystero-p2p/nostr@0.27.0
// (rate-limiting/banning relays such as relay.damus.io, nos.lol, nostr.mom removed;
// paid-write/non-ephemeral relays such as nostr.wine excluded)
export const NOSTR_RELAYS = [
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://nostr.azzamo.net',
  'wss://relay.nostr.net',
  'wss://nostr-pub.wellorder.net',
  'wss://relay.ditto.pub',
  'wss://yabu.me',
];

export const ROOM_RTC_CONFIG = {
  iceCandidatePoolSize: 10,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    // OpenRelay community TURN servers for cellular CGNAT / strict NAT traversal
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
};

export function buildTrysteroRoomConfig(strategy = 'nostr') {
  if (strategy === 'mqtt' || strategy === 'torrent') {
    return {
      appId: APP_ID,
      relayConfig: {
        redundancy: 2,
      },
      rtcConfig: ROOM_RTC_CONFIG,
    };
  }
  return {
    appId: APP_ID,
    // Legacy v0.22 keys (kept for backwards compatibility)
    relayUrls: NOSTR_RELAYS,
    relayRedundancy: 2,
    // v0.24+ / v0.27 config shape
    relayConfig: {
      urls: NOSTR_RELAYS,
      redundancy: 2,
    },
    rtcConfig: ROOM_RTC_CONFIG,
  };
}

export function formatPeerJsHostId(code) {
  return `${PEERJS_ROOM_PREFIX}${String(code || '').trim()}`;
}

export function buildPeerJsConfig() {
  return {
    debug: 0,
    config: ROOM_RTC_CONFIG,
  };
}

function isLocalhostOrigin() {
  if (typeof location === 'undefined') return false;
  return (
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]'
  );
}

function wantsForcedLocalBus() {
  if (typeof location === 'undefined') return false;
  try {
    const params = new URLSearchParams(location.search || '');
    return params.get('net') === 'local' || params.get('localbus') === '1';
  } catch {
    return false;
  }
}

function canUseRemoteNetwork() {
  return (
    !wantsForcedLocalBus() &&
    typeof location !== 'undefined' &&
    (location.protocol === 'https:' || location.protocol === 'http:' || isLocalhostOrigin()) &&
    (typeof navigator === 'undefined' || navigator.onLine !== false)
  );
}

function makePeerId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 12; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function extractPeerId(arg) {
  if (!arg) return null;
  if (typeof arg === 'string') return arg;
  return arg.peerId || arg.userId || null;
}

function bindPeerEvent(room, primaryName, fallbackName, cb) {
  if (!room || typeof cb !== 'function') return;
  const fn =
    typeof room[primaryName] === 'function'
      ? room[primaryName]
      : typeof room[fallbackName] === 'function'
        ? room[fallbackName]
        : null;
  if (!fn) return;
  fn.call(room, (arg) => {
    const pid = extractPeerId(arg);
    if (pid) cb(pid);
  });
}

function createLocalBusProvider() {
  const localSelfId = makePeerId();
  const hasBC = typeof BroadcastChannel === 'function';

  function joinRoom(_config, roomId) {
    const bc = hasBC ? new BroadcastChannel(`islebuilder_local_${roomId}`) : null;
    const peers = new Set();
    const joinCbs = new Set();
    const leaveCbs = new Set();
    const actionHandlers = new Map();
    let closed = false;

    const emitJoin = (pid) => {
      if (!peers.has(pid)) {
        peers.add(pid);
        joinCbs.forEach((cb) => cb(pid));
      }
    };
    const emitLeave = (pid) => {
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
          if (!closed) bc.postMessage({ sys: 'hello', from: localSelfId });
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
    transport: 'local',
    selfId: localSelfId,
    joinRoom,
  };
}

const cachedStrategyProviders = new Map();
let cachedPeerJsCtorPromise = null;

async function loadTrysteroStrategy(strategyKey) {
  if (!canUseRemoteNetwork()) return null;
  if (!cachedStrategyProviders.has(strategyKey)) {
    const urls = TRYSTERO_STRATEGY_URLS[strategyKey] || [];
    const transportLabel =
      strategyKey === 'nostr_legacy' ? 'trystero-nostr-legacy' : `trystero-${strategyKey}`;
    const configKind = strategyKey === 'nostr_legacy' ? 'nostr' : strategyKey;

    cachedStrategyProviders.set(
      strategyKey,
      (async () => {
        for (const url of urls) {
          try {
            const mod = await Promise.race([
              import(/* @vite-ignore */ url),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
            ]);
            if (mod && typeof mod.joinRoom === 'function') {
              return {
                kind: 'online',
                transport: transportLabel,
                selfId: mod.selfId || makePeerId(),
                joinRoom: (cfg, id) =>
                  mod.joinRoom({ ...buildTrysteroRoomConfig(configKind), ...cfg }, id),
                getRelaySockets:
                  typeof mod.getRelaySockets === 'function' ? () => mod.getRelaySockets() : null,
              };
            }
          } catch {
            // Try next CDN mirror
          }
        }
        return null;
      })()
    );
  }

  const provider = await cachedStrategyProviders.get(strategyKey);
  if (!provider) {
    cachedStrategyProviders.delete(strategyKey);
  }
  return provider;
}

async function resolveProvider(requestedMode = 'auto') {
  const mode = normalizeNetTransportMode(requestedMode);

  if (mode === 'local' || wantsForcedLocalBus()) {
    return createLocalBusProvider();
  }

  if (mode === 'peerjs') {
    if (!canUseRemoteNetwork()) {
      return createLocalBusProvider();
    }
    return {
      kind: 'online',
      transport: 'peerjs',
      peerJsOnly: true,
      selfId: makePeerId(),
      joinRoom: null,
      getRelaySockets: null,
    };
  }

  if (canUseRemoteNetwork()) {
    const strategyOrder =
      mode === 'trystero_nostr'
        ? ['nostr', 'nostr_legacy']
        : mode === 'trystero_mqtt'
          ? ['mqtt']
          : mode === 'trystero_torrent'
            ? ['torrent']
            : ['nostr', 'mqtt', 'nostr_legacy'];

    for (const key of strategyOrder) {
      const provider = await loadTrysteroStrategy(key);
      if (provider) return provider;
    }

    if (mode !== 'auto') {
      throw new Error(`transport_unavailable:${mode}`);
    }
  }

  return createLocalBusProvider();
}

async function resolvePeerJsCtor() {
  if (!canUseRemoteNetwork()) return null;
  if (!cachedPeerJsCtorPromise) {
    cachedPeerJsCtorPromise = (async () => {
      for (const url of PEERJS_URLS) {
        try {
          const mod = await Promise.race([
            import(/* @vite-ignore */ url),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
          ]);
          const PeerCtor = mod?.Peer || mod?.default?.Peer || mod?.default;
          if (typeof PeerCtor === 'function') {
            return PeerCtor;
          }
        } catch {
          // Try next CDN mirror
        }
      }
      return null;
    })();
  }
  const ctor = await cachedPeerJsCtorPromise;
  if (!ctor) {
    cachedPeerJsCtorPromise = null;
  }
  return ctor;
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
      const handler = (data, meta) => cb(data, extractPeerId(meta));
      if (typeof res.onMessage === 'function') {
        res.onMessage(handler);
      } else {
        res.onMessage = handler;
      }
    },
  };
}

export class IslandNet {
  constructor(callbacks = {}, options = {}) {
    this.cb = callbacks;
    this._providerLoader = options.providerLoader || resolveProvider;
    this._peerJsLoader = options.peerJsLoader || resolvePeerJsCtor;
    this.transportMode = normalizeNetTransportMode(options.transportMode);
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
    // PeerJS fallback / forced state (direct room-code joins)
    this._peerJsPeer = null;
    this._peerJsConns = new Map();
    this._peerJsHostConn = null;
    this._peerJsSessionId = 0;
    this._peerJsReady = false;
    // Debug telemetry
    this._activeTransport = 'idle';
    this._lastError = null;
  }

  setTransportMode(mode) {
    const next = normalizeNetTransportMode(mode);
    if (this.transportMode === next) return;
    this.transportMode = next;
    this._emitDebug();
  }

  _emitDebug() {
    if (typeof this.cb.onDebugChange === 'function') {
      try {
        this.cb.onDebugChange(this.getDebugInfo());
      } catch {
        // ignore observer errors
      }
    }
  }

  getDebugInfo() {
    let trysteroPeers = 0;
    if (this.room && typeof this.room.getPeers === 'function') {
      try {
        const p = this.room.getPeers();
        trysteroPeers = Array.isArray(p) ? p.length : p && typeof p === 'object' ? Object.keys(p).length : 0;
      } catch {
        trysteroPeers = 0;
      }
    }

    let peerJsPeers = 0;
    if (this.isHost) {
      for (const conn of this._peerJsConns.values()) {
        if (conn && conn.open) peerJsPeers += 1;
      }
    } else if (this._peerJsHostConn && this._peerJsHostConn.open) {
      peerJsPeers = 1;
    }

    const openRelays = [];
    let totalRelays = 0;
    if (this.provider && typeof this.provider.getRelaySockets === 'function') {
      try {
        const sockets = this.provider.getRelaySockets() || {};
        const entries = Object.entries(sockets);
        totalRelays = entries.length;
        for (const [url, sock] of entries) {
          if (sock && sock.readyState === 1) {
            try {
              openRelays.push(new URL(url).host);
            } catch {
              openRelays.push(url);
            }
          }
        }
      } catch {
        // ignore
      }
    }

    return {
      requestedMode: this.transportMode,
      activeTransport: this._activeTransport,
      fallbackActive: Boolean(this._peerJsReady || peerJsPeers > 0),
      role: this.roomCode ? (this.isHost ? 'host' : 'guest') : 'idle',
      roomCode: this.roomCode,
      selfId: this.selfId,
      trysteroPeers,
      peerJsPeers,
      openRelays,
      totalRelays,
      lastError: this._lastError,
    };
  }

  async init() {
    this._lastError = null;
    this.provider = await this._providerLoader(this.transportMode);
    this.selfId = this.provider.selfId;
    this._activeTransport = this.provider.transport || (this.provider.kind === 'local' ? 'local' : 'trystero-nostr');
    this._emitDebug();
    return {
      kind: this.provider.kind,
      transport: this._activeTransport,
      selfId: this.selfId,
    };
  }

  generateRoomCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  _closePeerJs() {
    this._peerJsSessionId += 1;
    this._peerJsReady = false;
    if (this._peerJsHostConn) {
      try {
        this._peerJsHostConn.close();
      } catch {
        // ignore
      }
      this._peerJsHostConn = null;
    }
    for (const conn of this._peerJsConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this._peerJsConns.clear();
    if (this._peerJsPeer) {
      try {
        this._peerJsPeer.destroy();
      } catch {
        // ignore
      }
      this._peerJsPeer = null;
    }
  }

  _sendToPeerJs(ns, payload, targetPeerId = null) {
    const envelope = { ns, payload };
    if (targetPeerId) {
      const conn = this._peerJsConns.get(targetPeerId);
      if (conn && conn.open) {
        try {
          conn.send(envelope);
        } catch {
          // ignore
        }
      }
      return;
    }
    for (const conn of this._peerJsConns.values()) {
      if (conn && conn.open) {
        try {
          conn.send(envelope);
        } catch {
          // ignore
        }
      }
    }
  }

  async _startPeerJsHostFallback(code) {
    const sessionId = ++this._peerJsSessionId;
    try {
      const PeerCtor = await this._peerJsLoader();
      if (!PeerCtor || sessionId !== this._peerJsSessionId || !this.isHost || this.roomCode !== code) {
        return false;
      }

      const peer = new PeerCtor(formatPeerJsHostId(code), buildPeerJsConfig());
      this._peerJsPeer = peer;

      peer.on('open', () => {
        if (sessionId !== this._peerJsSessionId) return;
        this._peerJsReady = true;
        this._emitDebug();
      });

      peer.on('connection', (conn) => {
        if (sessionId !== this._peerJsSessionId || !this.isHost) {
          try {
            conn.close();
          } catch {
            // ignore
          }
          return;
        }
        const peerKey = `${PEERJS_PEER_PREFIX}${conn.peer || makePeerId()}`;
        this._peerJsConns.set(peerKey, conn);

        let leftEmitted = false;
        const handleLeave = () => {
          if (leftEmitted) return;
          leftEmitted = true;
          this._peerJsConns.delete(peerKey);
          if (this.cb.onPeerLeave) this.cb.onPeerLeave(peerKey);
          this._emitDebug();
        };

        conn.on('open', () => {
          if (sessionId !== this._peerJsSessionId) return;
          if (this.cb.onPeerJoin) this.cb.onPeerJoin(peerKey);
          this._emitDebug();
        });
        conn.on('data', (env) => {
          if (sessionId !== this._peerJsSessionId || !env || typeof env !== 'object') return;
          if (env.ns === 'c2h' && this.cb.onHostReceive) {
            this.cb.onHostReceive(env.payload, peerKey);
          } else if (env.ns === 'fx' && this.cb.onRemoteFx) {
            this.cb.onRemoteFx(env.payload, peerKey);
          }
        });
        conn.on('close', handleLeave);
        conn.on('error', handleLeave);
      });

      peer.on('disconnected', () => {
        if (sessionId === this._peerJsSessionId && !peer.destroyed && typeof peer.reconnect === 'function') {
          try {
            peer.reconnect();
          } catch {
            // ignore
          }
        }
      });

      peer.on('error', (err) => {
        if (sessionId === this._peerJsSessionId && !this.room) {
          this._lastError = err?.message || err?.type || 'peerjs_error';
          this._emitDebug();
        }
      });

      return true;
    } catch (err) {
      this._lastError = err?.message || 'peerjs_load_failed';
      this._emitDebug();
      return false;
    }
  }

  async hostRoom(code, adInfo = null) {
    this.leaveAll();
    await this.init();
    this.isHost = true;
    this.roomCode = code;
    this.hostPeerId = this.selfId;

    // Forced PeerJS mode: skip Trystero completely
    if (this.transportMode === 'peerjs' || this.provider.peerJsOnly) {
      const ok = await this._startPeerJsHostFallback(code);
      if (!ok) {
        this.leaveAll();
        throw new Error('host_failed');
      }
      this._activeTransport = 'peerjs';
      this._emitDebug();
      return this.provider.kind;
    }

    let trysteroOk = false;
    try {
      this.room = this.provider.joinRoom({ appId: APP_ID }, `room-${code}`);
      if (typeof this.room.onError === 'function') {
        this.room.onError((err) => {
          this._lastError = err?.message || err?.code || 'trystero_error';
          this._emitDebug();
        });
      }
      const c2h = bindAction(this.room, 'c2h');
      const h2c = bindAction(this.room, 'h2c');
      const fx = bindAction(this.room, 'fx');
      this.sendH2C = h2c.send;
      this.sendFX = fx.send;

      c2h.listen((msg, peerId) => {
        if (this.cb.onHostReceive) this.cb.onHostReceive(msg, peerId);
      });
      fx.listen((msg, peerId) => {
        if (this.cb.onRemoteFx) this.cb.onRemoteFx(msg, peerId);
      });
      bindPeerEvent(this.room, 'onPeerJoin', 'onUserJoin', (peerId) => {
        if (this.cb.onPeerJoin) this.cb.onPeerJoin(peerId);
        this._emitDebug();
      });
      bindPeerEvent(this.room, 'onPeerLeave', 'onUserLeave', (peerId) => {
        if (this.cb.onPeerLeave) this.cb.onPeerLeave(peerId);
        this._emitDebug();
      });
      trysteroOk = true;
    } catch (err) {
      this._lastError = err?.message || 'trystero_host_failed';
      this.room = null;
      this.sendH2C = null;
      this.sendFX = null;
    }

    const allowPeerJsFallback = this.transportMode === 'auto' && this.provider.kind === 'online';
    if (allowPeerJsFallback) {
      if (trysteroOk) {
        // Passive PeerJS fallback listener in the background (0 RTCPeerConnections until used)
        this._startPeerJsHostFallback(code);
      } else {
        const fallbackOk = await this._startPeerJsHostFallback(code);
        if (!fallbackOk) {
          this.leaveAll();
          throw new Error('host_failed');
        }
        this._activeTransport = 'peerjs';
      }
    } else if (!trysteroOk) {
      this.leaveAll();
      throw new Error('host_failed');
    }

    if (trysteroOk) {
      this.updateDirectoryAd(adInfo);
    }
    this._emitDebug();
    return this.provider.kind;
  }

  updateDirectoryAd(adInfo) {
    this.dirAdPayload = adInfo && adInfo.open ? { ...adInfo, ts: Date.now() } : null;
    if (!this.isHost || !this.provider || typeof this.provider.joinRoom !== 'function') return;

    if (this.dirAdPayload) {
      if (!this.dirRoom) {
        try {
          this.dirRoom = this.provider.joinRoom({ appId: APP_ID }, PUBLIC_DIR_ROOM);
          if (typeof this.dirRoom.onError === 'function') {
            this.dirRoom.onError(() => {});
          }
          const pub = bindAction(this.dirRoom, 'pub');
          const seek = bindAction(this.dirRoom, 'seek');
          this._dirPubSend = pub.send;

          const sendAd = (target) => {
            if (this.dirAdPayload && this._dirPubSend) {
              this._dirPubSend({ ...this.dirAdPayload, ts: Date.now() }, target);
            }
          };
          seek.listen((_req, peerId) => sendAd(peerId));
          bindPeerEvent(this.dirRoom, 'onPeerJoin', 'onUserJoin', (peerId) => sendAd(peerId));
          sendAd();
          this.dirTimer = setInterval(() => sendAd(), 3500);
        } catch {
          this.dirRoom = null;
          this._dirPubSend = null;
        }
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

  _joinRoomViaPrimary(code, playerName, timeoutMs, reconnectMeta) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let helloTimer = null;
      let timeoutId = null;

      const cleanupTimers = () => {
        if (helloTimer) clearInterval(helloTimer);
        if (timeoutId) clearTimeout(timeoutId);
      };

      try {
        this.room = this.provider.joinRoom({ appId: APP_ID }, `room-${code}`);
        if (typeof this.room.onError === 'function') {
          this.room.onError((err) => {
            this._lastError = err?.message || err?.code || 'trystero_error';
            this._emitDebug();
          });
        }
      } catch (err) {
        this._lastError = err?.message || 'primary_join_failed';
        this._emitDebug();
        reject(err || new Error('primary_join_failed'));
        return;
      }

      const c2h = bindAction(this.room, 'c2h');
      const h2c = bindAction(this.room, 'h2c');
      const fx = bindAction(this.room, 'fx');
      this.sendC2H = c2h.send;
      this.sendFX = fx.send;

      const sendHello = (target) => {
        if (this.sendC2H) {
          this.sendC2H(
            {
              t: 'hello',
              name: playerName,
              clientId: this.selfId,
              reconnectClientId: reconnectMeta?.clientId || null,
              preferColorId: reconnectMeta?.colorId || null,
            },
            target
          );
        }
      };

      bindPeerEvent(this.room, 'onPeerJoin', 'onUserJoin', (peerId) => {
        sendHello(peerId);
        this._emitDebug();
      });

      bindPeerEvent(this.room, 'onPeerLeave', 'onUserLeave', (peerId) => {
        if (peerId === this.hostPeerId && this.cb.onHostLost) {
          this.cb.onHostLost();
        }
        this._emitDebug();
      });

      h2c.listen((msg, peerId) => {
        if (msg && msg.t === 'reject') {
          if (!settled) {
            settled = true;
            cleanupTimers();
            this.leaveAll();
            const rejErr = new Error(msg.reason || 'rejected');
            rejErr.isHostReject = true;
            reject(rejErr);
          }
          return;
        }
        if (msg && msg.t === 'state') {
          this.hostPeerId = peerId;
          if (!settled) {
            settled = true;
            cleanupTimers();
            this._emitDebug();
            resolve({ kind: this.provider.kind, transport: this._activeTransport, state: msg });
          }
          if (this.cb.onGuestState) this.cb.onGuestState(msg);
        }
      });

      fx.listen((msg, peerId) => {
        if (this.cb.onRemoteFx) this.cb.onRemoteFx(msg, peerId);
      });

      sendHello();
      helloTimer = setInterval(() => sendHello(), 1200);
      timeoutId = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanupTimers();
          this._lastError = 'primary_timeout';
          this._emitDebug();
          reject(new Error('timeout'));
        }
      }, timeoutMs);
    });
  }

  async _joinRoomViaPeerJs(code, playerName, timeoutMs, reconnectMeta) {
    const PeerCtor = await this._peerJsLoader();
    if (!PeerCtor) {
      this._lastError = 'peerjs_unavailable';
      this._emitDebug();
      throw new Error('timeout');
    }

    const sessionId = ++this._peerJsSessionId;
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId = null;
      let hostLostEmitted = false;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        this._lastError = err?.message || 'peerjs_timeout';
        this._closePeerJs();
        this._emitDebug();
        reject(err);
      };

      let peer;
      try {
        peer = new PeerCtor(undefined, buildPeerJsConfig());
      } catch (err) {
        fail(err || new Error('timeout'));
        return;
      }
      this._peerJsPeer = peer;

      const sendEnvelope = (ns, payload) => {
        if (this._peerJsHostConn && this._peerJsHostConn.open) {
          try {
            this._peerJsHostConn.send({ ns, payload });
          } catch {
            // ignore
          }
        }
      };

      const hostKey = `${PEERJS_PEER_PREFIX}${formatPeerJsHostId(code)}`;

      peer.on('open', () => {
        if (settled || sessionId !== this._peerJsSessionId) return;
        this._peerJsReady = true;
        let conn;
        try {
          conn = peer.connect(formatPeerJsHostId(code), { reliable: true });
        } catch (err) {
          fail(err || new Error('timeout'));
          return;
        }
        this._peerJsHostConn = conn;

        conn.on('open', () => {
          if (settled || sessionId !== this._peerJsSessionId) return;
          this.sendC2H = (payload) => sendEnvelope('c2h', payload);
          this.sendFX = (payload) => sendEnvelope('fx', payload);
          sendEnvelope('c2h', {
            t: 'hello',
            name: playerName,
            clientId: this.selfId,
            reconnectClientId: reconnectMeta?.clientId || null,
            preferColorId: reconnectMeta?.colorId || null,
          });
        });

        conn.on('data', (env) => {
          if (sessionId !== this._peerJsSessionId || !env || typeof env !== 'object') return;
          if (env.ns === 'h2c') {
            const msg = env.payload;
            if (msg && msg.t === 'reject') {
              if (!settled) {
                settled = true;
                if (timeoutId) clearTimeout(timeoutId);
                this.leaveAll();
                reject(new Error(msg.reason || 'rejected'));
              }
              return;
            }
            if (msg && msg.t === 'state') {
              this.hostPeerId = hostKey;
              this._activeTransport = 'peerjs';
              if (!settled) {
                settled = true;
                if (timeoutId) clearTimeout(timeoutId);
                this._emitDebug();
                resolve({ kind: 'online', transport: 'peerjs', state: msg });
              }
              if (this.cb.onGuestState) this.cb.onGuestState(msg);
            }
          } else if (env.ns === 'fx') {
            if (this.cb.onRemoteFx) this.cb.onRemoteFx(env.payload, hostKey);
          }
        });

        conn.on('close', () => {
          if (!settled) {
            fail(new Error('timeout'));
          } else if (!hostLostEmitted && sessionId === this._peerJsSessionId) {
            hostLostEmitted = true;
            this._emitDebug();
            if (this.cb.onHostLost) this.cb.onHostLost();
          }
        });

        conn.on('error', () => {
          if (!settled) fail(new Error('timeout'));
        });
      });

      peer.on('error', (err) => {
        if (!settled) fail(new Error(err?.type || 'timeout'));
      });

      timeoutId = setTimeout(() => {
        fail(new Error('timeout'));
      }, timeoutMs);
    });
  }

  async joinRoomByCode(code, playerName, timeoutMs = 9500, reconnectMeta = null) {
    this.leaveAll();
    await this.init();
    this.isHost = false;
    this.roomCode = code;
    this.hostPeerId = null;

    // Forced PeerJS mode
    if (this.transportMode === 'peerjs' || this.provider.peerJsOnly) {
      try {
        return await this._joinRoomViaPeerJs(code, playerName, timeoutMs, reconnectMeta);
      } catch (err) {
        this.leaveAll();
        throw err;
      }
    }

    // Forced single strategy or local bus: do not fall back to PeerJS
    if (this.provider.kind !== 'online' || this.transportMode !== 'auto') {
      try {
        return await this._joinRoomViaPrimary(code, playerName, timeoutMs, reconnectMeta);
      } catch (err) {
        this.leaveAll();
        throw err;
      }
    }

    const primaryTimeout = Math.max(3000, Math.floor(timeoutMs * 0.6));
    const fallbackTimeout = Math.max(3000, timeoutMs - primaryTimeout);

    try {
      return await this._joinRoomViaPrimary(code, playerName, primaryTimeout, reconnectMeta);
    } catch (err) {
      if (err && err.isHostReject) {
        throw err;
      }
      // Clean up failed Trystero room before attempting PeerJS fallback
      if (this.room) {
        try {
          this.room.leave();
        } catch {
          // ignore
        }
        this.room = null;
      }
      this.sendC2H = null;
      this.sendFX = null;
      this.hostPeerId = null;

      try {
        return await this._joinRoomViaPeerJs(code, playerName, fallbackTimeout, reconnectMeta);
      } catch (fallbackErr) {
        this.leaveAll();
        throw fallbackErr;
      }
    }
  }

  async findRandomPublicRoom(waitMs = 4500) {
    await this.init();
    if (typeof this.provider.joinRoom !== 'function') {
      throw new Error('no_public_room');
    }
    return new Promise((resolve, reject) => {
      let done = false;
      let dir;
      try {
        dir = this.provider.joinRoom({ appId: APP_ID }, PUBLIC_DIR_ROOM);
        if (typeof dir.onError === 'function') {
          dir.onError(() => {});
        }
      } catch {
        reject(new Error('no_public_room'));
        return;
      }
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

      bindPeerEvent(dir, 'onPeerJoin', 'onUserJoin', (peerId) => {
        seek.send({ ask: 1 }, peerId);
      });
      seek.send({ ask: 1 });
      const seekTimer = setInterval(() => seek.send({ ask: 1 }), 1000);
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
    if (!this.isHost) return;
    const msg = { t: 'state', ...statePayload };
    if (targetPeerId && String(targetPeerId).startsWith(PEERJS_PEER_PREFIX)) {
      this._sendToPeerJs('h2c', msg, targetPeerId);
      return;
    }
    if (this.sendH2C) {
      this.sendH2C(msg, targetPeerId);
    }
    if (!targetPeerId && this._peerJsConns.size > 0) {
      this._sendToPeerJs('h2c', msg);
    }
  }

  sendReject(targetPeerId, reason) {
    if (!this.isHost) return;
    const msg = { t: 'reject', reason };
    if (targetPeerId && String(targetPeerId).startsWith(PEERJS_PEER_PREFIX)) {
      this._sendToPeerJs('h2c', msg, targetPeerId);
      return;
    }
    if (this.sendH2C) {
      this.sendH2C(msg, targetPeerId);
    }
  }

  broadcastRoomDeleted(roomCode) {
    if (!this.isHost) return;
    const rejMsg = { t: 'reject', reason: 'deleted', roomCode };
    const fxMsg = { fx: 'room_deleted', roomCode };
    if (this.sendH2C) {
      this.sendH2C(rejMsg);
    }
    if (this.sendFX) {
      this.sendFX(fxMsg);
    }
    if (this._peerJsConns.size > 0) {
      this._sendToPeerJs('h2c', rejMsg);
      this._sendToPeerJs('fx', fxMsg);
    }
  }

  sendGuestAction(actPayload) {
    if (!this.isHost && this.sendC2H) {
      this.sendC2H(actPayload, this.hostPeerId);
    }
  }

  broadcastFx(fxPayload, targetPeerId = null) {
    if (targetPeerId && String(targetPeerId).startsWith(PEERJS_PEER_PREFIX)) {
      this._sendToPeerJs('fx', fxPayload, targetPeerId);
      return;
    }
    if (this.sendFX) {
      this.sendFX(fxPayload, targetPeerId);
    }
    if (this.isHost && !targetPeerId && this._peerJsConns.size > 0) {
      this._sendToPeerJs('fx', fxPayload);
    }
  }

  leaveAll() {
    this._closeDirectory();
    this._closePeerJs();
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
    this._activeTransport = 'idle';
    this._emitDebug();
  }
}
