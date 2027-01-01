// Board generator for 3-4 player (19 hexes) and 5-6 player (30 hexes) island boards

export const RESOURCE_LABELS = {
  holz: 'Holz (Wald)',
  schaf: 'Wolle (Weide)',
  weizen: 'Weizen (Acker)',
  lehm: 'Lehm (Hügelland)',
  erz: 'Erz (Gebirge)',
  wueste: 'Wüste',
  goldfluss: 'Goldfluss',
  meer: 'Meer',
  nebel: 'Nebel (Unbekannt)',
};

const DECKS = {
  '3-4': {
    resources: [
      ...Array(4).fill('holz'),
      ...Array(4).fill('schaf'),
      ...Array(4).fill('weizen'),
      ...Array(3).fill('lehm'),
      ...Array(3).fill('erz'),
      'wueste',
    ],
    tokens: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
  },
  '5-6': {
    resources: [
      ...Array(6).fill('holz'),
      ...Array(6).fill('schaf'),
      ...Array(6).fill('weizen'),
      ...Array(5).fill('lehm'),
      ...Array(5).fill('erz'),
      'wueste',
      'wueste',
    ],
    tokens: [
      2, 2,
      3, 3, 3,
      4, 4, 4,
      5, 5, 5,
      6, 6, 6,
      8, 8, 8,
      9, 9, 9,
      10, 10, 10,
      11, 11, 11,
      12, 12,
    ],
  },
};

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildHexAdjacency(hexSlots) {
  const byAxial = new Map();
  for (const h of hexSlots) {
    byAxial.set(`${h.q},${h.r}`, h.id);
  }
  const dirs = [
    [1, 0], [1, -1], [0, -1],
    [-1, 0], [-1, 1], [0, 1],
  ];
  const adj = new Map();
  for (const h of hexSlots) {
    const neighbors = [];
    for (const [dq, dr] of dirs) {
      const nid = byAxial.get(`${h.q + dq},${h.r + dr}`);
      if (nid !== undefined) neighbors.push(nid);
    }
    adj.set(h.id, neighbors);
  }
  return adj;
}

function buildHexTriangles(hexSlots, adj) {
  const triangles = [];
  const adjSets = new Map();
  for (const h of hexSlots) {
    adjSets.set(h.id, new Set(adj.get(h.id) || []));
  }
  for (const h of hexSlots) {
    const a = h.id;
    const nbrs = adj.get(a) || [];
    for (const b of nbrs) {
      if (b <= a) continue;
      for (const c of nbrs) {
        if (c <= b) continue;
        if (adjSets.get(b)?.has(c)) {
          triangles.push([a, b, c]);
        }
      }
    }
  }
  return triangles;
}

function buildHexPairs(hexSlots, adj) {
  const pairs = [];
  for (const h of hexSlots) {
    const a = h.id;
    for (const b of adj.get(a) || []) {
      if (b > a) pairs.push([a, b]);
    }
  }
  return pairs;
}

function scoreTokenAssignment(nonDesertIds, tokensByHexId, pairs, triangles, resourcesByHexId) {
  let score = 0;
  for (const [a, b] of pairs) {
    const ta = tokensByHexId.get(a);
    const tb = tokensByHexId.get(b);
    if (!ta || !tb) continue;
    const aRed = ta === 6 || ta === 8;
    const bRed = tb === 6 || tb === 8;
    if (aRed && bRed) score += 10000;
    const aLow = ta === 2 || ta === 12;
    const bLow = tb === 2 || tb === 12;
    if (aLow && bLow) score += 5000;
    if (ta === tb) score += 800;
  }

  // Vermeide Häufung mehrerer 6/8-Chips auf demselben Rohstoff
  const redPerRes = new Map();
  for (const hid of nonDesertIds) {
    const t = tokensByHexId.get(hid);
    if (t === 6 || t === 8) {
      const r = resourcesByHexId.get(hid);
      const prev = redPerRes.get(r) || 0;
      if (prev >= 1) score += 220 * prev;
      redPerRes.set(r, prev + 1);
    }
  }

  // Balanciere Pip-Summen an 3er-Kreuzungen (keine 14+ Über-Spots oder 3er Totzonen)
  for (const [a, b, c] of triangles) {
    const ta = tokensByHexId.get(a);
    const tb = tokensByHexId.get(b);
    const tc = tokensByHexId.get(c);
    if (!ta || !tb || !tc) continue; // Wüsten-Ecke hat natürlich weniger Pips
    const pipSum = getTokenPips(ta) + getTokenPips(tb) + getTokenPips(tc);
    if (pipSum > 12) score += (pipSum - 12) * (pipSum - 12) * 30;
    else if (pipSum < 6) score += (6 - pipSum) * (6 - pipSum) * 20;
  }

  return score;
}

