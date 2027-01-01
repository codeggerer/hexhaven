// Reine, UI-freie Insel-Spiellogik für Hexhaven (3–4 & 5–6 Spieler, Hotseat + Bots)

export const RESOURCES = ['holz', 'lehm', 'schaf', 'weizen', 'erz'];

export const RESOURCE_META = {
  holz: { label: 'Holz', short: 'Holz', color: '#1b6b3a', bg: 'linear-gradient(155deg, #1b5e34, #0f3a20)', accent: '#4ade80', icon: '🌲' },
  lehm: { label: 'Lehm', short: 'Lehm', color: '#a8411f', bg: 'linear-gradient(155deg, #a8411f, #69230e)', accent: '#fb923c', icon: '🧱' },
  schaf: { label: 'Wolle', short: 'Wolle', color: '#589e24', bg: 'linear-gradient(155deg, #589e24, #346311)', accent: '#bef264', icon: '🐑' },
  weizen: { label: 'Getreide', short: 'Getreide', color: '#c4890e', bg: 'linear-gradient(155deg, #c78b0c, #7a5204)', accent: '#fde047', icon: '🌾' },
  erz: { label: 'Erz', short: 'Erz', color: '#4d5562', bg: 'linear-gradient(155deg, #545d6b, #2c313b)', accent: '#cbd5e1', icon: '⛰️' },
};

export const BUILD_COSTS = {
  road: { holz: 1, lehm: 1 },
  settlement: { holz: 1, lehm: 1, schaf: 1, weizen: 1 },
  city: { weizen: 2, erz: 3 },
  devCard: { schaf: 1, weizen: 1, erz: 1 },
};

export const DEV_CARD_META = {
  knight: { label: 'Ritter', desc: 'Versetze den Räuber & ziehe 1 Karte beim betroffenen Mitspieler.' },
  vp: { label: 'Siegpunkt', desc: 'Zählt geheim +1 Siegpunkt (wird bei 10 Siegpunkten aufgedeckt).' },
  roadBuilding: { label: 'Straßenbau', desc: 'Baue sofort 2 kostenlose Straßen auf dem Brett.' },
  yearOfPlenty: { label: 'Erfindung', desc: 'Nimm dir sofort 2 beliebige Rohstoffe aus der Bank.' },
  monopoly: { label: 'Monopol', desc: 'Alle Mitspieler müssen dir alle Karten einer Rohstoffsorte geben.' },
};

export const AWARD_META = {
  longestRoad: {
    key: 'handelsroute',
    title: 'Längste Handelsroute',
    points: 2,
    minReq: 5,
    desc: 'Wer zuerst mindestens fünf zusammenhängende Straßen baut, erhält diese Sonderkarte (+2 Siegpunkte). Nur zusammenhängende Straßen zählen; fremde Siedlungen oder Städte unterbrechen den Weg.',
  },
  largestArmy: {
    key: 'rittermacht',
    title: 'Größte Rittermacht',
    points: 2,
    minReq: 3,
    desc: 'Wer zuerst mindestens drei offene Ritterkarten ausgespielt hat, erhält diese Sonderkarte (+2 Siegpunkte). Spielt ein Mitspieler mehr offene Ritter, wechselt die Karte zu ihm.',
  },
};

const DEV_DECK_COUNTS = {
  '3-4': { knight: 14, vp: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 },
  '5-6': { knight: 20, vp: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 },
};

const BANK_PER_RESOURCE = {
  '3-4': 19,
  '5-6': 24,
};

export const PIECE_MAX = {
  roads: 15,
  settlements: 5,
  cities: 4,
};

