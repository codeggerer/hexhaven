import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  createRemappedCardCanvas,
  getColorMode,
  getPlayerDisplayHex,
  getTerrainMaterialOverride,
} from './colorAccessibility.js';

const loader = new GLTFLoader();

function loadGLTF(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

/**
 * Groups repeated glTF nodes sharing (geometry, material) into THREE.InstancedMesh
 * so 2,000+ 3D bricks render in ~90 draw calls at 60 FPS.
 */
function getLayoutPartKey(obj, mat) {
  const baseName = (obj.name || '').replace(/_instance_\d+$/, '');
  const matName = mat.name || '';
  const colorHex = mat.color ? mat.color.getHexString() : '';
  const vCount = obj.geometry?.attributes?.position?.count || 0;
  return `${baseName}|${matName}|${colorHex}|${vCount}`;
}

export function resetLayoutTransforms(group) {
  if (!group) return;
  for (const im of group.children) {
    const base = im.userData?.baseMatrices;
    if (!im.isInstancedMesh || !base) continue;
    for (let i = 0; i < base.length; i++) {
      im.setMatrixAt(i, base[i]);
    }
    im.instanceMatrix.needsUpdate = true;
  }
  group.visible = true;
}

export function buildLayoutMorphPlan(group34, group56) {
  const collectItems = (group) => {
    const items = [];
    for (const im of group.children) {
      if (!im.isInstancedMesh || !im.userData?.baseDecomp) continue;
      const decomp = im.userData.baseDecomp;
      for (let idx = 0; idx < decomp.length; idx++) {
        items.push({
          im,
          idx,
          partKey: im.userData.partKey,
          ...decomp[idx],
        });
      }
    }
    return items;
  };

  const items34 = collectItems(group34);
  const items56 = collectItems(group56);
  const byPart56 = new Map();
  for (let i = 0; i < items56.length; i++) {
    const pk = items56[i].partKey;
    if (!byPart56.has(pk)) byPart56.set(pk, []);
    byPart56.get(pk).push(i);
  }

  const used56 = new Uint8Array(items56.length);
  const matchedPairs = [];
  const unmatched34 = [];

  for (const a of items34) {
    const candidates = byPart56.get(a.partKey);
    if (!candidates) {
      unmatched34.push(a);
      continue;
    }

    const shifts = a.pos.x < -0.05 ? [-9.0] : a.pos.x > 0.05 ? [9.0] : [-9.0, 9.0];
    let bestIdx = -1;
    let bestDistSq = 0.45 * 0.45;

    for (const sx of shifts) {
      const tx = a.pos.x + sx;
      const ty = a.pos.y;
      const tz = a.pos.z;
      for (const bIdx of candidates) {
        if (used56[bIdx]) continue;
        const b = items56[bIdx];
        if (Math.abs(a.quat.dot(b.quat)) < 0.992) continue;
        const dx = b.pos.x - tx;
        const dy = b.pos.y - ty;
        const dz = b.pos.z - tz;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = bIdx;
        }
      }
    }

    if (bestIdx >= 0) {
      used56[bestIdx] = 1;
      matchedPairs.push({ a, b: items56[bestIdx] });
    } else {
      unmatched34.push(a);
    }
  }

  const unmatched56 = [];
  for (let i = 0; i < items56.length; i++) {
    if (!used56[i]) unmatched56.push(items56[i]);
  }

  return { matchedPairs, unmatched34, unmatched56 };
}

