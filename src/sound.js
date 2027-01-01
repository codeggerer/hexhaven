// Brick click audio + synthesized physics dice impacts using Web Audio API

let audioCtx = null;
let soundEnabled = true;
const shortBuffers = [];
let longBuffer = null;
let preloadStarted = false;
let kenneyPreloadStarted = false;
let lastShortIdx = -1;
const kenneyPools = {
  card_slide: [],
  card_place: [],
  die_hit: [],
  cup_hit: [],
};
const _lastKenneyIdx = new Map();

export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
  if (soundEnabled && typeof window !== 'undefined') {
    preloadKenneySounds();
  }
}

export function isSoundEnabled() {
  return soundEnabled;
}

function getPlayCtx() {
  return soundEnabled ? getCtx() : null;
}

function getCtx() {
  if (!audioCtx && typeof window !== 'undefined') {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

async function fetchDecode(ctx, url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  const buf = await resp.arrayBuffer();
  return ctx.decodeAudioData(buf);
}

export function preloadBrickSounds() {
  if (preloadStarted || typeof window === 'undefined') return;
  preloadStarted = true;
  const ctx = getCtx();
  if (!ctx) return;

  for (let i = 1; i <= 9; i++) {
    fetchDecode(ctx, `./assets/sounds/short_${i}.wav`)
      .then((decoded) => shortBuffers.push(decoded))
      .catch(() => {});
  }

  fetchDecode(ctx, './assets/sounds/long_version.wav')
    .then((decoded) => {
      longBuffer = decoded;
    })
    .catch(() => {});

  preloadKenneySounds();
}

export function preloadKenneySounds() {
  if (kenneyPreloadStarted || typeof window === 'undefined') return;
  kenneyPreloadStarted = true;
  const ctx = getCtx();
  if (!ctx) return;

  const groups = [
    ['card_slide', 8],
    ['card_place', 4],
    ['die_hit', 8],
    ['cup_hit', 6],
  ];
  for (const [name, count] of groups) {
    for (let i = 1; i <= count; i++) {
      fetchDecode(ctx, `./assets/sounds/kenney/${name}_${i}.wav`)
        .then((decoded) => {
          kenneyPools[name].push(decoded);
        })
        .catch(() => {});
    }
  }
}

function _playKenneyPool(ctx, poolName, { when = ctx.currentTime, gainVal = 0.55, pitchJitter = 0.04, wet = 0.08 } = {}) {
  preloadKenneySounds();
  const pool = kenneyPools[poolName];
  if (!pool || pool.length === 0) return false;
  let idx = Math.floor(Math.random() * pool.length);
  const prev = _lastKenneyIdx.get(poolName);
  if (pool.length > 1 && idx === prev) {
    idx = (idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
  }
  _lastKenneyIdx.set(poolName, idx);

  const src = ctx.createBufferSource();
  src.buffer = pool[idx];
  if (pitchJitter > 0) {
    src.playbackRate.value = 1 - pitchJitter * 0.5 + Math.random() * pitchJitter;
  }
  const g = ctx.createGain();
  g.gain.value = gainVal;
  src.connect(g);
  _routeNode(ctx, g, wet);
  src.start(when);
  return true;
}

function playSynthFallback(pitchMult = 1.0) {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(680 * pitchMult, now);
  osc.frequency.exponentialRampToValueAtTime(190 * pitchMult, now + 0.045);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    _routeNode(ctx, gain, 0.05);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  // Spielt einen zufälligen echten Einzel-Bausound (Straße, Siedlung, Stadt, Ritter)
  export function playBrickSnap(pitchMult = 1.0) {
    preloadBrickSounds();
    const ctx = getPlayCtx();
    if (!ctx) return;

    if (shortBuffers.length > 0) {
      let idx = Math.floor(Math.random() * shortBuffers.length);
      if (shortBuffers.length > 1 && idx === lastShortIdx) {
        idx = (idx + 1 + Math.floor(Math.random() * (shortBuffers.length - 1))) % shortBuffers.length;
      }
      lastShortIdx = idx;
      const src = ctx.createBufferSource();
      src.buffer = shortBuffers[idx];
      const gain = ctx.createGain();
      gain.gain.value = 0.85;
      src.connect(gain);
      _routeNode(ctx, gain, 0.0);
      src.start(ctx.currentTime);
      return;
    }

    playSynthFallback(pitchMult);
  }

  export function playRobberThud() {
    playBrickSnap(0.85);
  }

  // Spielt die lange Kaskaden-Aufnahme für einfliegende Felder & Plättchen
  export function playLongBrickCascade(delaySec = 0) {
    preloadBrickSounds();
    const ctx = getPlayCtx();
    if (!ctx) return;

    if (longBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = longBuffer;
      const gain = ctx.createGain();
      gain.gain.value = 0.85;
      src.connect(gain);
      _routeNode(ctx, gain, 0.0);
      src.start(ctx.currentTime + Math.max(0, delaySec));
      return;
    }

    // Fallback falls Audio-Buffer beim allerersten Aufruf noch lädt
    for (let i = 0; i < 6; i++) {
      setTimeout(() => playSynthFallback(0.82 + i * 0.07), (delaySec + i * 0.11) * 1000);
    }
  }

  /**
   * Spielt die lange Kaskaden-Aufnahme kontinuierlich ab: erreicht sie das Ende,
   * während die Animation noch läuft, springt sie an eine zufällige Stelle im Sound
   * und setzt fort, bis stop() aufgerufen wird.
   */
  export function startLongBrickCascadeLoop(delaySec = 0) {
    preloadBrickSounds();
    const ctx = getPlayCtx();
    if (!ctx) return { stop() {} };

    let stopped = false;
    let activeSrc = null;
    let activeGain = null;
    let startTimer = null;
    let fallbackInterval = null;

    const scheduleSegment = (offsetSec, startAtSec) => {
      if (stopped || !longBuffer) return;
      const dur = longBuffer.duration;
      const clampedOffset = Math.max(0, Math.min(Math.max(0, dur - 0.25), offsetSec));
      const segLen = Math.max(0.15, dur - clampedOffset - 0.04);

      const src = ctx.createBufferSource();
      src.buffer = longBuffer;
      const gain = ctx.createGain();
      const fadeIn = clampedOffset > 0.02 ? 0.015 : 0.002;
      gain.gain.setValueAtTime(0.0001, startAtSec);
      gain.gain.linearRampToValueAtTime(0.85, startAtSec + fadeIn);

      src.connect(gain);
      _routeNode(ctx, gain, 0.0);
    activeSrc = src;
    activeGain = gain;

    src.onended = () => {
      if (stopped || activeSrc !== src) return;
      const maxOff = Math.max(0.05, longBuffer.duration - 0.45);
      const nextOffset = 0.04 + Math.random() * maxOff;
      scheduleSegment(nextOffset, ctx.currentTime);
    };

    src.start(startAtSec, clampedOffset, segLen);
  };

  const launch = () => {
    startTimer = null;
    if (stopped) return;
    if (longBuffer) {
      scheduleSegment(0, ctx.currentTime);
      return;
    }
    playSynthFallback(0.9);
    fallbackInterval = setInterval(() => {
      if (stopped) return;
      playSynthFallback(0.8 + Math.random() * 0.35);
    }, 115);
  };

  if (delaySec > 0.01) {
    startTimer = setTimeout(launch, delaySec * 1000);
  } else {
    launch();
  }

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      if (startTimer !== null) {
        clearTimeout(startTimer);
        startTimer = null;
      }
      if (fallbackInterval !== null) {
        clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
      if (activeSrc && activeGain) {
        try {
          const now = ctx.currentTime;
          activeSrc.onended = null;
          activeGain.gain.cancelScheduledValues(now);
          activeGain.gain.setValueAtTime(Math.max(0.0001, activeGain.gain.value), now);
          activeGain.gain.linearRampToValueAtTime(0.0001, now + 0.035);
          activeSrc.stop(now + 0.04);
        } catch {
          // Source already ended cleanly
        }
      }
      activeSrc = null;
      activeGain = null;
    },
  };
}

export function playShuffleCascade() {
  playLongBrickCascade(0);
}

// --- Acoustic Room, Compressor Bus & Loudness-Balanced Game SFX -------------

const _busCache = new WeakMap();

function _getSoundBus(ctx) {
  let cached = _busCache.get(ctx);
  if (cached) return cached;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 3.5;
  comp.attack.value = 0.004;
  comp.release.value = 0.14;

  const master = ctx.createGain();
  master.gain.value = 0.94;
  comp.connect(master);
  master.connect(ctx.destination);

  const dry = ctx.createGain();
  dry.gain.value = 1.0;
  dry.connect(comp);

  // Small wooden table-room impulse response (0.24s)
  const sr = ctx.sampleRate || 44100;
  const irLen = Math.floor(sr * 0.24);
  const irBuf = ctx.createBuffer(2, irLen, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = irBuf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < irLen; i++) {
      const env = Math.pow(1 - i / irLen, 3.2);
      const wn = Math.random() * 2 - 1;
      lp = lp * 0.72 + wn * 0.28;
      // Add subtle early table taps at 9ms, 19ms, 33ms
      const early =
        i === Math.floor(sr * 0.009)
          ? 0.45
          : i === Math.floor(sr * 0.019)
          ? 0.3
          : i === Math.floor(sr * 0.033)
          ? 0.2
          : 0;
      data[i] = lp * env * 0.36 + early * (ch === 0 ? 1 : -0.92);
    }
  }

  const conv = ctx.createConvolver();
  conv.buffer = irBuf;
  const wetFilter = ctx.createBiquadFilter();
  wetFilter.type = 'lowpass';
  wetFilter.frequency.value = 2700;
  const wet = ctx.createGain();
  wet.gain.value = 0.26;
  conv.connect(wetFilter);
  wetFilter.connect(wet);
  wet.connect(comp);

  // Pre-rendered 1.0s stereo white/pinkish noise pool
  const nLen = sr;
  const noiseBuf = ctx.createBuffer(1, nLen, sr);
  const nData = noiseBuf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < nLen; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.997 * b0 + white * 0.029;
    b1 = 0.985 * b1 + white * 0.032;
    b2 = 0.95 * b2 + white * 0.048;
    nData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.52) * 0.75));
  }

  cached = { dry, conv, noiseBuf };
  _busCache.set(ctx, cached);
  return cached;
}

