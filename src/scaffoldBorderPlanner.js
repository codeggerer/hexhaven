const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;
const HEX_STEP = 6 * Math.sqrt(3); // ~10.3923048 studs between adjacent harbor notches
const BASE_END_GAP = 4.37; // Distance from A/E 6541 to outer apex line intersection with 0 extensions
const APEX_CORNER_INSET = 6.24; // Distance from outer apex line intersection inward to Corner 15092 anchor
const HARBOR_INWARD_OFFSET = 1.5; // Distance from 1x2 marker center inward to 4x8 22888 harbor center
const HARBOR_Y = 2.4;

const RESOURCE_HARBOR_KINDS = ['ClayHaven', 'LogHaven', 'OreHaven', 'SheepHaven', 'WheatHaven'];

export const HARBOR_TYPE_TO_KIND = {
  '3:1': 'Haven',
  lehm: 'ClayHaven',
  holz: 'LogHaven',
  erz: 'OreHaven',
  schaf: 'SheepHaven',
  weizen: 'WheatHaven',
};

export function harborTypeToHavenKind(harborType) {
  return HARBOR_TYPE_TO_KIND[harborType] || 'Haven';
}

function shuffleArray(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function rotateXZ(x, z, rotY) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return {
    x: x * c + z * s,
    z: -x * s + z * c,
  };
}

function buildHarborPool(totalSlots, presetId, rng) {
  if (totalSlots <= 0) return [];
  const pid = String(presetId || '');

  // Standard 3-4 player harbor distributions
  if (pid === 'basis_34' || totalSlots <= 18) {
    const count = Math.min(totalSlots, 9);
    const pool = ['Haven', 'Haven', 'Haven', 'Haven', ...RESOURCE_HARBOR_KINDS];
    return pool.slice(0, count);
  }
  if (pid === 'basis_56' || (totalSlots === 22 && !pid.startsWith('sf_'))) {
    // Standard 5-6 player expanded harbor distribution: 5x 3:1 + 5 unique 2:1 + 1 extra Sheep 2:1 = 11 harbors
    const pool = ['Haven', 'Haven', 'Haven', 'Haven', 'Haven', ...RESOURCE_HARBOR_KINDS, 'SheepHaven'];
    return pool.slice(0, Math.min(totalSlots, pool.length));
  }

  // Scaled harbor pool for larger sea/archipelago & custom boards (~50% perimeter coverage, ~4/9 generic ratio)
  const targetCount = Math.min(totalSlots, Math.max(9, Math.round(totalSlots * 0.5)));
  const genericCount = Math.min(targetCount, Math.max(4, Math.round(targetCount * (4 / 9))));
  const resourceCount = Math.max(0, targetCount - genericCount);

  const pool = [];
  for (let i = 0; i < genericCount; i++) pool.push('Haven');

  const resCycle = [];
  while (resCycle.length < resourceCount) {
    resCycle.push(...shuffleArray([...RESOURCE_HARBOR_KINDS], rng));
  }
  pool.push(...resCycle.slice(0, resourceCount));
  return pool;
}

function accumulateBounds(targetBounds, pieceBounds, px, pz, rotY) {
  if (!pieceBounds) return;
  const cornersX = [pieceBounds.minX, pieceBounds.maxX];
  const cornersZ = [pieceBounds.minZ, pieceBounds.maxZ];
  for (const lx of cornersX) {
    for (const lz of cornersZ) {
      const p = rotateXZ(lx, lz, rotY);
      const wx = px + p.x;
      const wz = pz + p.z;
      if (wx < targetBounds.minX) targetBounds.minX = wx;
      if (wx > targetBounds.maxX) targetBounds.maxX = wx;
      if (wz < targetBounds.minZ) targetBounds.minZ = wz;
      if (wz > targetBounds.maxZ) targetBounds.maxZ = wz;
    }
  }
}

/**
 * Compute world-centered positions and rotations for strips, diagonal water borders,
 * apex corners, variable harbors, and hex slots for any scaffolding strip chain.
 */