export function optimizeLayoutGroup(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mat = obj.material;
    const key = `${obj.geometry.uuid}|${mat.uuid}`;
    if (!groups.has(key)) {
      groups.set(key, {
        geometry: obj.geometry,
        material: mat,
        partKey: getLayoutPartKey(obj, mat),
        matrices: [],
      });
    }
    groups.get(key).matrices.push(obj.matrixWorld.clone());
  });

  const out = new THREE.Group();
  for (const entry of groups.values()) {
    const { geometry, material, partKey, matrices } = entry;
    const isWater = Boolean(material.transparent);
    material.side = THREE.FrontSide;
    if (isWater) {
      // DepthWrite + FrontSide keeps translucent bricks crisp over opaque bricks beneath without flickering
      material.depthWrite = true;
      material.roughness = 0.08;
      material.metalness = 0.05;
      material.envMapIntensity = 0.8;
    }

    const order = isWater ? (material.name.includes('Trans_Light') ? 3 : 2) : 0;

    const im = new THREE.InstancedMesh(geometry, material, matrices.length);
    const baseDecomp = [];
    for (let i = 0; i < matrices.length; i++) {
      im.setMatrixAt(i, matrices[i]);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      matrices[i].decompose(pos, quat, scale);
      baseDecomp.push({ pos, quat, scale });
    }
    im.userData.partKey = partKey;
    im.userData.baseMatrices = matrices;
    im.userData.baseDecomp = baseDecomp;
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    // Prevent Three.js from frustum-culling the entire InstancedMesh when zooming near borders
    im.frustumCulled = false;
    im.castShadow = !isWater;
    im.receiveShadow = true;
    if (isWater) im.renderOrder = order;
    out.add(im);
  }
  return out;
}

function configureStandardModel(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mat = obj.material;
    const isTrans = Boolean(mat.transparent);
    mat.side = THREE.FrontSide;
    obj.castShadow = !isTrans;
    obj.receiveShadow = true;
    if (isTrans) {
      mat.depthWrite = true;
      mat.roughness = 0.08;
      mat.metalness = 0.05;
      mat.envMapIntensity = 0.8;
      obj.renderOrder = 3;
    }
  });
  return root;
}

const DEV_ENGINE_TO_GLB = {
  knight: 'ritter',
  ritter: 'ritter',
  vp: 'siegpunkt',
  siegpunkt: 'siegpunkt',
  roadBuilding: 'strassenbau',
  strassenbau: 'strassenbau',
  yearOfPlenty: 'erfindung',
  erfindung: 'erfindung',
  monopoly: 'monopol',
  monopol: 'monopol',
};

export class AssetStore {
  constructor() {
    this.boardSlots = null;
    this.cardSlots = null;
    this.layouts = new Map();
    this.hexes = new Map();
    this.tokens = new Map();
    this.questionToken = null;
    this.robber = null;
    this.road = null;
    this.ship = null;
    this.plainChip = null;
    this.chips = new Map();
    this.settlements = [];
    this.cities = [];
    this.playerMaterials = new Map();
    this._wcagCardTexCache = new Map();
    this.cardTray = null;
    this.cardBacks = { single: null, double: null, large: null };
    this.cardResources = { thin: new Map(), thick: new Map() };
    this.cardDevs = { thin: new Map(), thick: new Map() };
    this.cardAwards = { thin: new Map(), thick: new Map() };
    this.scaffoldingMeta = null;
    this._scaffoldingMetaPromise = null;
    this._scaffoldingTemplates = new Map();
    this._scaffoldingPromises = new Map();
  }