function _routeNode(ctx, node, wetAmount = 0.2) {
  const bus = _getSoundBus(ctx);
  node.connect(bus.dry);
  if (wetAmount > 0.005) {
    const send = ctx.createGain();
    send.gain.value = wetAmount;
    node.connect(send);
    send.connect(bus.conv);
  }
}

function _playClassicToneChime(freqs = [523, 659], dur = 0.14, vol = 0.08) {
  const ctx = getPlayCtx();
  if (!ctx) return;
  freqs.forEach((f, idx) => {
    const t = ctx.currentTime + idx * 0.055;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    _routeNode(ctx, gain, 0.14);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  });
}

// Physical Acoustic Instruments & Foley Helpers
function _playPluck(ctx, freq, t, dur = 0.34, vol = 0.14, brightness = 4.2, wet = 0.28) {
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 0.9;
  lp.frequency.setValueAtTime(Math.min(9500, freq * brightness), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.45), t + dur * 0.72);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(vol, t + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const osc1 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(freq, t);

  const osc2 = ctx.createOscillator();
  osc2.type = 'sawtooth';
  osc2.frequency.setValueAtTime(freq * 2.0, t);
  const g2 = ctx.createGain();
  g2.gain.value = 0.28;

  osc1.connect(lp);
  osc2.connect(g2);
  g2.connect(lp);
  lp.connect(env);
  _routeNode(ctx, env, wet);

  osc1.start(t);
  osc2.start(t);
  osc1.stop(t + dur + 0.03);
  osc2.stop(t + dur + 0.03);
}