export function emptyHand() {
  return { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
}

export function totalCards(hand) {
  return RESOURCES.reduce((acc, r) => acc + (hand[r] || 0), 0);
}

export function canAfford(hand, cost) {
  return Object.entries(cost).every(([res, amt]) => (hand[res] || 0) >= amt);
}

function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function addLog(state, text, playerId = null, kind = 'info') {
  const isSetupPhase =
    state.phase === 'determine_starter' ||
    state.phase === 'founding_settlement' ||
    state.phase === 'founding_road';
  state.logs.unshift({
    id: ++state._logSeq,
    turn: isSetupPhase ? 0 : state.turnNumber,
    playerId,
    kind,
    text,
  });
  if (state.logs.length > 40) state.logs.length = 40;
}

function payBank(player, bank, cost) {
  for (const [res, amt] of Object.entries(cost)) {
    player.resources[res] -= amt;
    bank[res] += amt;
  }
}

function takeFromBank(player, bank, res, amt = 1) {
  const give = Math.min(amt, bank[res] || 0);
  if (give <= 0) return 0;
  bank[res] -= give;
  player.resources[res] += give;
  return give;
}

export const BOT_DIFFICULTY_LEVELS = ['easy', 'medium', 'hard', 'pro', 'grandmaster'];

export function normalizeBotDifficulty(raw) {
  return BOT_DIFFICULTY_LEVELS.includes(raw) ? raw : 'medium';
}

function _ensureMemory(state) {
  if (!state) return null;
  if (!state.memory) {
    const hands = {};
    const rollFreq = {};
    for (let s = 2; s <= 12; s++) rollFreq[s] = 0;
    for (const pid of state.playerOrder || []) hands[pid] = emptyHand();
    state.memory = {
      rollHistory: [],
      rollFreq,
      hands,
      builtHistory: [],
      lastStealBy: {},
    };
  }
  return state.memory;
}

function _memNormalize(state, pid) {
  const mem = _ensureMemory(state);
  const p = state.players?.[pid];
  if (!mem || !p) return;
  if (!mem.hands[pid]) mem.hands[pid] = emptyHand();
  const h = mem.hands[pid];
  const actualTotal = totalCards(p.resources);
  if (actualTotal <= 0) {
    for (const r of RESOURCES) h[r] = 0;
    return;
  }
  let estSum = 0;
  for (const r of RESOURCES) {
    if (!(h[r] > 0)) h[r] = 0;
    estSum += h[r];
  }
  if (estSum <= 0.0001) {
    const share = actualTotal / RESOURCES.length;
    for (const r of RESOURCES) h[r] = share;
    return;
  }
  const scale = actualTotal / estSum;
  for (const r of RESOURCES) {
    h[r] *= scale;
  }
}

function _memAdd(state, pid, res, amt = 1) {
  if (!RESOURCES.includes(res) || amt <= 0) return;
  const mem = _ensureMemory(state);
  if (!mem.hands[pid]) mem.hands[pid] = emptyHand();
  mem.hands[pid][res] = (mem.hands[pid][res] || 0) + amt;
  _memNormalize(state, pid);
}

function _memAddMap(state, pid, map) {
  if (!map) return;
  const mem = _ensureMemory(state);
  if (!mem.hands[pid]) mem.hands[pid] = emptyHand();
  for (const r of RESOURCES) {
    const amt = map[r] || 0;
    if (amt > 0) mem.hands[pid][r] = (mem.hands[pid][r] || 0) + amt;
  }
  _memNormalize(state, pid);
}

function _memSpendMap(state, pid, map) {
  if (!map) return;
  const mem = _ensureMemory(state);
  if (!mem.hands[pid]) mem.hands[pid] = emptyHand();
  for (const r of RESOURCES) {
    const amt = map[r] || 0;
    if (amt > 0) mem.hands[pid][r] = Math.max(0, (mem.hands[pid][r] || 0) - amt);
  }
  _memNormalize(state, pid);
}

function _memSteal(state, thiefId, victimId) {
  const mem = _ensureMemory(state);
  if (!mem.hands[victimId]) mem.hands[victimId] = emptyHand();
  if (!mem.hands[thiefId]) mem.hands[thiefId] = emptyHand();
  const vh = mem.hands[victimId];
  const th = mem.hands[thiefId];
  let vSum = 0;
  for (const r of RESOURCES) vSum += Math.max(0, vh[r] || 0);
  if (vSum > 0.0001) {
    for (const r of RESOURCES) {
      const p = Math.max(0, vh[r] || 0) / vSum;
      vh[r] = Math.max(0, (vh[r] || 0) - p);
      th[r] = (th[r] || 0) + p;
    }
  } else {
    for (const r of RESOURCES) th[r] = (th[r] || 0) + 0.2;
  }
  mem.lastStealBy[thiefId] = { victimId, turn: state.turnNumber };
  _memNormalize(state, victimId);
  _memNormalize(state, thiefId);
}

function _memRecordBuild(state, pid, kind) {
  const mem = _ensureMemory(state);
  mem.builtHistory.push({ pid, kind, turn: state.turnNumber });
  if (mem.builtHistory.length > 24) mem.builtHistory.shift();
}

export function createGameState({
  modeKey = '3-4',
  modeData,
  boardConfig,
  playerColors,
  setupPlayers,
  useSpecialBuildPhase = true,
  hideTokensInFounding = false,
  friendlyRobber = false,
  allowKnightAfterSeven = false,
  hideBankCounts = false,
  allowRoadThroughSettlements = false,
  noSplitLongestRoad = false,
  removePlayedProgressCards = false,
  bankShortageSinglePlayerPayout = false,
  strictTradeBeforeBuild = false,
  fullTurnHistory = false,
  discardLimit = 7,
  turnTimerSec = 0,
  winVp = 10,
  botDifficulty = 'medium',
  rng = Math.random,
}) {
  if (!setupPlayers || setupPlayers.length < 3 || setupPlayers.length > 6) {
    throw new Error('Es werden 3 bis 6 Spieler benötigt.');
  }

  const players = {};
  const playerOrder = [];
  for (const sp of setupPlayers) {
    const colorInfo = playerColors[sp.id];
    playerOrder.push(sp.id);
    players[sp.id] = {
      id: sp.id,
      name: (sp.name || colorInfo.name).trim() || colorInfo.name,
      hex: colorInfo.hex,
      isBot: !!sp.isBot,
      availableRoads: PIECE_MAX.roads,
      availableSettlementVariants: [0, 1, 2, 3, 4],
      availableCityVariants: [0, 1, 2, 3],
      resources: emptyHand(),
      devCards: [],
      knightsPlayed: 0,
      roadLength: 0,
    };
  }

  const bankAmt = BANK_PER_RESOURCE[modeKey] || 19;
  const bank = {};
  for (const r of RESOURCES) bank[r] = bankAmt;

  const deckCounts = DEV_DECK_COUNTS[modeKey] || DEV_DECK_COUNTS['3-4'];
  const devDeck = [];
  for (const [type, count] of Object.entries(deckCounts)) {
    for (let i = 0; i < count; i++) devDeck.push(type);
  }
  shuffleInPlace(devDeck, rng);

  // Snake-Draft Reihenfolge für Gründungsphase: 0..N-1, N-1..0
  const forward = [...playerOrder];
  const backward = [...playerOrder].reverse();
  const foundingOrder = [...forward, ...backward];

  const tileByHex = new Map();
  for (const t of boardConfig.tiles) tileByHex.set(t.hexId, t);

  const perPlayerStats = {};
  for (const pid of playerOrder) {
    perPlayerStats[pid] = {
      resourcesGained: 0,
      diceGained: 0,
      byRes: emptyHand(),
      robberGained: 0,
      robberLost: 0,
      monoLost: 0,
      devResGained: 0,
      tradeGained: 0,
      tradeGiven: 0,
      playerTradesCount: 0,
      bankTradesCount: 0,
      roadsBuilt: 0,
      settlementsBuilt: 0,
      citiesBuilt: 0,
      devCardsBought: 0,
      devCardsPlayed: 0,
      progressPlayed: 0,
      lostToSeven: 0,
      turnCount: 0,
      totalTurnMs: 0,
    };
  }
  const diceCounts = {};
  const rollFreq = {};
  for (let s = 2; s <= 12; s++) {
    diceCounts[s] = 0;
    rollFreq[s] = 0;
  }
  const memHands = {};
  for (const pid of playerOrder) memHands[pid] = emptyHand();

  const state = {
    modeKey,
    modeData,
    boardConfig,
    tileByHex,
    playerOrder,
    players,
    settlements: new Map(), // vertexId -> { playerId, variant, kind: 'settlement' | 'city' }
    roads: new Map(), // edgeId -> { playerId }
    robberHexId: boardConfig.robberHexId,
    bank,
    devDeck,
    turnNumber: 1,
    activePlayerIndex: 0,
    phase: 'determine_starter',
    hideTokensInFounding: !!hideTokensInFounding,
    tokensRevealed: !hideTokensInFounding,
    starterRoll: {
      contenders: [...playerOrder],
      scores: {},
      round: 1,
      index: 0,
      lastTieNotice: '',
    },
    returnPhaseAfterRobber: 'main',
    founding: {
      order: foundingOrder,
      index: 0,
      pendingVertexId: null,
    },
    discardQueue: [],
    freeRoadsRemaining: 0,
    playedDevThisTurn: false,
    hasBuiltThisTurn: false,
    botTradeAttemptsThisTurn: 0,
    botDifficulty: normalizeBotDifficulty(botDifficulty),
    lastDice: null,
    longestRoadPlayerId: null,
    longestRoadLength: 0,
    largestArmyPlayerId: null,
    largestArmyCount: 0,
    specialBuildQueue: [],
    specialBuildIndex: 0,
    useSpecialBuildPhase: !!useSpecialBuildPhase && playerOrder.length >= 5,
    friendlyRobber: !!friendlyRobber,
    allowKnightAfterSeven: !!allowKnightAfterSeven,
    hideBankCounts: !!hideBankCounts,
    allowRoadThroughSettlements: !!allowRoadThroughSettlements,
    noSplitLongestRoad: !!noSplitLongestRoad,
    removePlayedProgressCards: !!removePlayedProgressCards,
    bankShortageSinglePlayerPayout: !!bankShortageSinglePlayerPayout,
    strictTradeBeforeBuild: !!strictTradeBeforeBuild,
    fullTurnHistory: !!fullTurnHistory,
    discardLimit: Math.max(5, Math.min(20, Number(discardLimit) || 7)),
    turnTimerSec: Math.max(0, Number(turnTimerSec) || 0),
    winVp: Math.max(3, Math.min(20, Number(winVp) || 10)),
    winnerId: null,
    stats: {
      startedAtMs: Date.now(),
      endedAtMs: null,
      diceCounts,
      perPlayer: perPlayerStats,
      vpHistory: [],
    },
    memory: {
      rollHistory: [],
      rollFreq,
      hands: memHands,
      builtHistory: [],
      lastStealBy: {},
    },
    logs: [],
    _logSeq: 0,
    _devCardSeq: 0,
  };

  const first = getActivePlayer(state);
  addLog(state, `Startspieler wird ausgewürfelt · ${first.name} würfelt zuerst.`, first.id, 'phase');
  return state;
}

export function getActivePlayerId(state) {
  if (state.phase === 'determine_starter' && state.starterRoll.contenders.length > 0) {
    return state.starterRoll.contenders[state.starterRoll.index];
  }
  if (state.phase === 'founding_settlement' || state.phase === 'founding_road') {
    return state.founding.order[state.founding.index];
  }
  if (state.phase === 'discard' && state.discardQueue.length > 0) {
    return state.discardQueue[0].playerId;
  }
  if (state.phase === 'special_build' && state.specialBuildQueue.length > 0) {
    return state.specialBuildQueue[state.specialBuildIndex];
  }
  return state.playerOrder[state.activePlayerIndex];
}

export function getActivePlayer(state) {
  return state.players[getActivePlayerId(state)];
}

export function getTurnOwnerId(state) {
  return state.playerOrder[state.activePlayerIndex];
}

export function getPlayerScore(state, playerId, includeSecretVp = false) {
  let score = 0;
  for (const st of state.settlements.values()) {
    if (st.playerId === playerId) {
      score += st.kind === 'city' ? 2 : 1;
    }
  }
  if (state.longestRoadPlayerId === playerId) score += 2;
  if (state.largestArmyPlayerId === playerId) score += 2;
  if (includeSecretVp) {
    const p = state.players[playerId];
    if (p) {
      score += p.devCards.filter((c) => c.type === 'vp').length;
    }
  }
  return score;
}

export function recordVpHistoryPoint(state) {
  if (!state?.stats || !state.playerOrder?.length) return null;
  if (!Array.isArray(state.stats.vpHistory)) state.stats.vpHistory = [];
  const turn = Math.max(1, Number(state.turnNumber) || 1);
  const scores = {};
  for (const pid of state.playerOrder) {
    scores[pid] = getPlayerScore(state, pid, true);
  }
  const history = state.stats.vpHistory;
  const last = history[history.length - 1];
  if (last && last.turn === turn) {
    last.scores = scores;
    return last;
  }
  const entry = { turn, scores };
  history.push(entry);
  return entry;
}

// Prüft Siegpunkte des aktiven Zugbesitzers (offizielle Regel: Gewinn nur im eigenen Zug)
export function checkVictory(state) {
  if (state.winnerId) return state.winnerId;
  const ownerId = getTurnOwnerId(state);
  if (getPlayerScore(state, ownerId, true) >= state.winVp) {
    state.winnerId = ownerId;
    state.phase = 'gameover';
    recordVpHistoryPoint(state);
    const winner = state.players[ownerId];
    addLog(state, `🏆 ${winner.name} erreicht ${getPlayerScore(state, ownerId, true)} Siegpunkte und gewinnt!`, ownerId, 'win');
    return ownerId;
  }
  return null;
}

// --- Straßen- & Siedlungs-Validierung --------------------------------------

export function isVertexConnectedToPlayer(state, playerId, vertexId) {
  const vertex = state.modeData.vertices[vertexId];
  if (!vertex) return false;
  for (const eid of vertex.edgeIds) {
    const r = state.roads.get(eid);
    if (r && r.playerId === playerId) return true;
  }
  return false;
}

export function canBuildRoadAt(state, playerId, edgeId, { isFounding = false, foundingVertexId = null, isFree = false } = {}) {
  if (state.roads.has(edgeId)) return false;
  const player = state.players[playerId];
  const edge = state.modeData.edges[edgeId];
  if (!player || !edge || player.availableRoads <= 0) return false;
  if (!isFounding && !isFree && !canAfford(player.resources, BUILD_COSTS.road)) return false;

  if (isFounding) {
    return edge.u === foundingVertexId || edge.v === foundingVertexId;
  }

  for (const endVid of [edge.u, edge.v]) {
    const occ = state.settlements.get(endVid);
    if (occ) {
      if (occ.playerId === playerId) return true;
      // Gegnerische Siedlung blockiert Weiterbau über diesen Knoten (außer Hausregel ist aktiv)
      if (!state.allowRoadThroughSettlements) continue;
    }
    if (isVertexConnectedToPlayer(state, playerId, endVid)) return true;
  }
  return false;
}

export function canBuildSettlementAt(state, playerId, vertexId, { isFounding = false } = {}) {
  if (state.settlements.has(vertexId)) return false;
  const player = state.players[playerId];
  const vertex = state.modeData.vertices[vertexId];
  if (!player || !vertex || player.availableSettlementVariants.length <= 0) return false;
  if (!isFounding && !canAfford(player.resources, BUILD_COSTS.settlement)) return false;

  // Abstandsregel (immer gültig!)
  for (const adjId of vertex.adjacentVertexIds) {
    if (state.settlements.has(adjId)) return false;
  }

  if (isFounding) return true;
  return isVertexConnectedToPlayer(state, playerId, vertexId);
}

export function canUpgradeCityAt(state, playerId, vertexId) {
  const player = state.players[playerId];
  const existing = state.settlements.get(vertexId);
  if (!player || !existing) return false;
  if (existing.playerId !== playerId || existing.kind !== 'settlement') return false;
  if (player.availableCityVariants.length <= 0) return false;
  return canAfford(player.resources, BUILD_COSTS.city);
}

export function getValidRoadEdges(state, playerId, { isFree } = {}) {
  const isFounding = state.phase === 'founding_road';
  const free = isFree !== undefined ? Boolean(isFree) : state.phase === 'free_roads';
  const opts = {
    isFounding,
    foundingVertexId: state.founding.pendingVertexId,
    isFree: free,
  };
  const valid = [];
  for (const e of state.modeData.edges) {
    if (canBuildRoadAt(state, playerId, e.id, opts)) valid.push(e.id);
  }
  return valid;
}

export function getValidSettlementVertices(state, playerId) {
  const isFounding = state.phase === 'founding_settlement';
  const valid = [];
  for (const v of state.modeData.vertices) {
    if (canBuildSettlementAt(state, playerId, v.id, { isFounding })) valid.push(v.id);
  }
  return valid;
}

export function getValidCityVertices(state, playerId) {
  const valid = [];
  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId === playerId && st.kind === 'settlement' && canUpgradeCityAt(state, playerId, vid)) {
      valid.push(vid);
    }
  }
  return valid;
}

