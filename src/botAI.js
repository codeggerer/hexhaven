// Adaptive Taktik-, Gedächtnis- und Handels-KI für Hexhaven
// 4 Stufen: 'easy' (Einfach), 'medium' (Mittel), 'hard' (Schwer), 'pro' (Profi)
import {
  RESOURCES,
  BUILD_COSTS,
  canAfford,
  getValidSettlementVertices,
  getValidRoadEdges,
  getValidCityVertices,
  getPlayerTradeRates,
  getRobberTargetsAtHex,
  canPlaceRobberAtHex,
  getPlayableDevCards,
  getPlayerScore,
  computePlayerLongestRoad,
  normalizeBotDifficulty,
  totalCards,
} from './gameEngine.js';

const TOKEN_PIPS = {
  2: 1, 12: 1,
  3: 2, 11: 2,
  4: 3, 10: 3,
  5: 4, 9: 4,
  6: 5, 8: 5,
};

export const BOT_DIFFICULTY_PROFILES = {
  easy: {
    id: 'easy',
    memoryAccuracy: 0.12,
    diceWeight: 0.0,
    robberAccuracy: 0.22,
    tradeProposeChance: 0.0,
    tradeMinScore: 0.15,
    protectLeader: false,
    planDepth: 0,
    smartDiscard: false,
    noise: 4.4,
    saveTolerance: 0.0,
    devInitiative: 0.38,
    secondSettleSynergy: 0.15,
  },
  medium: {
    id: 'medium',
    memoryAccuracy: 0.48,
    diceWeight: 0.3,
    robberAccuracy: 0.65,
    tradeProposeChance: 0.35,
    tradeMinScore: 0.35,
    protectLeader: false,
    planDepth: 1,
    smartDiscard: true,
    noise: 1.45,
    saveTolerance: 0.45,
    devInitiative: 0.74,
    secondSettleSynergy: 0.55,
  },
  hard: {
    id: 'hard',
    memoryAccuracy: 0.86,
    diceWeight: 0.72,
    robberAccuracy: 0.92,
    tradeProposeChance: 0.76,
    tradeMinScore: 0.48,
    protectLeader: true,
    planDepth: 2,
    smartDiscard: true,
    noise: 0.38,
    saveTolerance: 0.85,
    devInitiative: 0.95,
    secondSettleSynergy: 0.9,
  },
  pro: {
    id: 'pro',
    memoryAccuracy: 1.0,
    diceWeight: 1.0,
    robberAccuracy: 1.0,
    tradeProposeChance: 0.92,
    tradeMinScore: 0.58,
    protectLeader: true,
    planDepth: 3,
    smartDiscard: true,
    noise: 0.06,
    saveTolerance: 1.0,
    devInitiative: 1.0,
    secondSettleSynergy: 1.0,
  },
  grandmaster: {
    id: 'grandmaster',
    memoryAccuracy: 1.0,
    diceWeight: 0.0, // Pure theoretical pip probabilities (no gambler's fallacy)
    robberAccuracy: 1.0,
    tradeProposeChance: 1.0,
    tradeMinScore: 0.62,
    protectLeader: true,
    planDepth: 4,
    smartDiscard: true,
    noise: 0.0, // Deterministic argmax
    saveTolerance: 1.0,
    devInitiative: 1.0,
    secondSettleSynergy: 1.0,
    exactWinSearch: true,
    draftLookahead: true,
    velocityThreat: true,
    opponentTradeModel: true,
  },
};

function getProfile(state) {
  const key = normalizeBotDifficulty(state?.botDifficulty);
  return BOT_DIFFICULTY_PROFILES[key] || BOT_DIFFICULTY_PROFILES.medium;
}

function pipValue(token) {
  return TOKEN_PIPS[token] || 0;
}

function jitter(profile, scale = 1) {
  return (Math.random() - 0.5) * 2 * profile.noise * scale;
}

// Effektiver Zahlenwert unter Einbezug real gewürfelter Zahlen (je nach Schwierigkeit)
function effectiveTilePips(state, tile, profile) {
  if (!tile || tile.resource === 'wueste') return 0;
  const blind = !state.tokensRevealed && (state.phase === 'founding_settlement' || state.phase === 'founding_road');
  if (blind) return 3.2;
  const basePips = pipValue(tile.token);
  if (!profile.diceWeight || !state.memory?.rollFreq) return basePips;

  let non7Rolls = 0;
  for (let s = 2; s <= 12; s++) {
    if (s !== 7) non7Rolls += state.memory.rollFreq[s] || 0;
  }
  if (non7Rolls < 10) return basePips;

  const obs = state.memory.rollFreq[tile.token] || 0;
  // Glättung mit theoretischer Erwartung, damit heiß laufende Zahlen real mitgewichtet werden
  const obsPips = ((obs + basePips * 0.5) / (non7Rolls + 15)) * 36;
  const blend = profile.diceWeight * 0.38;
  return basePips * (1 - blend) + obsPips * blend;
}

// Faire Hand-Schätzung eines Gegners aus öffentlichem Kartenzählen + Unsicherheits-Prior
function getEstimatedOpponentHand(state, oppId, profile) {
  const opp = state.players?.[oppId];
  const out = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
  if (!opp) return out;
  const trueCount = totalCards(opp.resources);
  if (trueCount <= 0) return out;

  const tracked = state.memory?.hands?.[oppId];
  const uniformShare = trueCount / RESOURCES.length;
  let trackedSum = 0;
  if (tracked) {
    for (const r of RESOURCES) trackedSum += Math.max(0, tracked[r] || 0);
  }
  const acc = profile.memoryAccuracy;
  for (const r of RESOURCES) {
    const tVal = trackedSum > 0.001 ? (Math.max(0, tracked[r] || 0) / trackedSum) * trueCount : uniformShare;
    out[r] = tVal * acc + uniformShare * (1 - acc);
  }
  return out;
}

// Prüft, ob ein Vertex für Siedlung blockierfrei (Abstandsregel) ist
function isOpenSettlementSpot(state, vertexId) {
  if (state.settlements.has(vertexId)) return false;
  const v = state.modeData.vertices[vertexId];
  if (!v) return false;
  return v.adjacentVertexIds.every((av) => !state.settlements.has(av));
}

function getPotentialCitySpots(state, playerId) {
  const player = state.players[playerId];
  if (!player || player.availableCityVariants.length <= 0) return [];
  const res = [];
  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId === playerId && st.kind === 'settlement') res.push(vid);
  }
  return res;
}

function getPotentialSettlementSpots(state, playerId) {
  const player = state.players[playerId];
  if (!player || player.availableSettlementVariants.length <= 0) return [];
  const connected = new Set();
  for (const [eid, rd] of state.roads.entries()) {
    if (rd.playerId !== playerId) continue;
    const e = state.modeData.edges[eid];
    if (!e) continue;
    connected.add(e.u);
    connected.add(e.v);
  }
  const res = [];
  for (const vid of connected) {
    if (isOpenSettlementSpot(state, vid)) res.push(vid);
  }
  return res;
}