function _playMallet(ctx, freq, t, dur = 0.24, vol = 0.15, wet = 0.22) {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(vol, t + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const f0 = ctx.createOscillator();
  f0.type = 'sine';
  f0.frequency.setValueAtTime(freq * 1.015, t);
  f0.frequency.exponentialRampToValueAtTime(freq, t + 0.018);

  const f4 = ctx.createOscillator();
  f4.type = 'sine';
  f4.frequency.setValueAtTime(freq * 3.98, t);
  const g4 = ctx.createGain();
  g4.gain.setValueAtTime(0.24, t);
  g4.gain.exponentialRampToValueAtTime(0.001, t + Math.min(0.045, dur * 0.3));

  f0.connect(env);
  f4.connect(g4);
  g4.connect(env);
  _routeNode(ctx, env, wet);

  f0.start(t);
  f4.start(t);
  f0.stop(t + dur + 0.03);
  f4.stop(t + dur + 0.03);
}

function _playBell(ctx, freq, t, dur = 0.45, vol = 0.12, wet = 0.34) {
  const partials = [
    [1.0, 1.0, 1.0],
    [2.0, 0.42, 0.72],
    [2.98, 0.22, 0.48],
    [4.18, 0.12, 0.28],
  ];
  for (const [mult, amp, dFrac] of partials) {
    const pDur = Math.max(0.05, dur * dFrac);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * mult, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol * amp, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + pDur);
    osc.connect(g);
    _routeNode(ctx, g, wet);
    osc.start(t);
    osc.stop(t + pDur + 0.03);
  }
}