// --- Längste Handelsstraße (DFS ohne Kantendoppelung, blockiert durch Gegner-Siedlungen) ---

function findPlayerLongestRoad(state, playerId) {
  const playerEdges = [];
  const adj = new Map(); // vertexId -> [{ edgeId, to }]

  for (const [eid, road] of state.roads.entries()) {
    if (road.playerId !== playerId) continue;
    const edge = state.modeData.edges[eid];
    if (!edge) continue;
    playerEdges.push(edge);
    if (!adj.has(edge.u)) adj.set(edge.u, []);
    if (!adj.has(edge.v)) adj.set(edge.v, []);
    adj.get(edge.u).push({ edgeId: eid, to: edge.v });
    adj.get(edge.v).push({ edgeId: eid, to: edge.u });
  }

  if (playerEdges.length === 0) return { length: 0, edgeIds: new Set() };

  let best = 0;
  let bestEdges = new Set();
  const used = new Set();

  function dfs(vertexId, length) {
    if (length > best) {
      best = length;
      bestEdges = new Set(used);
    }
    const occ = state.settlements.get(vertexId);
    // Wenn eine gegnerische Siedlung/Stadt auf vertexId steht (und length > 0), ist der Weg hier unterbrochen (außer Hausregel ist aktiv)
    if (length > 0 && occ && occ.playerId !== playerId && !state.noSplitLongestRoad) return;

    const links = adj.get(vertexId);
    if (!links) return;
    for (const link of links) {
      if (used.has(link.edgeId)) continue;
      used.add(link.edgeId);
      dfs(link.to, length + 1);
      used.delete(link.edgeId);
    }
  }

  for (const startVid of adj.keys()) {
    dfs(startVid, 0);
  }
  return { length: best, edgeIds: bestEdges };
}

export function computePlayerLongestRoad(state, playerId) {
  return findPlayerLongestRoad(state, playerId).length;
}

export function computePlayerLongestRoadDetail(state, playerId) {
  return findPlayerLongestRoad(state, playerId);
}

export function updateLongestRoadAward(state) {
  let maxLen = 0;
  const lengths = {};
  for (const pid of state.playerOrder) {
    const len = computePlayerLongestRoad(state, pid);
    state.players[pid].roadLength = len;
    lengths[pid] = len;
    if (len > maxLen) maxLen = len;
  }

  const prevHolder = state.longestRoadPlayerId;
  const prevLen = state.longestRoadLength || 0;
  if (maxLen < 5) {
    if (prevHolder) {
      addLog(state, `🛤️ ${state.players[prevHolder].name} verliert die Längste Handelsstraße.`, prevHolder, 'award');
    }
    state.longestRoadPlayerId = null;
    state.longestRoadLength = 0;
    return;
  }

  const topPlayers = state.playerOrder.filter((pid) => lengths[pid] === maxLen);
  if (prevHolder && lengths[prevHolder] >= 5 && lengths[prevHolder] === maxLen) {
    // Bisheriger Inhaber behält Titel bei Gleichstand
    if (prevLen > maxLen) {
      addLog(
        state,
        `🛤️ ${state.players[prevHolder].name}s Handelsstraße wurde unterbrochen (noch ${maxLen}).`,
        prevHolder,
        'award'
      );
    }
    state.longestRoadLength = maxLen;
    return;
  }

  if (topPlayers.length === 1) {
    const newHolder = topPlayers[0];
    state.longestRoadPlayerId = newHolder;
    state.longestRoadLength = maxLen;
    if (newHolder !== prevHolder) {
      addLog(state, `🛤️ ${state.players[newHolder].name} übernimmt die Längste Handelsstraße (${maxLen})!`, newHolder, 'award');
    }
  } else {
    // Alter Inhaber verlor durch gegnerische Unterbrechung und mind. zwei andere sind gleichauf >= 5
    if (prevHolder) {
      addLog(state, `🛤️ ${state.players[prevHolder].name} verliert die Längste Handelsstraße (Gleichstand nach Unterbrechung).`, prevHolder, 'award');
    }
    state.longestRoadPlayerId = null;
    state.longestRoadLength = 0;
  }
}

export function updateLargestArmyAward(state, playerId) {
  const k = state.players[playerId].knightsPlayed;
  if (k < 3) return;
  if (k > state.largestArmyCount) {
    const prev = state.largestArmyPlayerId;
    state.largestArmyPlayerId = playerId;
    state.largestArmyCount = k;
    if (prev !== playerId) {
      addLog(state, `⚔️ ${state.players[playerId].name} übernimmt die Größte Rittermacht (${k} Ritter)!`, playerId, 'award');
    }
  }
}

export function getAwardHolderSummary(state, awardType) {
  const meta = AWARD_META[awardType];
  if (!meta) return null;
  if (awardType === 'longestRoad') {
    const pid = state.longestRoadPlayerId;
    const holder = pid ? state.players[pid] : null;
    return {
      awardType,
      meta,
      holderId: pid,
      holderName: holder ? holder.name : null,
      holderHex: holder ? holder.hex : null,
      value: state.longestRoadLength || 0,
      unitLabel: 'zusammenhängende Straßen',
      ranking: state.playerOrder.map((id) => ({
        id,
        name: state.players[id].name,
        hex: state.players[id].hex,
        value: state.players[id].roadLength || 0,
      })),
    };
  }
  const pid = state.largestArmyPlayerId;
  const holder = pid ? state.players[pid] : null;
  return {
    awardType,
    meta,
    holderId: pid,
    holderName: holder ? holder.name : null,
    holderHex: holder ? holder.hex : null,
    value: state.largestArmyCount || 0,
    unitLabel: 'offene Ritter',
    ranking: state.playerOrder.map((id) => ({
      id,
      name: state.players[id].name,
      hex: state.players[id].hex,
      value: state.players[id].knightsPlayed || 0,
    })),
  };
}