export function planScaffoldAssembly(resolvedKeys, meta, options = {}) {
  const {
    presetId = '',
    rng = Math.random,
    noOuterHarbors = false,
    outerHarborTargets = null,
  } = options;
  const stripsMeta = meta?.strips || {};
  const bordersMeta = meta?.borders || {};
  const havensMeta = meta?.havens || {};

  // 1. Place scaffolding strips sequentially
  const rawStrips = [];
  let curX = 0;
  let curZ = 0;
  for (let i = 0; i < resolvedKeys.length; i++) {
    const key = resolvedKeys[i];
    const info = stripsMeta[key];
    if (!info) continue;
    rawStrips.push({ key, matchKey: key, x: curX, y: 0, z: curZ, rotY: 0, info });
    curX += info.nextOffset[0];
    curZ += info.nextOffset[2];
  }

  const rawBorders = [];
  const rawApexes = [];
  const rawStraightSlots = [];
  const rawApexSlots = [];

  const firstStrip = rawStrips[0];
  const lastStrip = rawStrips[rawStrips.length - 1];

  // Collect anchors & built-in corner slots already baked into A* and *E border wings/edges
  for (const s of [firstStrip, lastStrip]) {
    if (!s) continue;
    const prefix = s === firstStrip ? 'A' : 'E';
    if (Array.isArray(s.info.harborAnchors)) {
      s.info.harborAnchors.forEach((anc, idx) => {
        rawStraightSlots.push({
          slotId: `${prefix}:${anc.edge}:${idx}`,
          isCorner: false,
          anchorX: s.x + anc.x,
          anchorZ: s.z + anc.z,
          inwardX: anc.inwardX,
          inwardZ: anc.inwardZ,
        });
      });
    }
    if (Array.isArray(s.info.cornerSlots)) {
      for (const cs of s.info.cornerSlots) {
        rawApexSlots.push({
          slotId: `${prefix}:corner:${cs.edge}`,
          isCorner: true,
          anchorX: s.x + cs.x,
          anchorZ: s.z + cs.z,
          rotY: cs.rotY,
        });
      }
    }
  }

  // 2. Extend the 4 diagonal arms with kLeft/kRight + LeftEnd/RightEnd and attach Apex Corners
  const aWings = firstStrip?.info?.wingConnectors;
  const eWings = lastStrip?.info?.wingConnectors;

  const placeArm = (armTag, startPos, rotY, side, targetDist) => {
    const dirX = Math.cos(rotY);
    const dirZ = -Math.sin(rotY);
    const nExt = Math.max(0, Math.min(6, Math.round((targetDist - BASE_END_GAP) / HEX_STEP)));
    const sideSuffix = side === 'left' ? 'Left' : 'Right';
    let t = 1.0;

    for (let i = 0; i < nExt; i++) {
      const extKey = `${3 + i}${sideSuffix}`;
      const bInfo = bordersMeta[extKey];
      if (!bInfo) break;
      const bx = startPos.x + t * dirX;
      const bz = startPos.z + t * dirZ;
      rawBorders.push({
        key: extKey,
        borderKey: extKey,
        matchKey: `border:${armTag}:${extKey}`,
        x: bx,
        y: 0,
        z: bz,
        rotY,
        info: bInfo,
      });
      if (Array.isArray(bInfo.harborAnchors)) {
        bInfo.harborAnchors.forEach((anc, idx) => {
          const rPos = rotateXZ(anc.x, anc.z, rotY);
          const rIn = rotateXZ(anc.inwardX, anc.inwardZ, rotY);
          rawStraightSlots.push({
            slotId: `${armTag}:${extKey}:${idx}`,
            isCorner: false,
            anchorX: bx + rPos.x,
            anchorZ: bz + rPos.z,
            inwardX: rIn.x,
            inwardZ: rIn.z,
          });
        });
      }
      t += bInfo.stepLength;
    }

    const endKey = side === 'left' ? 'LeftEnd' : 'RightEnd';
    const endInfo = bordersMeta[endKey];
    if (endInfo) {
      rawBorders.push({
        key: endKey,
        borderKey: endKey,
        matchKey: `border:${armTag}:${endKey}`,
        x: startPos.x + t * dirX,
        y: 0,
        z: startPos.z + t * dirZ,
        rotY,
        info: endInfo,
      });
    }
  };

  if (aWings && eWings && firstStrip !== lastStrip) {
    // North (-Z) Apex: A.north (+cos30, -sin30) meets E.north (-cos30, -sin30)
    // pAn.z - u*SIN30 = pEn.z - v*SIN30 => u - v = (pAn.z - pEn.z)/SIN30
    const pAn = { x: firstStrip.x + aWings.north.x, z: firstStrip.z + aWings.north.z };
    const pEn = { x: lastStrip.x + eWings.north.x, z: lastStrip.z + eWings.north.z };
    const uPlusVn = (pEn.x - pAn.x) / COS30;
    const uMinusVn = (pAn.z - pEn.z) / SIN30;
    const uTop = 0.5 * (uPlusVn + uMinusVn);
    const vTop = 0.5 * (uPlusVn - uMinusVn);
    const apexTop = { x: pAn.x + uTop * COS30, z: pAn.z - uTop * SIN30 };

    placeArm('TL', pAn, aWings.north.rotY, aWings.north.side, uTop);
    placeArm('TR', pEn, eWings.north.rotY, eWings.north.side, vTop);

    rawApexSlots.push({
      slotId: 'apex:N',
      isCorner: true,
      anchorX: apexTop.x,
      anchorZ: apexTop.z + APEX_CORNER_INSET,
      rotY: Math.PI,
    });

    // South (+Z) Apex: A.south (+cos30, +sin30) meets E.south (-cos30, +sin30)
    // pAs.z + u*SIN30 = pEs.z + v*SIN30 => u - v = (pEs.z - pAs.z)/SIN30
    const pAs = { x: firstStrip.x + aWings.south.x, z: firstStrip.z + aWings.south.z };
    const pEs = { x: lastStrip.x + eWings.south.x, z: lastStrip.z + eWings.south.z };
    const uPlusVs = (pEs.x - pAs.x) / COS30;
    const uMinusVs = (pEs.z - pAs.z) / SIN30;
    const uBot = 0.5 * (uPlusVs + uMinusVs);
    const vBot = 0.5 * (uPlusVs - uMinusVs);
    const apexBot = { x: pAs.x + uBot * COS30, z: pAs.z + uBot * SIN30 };

    placeArm('BL', pAs, aWings.south.rotY, aWings.south.side, uBot);
    placeArm('BR', pEs, eWings.south.rotY, eWings.south.side, vBot);

    rawApexSlots.push({
      slotId: 'apex:S',
      isCorner: true,
      anchorX: apexBot.x,
      anchorZ: apexBot.z - APEX_CORNER_INSET,
      rotY: 0,
    });
  }

  // 3. Distribute variable harbors clockwise around the full coastal perimeter (or place fixed Seafarers outer harbors)
  const rawHexSlots = [];
  for (const s of rawStrips) {
    for (const hs of s.info?.hexSlots || []) {
      rawHexSlots.push({ x: s.x + hs.x, y: hs.y ?? 0, z: s.z + hs.z });
    }
  }
  const allSlots = [...rawStraightSlots, ...rawApexSlots];
  const rawHarbors = [];
  const rawPlacedHarborBadges = [];

  if (allSlots.length > 0) {
    let sumX = 0;
    let sumZ = 0;
    for (const sl of allSlots) {
      sumX += sl.anchorX;
      sumZ += sl.anchorZ;
    }
    const cxRing = sumX / allSlots.length;
    const czRing = sumZ / allSlots.length;
    // Ascending atan2(z - cz, x - cx) walks clockwise when viewing XZ plane from +Y (North = -Z)
    allSlots.sort((a, b) => Math.atan2(a.anchorZ - czRing, a.anchorX - cxRing) - Math.atan2(b.anchorZ - czRing, b.anchorX - cxRing));

    // Each straight harbor sits in a notch ("Mulde") with 3 coastal settlement vertices:
    //   Left   (-5.2, -0.7) -> reachable from Center + Left  (*HavenLeft)
    //   Center ( 0.0, -3.7) -> center vertex
    //   Right  (+5.2, -0.7) -> reachable from Center + Right (*HavenRight)
    // CornerWithHaven sits on a corner and occupies both flank vertices (-3.0, -1.5) and (+3.0, -1.5).
    const getStraightNotchVertices = (sl) => {
      const rotY = Math.atan2(-sl.inwardX, -sl.inwardZ);
      const hx = sl.anchorX + sl.inwardX * HARBOR_INWARD_OFFSET;
      const hz = sl.anchorZ + sl.inwardZ * HARBOR_INWARD_OFFSET;
      const toWorld = (lx, lz) => {
        const p = rotateXZ(lx, lz, rotY);
        return { x: hx + p.x, z: hz + p.z };
      };
      return {
        rotY,
        hx,
        hz,
        center: toWorld(0, -3.7),
        left: toWorld(-5.2, -0.7),
        right: toWorld(5.2, -0.7),
      };
    };

    const assignedKind = new Map();
    const forcedSides = new Map();
    const assignedHarborType = new Map();

    if (noOuterHarbors) {
      if (Array.isArray(outerHarborTargets) && outerHarborTargets.length > 0) {
        const usedStraight = new Set();
        for (const target of outerHarborTargets) {
          const hs = rawHexSlots[target.hexSlotIndex];
          if (!hs) continue;
          const tx = hs.x + target.edgeDx;
          const tz = hs.z + target.edgeDz;
          let bestIdx = -1;
          let bestSide = 'Left';
          let bestDist = Infinity;
          allSlots.forEach((sl, idx) => {
            if (sl.isCorner || usedStraight.has(idx)) return;
            const g = getStraightNotchVertices(sl);
            const lmX = (g.center.x + g.left.x) * 0.5;
            const lmZ = (g.center.z + g.left.z) * 0.5;
            const rmX = (g.center.x + g.right.x) * 0.5;
            const rmZ = (g.center.z + g.right.z) * 0.5;
            const dLeft = Math.hypot(lmX - tx, lmZ - tz);
            const dRight = Math.hypot(rmX - tx, rmZ - tz);
            if (dLeft < bestDist) {
              bestDist = dLeft;
              bestIdx = idx;
              bestSide = 'Left';
            }
            if (dRight < bestDist) {
              bestDist = dRight;
              bestIdx = idx;
              bestSide = 'Right';
            }
          });
          if (bestIdx >= 0 && bestDist < 5.5) {
            usedStraight.add(bestIdx);
            assignedKind.set(bestIdx, harborTypeToHavenKind(target.type));
            forcedSides.set(bestIdx, bestSide);
            assignedHarborType.set(bestIdx, target.type);
          }
        }
      }
    } else {
      const nSlots = allSlots.length;
      const pool = buildHarborPool(nSlots, presetId, rng);
      const nHarbors = pool.length;
      const rotOffset = Math.floor(rng() * nSlots);
      const selectedIndices = new Set();
      for (let i = 0; i < nHarbors; i++) {
        const idx = (Math.round((i * nSlots) / nHarbors) + rotOffset) % nSlots;
        selectedIndices.add(idx);
      }

      // Separate generic 3:1 harbors (required for CornerWithHaven) and 2:1 resource harbors
      const genericKinds = pool.filter((k) => k === 'Haven');
      const otherKinds = pool.filter((k) => k !== 'Haven');

      const cornerChosen = [];
      const straightChosen = [];
      allSlots.forEach((sl, idx) => {
        if (!selectedIndices.has(idx)) return;
        if (sl.isCorner) cornerChosen.push(idx);
        else straightChosen.push(idx);
      });

      for (const idx of cornerChosen) {
        if (genericKinds.length > 0) {
          assignedKind.set(idx, genericKinds.pop());
        } else {
          selectedIndices.delete(idx);
        }
      }

      const remainingPool = shuffleArray([...genericKinds, ...otherKinds], rng);
      shuffleArray([...straightChosen], rng).forEach((idx, i) => {
        if (i < remainingPool.length) {
          assignedKind.set(idx, remainingPool[i]);
        } else {
          selectedIndices.delete(idx);
        }
      });
    }

    const getCornerFlankVertices = (sl) => {
      const toWorld = (lx, lz) => {
        const p = rotateXZ(lx, lz, sl.rotY);
        return { x: sl.anchorX + p.x, z: sl.anchorZ + p.z };
      };
      return [toWorld(-3.0, -1.5), toWorld(3.0, -1.5)];
    };

    const occupiedVertices = [];
    allSlots.forEach((sl, idx) => {
      if (sl.isCorner) {
        const hasHaven = assignedKind.has(idx);
        const havenKey = hasHaven ? 'CornerWithHaven' : 'CornerWithoutHaven';
        if (hasHaven) {
          occupiedVertices.push(...getCornerFlankVertices(sl));
        }
        const info = havensMeta[havenKey];
        if (info) {
          rawApexes.push({
            key: havenKey,
            havenKey,
            matchKey: `${sl.slotId}:${havenKey}`,
            x: sl.anchorX,
            y: 0,
            z: sl.anchorZ,
            rotY: sl.rotY,
            info,
          });
        }
      }
    });

    // Precompute candidate notch vertices of all straight slots that will get a harbor
    const straightHarborGeom = new Map();
    allSlots.forEach((sl, idx) => {
      if (!sl.isCorner && assignedKind.has(idx)) {
        straightHarborGeom.set(idx, getStraightNotchVertices(sl));
      }
    });

    const isVertexNearAny = (v, list, threshold = 2.2) =>
      list.some((o) => Math.hypot(v.x - o.x, v.z - o.z) < threshold);

    const countPendingSharing = (selfIdx, v) => {
      let count = 0;
      for (const [otherIdx, g] of straightHarborGeom.entries()) {
        if (otherIdx === selfIdx) continue;
        if (
          Math.hypot(v.x - g.left.x, v.z - g.left.z) < 2.2 ||
          Math.hypot(v.x - g.right.x, v.z - g.right.z) < 2.2 ||
          Math.hypot(v.x - g.center.x, v.z - g.center.z) < 2.2
        ) {
          count++;
        }
      }
      return count;
    };

    allSlots.forEach((sl, idx) => {
      if (sl.isCorner) return;
      const baseKind = assignedKind.get(idx);
      let havenKey = 'NoHaven';
      let hx;
      let hz;
      let rotY;

      if (baseKind) {
        const g = straightHarborGeom.get(idx);
        hx = g.hx;
        hz = g.hz;
        rotY = g.rotY;

        let side = forcedSides.get(idx);
        if (!side) {
          const leftBlocked = isVertexNearAny(g.left, occupiedVertices);
          const rightBlocked = isVertexNearAny(g.right, occupiedVertices);
          if (leftBlocked && !rightBlocked) {
            side = 'Right';
          } else if (rightBlocked && !leftBlocked) {
            side = 'Left';
          } else {
            const leftShared = countPendingSharing(idx, g.left);
            const rightShared = countPendingSharing(idx, g.right);
            if (leftShared < rightShared) side = 'Left';
            else if (rightShared < leftShared) side = 'Right';
            else side = rng() < 0.5 ? 'Left' : 'Right';
          }
        }

        occupiedVertices.push(g.center, side === 'Left' ? g.left : g.right);
        havenKey = `${baseKind}${side}`;
        if (assignedHarborType.has(idx)) {
          rawPlacedHarborBadges.push({
            x: hx,
            y: HARBOR_Y + 1.4,
            z: hz,
            type: assignedHarborType.get(idx),
          });
        }
      } else {
        hx = sl.anchorX + sl.inwardX * HARBOR_INWARD_OFFSET;
        hz = sl.anchorZ + sl.inwardZ * HARBOR_INWARD_OFFSET;
        rotY = Math.atan2(-sl.inwardX, -sl.inwardZ);
      }

      const info = havensMeta[havenKey];
      if (!info) return;
      rawHarbors.push({
        key: havenKey,
        havenKey,
        matchKey: `harbor:${sl.slotId}:${havenKey}`,
        x: hx,
        y: HARBOR_Y,
        z: hz,
        rotY,
        info,
      });
    });
  }

  // 4. Compute combined assembly bounds & center everything at (0, 0)
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const item of [...rawStrips, ...rawBorders, ...rawApexes, ...rawHarbors]) {
    accumulateBounds(bounds, item.info?.bounds, item.x, item.z, item.rotY);
  }
  const cx = Number.isFinite(bounds.minX) ? (bounds.minX + bounds.maxX) * 0.5 : 0;
  const cz = Number.isFinite(bounds.minZ) ? (bounds.minZ + bounds.maxZ) * 0.5 : 0;

  const shiftItem = (it) => ({
    key: it.key,
    matchKey: it.matchKey,
    borderKey: it.borderKey,
    havenKey: it.havenKey,
    x: it.x - cx,
    y: it.y,
    z: it.z - cz,
    rotY: it.rotY,
  });

  const stripPlacements = rawStrips.map(shiftItem);
  const borderPlacements = rawBorders.map(shiftItem);
  const apexPlacements = rawApexes.map(shiftItem);
  const harborPlacements = rawHarbors.map(shiftItem);

  const hexSlots = [];
  for (const s of rawStrips) {
    const stripSlots = s.info?.hexSlots || [];
    for (const hs of stripSlots) {
      hexSlots.push({
        x: s.x - cx + hs.x,
        y: hs.y ?? 0,
        z: s.z - cz + hs.z,
      });
    }
  }

  const outerHarborBadges = rawPlacedHarborBadges.map((b) => ({
    x: b.x - cx,
    y: b.y,
    z: b.z - cz,
    type: b.type,
  }));

  return {
    stripPlacements,
    borderPlacements,
    apexPlacements,
    harborPlacements,
    outerHarborBadges,
    hexSlots,
    bounds: {
      minX: bounds.minX - cx,
      maxX: bounds.maxX - cx,
      minZ: bounds.minZ - cz,
      maxZ: bounds.maxZ - cz,
    },
  };
}