function _playHorn(ctx, freq, t, dur = 0.36, vol = 0.11, wet = 0.34) {
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.4;
  lp.frequency.setValueAtTime(freq * 1.4, t);
  lp.frequency.linearRampToValueAtTime(Math.min(3400, freq * 4.4), t + Math.min(0.08, dur * 0.35));
  lp.frequency.exponentialRampToValueAtTime(freq * 2.1, t + dur);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(vol, t + Math.min(0.04, dur * 0.22));
  env.gain.setValueAtTime(vol * 0.88, t + dur * 0.65);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const o1 = ctx.createOscillator();
  o1.type = 'sawtooth';
  o1.frequency.setValueAtTime(freq * 0.992, t);
  o1.frequency.linearRampToValueAtTime(freq, t + 0.03);

  const o2 = ctx.createOscillator();
  o2.type = 'sawtooth';
  o2.frequency.setValueAtTime(freq * 1.004, t);
  const g2 = ctx.createGain();
  g2.gain.value = 0.5;

  o1.connect(lp);
  o2.connect(g2);
  g2.connect(lp);
  lp.connect(env);
  _routeNode(ctx, env, wet);

  o1.start(t);
  o2.start(t);
  o1.stop(t + dur + 0.03);
  o2.stop(t + dur + 0.03);
}