// Berechnet strategisches Gesamtprofil passend zur konkreten Karte, Position, Häfen & Gegnern
function buildStrategyContext(state, playerId, profile) {
  const player = state.players[playerId];
  const myPips = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
  const boardPips = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
  const ownedRes = new Set();
  const harbors = new Set();

  for (const tile of state.boardConfig.tiles) {
    if (!tile.resource || tile.resource === 'wueste') continue;
    boardPips[tile.resource] += effectiveTilePips(state, tile, profile);
  }

  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId !== playerId) continue;
    const v = state.modeData.vertices[vid];
    if (!v) continue;
    if (v.harbor) harbors.add(v.harbor);
    const mult = st.kind === 'city' ? 2 : 1;
    for (const hid of v.hexIds) {
      const tile = state.tileByHex.get(hid);
      if (!tile || tile.resource === 'wueste') continue;
      ownedRes.add(tile.resource);
      myPips[tile.resource] += effectiveTilePips(state, tile, profile) * mult;
    }
  }

  // Dynamische Rohstoff-Knappheit auf diesem Spielbrett + eigener Produktionsmangel
  const maxBoardPip = Math.max(1, ...Object.values(boardPips));
  const resWeight = {};
  for (const r of RESOURCES) {
    const scarcity = 0.85 + 0.45 * (1 - boardPips[r] / maxBoardPip);
    const ownNeedBoost = myPips[r] <= 0.5 ? 1.45 : myPips[r] < 4 ? 1.15 : 0.92;
    const harborBoost = harbors.has(r) && myPips[r] >= 4 ? 1.18 : 1.0;
    resWeight[r] = scarcity * ownNeedBoost * harborBoost;
  }

  // Gegner-Bedrohungsscore (Siegpunkte, Städte, Ritter, Handelsstraße)
  const myVp = getPlayerScore(state, playerId, true);
  const threats = {};
  let maxOppVp = 0;
  let leaderId = null;
  for (const oppId of state.playerOrder) {
    if (oppId === playerId) continue;
    const opp = state.players[oppId];
    const oppVp = getPlayerScore(state, oppId, false);
    if (oppVp > maxOppVp) {
      maxOppVp = oppVp;
      leaderId = oppId;
    }
    const proximity = Math.max(0, oppVp - (state.winVp - 4));
    let threat = oppVp * 1.15 + proximity * 3.8 + (opp.knightsPlayed || 0) * 0.45 + (opp.roadLength || 0) * 0.25;
    if (state.longestRoadPlayerId === oppId) threat += 1.8;
    if (state.largestArmyPlayerId === oppId) threat += 1.8;
    if (!opp.isBot && (profile.id === 'pro' || profile.id === 'grandmaster')) threat += 1.2;
    if (profile.velocityThreat) {
      let oppTotalPips = 0;
      const oppResPips = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
      for (const [vid, st] of state.settlements.entries()) {
        if (st.playerId !== oppId) continue;
        const v = state.modeData.vertices[vid];
        if (!v) continue;
        const mult = st.kind === 'city' ? 2 : 1;
        for (const hid of v.hexIds) {
          const tile = state.tileByHex.get(hid);
          if (!tile || tile.resource === 'wueste') continue;
          const p = effectiveTilePips(state, tile, profile) * mult;
          oppTotalPips += p;
          oppResPips[tile.resource] += p;
        }
      }
      const owsEngine = Math.min(oppResPips.erz, oppResPips.weizen, oppResPips.schaf);
      const wbEngine = Math.min(oppResPips.holz, oppResPips.lehm);
      const hiddenDevThreat = (opp.devCards?.length || 0) * 0.55;
      threat += oppTotalPips * 0.14 + owsEngine * 0.35 + wbEngine * 0.2 + hiddenDevThreat;
    }
    threats[oppId] = threat;
  }

  // BFS-Expansionsplanung über Kanten bis planDepth
  const expansionPlans = findExpansionPlans(state, playerId, profile.planDepth, resWeight, profile);

  // Spielstil-Gewichte aus eigener Lage ableiten (statt starrer Liste)
  const oreWheatPower = myPips.erz + myPips.weizen;
  const woodBrickPower = myPips.holz + myPips.lehm;
  const citySpots = getValidCityVertices(state, playerId);
  const settleSpots = getValidSettlementVertices(state, playerId);
  const potCitySpots = getPotentialCitySpots(state, playerId);
  const potSettleSpots = getPotentialSettlementSpots(state, playerId);
  const roadSpots = getValidRoadEdges(state, playerId, { isFree: true });

  const bestExpandScore = expansionPlans[0]?.score || 0;
  const cityWeight =
    (potCitySpots.length > 0 ? 1.0 : 0.2) *
    (1.0 + Math.min(0.6, oreWheatPower / 18) + (myVp >= state.winVp - 3 ? 0.35 : 0));
  const expandWeight =
    (potSettleSpots.length > 0 || bestExpandScore > 0 ? 1.0 : 0.3) *
    (1.0 + Math.min(0.55, woodBrickPower / 16) + (expansionPlans.some((p) => p.contested) ? 0.35 : 0));
  const devWeight =
    0.72 +
    Math.min(0.55, (myPips.erz + myPips.weizen + myPips.schaf) / 22) +
    (state.largestArmyPlayerId !== playerId && (player.knightsPlayed || 0) >= 1 ? 0.32 : 0) +
    (myVp >= state.winVp - 3 ? 0.35 : 0);

  const roadRaceClose =
    player.availableRoads > 0 &&
    roadSpots.length > 0 &&
    ((player.roadLength || 0) >= Math.max(3, (state.longestRoadLength || 0) - 1) ||
      (state.longestRoadPlayerId === playerId &&
        state.playerOrder.some((id) => id !== playerId && (state.players[id].roadLength || 0) >= (state.longestRoadLength || 0) - 1)));

  // Top-Bauziele & fehlende Ressourcen ermitteln (unabhängig von aktueller Kaufkraft -> für Räuber, Abwurf & Handel!)
  const goalTargets = rankBuildTargets(state, playerId, {
    citySpots: potCitySpots,
    settleSpots: potSettleSpots,
    expansionPlans,
    cityWeight,
    expandWeight,
    devWeight,
    roadRaceClose,
    resWeight,
    profile,
  });

  const neededWeights = { holz: 0.35, lehm: 0.35, schaf: 0.35, weizen: 0.35, erz: 0.35 };
  const primaryMissing = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
  if (goalTargets[0]) {
    for (const [r, reqAmt] of Object.entries(goalTargets[0].cost)) {
      const miss = Math.max(0, reqAmt - (player.resources[r] || 0));
      if (miss > 0) {
        primaryMissing[r] = miss;
        neededWeights[r] += miss * 2.1;
      }
    }
  }
  if (goalTargets[1]) {
    for (const [r, reqAmt] of Object.entries(goalTargets[1].cost)) {
      const miss = Math.max(0, reqAmt - (player.resources[r] || 0));
      if (miss > 0) neededWeights[r] += miss * 0.9;
    }
  }

  return {
    player,
    profile,
    myVp,
    myPips,
    boardPips,
    ownedRes,
    harbors,
    resWeight,
    threats,
    maxOppVp,
    leaderId,
    citySpots,
    settleSpots,
    roadSpots,
    expansionPlans,
    cityWeight,
    expandWeight,
    devWeight,
    roadRaceClose,
    goalTargets,
    neededWeights,
    primaryMissing,
  };
}

function rankBuildTargets(state, playerId, info) {
  const hand = state.players[playerId].resources;
  const targets = [];

  if (info.citySpots.length > 0 && state.players[playerId].availableCityVariants.length > 0) {
    const missCount = missingCount(hand, BUILD_COSTS.city);
    targets.push({
      kind: 'city',
      cost: BUILD_COSTS.city,
      missCount,
      value: (15.5 * info.cityWeight) / (1 + missCount * 0.65),
    });
  }
  if (state.players[playerId].availableSettlementVariants.length > 0 && (info.settleSpots.length > 0 || info.expansionPlans.length > 0)) {
    const missCount = missingCount(hand, BUILD_COSTS.settlement) + (info.settleSpots.length > 0 ? 0 : info.expansionPlans[0]?.dist || 1);
    targets.push({
      kind: 'settlement',
      cost: BUILD_COSTS.settlement,
      missCount,
      value: (14.5 * info.expandWeight) / (1 + missCount * 0.6),
    });
  }
  if (state.devDeck.length > 0) {
    const missCount = missingCount(hand, BUILD_COSTS.devCard);
    targets.push({
      kind: 'devCard',
      cost: BUILD_COSTS.devCard,
      missCount,
      value: (8.5 * info.devWeight) / (1 + missCount * 0.65),
    });
  }
  if (info.roadRaceClose || info.expansionPlans.some((p) => p.dist >= 1)) {
    const missCount = missingCount(hand, BUILD_COSTS.road);
    targets.push({
      kind: 'road',
      cost: BUILD_COSTS.road,
      missCount,
      value: ((info.roadRaceClose ? 11.5 : 7.0) * info.expandWeight) / (1 + missCount * 0.7),
    });
  }

  targets.sort((a, b) => b.value - a.value);
  return targets;
}

function missingCount(hand, cost) {
  let m = 0;
  for (const [r, amt] of Object.entries(cost)) {
    m += Math.max(0, amt - (hand[r] || 0));
  }
  return m;
}

// Sucht mit BFS offene Siedlungsplätze bis maxDepth Straßen weit + prüft ob Gegner denselben Platz bedrohen
function findExpansionPlans(state, playerId, maxDepth, resWeight, profile) {
  if (maxDepth <= 0) return [];
  const startVerts = new Set();
  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId === playerId) startVerts.add(vid);
  }
  for (const [eid, rd] of state.roads.entries()) {
    if (rd.playerId !== playerId) continue;
    const e = state.modeData.edges[eid];
    if (!e) continue;
    const occU = state.settlements.get(e.u);
    const occV = state.settlements.get(e.v);
    if (!occU || occU.playerId === playerId) startVerts.add(e.u);
    if (!occV || occV.playerId === playerId) startVerts.add(e.v);
  }

  const dist = new Map();
  const firstEdge = new Map();
  const queue = [];
  for (const v of startVerts) {
    dist.set(v, 0);
    firstEdge.set(v, null);
    queue.push(v);
  }

  const plans = [];
  let qi = 0;
  while (qi < queue.length) {
    const v = queue[qi++];
    const d = dist.get(v);
    if (d > 0 && isOpenSettlementSpot(state, v)) {
      const s = scoreVertexInternal(state, playerId, v, resWeight, profile);
      // Prüfe ob ein Gegner eine eigene Straße/Siedlung in <= 2 Kanten Entfernung zu v hat
      let contested = false;
      const vObj = state.modeData.vertices[v];
      for (const eid of vObj.edgeIds) {
        const e = state.modeData.edges[eid];
        const r = state.roads.get(eid);
        if (r && r.playerId !== playerId) contested = true;
        const other = e.u === v ? e.v : e.u;
        const oV = state.modeData.vertices[other];
        for (const eid2 of oV.edgeIds) {
          const r2 = state.roads.get(eid2);
          if (r2 && r2.playerId !== playerId) contested = true;
        }
      }
      plans.push({
        vertexId: v,
        firstEdgeId: firstEdge.get(v),
        dist: d,
        score: s + (contested ? 2.5 : 0) - d * 2.2,
        rawScore: s,
        contested,
      });
    }
    if (d >= maxDepth) continue;
    const vObj = state.modeData.vertices[v];
    for (const eid of vObj.edgeIds) {
      if (state.roads.has(eid)) continue;
      const e = state.modeData.edges[eid];
      const nxt = e.u === v ? e.v : e.u;
      const occ = state.settlements.get(nxt);
      if (occ && occ.playerId !== playerId) continue;
      if (!dist.has(nxt)) {
        dist.set(nxt, d + 1);
        firstEdge.set(nxt, d === 0 ? eid : firstEdge.get(v));
        queue.push(nxt);
      }
    }
  }

  plans.sort((a, b) => b.score - a.score);
  return plans;
}