// --- Häfen & Bankhandel ----------------------------------------------------

export function getPlayerHarbors(state, playerId) {
  const set = new Set();
  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId !== playerId) continue;
    const v = state.modeData.vertices[vid];
    if (v && v.harbor) set.add(v.harbor);
  }
  return set;
}

export function getPlayerTradeRates(state, playerId) {
  const harbors = getPlayerHarbors(state, playerId);
  const base = harbors.has('3:1') ? 3 : 4;
  const rates = {};
  for (const r of RESOURCES) {
    rates[r] = harbors.has(r) ? 2 : base;
  }
  return rates;
}

// --- Zug-Aktionen (Gründung, Bau, Würfel, Räuber, Handel, Dev-Karten) --------

export function performFoundingSettlement(state, playerId, vertexId) {
  if (state.phase !== 'founding_settlement') return { ok: false, reason: 'Nicht in Gründungs-Siedlungsphase.' };
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (!canBuildSettlementAt(state, playerId, vertexId, { isFounding: true })) {
    return { ok: false, reason: 'Ungültiger Siedlungsplatz.' };
  }

  const player = state.players[playerId];
  const variant = player.availableSettlementVariants.shift();
  state.settlements.set(vertexId, { playerId, variant, kind: 'settlement' });
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].settlementsBuilt = (state.stats.perPlayer[playerId].settlementsBuilt || 0) + 1;
  }
  state.founding.pendingVertexId = vertexId;
  state.phase = 'founding_road';

  const isSecondRound = state.founding.index >= state.playerOrder.length;
  const gained = [];
  if (isSecondRound) {
    const vertex = state.modeData.vertices[vertexId];
    for (const hid of vertex.hexIds) {
      const tile = state.tileByHex.get(hid);
      if (tile && tile.resource && tile.resource !== 'wueste') {
        if (takeFromBank(player, state.bank, tile.resource, 1) > 0) {
          gained.push(tile.resource);
          _memAdd(state, playerId, tile.resource, 1);
        }
      }
    }
  }

  const gainedText = gained.length
    ? ` · Startrohstoffe: ${gained.map((r) => RESOURCE_META[r].label).join(', ')}`
    : '';
  addLog(state, `${player.name} gründet Siedlung${gainedText}.`, playerId, 'build');

  return { ok: true, kind: 'settlement', vertexId, variant, gained };
}

export function performFoundingRoad(state, playerId, edgeId) {
  if (state.phase !== 'founding_road') return { ok: false, reason: 'Nicht in Gründungs-Straßenphase.' };
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (!canBuildRoadAt(state, playerId, edgeId, { isFounding: true, foundingVertexId: state.founding.pendingVertexId })) {
    return { ok: false, reason: 'Straße muss an deine gerade gesetzte Siedlung angrenzen.' };
  }

  const player = state.players[playerId];
  player.availableRoads -= 1;
  state.roads.set(edgeId, { playerId });
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].roadsBuilt = (state.stats.perPlayer[playerId].roadsBuilt || 0) + 1;
  }
  state.founding.pendingVertexId = null;
  state.founding.index += 1;

  updateLongestRoadAward(state);

  let revealTokens = false;
  if (state.founding.index >= state.founding.order.length) {
    state.activePlayerIndex = 0;
    state.phase = 'roll';
    if (!state.tokensRevealed) {
      state.tokensRevealed = true;
      revealTokens = true;
    }
    const starter = getActivePlayer(state);
    addLog(state, `Gründungsphase abgeschlossen! ${starter.name} würfelt als Erstes.`, starter.id, 'phase');
  } else {
    state.phase = 'founding_settlement';
    const next = getActivePlayer(state);
    const round = state.founding.index >= state.playerOrder.length ? '2.' : '1.';
    addLog(state, `${next.name} setzt die ${round} Siedlung.`, next.id, 'phase');
  }

  return { ok: true, kind: 'road', edgeId, revealTokens };
}

export function applyStarterRoll(state, d1, d2) {
  if (state.phase !== 'determine_starter') {
    return { ok: false, reason: 'Startspieler-Auswürfeln ist nicht aktiv.' };
  }
  const sr = state.starterRoll;
  const pid = sr.contenders[sr.index];
  const sum = d1 + d2;
  sr.scores[pid] = sum;
  state.lastDice = { d1, d2, sum };
  sr.lastTieNotice = '';
  sr.index += 1;
  addLog(state, `🎲 ${state.players[pid].name} würfelt beim Startwurf ${sum}.`, pid, 'roll');

  if (sr.index < sr.contenders.length) {
    return { ok: true, pid, d1, d2, sum, stage: 'next_contender', nextPlayerId: sr.contenders[sr.index] };
  }

  // Alle Teilnehmer der aktuellen Runde haben gewürfelt -> Höchstwert prüfen
  let maxSum = -1;
  for (const id of sr.contenders) {
    if ((sr.scores[id] || 0) > maxSum) maxSum = sr.scores[id];
  }
  const winners = sr.contenders.filter((id) => sr.scores[id] === maxSum);

  if (winners.length === 1) {
    const winnerId = winners[0];
    const idx = state.playerOrder.indexOf(winnerId);
    state.playerOrder = [...state.playerOrder.slice(idx), ...state.playerOrder.slice(0, idx)];
    state.founding = {
      order: [...state.playerOrder, ...[...state.playerOrder].reverse()],
      index: 0,
      pendingVertexId: null,
    };
    state.activePlayerIndex = 0;
    state.phase = 'founding_settlement';
    addLog(state, `Startspieler: ${state.players[winnerId].name} beginnt (Wurf ${maxSum}).`, winnerId, 'phase');
    return { ok: true, pid, d1, d2, sum, stage: 'winner', winnerId, maxSum };
  }

  // Gleichstand -> Stechen nur unter den Gleichplatzierten
  sr.contenders = winners;
  sr.scores = {};
  sr.round += 1;
  sr.index = 0;
  sr.lastTieNotice = `Gleichstand mit ${maxSum} — Stechen!`;
  addLog(state, `Stechen beim Startwurf (Runde ${sr.round})!`, null, 'phase');
  return { ok: true, pid, d1, d2, sum, stage: 'tiebreaker', winners, maxSum };
}