function _playDrum(ctx, startHz, endHz, t, dur = 0.16, vol = 0.18, wet = 0.2) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(startHz, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(36, endHz), t + dur * 0.78);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  osc.connect(g);
  _routeNode(ctx, g, wet);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function _playNoiseBurst(ctx, { t, dur = 0.06, startHz = 1200, endHz = 2400, q = 1.6, vol = 0.12, type = 'bandpass', wet = 0.14 } = {}) {
  const bus = _getSoundBus(ctx);
  const src = ctx.createBufferSource();
  src.buffer = bus.noiseBuf;
  const maxOffset = Math.max(0.01, bus.noiseBuf.duration - dur - 0.02);
  const offset = Math.random() * maxOffset;

  const filt = ctx.createBiquadFilter();
  filt.type = type;
  filt.Q.value = q;
  filt.frequency.setValueAtTime(startHz, t);
  if (endHz !== startHz) {
    filt.frequency.exponentialRampToValueAtTime(Math.max(80, endHz), t + dur);
  }

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + Math.min(0.006, dur * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  src.connect(filt);
  filt.connect(g);
  _routeNode(ctx, g, wet);
  src.start(t, offset, dur + 0.01);
}

// 1. Dice Physics Impacts (Kenney Einzel-Hits, balanced to brick snap clicks)
export function playDiceImpact(kind = 'die', intensity = 0.5, delay = 0) {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime + Math.max(0, delay);
  const clampedInt = Math.max(0.15, Math.min(1.0, intensity));
  const poolName = kind === 'cup' ? 'cup_hit' : 'die_hit';
  const gainVal = kind === 'cup' ? 0.38 + clampedInt * 0.24 : 0.42 + clampedInt * 0.3;
  _playKenneyPool(ctx, poolName, { when: now, gainVal, pitchJitter: 0.08, wet: 0.07 });
}

export function playToneChime(freqs = [523, 659], dur = 0.14, vol = 0.1) {
  _playClassicToneChime(freqs, dur, vol);
}

// 2. Card Foley (Kenney Auflegen + Slide on arrive, normalized to -16 dBFS)
export function playCardSound(kind = 'draw') {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const poolName = kind === 'arrive' ? 'card_slide' : 'card_place';
  const gainVal = kind === 'arrive' ? 0.56 : 0.62;
  _playKenneyPool(ctx, poolName, { when: ctx.currentTime, gainVal, pitchJitter: 0.06, wet: 0.06 });
}

// 3. Resource Payout / Year of Plenty (Mittelalter-Laute)
export function playPayoutSound() {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [523.25, 659.25, 783.99].forEach((f, i) => _playPluck(ctx, f, now + i * 0.055, 0.36, 0.165, 4.0, 0.26));
}

// 4. Robber Steal & Monopoly (Flinker Yoink)
export function playStealSound() {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  _playNoiseBurst(ctx, { t: now, dur: 0.06, startHz: 900, endHz: 2900, q: 1.4, vol: 0.16, wet: 0.12 });
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(340, now + 0.015);
  osc.frequency.exponentialRampToValueAtTime(760, now + 0.095);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, now + 0.015);
  g.gain.linearRampToValueAtTime(0.22, now + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  osc.connect(g);
  _routeNode(ctx, g, 0.18);
  osc.start(now + 0.015);
  osc.stop(now + 0.16);
}

// 5. Completed Player or Bank Trade (Tavernen-Laute)
export function playTradeSound(isBank = false) {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = isBank ? [440, 659.25] : [440, 554.37, 659.25];
  const vol = isBank ? 0.18 : 0.165;
  notes.forEach((f, i) => _playPluck(ctx, f, now + i * 0.06, 0.32, vol, 3.8, 0.24));
}

// 6. Development Card Buy / Play (Wachssiegel)
export function playDevCardSound(kind = 'buy') {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  _playDrum(ctx, 180, 78, now, 0.065, 0.21, 0.16);
  _playNoiseBurst(ctx, { t: now + 0.01, dur: 0.045, startHz: 1500, endHz: 2800, q: 1.6, vol: 0.15, wet: 0.14 });
  const pair = kind === 'buy' ? [523.25, 783.99] : [493.88, 739.99];
  pair.forEach((f, i) => _playMallet(ctx, f, now + 0.035 + i * 0.07, 0.26, 0.185, 0.24));
}

// 7. Special VP Awards — Longest Road / Largest Army (Königs-Harfe)
export function playAwardSound() {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [392, 493.88, 587.33, 783.99].forEach((f, i) => _playPluck(ctx, f, now + i * 0.06, 0.5, 0.15, 4.6, 0.32));
}

// 8. Turn Transition & Starter Roll Events (Holzblock)
export function playTurnSound(kind = 'start') {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notesByKind = {
    start: [440, 554.37, 659.25],
    end: [392, 493.88],
    starter_win: [523.25, 659.25, 783.99],
    starter_tie: [440, 440],
    starter_roll: [523.25],
  };
  const notes = notesByKind[kind] || [440, 554.37];
  const vol = notes.length >= 3 ? 0.19 : 0.21;
  notes.forEach((f, i) => _playMallet(ctx, f, now + i * 0.065, 0.18, vol, 0.2));
}

// 9. Undo Rewind (Rückspul-Wisch)
export function playUndoSound() {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  _playNoiseBurst(ctx, { t: now, dur: 0.075, startHz: 2200, endHz: 900, q: 1.4, vol: 0.13, wet: 0.14 });
  _playMallet(ctx, 440, now, 0.16, 0.2, 0.2);
  _playMallet(ctx, 329.63, now + 0.065, 0.2, 0.19, 0.22);
}

// 10. Victory / Defeat Finale (Sieger-Fanfare)
export function playVictorySound(isSelfWin = true) {
  const ctx = getPlayCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  if (!isSelfWin) {
    _playDrum(ctx, 120, 62, now, 0.22, 0.14, 0.22);
    [392, 466.16, 587.33].forEach((f, i) => _playHorn(ctx, f, now + i * 0.1, 0.32, 0.082, 0.3));
    return;
  }
  _playDrum(ctx, 135, 66, now, 0.26, 0.15, 0.22);
  _playDrum(ctx, 150, 72, now + 0.18, 0.28, 0.14, 0.22);
  _playHorn(ctx, 523.25, now, 0.18, 0.088, 0.3);
  _playHorn(ctx, 659.25, now + 0.1, 0.18, 0.088, 0.3);
  _playHorn(ctx, 783.99, now + 0.2, 0.24, 0.092, 0.32);
  _playHorn(ctx, 1046.5, now + 0.32, 0.58, 0.098, 0.36);
  _playBell(ctx, 1046.5, now + 0.32, 0.68, 0.075, 0.32);
}

// 11. Emote SFX (No-Copyright / CC Samples, loudness-normalized)
const SILENT_EMOTE_IDS = new Set([
  'twelve-miracle',
  'monopoly-magnet',
  'longest-road',
  'knight-flex',
]);
let emoteSoundsEnabled = true;
const emoteBufferCache = new Map();
const emotePendingFetches = new Map();
let activeEmoteSrc = null;
let activeEmoteGain = null;

export function setEmoteSoundsEnabled(enabled) {
  emoteSoundsEnabled = Boolean(enabled);
}

export function isEmoteSoundsEnabled() {
  return emoteSoundsEnabled;
}

function _loadEmoteBuffer(ctx, emoteId) {
  if (!emoteId || SILENT_EMOTE_IDS.has(emoteId)) {
    return Promise.resolve(null);
  }
  if (emoteBufferCache.has(emoteId)) {
    return Promise.resolve(emoteBufferCache.get(emoteId));
  }
  if (emotePendingFetches.has(emoteId)) {
    return emotePendingFetches.get(emoteId);
  }
  const p = fetchDecode(ctx, `./assets/sounds/emotes/${emoteId}.mp3?v=66`)
    .then((decoded) => {
      emoteBufferCache.set(emoteId, decoded);
      emotePendingFetches.delete(emoteId);
      return decoded;
    })
    .catch(() => {
      emotePendingFetches.delete(emoteId);
      return null;
    });
  emotePendingFetches.set(emoteId, p);
  return p;
}

export function preloadEmoteSounds(emoteIds = []) {
  if (typeof window === 'undefined' || !emoteSoundsEnabled) return;
  const ctx = getCtx();
  if (!ctx) return;
  for (const id of emoteIds) {
    if (id && !SILENT_EMOTE_IDS.has(id)) _loadEmoteBuffer(ctx, id);
  }
}

export function playEmoteSound(emoteId) {
  if (!emoteId || !emoteSoundsEnabled || SILENT_EMOTE_IDS.has(emoteId)) return;
  const ctx = getPlayCtx();
  if (!ctx) return;

  const startBuf = (buf) => {
    if (!buf || !soundEnabled || !emoteSoundsEnabled) return;
    const now = ctx.currentTime;
    // Fade out any still-playing emote sound quickly so rapid previews stay clean
    if (activeEmoteSrc && activeEmoteGain) {
      try {
        activeEmoteGain.gain.cancelScheduledValues(now);
        activeEmoteGain.gain.setValueAtTime(Math.max(0.0001, activeEmoteGain.gain.value), now);
        activeEmoteGain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
        activeEmoteSrc.stop(now + 0.035);
      } catch {
        // Already stopped
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    src.connect(g);
    _routeNode(ctx, g, 0.12);
    activeEmoteSrc = src;
    activeEmoteGain = g;
    src.onended = () => {
      if (activeEmoteSrc === src) {
        activeEmoteSrc = null;
        activeEmoteGain = null;
      }
    };
    src.start(now);
  };

  const cached = emoteBufferCache.get(emoteId);
  if (cached) {
    startBuf(cached);
    return;
  }
  _loadEmoteBuffer(ctx, emoteId).then((decoded) => {
    if (decoded) startBuf(decoded);
  });
}

// --- Background Music Player (Shuffled On-Demand Streaming) -----------------

const MUSIC_TRACK_COUNT = 28;
let musicEnabled = true;
let musicVolume = 0.35;
let musicQueue = [];
let musicHistory = [];
let musicHistoryIndex = -1;
let musicAudio = null;
let musicSource = null;
let musicGain = null;
let musicUsingGainNode = false;
let musicLoadedTrack = null;
let musicUnlockBound = false;
let musicErrorCount = 0;
let musicChangeListener = null;
let musicMediaSessionBound = false;

function _syncMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  if (!musicMediaSessionBound) {
    musicMediaSessionBound = true;
    const handlers = [
      ['previoustrack', () => prevMusicTrack({ autoplay: true })],
      ['nexttrack', () => nextMusicTrack({ autoplay: true })],
      ['play', () => setMusicEnabled(true)],
      ['pause', () => setMusicEnabled(false)],
      ['stop', () => setMusicEnabled(false)],
    ];
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Unsupported media session action on this browser
      }
    }
  }
  const trackNumber = _ensureCurrentTrackSelected();
  if (typeof MediaMetadata === 'function') {
    try {
      ms.metadata = new MediaMetadata({
        title: `Track #${trackNumber}`,
        artist: 'Hexhaven Soundtrack',
      });
    } catch {
      // Ignore metadata errors on restricted environments
    }
  }
  try {
    const isPlaying = Boolean(musicEnabled && musicAudio && !musicAudio.paused);
    ms.playbackState = isPlaying ? 'playing' : 'paused';
  } catch {
    // Ignore playbackState errors
  }
}