function scoreVertexInternal(state, playerId, vertexId, resWeight, profile) {
  const v = state.modeData.vertices[vertexId];
  if (!v) return -999;

  const ownedRes = new Set();
  const ownedTokens = new Set();
  let existingOrePips = 0;
  let existingWheatPips = 0;
  let existingWoodBrickPips = 0;
  for (const [vid, st] of state.settlements.entries()) {
    if (st.playerId !== playerId) continue;
    const sv = state.modeData.vertices[vid];
    const mult = st.kind === 'city' ? 2 : 1;
    for (const hid of sv.hexIds) {
      const tile = state.tileByHex.get(hid);
      if (tile && tile.resource !== 'wueste') {
        ownedRes.add(tile.resource);
        if (tile.token) ownedTokens.add(tile.token);
        const ep = effectiveTilePips(state, tile, profile) * mult;
        if (tile.resource === 'erz') existingOrePips += ep;
        if (tile.resource === 'weizen') existingWheatPips += ep;
        if (tile.resource === 'holz' || tile.resource === 'lehm') existingWoodBrickPips += ep;
      }
    }
  }

  let score = 0;
  const localRes = new Set();
  let orePips = 0;
  let wheatPips = 0;
  let woodBrickPips = 0;

  for (const hid of v.hexIds) {
    const tile = state.tileByHex.get(hid);
    if (!tile || tile.resource === 'wueste') continue;
    const pips = effectiveTilePips(state, tile, profile);
    const w = resWeight ? resWeight[tile.resource] || 1 : 1;
    score += pips * 2.2 * w;
    if (tile.resource === 'erz') orePips += pips;
    if (tile.resource === 'weizen') wheatPips += pips;
    if (tile.resource === 'holz' || tile.resource === 'lehm') woodBrickPips += pips;

    if (!localRes.has(tile.resource)) {
      score += 1.8;
      localRes.add(tile.resource);
    }
    if (!ownedRes.has(tile.resource)) {
      score += 1.7 + profile.secondSettleSynergy * 1.4;
    }
    // Zahlenvielfalt in Schwer/Profi belohnen, damit nicht alles auf einer Zahl hängt
    if (state.tokensRevealed && tile.token && !ownedTokens.has(tile.token)) {
      score += profile.secondSettleSynergy * 0.7;
    }
  }

  // Starke Kombi-Synergien (Erz+Weizen oder Holz+Lehm auf einem Spot oder komplementär zur 1. Siedlung)
  const completesOreWheat =
    (orePips > 0 && (wheatPips > 0 || existingWheatPips > 0)) ||
    (wheatPips > 0 && existingOrePips > 0);
  if (completesOreWheat) score += profile.secondSettleSynergy * 1.8;
  if (woodBrickPips > 0 && woodBrickPips + existingWoodBrickPips >= 6) {
    score += profile.secondSettleSynergy * 1.2;
  }

  if (v.harbor === '3:1') score += 2.7;
  else if (v.harbor) {
    score += localRes.has(v.harbor) || ownedRes.has(v.harbor) ? 4.2 : 1.3;
  }
  return score;
}

// Öffentliche Score-Funktion (kompatibel mit gameController.js & externen Aufrufen)
export function scoreVertexForBot(state, playerId, vertexId) {
  const profile = getProfile(state);
  return scoreVertexInternal(state, playerId, vertexId, null, profile);
}

// --- Gründung ----------------------------------------------------------------

export function chooseBotFoundingSettlement(state, playerId) {
  const profile = getProfile(state);
  const candidates = getValidSettlementVertices(state, playerId);
  if (candidates.length === 0) return null;

  const isSecondPick = Array.from(state.settlements.values()).some((s) => s.playerId === playerId);
  const boardPips = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
  for (const tile of state.boardConfig.tiles) {
    if (tile.resource && tile.resource !== 'wueste') {
      boardPips[tile.resource] += effectiveTilePips(state, tile, profile);
    }
  }
  const maxBP = Math.max(1, ...Object.values(boardPips));
  const resWeight = {};
  for (const r of RESOURCES) resWeight[r] = 0.85 + 0.45 * (1 - boardPips[r] / maxBP);

  // Grandmaster: Snake-Draft Lookahead + 2-Siedlungs-Synergie (OWS / WB Engine, Zahlenvielfalt, Häfen)
  if (profile.draftLookahead) {
    const scorePair = (v1Id, v2Id) => {
      const v1 = state.modeData.vertices[v1Id];
      const v2 = state.modeData.vertices[v2Id];
      if (!v1 || !v2) return -Infinity;

      const resPips = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
      const tokens = new Set();
      const harbors = new Set();
      let totalWeightedPips = 0;
      let startCards = 0;

      for (const [idx, v] of [v1, v2].entries()) {
        if (v.harbor) harbors.add(v.harbor);
        for (const hid of v.hexIds) {
          const tile = state.tileByHex.get(hid);
          if (!tile || tile.resource === 'wueste') continue;
          const p = effectiveTilePips(state, tile, profile);
          resPips[tile.resource] += p;
          totalWeightedPips += p * (resWeight[tile.resource] || 1);
          if (tile.token) tokens.add(tile.token);
          if (idx === 1) startCards += 1;
        }
      }

      const distinctRes = RESOURCES.filter((r) => resPips[r] > 0).length;
      const diversityBonus =
        distinctRes >= 5 ? 7.5 : distinctRes === 4 ? 5.2 : distinctRes === 3 ? 2.4 : -2.5;
      const tokenDiversityBonus = tokens.size * 0.95;

      // Zwei Haupt-Archetypen: OWS (Stadt/Entwicklung) & WB (Expansion/Straße)
      const owsScore = Math.min(resPips.erz, resPips.weizen) * 0.85 + Math.min(resPips.erz, resPips.weizen, resPips.schaf) * 0.9;
      const wbScore = Math.min(resPips.holz, resPips.lehm) * 0.9;
      const archetypeBonus = Math.max(owsScore, wbScore) + 0.35 * Math.min(owsScore, wbScore);
      const wheatBonus = resPips.weizen > 0 ? 1.4 : -2.2;

      let harborBonus = 0;
      for (const h of harbors) {
        if (h === '3:1') harborBonus += 2.8;
        else harborBonus += resPips[h] >= 4 ? 5.2 + resPips[h] * 0.35 : resPips[h] > 0 ? 2.4 : 0.8;
      }

      const openNeighbors =
        v1.adjacentVertexIds.filter((av) => !state.settlements.has(av)).length +
        v2.adjacentVertexIds.filter((av) => !state.settlements.has(av)).length;

      return (
        totalWeightedPips * 1.15 +
        diversityBonus +
        tokenDiversityBonus +
        archetypeBonus +
        wheatBonus +
        harborBonus +
        startCards * 1.1 +
        openNeighbors * 0.35
      );
    };

    if (isSecondPick) {
      let firstVid = null;
      for (const [vid, st] of state.settlements.entries()) {
        if (st.playerId === playerId) {
          firstVid = vid;
          break;
        }
      }
      if (firstVid != null) {
        let bestVid = candidates[0];
        let bestScore = -Infinity;
        for (const vid of candidates) {
          const s = scorePair(firstVid, vid);
          if (s > bestScore) {
            bestScore = s;
            bestVid = vid;
          }
        }
        return bestVid;
      }
    } else {
      const baseScored = candidates
        .map((vid) => ({ vid, s: scoreVertexInternal(state, playerId, vid, resWeight, profile) }))
        .sort((a, b) => b.s - a.s);

      const order = state.founding?.order || [];
      const curIdx = state.founding?.index ?? 0;
      let oppPicksBetween = 0;
      for (let i = curIdx + 1; i < order.length; i++) {
        if (order[i] === playerId) break;
        oppPicksBetween++;
      }

      const topK = baseScored.slice(0, 10);
      let bestVid = topK[0].vid;
      let bestPairScore = -Infinity;

      for (const cand of topK) {
        const blocked = new Set();
        const blockVertex = (vId) => {
          blocked.add(vId);
          const vObj = state.modeData.vertices[vId];
          if (vObj) {
            for (const av of vObj.adjacentVertexIds) blocked.add(av);
          }
        };
        for (const vid of state.settlements.keys()) blockVertex(vid);
        blockVertex(cand.vid);

        // Simuliere gegnerische Picks im Snake-Draft bis zu unserem 2. Zug
        for (let step = 0; step < oppPicksBetween; step++) {
          let oppPick = null;
          for (const b of baseScored) {
            if (!blocked.has(b.vid)) {
              oppPick = b.vid;
              break;
            }
          }
          if (oppPick == null) break;
          blockVertex(oppPick);
        }

        // Finde besten verbleibenden 2. Platz passend zu cand.vid
        let bestSecondScore = cand.s;
        for (const b of baseScored) {
          if (blocked.has(b.vid)) continue;
          const ps = scorePair(cand.vid, b.vid);
          if (ps > bestSecondScore) bestSecondScore = ps;
        }
        if (bestSecondScore > bestPairScore) {
          bestPairScore = bestSecondScore;
          bestVid = cand.vid;
        }
      }
      return bestVid;
    }
  }

  const scored = candidates.map((vid) => {
    let s = scoreVertexInternal(state, playerId, vid, resWeight, profile);
    const v = state.modeData.vertices[vid];
    // Bei 2. Gründung: Startkarten auf der Hand + Ausbau-Freiraum mitdenken!
    if (isSecondPick && profile.secondSettleSynergy > 0.3) {
      let startCardsBonus = 0;
      for (const hid of v.hexIds) {
        const tile = state.tileByHex.get(hid);
        if (tile && tile.resource !== 'wueste') startCardsBonus += 1.05;
      }
      const openNeighbors = v.adjacentVertexIds.filter((av) => !state.settlements.has(av)).length;
      s += (startCardsBonus + openNeighbors * 0.5) * profile.secondSettleSynergy;
    }
    s += jitter(profile, 1.3);
    return { vid, s };
  });

  scored.sort((a, b) => b.s - a.s);
  return scored[0].vid;
}