export function applyDiceRoll(state, d1, d2) {
  if (state.phase !== 'roll') return { ok: false, reason: 'Jetzt kann nicht gewürfelt werden.' };
  const roller = getActivePlayer(state);
  const sum = d1 + d2;
  state.lastDice = { d1, d2, sum };
  if (state.stats?.diceCounts && sum >= 2 && sum <= 12) {
    state.stats.diceCounts[sum] = (state.stats.diceCounts[sum] || 0) + 1;
  }
  {
    const mem = _ensureMemory(state);
    if (sum >= 2 && sum <= 12) mem.rollFreq[sum] = (mem.rollFreq[sum] || 0) + 1;
    mem.rollHistory.push(sum);
    if (mem.rollHistory.length > 30) mem.rollHistory.shift();
  }

  if (sum === 7) {
    // 1. Prüfe Abwerfen bei > discardLimit Handkarten (im Uhrzeigersinn ab aktivem Spieler)
    const n = state.playerOrder.length;
    const queue = [];
    for (let offset = 0; offset < n; offset++) {
      const pid = state.playerOrder[(state.activePlayerIndex + offset) % n];
      const count = totalCards(state.players[pid].resources);
      if (count > state.discardLimit) {
        queue.push({ playerId: pid, required: Math.floor(count / 2) });
      }
    }
    state.discardQueue = queue;
    state.returnPhaseAfterRobber = 'main';

    if (queue.length > 0) {
      state.phase = 'discard';
      if (queue.length === 1) {
        const firstDiscard = state.players[queue[0].playerId];
        addLog(state, `🎲 ${roller.name} würfelt 7! ${firstDiscard.name} muss ${queue[0].required} Karten abwerfen.`, roller.id, 'robber');
      } else {
        const summary = queue.map((q) => `${state.players[q.playerId].name} (${q.required})`).join(', ');
        addLog(state, `🎲 ${roller.name} würfelt 7! Abwerfen: ${summary}.`, roller.id, 'robber');
      }
    } else {
      state.phase = 'robber_move';
      addLog(state, `🎲 ${roller.name} würfelt 7! Räuber versetzen.`, roller.id, 'robber');
    }
    return { ok: true, sum, payouts: {}, queue };
  }

  // 2. Normale Rohstoffausschüttung (unter Berücksichtigung von Räuber & Banklimit)
  const owedByRes = {};
  const owedPerPlayer = {}; // res -> Map(playerId -> amt)
  for (const r of RESOURCES) {
    owedByRes[r] = 0;
    owedPerPlayer[r] = new Map();
  }

  for (const tile of state.boardConfig.tiles) {
    if (tile.token !== sum || tile.hexId === state.robberHexId) continue;
    const res = tile.resource;
    if (!res || res === 'wueste') continue;

    for (const v of state.modeData.vertices) {
      if (!v.hexIds.includes(tile.hexId)) continue;
      const st = state.settlements.get(v.id);
      if (!st) continue;
      const qty = st.kind === 'city' ? 2 : 1;
      owedByRes[res] += qty;
      owedPerPlayer[res].set(st.playerId, (owedPerPlayer[res].get(st.playerId) || 0) + qty);
    }
  }

  const payouts = {}; // playerId -> { res: amt }
  const shortages = [];
  for (const res of RESOURCES) {
    const totalOwed = owedByRes[res];
    if (totalOwed === 0) continue;
    if (totalOwed > state.bank[res]) {
      if (state.bankShortageSinglePlayerPayout && owedPerPlayer[res].size === 1 && state.bank[res] > 0) {
        const [onlyPid] = owedPerPlayer[res].keys();
        const available = state.bank[res];
        takeFromBank(state.players[onlyPid], state.bank, res, available);
        _memAdd(state, onlyPid, res, available);
        if (state.stats?.perPlayer?.[onlyPid]) {
          const pst = state.stats.perPlayer[onlyPid];
          pst.resourcesGained += available;
          pst.diceGained = (pst.diceGained || 0) + available;
          if (pst.byRes) pst.byRes[res] = (pst.byRes[res] || 0) + available;
        }
        if (!payouts[onlyPid]) payouts[onlyPid] = {};
        payouts[onlyPid][res] = (payouts[onlyPid][res] || 0) + available;
      } else {
        shortages.push(RESOURCE_META[res].label);
      }
      continue;
    }
    for (const [pid, amt] of owedPerPlayer[res].entries()) {
      takeFromBank(state.players[pid], state.bank, res, amt);
      _memAdd(state, pid, res, amt);
      if (state.stats?.perPlayer?.[pid]) {
        const pst = state.stats.perPlayer[pid];
        pst.resourcesGained += amt;
        pst.diceGained = (pst.diceGained || 0) + amt;
        if (pst.byRes) pst.byRes[res] = (pst.byRes[res] || 0) + amt;
      }
      if (!payouts[pid]) payouts[pid] = {};
      payouts[pid][res] = (payouts[pid][res] || 0) + amt;
    }
  }

  state.phase = 'main';
  const summary = Object.entries(payouts)
    .map(([pid, map]) => {
      const items = Object.entries(map).map(([r, a]) => `${a}× ${RESOURCE_META[r].label}`).join(', ');
      return `${state.players[pid].name} (+${items})`;
    })
    .join(' · ');

  if (summary) {
    addLog(state, `🎲 ${roller.name} würfelt ${sum}: ${summary}`, roller.id, 'roll');
  } else {
    const shortTxt = shortages.length ? ` (Bank für ${shortages.join(', ')} leer!)` : '';
    addLog(state, `🎲 ${roller.name} würfelt ${sum}: Keine Erträge${shortTxt}.`, roller.id, 'roll');
  }

  return { ok: true, sum, payouts, shortages };
}

export function performDiscard(state, playerId, discardMap) {
  if (state.phase !== 'discard' || state.discardQueue.length === 0) {
    return { ok: false, reason: 'Gerade muss niemand abwerfen.' };
  }
  const idx = state.discardQueue.findIndex((entry) => entry.playerId === playerId);
  if (idx < 0) return { ok: false, reason: 'Spieler muss aktuell nicht abwerfen.' };
  const entry = state.discardQueue[idx];

  const player = state.players[playerId];
  if (!player) return { ok: false, reason: 'Unbekannter Spieler.' };
  let sum = 0;
  for (const r of RESOURCES) {
    const n = discardMap?.[r] || 0;
    if (n < 0 || n > player.resources[r]) return { ok: false, reason: 'Ungültige Kartenanzahl.' };
    sum += n;
  }
  if (sum !== entry.required) {
    return { ok: false, reason: `Bitte genau ${entry.required} Karten abwerfen.` };
  }

  payBank(player, state.bank, discardMap);
  _memSpendMap(state, playerId, discardMap);
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].lostToSeven += sum;
  }
  state.discardQueue.splice(idx, 1);
  addLog(state, `${player.name} wirft ${sum} Karten ab.`, playerId, 'robber');

  if (state.discardQueue.length === 0) {
    state.phase = 'robber_move';
    const mover = getActivePlayer(state);
    addLog(state, `${mover.name} versetzt nun den Räuber.`, mover.id, 'robber');
  }
  return { ok: true };
}

export function isHexProtectedByFriendlyRobber(state, robberPlayerId, hexId) {
  if (!state.friendlyRobber) return false;
  for (const v of state.modeData.vertices) {
    if (!v.hexIds.includes(hexId)) continue;
    const st = state.settlements.get(v.id);
    if (!st || st.playerId === robberPlayerId) continue;
    if (getPlayerScore(state, st.playerId, false) < 3) {
      return true;
    }
  }
  return false;
}

export function canPlaceRobberAtHex(state, robberPlayerId, hexId) {
  if (hexId === state.robberHexId) return false;
  if (!state.friendlyRobber) return true;
  if (!isHexProtectedByFriendlyRobber(state, robberPlayerId, hexId)) return true;
  // Fallback: falls ALLE anderen Felder geschützt sind, Räuber-Zug nicht blockieren
  const anyUnprotected = state.boardConfig.tiles.some(
    (t) => t.hexId !== state.robberHexId && !isHexProtectedByFriendlyRobber(state, robberPlayerId, t.hexId)
  );
  return !anyUnprotected;
}

export function getRobberTargetsAtHex(state, robberPlayerId, hexId) {
  const candidates = new Set();
  for (const v of state.modeData.vertices) {
    if (!v.hexIds.includes(hexId)) continue;
    const st = state.settlements.get(v.id);
    if (!st || st.playerId === robberPlayerId) continue;
    if (state.friendlyRobber && getPlayerScore(state, st.playerId, false) < 3) continue;
    if (totalCards(state.players[st.playerId].resources) > 0) {
      candidates.add(st.playerId);
    }
  }
  return Array.from(candidates);
}

export function performMoveRobber(state, playerId, targetHexId, rng = Math.random) {
  if (state.phase !== 'robber_move') return { ok: false, reason: 'Räuber kann gerade nicht versetzt werden.' };
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (!canPlaceRobberAtHex(state, playerId, targetHexId)) {
    return {
      ok: false,
      reason:
        targetHexId === state.robberHexId
          ? 'Der Räuber muss auf ein anderes Feld.'
          : 'Freundlicher Räuber aktiv: Spieler unter 3 SP geschützt.',
    };
  }

  const prevHexId = state.robberHexId;
  state.robberHexId = targetHexId;
  const targets = getRobberTargetsAtHex(state, playerId, targetHexId);
  const player = state.players[playerId];

  if (targets.length === 0) {
    state.phase = state.returnPhaseAfterRobber || 'main';
    addLog(state, `🥷 ${player.name} stellt den Räuber um (kein Opfer mit Karten).`, playerId, 'robber');
    return { ok: true, prevHexId, hexId: targetHexId, targets: [], autoStolen: null };
  }

  if (targets.length === 1) {
    // Direkt ziehen beim einzigen Opfer
    state.phase = 'robber_steal';
    const stealRes = performStealCard(state, playerId, targets[0], rng);
    return { ok: true, prevHexId, hexId: targetHexId, targets, autoStolen: stealRes };
  }

  state.phase = 'robber_steal';
  state._stealTargets = targets;
  addLog(state, `🥷 ${player.name} stellt den Räuber um — Opfer zum Ziehen wählen.`, playerId, 'robber');
  return { ok: true, prevHexId, hexId: targetHexId, targets, autoStolen: null };
}

export function performStealCard(state, thiefId, victimId, rng = Math.random) {
  if (state.phase !== 'robber_steal') return { ok: false, reason: 'Kein Diebstahl aktiv.' };
  if (getActivePlayerId(state) !== thiefId) return { ok: false, reason: 'Nicht dein Zug.' };

  const thief = state.players[thiefId];
  const victim = state.players[victimId];
  if (!victim || victimId === thiefId) return { ok: false, reason: 'Ungültiges Opfer.' };
  if (Array.isArray(state._stealTargets) && !state._stealTargets.includes(victimId)) {
    return { ok: false, reason: 'Ungültiges Opfer für dieses Räuberfeld.' };
  }

  const pool = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < victim.resources[r]; i++) pool.push(r);
  }
  state._stealTargets = null;
  state.phase = state.returnPhaseAfterRobber || 'main';

  if (pool.length === 0) {
    addLog(state, `${victim.name} hatte keine Karten mehr.`, thiefId, 'robber');
    return { ok: true, stolenResource: null, victimId };
  }

  const picked = pool[Math.floor(rng() * pool.length)];
  victim.resources[picked] -= 1;
  thief.resources[picked] += 1;
  _memSteal(state, thiefId, victimId);
  if (state.stats?.perPlayer?.[thiefId]) {
    state.stats.perPlayer[thiefId].robberGained = (state.stats.perPlayer[thiefId].robberGained || 0) + 1;
  }
  if (state.stats?.perPlayer?.[victimId]) {
    state.stats.perPlayer[victimId].robberLost = (state.stats.perPlayer[victimId].robberLost || 0) + 1;
  }
  addLog(state, `🥷 ${thief.name} stiehlt eine Karte von ${victim.name}.`, thiefId, 'robber');
  return { ok: true, stolenResource: picked, victimId };
}