  async loadAll(onProgress) {
    const [resp, cardResp] = await Promise.all([
      fetch('./data/board_slots.json'),
      fetch('./data/card_slots.json'),
    ]);
    if (!resp.ok) throw new Error('Konnte board_slots.json nicht laden');
    if (!cardResp.ok) throw new Error('Konnte card_slots.json nicht laden');
    this.boardSlots = await resp.json();
    this.cardSlots = await cardResp.json();

    // Build opaque player materials
    const activeMode = getColorMode();
    for (const [pid, info] of Object.entries(this.boardSlots.playerColors)) {
      const color = new THREE.Color(getPlayerDisplayHex(pid, info.hex, activeMode));
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.34,
        metalness: 0.0,
        side: THREE.DoubleSide,
      });
      mat.userData.baseHex = info.hex;
      this.playerMaterials.set(pid, mat);
    }

    const tasks = [];
    const register = (label, promise) => {
      tasks.push({ label, promise });
    };

    register('3–4 Spieler Layout', loadGLTF('./assets/models/layout_3_4.glb').then((g) => {
      this.layouts.set('3-4', optimizeLayoutGroup(g.scene));
    }));
    register('5–6 Spieler Layout', loadGLTF('./assets/models/layout_5_6.glb').then((g) => {
      this.layouts.set('5-6', optimizeLayoutGroup(g.scene));
    }));

    for (const res of ['erz', 'holz', 'lehm', 'schaf', 'weizen', 'wueste', 'meer', 'meer_cutout', 'goldfluss', 'nebel']) {
      register(`Landschaft: ${res}`, loadGLTF(`./assets/models/hex_${res}.glb`).then((g) => {
        this.hexes.set(res, configureStandardModel(g.scene));
      }));
    }

    for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]) {
      register(`Zahlenchip ${n}`, loadGLTF(`./assets/models/token_${n}.glb`).then((g) => {
        this.tokens.set(n, configureStandardModel(g.scene));
      }));
    }

    register('Räuber', loadGLTF('./assets/models/robber.glb').then((g) => {
      this.robber = configureStandardModel(g.scene);
    }));

    register('Fragezeichen-Chip', loadGLTF('./assets/models/question.glb').then((g) => {
      this.questionToken = configureStandardModel(g.scene);
    }));

    register('Straße', loadGLTF('./assets/models/road.glb').then((g) => {
      this.road = configureStandardModel(g.scene);
    }));

    register('Schiff', loadGLTF('./assets/models/ship.glb').then((g) => {
      this.ship = configureStandardModel(g.scene);
    }));

    register('Spieler-Chip', loadGLTF('./assets/models/chip_plain.glb').then((g) => {
      this.plainChip = configureStandardModel(g.scene);
    }));

    for (const [chipKey, chipFile] of [
      ['fabric', 'chip_fabric'],
      ['pirate', 'chip_pirate'],
      ['vp', 'chip_vp'],
    ]) {
      register(`Chip (${chipKey})`, loadGLTF(`./assets/models/${chipFile}.glb`).then((g) => {
        this.chips.set(chipKey, configureStandardModel(g.scene));
      }));
    }

    for (let i = 0; i < 5; i++) {
      register(`Siedlung ${i + 1}`, loadGLTF(`./assets/models/settlement_${i}.glb`).then((g) => {
        this.settlements[i] = configureStandardModel(g.scene);
      }));
    }

    for (let i = 0; i < 4; i++) {
      register(`Stadt ${i + 1}`, loadGLTF(`./assets/models/city_${i}.glb`).then((g) => {
        this.cities[i] = configureStandardModel(g.scene);
      }));
    }

    register('Kartenablage', loadGLTF('./assets/models/card_tray.glb').then((g) => {
      this.cardTray = configureStandardModel(g.scene);
    }));

    for (const [bKey, fname] of [
      ['single', 'back_single'],
      ['double', 'back_double'],
      ['large', 'back_large'],
    ]) {
      register(`Kartenrückseite (${bKey})`, loadGLTF(`./assets/models/cards/${fname}.glb`).then((g) => {
        this.cardBacks[bKey] = configureStandardModel(g.scene);
      }));
    }

    for (const res of ['holz', 'lehm', 'schaf', 'weizen', 'erz', 'ereigniskarte']) {
      for (const variant of ['thin', 'thick']) {
        register(`Karte ${res}`, loadGLTF(`./assets/models/cards/res_${res}_${variant}.glb`).then((g) => {
          this.cardResources[variant].set(res, configureStandardModel(g.scene));
        }));
      }
    }

    for (const dev of ['ritter', 'siegpunkt', 'strassenbau', 'erfindung', 'monopol']) {
      for (const variant of ['thin', 'thick']) {
        register(`Ereignis ${dev}`, loadGLTF(`./assets/models/cards/dev_${dev}_${variant}.glb`).then((g) => {
          this.cardDevs[variant].set(dev, configureStandardModel(g.scene));
        }));
      }
    }

    for (const aw of ['handelsroute', 'rittermacht']) {
      for (const variant of ['thin', 'thick']) {
        register(`Sonderkarte ${aw}`, loadGLTF(`./assets/models/cards/award_${aw}_${variant}.glb`).then((g) => {
          this.cardAwards[variant].set(aw, configureStandardModel(g.scene));
        }));
      }
    }

    let done = 0;
    const total = tasks.length;
    await Promise.all(
      tasks.map((t) =>
        t.promise.then(() => {
          done++;
          if (onProgress) onProgress(done / total, `Geladen: ${t.label} (${done}/${total})`);
        })
      )
    );
    this.applyColorMode(getColorMode());
  }

  applyColorMode(mode = getColorMode()) {
    for (const [pid, mat] of this.playerMaterials.entries()) {
      const baseHex = mat.userData?.baseHex || this.boardSlots?.playerColors?.[pid]?.hex || '#94A3B8';
      mat.color.set(getPlayerDisplayHex(pid, baseHex, mode));
    }
    for (const [resource, hexTemplate] of this.hexes.entries()) {
      hexTemplate.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          if (!mat.userData.origColor && mat.color) {
            mat.userData.origColor = mat.color.clone();
          }
          const override = getTerrainMaterialOverride(resource, mat.name, mode);
          if (override) {
            mat.color.set(override);
          } else if (mat.userData.origColor) {
            mat.color.copy(mat.userData.origColor);
          }
        }
      });
    }
    for (const variant of ['thin', 'thick']) {
      for (const [resource, cardTemplate] of this.cardResources[variant].entries()) {
        cardTemplate.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!mat || !mat.map) continue;
            if (!mat.userData.origMap) {
              mat.userData.origMap = mat.map;
            }
            const origMap = mat.userData.origMap;
            if (mode === 'default') {
              if (mat.map !== origMap) {
                mat.map = origMap;
                mat.needsUpdate = true;
              }
              continue;
            }
            const cacheKey = `${resource}|${variant}|${mode}|${origMap.uuid}`;
            let remappedTex = this._wcagCardTexCache.get(cacheKey);
            if (!remappedTex) {
              const canvas = createRemappedCardCanvas(origMap.image, resource, mode);
              if (canvas) {
                remappedTex = new THREE.CanvasTexture(canvas);
                remappedTex.colorSpace = origMap.colorSpace;
                remappedTex.flipY = origMap.flipY;
                remappedTex.wrapS = origMap.wrapS;
                remappedTex.wrapT = origMap.wrapT;
                remappedTex.anisotropy = origMap.anisotropy;
                remappedTex.needsUpdate = true;
              } else {
                remappedTex = origMap;
              }
              this._wcagCardTexCache.set(cacheKey, remappedTex);
            }
            if (mat.map !== remappedTex) {
              mat.map = remappedTex;
              mat.needsUpdate = true;
            }
          }
        });
      }
    }
  }

  clonePlayerPiece(template, playerId, isHover = false) {
    const clone = template.clone(true);
    let mat = this.playerMaterials.get(playerId);
    if (!mat) {
      const legacyHex = { gelb: '#F2CD37', schwarz: '#1B222A', braun: '#63371B' }[playerId] || '#94A3B8';
      mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(getPlayerDisplayHex(playerId, legacyHex)),
        roughness: 0.34,
        metalness: 0.0,
        side: THREE.DoubleSide,
      });
      mat.userData.baseHex = legacyHex;
      this.playerMaterials.set(playerId, mat);
    }
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.material = mat;
      obj.castShadow = !isHover;
      obj.receiveShadow = !isHover;
    });
    return clone;
  }

  cloneRobber(isHover = false) {
    const clone = this.robber.clone(true);
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = !isHover;
      obj.receiveShadow = !isHover;
    });
    return clone;
  }

  getResourceCardTemplate(res, thick = true) {
    return this.cardResources[thick ? 'thick' : 'thin'].get(res) || this.cardBacks.double;
  }

  getDevCardTemplate(devType, thick = true) {
    const key = DEV_ENGINE_TO_GLB[devType] || devType;
    return this.cardDevs[thick ? 'thick' : 'thin'].get(key) || this.cardResources[thick ? 'thick' : 'thin'].get('ereigniskarte');
  }

  getAwardCardTemplate(awardType, thick = true) {
    const key = awardType === 'longestRoad' ? 'handelsroute' : awardType === 'largestArmy' ? 'rittermacht' : awardType;
    return this.cardAwards[thick ? 'thick' : 'thin'].get(key);
  }

  cloneCard(template, castShadow = true) {
    const clone = template.clone(true);
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = castShadow;
      obj.receiveShadow = true;
    });
    return clone;
  }

  async loadScaffoldingMeta() {
    if (this.scaffoldingMeta) return this.scaffoldingMeta;
    if (!this._scaffoldingMetaPromise) {
      this._scaffoldingMetaPromise = fetch(`./data/scaffolding_meta.json?t=${Date.now()}`, { cache: 'no-store' })
        .then((r) => r.json())
        .then((meta) => {
          this.scaffoldingMeta = meta;
          return meta;
        });
    }
    return this._scaffoldingMetaPromise;
  }

  async _loadScaffoldingModel(cacheKey, relModelPath, errorLabel) {
    if (this._scaffoldingTemplates.has(cacheKey)) {
      return this._scaffoldingTemplates.get(cacheKey);
    }
    if (this._scaffoldingPromises.has(cacheKey)) {
      return this._scaffoldingPromises.get(cacheKey);
    }
    const p = this.loadScaffoldingMeta().then(async (meta) => {
      if (!relModelPath) throw new Error(`Unknown scaffolding asset: ${errorLabel}`);
      const ver = meta?.version ? `?v=${meta.version}` : '';
      const g = await loadGLTF(`./${relModelPath}${ver}`);
      const optimized = optimizeLayoutGroup(g.scene);
      this._scaffoldingTemplates.set(cacheKey, optimized);
      return optimized;
    });
    this._scaffoldingPromises.set(cacheKey, p);
    return p;
  }

  async loadScaffoldingStrip(stripKey) {
    const meta = await this.loadScaffoldingMeta();
    return this._loadScaffoldingModel(`strip:${stripKey}`, meta?.strips?.[stripKey]?.model, `strip:${stripKey}`);
  }

  async loadScaffoldingBorder(borderKey) {
    const meta = await this.loadScaffoldingMeta();
    return this._loadScaffoldingModel(`border:${borderKey}`, meta?.borders?.[borderKey]?.model, `border:${borderKey}`);
  }

  async loadScaffoldingHaven(havenKey) {
    const meta = await this.loadScaffoldingMeta();
    return this._loadScaffoldingModel(`haven:${havenKey}`, meta?.havens?.[havenKey]?.model, `haven:${havenKey}`);
  }

  cloneLayoutStrip(template) {
    const out = new THREE.Group();
    for (const im of template.children) {
      if (!im.isInstancedMesh) continue;
      const cloneIm = new THREE.InstancedMesh(im.geometry, im.material, im.count);
      const base = im.userData?.baseMatrices;
      if (base) {
        for (let i = 0; i < base.length; i++) {
          cloneIm.setMatrixAt(i, base[i]);
        }
      } else {
        cloneIm.instanceMatrix.copy(im.instanceMatrix);
      }
      cloneIm.userData.baseMatrices = base;
      cloneIm.userData.baseDecomp = im.userData?.baseDecomp;
      cloneIm.userData.partKey = im.userData?.partKey;
      cloneIm.instanceMatrix.needsUpdate = true;
      cloneIm.frustumCulled = false;
      cloneIm.castShadow = im.castShadow;
      cloneIm.receiveShadow = im.receiveShadow;
      cloneIm.renderOrder = im.renderOrder;
      out.add(cloneIm);
    }
    return out;
  }
}