export function chooseBotFoundingRoad(state, playerId) {
  const profile = getProfile(state);
  const candidates = getValidRoadEdges(state, playerId);
  if (candidates.length === 0) return null;
  if (profile.noise >= 4.0) {
    // Leicht: oft einfache Standardwahl oder zufällige Richtung
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  let bestEdge = candidates[0];
  let bestScore = -999;
  for (const eid of candidates) {
    const e = state.modeData.edges[eid];
    const targetVid = e.u === state.founding.pendingVertexId ? e.v : e.u;
    const v = state.modeData.vertices[targetVid];
    const harborBonus = v?.harbor ? 2.2 : 0;
    let bestSpot = 0;
    for (const adjVid of v.adjacentVertexIds) {
      if (isOpenSettlementSpot(state, adjVid)) {
        bestSpot = Math.max(bestSpot, scoreVertexInternal(state, playerId, adjVid, null, profile));
      }
      // 2. Sprung prüfen bei Schwer/Profi
      if (profile.planDepth >= 2) {
        const av = state.modeData.vertices[adjVid];
        for (const a2 of av.adjacentVertexIds) {
          if (isOpenSettlementSpot(state, a2)) {
            bestSpot = Math.max(bestSpot, scoreVertexInternal(state, playerId, a2, null, profile) * 0.65);
          }
        }
      }
    }
    const s = harborBonus + bestSpot + jitter(profile, 0.8);
    if (s > bestScore) {
      bestScore = s;
      bestEdge = eid;
    }
  }
  return bestEdge;
}

// --- Karten abwerfen bei der 7 ----------------------------------------------

export function chooseBotDiscard(state, playerId, required) {
  const profile = getProfile(state);
  const hand = state.players[playerId].resources;
  const plan = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };

  if (!profile.smartDiscard) {
    // Leicht: wirft naiv nur die häufigste Ressource ab
    for (let k = 0; k < required; k++) {
      let pickRes = RESOURCES[0];
      let maxAvail = -1;
      for (const r of RESOURCES) {
        const rem = (hand[r] || 0) - plan[r];
        if (rem > maxAvail) {
          maxAvail = rem;
          pickRes = r;
        }
      }
      if (maxAvail > 0) plan[pickRes] += 1;
    }
    return plan;
  }

  // Mittel/Schwer/Profi: schütze die besten Bau-Kombinationen (Stadt / Siedlung / DevCard)
  const ctx = buildStrategyContext(state, playerId, profile);
  const topCost = ctx.goalTargets[0]?.cost || BUILD_COSTS.city;
  const secondCost = ctx.goalTargets[1]?.cost || BUILD_COSTS.settlement;

  const scoreRemaining = (remHand) => {
    let sc = 0;
    for (const r of RESOURCES) sc += (remHand[r] || 0) * (ctx.resWeight[r] || 1) * 0.9;
    // Starke Belohnung für erhaltene Teile des Hauptziels & Zweitziels
    let miss1 = 0;
    for (const [r, amt] of Object.entries(topCost)) {
      const kept = Math.min(remHand[r] || 0, amt);
      sc += kept * 2.4;
      miss1 += Math.max(0, amt - kept);
    }
    if (miss1 === 0) sc += 7.5;
    else if (miss1 === 1) sc += 3.0;

    let miss2 = 0;
    for (const [r, amt] of Object.entries(secondCost)) {
      const kept = Math.min(remHand[r] || 0, amt);
      sc += kept * 1.1;
      miss2 += Math.max(0, amt - kept);
    }
    if (miss2 === 0) sc += 3.2;

    // Zu hohe Stapel einer einzigen Ressource etwas abwerten (Vielfalt bewahren)
    for (const r of RESOURCES) {
      if ((remHand[r] || 0) >= 4) sc -= (remHand[r] - 3) * 0.9;
    }
    return sc;
  };

  const rem = { ...hand };
  for (let k = 0; k < required; k++) {
    let bestDrop = null;
    let bestAfter = -Infinity;
    for (const r of RESOURCES) {
      if ((rem[r] || 0) <= 0) continue;
      rem[r] -= 1;
      const sc = scoreRemaining(rem);
      rem[r] += 1;
      if (sc > bestAfter) {
        bestAfter = sc;
        bestDrop = r;
      }
    }
    if (!bestDrop) break;
    rem[bestDrop] -= 1;
    plan[bestDrop] += 1;
  }
  return plan;
}

// --- Räuber & Diebstahl mit Kartenzählen -----------------------------------

function computeTargetStealMatch(oppEstHand, oppTotal, ctx) {
  if (oppTotal <= 0) return { expectedNeeded: 0, ratioBonus: 0 };
  let expectedNeeded = 0;
  let weightedNeeded = 0;
  for (const r of RESOURCES) {
    const pCount = Math.max(0, oppEstHand[r] || 0);
    const primNeed = ctx.primaryMissing[r] || 0;
    if (primNeed > 0) {
      expectedNeeded += Math.min(pCount, primNeed);
    }
    weightedNeeded += pCount * (ctx.neededWeights[r] || 0.35);
  }
  // Ratio: z. B. Gegner hat geschätzt 3 von 5 Karten, die der Bot konkret braucht
  const ratio = expectedNeeded / oppTotal;
  const ratioBonus = expectedNeeded * 2.3 + (ratio >= 0.5 ? ratio * 5.0 : 0) + weightedNeeded * 0.45;
  return { expectedNeeded, ratioBonus };
}

export function chooseBotRobberHex(state, playerId) {
  const profile = getProfile(state);
  const ctx = buildStrategyContext(state, playerId, profile);
  let bestHex = null;
  let bestScore = -Infinity;

  const estHands = {};
  for (const pid of state.playerOrder) {
    if (pid !== playerId) estHands[pid] = getEstimatedOpponentHand(state, pid, profile);
  }

  const maxBoardPip = Math.max(1, ...Object.values(ctx.boardPips));
  for (const tile of state.boardConfig.tiles) {
    if (!canPlaceRobberAtHex(state, playerId, tile.hexId)) continue;
    let enemyBlockWeight = 0;
    let selfPenalty = 0;
    let bestStealBonus = 0;
    const pips = effectiveTilePips(state, tile, profile);
    const touchedOpps = new Set();

    // Knappe Ressourcen sowie Erz/Weizen beim Blockieren höher gewichten
    let resFactor = 1.0;
    if (tile.resource && tile.resource !== 'wueste') {
      const scarcity = 0.85 + 0.4 * (1 - (ctx.boardPips[tile.resource] || 0) / maxBoardPip);
      const strategic = tile.resource === 'erz' || tile.resource === 'weizen' ? 1.15 : 1.0;
      resFactor = 1 + (scarcity * strategic - 1) * profile.robberAccuracy;
    }

    for (const v of state.modeData.vertices) {
      if (!v.hexIds.includes(tile.hexId)) continue;
      const st = state.settlements.get(v.id);
      if (!st) continue;
      const mult = st.kind === 'city' ? 2 : 1;
      if (st.playerId === playerId) {
        selfPenalty += mult * (pips + 5);
      } else {
        touchedOpps.add(st.playerId);
        const threat = ctx.threats[st.playerId] || 1;
        const leaderBoost = st.playerId === ctx.leaderId ? 1.45 : 1.0;
        const blockScore = mult * (pips + 1.4) * resFactor * (0.85 + threat * 0.14 * profile.robberAccuracy) * leaderBoost;
        enemyBlockWeight += blockScore;
      }
    }

    for (const oppId of touchedOpps) {
      const opp = state.players[oppId];
      const oppCards = totalCards(opp.resources);
      if (oppCards <= 0) continue;
      if (state.friendlyRobber && getPlayerScore(state, oppId, false) < 3) continue;
      const match = computeTargetStealMatch(estHands[oppId], oppCards, ctx);
      const leaderBonus = (ctx.threats[oppId] || 0) * 0.55;
      const candBonus = (match.ratioBonus + leaderBonus) * profile.robberAccuracy + 1.8;
      if (candBonus > bestStealBonus) bestStealBonus = candBonus;
    }

    let s = enemyBlockWeight + bestStealBonus - selfPenalty * (2.6 + profile.robberAccuracy);
    if (profile.robberAccuracy < 0.4) {
      s += (Math.random() - 0.5) * 18;
    } else {
      s += jitter(profile, 0.7);
    }

    if (s > bestScore) {
      bestScore = s;
      bestHex = tile.hexId;
    }
  }

  return bestHex ?? state.boardConfig.tiles.find((t) => t.hexId !== state.robberHexId)?.hexId ?? 0;
}

export function chooseBotStealVictim(state, playerId, targets) {
  if (!targets || targets.length === 0) return null;
  const profile = getProfile(state);
  const ctx = buildStrategyContext(state, playerId, profile);

  if (profile.robberAccuracy < 0.35 && Math.random() < 0.55) {
    return targets[Math.floor(Math.random() * targets.length)];
  }

  return targets
    .slice()
    .sort((a, b) => {
      const ca = totalCards(state.players[a].resources);
      const cb = totalCards(state.players[b].resources);
      const ma = computeTargetStealMatch(getEstimatedOpponentHand(state, a, profile), ca, ctx);
      const mb = computeTargetStealMatch(getEstimatedOpponentHand(state, b, profile), cb, ctx);
      const scoreA = ma.ratioBonus * profile.robberAccuracy + (ctx.threats[a] || 0) * 1.4 + getPlayerScore(state, a, false) * 1.1;
      const scoreB = mb.ratioBonus * profile.robberAccuracy + (ctx.threats[b] || 0) * 1.4 + getPlayerScore(state, b, false) * 1.1;
      return scoreB - scoreA;
    })[0];
}

// --- Straßenbau-Zielwahl (auch für kostenlose Straßenbau-Karten) ------------

export function chooseBotFreeRoadEdge(state, playerId) {
  const validEdges = getValidRoadEdges(state, playerId, { isFree: true });
  if (validEdges.length === 0) return null;
  const profile = getProfile(state);
  const ctx = buildStrategyContext(state, playerId, profile);
  return validEdges
    .map((eid) => ({ eid, s: scoreRoadEdge(state, playerId, eid, ctx) + jitter(profile, 0.6) }))
    .sort((a, b) => b.s - a.s)[0].eid;
}

function simulatedRoadLengthWithEdge(state, playerId, eid) {
  if (state.roads.has(eid)) return computePlayerLongestRoad(state, playerId);
  state.roads.set(eid, { playerId });
  try {
    return computePlayerLongestRoad(state, playerId);
  } finally {
    state.roads.delete(eid);
  }
}