export function performBuildRoad(state, playerId, edgeId, { isFree = false } = {}) {
  const canNormal = state.phase === 'main' || state.phase === 'special_build';
  const canFree = state.phase === 'free_roads' && state.freeRoadsRemaining > 0;
  if (!canNormal && !canFree) return { ok: false, reason: 'Jetzt kann keine Straße gebaut werden.' };
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };

  const freeFlag = isFree || canFree;
  if (!canBuildRoadAt(state, playerId, edgeId, { isFree: freeFlag })) {
    return { ok: false, reason: 'Ungültige Straßenposition oder nicht genug Rohstoffe.' };
  }

  const player = state.players[playerId];
  if (!freeFlag) {
    payBank(player, state.bank, BUILD_COSTS.road);
    _memSpendMap(state, playerId, BUILD_COSTS.road);
    if (state.phase === 'main') state.hasBuiltThisTurn = true;
  }
  _memRecordBuild(state, playerId, 'road');
  player.availableRoads -= 1;
  state.roads.set(edgeId, { playerId });
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].roadsBuilt = (state.stats.perPlayer[playerId].roadsBuilt || 0) + 1;
  }

  updateLongestRoadAward(state);
  addLog(state, `${player.name} baut eine Straße${freeFlag ? ' (Straßenbau)' : ''}.`, playerId, 'build');

  if (canFree) {
    state.freeRoadsRemaining -= 1;
    if (state.freeRoadsRemaining <= 0 || getValidRoadEdges(state, playerId).length === 0) {
      state.freeRoadsRemaining = 0;
      state.phase = state.returnPhaseAfterRobber || 'main';
    }
  }

  if (state.phase !== 'special_build') checkVictory(state);
  return { ok: true, kind: 'road', edgeId };
}

export function performBuildSettlement(state, playerId, vertexId) {
  if (state.phase !== 'main' && state.phase !== 'special_build') {
    return { ok: false, reason: 'Jetzt kann keine Siedlung gebaut werden.' };
  }
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (!canBuildSettlementAt(state, playerId, vertexId)) {
    return { ok: false, reason: 'Ungültiger Siedlungsplatz oder zu wenig Rohstoffe.' };
  }

  const player = state.players[playerId];
  payBank(player, state.bank, BUILD_COSTS.settlement);
  _memSpendMap(state, playerId, BUILD_COSTS.settlement);
  if (state.phase === 'main') state.hasBuiltThisTurn = true;
  _memRecordBuild(state, playerId, 'settlement');
  const variant = player.availableSettlementVariants.shift();
  state.settlements.set(vertexId, { playerId, variant, kind: 'settlement' });
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].settlementsBuilt = (state.stats.perPlayer[playerId].settlementsBuilt || 0) + 1;
  }

  // Gegnerische Handelsstraße kann unterbrochen worden sein
  updateLongestRoadAward(state);
  addLog(state, `🏠 ${player.name} baut eine neue Siedlung.`, playerId, 'build');

  if (state.phase !== 'special_build') checkVictory(state);
  return { ok: true, kind: 'settlement', vertexId, variant };
}

export function performUpgradeCity(state, playerId, vertexId) {
  if (state.phase !== 'main' && state.phase !== 'special_build') {
    return { ok: false, reason: 'Jetzt kann keine Stadt gebaut werden.' };
  }
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (!canUpgradeCityAt(state, playerId, vertexId)) {
    return { ok: false, reason: 'Keine eigene Siedlung hier oder zu wenig Rohstoffe.' };
  }

  const player = state.players[playerId];
  const prev = state.settlements.get(vertexId);
  payBank(player, state.bank, BUILD_COSTS.city);
  _memSpendMap(state, playerId, BUILD_COSTS.city);
  if (state.phase === 'main') state.hasBuiltThisTurn = true;
  _memRecordBuild(state, playerId, 'city');

  // Altes Siedlungsdesign geht geordnet zurück in den Spielerpool
  player.availableSettlementVariants.push(prev.variant);
  player.availableSettlementVariants.sort((a, b) => a - b);

  const cityVariant = player.availableCityVariants.shift();
  state.settlements.set(vertexId, { playerId, variant: cityVariant, kind: 'city' });
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].citiesBuilt = (state.stats.perPlayer[playerId].citiesBuilt || 0) + 1;
  }
  addLog(state, `🏰 ${player.name} baut eine Siedlung zur Stadt aus.`, playerId, 'build');

  if (state.phase !== 'special_build') checkVictory(state);
  return { ok: true, kind: 'city', vertexId, variant: cityVariant };
}

export function performBuyDevCard(state, playerId) {
  if (state.phase !== 'main' && state.phase !== 'special_build') {
    return { ok: false, reason: 'Entwicklungskarte jetzt nicht kaufbar.' };
  }
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (state.devDeck.length === 0) return { ok: false, reason: 'Keine Entwicklungskarten mehr im Stapel.' };

  const player = state.players[playerId];
  if (!canAfford(player.resources, BUILD_COSTS.devCard)) {
    return { ok: false, reason: 'Zu wenig Rohstoffe (1 Wolle, 1 Getreide, 1 Erz).' };
  }

  payBank(player, state.bank, BUILD_COSTS.devCard);
  _memSpendMap(state, playerId, BUILD_COSTS.devCard);
  if (state.phase === 'main') state.hasBuiltThisTurn = true;
  _memRecordBuild(state, playerId, 'devCard');
  const type = state.devDeck.pop();
  const card = {
    id: ++state._devCardSeq,
    type,
    boughtTurn: state.turnNumber,
  };
  player.devCards.push(card);
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].devCardsBought += 1;
  }

  addLog(state, `🃏 ${player.name} kauft eine Entwicklungskarte.`, playerId, 'dev');
  if (state.phase !== 'special_build') checkVictory(state);
  return { ok: true, card };
}

export function getPlayableDevCards(state, playerId) {
  if (state.playedDevThisTurn) return [];
  if (state.phase !== 'roll' && state.phase !== 'main') return [];
  if (getTurnOwnerId(state) !== playerId) return [];
  const player = state.players[playerId];
  const blockKnightAfterSeven = !state.allowKnightAfterSeven && state.lastDice?.sum === 7;
  return player.devCards.filter(
    (c) => c.type !== 'vp' && c.boughtTurn < state.turnNumber && !(blockKnightAfterSeven && c.type === 'knight')
  );
}