function _notifyMusicChange() {
  _syncMediaSession();
  if (typeof musicChangeListener === 'function') {
    musicChangeListener(getMusicState());
  }
}

function _refillMusicQueue(excludeTrack = null) {
  const arr = [];
  for (let i = 1; i <= MUSIC_TRACK_COUNT; i++) arr.push(i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  if (excludeTrack !== null && arr.length > 1 && arr[0] === excludeTrack) {
    const swapIdx = 1 + Math.floor(Math.random() * (arr.length - 1));
    [arr[0], arr[swapIdx]] = [arr[swapIdx], arr[0]];
  }
  musicQueue = arr;
}

function _popNextRandomTrack(excludeTrack = null) {
  if (musicQueue.length === 0) {
    _refillMusicQueue(excludeTrack);
  }
  let next = musicQueue.shift();
  if (next === excludeTrack && musicQueue.length > 0) {
    const alt = musicQueue.shift();
    musicQueue.push(next);
    next = alt;
  }
  return next;
}

function _ensureCurrentTrackSelected() {
  if (musicHistoryIndex >= 0 && musicHistoryIndex < musicHistory.length) {
    return musicHistory[musicHistoryIndex];
  }
  const first = _popNextRandomTrack(null);
  musicHistory = [first];
  musicHistoryIndex = 0;
  return first;
}

function _getTargetMusicGain() {
  if (!musicEnabled) return 0;
  const v = Math.max(0, Math.min(1, Number(musicVolume) || 0));
  return Math.pow(v, 1.35) * 0.65;
}

function _applyMusicGain(immediate = false) {
  const target = _getTargetMusicGain();
  if (musicUsingGainNode && musicGain && audioCtx) {
    const now = audioCtx.currentTime;
    try {
      musicGain.gain.cancelScheduledValues(now);
      if (immediate) {
        musicGain.gain.setValueAtTime(target, now);
      } else {
        musicGain.gain.setTargetAtTime(target, now, 0.08);
      }
    } catch {
      musicGain.gain.value = target;
    }
    if (musicAudio) musicAudio.volume = 1;
    return;
  }
  if (musicAudio) {
    musicAudio.volume = target;
  }
}

function _ensureMusicGraph() {
  if (!musicAudio || musicUsingGainNode || typeof window === 'undefined') return;
  const ctx = getCtx();
  if (!ctx || typeof ctx.createMediaElementSource !== 'function') return;
  try {
    musicSource = ctx.createMediaElementSource(musicAudio);
    musicGain = ctx.createGain();
    musicGain.gain.value = _getTargetMusicGain();
    musicSource.connect(musicGain);
    musicGain.connect(ctx.destination);
    musicUsingGainNode = true;
    musicAudio.volume = 1;
  } catch {
    musicUsingGainNode = false;
  }
}

function _ensureMusicAudio() {
  if (musicAudio || typeof Audio === 'undefined') return musicAudio;
  musicAudio = new Audio();
  musicAudio.preload = 'auto';
  musicAudio.loop = false;
  musicAudio.addEventListener('play', () => {
    _syncMediaSession();
  });
  musicAudio.addEventListener('pause', () => {
    _syncMediaSession();
  });
  musicAudio.addEventListener('ended', () => {
    musicErrorCount = 0;
    if (musicEnabled) {
      nextMusicTrack({ autoplay: true });
    }
  });
  musicAudio.addEventListener('error', () => {
    if (!musicEnabled || musicErrorCount >= 2) return;
    musicErrorCount += 1;
    nextMusicTrack({ autoplay: true });
  });
  return musicAudio;
}

function _bindMusicAutoplayUnlock() {
  if (musicUnlockBound || typeof window === 'undefined') return;
  musicUnlockBound = true;
  const onFirstGesture = () => {
    if (musicEnabled && musicAudio && musicAudio.paused) {
      _tryPlayMusic();
    }
  };
  window.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('keydown', onFirstGesture, { passive: true });
}

function _loadTrackIntoAudio(trackNum) {
  const audio = _ensureMusicAudio();
  if (!audio || !trackNum) return;
  if (musicLoadedTrack !== trackNum) {
    musicLoadedTrack = trackNum;
    audio.src = `./assets/music/${trackNum}.mp3`;
    audio.currentTime = 0;
  }
}

function _tryPlayMusic() {
  if (!musicEnabled) return;
  const trackNum = _ensureCurrentTrackSelected();
  const audio = _ensureMusicAudio();
  if (!audio) return;
  _loadTrackIntoAudio(trackNum);
  _ensureMusicGraph();
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  _applyMusicGain(false);
  const p = audio.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => {
      _bindMusicAutoplayUnlock();
    });
  }
}

