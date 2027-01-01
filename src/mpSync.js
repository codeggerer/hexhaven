import { totalCards } from './gameEngine.js';

export function sanitizePlayerName(raw, fallback = 'Player') {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  return clean || fallback;
}

export function serializeBoardConfig(boardConfig) {
  if (!boardConfig) return null;
  return {
    modeKey: boardConfig.modeKey,
    robberHexId: boardConfig.robberHexId,
    tiles: (boardConfig.tiles || []).map((t) => ({
      hexId: t.hexId,
      resource: t.resource,
      token: t.token,
      rotationY: t.rotationY,
    })),
  };
}

export function serializeGameStateForPlayer(state, viewerPid) {
  if (!state) return null;
  const isGameOver = state.phase === 'gameover';
  const playersOut = {};
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p) continue;
    const isViewer = pid === viewerPid;
    const revealDevCards = isViewer || isGameOver;
    playersOut[pid] = {
      id: p.id,
      name: p.name,
      hex: p.hex,
      isBot: !!p.isBot,
      availableRoads: p.availableRoads,
      availableSettlementVariants: [...(p.availableSettlementVariants || [])],
      availableCityVariants: [...(p.availableCityVariants || [])],
      resources: isViewer
        ? { ...p.resources }
        : { holz: totalCards(p.resources), lehm: 0, schaf: 0, weizen: 0, erz: 0 },
      devCards: revealDevCards
        ? (p.devCards || []).map((c) => ({ ...c }))
        : (p.devCards || []).map((c, idx) => ({
            id: c.id ?? `h_${pid}_${idx}`,
            type: 'hidden',
            boughtTurn: c.boughtTurn,
          })),
      knightsPlayed: p.knightsPlayed || 0,
      roadLength: p.roadLength || 0,
    };
  }

  return {
    modeKey: state.modeKey,
    playerOrder: [...state.playerOrder],
    players: playersOut,
    bank: { ...state.bank },
    devDeck: new Array(state.devDeck?.length || 0).fill('hidden'),
    roads: state.roads instanceof Map ? Array.from(state.roads.entries()) : state.roads || [],
    settlements:
      state.settlements instanceof Map ? Array.from(state.settlements.entries()) : state.settlements || [],
    robberHexId: state.robberHexId,
    phase: state.phase,
    activePlayerIndex: state.activePlayerIndex,
    turnNumber: state.turnNumber,
    starterRoll: state.starterRoll
      ? {
          round: state.starterRoll.round,
          contenders: [...(state.starterRoll.contenders || [])],
          scores: { ...(state.starterRoll.scores || {}) },
          index: state.starterRoll.index,
          lastTieNotice: state.starterRoll.lastTieNotice || '',
        }
      : null,
    founding: state.founding
      ? {
          order: [...(state.founding.order || [])],
          index: state.founding.index,
          pendingVertexId: state.founding.pendingVertexId ?? null,
        }
      : { order: [], index: 0, pendingVertexId: null },
    lastDice: state.lastDice ? { ...state.lastDice } : null,
    tokensRevealed: !!state.tokensRevealed,
    hideTokensInFounding: !!state.hideTokensInFounding,
    friendlyRobber: !!state.friendlyRobber,
    allowKnightAfterSeven: !!state.allowKnightAfterSeven,
    hideBankCounts: !!state.hideBankCounts,
    allowRoadThroughSettlements: !!state.allowRoadThroughSettlements,
    noSplitLongestRoad: !!state.noSplitLongestRoad,
    removePlayedProgressCards: !!state.removePlayedProgressCards,
    bankShortageSinglePlayerPayout: !!state.bankShortageSinglePlayerPayout,
    strictTradeBeforeBuild: !!state.strictTradeBeforeBuild,
    fullTurnHistory: !!state.fullTurnHistory,
    discardLimit: state.discardLimit,
    turnTimerSec: state.turnTimerSec,
    winVp: state.winVp,
    useSpecialBuildPhase: !!state.useSpecialBuildPhase,
    specialBuildIndex: state.specialBuildIndex ?? 0,
    specialBuildQueue: state.specialBuildQueue ? [...state.specialBuildQueue] : null,
    returnPhaseAfterRobber: state.returnPhaseAfterRobber ?? null,
    playedDevThisTurn: !!state.playedDevThisTurn,
    hasBuiltThisTurn: !!state.hasBuiltThisTurn,
    freeRoadsRemaining: state.freeRoadsRemaining || 0,
    botDifficulty: state.botDifficulty || 'medium',
    discardQueue: (state.discardQueue || []).map((d) => ({ ...d })),
    _stealTargets: state._stealTargets ? [...state._stealTargets] : [],
    longestRoadPlayerId: state.longestRoadPlayerId ?? null,
    longestRoadLength: state.longestRoadLength || 0,
    largestArmyPlayerId: state.largestArmyPlayerId ?? null,
    largestArmyCount: state.largestArmyCount || 0,
    winnerId: state.winnerId ?? null,
    stats: state.stats
      ? {
          ...structuredClone(state.stats),
          vpHistory: isGameOver && Array.isArray(state.stats.vpHistory) ? structuredClone(state.stats.vpHistory) : [],
        }
      : null,
    logs: (state.logs || []).slice(0, 20),
    _logSeq: state._logSeq || 0,
    _devSeq: state._devSeq || 0,
  };
}