function scoreRoadEdge(state, playerId, eid, ctx) {
  const e = state.modeData.edges[eid];
  if (!e) return -999;
  let s = 0;

  // 1. Fortschritt in Richtung geplanter Siedlungsplätze
  const matchPlan = ctx.expansionPlans.find((p) => p.firstEdgeId === eid);
  if (matchPlan) {
    s += Math.max(2, matchPlan.score * (matchPlan.dist === 1 ? 0.58 : 0.36));
    if (matchPlan.contested) s += 3.2;
  }

  // 2. Direkte Nachbarknoten & nächste Siedlungspotenziale bewerten
  for (const vid of [e.u, e.v]) {
    if (isOpenSettlementSpot(state, vid)) {
      s += scoreVertexInternal(state, playerId, vid, ctx.resWeight, ctx.profile) * 0.42;
    } else {
      const v = state.modeData.vertices[vid];
      for (const av of v?.adjacentVertexIds || []) {
        if (isOpenSettlementSpot(state, av)) {
          s += scoreVertexInternal(state, playerId, av, ctx.resWeight, ctx.profile) * 0.16;
        }
      }
      if (v?.harbor) s += 1.4;
    }
    // Eigenen Straßenzug verlängern / Segmente verbinden
    const ownConns = (state.modeData.vertices[vid]?.edgeIds || []).filter(
      (id) => id !== eid && state.roads.get(id)?.playerId === playerId
    ).length;
    if (ownConns === 1) s += 1.6;
    else if (ownConns >= 2) s += 0.4; // Verzweigung bringt für Handelsstraße weniger als Kette
  }

  // 3. Echte Kettenverlängerung & Längste Handelsstraße-Swing
  if (ctx.roadRaceClose || ctx.profile.planDepth >= 1) {
    const baseLen = ctx.player.roadLength || 0;
    const newLen = simulatedRoadLengthWithEdge(state, playerId, eid);
    const gain = newLen - baseLen;
    if (gain > 0) {
      s += gain * 2.4;
      if (ctx.roadRaceClose) {
        s += 5.5;
        if (
          state.longestRoadPlayerId !== playerId &&
          newLen >= Math.max(5, (state.longestRoadLength || 0) + 1)
        ) {
          s += ctx.myVp + 2 >= state.winVp ? 12.0 : 8.0;
        }
      }
    }
  }
  return s;
}

// --- Handkarten-Nutzwert & Handelsentscheidungen ---------------------------

function evaluateHandUtility(hand, ctx) {
  let u = 0;
  for (const r of RESOURCES) {
    u += (hand[r] || 0) * (ctx.resWeight[r] || 1) * 1.1;
  }
  // Prüfe wie nah die Hand an den Top-Bauzielen liegt
  for (const target of ctx.goalTargets.slice(0, 2)) {
    const miss = missingCount(hand, target.cost);
    if (miss === 0) u += target.value * 0.55;
    else if (miss === 1) u += target.value * 0.25;
  }
  return u;
}

function chooseNeededResources(state, playerId, ctx, count = 2) {
  const hand = state.players[playerId].resources;
  const picks = [];
  const temp = { ...hand };
  const topGoals = ctx.goalTargets.length > 0 ? ctx.goalTargets : [{ cost: BUILD_COSTS.city }, { cost: BUILD_COSTS.settlement }];

  for (const g of topGoals) {
    for (const [r, amt] of Object.entries(g.cost)) {
      while (picks.length < count && (temp[r] || 0) < amt && (state.bank[r] || 0) > picks.filter((x) => x === r).length) {
        picks.push(r);
        temp[r] = (temp[r] || 0) + 1;
      }
    }
    if (picks.length >= count) break;
  }

  while (picks.length < count) {
    const fallback = RESOURCES.slice()
      .filter((r) => (state.bank[r] || 0) > picks.filter((x) => x === r).length)
      .sort((a, b) => (ctx.neededWeights[b] || 0) - (ctx.neededWeights[a] || 0))[0];
    picks.push(fallback || 'erz');
  }
  return picks.slice(0, count);
}

function chooseBestMonopolyTarget(state, playerId, ctx, profile) {
  let best = 'erz';
  let bestScore = -1;
  let bestEstAmt = 0;
  for (const r of RESOURCES) {
    let estAmt = 0;
    for (const oppId of state.playerOrder) {
      if (oppId === playerId) continue;
      const est = getEstimatedOpponentHand(state, oppId, profile);
      estAmt += est[r] || 0;
    }
    const sc = estAmt * (0.9 + (ctx.neededWeights[r] || 0.3) * 0.45);
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
      bestEstAmt = estAmt;
    }
  }
  return { resource: best, estAmt: bestEstAmt };
}

// Erstellt einen gezielten aktiven Handelsvorschlag, wenn der Bot damit konkret vorankommt
// --- Opponent-Aware Trade Modeling (Grandmaster, fair / public info only) ---

function buildOpponentTradeView(state, oppId, profile) {
  const opp = state.players[oppId];
  if (!opp) return null;
  const estHand = getEstimatedOpponentHand(state, oppId, profile);
  const estState = Object.create(state);
  estState.players = { ...state.players, [oppId]: { ...opp, resources: estHand } };
  const liteProfile = { ...profile, planDepth: Math.min(2, profile.planDepth || 2), velocityThreat: false };
  const oppCtx = buildStrategyContext(estState, oppId, liteProfile);
  return { estHand, oppCtx };
}

function estimateOpponentTradeDelta(state, oppId, giveToOpp, takeFromOpp, oppView) {
  if (!oppView) return { delta: 0, unlocksBuild: false, unlocksVpBuild: false };
  const { estHand, oppCtx } = oppView;
  const afterEst = {};
  for (const r of RESOURCES) {
    afterEst[r] = Math.max(0, (estHand[r] || 0) + (giveToOpp[r] || 0) - (takeFromOpp[r] || 0));
  }
  let delta = evaluateHandUtility(afterEst, oppCtx) - evaluateHandUtility(estHand, oppCtx);
  let unlocksBuild = false;
  let unlocksVpBuild = false;
  const softCanAfford = (h, cost) =>
    Object.entries(cost).every(([r, amt]) => (h[r] || 0) >= amt - 0.15);

  for (const g of oppCtx.goalTargets.slice(0, 2)) {
    if (!softCanAfford(estHand, g.cost) && softCanAfford(afterEst, g.cost)) {
      delta += 2.2;
      unlocksBuild = true;
      if (g.kind === 'city' || g.kind === 'settlement') unlocksVpBuild = true;
      break;
    }
  }
  return { delta, unlocksBuild, unlocksVpBuild };
}

function findGrandmasterTradeProposal(state, playerId, ctx, profile) {
  const hand = state.players[playerId].resources;
  const total = totalCards(hand);
  if (total < 1) return null;

  const candidateGoals = ctx.goalTargets.filter(
    (g) => g.missCount === 1 || (g.missCount === 2 && (g.kind === 'city' || g.kind === 'settlement'))
  );
  if (candidateGoals.length === 0) return null;

  const wantSet = new Set();
  for (const g of candidateGoals.slice(0, 2)) {
    for (const [r, amt] of Object.entries(g.cost)) {
      if ((hand[r] || 0) < amt) wantSet.add(r);
    }
  }
  if (wantSet.size === 0) return null;

  const oppViews = new Map();
  for (const oppId of state.playerOrder) {
    if (oppId === playerId) continue;
    const opp = state.players[oppId];
    if (!opp || totalCards(opp.resources) <= 0) continue;
    const oppVp = getPlayerScore(state, oppId, false);
    if (oppVp >= state.winVp - 2) continue; // Leader freeze-out
    const view = buildOpponentTradeView(state, oppId, profile);
    if (view) oppViews.set(oppId, { view, oppVp });
  }
  if (oppViews.size === 0) return null;

  const ownRates = getPlayerTradeRates(state, playerId);
  let bestProposal = null;
  let bestNetScore = -Infinity;

  for (const wantRes of wantSet) {
    const primaryGoal = candidateGoals.find((g) => (g.cost[wantRes] || 0) > (hand[wantRes] || 0));
    if (!primaryGoal) continue;

    const surplusResList = RESOURCES.filter((r) => {
      if (r === wantRes) return false;
      const reserve = primaryGoal.cost[r] || 0;
      return (hand[r] || 0) - reserve >= 1;
    });
    if (surplusResList.length === 0) continue;

    for (const giveRes of surplusResList) {
      const excessCount = (hand[giveRes] || 0) - (primaryGoal.cost[giveRes] || 0);
      const amounts = [1];
      if (
        (ownRates[giveRes] || 4) > 2 &&
        excessCount >= 2 &&
        (primaryGoal.kind === 'city' || primaryGoal.kind === 'settlement') &&
        ctx.myVp >= state.winVp - 3
      ) {
        amounts.push(2);
      }

      for (const giveAmt of amounts) {
        const offer = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0, [giveRes]: giveAmt };
        const request = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0, [wantRes]: 1 };

        const afterMyHand = { ...hand, [giveRes]: (hand[giveRes] || 0) - giveAmt, [wantRes]: (hand[wantRes] || 0) + 1 };
        let myDelta = evaluateHandUtility(afterMyHand, ctx) - evaluateHandUtility(hand, ctx);
        const myUnlocksGoal = !canAfford(hand, primaryGoal.cost) && canAfford(afterMyHand, primaryGoal.cost);
        if (myUnlocksGoal) myDelta += primaryGoal.value * 0.35;
        if (myDelta <= 0.35) continue;

        for (const [oppId, { view, oppVp }] of oppViews.entries()) {
          const probHas = view.estHand[wantRes] || 0;
          if (probHas < 0.35) continue;

          const oppEval = estimateOpponentTradeDelta(state, oppId, offer, request, view);
          // Opponent must plausibly want the trade enough to accept
          if (oppEval.delta < 0.15) continue;
          // Never hand a dangerous opponent a City/Settlement unless we win immediately
          if (oppEval.unlocksVpBuild && oppVp >= state.winVp - 3 && ctx.myVp < state.winVp - 1) continue;

          const threatFactor = 0.45 + Math.max(0, oppVp - 4) * 0.12 + (ctx.threats[oppId] || 0) * 0.025;
          const acceptProb = Math.min(1.0, 0.35 + probHas * 0.45 + Math.min(0.35, oppEval.delta * 0.12));
          const netScore = (myDelta - oppEval.delta * threatFactor) * acceptProb - (giveAmt - 1) * 1.1;

          if (netScore > 0.5 && netScore > bestNetScore) {
            bestNetScore = netScore;
            bestProposal = {
              type: 'proposeTrade',
              offer,
              request,
              recipientId: oppId,
              utilityScore: Math.max(1.0, primaryGoal.value * 0.42 + netScore * 0.45 - giveAmt * 1.2),
            };
          }
        }
      }
    }
  }

  return bestProposal;
}