export function initBackgroundMusic({ enabled = true, volume = 0.35 } = {}) {
  musicEnabled = Boolean(enabled);
  musicVolume = Math.max(0, Math.min(1, Number.isFinite(Number(volume)) ? Number(volume) : 0.35));
  _ensureCurrentTrackSelected();
  if (musicEnabled) {
    _bindMusicAutoplayUnlock();
    _tryPlayMusic();
  }
  _notifyMusicChange();
}

export function setMusicStateChangeListener(cb) {
  musicChangeListener = typeof cb === 'function' ? cb : null;
}

export function getMusicState() {
  const trackNumber = _ensureCurrentTrackSelected();
  return {
    enabled: musicEnabled,
    volume: musicVolume,
    trackNumber,
    totalTracks: MUSIC_TRACK_COUNT,
  };
}

export function setMusicEnabled(enabled) {
  const next = Boolean(enabled);
  if (musicEnabled === next) return;
  musicEnabled = next;
  if (next) {
    musicErrorCount = 0;
    _tryPlayMusic();
  } else {
    _applyMusicGain(true);
    if (musicAudio && !musicAudio.paused) {
      musicAudio.pause();
    }
  }
  _notifyMusicChange();
}

export function setMusicVolume(volumeUnit) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(Number(volumeUnit)) ? Number(volumeUnit) : 0.35));
  musicVolume = clamped;
  _ensureMusicGraph();
  _applyMusicGain(true);
  _notifyMusicChange();
}