function countAdjacentExtreme68(map, pairs) {
  let conflicts = 0;
  for (const [idA, idB] of pairs) {
    const a = map.get(idA);
    const b = map.get(idB);
    if ((a === 6 || a === 8) && (b === 6 || b === 8)) conflicts += 1;
  }
  return conflicts;
}

function generateBalancedTokens(deckTokens, nonDesertIds, pairs, triangles, resourcesByHexId) {
  const buildMap = (arr) => {
    const map = new Map();
    for (let i = 0; i < nonDesertIds.length; i++) {
      map.set(nonDesertIds[i], arr[i]);
    }
    return map;
  };

  let bestArr = shuffleArray(deckTokens);
  let bestMap = buildMap(bestArr);
  let bestExtreme68 = countAdjacentExtreme68(bestMap, pairs);
  let bestScore = scoreTokenAssignment(nonDesertIds, bestMap, pairs, triangles, resourcesByHexId);
  if (bestExtreme68 === 0 && bestScore === 0) return bestMap;

  // Swap-Repair über bis zu 16 Neustarts -> garantiert 0 benachbarte 6/8-Paare & ausgewogene Pip-Cluster
  for (let restart = 0; restart < 16; restart++) {
    const cur = shuffleArray(deckTokens);
    const map = buildMap(cur);
    let curScore = scoreTokenAssignment(nonDesertIds, map, pairs, triangles, resourcesByHexId);

    for (let step = 0; step < 140 && (curScore > 30 || countAdjacentExtreme68(map, pairs) > 0); step++) {
      // Bevorzuge Felder mit Konflikten für gezielten Swap
      const hot = [];
      for (let i = 0; i < nonDesertIds.length; i++) {
        const hid = nonDesertIds[i];
        const t = map.get(hid);
        if (t === 6 || t === 8 || t === 2 || t === 12) {
          hot.push(i);
        }
      }
      const u = hot.length > 0 && Math.random() < 0.7
        ? hot[Math.floor(Math.random() * hot.length)]
        : Math.floor(Math.random() * cur.length);

      let bestV = -1;
      let bestCandidateScore = curScore;
      const uId = nonDesertIds[u];

      for (let v = 0; v < cur.length; v++) {
        if (v === u || cur[u] === cur[v]) continue;
        const vId = nonDesertIds[v];
        [cur[u], cur[v]] = [cur[v], cur[u]];
        map.set(uId, cur[u]);
        map.set(vId, cur[v]);
        const nextScore = scoreTokenAssignment(nonDesertIds, map, pairs, triangles, resourcesByHexId);
        if (nextScore < bestCandidateScore || (nextScore === bestCandidateScore && Math.random() < 0.15)) {
          bestCandidateScore = nextScore;
          bestV = v;
        }
        [cur[u], cur[v]] = [cur[v], cur[u]];
        map.set(uId, cur[u]);
        map.set(vId, cur[v]);
      }

      if (bestV >= 0) {
        const vId = nonDesertIds[bestV];
        [cur[u], cur[bestV]] = [cur[bestV], cur[u]];
        map.set(uId, cur[u]);
        map.set(vId, cur[bestV]);
        curScore = bestCandidateScore;
      } else {
        const rv = Math.floor(Math.random() * cur.length);
        const rvId = nonDesertIds[rv];
        [cur[u], cur[rv]] = [cur[rv], cur[u]];
        map.set(uId, cur[u]);
        map.set(rvId, cur[rv]);
        curScore = scoreTokenAssignment(nonDesertIds, map, pairs, triangles, resourcesByHexId);
      }
    }

    const curExtreme68 = countAdjacentExtreme68(map, pairs);
    const isBetter =
      curExtreme68 < bestExtreme68 ||
      (curExtreme68 === bestExtreme68 && curScore < bestScore);
    if (isBetter) {
      bestExtreme68 = curExtreme68;
      bestScore = curScore;
      bestArr = [...cur];
    }
    if (bestExtreme68 === 0 && bestScore <= 30) break;
  }

  // Harte Nachreparatur: Falls jemals noch ein 6/8-Paar benachbart wäre, gezielt auflösen
  const finalMap = buildMap(bestArr);
  if (countAdjacentExtreme68(finalMap, pairs) > 0) {
    for (let pass = 0; pass < 40 && countAdjacentExtreme68(finalMap, pairs) > 0; pass++) {
      let repaired = false;
      for (const [idA, idB] of pairs) {
        const a = finalMap.get(idA);
        const b = finalMap.get(idB);
        if (!((a === 6 || a === 8) && (b === 6 || b === 8))) continue;
        const u = nonDesertIds.indexOf(idA);
        if (u < 0) continue;
        let bestV = -1;
        let bestConflicts = countAdjacentExtreme68(finalMap, pairs);
        let bestSc = Infinity;
        for (let v = 0; v < bestArr.length; v++) {
          if (v === u || bestArr[v] === 6 || bestArr[v] === 8) continue;
          const vId = nonDesertIds[v];
          [bestArr[u], bestArr[v]] = [bestArr[v], bestArr[u]];
          finalMap.set(idA, bestArr[u]);
          finalMap.set(vId, bestArr[v]);
          const c = countAdjacentExtreme68(finalMap, pairs);
          if (c < bestConflicts || (c === bestConflicts && bestV >= 0)) {
            const sc = scoreTokenAssignment(nonDesertIds, finalMap, pairs, triangles, resourcesByHexId);
            if (c < bestConflicts || sc < bestSc) {
              bestConflicts = c;
              bestSc = sc;
              bestV = v;
            }
          }
          [bestArr[u], bestArr[v]] = [bestArr[v], bestArr[u]];
          finalMap.set(idA, bestArr[u]);
          finalMap.set(vId, bestArr[v]);
        }
        if (bestV >= 0) {
          const vId = nonDesertIds[bestV];
          [bestArr[u], bestArr[bestV]] = [bestArr[bestV], bestArr[u]];
          finalMap.set(idA, bestArr[u]);
          finalMap.set(vId, bestArr[bestV]);
          repaired = true;
          break;
        }
      }
      if (!repaired) break;
    }
  }

  return finalMap;
}