function findBotTradeProposal(state, playerId, ctx, profile) {
  if (state.phase !== 'main' || (state.botTradeAttemptsThisTurn || 0) >= 1) return null;
  if (profile.opponentTradeModel) {
    return findGrandmasterTradeProposal(state, playerId, ctx, profile);
  }
  const hand = state.players[playerId].resources;
  const total = totalCards(hand);
  if (total < 1) return null;

  // Suche das Top-Bauziel, bei dem 1 (oder bei Schwer/Profi 2) Karte fehlt
  let bestGoal = ctx.goalTargets.find((g) => g.missCount === 1);
  if (!bestGoal && profile.memoryAccuracy >= 0.75) {
    bestGoal = ctx.goalTargets.find(
      (g) => g.missCount === 2 && (g.kind === 'city' || g.kind === 'settlement')
    );
  }
  if (!bestGoal) return null;

  const wantRes = Object.entries(bestGoal.cost).find(([r, amt]) => (hand[r] || 0) < amt)?.[0];
  if (!wantRes) return null;

  // Prüfe welche eigenen Karten für dieses Ziel verzichtbar sind
  const surplusList = RESOURCES.filter((r) => {
    if (r === wantRes) return false;
    const reserve = bestGoal.cost[r] || 0;
    return (hand[r] || 0) - reserve >= 1;
  }).sort((a, b) => {
    const excessA = (hand[a] || 0) - (bestGoal.cost[a] || 0);
    const excessB = (hand[b] || 0) - (bestGoal.cost[b] || 0);
    return excessB - excessA || (ctx.neededWeights[a] || 0) - (ctx.neededWeights[b] || 0);
  });

  if (surplusList.length === 0) return null;

  // Finde geeignete Handelspartner (bevorzuge Nicht-Führende mit vermuteter Zielkarte)
  const validRecipients = [];
  for (const oppId of state.playerOrder) {
    if (oppId === playerId) continue;
    const opp = state.players[oppId];
    if (totalCards(opp.resources) <= 0) continue;
    const oppVp = getPlayerScore(state, oppId, false);
    if (profile.protectLeader && oppVp >= state.winVp - 1) continue;
    const est = getEstimatedOpponentHand(state, oppId, profile);
    const probHas = est[wantRes] || 0;
    if (probHas >= (profile.memoryAccuracy >= 0.75 ? 0.35 : 0.08)) {
      validRecipients.push({ oppId, oppVp, probHas, isBot: opp.isBot });
    }
  }
  if (validRecipients.length === 0) return null;

  const giveRes = surplusList[0];
  const offer = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0, [giveRes]: 1 };
  const request = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0, [wantRes]: 1 };

  // In Schwer/Profi bei dringender Stadt/Siedlung/Siegpunkt und hohem Überschuss auch 2:1 anbieten
  const ownRate = getPlayerTradeRates(state, playerId)[giveRes] || 4;
  const excessCount = (hand[giveRes] || 0) - (bestGoal.cost[giveRes] || 0);
  if (
    profile.memoryAccuracy >= 0.75 &&
    ownRate > 2 &&
    excessCount >= 2 &&
    (bestGoal.kind === 'city' || bestGoal.kind === 'settlement') &&
    ctx.myVp >= state.winVp - 3
  ) {
    offer[giveRes] = 2;
  }

  // Wenn ein gefährlicher Leader existiert, nicht an 'ALL' senden, sondern gezielt an den aussichtsreichsten Nicht-Leader
  const leaderDanger = profile.protectLeader && ctx.maxOppVp >= state.winVp - 2;
  let recipientId = 'ALL';
  if (leaderDanger) {
    validRecipients.sort((a, b) => b.probHas - a.probHas);
    recipientId = validRecipients[0].oppId;
  }

  const netBonus = bestGoal.value * 0.45 - offer[giveRes] * 1.4;
  return {
    type: 'proposeTrade',
    offer,
    request,
    recipientId,
    utilityScore: netBonus,
  };
}

// --- Exact Win-This-Turn Solver (Grandmaster) -------------------------------

function findImmediateWinAction(state, playerId, ctx, isSpecial) {
  const winVp = state.winVp || 10;
  const startVp = ctx.myVp;
  if (startVp >= winVp || startVp < winVp - 4) return null;

  const player = state.players[playerId];
  const rates = getPlayerTradeRates(state, playerId);
  const playable = isSpecial ? [] : getPlayableDevCards(state, playerId);
  const knightCard = playable.find((c) => c.type === 'knight') || null;
  const yopCard = playable.find((c) => c.type === 'yearOfPlenty') || null;
  const rbCard = playable.find((c) => c.type === 'roadBuilding') || null;

  const currentArmyCount = state.largestArmyPlayerId
    ? state.players[state.largestArmyPlayerId]?.knightsPlayed || 0
    : 0;
  const canWinArmyWithKnight =
    Boolean(knightCard) &&
    state.largestArmyPlayerId !== playerId &&
    (player.knightsPlayed || 0) + 1 >= 3 &&
    (player.knightsPlayed || 0) + 1 > currentArmyCount;

  // Prüfe, ob eine einzelne Straße (oder Road Building) sofort Longest Road (+2 VP) bringt
  let roadWinEdge = null;
  if (state.longestRoadPlayerId !== playerId && player.availableRoads > 0) {
    const targetLen = Math.max(5, (state.longestRoadLength || 0) + 1);
    const roadCandidates = getValidRoadEdges(state, playerId, { isFree: true });
    for (const eid of roadCandidates) {
      const simRoads = new Map(state.roads);
      simRoads.set(eid, { playerId });
      const newLen = computePlayerLongestRoad({ ...state, roads: simRoads }, playerId);
      if (newLen >= targetLen) {
        roadWinEdge = eid;
        break;
      }
    }
  }

  let rbWinsRoad = false;
  if (rbCard && state.longestRoadPlayerId !== playerId && player.availableRoads >= 1) {
    if (roadWinEdge != null) {
      rbWinsRoad = true;
    } else if (player.availableRoads >= 2) {
      const targetLen = Math.max(5, (state.longestRoadLength || 0) + 1);
      const firstEdges = getValidRoadEdges(state, playerId, { isFree: true }).slice(0, 8);
      outer: for (const e1 of firstEdges) {
        const simRoads1 = new Map(state.roads);
        simRoads1.set(e1, { playerId });
        const simState1 = { ...state, roads: simRoads1 };
        const secondEdges = getValidRoadEdges(simState1, playerId, { isFree: true }).slice(0, 8);
        for (const e2 of secondEdges) {
          const simRoads2 = new Map(simRoads1);
          simRoads2.set(e2, { playerId });
          if (computePlayerLongestRoad({ ...state, roads: simRoads2 }, playerId) >= targetLen) {
            rbWinsRoad = true;
            break outer;
          }
        }
      }
    }
  }

  const subCost = (hand, cost) => {
    const next = { ...hand };
    for (const [r, amt] of Object.entries(cost)) next[r] = (next[r] || 0) - amt;
    return next;
  };
  const addBank = (bank, cost) => {
    const next = { ...bank };
    for (const [r, amt] of Object.entries(cost)) next[r] = (next[r] || 0) + amt;
    return next;
  };

  let visited = 0;
  const MAX_NODES = 180;

  function dfs(sim, depth) {
    if (sim.vp >= winVp) return [];
    if (depth <= 0 || visited >= MAX_NODES) return null;
    visited++;

    // 1. Ritter für Größte Rittermacht (+2 VP)
    if (!sim.playedDev && !sim.hasArmy && canWinArmyWithKnight) {
      const res = dfs({ ...sim, vp: sim.vp + 2, playedDev: true, hasArmy: true }, depth - 1);
      if (res) return [{ type: 'playDev', cardId: knightCard.id }, ...res];
    }

    // 2. Stadt bauen (+1 VP)
    if (sim.citiesLeft > 0 && sim.citySpots.length > 0 && canAfford(sim.hand, BUILD_COSTS.city)) {
      const vid = sim.citySpots[0];
      const res = dfs(
        {
          ...sim,
          hand: subCost(sim.hand, BUILD_COSTS.city),
          bank: addBank(sim.bank, BUILD_COSTS.city),
          vp: sim.vp + 1,
          citiesLeft: sim.citiesLeft - 1,
          citySpots: sim.citySpots.slice(1),
          hasBuilt: true,
        },
        depth - 1
      );
      if (res) return [{ type: 'buildCity', vertexId: vid }, ...res];
    }

    // 3. Siedlung bauen (+1 VP)
    if (sim.settlesLeft > 0 && sim.settleSpots.length > 0 && canAfford(sim.hand, BUILD_COSTS.settlement)) {
      const vid = sim.settleSpots[0];
      const res = dfs(
        {
          ...sim,
          hand: subCost(sim.hand, BUILD_COSTS.settlement),
          bank: addBank(sim.bank, BUILD_COSTS.settlement),
          vp: sim.vp + 1,
          settlesLeft: sim.settlesLeft - 1,
          settleSpots: sim.settleSpots.slice(1),
          hasBuilt: true,
        },
        depth - 1
      );
      if (res) return [{ type: 'buildSettlement', vertexId: vid }, ...res];
    }

    // 4. Straßenbau-Karte für Längste Handelsstraße (+2 VP)
    if (!sim.playedDev && !sim.hasRoad && rbWinsRoad) {
      const res = dfs({ ...sim, vp: sim.vp + 2, playedDev: true, hasRoad: true }, depth - 1);
      if (res) return [{ type: 'playDev', cardId: rbCard.id }, ...res];
    }

    // 5. Einzelne Straße für Längste Handelsstraße (+2 VP)
    if (!sim.hasRoad && roadWinEdge != null && sim.roadsLeft > 0 && canAfford(sim.hand, BUILD_COSTS.road)) {
      const res = dfs(
        {
          ...sim,
          hand: subCost(sim.hand, BUILD_COSTS.road),
          bank: addBank(sim.bank, BUILD_COSTS.road),
          vp: sim.vp + 2,
          roadsLeft: sim.roadsLeft - 1,
          hasRoad: true,
          hasBuilt: true,
        },
        depth - 1
      );
      if (res) return [{ type: 'buildRoad', edgeId: roadWinEdge }, ...res];
    }

    // 6. Erfindung (Year of Plenty): 2 fehlende Rohstoffe für Stadt/Siedlung/Straße holen
    if (!sim.playedDev && yopCard) {
      const goalCosts = [];
      if (sim.citiesLeft > 0 && sim.citySpots.length > 0) goalCosts.push(BUILD_COSTS.city);
      if (sim.settlesLeft > 0 && sim.settleSpots.length > 0) goalCosts.push(BUILD_COSTS.settlement);
      if (!sim.hasRoad && roadWinEdge != null && sim.roadsLeft > 0) goalCosts.push(BUILD_COSTS.road);

      const triedPairs = new Set();
      for (const cost of goalCosts) {
        const missing = [];
        for (const [r, amt] of Object.entries(cost)) {
          const diff = Math.max(0, amt - (sim.hand[r] || 0));
          for (let i = 0; i < diff; i++) missing.push(r);
        }
        if (missing.length === 0 || missing.length > 2) continue;
        const r1 = missing[0];
        const r2 = missing[1] || r1;
        const pairKey = [r1, r2].sort().join(',');
        if (triedPairs.has(pairKey)) continue;
        triedPairs.add(pairKey);

        const needSame = r1 === r2 ? 2 : 1;
        if ((sim.bank[r1] || 0) < needSame || (r1 !== r2 && (sim.bank[r2] || 0) < 1)) continue;

        const nextHand = { ...sim.hand, [r1]: (sim.hand[r1] || 0) + 1 };
        nextHand[r2] = (nextHand[r2] || 0) + 1;
        const nextBank = { ...sim.bank, [r1]: (sim.bank[r1] || 0) - 1 };
        nextBank[r2] = (nextBank[r2] || 0) - 1;

        const res = dfs({ ...sim, hand: nextHand, bank: nextBank, playedDev: true }, depth - 1);
        if (res) return [{ type: 'playDev', cardId: yopCard.id, params: { resources: [r1, r2] } }, ...res];
      }
    }

    // 7. Bank-/Hafenhandel für fehlende Rohstoffe eines Siegziels
    if (depth >= 2 && !isSpecial && !(state.strictTradeBeforeBuild && sim.hasBuilt)) {
      const wantedSet = new Set();
      if (sim.citiesLeft > 0 && sim.citySpots.length > 0) {
        for (const [r, amt] of Object.entries(BUILD_COSTS.city)) {
          if ((sim.hand[r] || 0) < amt) wantedSet.add(r);
        }
      }
      if (sim.settlesLeft > 0 && sim.settleSpots.length > 0) {
        for (const [r, amt] of Object.entries(BUILD_COSTS.settlement)) {
          if ((sim.hand[r] || 0) < amt) wantedSet.add(r);
        }
      }
      if (!sim.hasRoad && roadWinEdge != null && sim.roadsLeft > 0) {
        for (const [r, amt] of Object.entries(BUILD_COSTS.road)) {
          if ((sim.hand[r] || 0) < amt) wantedSet.add(r);
        }
      }

      for (const getRes of wantedSet) {
        if ((sim.bank[getRes] || 0) < 1) continue;
        for (const giveRes of RESOURCES) {
          if (giveRes === getRes) continue;
          const rate = rates[giveRes] || 4;
          if ((sim.hand[giveRes] || 0) < rate) continue;
          const nextHand = {
            ...sim.hand,
            [giveRes]: (sim.hand[giveRes] || 0) - rate,
            [getRes]: (sim.hand[getRes] || 0) + 1,
          };
          const nextBank = {
            ...sim.bank,
            [giveRes]: (sim.bank[giveRes] || 0) + rate,
            [getRes]: (sim.bank[getRes] || 0) - 1,
          };
          const res = dfs({ ...sim, hand: nextHand, bank: nextBank }, depth - 1);
          if (res) return [{ type: 'bankTrade', giveRes, getRes }, ...res];
        }
      }
    }

    return null;
  }

  const seq = dfs(
    {
      hand: { ...player.resources },
      bank: { ...state.bank },
      vp: startVp,
      citiesLeft: player.availableCityVariants.length,
      settlesLeft: player.availableSettlementVariants.length,
      roadsLeft: player.availableRoads,
      citySpots: [...ctx.citySpots],
      settleSpots: [...ctx.settleSpots],
      playedDev: Boolean(state.playedDevThisTurn),
      hasArmy: state.largestArmyPlayerId === playerId,
      hasRoad: state.longestRoadPlayerId === playerId,
      hasBuilt: Boolean(state.hasBuiltThisTurn),
    },
    4
  );

  return seq && seq.length > 0 ? seq[0] : null;
}