export function nextMusicTrack({ autoplay = true } = {}) {
  const cur = _ensureCurrentTrackSelected();
  let nextTrack;
  if (musicHistoryIndex >= 0 && musicHistoryIndex < musicHistory.length - 1) {
    musicHistoryIndex += 1;
    nextTrack = musicHistory[musicHistoryIndex];
  } else {
    nextTrack = _popNextRandomTrack(cur);
    musicHistory.push(nextTrack);
    if (musicHistory.length > 60) {
      musicHistory.shift();
    }
    musicHistoryIndex = musicHistory.length - 1;
  }
  _loadTrackIntoAudio(nextTrack);
  if (musicAudio) musicAudio.currentTime = 0;
  if (autoplay && musicEnabled) {
    _tryPlayMusic();
  }
  _notifyMusicChange();
  return nextTrack;
}

export function prevMusicTrack({ autoplay = true } = {}) {
  const cur = _ensureCurrentTrackSelected();
  if (musicAudio && musicLoadedTrack === cur && musicAudio.currentTime > 5) {
    musicAudio.currentTime = 0;
    if (autoplay && musicEnabled && musicAudio.paused) {
      _tryPlayMusic();
    }
    _notifyMusicChange();
    return cur;
  }

  let prevTrack;
  if (musicHistoryIndex > 0) {
    musicHistoryIndex -= 1;
    prevTrack = musicHistory[musicHistoryIndex];
  } else {
    prevTrack = _popNextRandomTrack(cur);
    musicHistory.unshift(prevTrack);
    if (musicHistory.length > 60) {
      musicHistory.pop();
    }
    musicHistoryIndex = 0;
  }
  _loadTrackIntoAudio(prevTrack);
  if (musicAudio) musicAudio.currentTime = 0;
  if (autoplay && musicEnabled) {
    _tryPlayMusic();
  }
  _notifyMusicChange();
  return prevTrack;
}