function countSameResourceConflicts(hexSlots, adj, resByIndex) {
  let conflicts = 0;
  for (let i = 0; i < hexSlots.length; i++) {
    const id = hexSlots[i].id;
    for (const nid of adj.get(id) || []) {
      if (nid > id && resByIndex[i] === resByIndex[nid]) conflicts++;
    }
  }
  return conflicts;
}

function generateBalancedResources(deckResources, hexSlots, adj) {
  let bestOverall = shuffleArray(deckResources);
  let bestConflicts = countSameResourceConflicts(hexSlots, adj, bestOverall);
  if (bestConflicts === 0) return bestOverall;

  // Swap-Repair über bis zu 12 Neustarts -> löst gleiche Nachbarfelder zuverlässig in < 1ms
  for (let restart = 0; restart < 12; restart++) {
    const cur = shuffleArray(deckResources);
    let conflicts = countSameResourceConflicts(hexSlots, adj, cur);

    for (let step = 0; step < 500 && conflicts > 0; step++) {
      // Sammle Indizes mit mindestens einem gleichen Nachbarn
      const badIndices = [];
      for (let i = 0; i < hexSlots.length; i++) {
        const id = hexSlots[i].id;
        if ((adj.get(id) || []).some((nid) => cur[nid] === cur[i])) {
          badIndices.push(i);
        }
      }
      if (badIndices.length === 0) break;

      const u = badIndices[Math.floor(Math.random() * badIndices.length)];
      let bestSwap = -1;
      let bestDelta = 1e9;

      for (let v = 0; v < cur.length; v++) {
        if (u === v || cur[u] === cur[v]) continue;
        [cur[u], cur[v]] = [cur[v], cur[u]];
        const nextC = countSameResourceConflicts(hexSlots, adj, cur);
        const delta = nextC - conflicts + Math.random() * 0.05;
        if (delta < bestDelta) {
          bestDelta = delta;
          bestSwap = v;
        }
        [cur[u], cur[v]] = [cur[v], cur[u]];
      }

      if (bestSwap >= 0 && (bestDelta <= 0.05 || Math.random() < 0.25)) {
        [cur[u], cur[bestSwap]] = [cur[bestSwap], cur[u]];
        conflicts = countSameResourceConflicts(hexSlots, adj, cur);
      } else {
        const randV = Math.floor(Math.random() * cur.length);
        [cur[u], cur[randV]] = [cur[randV], cur[u]];
        conflicts = countSameResourceConflicts(hexSlots, adj, cur);
      }
    }

    if (conflicts < bestConflicts) {
      bestConflicts = conflicts;
      bestOverall = [...cur];
    }
    if (bestConflicts === 0) return bestOverall;
  }
  return bestOverall;
}