export function resetScaffoldTransforms(scaffoldRoot) {
  if (!scaffoldRoot) return;
  for (const stripGroup of scaffoldRoot.children) {
    resetLayoutTransforms(stripGroup);
  }
  scaffoldRoot.visible = true;
}

export function computeStripLcsPairs(fromKeys, toKeys) {
  const m = fromKeys.length;
  const n = toKeys.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (fromKeys[i] === toKeys[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (fromKeys[i] === toKeys[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

export function buildScaffoldMorphPlan(fromEntries = [], toEntries = []) {
  const fromKeys = fromEntries.map((e) => e.matchKey || e.key);
  const toKeys = toEntries.map((e) => e.matchKey || e.key);
  const matchedStripPairs = computeStripLcsPairs(fromKeys, toKeys);
  const usedFrom = new Set(matchedStripPairs.map((p) => p[0]));
  const usedTo = new Set(matchedStripPairs.map((p) => p[1]));

  const matchedBricks = [];
  const tmpStartWorld = new THREE.Vector3();
  const tmpEndWorld = new THREE.Vector3();
  const tmpTQuatInv = new THREE.Quaternion();
  const tmpRelQuat = new THREE.Quaternion();

  for (const [fi, ti] of matchedStripPairs) {
    const fEntry = fromEntries[fi];
    const tEntry = toEntries[ti];
    const fPos = fEntry.group.position;
    const tPos = tEntry.group.position;
    const fQuat = fEntry.group.quaternion;
    const tQuat = tEntry.group.quaternion;
    tmpTQuatInv.copy(tQuat).invert();
    tmpRelQuat.copy(tmpTQuatInv).multiply(fQuat);

    const fChildren = fEntry.group.children;
    const tChildren = tEntry.group.children;
    for (let mIdx = 0; mIdx < tChildren.length; mIdx++) {
      const fIm = fChildren[mIdx];
      const tIm = tChildren[mIdx];
      const fDecomp = fIm?.userData?.baseDecomp;
      const tDecomp = tIm?.userData?.baseDecomp;
      if (!fIm?.isInstancedMesh || !tIm?.isInstancedMesh || !fDecomp || !tDecomp) continue;
      const count = Math.min(fDecomp.length, tDecomp.length);
      for (let idx = 0; idx < count; idx++) {
        const fd = fDecomp[idx];
        const td = tDecomp[idx];
        tmpStartWorld.copy(fd.pos).applyQuaternion(fQuat).add(fPos);
        tmpEndWorld.copy(td.pos).applyQuaternion(tQuat).add(tPos);
        const localStartPos = tmpStartWorld.clone().sub(tPos).applyQuaternion(tmpTQuatInv);
        const localStartQuat = tmpRelQuat.clone().multiply(fd.quat);
        matchedBricks.push({
          start: {
            im: fIm,
            idx,
            pos: localStartPos,
            quat: localStartQuat,
            scale: fd.scale,
            worldX: tmpStartWorld.x,
            worldZ: tmpStartWorld.z,
          },
          end: {
            im: tIm,
            idx,
            pos: td.pos,
            quat: td.quat,
            scale: td.scale,
            worldX: tmpEndWorld.x,
            worldZ: tmpEndWorld.z,
          },
        });
      }
    }
  }

  const collectStripBricks = (entry) => {
    const items = [];
    const ePos = entry.group.position;
    const eQuat = entry.group.quaternion;
    const wPos = new THREE.Vector3();
    for (const im of entry.group.children) {
      const decomp = im?.userData?.baseDecomp;
      if (!im?.isInstancedMesh || !decomp) continue;
      for (let idx = 0; idx < decomp.length; idx++) {
        const d = decomp[idx];
        wPos.copy(d.pos).applyQuaternion(eQuat).add(ePos);
        items.push({
          im,
          idx,
          pos: d.pos,
          quat: d.quat,
          scale: d.scale,
          worldX: wPos.x,
          worldZ: wPos.z,
        });
      }
    }
    return items;
  };

  const unmatchedFrom = [];
  fromEntries.forEach((entry, idx) => {
    if (!usedFrom.has(idx)) unmatchedFrom.push(...collectStripBricks(entry));
  });

  const unmatchedTo = [];
  toEntries.forEach((entry, idx) => {
    if (!usedTo.has(idx)) unmatchedTo.push(...collectStripBricks(entry));
  });

  return { matchedBricks, unmatchedFrom, unmatchedTo };
}