// --- Hauptentscheidung (Utility-Bewertung statt starrer if-else-Liste) -----

export function decideBotNextAction(state, playerId) {
  const player = state.players[playerId];
  const profile = getProfile(state);
  const ctx = buildStrategyContext(state, playerId, profile);
  const isSpecial = state.phase === 'special_build';

  // Feste Zugreihenfolge bei Bots: zuerst würfeln, erst danach ggf. Ritter/Entwicklungskarten spielen
  if (state.phase === 'roll') {
    return { type: 'roll' };
  }

  if (state.phase !== 'main' && state.phase !== 'special_build') {
    return { type: 'endTurn' };
  }

  // Grandmaster: Prüfe zuerst, ob ein exakter Sieg in diesem Zug möglich ist
  if (profile.exactWinSearch) {
    const winAction = findImmediateWinAction(state, playerId, ctx, isSpecial);
    if (winAction) return winAction;
  }

  const hand = player.resources;
  const handTotal = totalCards(hand);
  const candidates = [];

  // A. Passiv-Option: Zug beenden / Ressourcen für höherwertiges Ziel sparen
  const imminentGoal = ctx.goalTargets.find((g) => g.missCount === 1);
  const discardRisk = handTotal >= state.discardLimit ? (handTotal - state.discardLimit + 1) * 3.8 : 0;
  let saveScore = -discardRisk;
  if (imminentGoal && handTotal < state.discardLimit && !isSpecial) {
    saveScore += imminentGoal.value * 0.42 * profile.saveTolerance;
  }
  candidates.push({ action: { type: 'endTurn' }, score: saveScore });

  // B. Entwicklungskarten spielen (nur Hauptphase, nicht Sonderbauphase)
  if (!isSpecial) {
    const playable = getPlayableDevCards(state, playerId);

    const knight = playable.find((c) => c.type === 'knight');
    if (knight) {
      const anyVictimHasCards = state.playerOrder.some(
        (id) => id !== playerId && totalCards(state.players[id].resources) > 0
      );
      const winsArmyNow =
        state.largestArmyPlayerId !== playerId &&
        (player.knightsPlayed || 0) + 1 >= Math.max(3, (state.largestArmyCount || 0) + (state.largestArmyPlayerId ? 1 : 0));
      let kScore = (5.5 + (anyVictimHasCards ? 3.5 : 0) + (ctx.maxOppVp >= state.winVp - 2 ? 4.5 : 0)) * profile.devInitiative;
      if (winsArmyNow) kScore += 18 + (ctx.myVp + 2 >= state.winVp ? 40 : 0);
      if (kScore > 1.5) {
        candidates.push({ action: { type: 'playDev', cardId: knight.id }, score: kScore });
      }
    }

    const roadCard = playable.find((c) => c.type === 'roadBuilding');
    if (roadCard && player.availableRoads >= 1 && ctx.roadSpots.length > 0) {
      let rbScore = 10.5 * ctx.expandWeight * profile.devInitiative;
      const twoRoadsStealsLongest =
        state.longestRoadPlayerId !== playerId &&
        player.availableRoads >= 2 &&
        (player.roadLength || 0) + 2 >= Math.max(5, (state.longestRoadLength || 0) + 1);
      if (ctx.roadRaceClose || twoRoadsStealsLongest) rbScore += 11.0;
      if (twoRoadsStealsLongest && ctx.myVp + 2 >= state.winVp) rbScore += 65;
      if (ctx.expansionPlans.some((p) => p.dist <= 2)) rbScore += 5.0;
      candidates.push({ action: { type: 'playDev', cardId: roadCard.id }, score: rbScore });
    }

    const plenty = playable.find((c) => c.type === 'yearOfPlenty');
    if (plenty) {
      const need = chooseNeededResources(state, playerId, ctx, 2);
      const afterHand = { ...hand };
      for (const r of need) afterHand[r] = (afterHand[r] || 0) + 1;
      const gainDelta = evaluateHandUtility(afterHand, ctx) - evaluateHandUtility(hand, ctx);
      candidates.push({
        action: { type: 'playDev', cardId: plenty.id, params: { resources: need } },
        score: (8.5 + gainDelta) * profile.devInitiative,
      });
    }

    const mono = playable.find((c) => c.type === 'monopoly');
    if (mono) {
      const bestMono = chooseBestMonopolyTarget(state, playerId, ctx, profile);
      const minThreshold = profile.memoryAccuracy >= 0.75 ? 1.8 : 0.8;
      if (bestMono.estAmt >= minThreshold) {
        candidates.push({
          action: { type: 'playDev', cardId: mono.id, params: { resource: bestMono.resource } },
          score: (6.0 + bestMono.estAmt * 3.4) * profile.devInitiative,
        });
      }
    }
  }

  // C. Stadt ausbauen
  if (ctx.citySpots.length > 0 && canAfford(hand, BUILD_COSTS.city)) {
    let bestVid = ctx.citySpots[0];
    let bestVScore = -Infinity;
    for (const vid of ctx.citySpots) {
      const v = state.modeData.vertices[vid];
      let vs = 0;
      for (const hid of v.hexIds) {
        const tile = state.tileByHex.get(hid);
        if (tile && tile.resource !== 'wueste') {
          vs += effectiveTilePips(state, tile, profile) * (ctx.resWeight[tile.resource] || 1);
        }
      }
      if (vs > bestVScore) {
        bestVScore = vs;
        bestVid = vid;
      }
    }
    const winNow = ctx.myVp + 1 >= state.winVp ? 65 : 0;
    const score = 18.5 * ctx.cityWeight + bestVScore * 0.85 + winNow;
    candidates.push({ action: { type: 'buildCity', vertexId: bestVid }, score });
  }

  // D. Siedlung bauen
  if (ctx.settleSpots.length > 0 && canAfford(hand, BUILD_COSTS.settlement)) {
    let bestVid = ctx.settleSpots[0];
    let bestVScore = -Infinity;
    for (const vid of ctx.settleSpots) {
      const vs = scoreVertexInternal(state, playerId, vid, ctx.resWeight, profile);
      if (vs > bestVScore) {
        bestVScore = vs;
        bestVid = vid;
      }
    }
    const winNow = ctx.myVp + 1 >= state.winVp ? 65 : 0;
    const score = 17.5 * ctx.expandWeight + bestVScore * 0.72 + winNow;
    candidates.push({ action: { type: 'buildSettlement', vertexId: bestVid }, score });
  }

  // E. Straße bauen (gegen opportunistische Kosten abgewogen!)
  const normalRoadSpots = getValidRoadEdges(state, playerId);
  if (normalRoadSpots.length > 0 && canAfford(hand, BUILD_COSTS.road)) {
    let bestEid = normalRoadSpots[0];
    let bestRScore = -Infinity;
    for (const eid of normalRoadSpots) {
      const rs = scoreRoadEdge(state, playerId, eid, ctx);
      if (rs > bestRScore) {
        bestRScore = rs;
        bestEid = eid;
      }
    }
    // Wenn der Bot eigentlich sofort auf eine nahende Siedlung/Stadt sparen sollte, unproduktive Straßen bremsen
    const stealsLongestRoad =
      ctx.roadRaceClose &&
      state.longestRoadPlayerId !== playerId &&
      (player.roadLength || 0) + 1 >= Math.max(5, (state.longestRoadLength || 0) + 1);
    const winNow = stealsLongestRoad && ctx.myVp + 2 >= state.winVp ? 65 : 0;
    const penaltyIfSaving = imminentGoal && imminentGoal.kind !== 'road' && handTotal < state.discardLimit ? 4.2 * profile.saveTolerance : 0;
    const score = 4.0 + bestRScore - penaltyIfSaving + winNow + (handTotal >= state.discardLimit ? 3.5 : 0);
    candidates.push({ action: { type: 'buildRoad', edgeId: bestEid }, score });
  }

  // F. Entwicklungskarte kaufen
  if (state.devDeck.length > 0 && canAfford(hand, BUILD_COSTS.devCard)) {
    // Schütze Weizen/Erz falls eine konkrete Stadt oder Siedlung direkt vor der Tür steht (Schwer/Profi)
    const blocksSettle =
      imminentGoal &&
      (imminentGoal.kind === 'settlement' || imminentGoal.kind === 'city') &&
      handTotal < state.discardLimit;
    const oppCost = blocksSettle ? 4.8 * profile.saveTolerance : 0;
    const canBuildVpNow =
      (ctx.citySpots.length > 0 && canAfford(hand, BUILD_COSTS.city)) ||
      (ctx.settleSpots.length > 0 && canAfford(hand, BUILD_COSTS.settlement));
    const desperationVp = ctx.myVp >= state.winVp - 1 && !canBuildVpNow ? 14.0 : 0;
    const score = 11.2 * ctx.devWeight - oppCost + desperationVp + (handTotal >= state.discardLimit ? 3.0 : 0);
    candidates.push({ action: { type: 'buyDevCard' }, score });
  }

  // G. Bank-/Hafenhandel (nur Hauptphase, und nur wenn Handeln noch erlaubt ist)
  if (!isSpecial && !(state.strictTradeBeforeBuild && state.hasBuiltThisTurn)) {
    const bankAct = chooseBestBankTradeAction(state, playerId, ctx, profile);
    if (bankAct) {
      candidates.push({
        action: { type: 'bankTrade', giveRes: bankAct.giveRes, getRes: bankAct.getRes },
        score: bankAct.utilityScore,
      });
    }

    // H. Aktives Handelsangebot an Mitspieler (Mittel/Schwer/Profi)
    if (profile.tradeProposeChance > 0 && Math.random() < profile.tradeProposeChance) {
      const prop = findBotTradeProposal(state, playerId, ctx, profile);
      if (prop) {
        candidates.push({
          action: { type: 'proposeTrade', offer: prop.offer, request: prop.request, recipientId: prop.recipientId },
          score: prop.utilityScore,
        });
      }
    }
  }

  // Wähle besten Zug mit schwierigkeitsabhängiger Variation
  let best = candidates[0];
  let bestVal = -Infinity;
  for (const c of candidates) {
    const noisy = c.score + jitter(profile, 1.0);
    if (noisy > bestVal) {
      bestVal = noisy;
      best = c;
    }
  }

  return best?.action || { type: 'endTurn' };
}