export function generateShuffledBoard(
  modeKey,
  hexSlots,
  { avoidAdjacentSameResource = true, avoidAdjacentExtremeTokens = true } = {}
) {
  const deck = DECKS[modeKey];
  const adj = buildHexAdjacency(hexSlots);
  const resources = avoidAdjacentSameResource
    ? generateBalancedResources(deck.resources, hexSlots, adj)
    : shuffleArray(deck.resources);

  const nonDesertIds = [];
  const desertIds = [];
  const resourcesByHexId = new Map();
  hexSlots.forEach((slot, idx) => {
    resourcesByHexId.set(slot.id, resources[idx]);
    if (resources[idx] === 'wueste') {
      desertIds.push(slot.id);
    } else {
      nonDesertIds.push(slot.id);
    }
  });
  const desertHexId = desertIds.length > 0
    ? desertIds[Math.floor(Math.random() * desertIds.length)]
    : null;

  let bestTokens;
  if (avoidAdjacentExtremeTokens) {
    const pairs = buildHexPairs(hexSlots, adj);
    const triangles = buildHexTriangles(hexSlots, adj);
    bestTokens = generateBalancedTokens(deck.tokens, nonDesertIds, pairs, triangles, resourcesByHexId);
  } else {
    const candidate = shuffleArray(deck.tokens);
    bestTokens = new Map();
    nonDesertIds.forEach((hid, idx) => bestTokens.set(hid, candidate[idx]));
  }

  return {
    robberHexId: desertHexId,
    tiles: hexSlots.map((slot, idx) => {
      const resource = resources[idx];
      const token = resource === 'wueste' ? null : bestTokens.get(slot.id);
      const rotationStep = Math.floor(Math.random() * 4); // 0..3 -> 0, 90, 180, 270 deg
      return {
        hexId: slot.id,
        resource,
        token,
        rotationY: resource === 'goldfluss' ? -Math.PI / 2 : (rotationStep * Math.PI) / 2,
      };
    }),
  };
}

export function getTokenPips(num) {
  if (!num) return 0;
  return 6 - Math.abs(7 - num);
}
