// Graph-based board state, piece pools (exact 5 settlements + 4 cities + 15 roads + 15 ships per player),
// and placement validation for Sandbox & Seafarers boards.

export const PIECE_LIMITS = {
  roads: 15,
  ships: 15,
  settlements: 5,
  cities: 4,
};

const SEA_RESOURCES = new Set(['meer', 'meer_cutout', 'nebel']);

export function isWaterResource(res) {
  return SEA_RESOURCES.has(res);
}

function getEdgeTerrainFlags(modeData, edge) {
  const hexes = modeData?.hexes || [];
  let touchesLand = false;
  let touchesSea = false;
  for (const hid of edge?.hexIds || []) {
    const res = hexes[hid]?.resource;
    if (res && isWaterResource(res)) touchesSea = true;
    else touchesLand = true;
  }
  if (modeData?.isSeafarers && (edge?.hexIds?.length || 0) === 1) {
    touchesSea = true;
  }
  return { touchesLand, touchesSea };
}

export function createInitialPlayers(playerColors) {
  const players = {};
  for (const [id, info] of Object.entries(playerColors)) {
    players[id] = {
      id,
      name: info.name,
      hex: info.hex,
      availableRoads: PIECE_LIMITS.roads,
      availableShips: PIECE_LIMITS.ships,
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
    ships: new Map(), // edgeId -> { playerId, fromVid, toVid, seq }
    blockedVertices: new Set(), // scenario obstacles such as Pirate Fortresses
    _shipSeq: 0,
  };
}

export function canPlaceRoad(state, modeData, playerId, edgeId, enforceRules) {
  if (state.roads.has(edgeId) || state.ships?.has(edgeId)) {
    return { ok: false, reason: state.ships?.has(edgeId) ? 'Hier steht bereits eine Straße oder ein Schiff.' : 'Hier steht bereits eine Straße.' };
  }
  const player = state.players[playerId];
  if (!player || player.availableRoads <= 0) {
    return { ok: false, reason: 'Keine Straßen mehr im Vorrat (max. 15).' };
  }
  if (!enforceRules) {
    return { ok: true };
  }

  const edge = modeData.edges[edgeId];
  if (modeData?.isSeafarers) {
    const { touchesLand } = getEdgeTerrainFlags(modeData, edge);
    if (!touchesLand) {
      return { ok: false, reason: 'Straße kann nicht zwischen zwei Wasserfeldern gebaut werden.' };
    }
  }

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

export function canPlaceShip(state, modeData, playerId, edgeId, enforceRules) {
  if (state.roads.has(edgeId) || state.ships?.has(edgeId)) {
    return { ok: false, reason: 'Hier steht bereits eine Straße oder ein Schiff.' };
  }
  const player = state.players[playerId];
  if (!player || (player.availableShips ?? PIECE_LIMITS.ships) <= 0) {
    return { ok: false, reason: 'Keine Schiffe mehr im Vorrat (max. 15).' };
  }
  if (!enforceRules) {
    return { ok: true };
  }

  const edge = modeData.edges[edgeId];
  const { touchesSea } = getEdgeTerrainFlags(modeData, edge);
  if (!touchesSea) {
    return { ok: false, reason: 'Schiff muss an ein Meerfeld angrenzen.' };
  }

  const endpoints = [edge.u, edge.v];
  for (const vid of endpoints) {
    const occ = state.settlements.get(vid);
    if (occ && occ.playerId === playerId) {
      return { ok: true };
    }
    if (occ && occ.playerId !== playerId) {
      continue;
    }
    const vtx = modeData.vertices[vid];
    for (const adjEid of vtx.edgeIds) {
      if (adjEid === edgeId) continue;
      const ship = state.ships?.get(adjEid);
      if (ship && ship.playerId === playerId) {
        return { ok: true };
      }
    }
  }

  return {
    ok: false,
    reason: 'Schiff muss an eine eigene Siedlung, Stadt oder ein eigenes Schiff anschließen.',
  };
}

export function canPlaceSettlement(state, modeData, playerId, vertexId, enforceRules) {
  if (state.settlements.has(vertexId)) {
    return { ok: false, reason: 'Dieser Bauplatz ist bereits belegt.' };
  }
  if (enforceRules && state.blockedVertices?.has(vertexId)) {
    return { ok: false, reason: 'Dieser Bauplatz ist durch eine Piratenfestung blockiert.' };
  }
  const player = state.players[playerId];
  if (!player || player.availableSettlementVariants.length === 0) {
    return { ok: false, reason: 'Alle 5 Siedlungs-Varianten sind bereits verbaut.' };
  }
  if (!enforceRules) {
    return { ok: true };
  }

  const vtx = modeData.vertices[vertexId];
  if (modeData?.isSeafarers) {
    const hasLand = (vtx.hexIds || []).some((hid) => !isWaterResource(modeData.hexes[hid]?.resource));
    if (!hasLand) {
      return { ok: false, reason: 'Im offenen Meer kann keine Siedlung gebaut werden.' };
    }
  }

  // Distance rule: no neighboring vertex may have a settlement/city
  for (const adjVid of vtx.adjacentVertexIds) {
    if (state.settlements.has(adjVid)) {
      return { ok: false, reason: 'Abstandsregel: Nachbarplatz ist bereits bebaut.' };
    }
  }

  // Must connect to own road or ship once player already placed initial settlements (or allow free founding if < 2 buildings)
  const ownBuildingCount = countPlayerBuildings(state, playerId);
  if (ownBuildingCount >= 2) {
    const hasOwnLink = vtx.edgeIds.some((eid) => {
      const r = state.roads.get(eid) || state.ships?.get(eid);
      return r && r.playerId === playerId;
    });
    if (!hasOwnLink) {
      return {
        ok: false,
        reason: modeData?.isSeafarers
          ? 'Ab dem 3. Bauwerk muss eine eigene Straße oder ein eigenes Schiff anliegen.'
          : 'Ab dem 3. Bauwerk muss eine eigene Straße anliegen.',
      };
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

/**
 * Determine which direction a ship on `edgeId` should face so its bow & sail
 * always point away from the owning player's settlement / ship chain.
 * If the ship bridges two branches that each connect to own settlements on
 * both endpoints (`u` and `v`), it inherits the forward direction of the
 * most recently built ship across both connected branches.
 */
export function resolveShipDirection(state, modeData, playerId, edgeId) {
  const edge = modeData.edges[edgeId];
  if (!edge) return { fromVid: 0, toVid: 0, yaw: 0 };

  const traceBranch = (startVid) => {
    const visited = new Set([startVid]);
    const queue = [startVid];
    let hasOwnSettlement = false;
    let latestShip = null;

    while (queue.length > 0) {
      const vid = queue.shift();
      const s = state.settlements?.get(vid);
      if (s) {
        if (s.playerId === playerId) {
          hasOwnSettlement = true;
        } else {
          // Opponent settlements block traversing past that vertex.
          continue;
        }
      }
      const vertex = modeData.vertices[vid];
      if (!vertex) continue;
      for (const eId of vertex.edgeIds) {
        if (eId === edgeId) continue;
        const ship = state.ships?.get(eId);
        if (!ship || ship.playerId !== playerId) continue;
        if (!latestShip || (ship.seq ?? -1) > (latestShip.seq ?? -1)) {
          latestShip = { edgeId: eId, ...ship };
        }
        const eObj = modeData.edges[eId];
        if (!eObj) continue;
        const nextVid = eObj.u === vid ? eObj.v : eObj.u;
        if (!visited.has(nextVid)) {
          visited.add(nextVid);
          queue.push(nextVid);
        }
      }
    }
    return { hasOwnSettlement, latestShip };
  };

  const sideU = traceBranch(edge.u);
  const sideV = traceBranch(edge.v);

  let fromVid = edge.u;
  let toVid = edge.v;

  if (sideU.hasOwnSettlement && !sideV.hasOwnSettlement) {
    fromVid = edge.u;
    toVid = edge.v;
  } else if (sideV.hasOwnSettlement && !sideU.hasOwnSettlement) {
    fromVid = edge.v;
    toVid = edge.u;
  } else {
    // Both sides lead to own settlements (bridging two series) or neither does:
    // inherit forward direction from the most recently placed ship in either branch.
    let bestShip = sideU.latestShip;
    if (
      sideV.latestShip &&
      (!bestShip || (sideV.latestShip.seq ?? -1) > (bestShip.seq ?? -1))
    ) {
      bestShip = sideV.latestShip;
    }
    if (
      bestShip &&
      bestShip.fromVid !== undefined &&
      bestShip.toVid !== undefined &&
      bestShip.fromVid !== bestShip.toVid
    ) {
      const refFrom = modeData.vertices[bestShip.fromVid];
      const refTo = modeData.vertices[bestShip.toVid];
      const vu = modeData.vertices[edge.u];
      const vv = modeData.vertices[edge.v];
      if (refFrom && refTo && vu && vv) {
        const refDx = refTo.x - refFrom.x;
        const refDz = refTo.z - refFrom.z;
        const edgeDx = vv.x - vu.x;
        const edgeDz = vv.z - vu.z;
        const dot = refDx * edgeDx + refDz * edgeDz;
        if (dot >= 0) {
          fromVid = edge.u;
          toVid = edge.v;
        } else {
          fromVid = edge.v;
          toVid = edge.u;
        }
      }
    }
  }

  const vFrom = modeData.vertices[fromVid];
  const vTo = modeData.vertices[toVid];
  let yaw = edge.yaw ?? 0;
  if (vFrom && vTo) {
    yaw = Math.atan2(-(vTo.x - vFrom.x), -(vTo.z - vFrom.z));
  }
  return { fromVid, toVid, yaw };
}

export function placeShip(state, playerId, edgeId, dirInfo = null) {
  const player = state.players[playerId];
  player.availableShips = (player.availableShips ?? PIECE_LIMITS.ships) - 1;
  if (!state.ships) state.ships = new Map();
  state._shipSeq = (state._shipSeq ?? 0) + 1;
  state.ships.set(edgeId, {
    playerId,
    fromVid: dirInfo?.fromVid,
    toVid: dirInfo?.toVid,
    seq: state._shipSeq,
  });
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
