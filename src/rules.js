// Graph-based board state, piece pools (exact 5 settlements + 4 cities + 15 roads per player),
// and placement validation for Phase 1.

export const PIECE_LIMITS = {
  roads: 15,
  settlements: 5,
  cities: 4,
};

export function createInitialPlayers(playerColors) {
  const players = {};
  for (const [id, info] of Object.entries(playerColors)) {
    players[id] = {
      id,
      name: info.name,
      hex: info.hex,
      availableRoads: PIECE_LIMITS.roads,
      // Fixed variant pools: each player owns 1 of each settlement (0..4) & city (0..3)
      availableSettlementVariants: [0, 1, 2, 3, 4],
      availableCityVariants: [0, 1, 2, 3],
    };
  }
  return players;
}

export function createBoardState(playerColors) {
  return {
    players: createInitialPlayers(playerColors),
    settlements: new Map(), // vertexId -> { playerId, variant, kind: 'settlement' | 'city' }
    roads: new Map(), // edgeId -> { playerId }
  };
}

export function canPlaceRoad(state, modeData, playerId, edgeId, enforceRules) {
  if (state.roads.has(edgeId)) {
    return { ok: false, reason: 'Hier steht bereits eine Straße.' };
  }
  const player = state.players[playerId];
  if (!player || player.availableRoads <= 0) {
    return { ok: false, reason: 'Keine Straßen mehr im Vorrat (max. 15).' };
  }
  if (!enforceRules) {
    return { ok: true };
  }

  const edge = modeData.edges[edgeId];
  const endpoints = [edge.u, edge.v];

  // Connected to own settlement/city OR connected to own road through an unblocked vertex
  for (const vid of endpoints) {
    const occ = state.settlements.get(vid);
    if (occ && occ.playerId === playerId) {
      return { ok: true };
    }
    if (occ && occ.playerId !== playerId && !state.allowRoadThroughSettlements) {
      // Opponent settlement/city blocks continuation through this vertex
      continue;
    }
    const vtx = modeData.vertices[vid];
    for (const adjEid of vtx.edgeIds) {
      if (adjEid === edgeId) continue;
      const road = state.roads.get(adjEid);
      if (road && road.playerId === playerId) {
        return { ok: true };
      }
    }
  }

  return {
    ok: false,
    reason: 'Straße muss an eine eigene Siedlung, Stadt oder Straße anschließen.',
  };
}

export function canPlaceSettlement(state, modeData, playerId, vertexId, enforceRules) {
  if (state.settlements.has(vertexId)) {
    return { ok: false, reason: 'Dieser Bauplatz ist bereits belegt.' };
  }
  const player = state.players[playerId];
  if (!player || player.availableSettlementVariants.length === 0) {
    return { ok: false, reason: 'Alle 5 Siedlungs-Varianten sind bereits verbaut.' };
  }
  if (!enforceRules) {
    return { ok: true };
  }

  const vtx = modeData.vertices[vertexId];
  // Distance rule: no neighboring vertex may have a settlement/city
  for (const adjVid of vtx.adjacentVertexIds) {
    if (state.settlements.has(adjVid)) {
      return { ok: false, reason: 'Abstandsregel: Nachbarplatz ist bereits bebaut.' };
    }
  }

  // Must connect to own road once player already placed initial settlements (or allow free founding if < 2 buildings)
  const ownBuildingCount = countPlayerBuildings(state, playerId);
  if (ownBuildingCount >= 2) {
    const hasOwnRoad = vtx.edgeIds.some((eid) => {
      const r = state.roads.get(eid);
      return r && r.playerId === playerId;
    });
    if (!hasOwnRoad) {
      return { ok: false, reason: 'Ab dem 3. Bauwerk muss eine eigene Straße anliegen.' };
    }
  }

  return { ok: true };
}

export function canUpgradeCity(state, playerId, vertexId) {
  const occ = state.settlements.get(vertexId);
  if (!occ) {
    return { ok: false, reason: 'Wähle eine eigene Siedlung zum Ausbauen.' };
  }
  if (occ.playerId !== playerId) {
    return { ok: false, reason: 'Du kannst nur deine eigenen Siedlungen ausbauen.' };
  }
  if (occ.kind === 'city') {
    return { ok: false, reason: 'Hier steht bereits eine Stadt.' };
  }
  const player = state.players[playerId];
  if (!player || player.availableCityVariants.length === 0) {
    return { ok: false, reason: 'Alle 4 Stadt-Varianten sind bereits verbaut.' };
  }
  return { ok: true };
}

export function countPlayerBuildings(state, playerId) {
  let n = 0;
  for (const b of state.settlements.values()) {
    if (b.playerId === playerId) n++;
  }
  return n;
}

export function placeRoad(state, playerId, edgeId) {
  const player = state.players[playerId];
  player.availableRoads -= 1;
  state.roads.set(edgeId, { playerId });
}

export function placeSettlement(state, playerId, vertexId) {
  const player = state.players[playerId];
  // Deterministic next unused variant (0..4) — never duplicate!
  const variant = player.availableSettlementVariants.shift();
  state.settlements.set(vertexId, { playerId, variant, kind: 'settlement' });
  return variant;
}

export function upgradeToCity(state, playerId, vertexId) {
  const player = state.players[playerId];
  const prev = state.settlements.get(vertexId);
  // Return the replaced settlement variant back into the player's available pool
  player.availableSettlementVariants.push(prev.variant);
  player.availableSettlementVariants.sort((a, b) => a - b);

  // Deterministic next unused city variant (0..3) — never 4 identical cities!
  const cityVariant = player.availableCityVariants.shift();
  state.settlements.set(vertexId, { playerId, variant: cityVariant, kind: 'city' });
  return cityVariant;
}