export function deserializeGameState(raw) {
  if (!raw) return null;
  return {
    ...raw,
    roads: new Map(raw.roads || []),
    settlements: new Map(raw.settlements || []),
  };
}

export function serializeAuthoritativeState(state) {
  if (!state) return null;
  const copy = {};
  for (const [k, v] of Object.entries(state)) {
    if (k === 'modeData' || k === 'tileByHex' || k === 'boardConfig') continue;
    if (v instanceof Map) {
      copy[k] = Array.from(v.entries());
    } else {
      copy[k] = structuredClone(v);
    }
  }
  return copy;
}

export function deserializeAuthoritativeState(raw, boardConfig, modeData) {
  if (!raw) return null;
  const tileByHex = new Map();
  if (boardConfig?.tiles) {
    for (const tile of boardConfig.tiles) {
      tileByHex.set(tile.hexId, tile);
    }
  }
  return {
    ...structuredClone(raw),
    boardConfig: boardConfig || null,
    modeData: modeData || null,
    tileByHex,
    roads: new Map(raw.roads || []),
    settlements: new Map(raw.settlements || []),
  };
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeSaveSnapshotBase64(snapshot) {
  const payload = {
    hexhavenSave: 1,
    exportedAt: Date.now(),
    ...snapshot,
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64(bytes);
}

export function decodeSaveSnapshotBase64(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^['"`\s]+|['"`\s]+$/g, '');
  if (!cleaned) throw new Error('empty_import');

  let parsed = null;
  if (cleaned.startsWith('{')) {
    parsed = JSON.parse(cleaned);
  } else {
    const bytes = base64ToBytes(cleaned.replace(/\s+/g, ''));
    const json = new TextDecoder().decode(bytes);
    parsed = JSON.parse(json);
  }

  // Legacy-Snippets normalisieren ({ state, boardConfig, ... })
  const src = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  if (!src || typeof src !== 'object') throw new Error('invalid_import');
  const st = src.state;
  const bc = src.boardConfig || st?.boardConfig;
  if (!st || !Array.isArray(st.playerOrder) || st.playerOrder.length < 2 || !bc || !Array.isArray(bc.tiles) || bc.tiles.length < 19) {
    throw new Error('invalid_import');
  }

  return {
    version: 1,
    modeKey: src.modeKey || st.modeKey || (bc.tiles.length > 19 ? '5-6' : '3-4'),
    boardConfig: bc,
    state: st,
    setupDraft: src.setupDraft || null,
    seatClients: src.seatClients || null,
    turnFeedGroups: Array.isArray(src.turnFeedGroups) ? src.turnFeedGroups : [],
    localPlayerId: src.localPlayerId || st.playerOrder[0],
  };
}

export function personalizeEventForPlayer(ev, viewerPid) {
  if (!ev) return null;
  if (ev.kind === 'buy_dev') {
    return {
      ...ev,
      card: ev.pid === viewerPid ? ev.card : null,
    };
  }
  if (ev.kind === 'steal_card') {
    const canSee = ev.thiefId === viewerPid || ev.victimId === viewerPid;
    return {
      ...ev,
      resKey: canSee ? ev.resKey : null,
    };
  }
  if (ev.kind === 'move_robber' && ev.autoStolen) {
    const canSee = ev.pid === viewerPid || ev.autoStolen.victimId === viewerPid;
    return {
      ...ev,
      autoStolen: canSee
        ? ev.autoStolen
        : { victimId: ev.autoStolen.victimId, stolenResource: null },
    };
  }
  return ev;
}
