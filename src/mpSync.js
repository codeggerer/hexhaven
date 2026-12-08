import { visibleHistory, visibleEngineLogs } from './history.js';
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
  const playersOut = {};
  const revealDevCards = state.phase === 'gameover';
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p) continue;
    const isViewer = pid === viewerPid;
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
      devCards: isViewer || revealDevCards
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
    hideBankCounts: !!state.hideBankCounts,
    historyMode: state.historyMode || 'full',
    discardLimit: state.discardLimit,
    turnTimerSec: state.turnTimerSec,
    winVp: state.winVp,
    useSpecialBuildPhase: !!state.useSpecialBuildPhase,
    specialBuildIndex: state.specialBuildIndex ?? 0,
    specialBuildQueue: state.specialBuildQueue ? [...state.specialBuildQueue] : null,
    returnPhaseAfterRobber: state.returnPhaseAfterRobber ?? null,
    playedDevThisTurn: !!state.playedDevThisTurn,
    freeRoadsRemaining: state.freeRoadsRemaining || 0,
    botDifficulty: state.botDifficulty || 'medium',
    discardQueue: (state.discardQueue || []).map((d) => ({ ...d })),
    _stealTargets: state._stealTargets ? [...state._stealTargets] : [],
    longestRoadPlayerId: state.longestRoadPlayerId ?? null,
    longestRoadLength: state.longestRoadLength || 0,
    largestArmyPlayerId: state.largestArmyPlayerId ?? null,
    largestArmyCount: state.largestArmyCount || 0,
    winnerId: state.winnerId ?? null,
    stats: state.stats ? structuredClone(state.stats) : null,
    logs: visibleEngineLogs(state).map((entry) => ({ ...entry })),
    publicHistory: structuredClone(visibleHistory(state)),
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