function chooseBestBankTradeAction(state, playerId, ctx, profile) {
  const hand = state.players[playerId].resources;
  const rates = getPlayerTradeRates(state, playerId);
  const handTotal = totalCards(hand);
  let bestTrade = null;
  let bestScore = -Infinity;

  // Prüfe konkrete Bauziele (erst City/Settlement/Dev, dann Road)
  for (const goal of ctx.goalTargets) {
    const missing = [];
    for (const [r, amt] of Object.entries(goal.cost)) {
      const diff = amt - (hand[r] || 0);
      if (diff > 0) missing.push({ res: r, diff });
    }
    const allowTwoStep =
      profile.planDepth >= 2 &&
      (goal.kind === 'city' || goal.kind === 'settlement') &&
      missing.length >= 1 &&
      missing.reduce((acc, m) => acc + m.diff, 0) === 2;
    if ((missing.length === 1 && missing[0].diff === 1) || allowTwoStep) {
      const getRes = missing[0].res;
      if (state.bank[getRes] >= 1) {
        const isTwoStep = missing.length > 1 || missing[0].diff === 2;
        for (const giveRes of RESOURCES) {
          if (giveRes === getRes) continue;
          const rate = rates[giveRes] || 4;
          const reserve = goal.cost[giveRes] || 0;
          const minRequired = isTwoStep ? reserve + (rate <= 2 ? 0 : 1) : reserve;
          if ((hand[giveRes] || 0) - rate >= minRequired) {
            const ratePenalty = (rate - 2) * 2.1 + (isTwoStep ? 2.4 : 0);
            const sc = goal.value * (isTwoStep ? 0.68 : 0.92) - ratePenalty + (handTotal >= state.discardLimit ? 4.5 : 0);
            if (sc > bestScore) {
              bestScore = sc;
              bestTrade = { giveRes, getRes, utilityScore: sc };
            }
          }
        }
      }
    }
  }

  // Überschuss abbauen bevor eine 7 zuschlägt
  if (!bestTrade && handTotal >= state.discardLimit) {
    for (const giveRes of RESOURCES) {
      const rate = rates[giveRes] || 4;
      if ((hand[giveRes] || 0) >= rate + (rate <= 2 ? 0 : 1)) {
        const getRes = RESOURCES.filter((r) => r !== giveRes && state.bank[r] > 0)
          .sort((a, b) => (ctx.neededWeights[b] || 0) - (ctx.neededWeights[a] || 0))[0];
        if (getRes) {
          return { giveRes, getRes, utilityScore: 7.5 + profile.saveTolerance * 2.0 };
        }
      }
    }
  }
  return bestTrade;
}

// --- Bot bewertet eingehendes Spieler-Handelsangebot -------------------------

export function evaluateBotTradeOffer(state, botId, offerFromProposer, requestFromBot, proposerId = null) {
  const bot = state.players[botId];
  if (!bot) return false;
  for (const r of RESOURCES) {
    if ((bot.resources[r] || 0) < (requestFromBot[r] || 0)) return false;
  }

  const profile = getProfile(state);
  const ctx = buildStrategyContext(state, botId, profile);

  const before = { ...bot.resources };
  const after = { ...bot.resources };
  for (const r of RESOURCES) {
    after[r] = (after[r] || 0) + (offerFromProposer[r] || 0) - (requestFromBot[r] || 0);
  }

  let delta = evaluateHandUtility(after, ctx) - evaluateHandUtility(before, ctx);

  // Prüfe direkt, ob der Tausch ein sofortiges Bauvorhaben beim Bot freischaltet
  let unlocksBuild = false;
  for (const g of ctx.goalTargets.slice(0, 2)) {
    if (!canAfford(before, g.cost) && canAfford(after, g.cost)) {
      delta += 2.2;
      unlocksBuild = true;
      break;
    }
  }

  // Abwurfgrenze bei 7 berücksichtigen
  const beforeTotal = totalCards(before);
  const afterTotal = totalCards(after);
  if (beforeTotal < state.discardLimit && afterTotal >= state.discardLimit && !unlocksBuild) {
    delta -= 2.2 * profile.saveTolerance;
  } else if (beforeTotal >= state.discardLimit && afterTotal < state.discardLimit) {
    delta += 2.0 * profile.saveTolerance;
  }

  // In Schwer/Profi/Grandmaster: Führenden nicht leichtfertig zum Sieg verhelfen
  if (profile.protectLeader && proposerId && state.players[proposerId]) {
    const propVp = getPlayerScore(state, proposerId, false);
    if (propVp >= state.winVp - 1) return false;
    if (profile.id === 'grandmaster' && propVp >= state.winVp - 2) return false;
    if (propVp >= state.winVp - 2) delta -= 1.6;
    // Grandmaster: Gegner-Nutzen aus öffentlichen Karten abschätzen (keine asymmetrisch schlechten Deals)
    if (profile.opponentTradeModel) {
      const oppView = buildOpponentTradeView(state, proposerId, profile);
      const oppEval = estimateOpponentTradeDelta(state, proposerId, requestFromBot, offerFromProposer, oppView);
      const botWinsNow = ctx.myVp >= state.winVp - 1 && unlocksBuild;
      if (oppEval.unlocksVpBuild && propVp >= state.winVp - 3 && !botWinsNow) return false;
      const threatFactor = 0.28 + Math.max(0, propVp - 4) * 0.08;
      delta -= Math.max(0, oppEval.delta) * threatFactor;
    }
  } else if (profile.protectLeader && ctx.maxOppVp >= state.winVp - 1) {
    delta -= 1.2;
  }

  return delta >= profile.tradeMinScore;
}