export function performPlayDevCard(state, playerId, cardId, params = {}) {
  if (state.playedDevThisTurn) return { ok: false, reason: 'Pro Zug maximal 1 Entwicklungskarte ausspielbar.' };
  if (state.phase !== 'roll' && state.phase !== 'main') {
    return { ok: false, reason: 'Entwicklungskarte jetzt nicht ausspielbar.' };
  }
  if (getTurnOwnerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };

  const player = state.players[playerId];
  const idx = player.devCards.findIndex((c) => c.id === cardId);
  if (idx < 0) return { ok: false, reason: 'Karte nicht gefunden.' };
  const card = player.devCards[idx];
  if (card.type === 'vp') return { ok: false, reason: 'Siegpunkt-Karten werden automatisch gewertet.' };
  if (card.boughtTurn >= state.turnNumber) {
    return { ok: false, reason: 'Gerade gekaufte Karten erst ab dem nächsten Zug spielbar.' };
  }
  if (card.type === 'knight' && !state.allowKnightAfterSeven && state.lastDice?.sum === 7) {
    return { ok: false, reason: 'Nach einer gewürfelten 7 kann im selben Zug kein Ritter gespielt werden.' };
  }

  state.playedDevThisTurn = true;
  player.devCards.splice(idx, 1);
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].devCardsPlayed = (state.stats.perPlayer[playerId].devCardsPlayed || 0) + 1;
    if (card.type !== 'knight') {
      state.stats.perPlayer[playerId].progressPlayed = (state.stats.perPlayer[playerId].progressPlayed || 0) + 1;
    }
  }

  if (card.type === 'knight') {
    player.knightsPlayed += 1;
    state.returnPhaseAfterRobber = state.phase;
    state.phase = 'robber_move';
    updateLargestArmyAward(state, playerId);
    addLog(state, `⚔️ ${player.name} spielt Ritter (${player.knightsPlayed})!`, playerId, 'dev');
    checkVictory(state);
    return { ok: true, type: 'knight', needsInput: true };
  }

  if (card.type === 'roadBuilding') {
    if (!state.removePlayedProgressCards) state.devDeck.unshift(card.type);
    const canPlaceCount = Math.min(2, player.availableRoads);
    if (canPlaceCount <= 0 || getValidRoadEdges(state, playerId, { isFree: true }).length === 0) {
      addLog(state, `🛤️ ${player.name} spielt Straßenbau (keine Straßen frei).`, playerId, 'dev');
      return { ok: true, type: 'roadBuilding', needsInput: false };
    }
    state.returnPhaseAfterRobber = state.phase;
    state.freeRoadsRemaining = canPlaceCount;
    state.phase = 'free_roads';
    addLog(state, `🛤️ ${player.name} spielt Straßenbau (${canPlaceCount} kostenlose Straßen).`, playerId, 'dev');
    return { ok: true, type: 'roadBuilding', needsInput: true, count: canPlaceCount };
  }

  if (card.type === 'yearOfPlenty') {
    if (!state.removePlayedProgressCards) state.devDeck.unshift(card.type);
    if (params.resources && params.resources.length === 2) {
      const gained = [];
      const gainedKeys = [];
      for (const r of params.resources) {
        if (takeFromBank(player, state.bank, r, 1) > 0) {
          gained.push(RESOURCE_META[r].label);
          gainedKeys.push(r);
          _memAdd(state, playerId, r, 1);
        }
      }
      if (state.stats?.perPlayer?.[playerId]) {
        state.stats.perPlayer[playerId].devResGained =
          (state.stats.perPlayer[playerId].devResGained || 0) + gainedKeys.length;
        state.stats.perPlayer[playerId].resourcesGained += gainedKeys.length;
      }
      addLog(state, `🌾 ${player.name} spielt Erfindung (+${gained.join(', ') || 'nichts'}).`, playerId, 'dev');
      return { ok: true, type: 'yearOfPlenty', gained, gainedKeys };
    }
    state.returnPhaseAfterRobber = state.phase;
    state.phase = 'year_of_plenty';
    return { ok: true, type: 'yearOfPlenty', needsInput: true };
  }

  if (card.type === 'monopoly') {
    if (!state.removePlayedProgressCards) state.devDeck.unshift(card.type);
    if (params.resource) {
      const res = params.resource;
      let totalTaken = 0;
      const takenByVictim = {};
      for (const pid of state.playerOrder) {
        if (pid === playerId) continue;
        const other = state.players[pid];
        const amt = other.resources[res] || 0;
        if (amt > 0) {
          other.resources[res] = 0;
          player.resources[res] += amt;
          totalTaken += amt;
          takenByVictim[pid] = amt;
          _memSpendMap(state, pid, { [res]: amt });
          _memAdd(state, playerId, res, amt);
          if (state.stats?.perPlayer?.[pid]) {
            state.stats.perPlayer[pid].monoLost = (state.stats.perPlayer[pid].monoLost || 0) + amt;
          }
        }
      }
      if (state.stats?.perPlayer?.[playerId]) {
        state.stats.perPlayer[playerId].devResGained =
          (state.stats.perPlayer[playerId].devResGained || 0) + totalTaken;
        state.stats.perPlayer[playerId].resourcesGained += totalTaken;
      }
      addLog(state, `👑 ${player.name} spielt Monopol auf ${RESOURCE_META[res].label} (+${totalTaken})!`, playerId, 'dev');
      return { ok: true, type: 'monopoly', resource: res, totalTaken, takenByVictim };
    }
    state.returnPhaseAfterRobber = state.phase;
    state.phase = 'monopoly';
    return { ok: true, type: 'monopoly', needsInput: true };
  }

  return { ok: false, reason: 'Unbekannte Karte.' };
}

export function resolveYearOfPlenty(state, playerId, resList) {
  if (state.phase !== 'year_of_plenty' || getTurnOwnerId(state) !== playerId) {
    return { ok: false, reason: 'Erfindung ist nicht aktiv.' };
  }
  const player = state.players[playerId];
  const gained = [];
  const gainedKeys = [];
  for (const r of resList.slice(0, 2)) {
    if (RESOURCES.includes(r) && takeFromBank(player, state.bank, r, 1) > 0) {
      gained.push(RESOURCE_META[r].label);
      gainedKeys.push(r);
      _memAdd(state, playerId, r, 1);
    }
  }
  state.phase = state.returnPhaseAfterRobber || 'main';
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].resourcesGained += gainedKeys.length;
    state.stats.perPlayer[playerId].devResGained =
      (state.stats.perPlayer[playerId].devResGained || 0) + gainedKeys.length;
  }
  addLog(state, `🌾 ${player.name} nutzt Erfindung (+${gained.join(', ') || 'Bank leer'}).`, playerId, 'dev');
  return { ok: true, gained, gainedKeys };
}

export function resolveMonopoly(state, playerId, res) {
  if (state.phase !== 'monopoly' || getTurnOwnerId(state) !== playerId || !RESOURCES.includes(res)) {
    return { ok: false, reason: 'Monopol ist nicht aktiv.' };
  }
  const player = state.players[playerId];
  let totalTaken = 0;
  const takenByVictim = {};
  for (const pid of state.playerOrder) {
    if (pid === playerId) continue;
    const other = state.players[pid];
    const amt = other.resources[res] || 0;
    if (amt > 0) {
      other.resources[res] = 0;
      player.resources[res] += amt;
      totalTaken += amt;
      takenByVictim[pid] = amt;
      _memSpendMap(state, pid, { [res]: amt });
      _memAdd(state, playerId, res, amt);
      if (state.stats?.perPlayer?.[pid]) {
        state.stats.perPlayer[pid].monoLost = (state.stats.perPlayer[pid].monoLost || 0) + amt;
      }
    }
  }
  state.phase = state.returnPhaseAfterRobber || 'main';
  if (state.stats?.perPlayer?.[playerId]) {
    state.stats.perPlayer[playerId].resourcesGained += totalTaken;
    state.stats.perPlayer[playerId].devResGained =
      (state.stats.perPlayer[playerId].devResGained || 0) + totalTaken;
  }
  addLog(state, `👑 ${player.name} nutzt Monopol auf ${RESOURCE_META[res].label} (+${totalTaken})!`, playerId, 'dev');
  return { ok: true, resource: res, totalTaken, takenByVictim };
}

export function performBankTrade(state, playerId, giveRes, getRes, times = 1) {
  if (state.phase !== 'main') return { ok: false, reason: 'Handel nur in der Hauptphase.' };
  if (getActivePlayerId(state) !== playerId) return { ok: false, reason: 'Nicht dein Zug.' };
  if (state.strictTradeBeforeBuild && state.hasBuiltThisTurn) {
    return { ok: false, reason: 'Handel nach dem Bauen nicht mehr möglich.' };
  }
  if (!RESOURCES.includes(giveRes) || !RESOURCES.includes(getRes) || giveRes === getRes) {
    return { ok: false, reason: 'Ungültige Rohstoffe.' };
  }
  const rates = getPlayerTradeRates(state, playerId);
  const cost = rates[giveRes] * times;
  const player = state.players[playerId];
  if (player.resources[giveRes] < cost) {
    return { ok: false, reason: `Benötigt ${cost}× ${RESOURCE_META[giveRes].label}.` };
  }
  if (state.bank[getRes] < times) {
    return { ok: false, reason: `Bank hat nicht genug ${RESOURCE_META[getRes].label}.` };
  }

  player.resources[giveRes] -= cost;
  state.bank[giveRes] += cost;
  state.bank[getRes] -= times;
  player.resources[getRes] += times;
  _memSpendMap(state, playerId, { [giveRes]: cost });
  _memAdd(state, playerId, getRes, times);
  if (state.stats?.perPlayer?.[playerId]) {
    const pst = state.stats.perPlayer[playerId];
    pst.tradeGiven = (pst.tradeGiven || 0) + cost;
    pst.tradeGained = (pst.tradeGained || 0) + times;
    pst.bankTradesCount = (pst.bankTradesCount || 0) + 1;
  }

  addLog(state, `⛵ ${player.name} tauscht ${cost}× ${RESOURCE_META[giveRes].label} → ${times}× ${RESOURCE_META[getRes].label}.`, playerId, 'trade');
  return { ok: true };
}

