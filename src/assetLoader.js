import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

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
    if (material.name.includes('Trans_Dark_Blue')) material.color.set('#355c63');
    if (!isWater && material.color && material.color.b > material.color.r * 1.3 && material.color.b > material.color.g * 1.15) {
      material.color.set('#536c70');
    }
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
    this.settlements = [];
    this.cities = [];
    this.playerMaterials = new Map();
    this.cardTray = null;
    this.cardBacks = { single: null, double: null, large: null };
    this.cardResources = { thin: new Map(), thick: new Map() };
    this.cardDevs = { thin: new Map(), thick: new Map() };
    this.cardAwards = { thin: new Map(), thick: new Map() };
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
    for (const [pid, info] of Object.entries(this.boardSlots.playerColors)) {
      const color = new THREE.Color(info.hex);
      this.playerMaterials.set(
        pid,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.34,
          metalness: 0.0,
          side: THREE.DoubleSide,
        })
      );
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

    for (const res of ['erz', 'holz', 'lehm', 'schaf', 'weizen', 'wueste']) {
      register(`Landschaft: ${res}`, loadGLTF(`./assets/models/hex_${res}.glb`).then((g) => {
        this.hexes.set(res, configureStandardModel(g.scene));
      }));
    }

    for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]) {
      register(`Zahlenchip ${n}`, loadGLTF(`./assets/models/token_${n}.glb`).then((g) => {
        const token = configureStandardModel(g.scene);
        // Preserve the model's printed number and pips; strengthen their ink/paper contrast.
        token.traverse((mesh) => {
          if (!mesh.isMesh) return;
          const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((original) => {
            if (!original.map?.image) return original;
            const material = original.clone();
            const image = original.map.image;
            const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
            const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
            for (let i = 0; i < pixels.data.length; i += 4) {
              const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
              const red = r > g * 1.35 && r > b * 1.2;
              const coverage = Math.max(0, Math.min(1, 1 - g / 209));
              pixels.data[i] = Math.round(255 + ((red ? 130 : 20) - 255) * coverage);
              pixels.data[i + 1] = Math.round(242 + ((red ? 20 : 24) - 242) * coverage);
              pixels.data[i + 2] = Math.round(207 + ((red ? 16 : 28) - 207) * coverage);
            }
            ctx.putImageData(pixels, 0, 0);
            material.map = original.map.clone(); material.map.image = canvas; material.map.needsUpdate = true;
            material.roughness = .9; material.metalness = 0; material.envMapIntensity = .2;
            return material;
          });
          mesh.material = Array.isArray(mesh.material) ? materials : materials[0];
        });
        this.tokens.set(n, token);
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
  }

  clonePlayerPiece(template, playerId, isHover = false) {
    const clone = template.clone(true);
    const mat = this.playerMaterials.get(playerId);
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
}