export function canExecuteBankTradeSelection(state, playerId, offerMap, requestMap) {
  if (!state || state.phase !== 'main' || getTurnOwnerId(state) !== playerId) return false;
  if (state.strictTradeBeforeBuild && state.hasBuiltThisTurn) return false;
  const player = state.players[playerId];
  if (!player) return false;
  const rates = getPlayerTradeRates(state, playerId);

  let credits = 0;
  let reqTotal = 0;
  for (const r of RESOURCES) {
    const give = offerMap?.[r] || 0;
    const get = requestMap?.[r] || 0;
    if (give < 0 || get < 0) return false;
    if (give > 0 && get > 0) return false;
    if (give > 0) {
      if ((player.resources[r] || 0) < give) return false;
      const rate = rates[r] || 4;
      if (give % rate !== 0) return false;
      credits += give / rate;
    }
    if (get > 0) {
      if ((state.bank[r] || 0) < get) return false;
      reqTotal += get;
    }
  }
  return credits > 0 && reqTotal > 0 && credits === reqTotal;
}

export function performBankTradeSelection(state, playerId, offerMap, requestMap) {
  if (!canExecuteBankTradeSelection(state, playerId, offerMap, requestMap)) {
    return { ok: false, reason: 'Auswahl entspricht keinem gültigen Bank-/Hafenkurs.' };
  }
  const player = state.players[playerId];
  const giveParts = [];
  const getParts = [];
  for (const r of RESOURCES) {
    const give = offerMap?.[r] || 0;
    const get = requestMap?.[r] || 0;
    if (give > 0) {
      player.resources[r] -= give;
      state.bank[r] += give;
      giveParts.push(`${give}× ${RESOURCE_META[r].label}`);
    }
    if (get > 0) {
      state.bank[r] -= get;
      player.resources[r] += get;
      getParts.push(`${get}× ${RESOURCE_META[r].label}`);
    }
  }
  _memSpendMap(state, playerId, offerMap);
  _memAddMap(state, playerId, requestMap);
  if (state.stats?.perPlayer?.[playerId]) {
    const pst = state.stats.perPlayer[playerId];
    pst.tradeGiven = (pst.tradeGiven || 0) + totalCards(offerMap);
    pst.tradeGained = (pst.tradeGained || 0) + totalCards(requestMap);
    pst.bankTradesCount = (pst.bankTradesCount || 0) + 1;
  }
  addLog(state, `⛵ ${player.name} tauscht ${giveParts.join(', ')} → ${getParts.join(', ')}.`, playerId, 'trade');
  return { ok: true };
}

export function performPlayerTrade(state, fromId, toId, offerMap, requestMap) {
  if (state.phase !== 'main') return { ok: false, reason: 'Spielerhandel nur in der Hauptphase.' };
  if (getTurnOwnerId(state) !== fromId || fromId === toId) {
    return { ok: false, reason: 'Nur aktiver Spieler kann diesen Handel abschließen.' };
  }
  if (state.strictTradeBeforeBuild && state.hasBuiltThisTurn) {
    return { ok: false, reason: 'Handel nach dem Bauen nicht mehr möglich.' };
  }
  const pFrom = state.players[fromId];
  const pTo = state.players[toId];
  if (!pFrom || !pTo) return { ok: false, reason: 'Ungültiger Handelspartner.' };

  let outSum = 0;
  let inSum = 0;
  for (const r of RESOURCES) {
    const o = offerMap[r] || 0;
    const req = requestMap[r] || 0;
    if (o < 0 || req < 0) return { ok: false, reason: 'Negative Mengen unzulässig.' };
    if (o > 0 && req > 0) return { ok: false, reason: 'Gleicher Rohstoff kann nicht gegen sich selbst getauscht werden.' };
    if (pFrom.resources[r] < o) return { ok: false, reason: `Du hast nicht genug ${RESOURCE_META[r].label}.` };
    if (pTo.resources[r] < req) return { ok: false, reason: `${pTo.name} hat nicht genug ${RESOURCE_META[r].label}.` };
    outSum += o;
    inSum += req;
  }
  if (outSum === 0 || inSum === 0) return { ok: false, reason: 'Beide Seiten müssen mind. 1 Karte anbieten.' };

  for (const r of RESOURCES) {
    const o = offerMap[r] || 0;
    const req = requestMap[r] || 0;
    pFrom.resources[r] += req - o;
    pTo.resources[r] += o - req;
  }
  _memSpendMap(state, fromId, offerMap);
  _memAddMap(state, fromId, requestMap);
  _memSpendMap(state, toId, requestMap);
  _memAddMap(state, toId, offerMap);
  if (state.stats?.perPlayer?.[fromId]) {
    const sf = state.stats.perPlayer[fromId];
    sf.tradeGiven = (sf.tradeGiven || 0) + outSum;
    sf.tradeGained = (sf.tradeGained || 0) + inSum;
    sf.playerTradesCount = (sf.playerTradesCount || 0) + 1;
  }
  if (state.stats?.perPlayer?.[toId]) {
    const stTo = state.stats.perPlayer[toId];
    stTo.tradeGiven = (stTo.tradeGiven || 0) + inSum;
    stTo.tradeGained = (stTo.tradeGained || 0) + outSum;
    stTo.playerTradesCount = (stTo.playerTradesCount || 0) + 1;
  }

  const outDesc = RESOURCES.filter((r) => (offerMap[r] || 0) > 0).map((r) => `${offerMap[r]}× ${RESOURCE_META[r].label}`).join(', ');
  const inDesc = RESOURCES.filter((r) => (requestMap[r] || 0) > 0).map((r) => `${requestMap[r]}× ${RESOURCE_META[r].label}`).join(', ');
  addLog(state, `🤝 Handel: ${pFrom.name} (${outDesc}) ↔ ${pTo.name} (${inDesc}).`, fromId, 'trade');
  return { ok: true };
}

export function canPlayerDoAnySpecialBuild(state, playerId) {
  const player = state.players[playerId];
  if (!player) return false;
  if (canAfford(player.resources, BUILD_COSTS.road) && getValidRoadEdges(state, playerId).length > 0) return true;
  if (canAfford(player.resources, BUILD_COSTS.settlement) && getValidSettlementVertices(state, playerId).length > 0) return true;
  if (canAfford(player.resources, BUILD_COSTS.city) && getValidCityVertices(state, playerId).length > 0) return true;
  if (state.devDeck.length > 0 && canAfford(player.resources, BUILD_COSTS.devCard)) return true;
  return false;
}

export function endTurn(state) {
  if (state.phase === 'gameover') return { ok: false };

  if (state.phase === 'main') {
    if (checkVictory(state)) return { ok: true, gameover: true };

    if (state.useSpecialBuildPhase && state.playerOrder.length >= 5) {
      // Klassische 5–6-Spieler Sonderbauphase: Alle anderen Spieler im Uhrzeigersinn dürfen bauen/kaufen
      const n = state.playerOrder.length;
      const queue = [];
      for (let offset = 1; offset < n; offset++) {
        const pid = state.playerOrder[(state.activePlayerIndex + offset) % n];
        if (canPlayerDoAnySpecialBuild(state, pid)) queue.push(pid);
      }
      if (queue.length > 0) {
        state.specialBuildQueue = queue;
        state.specialBuildIndex = 0;
        state.phase = 'special_build';
        const firstSpecial = getActivePlayer(state);
        addLog(state, `🔨 Sonderbauphase: ${firstSpecial.name} darf bauen.`, firstSpecial.id, 'phase');
        return { ok: true, phase: 'special_build' };
      }
    }
  } else if (state.phase === 'special_build') {
    state.specialBuildIndex += 1;
    while (
      state.specialBuildIndex < state.specialBuildQueue.length &&
      !canPlayerDoAnySpecialBuild(state, state.specialBuildQueue[state.specialBuildIndex])
    ) {
      state.specialBuildIndex += 1;
    }
    if (state.specialBuildIndex < state.specialBuildQueue.length) {
      const nextSpecial = getActivePlayer(state);
      addLog(state, `🔨 Sonderbauphase: ${nextSpecial.name} ist dran.`, nextSpecial.id, 'phase');
      return { ok: true, phase: 'special_build' };
    }
    state.specialBuildQueue = [];
    state.specialBuildIndex = 0;
  } else {
    return { ok: false, reason: 'Zug kann in dieser Phase nicht beendet werden.' };
  }

  // Aktuellen Spielzug im Siegpunkt-Verlauf festhalten, bevor der nächste Zug beginnt
  recordVpHistoryPoint(state);

  // Nächster Hauptzug
  state.activePlayerIndex = (state.activePlayerIndex + 1) % state.playerOrder.length;
  state.turnNumber += 1;
  state.playedDevThisTurn = false;
  state.hasBuiltThisTurn = false;
  state.botTradeAttemptsThisTurn = 0;
  state.lastDice = null;
  state.phase = 'roll';

  const next = getActivePlayer(state);
  addLog(state, `Zug ${state.turnNumber}: ${next.name} ist am Zug.`, next.id, 'phase');
  if (checkVictory(state)) return { ok: true, gameover: true };
  return { ok: true, phase: 'roll' };
}
