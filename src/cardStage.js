import * as THREE from 'three';
import { RESOURCES, DEV_CARD_META, AWARD_META, totalCards, getActivePlayerId, getPlayerScore } from './gameEngine.js';
import { t, tDev, tAward } from './i18n.js';
import { getColorMode, getContrastInk, getPlayerDisplayHex, getPlayerSymbol, getResourceDisplayHex } from './colorAccessibility.js';

const TRAY_SLOT_MAP = [
  // Left tray (trayIdx 0): 3 slots [-7, 0, +7]
  { key: 'holz', kind: 'resource', trayIdx: 0, slotIdx: 0, dot: '#1b6b3a' },
  { key: 'lehm', kind: 'resource', trayIdx: 0, slotIdx: 1, dot: '#a8411f' },
  { key: 'schaf', kind: 'resource', trayIdx: 0, slotIdx: 2, dot: '#6ab029' },
  // Right tray (trayIdx 1): 3 slots [-7, 0, +7]
  { key: 'weizen', kind: 'resource', trayIdx: 1, slotIdx: 0, dot: '#eab308' },
  { key: 'erz', kind: 'resource', trayIdx: 1, slotIdx: 1, dot: '#64748b' },
  { key: 'ereigniskarte', kind: 'dev', trayIdx: 1, slotIdx: 2, dot: '#8f7d61' },
];

// Seat angles measured CLOCKWISE from Viewer (0° = bottom 6 o'clock).
const SEAT_ANGLES_BY_OPPONENTS = {
  0: [],
  1: [180],
  2: [138, 222],
  3: [122, 180, 238],
  4: [90, 136, 224, 270],
  5: [86, 133, 180, 227, 274],
};

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function makeTrayCountTexture(count, dotHex) {
  const w = 256;
  const h = 136;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // Clean pill background lying flat on the ocean directly beneath the slot
  const r = 46;
  const x = 22;
  const y = 20;
  const pw = w - 44;
  const ph = h - 40;
  ctx.fillStyle = 'rgba(10, 17, 28, 0.84)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + pw - r, y);
  ctx.quadraticCurveTo(x + pw, y, x + pw, y + r);
  ctx.lineTo(x + pw, y + ph - r);
  ctx.quadraticCurveTo(x + pw, y + ph, x + pw - r, y + ph);
  ctx.lineTo(x + r, y + ph);
  ctx.quadraticCurveTo(x, y + ph, x, y + ph - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();

  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.stroke();

  // Colored resource dot on left
  ctx.fillStyle = dotHex || '#ffffff';
  ctx.beginPath();
  ctx.arc(x + 48, y + ph * 0.5, 19, 0, Math.PI * 2);
  ctx.fill();

  // Bold number
  ctx.fillStyle = count > 0 ? '#ffffff' : 'rgba(255,255,255,0.45)';
  ctx.font = '800 58px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(count), x + pw * 0.62, y + ph * 0.52);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class CardStage {
  constructor({
    scene,
    camera,
    assets,
    modeKey = '3-4',
    onCardSound = null,
    onNeedsRender = null,
    badgeLayerEl = null,
    keepBadgesOnScreen = true,
    showSecretVpHint = true,
  }) {
    this.scene = scene;
    this.camera = camera;
    this.assets = assets;
    this.modeKey = modeKey;
    this.onCardSound = onCardSound;
    this.onNeedsRender = onNeedsRender;
    this._lastUpdateMoved = false;
    this.active = false;
    this.camViewMode = 'angle';
    this.keepBadgesOnScreen = keepBadgesOnScreen !== false;
    this.showSecretVpHint = showSecretVpHint !== false;

    this.rootGroup = new THREE.Group();
    this.trayGroup = new THREE.Group();
    this.stationGroup = new THREE.Group();
    this.tableGroup = new THREE.Group();
    this.viewerTableGroup = new THREE.Group();
    this.tableGroup.add(this.viewerTableGroup);
    this.flightGroup = new THREE.Group();
    this.rootGroup.add(this.trayGroup, this.stationGroup, this.tableGroup, this.flightGroup);
    this.scene.add(this.rootGroup);

    // Secondary overlay 3D scene for closer, crisper upright bottom hand fan + card inspect showcase
    this.handScene = new THREE.Scene();
    const initW = Math.max(1, window.innerWidth || 1280);
    const initH = Math.max(1, window.innerHeight || 720);
    this.handCamera = new THREE.PerspectiveCamera(34, initW / initH, 0.2, 160);
    this.handCamera.position.set(0, 11.4, 21.8);
    this.handCamera.lookAt(0, 0.7, 2.2);
    this._applyHandCameraProjection(initW, initH);
    this._setupHandLights();

    this.handFanGroup = new THREE.Group();
    this.handFanPlane = new THREE.Group();
    this.handFanPlane.position.set(0, -0.44, 7.42);
    this.handFanPlane.rotation.set(0.84, 0, 0);
    this.handFanGroup.add(this.handFanPlane);
    this.handDevGroup = new THREE.Group();
    this.handAwardGroup = new THREE.Group();
    this.inspectGroup = new THREE.Group();
    this.handScene.add(this.handFanGroup, this.handDevGroup, this.handAwardGroup, this.inspectGroup);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    // State tracking
    this.trays = [];
    this.traySlotStates = new Map();
    this.opponentStations = new Map();
    this.seatOrder = [];
    this.viewerPlayerId = null;
    this.localPlayerId = null;
    this.displayedHumanId = null;
    this.actionBarRight = false;
    this._lastStateRef = null;
    this._setupKey = '';
    this._humanAwardAnchorLocal = null;

    // Persistent animated fan items (never snap/clear on update!)
    this.humanCardMeshes = []; // { mesh, res, idx, basePos, baseRot, baseScale, hover }
    this.humanDevMeshes = []; // legacy overlay dev list (unused; dev cards sit on ocean floor in viewerTableGroup)
    this.viewerDevMeshes = []; // { mesh, card, basePos, hover }
    this._viewerDevSlotMap = new Map(); // cardId -> Vector3 floor world pos
    this._viewerNextDevSlotWorld = null;
    this._viewerAwardAnchorWorld = null;
    this._viewerKnightTopMesh = null;
    this._viewerAwardMeshes = new Map();
    this._viewerAwardItems = [];
    this.inspectingDevCardId = null;
    this.inspectingAwardType = null;
    this.inspectingKnightPlayerId = null;
    this.humanAwardMeshes = [];
    this.hoveredItem = null;
    this._lastHoverNotifyKey = '';
    this.discardSelectedCounts = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
    this.discardHighlightActive = false;
    this.selectedHandIndices = new Set();
    this._lastClickedHandIdx = null;
    this._lastClickedHandRes = null;
    this._lastClickedWasSelected = false;
    this._handDrag = null;
    this.canQuickTradeHand = null;
    this.onHandResourceDrag = null;
    this.hoverCostCounts = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
    this.hoverCostActive = false;
    this.activeBuildCostCounts = { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
    this.activeBuildCostActive = false;

    // Flight & gap reservation tracking
    this.flights = [];
    this.trayRefills = [];
    this.pendingResArrivals = new Map(); // pid -> { res -> count }
    this.pendingResDepartures = new Map(); // pid -> { res -> count } (kept visible until outgoing card launches)
    this._activeMonopolyHoldKey = null;
    this.pendingDevArrivals = new Map(); // pid -> count
    this.pendingBankHold = {}; // res -> count held in tray until delayed payout launch
    this.pendingDevDeckReturnHold = 0; // played progress card returning to bottom of devDeck
    this.pendingKnightHold = new Map(); // pid -> count held back while announced knight is flying to table
    this.incomingKnightTarget = new Map(); // pid -> count currently in flight to table (reserve space!)
    this.pendingAwardIds = new Set(); // awardType held back during reveal showcase / flight
    this.incomingAwardTargets = new Map(); // awardType -> newHolderId while flying to table (reserve space!)
    this.awardHolderOverrides = new Map(); // awardType -> prevHolderId held visually until delayed award transfer starts
    this.incomingGaps = new Map(); // pid -> array of { flightId, resKey, isDev }
    this._viewerIncomingKnightPose = null;

    this.inspectState = null;

    // Screen-projected player name / turn badges ONLY (no tray badges here — tray counts are 3D flat labels!)
    this.badgeLayerEl = badgeLayerEl || null;
    this.stationBadges = new Map();

    // Scratch math objects
    this._v3 = new THREE.Vector3();
    this._v3b = new THREE.Vector3();
    this._qStart = new THREE.Quaternion();
    this._qEnd = new THREE.Quaternion();
    this._qMid = new THREE.Quaternion();
    this._eulerTmp = new THREE.Euler();
    this._flightSeq = 0;
    this._batchSeq = 0;
    this._visualActivePid = null;
  }

  _setupHandLights() {
    const hemi = new THREE.HemisphereLight('#fffdf8', '#527d9e', 1.32);
    this.handScene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff6e5', 1.55);
    sun.position.set(14, 24, 22);
    this.handScene.add(sun);

    const fill = new THREE.DirectionalLight('#cce6ff', 0.5);
    fill.position.set(-18, 12, -10);
    this.handScene.add(fill);
  }

  _applyHandCameraProjection(width, height) {
    const aspect = Math.max(0.25, width / Math.max(1, height));
    const baseAspect = 1.45;
    let fov = 34;
    if (aspect < baseAspect) {
      const targetTanH = Math.tan(THREE.MathUtils.degToRad(34 * 0.5)) * baseAspect;
      const halfV = Math.atan(targetTanH / Math.max(0.55, aspect));
      fov = Math.min(54, Math.max(34, THREE.MathUtils.radToDeg(halfV * 2)));
    }
    this.handCamera.fov = fov;
    this.handCamera.aspect = aspect;
    this.handCamera.updateProjectionMatrix();
  }

  resize(width, height) {
    this._applyHandCameraProjection(width, height);
    if (this.active && this._lastStateRef) {
      this._layoutHumanBottomHand(this._lastStateRef, this._lastStateRef.players[this.displayedHumanId]);
    }
    this._syncInspectOverlayPosition();
  }

  setModeKey(modeKey) {
    if (this.modeKey === modeKey) return;
    this.modeKey = modeKey;
    if (this.active) {
      this._buildTrays();
      this._positionOpponentStations();
      if (this._lastStateRef) this._reconcileTrayStacks(this._lastStateRef);
    }
  }

  setRevealAllDevs(enabled) {
    const next = Boolean(enabled);
    if (this.revealAllDevs === next) return;
    this.revealAllDevs = next;
    if (this.active && this._lastStateRef) {
      this.syncState(this._lastStateRef);
    }
  }

  setCamViewMode(viewMode) {
    this.camViewMode = viewMode;
  }

  _notifyNeedsRender() {
    this._lastUpdateMoved = true;
    this.onNeedsRender?.();
  }

  setActive(active) {
    this.active = Boolean(active);
    this.rootGroup.visible = this.active;
    this.handScene.visible = this.active;
    if (this.badgeLayerEl) {
      this.badgeLayerEl.classList.toggle('hidden', !this.active);
    }
    if (!this.active) {
      this.clearAllVisuals();
    } else {
      this._ensureBadgeLayer();
      this._buildTrays();
    }
    this._notifyNeedsRender();
  }

  clearAllVisuals() {
    this.trayGroup.clear();
    this.stationGroup.clear();
    this.tableGroup.clear();
    this.viewerTableGroup.clear();
    this.viewerPropsGroup?.clear();
    this.viewerAwardsGroup?.clear();
    this.tableGroup.add(this.viewerTableGroup);
    this.viewerDevMeshes = [];
    this._viewerDevSlotMap.clear();
    this._viewerNextDevSlotWorld = null;
    this._viewerAwardAnchorWorld = null;
    this._viewerKnightTopMesh = null;
    this._viewerAwardMeshes = new Map();
    this._viewerAwardItems = [];
    this.inspectingDevCardId = null;
    this.inspectingAwardType = null;
    this.inspectingKnightPlayerId = null;
    this.flightGroup.clear();
    this.handFanPlane.clear();
    this.handDevGroup.clear();
    this.handAwardGroup.clear();
    this.inspectGroup.clear();
    this.trays = [];
    this.traySlotStates.clear();
    this.opponentStations.clear();
    this.humanCardMeshes = [];
    this.humanDevMeshes = [];
    this.humanAwardMeshes = [];
    this.flights = [];
    this.trayRefills = [];
    this.pendingResArrivals.clear();
    this.pendingResDepartures.clear();
    this._activeMonopolyHoldKey = null;
    this.pendingDevArrivals.clear();
    this.pendingBankHold = {};
    this.pendingDevDeckReturnHold = 0;
    this.pendingKnightHold.clear();
    this.incomingKnightTarget.clear();
    this.pendingAwardIds.clear();
    this.incomingAwardTargets.clear();
    this.awardHolderOverrides.clear();
    this.incomingGaps.clear();
    this._viewerIncomingKnightPose = null;
    this.inspectState = null;
    this.hoveredItem = null;
    this._lastHoverNotifyKey = '';
    this.onHoverChange?.(null);
    this.discardHighlightActive = false;
    this.revealAllDevs = false;
    this.selectedHandIndices.clear();
    this._lastClickedHandIdx = null;
    this._lastClickedHandRes = null;
    this._lastClickedWasSelected = false;
    this._handDrag = null;
    this.hoverCostActive = false;
    this._humanAwardAnchorLocal = null;
    this._setupKey = '';
    this._visualActivePid = null;
    if (this.badgeLayerEl) this.badgeLayerEl.innerHTML = '';
    this.stationBadges.clear();
    this._hideInspectPanelDOM();
  }

  /**
   * Cancel active flight animations and reset hold/gap counters without destroying built trays/meshes.
   */
  cancelPendingVisualFlights() {
    while (this.flightGroup.children.length > 0) {
      this.flightGroup.remove(this.flightGroup.children[0]);
    }
    this.flights = [];
    this.trayRefills = [];
    this.pendingResArrivals.clear();
    this.pendingResDepartures.clear();
    this._activeMonopolyHoldKey = null;
    this.pendingDevArrivals.clear();
    this.pendingBankHold = {};
    this.pendingDevDeckReturnHold = 0;
    this.pendingKnightHold.clear();
    this.incomingKnightTarget.clear();
    this.pendingAwardIds.clear();
    this.incomingAwardTargets.clear();
    this.awardHolderOverrides.clear();
    this.incomingGaps.clear();
    this._viewerIncomingKnightPose = null;
    this._notifyNeedsRender();
  }

  _getKnightFanMetrics(count, baseStepX, maxSpanX = Infinity) {
    const n = Math.max(1, count);
    let stepX = n <= 4 ? baseStepX : Math.max(0.58, baseStepX * Math.pow(4 / n, 0.55));
    if (n > 1 && Number.isFinite(maxSpanX)) {
      stepX = Math.min(stepX, Math.max(0.42, maxSpanX / (n - 1)));
    }
    const stepY = 0.41;
    const stepZ = n <= 5 ? 0.28 : Math.max(0.14, 1.4 / (n - 1));
    const rotStep = n <= 4 ? -0.07 : Math.max(-0.07, -0.28 / (n - 1));
    return { stepX, stepY, stepZ, rotStep };
  }

  _ensureBadgeLayer() {
    if (this.badgeLayerEl) return;
    let el = document.getElementById('tabletop-badges');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tabletop-badges';
      el.className = 'tabletop-badges';
      document.body.appendChild(el);
    }
    this.badgeLayerEl = el;
  }

  setActionBarRight(isRight) {
    this.actionBarRight = Boolean(isRight);
    this.handFanPlane.position.set(
      0,
      this.actionBarRight ? -1.58 : -0.44,
      this.actionBarRight ? 7.98 : 7.42
    );
  }

  _getLayoutAnchors() {
    const isLarge = this.modeKey === '5-6';
    // Exact 60° parallel to SW and SE blue coastlines, compact 1.15u border gap.
    // Centered on 3-4 edge (Z=18.2); anchored at the same lower-edge camera distance on 5-6 (Z=27.2) so upper sides stay open for opponents!
    const trayX = 29.3;
    const trayZ = isLarge ? 27.2 : 18.2;
    const trayAngle = Math.PI / 3;
    const trayScale = 0.72;
    const oppRx = isLarge ? 52.5 : 50.0;
    const oppRz = isLarge ? 54.0 : 44.5;
    const oppY = isLarge ? 4.4 : 3.9;
    const tableFactor = isLarge ? 0.865 : 0.865;
    const viewerTableZ = isLarge ? 44.6 : 35.6;
    return { isLarge, trayX, trayZ, trayAngle, trayScale, oppRx, oppRz, oppY, tableFactor, viewerTableZ };
  }

  getStageCameraPoints() {
    if (!this.active) return [];
    const { trayX, trayZ, oppRx, oppRz, oppY, viewerTableZ } = this._getLayoutAnchors();
    const zFront = viewerTableZ + (this.actionBarRight ? -0.8 : 2.5);
    const pts = [
      [-trayX - 8, 1.5, trayZ + 9],
      [trayX + 8, 1.5, trayZ + 9],
      [-trayX - 8, 1.5, trayZ - 9],
      [trayX + 8, 1.5, trayZ - 9],
      [-21, 0.2, zFront],
      [21, 0.2, zFront],
    ];
    for (const st of this.opponentStations.values()) {
      const p = st.fanRoot.position;
      pts.push([p.x - 5.5, p.y + 3.0, p.z - 3.5]);
      pts.push([p.x + 5.5, p.y + 3.0, p.z + 3.5]);
      pts.push([p.x, p.y + 5.2, p.z - 2.0]);
    }
    if (this.opponentStations.size === 0) {
      pts.push([-oppRx, oppY, -oppRz], [oppRx, oppY, -oppRz]);
    }
    return pts;
  }

  _buildTrays() {
    if (!this.assets.cardTray || !this.assets.cardSlots) return;
    this.trayGroup.clear();
    this.trays = [];
    this.traySlotStates.clear();

    const { trayX, trayZ, trayAngle, trayScale } = this._getLayoutAnchors();
    const trayMeta = this.assets.cardSlots.traySlots;
    const oceanY = 0.09;

    const configs = [
      { idx: 0, x: -trayX, z: trayZ, rotY: -trayAngle },
      { idx: 1, x: trayX, z: trayZ, rotY: trayAngle },
    ];

    for (const cfg of configs) {
      const trayMesh = this.assets.cloneCard(this.assets.cardTray, true);
      trayMesh.position.set(cfg.x, oceanY, cfg.z);
      trayMesh.rotation.y = cfg.rotY;
      trayMesh.scale.setScalar(trayScale);
      this.trayGroup.add(trayMesh);

      const slotsGroup = new THREE.Group();
      trayMesh.add(slotsGroup);
      this.trays.push({ ...cfg, mesh: trayMesh, slotsGroup });
    }

    // Build 6 tray slots + flat 3D count plates anchored directly in tray space below each stack
    for (const def of TRAY_SLOT_MAP) {
      const tray = this.trays[def.trayIdx];
      const slotInfo = trayMeta[def.slotIdx];
      const slotHolder = new THREE.Group();
      slotHolder.position.set(slotInfo.x, slotInfo.y, slotInfo.z);
      tray.slotsGroup.add(slotHolder);

      // Flat 3D ocean-floor count plate positioned along the outer/bottom side (+Z_local) of each stack
      const countTex = makeTrayCountTexture(def.kind === 'dev' ? 25 : 19, getResourceDisplayHex(def.key, def.dot));
      const countGeo = new THREE.PlaneGeometry(3.8, 2.0);
      const countMat = new THREE.MeshBasicMaterial({
        map: countTex,
        transparent: true,
        depthWrite: false,
      });
      const countPlane = new THREE.Mesh(countGeo, countMat);
      countPlane.rotation.x = -Math.PI / 2;
      countPlane.position.set(slotInfo.x, 0.06, slotInfo.z + 5.75);
      countPlane.renderOrder = 2;
      countPlane.userData = { clickKind: 'traySlot', slotKey: def.key };
      tray.mesh.add(countPlane);

      tray.mesh.updateMatrixWorld(true);
      const worldCenter = new THREE.Vector3(slotInfo.x, slotInfo.y + 0.45, slotInfo.z);
      worldCenter.applyMatrix4(tray.mesh.matrixWorld);

      const st = {
        key: def.key,
        kind: def.kind,
        dot: def.dot,
        trayIdx: def.trayIdx,
        slotIdx: def.slotIdx,
        slotHolder,
        trayMesh: tray.mesh,
        slotX: slotInfo.x,
        slotY: slotInfo.y,
        slotZ: slotInfo.z,
        baseSlotY: slotInfo.y,
        countPlane,
        countMat,
        lastRenderedCount: null,
        trayRotY: tray.rotY,
        trayScale,
        worldPos: worldCenter,
        bottomCard: null,
        topCard: null,
        count: 19,
      };
      this.traySlotStates.set(def.key, st);
    }
  }

  _makeThinSlotCard(slotKey) {
    const tmpl = this.assets.getResourceCardTemplate(slotKey, false);
    if (!tmpl) return null;
    const m = this.assets.cloneCard(tmpl, true);
    m.scale.set(0.945, 1.0, 0.945);
    m.userData = { clickKind: 'traySlot', slotKey };
    return m;
  }

  _makeThickFlyingCard(cardKind, cardKey, { faceDown = false, questionUp = false } = {}) {
    let tmpl = null;
    if (cardKind === 'resource') {
      tmpl = this.assets.getResourceCardTemplate(cardKey, true);
    } else if (cardKind === 'dev') {
      tmpl = faceDown
        ? this.assets.getResourceCardTemplate('ereigniskarte', true)
        : this.assets.getDevCardTemplate(cardKey, true);
    } else if (cardKind === 'backDouble') {
      tmpl = this.assets.cardBacks.double;
    } else if (cardKind === 'award') {
      tmpl = this.assets.getAwardCardTemplate(cardKey, true);
    }
    if (!tmpl) tmpl = this.assets.cardBacks.double;
    const wrapper = new THREE.Group();
    const inner = this.assets.cloneCard(tmpl, true);
    // For opponent hidden Dev draw: ? on top side (instead of !)
    if (questionUp) {
      inner.rotation.z = Math.PI;
      inner.position.y = 0.7;
    }
    wrapper.add(inner);
    return wrapper;
  }

  _makeDoubleSidedDevCard(devType) {
    const wrapper = new THREE.Group();
    const frontTmpl = this.assets.getDevCardTemplate(devType, true);
    const backTmpl = this.assets.getResourceCardTemplate('ereigniskarte', true);
    if (frontTmpl) {
      const front = this.assets.cloneCard(frontTmpl, false);
      front.position.y = 0.02;
      wrapper.add(front);
    }
    if (backTmpl) {
      const back = this.assets.cloneCard(backTmpl, false);
      back.rotation.z = Math.PI;
      back.position.y = 0.68;
      wrapper.add(back);
    }
    return wrapper;
  }

  _reconcileTrayStacks(state) {
    if (!state) return;
    for (const [key, st] of this.traySlotStates.entries()) {
      const holdExtra = this.pendingBankHold[key] || 0;
      const deckSub = key === 'ereigniskarte' ? (this.pendingDevDeckReturnHold || 0) : 0;
      const targetCount = Math.max(0, (key === 'ereigniskarte' ? state.devDeck.length : (state.bank[key] || 0)) + holdExtra - deckSub);
      st.count = targetCount;

      const hasBottom = targetCount >= 2;
      const hasTop = targetCount >= 1;

      if (!hasBottom && st.bottomCard) {
        st.slotHolder.remove(st.bottomCard);
        st.bottomCard = null;
      } else if (hasBottom && !st.bottomCard) {
        const bm = this._makeThinSlotCard(key);
        if (bm) {
          bm.position.set(0, 0.06, 0);
          st.slotHolder.add(bm);
          st.bottomCard = bm;
        }
      }

      if (!hasTop && st.topCard) {
        st.slotHolder.remove(st.topCard);
        st.topCard = null;
      } else if (hasTop && !st.topCard) {
        const tm = this._makeThinSlotCard(key);
        if (tm) {
          tm.position.set(0, targetCount >= 2 ? 0.46 : 0.06, 0);
          st.slotHolder.add(tm);
          st.topCard = tm;
        }
      } else if (st.topCard && !this.trayRefills.some((r) => r.slotKey === key)) {
        st.topCard.position.y = targetCount >= 2 ? 0.46 : 0.06;
      }

      // Flat ocean-floor 3D label visibility (hides ALL counts including Ereigniskarten when hideBankCounts is active!)
      const hideCounts = Boolean(state.hideBankCounts);
      const activeColorMode = getColorMode();
      st.countPlane.visible = !hideCounts;
      if (!hideCounts && (st.lastRenderedCount !== targetCount || st.lastColorMode !== activeColorMode)) {
        st.lastRenderedCount = targetCount;
        st.lastColorMode = activeColorMode;
        const oldMap = st.countMat.map;
        st.countMat.map = makeTrayCountTexture(targetCount, getResourceDisplayHex(key, st.dot, activeColorMode));
        st.countMat.needsUpdate = true;
        if (oldMap) oldMap.dispose();
      }
    }
  }

  _consumeTrayTopCardAnimated(slotKey, countAfterDraw) {
    const st = this.traySlotStates.get(slotKey);
    if (!st) return;
    if (st.topCard) {
      st.slotHolder.remove(st.topCard);
      st.topCard = null;
    }
    this.trayRefills = this.trayRefills.filter((r) => r.slotKey !== slotKey);

    if (st.bottomCard) {
      st.topCard = st.bottomCard;
      st.bottomCard = null;
      const targetTopY = countAfterDraw >= 2 ? 0.46 : 0.06;
      let newBottom = null;
      if (countAfterDraw >= 2) {
        newBottom = this._makeThinSlotCard(slotKey);
        if (newBottom) {
          newBottom.position.set(0, 0.06, 0);
          newBottom.scale.set(0.86, 0.85, 0.86);
          st.slotHolder.add(newBottom);
          st.bottomCard = newBottom;
        }
      }
      this.trayRefills.push({
        slotKey,
        promoteCard: st.topCard,
        startY: st.topCard.position.y,
        targetY: targetTopY,
        spawnCard: newBottom,
        elapsed: 0,
        duration: 0.28,
      });
    } else if (countAfterDraw >= 1) {
      const tm = this._makeThinSlotCard(slotKey);
      if (tm) {
        tm.position.set(0, countAfterDraw >= 2 ? 0.46 : 0.06, 0);
        st.slotHolder.add(tm);
        st.topCard = tm;
      }
    }
  }

  // --- Clockwise Seating, Seated Orientation & Table Zones -------------------

  setLocalPlayerId(pid) {
    this.localPlayerId = pid || null;
    this._setupKey = '';
  }

  _determineViewerId(state) {
    if (!state || !state.playerOrder || state.playerOrder.length === 0) return null;
    if (this.localPlayerId && state.players[this.localPlayerId]) return this.localPlayerId;
    const firstHuman = state.playerOrder.find((pid) => state.players[pid] && !state.players[pid].isBot);
    return firstHuman || state.playerOrder[0];
  }

  _buildOpponentStations(state) {
    if (!state || !state.playerOrder) return;
    this.stationGroup.clear();
    this.tableGroup.clear();
    this.viewerTableGroup.clear();
    this.viewerPropsGroup?.clear();
    this.viewerAwardsGroup?.clear();
    this.tableGroup.add(this.viewerTableGroup);
    this.viewerDevMeshes = [];
    this._viewerDevSlotMap.clear();
    this._viewerNextDevSlotWorld = null;
    this._viewerAwardAnchorWorld = null;
    this._viewerKnightTopMesh = null;
    this._viewerAwardMeshes = new Map();
    this._viewerAwardItems = [];
    this.inspectingDevCardId = null;
    this.inspectingAwardType = null;
    this.inspectingKnightPlayerId = null;
    this.opponentStations.clear();
    this.seatOrder = [];
    this._ensureBadgeLayer();
    for (const b of this.stationBadges.values()) b.el.remove();
    this.stationBadges.clear();

    const order = state.playerOrder;
    const viewerId = this._determineViewerId(state);
    this.viewerPlayerId = viewerId;
    const vIdx = Math.max(0, order.indexOf(viewerId));

    const clockwiseIds = [];
    for (let i = 0; i < order.length; i++) {
      clockwiseIds.push(order[(vIdx + i) % order.length]);
    }

    const oppCount = clockwiseIds.length - 1;
    const oppAngles = SEAT_ANGLES_BY_OPPONENTS[oppCount] || SEAT_ANGLES_BY_OPPONENTS[5];

    clockwiseIds.forEach((pid, seatIdx) => {
      const p = state.players[pid];
      const isViewer = seatIdx === 0;
      const angleDeg = isViewer ? 0 : oppAngles[seatIdx - 1];

      if (isViewer) {
        // Active turn indicator sits top-center in #phase-banner so bottom hand cards stay unobstructed
        this.seatOrder.push({ id: pid, angleDeg: 0, isViewer: true });
        return;
      }

      const dispHex = getPlayerDisplayHex(pid, p.hex);
      const sym = getPlayerSymbol(pid);
      const ink = getContrastInk(dispHex);
      const badgeEl = document.createElement('button');
      badgeEl.type = 'button';
      badgeEl.className = 'player-fan-badge';
      badgeEl.dataset.playerId = pid;
      badgeEl.style.setProperty('--player-hex', dispHex);
      badgeEl.style.setProperty('--wcag-ink', ink);
      badgeEl.innerHTML = `
        <span class="pfb-dot"${sym ? ` data-wcag-sym="${sym}"` : ''}></span>
        <span class="pfb-label">${p.name}</span>
        <span class="pfb-vp"></span>
        <span class="pfb-sub"></span>
      `;
      badgeEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.onPlayerBadgeClick) this.onPlayerBadgeClick(pid);
      });
      this.badgeLayerEl.appendChild(badgeEl);

      this.stationBadges.set(pid, {
        el: badgeEl,
        labelEl: badgeEl.querySelector('.pfb-label'),
        vpEl: badgeEl.querySelector('.pfb-vp'),
        subEl: badgeEl.querySelector('.pfb-sub'),
        isViewer: false,
      });

      // Floating planar upright fan held by seated person facing exact board center (0,0,0)
      const fanRoot = new THREE.Group();
      const fanPlane = new THREE.Group();
      fanPlane.rotation.set(0.88, 0, 0);
      const fanGroup = new THREE.Group();
      fanPlane.add(fanGroup);
      fanRoot.add(fanPlane);
      this.stationGroup.add(fanRoot);

      // Flat ocean table group right in front of that opponent (for Dev cards, open Knights & 8x12 Awards!)
      const tableRoot = new THREE.Group();
      const devGroup = new THREE.Group();
      const awardGroup = new THREE.Group();
      tableRoot.add(devGroup, awardGroup);
      this.tableGroup.add(tableRoot);

      const station = {
        id: pid,
        angleDeg,
        fanRoot,
        fanPlane,
        fanGroup,
        tableRoot,
        devGroup,
        awardGroup,
        toCenterYaw: 0,
        worldPos: new THREE.Vector3(),
        tableWorldPos: new THREE.Vector3(),
        badgeAnchor: new THREE.Vector3(),
        cardItems: [], // persistent smooth animated opponent cards inside fanPlane!
        devItems: [], // persistent smooth animated opponent table dev cards ('!')
        knightItems: [],
        awardItems: [],
        _lastTableKey: '',
      };
      this.opponentStations.set(pid, station);
      this.seatOrder.push({ id: pid, angleDeg, isViewer: false });
    });

    this._positionOpponentStations();
  }

  _positionOpponentStations() {
    const { oppRx, oppRz, oppY, tableFactor } = this._getLayoutAnchors();
    for (const st of this.opponentStations.values()) {
      const rad = THREE.MathUtils.degToRad(st.angleDeg);
      const x = -oppRx * Math.sin(rad);
      const z = oppRz * Math.cos(rad);
      // Local -Z points DEAD AT board center (0, 0, 0); local +Z points outward toward seated player!
      const exactCenterYaw = Math.atan2(x, z);
      st.toCenterYaw = exactCenterYaw;
      st.fanRoot.position.set(x, oppY, z);
      st.fanRoot.rotation.set(0, exactCenterYaw, 0);
      st.fanRoot.updateMatrixWorld(true);
      st.worldPos.set(x, oppY, z);

      // Flat table items sit closer to the board on open water (y = 0.14)
      const tx = x * tableFactor;
      const tz = z * tableFactor;
      st.tableRoot.position.set(tx, 0.14, tz);
      st.tableRoot.rotation.set(0, exactCenterYaw, 0);
      st.tableRoot.updateMatrixWorld(true);
      st.tableWorldPos.set(tx, 0.18, tz);

      st.badgeAnchor.set(x, oppY + 4.35, z);
    }
  }

  syncState(state, visualActivePid = undefined) {
    if (!this.active || !state) return;
    this._notifyNeedsRender();

    if (visualActivePid !== undefined) {
      this._visualActivePid = visualActivePid;
    }

    const setupKey = `${this.modeKey}|${(state.playerOrder || []).join(',')}`;
    const needRebuildStations =
      this.opponentStations.size === 0 ||
      this._setupKey !== setupKey ||
      this._determineViewerId(state) !== this.viewerPlayerId;

    if (needRebuildStations) {
      this._setupKey = setupKey;
      this._buildOpponentStations(state);
    } else {
      this._positionOpponentStations();
    }

    // Active turn / acting player across ALL phases (uses controller visual turn hold during roll settle!)
    const fallbackPid = getActivePlayerId(state);
    const actingPid =
      this._visualActivePid && state.players[this._visualActivePid] ? this._visualActivePid : fallbackPid;

    const actingPhaseLabel =
      state.phase === 'determine_starter'
        ? t('phaseStarterRoll')
        : state.phase === 'founding_settlement'
        ? t('phaseFoundingSettle')
        : state.phase === 'founding_road'
        ? t('phaseFoundingRoad')
        : state.phase === 'discard'
        ? t('phaseDiscard')
        : state.phase === 'robber_move'
        ? t('phaseRobberMove')
        : state.phase === 'robber_steal'
        ? t('phaseRobberSteal')
        : state.phase === 'special_build'
        ? t('phaseSpecialBuild')
        : '';

    // 1. Update opponents' fans (smooth targets + incoming gap reservations) & table items
    for (const [pid, st] of this.opponentStations.entries()) {
      const p = state.players[pid];
      if (!p) continue;
      this._layoutOpponentFanTargets(p, st);
      this._renderOpponentTableItems(state, p, st);
    }

    // 2. Update floating player badges (NAME ONLY when idle; glowing "<Name>'s turn" when active — NO card/dev counts!)
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      const badge = this.stationBadges.get(pid);
      if (!badge || !p) continue;
      const isCurrent = pid === actingPid && state.phase !== 'gameover';
      const isWinner = state.phase === 'gameover' && state.winnerId === pid;
      badge.el.classList.toggle('is-active', isCurrent);
      badge.el.classList.toggle('is-winner', isWinner);
      badge.labelEl.textContent = isWinner
        ? t('badgeWinner', { name: p.name })
        : isCurrent
        ? t('badgeTurn', { name: p.name })
        : p.name;
      if (badge.vpEl) {
        const isGameOver = state.phase === 'gameover';
        const scoreVp = getPlayerScore(state, pid, isGameOver);
        const hiddenDevCount = !isGameOver ? p.devCards?.length || 0 : 0;
        const showUnknown = Boolean(this.showSecretVpHint && hiddenDevCount > 0);
        const vpText = t('winVpShort', { vp: scoreVp });
        badge.vpEl.textContent = showUnknown ? `${vpText}+?` : vpText;
        badge.el.title = showUnknown ? t('badgeSecretVpTooltip', { count: hiddenDevCount }) : '';
      }

      const stealTarget =
        state.phase === 'robber_steal' && state._stealTargets && state._stealTargets.includes(pid);
      badge.el.classList.toggle('is-steal-target', Boolean(stealTarget));

      if (stealTarget) {
        badge.subEl.textContent = t('badgeSteal');
      } else if (isCurrent && actingPhaseLabel) {
        badge.subEl.textContent = actingPhaseLabel;
      } else {
        badge.subEl.textContent = '';
      }
    }

    // 3. Reconcile tray stacks + flat ocean-floor 3D numbers
    this._reconcileTrayStacks(state);

    // 4. Layout human player's smoother, narrower, more vertical bottom fan + table items
    let showHumanId = this.viewerPlayerId;
    if (!(this.localPlayerId && state.players[this.localPlayerId])) {
      const actingPlayer = state.players[actingPid];
      if (actingPlayer && !actingPlayer.isBot) {
        showHumanId = actingPid;
      }
    }
    this.displayedHumanId = showHumanId;
    this._lastStateRef = state;

    if (showHumanId && state.players[showHumanId]) {
      this._layoutHumanBottomHand(state, state.players[showHumanId]);
    }
  }

  // --- Opponent Fan Target Layout (Planar, Upright, Strictly Staggered, Angled) -

  _computeOpponentCardSlotPose(slotIdx, totalSlots) {
    // Pure planar fan inside st.fanPlane (tilted 1.16 rad toward seated player facing board center).
    // Slight natural fan roll (rot.z = -0.10) provides ~0.33 local-unit clearance at overlap,
    // cutting the Y-stack step in half and centering it so the fan curve stays symmetric without climbing!
    const pivotRadius = 11.8;
    const cardScale = 0.56;
    const stepAngle = totalSlots > 1 ? Math.min(0.185, 1.38 / (totalSlots - 1)) : 0;
    const mid = (totalSlots - 1) * 0.5;
    const theta = (slotIdx - mid) * stepAngle;
    const bx = pivotRadius * Math.sin(theta);
    const bz = 0.65 * pivotRadius * (1.0 - Math.cos(theta));
    const by = (slotIdx - mid) * (0.38 * cardScale);
    return {
      pos: new THREE.Vector3(bx, by, bz),
      rot: new THREE.Euler(0, -theta, -0.1),
      scale: cardScale,
    };
  }

  _layoutOpponentFanTargets(player, st) {
    const pendingRes = this._getTotalPendingRes(player.id);
    const pendingDep = this._getTotalPendingDepartures(player.id);
    const visibleCount = Math.max(0, totalCards(player.resources) - pendingRes + pendingDep);
    const gaps = (this.incomingGaps.get(player.id) || []).filter((g) => !g.isDev && g.opened);
    const totalSlots = visibleCount + gaps.length;

    // Reconcile persistent card meshes cleanly without snapping
    const tmplBack = this.assets.cardBacks.double;
    if (!tmplBack) return;

    while (st.cardItems.length < visibleCount) {
      const m = this.assets.cloneCard(tmplBack, true);
      m.userData = { clickKind: 'oppStation', playerId: player.id };
      const initIdx = st.cardItems.length;
      const p = this._computeOpponentCardSlotPose(initIdx, Math.max(visibleCount, 1));
      m.position.copy(p.pos);
      m.rotation.copy(p.rot);
      m.scale.setScalar(p.scale);
      st.fanGroup.add(m);
      st.cardItems.push({
        mesh: m,
        targetPos: p.pos.clone(),
        targetRot: p.rot.clone(),
        targetScale: p.scale,
      });
    }
    while (st.cardItems.length > visibleCount) {
      const removed = st.cardItems.pop();
      st.fanGroup.remove(removed.mesh);
    }

    // Reserve gap slots on the outermost board-facing side (slot 0 = farthest from opponent);
    // landedAhead pins later cards in the same batch behind earlier arrivals so they never cross!
    const gapSet = new Set();
    gaps.forEach((g, gi) => {
      const slot = Math.min(totalSlots - 1, (g.landedAhead || 0) + gi);
      gapSet.add(slot);
      g.slotIdx = slot;
      g.totalSlots = totalSlots;
    });

    let cardPtr = 0;
    for (let slot = 0; slot < totalSlots && cardPtr < st.cardItems.length; slot++) {
      if (gapSet.has(slot)) continue;
      const pose = this._computeOpponentCardSlotPose(slot, totalSlots);
      const item = st.cardItems[cardPtr++];
      item.targetPos.copy(pose.pos);
      item.targetRot.copy(pose.rot);
      item.targetScale = pose.scale;
    }
  }

  holdPlayedKnight(playerId) {
    if (!playerId) return;
    this.pendingKnightHold.set(playerId, (this.pendingKnightHold.get(playerId) || 0) + 1);
  }

  holdDevDeckReturn() {
    this.pendingDevDeckReturnHold = (this.pendingDevDeckReturnHold || 0) + 1;
  }

  holdAwardTransfer(awardType, prevHolderId) {
    if (!awardType) return;
    this.awardHolderOverrides.set(awardType, prevHolderId || null);
  }

  _renderOpponentTableItems(state, player, st) {
    const pendingDevs = this.pendingDevArrivals.get(player.id) || 0;
    const visibleDevs = Math.min(6, Math.max(0, player.devCards.length - pendingDevs));
    const openedDevGaps = (this.incomingGaps.get(player.id) || []).filter((g) => g.isDev && g.opened);
    const totalDevSlots = Math.min(6, visibleDevs + openedDevGaps.length);

    const heldKnights = this.pendingKnightHold.get(player.id) || 0;
    const incomingK = this.incomingKnightTarget.get(player.id) || 0;
    const settledKnights = Math.max(0, (player.knightsPlayed || 0) - heldKnights);
    const knightTmpl = this.assets.getDevCardTemplate('knight', true);
    const showK = settledKnights > 0 && knightTmpl ? settledKnights : 0;
    const layoutK = settledKnights + incomingK;

    const roadHolderId = this.awardHolderOverrides.has('longestRoad')
      ? this.awardHolderOverrides.get('longestRoad')
      : state.longestRoadPlayerId;
    const armyHolderId = this.awardHolderOverrides.has('largestArmy')
      ? this.awardHolderOverrides.get('largestArmy')
      : state.largestArmyPlayerId;
    const settledAwards = [];
    if (armyHolderId === player.id && !this.pendingAwardIds.has('largestArmy')) {
      settledAwards.push('largestArmy');
    }
    if (roadHolderId === player.id && !this.pendingAwardIds.has('longestRoad')) {
      settledAwards.push('longestRoad');
    }
    const layoutAwards = [];
    for (const awType of ['largestArmy', 'longestRoad']) {
      if (settledAwards.includes(awType) || this.incomingAwardTargets.get(awType) === player.id) {
        layoutAwards.push(awType);
      }
    }

    const revealDevs = state.phase === 'gameover' || Boolean(this.revealAllDevs);
    const revealSig = revealDevs
      ? (player.devCards || []).slice(0, visibleDevs).map((c) => c.type).join(',')
      : 'hidden';
    const tableKey = `${visibleDevs}+${openedDevGaps.length}|${showK}/${layoutK}|${settledAwards.join(',')}|${layoutAwards.join(',')}|${revealSig}`;
    if (st._lastTableKey === tableKey) return;
    if (st._lastRevealSig !== revealSig) {
      while (st.devItems.length > 0) {
        const removed = st.devItems.pop();
        st.devGroup.remove(removed.mesh);
      }
      st._lastRevealSig = revealSig;
    }
    st._lastTableKey = tableKey;

    const tableScale = 0.56;
    const cardW = 3.36;
    const awardW = 4.48;
    const gapX = 1.15;
    const devTmpl = this.assets.getResourceCardTemplate('ereigniskarte', true);

    // 1. Persistent opponent Dev cards ('!') smoothly glide sideways to reserve space for incoming draws/awards!
    const {
      stepX: knightStepX,
      stepY: knightStepY,
      stepZ: knightStepZ,
      rotStep: knightRotStep,
    } = this._getKnightFanMetrics(Math.max(1, layoutK), 1.18);
    const newlyCreatedDevs = new Set();
    while (st.devItems.length < visibleDevs) {
      const devCardObj = player.devCards?.[st.devItems.length];
      const tmpl =
        revealDevs && devCardObj?.type
          ? this.assets.getDevCardTemplate(devCardObj.type, true) || devTmpl
          : devTmpl;
      if (!tmpl) break;
      const dm = this.assets.cloneCard(tmpl, true);
      dm.scale.setScalar(tableScale);
      dm.userData = { clickKind: 'oppStation', playerId: player.id };
      st.devGroup.add(dm);
      const entry = { mesh: dm, targetPos: new THREE.Vector3() };
      st.devItems.push(entry);
      newlyCreatedDevs.add(entry);
    }
    while (st.devItems.length > visibleDevs) {
      const removed = st.devItems.pop();
      st.devGroup.remove(removed.mesh);
    }

    // Compute exact total row width across dev cards, played knights, and awards so the row stays centered
    const blockWidths = [];
    for (let i = 0; i < totalDevSlots; i++) blockWidths.push(cardW);
    if (layoutK > 0) blockWidths.push(cardW + (layoutK - 1) * knightStepX);
    for (let i = 0; i < layoutAwards.length; i++) blockWidths.push(awardW);

    const totalWidth =
      blockWidths.reduce((s, w) => s + w, 0) + gapX * Math.max(0, blockWidths.length - 1);
    let curLeft = -totalWidth * 0.5;

    for (let i = 0; i < visibleDevs; i++) {
      st.devItems[i].targetPos.set(curLeft + cardW * 0.5, 0.02 + i * 0.015, 0);
      if (newlyCreatedDevs.has(st.devItems[i])) {
        st.devItems[i].mesh.position.copy(st.devItems[i].targetPos);
      }
      curLeft += cardW + gapX;
    }
    for (let gIdx = 0; gIdx < openedDevGaps.length; gIdx++) {
      const slotIdx = visibleDevs + gIdx;
      openedDevGaps[gIdx].tableLocalPos = new THREE.Vector3(curLeft + cardW * 0.5, 0.02 + slotIdx * 0.015, 0);
      if (slotIdx < 6) curLeft += cardW + gapX;
    }

    // Played open Knights (fanned cleanly with > 0.40 stud Y-clearance so 0.392-tall thick cards never intersect)
    while (st.knightItems.length < showK) {
      const k = st.knightItems.length;
      const km = this.assets.cloneCard(knightTmpl, true);
      km.scale.setScalar(tableScale);
      km.position.set(curLeft + cardW * 0.5 + k * knightStepX, 0.03 + k * knightStepY, k * knightStepZ);
      km.rotation.y = knightRotStep * k;
      km.userData = { clickKind: 'playedKnight', playerId: player.id };
      st.devGroup.add(km);
      st.knightItems.push({ mesh: km, targetPos: km.position.clone() });
    }
    while (st.knightItems.length > showK) {
      const rem = st.knightItems.pop();
      st.devGroup.remove(rem.mesh);
    }
    for (let k = 0; k < showK; k++) {
      st.knightItems[k].targetPos.set(curLeft + cardW * 0.5 + k * knightStepX, 0.03 + k * knightStepY, k * knightStepZ);
      st.knightItems[k].mesh.rotation.y = knightRotStep * k;
    }
    st.knightLocalPos =
      showK > 0
        ? new THREE.Vector3(
            curLeft + cardW * 0.5 + (showK - 1) * (knightStepX * 0.5),
            0.03 + (showK - 1) * knightStepY,
            (showK - 1) * (knightStepZ * 0.5)
          )
        : null;
    if (layoutK > 0) {
      const nextKIdx = settledKnights;
      st.incomingKnightLocalPos = new THREE.Vector3(
        curLeft + cardW * 0.5 + nextKIdx * knightStepX,
        0.03 + nextKIdx * knightStepY,
        nextKIdx * knightStepZ
      );
      st.incomingKnightRotY = knightRotStep * nextKIdx;
      curLeft += cardW + (layoutK - 1) * knightStepX + gapX;
    } else {
      st.incomingKnightLocalPos = null;
      st.incomingKnightRotY = 0;
    }

    // 2. Persistent 8x12 Special Award card(s) lying FLAT on the table, smoothly gliding when another arrives!
    if (!st.awardLocalPosMap) st.awardLocalPosMap = new Map();
    st.awardLocalPosMap.clear();
    if (!st.awardItems) st.awardItems = [];

    const existingAwByType = new Map(st.awardItems.map((it) => [it.awardType, it]));
    const nextAwItems = [];

    layoutAwards.forEach((awType) => {
      const slotPos = new THREE.Vector3(curLeft + awardW * 0.5, 0.04, 0.15);
      st.awardLocalPosMap.set(awType, slotPos.clone());
      if (settledAwards.includes(awType)) {
        let aItem = existingAwByType.get(awType);
        if (aItem) {
          existingAwByType.delete(awType);
          aItem.targetPos.copy(slotPos);
          nextAwItems.push(aItem);
        } else {
          const tmplAw = this.assets.getAwardCardTemplate(awType, true);
          if (tmplAw) {
            const am = this.assets.cloneCard(tmplAw, true);
            am.scale.setScalar(tableScale);
            am.position.copy(slotPos);
            am.userData = { clickKind: 'award', awardType: awType };
            st.awardGroup.add(am);
            nextAwItems.push({ awardType: awType, mesh: am, targetPos: slotPos.clone() });
          }
        }
      }
      curLeft += awardW + gapX;
    });

    for (const stale of existingAwByType.values()) {
      st.awardGroup.remove(stale.mesh);
    }
    const activeOppAwMeshes = new Set(nextAwItems.map((it) => it.mesh));
    for (let i = st.awardGroup.children.length - 1; i >= 0; i--) {
      const ch = st.awardGroup.children[i];
      if (!activeOppAwMeshes.has(ch)) st.awardGroup.remove(ch);
    }
    st.awardItems = nextAwItems;
    this._syncViewerTableVisibility();
  }

  // --- Human Bottom Hand Fan (Directly Above Dock, Clear Skat Fan Angle, Planar Layers) ---

  _getHandHorizontalMargin() {
    const dist = 19.6;
    const halfV = dist * Math.tan(THREE.MathUtils.degToRad(this.handCamera.fov * 0.5));
    return Math.max(4.4, halfV * this.handCamera.aspect - 0.65);
  }

  _computeHumanCardSlotPose(slotIdx, totalSlots, cardScale) {
    // Pure planar fan inside this.handFanPlane (positioned directly above bottom action bar):
    // Moderate wrist radius keeps bottoms cleanly separated while neighbor angle is clearly fanned (~13 deg)!
    const radius = 4.3;
    const thetaStep = totalSlots > 1 ? Math.min(0.225, 1.48 / (totalSlots - 1)) : 0;
    const mid = (totalSlots - 1) * 0.5;
    const theta = (slotIdx - mid) * thetaStep;
    const bx = radius * Math.sin(theta);
    const bz = 0.65 * radius * (1.0 - Math.cos(theta));
    const by = slotIdx * (0.76 * cardScale);
    return {
      pos: new THREE.Vector3(bx, by, bz),
      rot: new THREE.Euler(0, -theta, 0),
      scale: cardScale,
    };
  }

  _attachSelectionOutline(cardMesh) {
    // Crisp golden border ring hovering slightly over card front (6x8 local size)
    const hw = 3.12;
    const hh = 4.12;
    const y = 0.75;
    const pts = [
      new THREE.Vector3(-hw, y, -hh),
      new THREE.Vector3(hw, y, -hh),
      new THREE.Vector3(hw, y, hh),
      new THREE.Vector3(-hw, y, hh),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.95 });
    const loop = new THREE.LineLoop(geo, mat);
    loop.visible = false;
    loop.renderOrder = 5;
    cardMesh.add(loop);

    // Subtle soft amber glow backing plane
    const glowGeo = new THREE.PlaneGeometry(6.5, 8.5);
    const glowMat = new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.73;
    glow.visible = false;
    glow.renderOrder = 4;
    cardMesh.add(glow);

    return { loop, glow };
  }

  _computeViewerFanSafeBounds(viewerTableZ, totalSlots, cardScale) {
    this.handCamera.updateMatrixWorld(true);
    this.handFanPlane.updateMatrixWorld(true);
    const modeFactor = this.modeKey === '5-6' ? 1.28 : 1.0;
    const aspect = this.handCamera.aspect || 16 / 9;
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.handCamera.fov * 0.5));
    const fovRatio = tanV / Math.tan(THREE.MathUtils.degToRad(17));
    const refHalfWidth = 22.5 * modeFactor * aspect * fovRatio;
    const screenHalfWorldX = Math.max(13 * modeFactor, 0.92 * refHalfWidth);
    const fanProjectionWidth = 19.0 * modeFactor * aspect * fovRatio;
    let fanHalfWorldX = 9.0 * modeFactor;
    if (totalSlots > 0) {
      const outerPose = this._computeHumanCardSlotPose(totalSlots - 1, totalSlots, cardScale);
      const outerEdgeLocal = new THREE.Vector3(3.2 * cardScale, 0, -4.1 * cardScale)
        .applyEuler(outerPose.rot)
        .add(outerPose.pos)
        .applyMatrix4(this.handFanPlane.matrixWorld);
      const fanNdc = outerEdgeLocal.project(this.handCamera);
      fanHalfWorldX = Math.max(6.0 * modeFactor, Math.abs(fanNdc.x) * fanProjectionWidth);
    }
    const maxSafeEdge = Math.max(11.0 * modeFactor, screenHalfWorldX - 5.8 * modeFactor);
    return {
      safeEdgeX: Math.min(maxSafeEdge, Math.max(14.5 * modeFactor, fanHalfWorldX + 2.0 * modeFactor)),
      screenHalfWorldX,
    };
  }

  _layoutHumanBottomHand(state, player) {
    if (!player) return;

    // Desired visible cards in hand (sorted Holz -> Lehm -> Wolle -> Getreide -> Erz)
    const desiredList = [];
    for (const r of RESOURCES) {
      const n = Math.max(
        0,
        (player.resources[r] || 0) - this._getPendingRes(player.id, r) + this._getPendingDeparture(player.id, r)
      );
      for (let i = 0; i < n; i++) desiredList.push(r);
    }

    // Reserve gap slots for currently mid-flight resource cards belonging to this human!
    const gaps = (this.incomingGaps.get(player.id) || []).filter((g) => !g.isDev && g.opened);
    const mergedSlots = desiredList.map((res, origIdx) => ({ kind: 'card', res, origIdx }));
    for (const g of gaps) {
      const resIdx = RESOURCES.indexOf(g.resKey);
      let insertAt = mergedSlots.length;
      for (let i = 0; i < mergedSlots.length; i++) {
        const sRes = mergedSlots[i].res;
        if (RESOURCES.indexOf(sRes) > resIdx) {
          insertAt = i;
          break;
        }
      }
      mergedSlots.splice(insertAt, 0, { kind: 'gap', gap: g, res: g.resKey });
    }

    const totalSlots = mergedSlots.length;
    const cardScale = totalSlots > 10 ? Math.max(0.15, 0.205 - (totalSlots - 10) * 0.007) : 0.205;
    this.handFanPlane.updateMatrixWorld(true);

    // Reconcile persistent card meshes by resource count cleanly (preserving existing meshes so they slide smoothly!)
    const bucketsByRes = new Map();
    for (const r of RESOURCES) bucketsByRes.set(r, []);
    for (const item of this.humanCardMeshes) {
      bucketsByRes.get(item.res).push(item);
    }

    const nextItems = [];
    const consumedMeshes = new Set();
    mergedSlots.forEach((slotObj, slotIdx) => {
      const pose = this._computeHumanCardSlotPose(slotIdx, totalSlots, cardScale);
      if (slotObj.kind === 'gap') {
        slotObj.gap.slotIdx = slotIdx;
        slotObj.gap.totalSlots = totalSlots;
        slotObj.gap.cardScale = cardScale;
        slotObj.gap.slotTheta = -pose.rot.y;
        slotObj.gap.slotPosePos = pose.pos.clone();
        slotObj.gap.slotPoseRot = pose.rot.clone();
        // Point along the centerline through the card center PARALLEL TO ITS SIDE EDGES (same depth layer pose.pos.y!)
        const sideDirLocal = new THREE.Vector3(0, 0, -1.78).applyEuler(pose.rot);
        slotObj.gap.tuckStartSlotPos = pose.pos.clone().add(sideDirLocal);
        slotObj.gap.handLocalPos = pose.pos.clone().applyMatrix4(this.handFanPlane.matrixWorld);
        slotObj.gap.tuckAboveHandLocal = slotObj.gap.tuckStartSlotPos
          .clone()
          .applyMatrix4(this.handFanPlane.matrixWorld);
        return;
      }

      const pool = bucketsByRes.get(slotObj.res);
      let item = pool && pool.length > 0 ? pool.shift() : null;
      if (!item) {
        const tmpl = this.assets.getResourceCardTemplate(slotObj.res, true);
        if (!tmpl) return;
        const m = this.assets.cloneCard(tmpl, false);
        const selVisual = this._attachSelectionOutline(m);
        m.position.copy(pose.pos);
        m.rotation.copy(pose.rot);
        m.scale.setScalar(cardScale);
        this.handFanPlane.add(m);
        item = {
          mesh: m,
          res: slotObj.res,
          idx: slotIdx,
          basePos: pose.pos.clone(),
          baseRot: pose.rot.clone(),
          baseScale: cardScale,
          hover: 0,
          selAnim: 0,
          selectedForDiscard: false,
          selVisual,
        };
      } else {
        item.idx = slotIdx;
        item.basePos.copy(pose.pos);
        item.baseRot.copy(pose.rot);
        item.baseScale = cardScale;
      }
      item.mesh.userData = { clickKind: 'handRes', res: slotObj.res, idx: slotIdx };
      consumedMeshes.add(item);
      nextItems.push(item);
    });

    // Remove any leftover cards no longer in hand
    for (const item of this.humanCardMeshes) {
      if (!consumedMeshes.has(item)) {
        this.handFanPlane.remove(item.mesh);
      }
    }
    this.humanCardMeshes = nextItems;

    // Ocean-floor table zone directly in front of the human player (persistent smooth positions + ocean spacing!)
    this.handDevGroup.clear();
    this.handAwardGroup.clear();
    this.humanDevMeshes = [];
    this.humanAwardMeshes = [];

    const { viewerTableZ } = this._getLayoutAnchors();
    const tableScale = 0.56;
    const { safeEdgeX, screenHalfWorldX } = this._computeViewerFanSafeBounds(viewerTableZ, totalSlots, cardScale);
    const rawDevs = player.devCards || [];
    const pendingDevs = this.pendingDevArrivals.get(player.id) || 0;
    const unplayedDevs = pendingDevs > 0 ? rawDevs.slice(0, Math.max(0, rawDevs.length - pendingDevs)) : rawDevs;
    const openedDevGaps = (this.incomingGaps.get(player.id) || []).filter((g) => g.isDev && g.opened);
    const totalDevSlots = unplayedDevs.length + openedDevGaps.length;

    const devStepX = 3.65;
    const getDevSlotCoords = (slotIndex) => {
      const bx = -(safeEdgeX + slotIndex * devStepX);
      const by = 0.14 + slotIndex * 0.012;
      const bz = viewerTableZ - 0.4;
      return new THREE.Vector3(bx, by, bz);
    };

    // Reconcile persistent viewer dev meshes by cardId so existing cards smoothly glide aside to make room!
    const revealDevs = state.phase === 'gameover' || Boolean(this.revealAllDevs);
    const prevById = new Map(this.viewerDevMeshes.map((it) => [it.card.id, it]));
    const nextViewerDevs = [];
    const tmplBack = this.assets.getResourceCardTemplate('ereigniskarte', true);

    unplayedDevs.forEach((card, idx) => {
      const slotPos = getDevSlotCoords(idx, Math.max(1, totalDevSlots));
      this._viewerDevSlotMap.set(card.id, slotPos.clone());
      const wantRevealed = Boolean(revealDevs && card?.type && card.type !== 'hidden');
      let item = prevById.get(card.id);
      if (item && item.revealed !== wantRevealed) {
        this.viewerTableGroup.remove(item.mesh);
        prevById.delete(card.id);
        item = null;
      }
      if (!item) {
        const tmpl = wantRevealed ? this.assets.getDevCardTemplate(card.type, true) || tmplBack : tmplBack;
        if (!tmpl) return;
        const dm = this.assets.cloneCard(tmpl, true);
        dm.scale.setScalar(tableScale);
        dm.position.copy(slotPos);
        dm.userData = { clickKind: 'handDev', cardId: card.id, devType: card.type };
        this.viewerTableGroup.add(dm);
        item = { mesh: dm, card, revealed: wantRevealed, basePos: slotPos.clone(), targetPos: slotPos.clone(), hover: 0 };
      } else {
        prevById.delete(card.id);
        item.card = card;
        item.targetPos.copy(slotPos);
      }
      item.mesh.visible = card.id !== this.inspectingDevCardId;
      nextViewerDevs.push(item);
    });
    for (const stale of prevById.values()) {
      this.viewerTableGroup.remove(stale.mesh);
    }
    this.viewerDevMeshes = nextViewerDevs;

    openedDevGaps.forEach((g, gIdx) => {
      g.viewerWorldPos = getDevSlotCoords(unplayedDevs.length + gIdx, Math.max(1, totalDevSlots));
    });
    this._viewerNextDevSlotWorld = getDevSlotCoords(totalDevSlots, Math.max(1, totalDevSlots));

    // Rebuild static Knights + Award floor props cleanly in their own subgroup (right side of ocean floor)
    if (!this.viewerPropsGroup) {
      this.viewerPropsGroup = new THREE.Group();
      this.viewerTableGroup.add(this.viewerPropsGroup);
    } else if (!this.viewerTableGroup.children.includes(this.viewerPropsGroup)) {
      this.viewerTableGroup.add(this.viewerPropsGroup);
    }
    this.viewerPropsGroup.clear();

    const viewerRoadHolderId = this.awardHolderOverrides.has('longestRoad')
      ? this.awardHolderOverrides.get('longestRoad')
      : state.longestRoadPlayerId;
    const viewerArmyHolderId = this.awardHolderOverrides.has('largestArmy')
      ? this.awardHolderOverrides.get('largestArmy')
      : state.largestArmyPlayerId;
    const awardsHeld = [];
    if (viewerArmyHolderId === player.id && !this.pendingAwardIds.has('largestArmy')) awardsHeld.push('largestArmy');
    if (viewerRoadHolderId === player.id && !this.pendingAwardIds.has('longestRoad')) awardsHeld.push('longestRoad');
    const layoutViewerAwards = [];
    for (const awType of ['largestArmy', 'longestRoad']) {
      if (awardsHeld.includes(awType) || this.incomingAwardTargets.get(awType) === player.id) {
        layoutViewerAwards.push(awType);
      }
    }

    this._viewerKnightAnchorWorld = null;
    this._viewerKnightTopMesh = null;
    const heldViewerKnights = this.pendingKnightHold.get(player.id) || 0;
    const settledViewerKnights = Math.max(0, (player.knightsPlayed || 0) - heldViewerKnights);
    const layoutViewerKnights = settledViewerKnights + (this.incomingKnightTarget.get(player.id) || 0);
    const knightStartX = safeEdgeX;
    const awardStepX = 5.28;
    const maxKnightSpanX =
      layoutViewerAwards.length > 0
        ? Math.max(
            3.36,
            screenHalfWorldX - knightStartX - (1.68 + 0.9 + 2.24) - (layoutViewerAwards.length - 1) * awardStepX - 2.35
          )
        : Math.max(3.36, screenHalfWorldX - knightStartX - 2.1);
    const {
      stepX: knightStepX,
      stepY: knightStepY,
      stepZ: knightStepZ,
      rotStep: knightRotStep,
    } = this._getKnightFanMetrics(Math.max(1, layoutViewerKnights), 1.12, maxKnightSpanX);
    const nextViewerKIdx = settledViewerKnights;
    this._viewerIncomingKnightPose = {
      pos: new THREE.Vector3(
        knightStartX + nextViewerKIdx * knightStepX,
        0.15 + nextViewerKIdx * knightStepY,
        viewerTableZ - 0.4 + nextViewerKIdx * knightStepZ
      ),
      rotY: knightRotStep * nextViewerKIdx,
    };
    if (settledViewerKnights > 0) {
      const kTmpl = this.assets.getDevCardTemplate('knight', true);
      if (kTmpl) {
        const showN = settledViewerKnights;
        for (let i = 0; i < showN; i++) {
          const km = this.assets.cloneCard(kTmpl, true);
          km.scale.setScalar(tableScale);
          km.position.set(
            knightStartX + i * knightStepX,
            0.15 + i * knightStepY,
            viewerTableZ - 0.4 + i * knightStepZ
          );
          km.rotation.y = knightRotStep * i;
          km.userData = { clickKind: 'playedKnight', playerId: player.id };
          this.viewerPropsGroup.add(km);
          if (i === showN - 1) this._viewerKnightTopMesh = km;
        }
        this._viewerKnightAnchorWorld = new THREE.Vector3(
          knightStartX + (showN - 1) * (knightStepX * 0.5),
          0.15 + (showN - 1) * knightStepY,
          viewerTableZ - 0.4 + (showN - 1) * (knightStepZ * 0.5)
        );
      }
    }

    // Held 8x12 Special Award cards lying flat on the ocean floor to the front-right of you
    if (!this.viewerAwardsGroup) {
      this.viewerAwardsGroup = new THREE.Group();
      this.viewerTableGroup.add(this.viewerAwardsGroup);
    } else if (!this.viewerTableGroup.children.includes(this.viewerAwardsGroup)) {
      this.viewerTableGroup.add(this.viewerAwardsGroup);
    }
    if (!this._awardAnchorMap) this._awardAnchorMap = new Map();
    this._awardAnchorMap.clear();
    const existingAwByType = new Map((this._viewerAwardItems || []).map((it) => [it.awardType, it]));
    const nextViewerAwItems = [];
    this._viewerAwardMeshes.clear();
    const awardStartX =
      layoutViewerKnights > 0
        ? knightStartX + (layoutViewerKnights - 1) * knightStepX + 1.68 + 0.9 + 2.24
        : safeEdgeX + 0.56;
    this._viewerAwardAnchorWorld = new THREE.Vector3(awardStartX + awardsHeld.length * awardStepX, 0.16, viewerTableZ - 0.4);
    layoutViewerAwards.forEach((awType, i) => {
      const pos = new THREE.Vector3(awardStartX + i * awardStepX, 0.16, viewerTableZ - 0.4);
      this._awardAnchorMap.set(awType, pos.clone());
      if (!awardsHeld.includes(awType)) return;
      const existing = existingAwByType.get(awType);
      if (existing) {
        existingAwByType.delete(awType);
        existing.targetPos.copy(pos);
        this._viewerAwardMeshes.set(awType, existing.mesh);
        nextViewerAwItems.push(existing);
      } else {
        const tmplAw = this.assets.getAwardCardTemplate(awType, true);
        if (!tmplAw) return;
        const am = this.assets.cloneCard(tmplAw, true);
        am.scale.setScalar(tableScale);
        am.position.copy(pos);
        am.userData = { clickKind: 'award', awardType: awType };
        this._viewerAwardMeshes.set(awType, am);
        this.viewerAwardsGroup.add(am);
        nextViewerAwItems.push({ awardType: awType, mesh: am, targetPos: pos.clone() });
      }
    });
    for (const stale of existingAwByType.values()) {
      this.viewerAwardsGroup.remove(stale.mesh);
    }
    const activeViewerAwMeshes = new Set(nextViewerAwItems.map((it) => it.mesh));
    for (let i = this.viewerAwardsGroup.children.length - 1; i >= 0; i--) {
      const ch = this.viewerAwardsGroup.children[i];
      if (!activeViewerAwMeshes.has(ch)) this.viewerAwardsGroup.remove(ch);
    }
    this._viewerAwardItems = nextViewerAwItems;

    this._syncViewerTableVisibility();
    this._applyDiscardVisualHighlights();
  }

  _syncViewerTableVisibility() {
    for (const item of this.viewerDevMeshes) {
      item.mesh.visible = item.card.id !== this.inspectingDevCardId;
    }
    if (this._viewerKnightTopMesh) {
      this._viewerKnightTopMesh.visible = this.inspectingKnightPlayerId !== this.displayedHumanId;
    }
    for (const [awType, am] of this._viewerAwardMeshes.entries()) {
      am.visible = awType !== this.inspectingAwardType;
    }
    for (const st of this.opponentStations.values()) {
      for (let k = 0; k < st.knightItems.length; k++) {
        st.knightItems[k].mesh.visible = !(
          this.inspectingKnightPlayerId === st.id && k === st.knightItems.length - 1
        );
      }
      for (const aItem of st.awardItems || []) {
        aItem.mesh.visible = aItem.awardType !== this.inspectingAwardType;
      }
    }
  }

  setDiscardSelection(countsMap, active) {
    this.discardHighlightActive = Boolean(active);
    this.discardSelectedCounts = { ...countsMap };
    if (!this.discardHighlightActive) {
      this.selectedHandIndices.clear();
    } else {
      this._reconcileSelectedHandIndices();
    }
    this._lastClickedHandIdx = null;
    this._lastClickedHandRes = null;
    this._lastClickedWasSelected = false;
    this._applyDiscardVisualHighlights();
    this._notifyNeedsRender();
  }

  rememberHandCardInteraction(res, idx, wasSelected = false) {
    this._lastClickedHandIdx = idx;
    this._lastClickedHandRes = res;
    this._lastClickedWasSelected = Boolean(wasSelected);
  }

  _reconcileSelectedHandIndices() {
    const next = new Set();
    const byRes = new Map();
    for (const r of RESOURCES) byRes.set(r, []);
    for (const item of this.humanCardMeshes) {
      if (byRes.has(item.res)) byRes.get(item.res).push(item.idx);
    }

    for (const r of RESOURCES) {
      const targetCnt = Math.max(0, this.discardSelectedCounts?.[r] || 0);
      const avail = byRes.get(r) || [];
      const kept = [];
      for (const idx of avail) {
        if (this.selectedHandIndices.has(idx)) kept.push(idx);
      }

      if (this._lastClickedHandIdx != null && this._lastClickedHandRes === r && avail.includes(this._lastClickedHandIdx)) {
        const ci = this._lastClickedHandIdx;
        if (!this._lastClickedWasSelected && kept.length < targetCnt && !kept.includes(ci)) {
          kept.push(ci);
        } else if (this._lastClickedWasSelected && kept.length > targetCnt) {
          const pos = kept.indexOf(ci);
          if (pos >= 0) kept.splice(pos, 1);
        }
      }

      while (kept.length > targetCnt) kept.pop();
      for (const idx of avail) {
        if (kept.length >= targetCnt) break;
        if (!kept.includes(idx)) kept.push(idx);
      }
      for (const idx of kept) next.add(idx);
    }
    this.selectedHandIndices = next;
  }

  setHoverCostHighlight(costMap, active) {
    this.hoverCostActive = Boolean(active && costMap);
    this.hoverCostCounts = costMap ? { ...costMap } : {};
    this._applyDiscardVisualHighlights();
    this._notifyNeedsRender();
  }

  setActiveBuildCostHighlight(costMap, active) {
    this.activeBuildCostActive = Boolean(active && costMap);
    this.activeBuildCostCounts = costMap ? { ...costMap } : {};
    this._applyDiscardVisualHighlights();
    this._notifyNeedsRender();
  }

  _applyDiscardVisualHighlights() {
    if (!this.humanCardMeshes.length) return;
    if (this.discardHighlightActive) {
      this._reconcileSelectedHandIndices();
      for (const item of this.humanCardMeshes) {
        const isSelected = this.selectedHandIndices.has(item.idx);
        item.selectedForDiscard = isSelected;
        if (item.selVisual) {
          item.selVisual.loop.visible = isSelected;
          item.selVisual.glow.visible = isSelected;
        }
      }
      return;
    }
    let activeFlag = false;
    let rem = {};
    if (this.hoverCostActive) {
      activeFlag = true;
      rem = { ...this.hoverCostCounts };
    } else if (this.activeBuildCostActive) {
      activeFlag = true;
      rem = { ...this.activeBuildCostCounts };
    }
    for (const item of this.humanCardMeshes) {
      const isSelected = activeFlag && (rem[item.res] || 0) > 0;
      if (isSelected) rem[item.res] -= 1;
      item.selectedForDiscard = isSelected;
      if (item.selVisual) {
        item.selVisual.loop.visible = isSelected;
        item.selVisual.glow.visible = isSelected;
      }
    }
  }

  screenRectCenterToWorld(clientX, clientY, targetDist = 24) {
    const el = document.querySelector('#scene-container canvas') || document.body;
    const rect = el.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.camera.updateMatrixWorld(true);
    const vec = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    return this.camera.position.clone().addScaledVector(dir, targetDist);
  }

  // --- World Projection Helpers between Hand HUD Space & Main Scene ----------

  _handPosToMainWorld(handLocalPos, targetDist = 25) {
    this.handCamera.updateMatrixWorld(true);
    const pNdc = handLocalPos.clone().project(this.handCamera);
    this.camera.updateMatrixWorld(true);
    const vec = new THREE.Vector3(pNdc.x, pNdc.y, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    return this.camera.position.clone().addScaledVector(dir, targetDist);
  }

  _computeMainScaleForHandCard(handCardScale = 0.195, targetDist = 25) {
    const handDist = 18.6;
    const tanHand = Math.tan(THREE.MathUtils.degToRad(this.handCamera.fov * 0.5));
    const tanMain = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    return handCardScale * (targetDist / handDist) * (tanMain / tanHand);
  }

  _computeMainPoseForHandSlot(handWorldPos, handCardQuat, handCardScale, targetDist = 24.4) {
    this.handCamera.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    const pNdc = handWorldPos.clone().project(this.handCamera);
    const vec = new THREE.Vector3(pNdc.x, pNdc.y, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    const mainPos = this.camera.position.clone().addScaledVector(dir, targetDist);

    const pViewHand = handWorldPos.clone().applyMatrix4(this.handCamera.matrixWorldInverse);
    const pViewMain = mainPos.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const zHand = Math.max(1, -pViewHand.z);
    const zMain = Math.max(1, -pViewMain.z);
    const tanHand = Math.tan(THREE.MathUtils.degToRad(this.handCamera.fov * 0.5));
    const tanMain = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const mainScale = handCardScale * (zMain / zHand) * (tanMain / tanHand);

    const qView = this.handCamera.quaternion.clone().invert().multiply(handCardQuat);
    const mainQuat = this.camera.quaternion.clone().multiply(qView);

    return { pos: mainPos, quat: mainQuat, scale: mainScale };
  }

  _getHandResourceAnchorWorld(res) {
    this.handFanPlane.updateMatrixWorld(true);
    const match = this.humanCardMeshes.find((c) => c.res === res);
    if (match) {
      const lp = match.basePos.clone().applyMatrix4(this.handFanPlane.matrixWorld);
      return this._handPosToMainWorld(lp, 25);
    }
    const centerLp = new THREE.Vector3(0, 0.1, 0).applyMatrix4(this.handFanPlane.matrixWorld);
    return this._handPosToMainWorld(centerLp, 25);
  }

  _getHandDevAnchorWorld() {
    if (this._viewerNextDevSlotWorld) return this._viewerNextDevSlotWorld.clone();
    const { viewerTableZ } = this._getLayoutAnchors();
    return new THREE.Vector3(-13.6, 0.14, viewerTableZ - 0.6);
  }

  _getPlayerTransferWorldPos(playerId, kind = 'resource', key = null, gapObj = null) {
    if (playerId === this.displayedHumanId) {
      if (kind === 'dev') return this._getHandDevAnchorWorld();
      if (gapObj && gapObj.handLocalPos) {
        return this._handPosToMainWorld(gapObj.handLocalPos, 25);
      }
      return this._getHandResourceAnchorWorld(key || 'holz');
    }
    const st = this.opponentStations.get(playerId);
    if (st) {
      if (kind === 'dev') return st.tableWorldPos.clone();
      st.fanPlane.updateMatrixWorld(true);
      if (gapObj && gapObj.slotIdx != null) {
        const pose = this._computeOpponentCardSlotPose(gapObj.slotIdx, gapObj.totalSlots || 1);
        return pose.pos.clone().applyMatrix4(st.fanPlane.matrixWorld);
      }
      if (st.cardItems.length > 0) {
        const midItem = st.cardItems[Math.floor(st.cardItems.length * 0.5)];
        return midItem.targetPos.clone().applyMatrix4(st.fanPlane.matrixWorld);
      }
      return st.worldPos.clone();
    }
    return new THREE.Vector3(0, 4, 0);
  }

  _getOpponentSlotQuaternion(st, theta = 0) {
    st.fanPlane.updateMatrixWorld(true);
    const qPlane = new THREE.Quaternion();
    st.fanPlane.getWorldQuaternion(qPlane);
    const qCard = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -theta, -0.1, 'XYZ'));
    qPlane.multiply(qCard);
    return qPlane;
  }

  // --- Card Flight Choreography & Smooth Gap Openings -----------------------

  _getPendingRes(pid, res) {
    return this.pendingResArrivals.get(pid)?.[res] || 0;
  }

  _getTotalPendingRes(pid) {
    const m = this.pendingResArrivals.get(pid);
    if (!m) return 0;
    let sum = 0;
    for (const v of Object.values(m)) sum += v || 0;
    return sum;
  }

  _getPendingDeparture(pid, res) {
    return this.pendingResDepartures.get(pid)?.[res] || 0;
  }

  _getTotalPendingDepartures(pid) {
    const m = this.pendingResDepartures.get(pid);
    if (!m) return 0;
    let sum = 0;
    for (const v of Object.values(m)) sum += v || 0;
    return sum;
  }

  _addPendingDeparture(pid, res, delta) {
    if (!pid) return;
    const key = RESOURCES.includes(res) ? res : '_hidden';
    if (!this.pendingResDepartures.has(pid)) this.pendingResDepartures.set(pid, {});
    const m = this.pendingResDepartures.get(pid);
    m[key] = Math.max(0, (m[key] || 0) + delta);
  }

  holdPendingPlayerTrade(fromId, toId, offerMap, requestMap) {
    if (!this.active || !fromId || !toId) return;
    for (const r of RESOURCES) {
      const giveAmt = offerMap?.[r] || 0;
      if (giveAmt > 0) {
        this._addPendingDeparture(fromId, r, giveAmt);
        this._addPendingArrival(toId, 'resource', r, giveAmt);
      }
      const getAmt = requestMap?.[r] || 0;
      if (getAmt > 0) {
        this._addPendingDeparture(toId, r, getAmt);
        this._addPendingArrival(fromId, 'resource', r, getAmt);
      }
    }
  }

  /**
   * Reserves monopoly resource transfers visually before announcement / staggered launch,
   * so victims do not lose cards from their hand fans prematurely. Idempotent per play.
   */
  holdPendingMonopoly(thiefId, resourceKey, takenByVictim) {
    if (!this.active || !thiefId || !resourceKey || !takenByVictim) return;
    const holdKey = `${thiefId}:${resourceKey}`;
    if (this._activeMonopolyHoldKey === holdKey) return;
    let total = 0;
    for (const [victimId, amt] of Object.entries(takenByVictim)) {
      if (!(amt > 0) || !victimId) continue;
      this._addPendingDeparture(victimId, resourceKey, amt);
      this._addPendingArrival(thiefId, 'resource', resourceKey, amt);
      total += amt;
    }
    if (total > 0) {
      this._activeMonopolyHoldKey = holdKey;
    }
  }

  _addPendingArrival(pid, cardKind, cardKey, delta) {
    if (!pid) return;
    if (cardKind === 'dev') {
      const cur = (this.pendingDevArrivals.get(pid) || 0) + delta;
      this.pendingDevArrivals.set(pid, Math.max(0, cur));
      return;
    }
    const key = RESOURCES.includes(cardKey) ? cardKey : '_hidden';
    if (!this.pendingResArrivals.has(pid)) this.pendingResArrivals.set(pid, {});
    const m = this.pendingResArrivals.get(pid);
    m[key] = Math.max(0, (m[key] || 0) + delta);
  }

  /**
   * Reserves payout cards in hand & bank trays while dice bowl is still shrinking,
   * so hands/trays do not jump prematurely before sequential flights launch.
   */
  holdPendingPayouts(payoutsByPlayer, state) {
    if (!payoutsByPlayer || !this.active) return;
    for (const [pid, pMap] of Object.entries(payoutsByPlayer)) {
      if (!pMap) continue;
      for (const r of RESOURCES) {
        const amt = pMap[r] || 0;
        if (amt > 0) {
          this._addPendingArrival(pid, 'resource', r, amt);
          this.pendingBankHold[r] = (this.pendingBankHold[r] || 0) + amt;
        }
      }
    }
    if (state) this._reconcileTrayStacks(state);
  }

  animateTransfer({
    fromKind,
    fromId,
    toKind,
    toId,
    cardKind = 'resource',
    cardKey = 'holz',
    delay = 0,
    duration = 0.72,
    questionUpForOthers = false,
    alreadyReservedPending = false,
    releaseBankHold = false,
    releaseDepartureOnLaunch = false,
    batchId = null,
    customStartPos = null,
    customStartRot = null,
    customStartScale = null,
    customExitAbovePos = null,
    hoverFanPose = null,
    onArrive = null,
  }) {
    let startPos;
    let fromTray = false;
    let startRot = new THREE.Euler(0, 0, 0);
    let startQuat = null;
    let startScale = 0.62;
    let exitAbovePos = customExitAbovePos ? customExitAbovePos.clone() : null;
    const isFromViewer = !customStartPos && fromKind === 'player' && fromId === this.displayedHumanId;
    if (customStartPos) {
      startPos = customStartPos.clone();
      if (customStartRot) startRot.copy(customStartRot);
      if (customStartScale != null) startScale = customStartScale;
    } else if (fromKind === 'tray') {
      const st = this.traySlotStates.get(fromId);
      startPos = st ? st.worldPos.clone() : new THREE.Vector3(-25, 1.5, 17);
      fromTray = true;
      startRot.set(0, st ? st.trayRotY : 0, 0);
      startScale = st ? st.trayScale * 0.945 : 0.68;
    } else {
      startPos = this._getPlayerTransferWorldPos(fromId, cardKind === 'dev' ? 'dev' : 'resource', cardKey);
      if (fromId === this.displayedHumanId) {
        if (cardKind === 'dev') {
          startScale = 0.56;
          startRot.set(0, 0, 0);
        } else {
          startScale = this._computeMainScaleForHandCard(0.205, 25);
          startRot.set(0.84, 0, 0);
        }
        if (!exitAbovePos && cardKind === 'resource') {
          this.handFanPlane.updateMatrixWorld(true);
          const match = this.humanCardMeshes.find((c) => c.res === cardKey);
          const baseHand = match ? match.basePos.clone() : new THREE.Vector3(0, 0.1, 0);
          const lpAbove = baseHand.add(new THREE.Vector3(0, 0.28, -1.68)).applyMatrix4(this.handFanPlane.matrixWorld);
          exitAbovePos = this._handPosToMainWorld(lpAbove, 24.4);
        }
      } else {
        const ost = this.opponentStations.get(fromId);
        startScale = 0.56;
        if (cardKind === 'dev') {
          startRot.set(0, ost ? ost.toCenterYaw : 0, 0);
        } else if (ost) {
          startQuat = this._getOpponentSlotQuaternion(ost, 0);
        }
      }
    }

    const isRecipientOpp = toKind === 'player' && toId !== this.displayedHumanId;
    const isSenderOpp = fromKind === 'player' && fromId !== this.displayedHumanId;
    const trackPendingId = toKind === 'player' ? toId : null;
    const flightId = ++this._flightSeq;
    let gapObj = null;
    if (trackPendingId && cardKind !== 'award') {
      if (!alreadyReservedPending) {
        this._addPendingArrival(trackPendingId, cardKind === 'dev' ? 'dev' : 'resource', cardKey, 1);
      }
      gapObj = {
        flightId,
        batchId: batchId || flightId,
        resKey: cardKey,
        isDev: cardKind === 'dev',
        opened: false,
        landedAhead: 0,
        slotIdx: null,
        totalSlots: null,
      };
      if (!this.incomingGaps.has(trackPendingId)) this.incomingGaps.set(trackPendingId, []);
      this.incomingGaps.get(trackPendingId).push(gapObj);
    }

    const resolveEndState = () => {
      if (toKind === 'tray') {
        const st = this.traySlotStates.get(toId);
        return {
          pos: st ? st.worldPos.clone() : new THREE.Vector3(-25, 1.5, 17),
          rot: new THREE.Euler(0, st ? st.trayRotY : 0, 0),
          quat: null,
          scale: st ? st.trayScale * 0.945 : 0.68,
        };
      }
      if (toId === this.displayedHumanId) {
        const handScale = gapObj?.cardScale || 0.205;
        if (cardKind !== 'dev' && gapObj?.tuckAboveHandLocal && gapObj.slotPoseRot) {
          this.handFanPlane.updateMatrixWorld(true);
          const qPlane = new THREE.Quaternion();
          this.handFanPlane.getWorldQuaternion(qPlane);
          const qCardWorld = qPlane.multiply(new THREE.Quaternion().setFromEuler(gapObj.slotPoseRot));
          const matched = this._computeMainPoseForHandSlot(
            gapObj.tuckAboveHandLocal,
            qCardWorld,
            handScale,
            24.4
          );
          return {
            pos: this._getPlayerTransferWorldPos(toId, 'resource', cardKey, gapObj),
            tuckAbovePos: matched.pos,
            rot: new THREE.Euler(0.84, -(gapObj.slotTheta || 0), 0),
            quat: matched.quat,
            scale: matched.scale,
          };
        }
        if (cardKind === 'dev') {
          const targetPos = gapObj?.viewerWorldPos
            ? gapObj.viewerWorldPos.clone()
            : this._getPlayerTransferWorldPos(toId, 'dev', cardKey, gapObj);
          return {
            pos: targetPos,
            tuckAbovePos: null,
            rot: new THREE.Euler(0, 0, 0),
            quat: null,
            scale: 0.56,
          };
        }
        const pos = this._getPlayerTransferWorldPos(toId, 'resource', cardKey, gapObj);
        return {
          pos,
          tuckAbovePos: null,
          rot: new THREE.Euler(0.84, -(gapObj?.slotTheta || 0), 0),
          quat: null,
          scale: this._computeMainScaleForHandCard(handScale, 25),
        };
      }
      const st = this.opponentStations.get(toId);
      const yaw = st ? st.toCenterYaw : 0;
      if (cardKind === 'dev') {
        let targetPos = st ? st.tableWorldPos.clone() : new THREE.Vector3(0, 0.2, -30);
        if (st && gapObj?.tableLocalPos) {
          st.tableRoot.updateMatrixWorld(true);
          targetPos = gapObj.tableLocalPos.clone().applyMatrix4(st.tableRoot.matrixWorld);
        }
        return {
          pos: targetPos,
          rot: new THREE.Euler(0, yaw, 0),
          quat: null,
          scale: 0.56,
        };
      }
      // Exact world quaternion from st.fanPlane so card tips smoothly during flight & enters cleanly along open bottom edge
      const slotIdx = gapObj?.slotIdx ?? 0;
      const totalSlots = Math.max(1, gapObj?.totalSlots || 1);
      const stepAngle = totalSlots > 1 ? Math.min(0.185, 1.38 / (totalSlots - 1)) : 0;
      const slotTheta = gapObj && gapObj.slotIdx != null ? (slotIdx - (totalSlots - 1) * 0.5) * stepAngle : 0;
      const destPos = this._getPlayerTransferWorldPos(toId, 'resource', cardKey, gapObj);
      let oppApproachPos = null;
      if (st) {
        const slotPose = this._computeOpponentCardSlotPose(slotIdx, totalSlots);
        const edgeIn = new THREE.Vector3(-0.75, 0, -1.5).applyEuler(slotPose.rot);
        oppApproachPos = slotPose.pos.clone().add(edgeIn).applyMatrix4(st.fanPlane.matrixWorld);
      }
      return {
        pos: destPos,
        oppApproachPos,
        rot: new THREE.Euler(1.16, yaw, 0),
        quat: st ? this._getOpponentSlotQuaternion(st, slotTheta) : null,
        scale: 0.56,
      };
    };

    let flyingMesh;
    if (cardKind === 'backDouble' || (isSenderOpp && toKind === 'tray' && cardKey === 'hidden')) {
      flyingMesh = this._makeThickFlyingCard('backDouble', null);
    } else if (cardKind === 'dev' && questionUpForOthers) {
      flyingMesh = this._makeThickFlyingCard('dev', 'ereigniskarte', { faceDown: true, questionUp: true });
    } else if (cardKind === 'dev') {
      flyingMesh = this._makeThickFlyingCard('dev', cardKey, { faceDown: isRecipientOpp || cardKey === 'ereigniskarte' });
    } else {
      flyingMesh = this._makeThickFlyingCard('resource', cardKey);
    }

    flyingMesh.position.copy(startPos);
    if (startQuat) flyingMesh.quaternion.copy(startQuat);
    else flyingMesh.rotation.copy(startRot);
    flyingMesh.scale.setScalar(startScale);
    if (delay > 0) flyingMesh.visible = false;
    this.flightGroup.add(flyingMesh);

    const endInit = resolveEndState();
    const arcPeak = Math.max(startPos.y, endInit.pos.y) + (fromKind === 'tray' || toKind === 'tray' ? 6.5 : 7.5);

    this._notifyNeedsRender();
    this.flights.push({
      id: flightId,
      mesh: flyingMesh,
      startPos,
      startRot,
      startQuat,
      startScale,
      resolveEndState,
      arcPeak,
      delay,
      elapsed: 0,
      duration,
      started: false,
      fromTray,
      fromId: fromKind === 'player' ? fromId : null,
      fromSlotKey: fromTray ? fromId : null,
      toSlotKey: toKind === 'tray' ? toId : null,
      cardKind,
      cardKey,
      trackPendingId,
      gapObj,
      batchId: gapObj?.batchId || null,
      handMesh: null,
      isRecipientOpp,
      releaseBankHold,
      releaseDepartureOnLaunch,
      isFromViewer,
      exitAbovePos,
      hoverFanPose,
      isToViewer: toKind === 'player' && toId === this.displayedHumanId,
      onArrive,
    });
  }

  _captureViewerHandStartPoses() {
    const map = {};
    if (!this.humanCardMeshes?.length) return map;
    this.handFanPlane.updateMatrixWorld(true);
    for (const item of this.humanCardMeshes) {
      const lpStart = item.basePos.clone().applyMatrix4(this.handFanPlane.matrixWorld);
      const lpAbove = item.basePos
        .clone()
        .add(new THREE.Vector3(0, 0.28, -1.68))
        .applyMatrix4(this.handFanPlane.matrixWorld);
      if (!map[item.res]) map[item.res] = [];
      map[item.res].push({
        startPos: this._handPosToMainWorld(lpStart, 25),
        exitAbovePos: this._handPosToMainWorld(lpAbove, 24.4),
        rot: new THREE.Euler(0.84, item.baseRot.y, 0),
        scale: this._computeMainScaleForHandCard(item.baseScale || 0.205, 25),
      });
    }
    return map;
  }

  _computeMiniHoverFanPose(slotIdx, totalSlots) {
    this.handFanPlane.updateMatrixWorld(true);
    const hoverScale = totalSlots > 5 ? Math.max(0.18, 0.24 - (totalSlots - 5) * 0.012) : 0.24;
    const radius = 4.5;
    const step = totalSlots > 1 ? Math.min(0.225, 1.3 / (totalSlots - 1)) : 0;
    const mid = (totalSlots - 1) * 0.5;
    const theta = (slotIdx - mid) * step;
    const bx = radius * Math.sin(theta);
    const bz = -3.35 + 0.65 * radius * (1.0 - Math.cos(theta));
    const by = 0.65;
    const worldHandPos = new THREE.Vector3(bx, by, bz).applyMatrix4(this.handFanPlane.matrixWorld);
    const qPlane = new THREE.Quaternion();
    this.handFanPlane.getWorldQuaternion(qPlane);
    const qHand = qPlane.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -theta, 0)));
    return this._computeMainPoseForHandSlot(worldHandPos, qHand, hoverScale, 23.6 - slotIdx * 0.36);
  }

  animatePayouts(
    payoutsByPlayer,
    state,
    { startPlayerId = null, cardStagger = 0.085, playerGap = 0.26, alreadyReservedPending = false } = {}
  ) {
    if (!payoutsByPlayer || !this.active) return 0;

    // Order players starting with whoever rolled the dice, then clockwise around the board!
    const order = state.playerOrder || [];
    const n = order.length;
    const anchorPid = startPlayerId || order[state.activePlayerIndex];
    const startIdx = Math.max(0, order.indexOf(anchorPid));
    const clockwiseOrder = [];
    for (let i = 0; i < n; i++) clockwiseOrder.push(order[(startIdx + i) % n]);

    let stagger = 0;
    const simCounts = {};
    for (const r of RESOURCES) {
      let totalOut = 0;
      if (alreadyReservedPending) {
        totalOut = this.pendingBankHold[r] || 0;
      } else {
        for (const pid of clockwiseOrder) {
          totalOut += payoutsByPlayer[pid]?.[r] || 0;
        }
      }
      simCounts[r] = (state.bank[r] || 0) + totalOut;
    }

    for (const pid of clockwiseOrder) {
      const pMap = payoutsByPlayer[pid];
      if (!pMap) continue;
      let playerHadCards = false;
      const batchId = ++this._batchSeq;
      for (const r of RESOURCES) {
        const amt = pMap[r] || 0;
        for (let i = 0; i < amt; i++) {
          playerHadCards = true;
          const remainingAfterLaunch = Math.max(0, (simCounts[r] || 0) - 1);
          simCounts[r] = remainingAfterLaunch;
          this.animateTransfer({
            fromKind: 'tray',
            fromId: r,
            toKind: 'player',
            toId: pid,
            cardKind: 'resource',
            cardKey: r,
            delay: stagger,
            duration: 0.72,
            alreadyReservedPending,
            releaseBankHold: alreadyReservedPending,
            batchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          const stFlight = this.flights[this.flights.length - 1];
          if (stagger === 0) {
            if (alreadyReservedPending && this.pendingBankHold[r] > 0) {
              this.pendingBankHold[r] -= 1;
            }
            this._consumeTrayTopCardAnimated(r, remainingAfterLaunch);
          } else {
            stFlight.consumeTrayOnLaunch = true;
            stFlight.consumeRemaining = remainingAfterLaunch;
          }
          stagger += cardStagger;
        }
      }
      if (playerHadCards) {
        stagger += playerGap;
      }
    }
    return stagger > 0 ? Math.max(0, stagger - playerGap + 0.72) : 0;
  }

  animateSpendToBank(playerId, costMap, state, { customStartPositionsByRes = null } = {}) {
    if (!costMap || !this.active) return;
    const queues = {};
    if (customStartPositionsByRes) {
      for (const [k, arr] of Object.entries(customStartPositionsByRes)) {
        queues[k] = arr.slice();
      }
    }
    const viewerStartByRes =
      !customStartPositionsByRes && playerId === this.displayedHumanId
        ? this._captureViewerHandStartPoses()
        : {};

    let stagger = 0;
    for (const [r, amt] of Object.entries(costMap)) {
      for (let i = 0; i < (amt || 0); i++) {
        const customPos = queues[r]?.shift() || null;
        const slotPose = !customPos ? viewerStartByRes[r]?.shift() || null : null;
        this.animateTransfer({
          fromKind: 'player',
          fromId: playerId,
          toKind: 'tray',
          toId: r,
          cardKind: 'resource',
          cardKey: r,
          delay: stagger,
          duration: customPos ? 0.62 : slotPose ? 0.7 : 0.58,
          customStartPos: customPos || slotPose?.startPos || null,
          customStartRot: customPos ? new THREE.Euler(0.32, 0, 0) : slotPose?.rot || null,
          customStartScale: customPos ? 0.5 : slotPose?.scale || null,
          customExitAbovePos: slotPose?.exitAbovePos || null,
          onArrive: () => {
            if (this.onCardSound) this.onCardSound('place');
            this.syncState(state);
          },
        });
        stagger += 0.08;
      }
    }
  }

  animateBuyDevCard(playerId, card, costMap, state) {
    if (!this.active) return;
    this.animateSpendToBank(playerId, costMap, state);
    const isHuman = playerId === this.displayedHumanId;
    const remainingDev = state.devDeck.length;

    if (isHuman && card && state.phase !== 'gameover') {
      // Hold tray stack intact briefly, compute the new floor destination silently,
      // and launch directly from the tray up into the front showcase reveal before laying down!
      this.closeInspect({ skipReturnAnim: true });
      this.pendingBankHold.ereigniskarte = (this.pendingBankHold.ereigniskarte || 0) + 1;
      this.syncState(state);
      this.showDevCardReveal(card, {
        autoDismissSec: 3.4,
        isJustBought: true,
        fromTray: true,
        delay: 0.88,
        remainingDev,
      });
      return;
    }

    // Opponent purchase: fly with (!) front face up onto opponent's ocean floor slot (matches resting orientation)
    this.animateTransfer({
      fromKind: 'tray',
      fromId: 'ereigniskarte',
      toKind: 'player',
      toId: playerId,
      cardKind: 'dev',
      cardKey: 'ereigniskarte',
      questionUpForOthers: false,
      delay: 0.88,
      duration: 0.65,
      onArrive: () => {
        if (this.onCardSound) this.onCardSound('place');
        this.syncState(state);
      },
    });
    const lastF = this.flights[this.flights.length - 1];
    lastF.consumeTrayOnLaunch = true;
    lastF.consumeRemaining = remainingDev;
  }

  animatePlayerTrade(fromId, toId, offerMap, requestMap, state, { alreadyReservedPending = false } = {}) {
    if (!this.active) return;
    const viewerStartByRes =
      fromId === this.displayedHumanId || toId === this.displayedHumanId
        ? this._captureViewerHandStartPoses()
        : {};
    if (!alreadyReservedPending) {
      this.holdPendingPlayerTrade(fromId, toId, offerMap, requestMap);
      this.syncState(state);
    }

    const humanIsFrom = fromId === this.displayedHumanId;
    const humanIsTo = toId === this.displayedHumanId;
    const countMap = (m) => RESOURCES.reduce((s, r) => s + (m?.[r] || 0), 0);
    const offerTotal = countMap(offerMap);
    const reqTotal = countMap(requestMap);
    const hoverInSec = 0.28;
    const hoverHoldSec = 0.65;
    const hoverLaunchAt = hoverInSec + hoverHoldSec;

    let stagger = humanIsTo && offerTotal > 0 && reqTotal > 0 ? hoverLaunchAt + 0.05 : 0;
    let offerHoverIdx = 0;
    const offerBatchId = ++this._batchSeq;
    for (const r of RESOURCES) {
      for (let i = 0; i < (offerMap[r] || 0); i++) {
        if (humanIsFrom) {
          const slotPose = viewerStartByRes[r]?.shift() || null;
          const hoverPose = this._computeMiniHoverFanPose(offerHoverIdx, offerTotal);
          const entryDelay = offerHoverIdx * 0.055;
          const holdSec = Math.max(0.4, hoverLaunchAt + offerHoverIdx * 0.06 - (entryDelay + hoverInSec));
          const flySec = 0.66;
          this.animateTransfer({
            fromKind: 'player',
            fromId,
            toKind: 'player',
            toId,
            cardKind: 'resource',
            cardKey: r,
            delay: entryDelay,
            duration: hoverInSec + holdSec + flySec,
            customStartPos: slotPose?.startPos || null,
            customStartRot: slotPose?.rot || null,
            customStartScale: slotPose?.scale || null,
            hoverFanPose: {
              pos: hoverPose.pos,
              quat: hoverPose.quat,
              scale: hoverPose.scale,
              hoverInSec,
              hoverHoldSec: holdSec,
            },
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            batchId: offerBatchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          offerHoverIdx += 1;
        } else {
          this.animateTransfer({
            fromKind: 'player',
            fromId,
            toKind: 'player',
            toId,
            cardKind: 'resource',
            cardKey: r,
            delay: stagger,
            duration: 0.66,
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            batchId: offerBatchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          stagger += 0.085;
        }
      }
    }

    let backStagger = humanIsFrom && offerTotal > 0 ? hoverLaunchAt + 0.05 : 0.14;
    let reqHoverIdx = 0;
    const reqBatchId = ++this._batchSeq;
    for (const r of RESOURCES) {
      for (let i = 0; i < (requestMap[r] || 0); i++) {
        if (humanIsTo) {
          const slotPose = viewerStartByRes[r]?.shift() || null;
          const hoverPose = this._computeMiniHoverFanPose(reqHoverIdx, reqTotal);
          const entryDelay = reqHoverIdx * 0.055;
          const holdSec = Math.max(0.4, hoverLaunchAt + reqHoverIdx * 0.06 - (entryDelay + hoverInSec));
          const flySec = 0.66;
          this.animateTransfer({
            fromKind: 'player',
            fromId: toId,
            toKind: 'player',
            toId: fromId,
            cardKind: 'resource',
            cardKey: r,
            delay: entryDelay,
            duration: hoverInSec + holdSec + flySec,
            customStartPos: slotPose?.startPos || null,
            customStartRot: slotPose?.rot || null,
            customStartScale: slotPose?.scale || null,
            hoverFanPose: {
              pos: hoverPose.pos,
              quat: hoverPose.quat,
              scale: hoverPose.scale,
              hoverInSec,
              hoverHoldSec: holdSec,
            },
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            batchId: reqBatchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          reqHoverIdx += 1;
        } else {
          this.animateTransfer({
            fromKind: 'player',
            fromId: toId,
            toKind: 'player',
            toId: fromId,
            cardKind: 'resource',
            cardKey: r,
            delay: backStagger,
            duration: 0.66,
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            batchId: reqBatchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          backStagger += 0.085;
        }
      }
    }
  }

  animateStealCard(victimId, thiefId, resourceKey, state) {
    if (!this.active || !victimId || !thiefId) return;
    const visibleToHuman = thiefId === this.displayedHumanId || victimId === this.displayedHumanId;
    this.animateTransfer({
      fromKind: 'player',
      fromId: victimId,
      toKind: 'player',
      toId: thiefId,
      cardKind: visibleToHuman && resourceKey ? 'resource' : 'backDouble',
      cardKey: resourceKey || 'backDouble',
      duration: 0.68,
      onArrive: () => {
        if (this.onCardSound) this.onCardSound('arrive');
        this.syncState(state);
      },
    });
  }

  animateMonopolyTransfer(thiefId, resourceKey, takenByVictim, state) {
    if (!this.active || !takenByVictim) return;
    this.holdPendingMonopoly(thiefId, resourceKey, takenByVictim);
    this._activeMonopolyHoldKey = null;
    this.syncState(state);
    const viewerStartByRes =
      thiefId !== this.displayedHumanId && (takenByVictim[this.displayedHumanId] || 0) > 0
        ? this._captureViewerHandStartPoses()
        : {};
    let oppStagger = 0;
    const batchId = ++this._batchSeq;
    for (const [victimId, amt] of Object.entries(takenByVictim)) {
      if (!(amt > 0)) continue;
      if (victimId === this.displayedHumanId && thiefId !== this.displayedHumanId) {
        const hoverInSec = 0.28;
        const hoverBaseHold = 0.72;
        const flySec = 0.68;
        for (let i = 0; i < amt; i++) {
          const slotPose = viewerStartByRes[resourceKey]?.shift() || null;
          const hoverPose = this._computeMiniHoverFanPose(i, amt);
          const entryDelay = i * 0.05;
          const holdSec = Math.max(0.35, hoverInSec + hoverBaseHold + i * 0.055 - (entryDelay + hoverInSec));
          this.animateTransfer({
            fromKind: 'player',
            fromId: victimId,
            toKind: 'player',
            toId: thiefId,
            cardKind: 'resource',
            cardKey: resourceKey,
            delay: entryDelay,
            duration: hoverInSec + holdSec + flySec,
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            customStartPos: slotPose?.startPos || null,
            customStartRot: slotPose?.rot || null,
            customStartScale: slotPose?.scale || null,
            hoverFanPose: {
              pos: hoverPose.pos,
              quat: hoverPose.quat,
              scale: hoverPose.scale,
              hoverInSec,
              hoverHoldSec: holdSec,
            },
            batchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
        }
      } else {
        for (let i = 0; i < amt; i++) {
          this.animateTransfer({
            fromKind: 'player',
            fromId: victimId,
            toKind: 'player',
            toId: thiefId,
            cardKind: 'resource',
            cardKey: resourceKey,
            delay: oppStagger,
            duration: 0.72,
            alreadyReservedPending: true,
            releaseDepartureOnLaunch: true,
            batchId,
            onArrive: () => {
              if (this.onCardSound) this.onCardSound('arrive');
              this.syncState(state);
            },
          });
          oppStagger += 0.085;
        }
      }
    }
    this.syncState(state);
  }

  /**
   * When a player newly claims/steals Handelsroute or Rittermacht:
   * - If taken from prevHolderId, lift seamlessly from their table into showcase first.
   * - If claimed for the first time, glide in smoothly from above into showcase.
   * Then fly cleanly onto the new owner's table spot!
   */
  animateAwardTransfer(awardType, prevHolderId, newHolderId, state, { onComplete = null } = {}) {
    if (!this.active || !newHolderId) {
      this.awardHolderOverrides.delete(awardType);
      if (onComplete) onComplete();
      return;
    }
    let startFloorPose = null;
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      if (f.cardKind === 'award' && f.cardKey === awardType) {
        startFloorPose = {
          pos: f.mesh.position.clone(),
          quat: f.mesh.quaternion.clone(),
          scale: f.mesh.scale.x || 0.56,
        };
        this.flightGroup.remove(f.mesh);
        this.flights.splice(i, 1);
      }
    }
    if (this.inspectState) {
      if (this.inspectState.kind === 'award' && this.inspectState.awardType === awardType && this.inspectState.onClose) {
        this.inspectState.onClose = null;
      }
      this.closeInspect({ skipReturnAnim: true });
    }
    if (!startFloorPose && prevHolderId) {
      startFloorPose = this._getAwardFloorPoseForPlayer(awardType, prevHolderId);
    }
    this.incomingAwardTargets.delete(awardType);
    this.awardHolderOverrides.delete(awardType);
    this.pendingAwardIds.add(awardType);
    this.syncState(state);

    this.showAwardCardInspect(awardType, state, {
      autoDismissSec: 3.4,
      justClaimed: true,
      fromFloor: false,
      entryFloorPose: startFloorPose,
      slideFromTop: !startFloorPose,
      onCloseFlyToOwner: () => this._flyAwardToOwnerTable(awardType, prevHolderId, newHolderId, state, onComplete),
    });
  }

  _flyAwardToOwnerTable(awardType, prevHolderId, newHolderId, state, onComplete = null) {
    if (!this.active) {
      this.pendingAwardIds.delete(awardType);
      this.incomingAwardTargets.delete(awardType);
      if (onComplete) onComplete();
      return;
    }
    const showcaseHandPos = new THREE.Vector3(0, 2.85, 2.25);
    const showcaseScale = 0.34;
    const showcaseRotX = 0.84;
    const startBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX, 0, 0));
    const startPose = this._computeMainPoseForHandSlot(showcaseHandPos, startBaseQuat, showcaseScale, 22.0);

    this.incomingAwardTargets.set(awardType, newHolderId);
    this.syncState(state);

    const awMesh = this._makeThickFlyingCard('award', awardType);
    awMesh.position.copy(startPose.pos);
    awMesh.quaternion.copy(startPose.quat);
    awMesh.scale.setScalar(startPose.scale);
    this.flightGroup.add(awMesh);

    const resolveEndState = () => {
      if (newHolderId === this.displayedHumanId) {
        const { viewerTableZ } = this._getLayoutAnchors();
        const anchor =
          this._awardAnchorMap?.get(awardType) ||
          this._viewerAwardAnchorWorld ||
          new THREE.Vector3(17.5, 0.16, viewerTableZ - 0.4);
        return {
          pos: anchor.clone(),
          rot: new THREE.Euler(0, 0, 0),
          quat: null,
          scale: 0.56,
        };
      }
      const nst = this.opponentStations.get(newHolderId);
      const yaw = nst ? nst.toCenterYaw : 0;
      const localPos = nst?.awardLocalPosMap?.get(awardType);
      let worldPos;
      if (nst && localPos) {
        nst.tableRoot.updateMatrixWorld();
        worldPos = nst.tableRoot.localToWorld(localPos.clone());
      } else {
        worldPos = nst ? nst.tableWorldPos.clone() : new THREE.Vector3(0, 0.2, -30);
      }
      return {
        pos: worldPos,
        rot: new THREE.Euler(0, yaw, 0),
        quat: null,
        scale: 0.56,
      };
    };

    const endInit = resolveEndState();
    this.flights.push({
      id: ++this._flightSeq,
      mesh: awMesh,
      startPos: startPose.pos.clone(),
      startRot: new THREE.Euler(),
      startQuat: startPose.quat.clone(),
      startScale: startPose.scale,
      resolveEndState,
      arcPeak: Math.max(startPose.pos.y, endInit.pos.y) + 4.8,
      delay: 0,
      elapsed: 0,
      duration: 0.76,
      started: true,
      fromTray: false,
      cardKind: 'award',
      cardKey: awardType,
      onArrive: () => {
        this.pendingAwardIds.delete(awardType);
        this.incomingAwardTargets.delete(awardType);
        if (this.onCardSound) this.onCardSound('place');
        this.syncState(state);
        if (onComplete) onComplete();
      },
    });
  }

  // --- Close-Up 3D Card Showcase & Explanations ------------------------------

  showDevCardReveal(
    card,
    {
      autoDismissSec = 0,
      isJustBought = false,
      playable = false,
      reason = '',
      fromTray = false,
      delay = 0,
      remainingDev = null,
    } = {}
  ) {
    this.closeInspect({ skipReturnAnim: true });
    const tmpl = this.assets.getDevCardTemplate(card.type, true);
    if (!tmpl) return;

    const showcaseHandPos = new THREE.Vector3(0, 2.8, 2.35);
    const showcaseScale = 0.45;
    const showcaseRotX = 0.84;
    const existingFloorItem = this.viewerDevMeshes.find((it) => it.card.id === card.id);
    const floorPos =
      existingFloorItem?.mesh?.position?.clone() ||
      this._viewerDevSlotMap.get(card.id)?.clone() ||
      this._getPlayerTransferWorldPos(this.displayedHumanId, 'dev', card.type);
    const startFloorPos = floorPos.clone();
    if (!existingFloorItem) startFloorPos.y += 0.36;

    this.inspectingDevCardId = card.id;
    this._syncViewerTableVisibility();

    const holdMesh = this.assets.cloneCard(tmpl, false);
    holdMesh.scale.setScalar(showcaseScale);
    holdMesh.position.copy(showcaseHandPos);
    holdMesh.rotation.set(showcaseRotX, 0, 0);
    holdMesh.visible = false;
    this.inspectGroup.add(holdMesh);

    const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX, 0, 0));
    const endPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);

    const traySt = fromTray ? this.traySlotStates.get('ereigniskarte') : null;
    const launchPos = traySt ? traySt.worldPos.clone() : startFloorPos;
    const launchScale = traySt ? traySt.trayScale * 0.945 : 0.56;
    const launchBaseQuat = traySt
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(0, traySt.trayRotY, 0))
      : new THREE.Quaternion();

    const flipMesh = this._makeDoubleSidedDevCard(card.type);
    flipMesh.position.copy(launchPos);
    flipMesh.scale.setScalar(launchScale);
    flipMesh.quaternion.copy(launchBaseQuat).multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI)
    );
    flipMesh.visible = delay <= 0;
    this.flightGroup.add(flipMesh);

    const meta = DEV_CARD_META[card.type] || { label: card.type, desc: '' };
    const actionHtml = isJustBought
      ? `<button type="button" class="btn primary ci-btn" data-ci-action="close">${t('devInspectBtnPutDown')}</button>`
      : playable
      ? `<button type="button" class="btn primary ci-btn" data-ci-action="play-dev">${t('devInspectBtnPlay')}</button>
         <button type="button" class="btn ghost ci-btn" data-ci-action="close">${t('devInspectBtnPutDown')}</button>`
      : `<button type="button" class="btn ghost ci-btn" data-ci-action="close">${t('devInspectBtnPutDown')}</button>`;

    const subText = isJustBought ? '' : reason || '';

    const locDev = tDev(card.type);
    const panelPayload = {
      badge: '',
      title: locDev.label || meta.label,
      desc: locDev.desc || meta.desc,
      holderLine: subText,
      buttonsHtml: actionHtml,
      autoDismissSec,
    };

    const launchAction = () => {
      if (traySt) {
        if ((this.pendingBankHold.ereigniskarte || 0) > 0) {
          this.pendingBankHold.ereigniskarte -= 1;
        }
        this._consumeTrayTopCardAnimated('ereigniskarte', remainingDev ?? 0);
      }
      if (this.onCardSound) this.onCardSound('draw');
      this._showInspectPanelDOM(panelPayload);
    };

    this.inspectState = {
      kind: 'dev',
      card,
      mesh: holdMesh,
      baseRotX: showcaseRotX,
      basePosY: showcaseHandPos.y,
      elapsed: 0,
      autoDismissSec,
      playable,
      floorPos: startFloorPos,
      flipAnim: {
        mode: 'up',
        mesh: flipMesh,
        floorPos: launchPos,
        endPos: endPose.pos.clone(),
        startScale: launchScale,
        endScale: endPose.scale,
        startBaseQuat: launchBaseQuat,
        endBaseQuat: endPose.quat.clone(),
        elapsed: 0,
        delay,
        started: delay <= 0,
        duration: traySt ? 0.56 : 0.42,
        onLaunch: launchAction,
      },
    };

    if (delay <= 0) {
      launchAction();
    }
  }

  /**
   * Brief table-wide announcement whenever a player activates an action card
   * (Knight, Road Building, Monopoly, Year of Plenty): card flies from that
   * player's dev slot (or hand) into center showcase with colored player banner,
   * auto-dismisses after autoDismissSec, then triggers onDone for follow-up moves.
   */
  showActionCardAnnouncement(
    playerId,
    devType,
    player,
    { actionText = '', desc = '', badge = '', autoDismissSec = 2.35, releaseDeckHold = false, onDone = null } = {}
  ) {
    if (!this.active) {
      if (releaseDeckHold && this.pendingDevDeckReturnHold > 0) this.pendingDevDeckReturnHold -= 1;
      onDone?.();
      return;
    }
    const locDev = tDev(devType);
    const meta = DEV_CARD_META[devType] || { label: devType, desc: '' };
    const actorColor = getPlayerDisplayHex(playerId, player?.hex || '#fbbf24');
    const sym = getPlayerSymbol(playerId);
    const ink = getContrastInk(actorColor);
    const titleHtml = actionText
      ? `<span class="ci-actor-dot"${sym ? ` data-wcag-sym="${sym}"` : ''} style="background:${actorColor};box-shadow:0 0 8px ${actorColor};--wcag-ink:${ink}"></span><span>${actionText}</span>`
      : locDev.label || meta.label;

    const prev = this.inspectState;
    const reuseInspect =
      prev?.kind === 'dev' &&
      prev?.card?.type === devType &&
      prev?.mesh &&
      playerId === this.displayedHumanId;

    if (reuseInspect) {
      if (prev.flipAnim?.mesh) {
        this.flightGroup.remove(prev.flipAnim.mesh);
        this.assets.disposeObject(prev.flipAnim.mesh);
      }
      const holdMesh = prev.mesh;
      holdMesh.visible = true;
      this.inspectingDevCardId = null;
      this.inspectState = {
        kind: 'dev-announce',
        playerId,
        devType,
        releaseDeckHold,
        mesh: holdMesh,
        baseRotX: prev.baseRotX,
        basePosY: prev.basePosY,
        showcaseHandPos: holdMesh.position.clone(),
        showcaseScale: holdMesh.scale.x || 0.45,
        elapsed: 0,
        bobPhaseOffset: prev.elapsed || 0,
        autoDismissSec,
        onClose: onDone,
        flipAnim: null,
      };
      this._showInspectPanelDOM({
        badge: '',
        title: titleHtml,
        desc: desc || locDev.desc || meta.desc,
        holderLine: '',
        buttonsHtml: '',
        autoDismissSec,
        keepBoxAnim: true,
      });
      return;
    }

    this.closeInspect({ skipReturnAnim: true });
    const tmpl = this.assets.getDevCardTemplate(devType, true);
    if (!tmpl) {
      if (releaseDeckHold && this.pendingDevDeckReturnHold > 0) this.pendingDevDeckReturnHold -= 1;
      onDone?.();
      return;
    }

    const showcaseHandPos = new THREE.Vector3(0, 2.8, 2.3);
    const showcaseScale = 0.45;
    const showcaseRotX = 0.84;

    const holdMesh = this.assets.cloneCard(tmpl, false);
    holdMesh.scale.setScalar(showcaseScale);
    holdMesh.position.copy(showcaseHandPos);
    holdMesh.rotation.set(showcaseRotX, 0, 0);
    holdMesh.visible = false;
    this.inspectGroup.add(holdMesh);

    const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX, 0, 0));
    const endPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);
    const launchPos = this._getPlayerTransferWorldPos(playerId, 'dev', devType);
    const oppSt = playerId !== this.displayedHumanId ? this.opponentStations.get(playerId) : null;
    const startBaseQuat = oppSt
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(0, oppSt.toCenterYaw || 0, 0))
      : new THREE.Quaternion();

    const flipMesh = this._makeDoubleSidedDevCard(devType);
    flipMesh.position.copy(launchPos);
    flipMesh.scale.setScalar(0.56);
    flipMesh.quaternion.copy(startBaseQuat).multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI)
    );
    this.flightGroup.add(flipMesh);

    this.inspectState = {
      kind: 'dev-announce',
      playerId,
      devType,
      releaseDeckHold,
      mesh: holdMesh,
      baseRotX: showcaseRotX,
      basePosY: showcaseHandPos.y,
      showcaseHandPos,
      showcaseScale,
      elapsed: 0,
      autoDismissSec,
      onClose: onDone,
      flipAnim: {
        mode: 'up',
        mesh: flipMesh,
        floorPos: launchPos,
        endPos: endPose.pos.clone(),
        startScale: 0.56,
        endScale: endPose.scale,
        startBaseQuat,
        endBaseQuat: endPose.quat.clone(),
        elapsed: 0,
        delay: 0,
        started: true,
        duration: 0.44,
      },
    };

    if (this.onCardSound) this.onCardSound('draw');
    this._showInspectPanelDOM({
      badge: '',
      title: titleHtml,
      desc: desc || locDev.desc || meta.desc,
      holderLine: '',
      buttonsHtml: '',
      autoDismissSec,
    });
  }

  _getAwardFloorPoseForPlayer(awardType, playerId) {
    if (!playerId) return null;
    if (playerId === this.displayedHumanId) {
      const existing = this._viewerAwardMeshes?.get(awardType);
      if (existing) {
        this.scene.updateMatrixWorld(true);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        existing.getWorldPosition(pos);
        existing.getWorldQuaternion(quat);
        return { pos, quat, scale: existing.scale.x || 0.56 };
      }
      const pos = this._awardAnchorMap?.get(awardType) || this._viewerAwardAnchorWorld;
      if (!pos) return null;
      return { pos: pos.clone(), quat: new THREE.Quaternion(), scale: 0.56 };
    }
    const st = this.opponentStations.get(playerId);
    if (!st) return null;
    const existingItem = (st.awardItems || []).find((it) => it.awardType === awardType);
    if (existingItem?.mesh) {
      this.scene.updateMatrixWorld(true);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      existingItem.mesh.getWorldPosition(pos);
      existingItem.mesh.getWorldQuaternion(quat);
      return { pos, quat, scale: existingItem.mesh.scale.x || 0.56 };
    }
    const local = st.awardLocalPosMap?.get(awardType);
    if (!local) return null;
    st.tableRoot.updateMatrixWorld(true);
    const world = st.tableRoot.localToWorld(local.clone());
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, st.toCenterYaw || 0, 0));
    return { pos: world, quat, scale: 0.56 };
  }

  _getTableAwardFloorPose(awardType, state) {
    const isRoad = awardType === 'longestRoad';
    const holderId = isRoad ? state?.longestRoadPlayerId : state?.largestArmyPlayerId;
    return this._getAwardFloorPoseForPlayer(awardType, holderId);
  }

  _getTableKnightFloorPose(playerId) {
    if (!playerId) return null;
    if (playerId === this.displayedHumanId) {
      if (!this._viewerKnightAnchorWorld) return null;
      return { pos: this._viewerKnightAnchorWorld.clone(), quat: new THREE.Quaternion(), scale: 0.56 };
    }
    const st = this.opponentStations.get(playerId);
    if (!st || !st.knightLocalPos) return null;
    st.tableRoot.updateMatrixWorld();
    const world = st.tableRoot.localToWorld(st.knightLocalPos.clone());
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, st.toCenterYaw || 0, 0));
    return { pos: world, quat, scale: 0.56 };
  }

  showPlayedKnightInspect(playerId, state) {
    this.closeInspect({ skipReturnAnim: true });
    const tmpl = this.assets.getDevCardTemplate('knight', true);
    if (!tmpl) return;

    const showcaseHandPos = new THREE.Vector3(0, 2.8, 2.2);
    const showcaseScale = 0.45;
    const showcaseRotX = 0.84;
    const floorPose = this._getTableKnightFloorPose(playerId);
    this.inspectingKnightPlayerId = floorPose ? playerId : null;
    this._syncViewerTableVisibility();

    const mesh = this.assets.cloneCard(tmpl, false);
    mesh.scale.setScalar(showcaseScale);
    mesh.position.copy(showcaseHandPos);
    mesh.rotation.set(showcaseRotX, 0, 0);
    mesh.visible = !floorPose;
    this.inspectGroup.add(mesh);

    let flipAnim = null;
    if (floorPose) {
      const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX, 0, 0));
      const endPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);
      const flipMesh = this.assets.cloneCard(tmpl, false);
      flipMesh.position.copy(floorPose.pos);
      flipMesh.quaternion.copy(floorPose.quat);
      flipMesh.scale.setScalar(floorPose.scale);
      this.flightGroup.add(flipMesh);
      flipAnim = {
        mode: 'up',
        noSideFlip: true,
        mesh: flipMesh,
        floorPos: floorPose.pos.clone(),
        endPos: endPose.pos.clone(),
        startScale: floorPose.scale,
        endScale: endPose.scale,
        startBaseQuat: floorPose.quat.clone(),
        endBaseQuat: endPose.quat.clone(),
        elapsed: 0,
        delay: 0,
        duration: 0.42,
        started: true,
      };
      if (this.onCardSound) this.onCardSound('draw');
    }

    const meta = DEV_CARD_META.knight || { label: 'Knight', desc: '' };
    const locDev = tDev('knight');

    this.inspectState = {
      kind: 'played-knight',
      playerId,
      mesh,
      baseRotX: showcaseRotX,
      basePosY: showcaseHandPos.y,
      showcaseHandPos,
      showcaseScale,
      floorPos: floorPose?.pos?.clone() || null,
      floorQuat: floorPose?.quat?.clone() || null,
      floorScale: floorPose?.scale || 0.56,
      elapsed: 0,
      autoDismissSec: 0,
      flipAnim,
    };

    this._showInspectPanelDOM({
      badge: '',
      title: locDev.label || meta.label,
      desc: locDev.desc || meta.desc,
      holderLine: '',
      buttonsHtml: `<button type="button" class="btn ghost ci-btn" data-ci-action="close">${t('awardClose')}</button>`,
      autoDismissSec: 0,
    });
  }

  showAwardCardInspect(
    awardType,
    state,
    {
      autoDismissSec = 0,
      justClaimed = false,
      fromFloor = true,
      entryFloorPose = null,
      slideFromTop = false,
      onCloseFlyToOwner = null,
    } = {}
  ) {
    this.clearHover();
    this.closeInspect({ skipReturnAnim: true });
    const tmpl = this.assets.getAwardCardTemplate(awardType, true);
    if (!tmpl) return;

    const showcaseHandPos = new THREE.Vector3(0, 2.85, 2.25);
    const showcaseScale = 0.34;
    const showcaseRotX = 0.84;
    const floorPose = entryFloorPose || (fromFloor ? this._getTableAwardFloorPose(awardType, state) : null);
    this.inspectingAwardType = fromFloor && floorPose ? awardType : null;
    this._syncViewerTableVisibility();

    const useSlideFromTop = !floorPose && slideFromTop;
    const hasEntryAnim = Boolean(floorPose || useSlideFromTop);

    const mesh = this.assets.cloneCard(tmpl, false);
    mesh.scale.setScalar(showcaseScale);
    mesh.position.copy(showcaseHandPos);
    mesh.rotation.set(showcaseRotX, 0, 0);
    mesh.visible = !hasEntryAnim;
    this.inspectGroup.add(mesh);

    let flipAnim = null;
    if (floorPose || useSlideFromTop) {
      const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX, 0, 0));
      const endPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);
      const flipMesh = this.assets.cloneCard(tmpl, false);

      let startPos;
      let startQuat;
      let startScale;
      let duration;
      let arcHeight;
      if (floorPose) {
        startPos = floorPose.pos.clone();
        startQuat = floorPose.quat.clone();
        startScale = floorPose.scale;
        duration = justClaimed ? 0.56 : 0.42;
        arcHeight = justClaimed ? 2.8 : 2.6;
      } else {
        const entryHandPos = new THREE.Vector3(0, 9.5, -1.35);
        const entryQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(showcaseRotX - 0.28, 0, 0));
        const entryPose = this._computeMainPoseForHandSlot(entryHandPos, entryQuat, showcaseScale, 22.0);
        startPos = entryPose.pos.clone();
        startQuat = entryPose.quat.clone();
        startScale = entryPose.scale;
        duration = 0.48;
        arcHeight = 0;
      }

      flipMesh.position.copy(startPos);
      flipMesh.quaternion.copy(startQuat);
      flipMesh.scale.setScalar(startScale);
      this.flightGroup.add(flipMesh);
      flipAnim = {
        mode: 'up',
        noSideFlip: true,
        arcHeight,
        mesh: flipMesh,
        floorPos: startPos,
        endPos: endPose.pos.clone(),
        startScale,
        endScale: endPose.scale,
        startBaseQuat: startQuat,
        endBaseQuat: endPose.quat.clone(),
        elapsed: 0,
        delay: 0,
        duration,
        started: true,
      };
      if (this.onCardSound) this.onCardSound('draw');
    }

    const meta = AWARD_META[awardType];
    const locAward = tAward(awardType);
    const isRoad = awardType === 'longestRoad';
    const holderId = isRoad ? state.longestRoadPlayerId : state.largestArmyPlayerId;
    const holder = holderId ? state.players[holderId] : null;
    const val = isRoad ? state.longestRoadLength : state.largestArmyCount;
    const unit = isRoad ? t('awardUnitRoads') : t('awardUnitKnights');
    const awardTitle = locAward.title || meta.title;
    const holderHex = holder ? getPlayerDisplayHex(holderId, holder.hex) : null;
    const title = holder
      ? t('awardHolderHeadlineHtml', {
          hex: holderHex,
          name: holder.name,
          val,
          unit,
          award: awardTitle,
        })
      : `${awardTitle} (+2 VP)`;

    this.inspectState = {
      kind: 'award',
      awardType,
      mesh,
      baseRotX: showcaseRotX,
      basePosY: showcaseHandPos.y,
      showcaseHandPos,
      showcaseScale,
      floorPos: floorPose?.pos?.clone() || null,
      floorQuat: floorPose?.quat?.clone() || null,
      floorScale: floorPose?.scale || 0.56,
      elapsed: 0,
      autoDismissSec,
      onClose: onCloseFlyToOwner,
      flipAnim,
    };

    this._showInspectPanelDOM({
      badge: '',
      title,
      desc: locAward.desc || meta.desc,
      holderLine: '',
      extraHtml: '',
      buttonsHtml:
        justClaimed || autoDismissSec > 0
          ? ''
          : `<button type="button" class="btn ghost ci-btn" data-ci-action="close">${t('awardClose')}</button>`,
      autoDismissSec,
      isAward: true,
    });
  }

  closeInspect({ skipReturnAnim = false } = {}) {
    this._notifyNeedsRender();
    const prev = this.inspectState;
    this.inspectGroup.clear();
    this._hideInspectPanelDOM();

    if (!prev) {
      this.inspectingDevCardId = null;
      this.inspectingAwardType = null;
      this.inspectingKnightPlayerId = null;
      this._syncViewerTableVisibility();
      return;
    }

    if (prev.flipAnim?.mesh) {
      if (!prev.flipAnim.started && (this.pendingBankHold.ereigniskarte || 0) > 0) {
        this.pendingBankHold.ereigniskarte -= 1;
      }
      this.flightGroup.remove(prev.flipAnim.mesh);
    }

    if (skipReturnAnim) {
      if (prev.kind === 'award' && prev.onClose && prev.awardType) {
        this.pendingAwardIds.delete(prev.awardType);
        this.incomingAwardTargets.delete(prev.awardType);
      }
      if (prev.kind === 'dev-announce') {
        if (prev.devType === 'knight' && prev.playerId) {
          const curHeld = this.pendingKnightHold.get(prev.playerId) || 0;
          if (curHeld > 1) this.pendingKnightHold.set(prev.playerId, curHeld - 1);
          else this.pendingKnightHold.delete(prev.playerId);
        } else if (prev.releaseDeckHold && this.pendingDevDeckReturnHold > 0) {
          this.pendingDevDeckReturnHold -= 1;
        }
      }
    }

    if (!skipReturnAnim && prev.kind === 'dev-announce') {
      this.inspectState = null;
      this.inspectingDevCardId = null;
      this._syncViewerTableVisibility();
      const cb = prev.onClose || null;
      prev.onClose = null;
      if (prev.devType === 'knight') {
        this._flyAnnouncedKnightToTable(
          prev.playerId,
          prev.showcaseHandPos,
          prev.showcaseScale,
          prev.baseRotX,
          cb
        );
      } else {
        this._flyAnnouncedDevToTrayBottom(
          prev.devType,
          prev.showcaseHandPos,
          prev.showcaseScale,
          prev.baseRotX,
          cb,
          { releaseDeckHold: Boolean(prev.releaseDeckHold) }
        );
      }
      return;
    }

    if (!skipReturnAnim && prev.kind === 'dev' && prev.card && prev.floorPos) {
      // Smooth 180° flip-down lay-back animation onto exact ocean floor spot!
      const showcaseHandPos = new THREE.Vector3(0, prev.basePosY || 2.8, 2.35);
      const showcaseScale = 0.45;
      const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(prev.baseRotX || 0.84, 0, 0));
      const startPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);
      const targetFloor =
        this._viewerDevSlotMap.get(prev.card.id)?.clone().add(new THREE.Vector3(0, 0.36, 0)) || prev.floorPos.clone();

      const flipMesh = this._makeDoubleSidedDevCard(prev.card.type);
      flipMesh.position.copy(startPose.pos);
      flipMesh.quaternion.copy(startPose.quat);
      flipMesh.scale.setScalar(startPose.scale);
      this.flightGroup.add(flipMesh);

      this.inspectingDevCardId = prev.card.id;
      this._syncViewerTableVisibility();
      this.inspectState = {
        kind: 'dev-return',
        card: prev.card,
        mesh: flipMesh,
        baseRotX: prev.baseRotX || 0.84,
        basePosY: prev.basePosY || 3.35,
        elapsed: 0,
        autoDismissSec: 0,
        flipAnim: {
          mode: 'down',
          mesh: flipMesh,
          floorPos: targetFloor,
          endPos: startPose.pos.clone(),
          startScale: 0.56,
          endScale: startPose.scale,
          endBaseQuat: startPose.quat.clone(),
          elapsed: 0,
          duration: 0.42,
        },
      };
      if (this.onCardSound) this.onCardSound('draw');
      return;
    }

    if (!skipReturnAnim && (prev.kind === 'award' || prev.kind === 'played-knight') && !prev.onClose && prev.floorPos) {
      const tmpl =
        prev.kind === 'award'
          ? this.assets.getAwardCardTemplate(prev.awardType, true)
          : this.assets.getDevCardTemplate('knight', true);
      if (tmpl) {
        const showcaseHandPos = prev.showcaseHandPos || new THREE.Vector3(0, prev.basePosY || 2.8, 2.2);
        const showcaseScale = prev.showcaseScale || 0.54;
        const endBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(prev.baseRotX || 0.84, 0, 0));
        const startPose = this._computeMainPoseForHandSlot(showcaseHandPos, endBaseQuat, showcaseScale, 22.0);
        const flipMesh = this.assets.cloneCard(tmpl, false);
        flipMesh.position.copy(startPose.pos);
        flipMesh.quaternion.copy(startPose.quat);
        flipMesh.scale.setScalar(startPose.scale);
        this.flightGroup.add(flipMesh);

        this.inspectState = {
          kind: `${prev.kind}-return`,
          mesh: flipMesh,
          baseRotX: prev.baseRotX || 0.84,
          basePosY: showcaseHandPos.y,
          elapsed: 0,
          autoDismissSec: 0,
          flipAnim: {
            mode: 'down',
            noSideFlip: true,
            mesh: flipMesh,
            floorPos: prev.floorPos.clone(),
            endPos: startPose.pos.clone(),
            startScale: prev.floorScale || 0.56,
            endScale: startPose.scale,
            startBaseQuat: prev.floorQuat?.clone() || new THREE.Quaternion(),
            endBaseQuat: startPose.quat.clone(),
            elapsed: 0,
            duration: 0.38,
          },
        };
        if (this.onCardSound) this.onCardSound('draw');
        return;
      }
    }

    this.inspectState = null;
    this.inspectingDevCardId = null;
    this.inspectingAwardType = null;
    this.inspectingKnightPlayerId = null;
    this._syncViewerTableVisibility();

    if (prev.onClose) {
      const cb = prev.onClose;
      prev.onClose = null;
      cb();
    }
  }

  _flyAnnouncedKnightToTable(playerId, showcaseHandPos, showcaseScale, baseRotX, onDone = null) {
    const tmpl = this.assets.getDevCardTemplate('knight', true);
    if (!this.active || !tmpl || !playerId) {
      const curHeld = this.pendingKnightHold.get(playerId) || 0;
      if (curHeld > 1) this.pendingKnightHold.set(playerId, curHeld - 1);
      else this.pendingKnightHold.delete(playerId);
      if (this._lastStateRef) this.syncState(this._lastStateRef);
      if (onDone) onDone();
      return;
    }

    const posInHand = showcaseHandPos || new THREE.Vector3(0, 3.4, 2.3);
    const scInHand = showcaseScale || 0.45;
    const rotX = baseRotX || 0.84;
    const startBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, 0, 0));
    const startPose = this._computeMainPoseForHandSlot(posInHand, startBaseQuat, scInHand, 22.0);

    this.incomingKnightTarget.set(playerId, (this.incomingKnightTarget.get(playerId) || 0) + 1);
    if (this._lastStateRef) this.syncState(this._lastStateRef);

    const kMesh = this.assets.cloneCard(tmpl, true);
    kMesh.position.copy(startPose.pos);
    kMesh.quaternion.copy(startPose.quat);
    kMesh.scale.setScalar(startPose.scale);
    this.flightGroup.add(kMesh);

    const resolveEndState = () => {
      if (playerId === this.displayedHumanId) {
        const pose = this._viewerIncomingKnightPose;
        const { viewerTableZ } = this._getLayoutAnchors();
        return {
          pos: pose ? pose.pos.clone() : new THREE.Vector3(11.2, 0.15, viewerTableZ - 0.4),
          rot: new THREE.Euler(0, pose?.rotY || 0, 0),
          quat: null,
          scale: 0.56,
        };
      }
      const st = this.opponentStations.get(playerId);
      const yaw = st ? st.toCenterYaw : 0;
      let worldPos;
      if (st && st.incomingKnightLocalPos) {
        st.tableRoot.updateMatrixWorld();
        worldPos = st.tableRoot.localToWorld(st.incomingKnightLocalPos.clone());
      } else {
        worldPos = st ? st.tableWorldPos.clone() : new THREE.Vector3(0, 0.2, -30);
      }
      return {
        pos: worldPos,
        rot: new THREE.Euler(0, yaw + (st?.incomingKnightRotY || 0), 0),
        quat: null,
        scale: 0.56,
      };
    };

    const endInit = resolveEndState();
    this.flights.push({
      id: ++this._flightSeq,
      mesh: kMesh,
      startPos: startPose.pos.clone(),
      startRot: new THREE.Euler(),
      startQuat: startPose.quat.clone(),
      startScale: startPose.scale,
      resolveEndState,
      arcPeak: Math.max(startPose.pos.y, endInit.pos.y) + 4.0,
      delay: 0,
      elapsed: 0,
      duration: 0.58,
      started: true,
      fromTray: false,
      cardKind: 'playedKnight',
      cardKey: 'knight',
      onArrive: () => {
        const curHeld = this.pendingKnightHold.get(playerId) || 0;
        if (curHeld > 1) this.pendingKnightHold.set(playerId, curHeld - 1);
        else this.pendingKnightHold.delete(playerId);
        const curInc = this.incomingKnightTarget.get(playerId) || 0;
        if (curInc > 1) this.incomingKnightTarget.set(playerId, curInc - 1);
        else this.incomingKnightTarget.delete(playerId);
        if (this.onCardSound) this.onCardSound('place');
        if (this._lastStateRef) this.syncState(this._lastStateRef);
        if (onDone) onDone();
      },
    });
  }

  _flyAnnouncedDevToTrayBottom(devType, showcaseHandPos, showcaseScale, baseRotX, onDone = null, { releaseDeckHold = false } = {}) {
    const traySt = this.traySlotStates.get('ereigniskarte');
    if (!this.active || !traySt) {
      if (releaseDeckHold && this.pendingDevDeckReturnHold > 0) this.pendingDevDeckReturnHold -= 1;
      if (this._lastStateRef) this._reconcileTrayStacks(this._lastStateRef);
      if (onDone) onDone();
      return;
    }

    const posInHand = showcaseHandPos || new THREE.Vector3(0, 3.4, 2.3);
    const scInHand = showcaseScale || 0.45;
    const rotX = baseRotX || 0.84;
    const startBaseQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, 0, 0));
    const startPose = this._computeMainPoseForHandSlot(posInHand, startBaseQuat, scInHand, 22.0);

    const flyMesh = this._makeDoubleSidedDevCard(devType);
    flyMesh.position.copy(startPose.pos);
    flyMesh.quaternion.copy(startPose.quat);
    flyMesh.scale.setScalar(startPose.scale);
    this.flightGroup.add(flyMesh);

    traySt.trayMesh.updateMatrixWorld(true);
    const endLocal = new THREE.Vector3(traySt.slotX, traySt.slotY + 0.06 + 0.72, traySt.slotZ);
    const slideStartLocal = new THREE.Vector3(traySt.slotX, traySt.slotY + 0.06 + 0.72, traySt.slotZ + 9.2);
    const endPos = endLocal.applyMatrix4(traySt.trayMesh.matrixWorld);
    const slideStartPos = slideStartLocal.applyMatrix4(traySt.trayMesh.matrixWorld);
    const endQuat = new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(0, traySt.trayRotY, 0))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
    const endScale = traySt.trayScale * 0.945;

    this.flights.push({
      id: ++this._flightSeq,
      mesh: flyMesh,
      startPos: startPose.pos.clone(),
      startRot: new THREE.Euler(),
      startQuat: startPose.quat.clone(),
      startScale: startPose.scale,
      slideStartPos,
      resolveEndState: () => ({
        pos: endPos.clone(),
        rot: new THREE.Euler(),
        quat: endQuat.clone(),
        scale: endScale,
      }),
      arcPeak: Math.max(startPose.pos.y, slideStartPos.y) + 2.6,
      delay: 0,
      elapsed: 0,
      duration: 0.92,
      started: true,
      fromTray: false,
      trayLiftSlotKey: 'ereigniskarte',
      cardKind: 'devReturn',
      cardKey: devType,
      onArrive: () => {
        if (releaseDeckHold && this.pendingDevDeckReturnHold > 0) {
          this.pendingDevDeckReturnHold -= 1;
        }
        if (this.onCardSound) this.onCardSound('place');
        if (this._lastStateRef) this._reconcileTrayStacks(this._lastStateRef);
        if (onDone) onDone();
      },
    });
  }

  _showInspectPanelDOM({ badge, title, desc, holderLine, extraHtml = '', buttonsHtml = '', autoDismissSec = 0, isAward = false, keepBoxAnim = false }) {
    let el = document.getElementById('card-inspect-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'card-inspect-overlay';
      el.className = 'card-inspect-overlay';
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ci-action]');
        if (btn) {
          const act = btn.dataset.ciAction;
          if (act === 'close') {
            this.closeInspect();
          } else if (act === 'play-dev' && this.inspectState?.card && this.onPlayInspectedDev) {
            const c = this.inspectState.card;
            this.onPlayInspectedDev(c);
          }
          return;
        }
        if (this.inspectState?.autoDismissSec > 0) return;
        if (e.target === el || e.target.classList?.contains('ci-backdrop-spacer')) {
          this.closeInspect();
        }
      });
      document.body.appendChild(el);
    }

    el.innerHTML = `
      <div class="ci-backdrop-spacer"></div>
      <div class="ci-card-box${keepBoxAnim ? ' ci-no-enter' : ''}">
        ${badge ? `<div class="ci-badge">${badge}</div>` : ''}
        <h3 class="ci-title">${title}</h3>
        <p class="ci-desc">${desc}</p>
        ${holderLine ? `<div class="ci-holder-wrap">${holderLine}</div>` : ''}
        ${extraHtml}
        ${buttonsHtml ? `<div class="ci-actions">${buttonsHtml}</div>` : ''}
        ${autoDismissSec > 0 ? `<div class="ci-timer-bar"><span style="animation-duration:${autoDismissSec}s"></span></div>` : ''}
      </div>
    `;
    el.classList.toggle('is-award', Boolean(isAward));
    el.classList.remove('hidden');
    this._syncInspectOverlayPosition();
  }

  _syncInspectOverlayPosition(mesh = this.inspectState?.mesh) {
    const el = document.getElementById('card-inspect-overlay');
    if (!el || !mesh || !this.handCamera) return;
    const prevY = mesh.position.y;
    const prevRot = mesh.rotation.clone();
    if (this.inspectState?.basePosY !== undefined) mesh.position.y = this.inspectState.basePosY;
    if (this.inspectState?.baseRotX !== undefined) mesh.rotation.set(this.inspectState.baseRotX, 0, 0);
    mesh.updateMatrixWorld(true);
    this.handCamera.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    if (!box.isEmpty()) {
      let minNdcY = 1;
      const pts = [
        new THREE.Vector3(box.min.x, box.min.y, box.min.z),
        new THREE.Vector3(box.max.x, box.min.y, box.min.z),
        new THREE.Vector3(box.min.x, box.max.y, box.min.z),
        new THREE.Vector3(box.max.x, box.max.y, box.min.z),
        new THREE.Vector3(box.min.x, box.min.y, box.max.z),
        new THREE.Vector3(box.max.x, box.min.y, box.max.z),
        new THREE.Vector3(box.min.x, box.max.y, box.max.z),
        new THREE.Vector3(box.max.x, box.max.y, box.max.z),
      ];
      for (const pt of pts) {
        pt.project(this.handCamera);
        if (pt.y < minNdcY) minNdcY = pt.y;
      }
      const vh = window.innerHeight || 800;
      const cardBottomPx = (1 - minNdcY) * 0.5 * vh;
      const gapPx = Math.round(vh * 0.035);
      const topPx = Math.round(Math.min(vh - 170, Math.max(120, cardBottomPx + gapPx)));
      el.style.setProperty('--ci-top-px', `${topPx}px`);
    }
    mesh.position.y = prevY;
    mesh.rotation.copy(prevRot);
  }

  _hideInspectPanelDOM() {
    const el = document.getElementById('card-inspect-overlay');
    if (el) el.classList.add('hidden');
  }

  // --- Pointer Hover & Tabletop Click Handling -------------------------------

  _findUserDataUp(obj) {
    let cur = obj;
    while (cur) {
      if (cur.userData && cur.userData.clickKind) return cur.userData;
      cur = cur.parent;
    }
    return null;
  }

  getAwardScreenPos(awardType, playerId) {
    const pose = this._getAwardFloorPoseForPlayer(awardType, playerId);
    if (!pose) return null;
    this.camera.updateMatrixWorld();
    const proj = pose.pos.clone();
    proj.y += 1.05;
    proj.project(this.camera);
    if (proj.z < -1 || proj.z > 1) return null;
    return {
      x: (proj.x * 0.5 + 0.5) * window.innerWidth,
      y: (-proj.y * 0.5 + 0.5) * window.innerHeight,
    };
  }

  _hoverKey(item) {
    if (!item) return '';
    return `${item.clickKind || ''}|${item.awardType || ''}|${item.playerId || ''}|${item.cardId || ''}|${item.slotKey || ''}|${item.idx ?? ''}`;
  }

  _setHoveredItem(nextItem) {
    this.hoveredItem = nextItem || null;
    const key = this._hoverKey(this.hoveredItem);
    if (key !== this._lastHoverNotifyKey) {
      this._lastHoverNotifyKey = key;
      this._notifyNeedsRender();
      this.onHoverChange?.(this.hoveredItem);
    }
  }

  clearHover() {
    this._setHoveredItem(null);
  }

  isAnimationBusy() {
    return this.flights.length > 0 || Boolean(this.inspectState);
  }

  _pickHandStageHit(clientX, clientY, domElement) {
    const rect = domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.handCamera);
    const handHits = this.raycaster.intersectObjects(
      [this.handFanGroup, this.handDevGroup, this.handAwardGroup],
      true
    );
    if (handHits.length === 0) return null;
    const topData = this._findUserDataUp(handHits[0].object);
    if (topData?.clickKind === 'handRes' && this.humanCardMeshes.length > 0) {
      this.handFanPlane.updateMatrixWorld(true);
      let bestItem = null;
      let bestDistSq = Infinity;
      for (const item of this.humanCardMeshes) {
        this._v3.copy(item.basePos).applyMatrix4(this.handFanPlane.matrixWorld).project(this.handCamera);
        const dx = this._v3.x - this.pointer.x;
        const dy = (this._v3.y - this.pointer.y) * 0.45;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestItem = item;
        }
      }
      return bestItem?.mesh?.userData || topData;
    }
    return topData;
  }

  isHandDragging() {
    return Boolean(this._handDrag);
  }

  cancelHandDrag() {
    this._handDrag = null;
  }

  handlePointerDown(clientX, clientY, domElement) {
    this._handDrag = null;
    if (!this.active || this.inspectState || !this.canQuickTradeHand?.()) return false;
    const picked = this._pickHandStageHit(clientX, clientY, domElement);
    if (picked?.clickKind !== 'handRes') return false;
    const item = this.humanCardMeshes.find((c) => c.idx === picked.idx);
    this._handDrag = {
      idx: picked.idx,
      res: picked.res,
      startX: clientX,
      startY: clientY,
      dragPxUp: 0,
      dragging: false,
      wasSelected: Boolean(item?.selectedForDiscard),
    };
    return true;
  }

  handlePointerDragMove(clientX, clientY) {
    const drag = this._handDrag;
    if (!drag) return false;
    const dyUp = drag.startY - clientY;
    const dx = Math.abs(clientX - drag.startX);
    drag.dragPxUp = dyUp;
    if (!drag.dragging && (Math.abs(dyUp) >= 6 || dx >= 6)) {
      drag.dragging = true;
    }
    this._setHoveredItem({ clickKind: 'handRes', idx: drag.idx, res: drag.res });
    return true;
  }

  handlePointerUp() {
    const drag = this._handDrag;
    this._handDrag = null;
    if (!drag) return { handled: false, wasDrag: false };
    if (!drag.dragging) {
      return { handled: false, wasDrag: false };
    }
    if (drag.dragPxUp >= 28 && this.onHandResourceDrag) {
      this.rememberHandCardInteraction(drag.res, drag.idx, drag.wasSelected);
      this.onHandResourceDrag(drag.res, drag.idx, 'up', drag.wasSelected);
    } else if (drag.dragPxUp <= -28 && this.onHandResourceDrag) {
      this.rememberHandCardInteraction(drag.res, drag.idx, drag.wasSelected);
      this.onHandResourceDrag(drag.res, drag.idx, 'down', drag.wasSelected);
    }
    return { handled: true, wasDrag: true };
  }

  handlePointerMove(clientX, clientY, domElement) {
    if (!this.active || this.inspectState) {
      this._setHoveredItem(null);
      return null;
    }
    const handData = this._pickHandStageHit(clientX, clientY, domElement);
    if (handData) {
      this._setHoveredItem(handData);
      return handData;
    }

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const mainHits = this.raycaster.intersectObjects(
      [this.tableGroup, this.stationGroup, this.trayGroup],
      true
    );
    if (mainHits.length > 0) {
      const data = this._findUserDataUp(mainHits[0].object);
      this._setHoveredItem(data);
      return data;
    }

    this._setHoveredItem(null);
    return null;
  }

  handleClick(clientX, clientY, domElement) {
    if (!this.active) return false;
    const hit = this.handlePointerMove(clientX, clientY, domElement);
    if (!hit) return false;

    if (hit.clickKind === 'handRes' && this.onHandResourceClick) {
      const clickedItem = this.humanCardMeshes.find((c) => c.idx === hit.idx);
      const wasSel = Boolean(clickedItem?.selectedForDiscard);
      if (this.discardHighlightActive || this.canQuickTradeHand?.()) {
        this.rememberHandCardInteraction(hit.res, hit.idx, wasSel);
      }
      this.onHandResourceClick(hit.res, hit.idx, wasSel);
      return true;
    }
    if (hit.clickKind === 'handDev' && this.onHandDevClick) {
      this.onHandDevClick(hit.cardId);
      return true;
    }
    if (hit.clickKind === 'award' && this.onAwardClick) {
      this.onAwardClick(hit.awardType);
      return true;
    }
    if (hit.clickKind === 'playedKnight' && this.onPlayedKnightClick) {
      this.onPlayedKnightClick(hit.playerId);
      return true;
    }
    if (hit.clickKind === 'oppStation' && this.onPlayerBadgeClick) {
      this.onPlayerBadgeClick(hit.playerId);
      return true;
    }
    if (hit.clickKind === 'traySlot' && this.onTraySlotClick) {
      this.onTraySlotClick(hit.slotKey);
      return true;
    }
    return false;
  }

  // --- Frame Update (Smooth Fan Interpolation, Card Flights & Hover) ---------

  hasBoardShadowMotion() {
    if (this.flights.length > 0 || this.trayRefills.length > 0) return true;
    for (const st of this.opponentStations.values()) {
      for (const item of st.cardItems) {
        if (item.mesh.position.distanceToSquared(item.targetPos) > 0.0005) return true;
      }
      for (const dItem of st.devItems) {
        if (dItem.mesh.position.distanceToSquared(dItem.targetPos) > 0.0005) return true;
      }
      for (const kItem of st.knightItems) {
        if (kItem.mesh.position.distanceToSquared(kItem.targetPos) > 0.0005) return true;
      }
      for (const aItem of st.awardItems || []) {
        if (aItem.mesh.position.distanceToSquared(aItem.targetPos) > 0.0005) return true;
      }
    }
    return false;
  }

  hasActiveVisualMotion() {
    return (
      this.hasBoardShadowMotion() ||
      Boolean(this.inspectState) ||
      Boolean(this._lastUpdateMoved) ||
      Boolean(this._handDrag?.dragging)
    );
  }

  hasActiveAnimations() {
    return this.hasBoardShadowMotion() || Boolean(this.inspectState);
  }

  update(dt, rendererWidth, rendererHeight) {
    if (!this.active) return;
    const smoothLerp = 1 - Math.exp(-13 * dt);
    let movedThisFrame = false;

    // 1. Update tray bottom->top promotion & fresh bottom card spawn
    for (let i = this.trayRefills.length - 1; i >= 0; i--) {
      const r = this.trayRefills[i];
      r.elapsed += dt;
      const t = Math.min(1, r.elapsed / r.duration);
      const k = easeOutCubic(t);
      if (r.promoteCard) {
        r.promoteCard.position.y = r.startY + (r.targetY - r.startY) * k;
      }
      if (r.spawnCard) {
        const s = 0.86 + 0.085 * k;
        r.spawnCard.scale.set(s, 0.85 + 0.15 * k, s);
      }
      if (t >= 1) this.trayRefills.splice(i, 1);
    }

    // 2. Smoothly animate ALL opponent fan cards & table Dev cards toward targetPos (making room smoothly!)
    for (const st of this.opponentStations.values()) {
      for (const item of st.cardItems) {
        item.mesh.position.lerp(item.targetPos, smoothLerp);
        item.mesh.rotation.x += (item.targetRot.x - item.mesh.rotation.x) * smoothLerp;
        item.mesh.rotation.y += (item.targetRot.y - item.mesh.rotation.y) * smoothLerp;
        item.mesh.rotation.z += (item.targetRot.z - item.mesh.rotation.z) * smoothLerp;
        const s = item.mesh.scale.x + (item.targetScale - item.mesh.scale.x) * smoothLerp;
        item.mesh.scale.setScalar(s);
      }
      for (const dItem of st.devItems) {
        dItem.mesh.position.lerp(dItem.targetPos, smoothLerp);
      }
      for (const kItem of st.knightItems) {
        kItem.mesh.position.lerp(kItem.targetPos, smoothLerp);
      }
      for (const aItem of st.awardItems || []) {
        aItem.mesh.position.lerp(aItem.targetPos, smoothLerp);
      }
    }

    // Also update opening gaps when a Dev card starts flying to an opponent
    // (handled cleanly by !f.started block right below)

    // 3. Update 3D card flights across ocean / hands (including opening target fan gaps mid-flight!)
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      if (f.delay > 0) {
        f.delay -= dt;
        continue;
      }
      if (!f.started) {
        f.started = true;
        f.mesh.visible = true;
        if (f.releaseBankHold && f.fromSlotKey && (this.pendingBankHold[f.fromSlotKey] || 0) > 0) {
          this.pendingBankHold[f.fromSlotKey] -= 1;
        }
        if (f.releaseDepartureOnLaunch && f.fromId && f.cardKind === 'resource') {
          this._addPendingDeparture(f.fromId, f.cardKey, -1);
          if (this._lastStateRef) {
            const fp = this._lastStateRef.players[f.fromId];
            if (fp) {
              if (f.fromId === this.displayedHumanId) {
                this._layoutHumanBottomHand(this._lastStateRef, fp);
              } else {
                const fst = this.opponentStations.get(f.fromId);
                if (fst) this._layoutOpponentFanTargets(fp, fst);
              }
            }
          }
        }
        if (f.consumeTrayOnLaunch && f.fromSlotKey) {
          this._consumeTrayTopCardAnimated(f.fromSlotKey, f.consumeRemaining);
        }
        // Pre-compute and open ALL slot gaps for this player's current wave BEFORE the first card flies
        if (f.gapObj && !f.gapObj.opened && this._lastStateRef) {
          const p = this._lastStateRef.players[f.trackPendingId];
          const pGaps = this.incomingGaps.get(f.trackPendingId) || [];
          for (const g of pGaps) {
            if (!g.opened && (g === f.gapObj || (f.batchId && g.batchId === f.batchId))) {
              g.opened = true;
            }
          }
          if (p) {
            if (f.trackPendingId === this.displayedHumanId) {
              this._layoutHumanBottomHand(this._lastStateRef, p);
            } else {
              const st = this.opponentStations.get(f.trackPendingId);
              if (st) {
                if (f.gapObj.isDev) this._renderOpponentTableItems(this._lastStateRef, p, st);
                else this._layoutOpponentFanTargets(p, st);
              }
            }
          }
        }
        if (this.onCardSound) this.onCardSound('draw');
      }

      f.elapsed += dt;
      const t = Math.min(1, f.elapsed / f.duration);

      if (f.trayLiftSlotKey) {
        const traySt = this.traySlotStates.get(f.trayLiftSlotKey);
        if (traySt && traySt.slotHolder && traySt.baseSlotY != null) {
          let lift = 0;
          if (t >= 0.25 && t < 0.54) {
            lift = easeOutCubic((t - 0.25) / 0.29) * 1.05;
          } else if (t >= 0.54 && t < 0.85) {
            lift = 1.05;
          } else if (t >= 0.85 && t < 1) {
            const dropU = (t - 0.85) / 0.15;
            lift = (1 - dropU * dropU) * 1.05;
          }
          traySt.slotHolder.position.y = traySt.baseSlotY + lift;
        }
      }

      const k = easeInOutCubic(t);
      const endState = f.resolveEndState();

      let arcSin = Math.sin(k * Math.PI);
      const isHandTwoStage = Boolean(
        f.isToViewer && f.cardKind === 'resource' && f.gapObj?.tuckStartSlotPos && endState.tuckAbovePos
      );

      if (f.hoverFanPose) {
        const hp = f.hoverFanPose;
        const tIn = Math.min(0.45, hp.hoverInSec / f.duration);
        const tHold = Math.min(0.85, (hp.hoverInSec + hp.hoverHoldSec) / f.duration);
        if (f.startQuat) this._qStart.copy(f.startQuat);
        else this._qStart.setFromEuler(f.startRot);
        if (endState.quat) this._qEnd.copy(endState.quat);
        else this._qEnd.setFromEuler(endState.rot);

        if (t < tIn) {
          const u = easeOutCubic(t / tIn);
          this._v3.lerpVectors(f.startPos, hp.pos, u);
          this._v3.y += Math.sin(u * Math.PI) * 0.45;
          f.mesh.position.copy(this._v3);
          this._qMid.slerpQuaternions(this._qStart, hp.quat, u);
          f.mesh.quaternion.copy(this._qMid);
          f.mesh.scale.setScalar(f.startScale + (hp.scale - f.startScale) * u);
        } else if (t < tHold) {
          const hoverTime = Math.max(0, f.elapsed - hp.hoverInSec);
          this._v3.copy(hp.pos);
          this._v3.y += Math.sin(hoverTime * 3.0) * 0.08;
          f.mesh.position.copy(this._v3);
          f.mesh.quaternion.copy(hp.quat);
          f.mesh.scale.setScalar(hp.scale);
        } else {
          const v = easeInOutCubic((t - tHold) / Math.max(1e-4, 1 - tHold));
          const flyArc = Math.sin(v * Math.PI);
          this._v3.lerpVectors(hp.pos, endState.pos, v);
          this._v3.y += flyArc * Math.max(1.5, f.arcPeak - Math.max(hp.pos.y, endState.pos.y));
          f.mesh.position.copy(this._v3);
          this._qMid.slerpQuaternions(hp.quat, this._qEnd, v);
          f.mesh.quaternion.copy(this._qMid);
          f.mesh.scale.setScalar(hp.scale + (endState.scale - hp.scale) * v);
        }
      } else if (isHandTwoStage) {
        // Stage 1 (0..split): fly in mainScene to exact parallel tuck-start pose above slot;
        // Stage 2 (split..1): slide inside handFanPlane (handScene) along side-edge centerline with true depth occlusion!
        const split = 0.65;
        if (t < split) {
          const u = easeInOutCubic(t / split);
          arcSin = Math.sin(u * Math.PI);
          this._v3.lerpVectors(f.startPos, endState.tuckAbovePos, u);
          this._v3.y += arcSin * Math.max(1.5, f.arcPeak - Math.max(f.startPos.y, endState.tuckAbovePos.y));
          f.mesh.position.copy(this._v3);

          if (f.startQuat) this._qStart.copy(f.startQuat);
          else this._qStart.setFromEuler(f.startRot);
          if (endState.quat) this._qEnd.copy(endState.quat);
          else this._qEnd.setFromEuler(endState.rot);
          this._qMid.slerpQuaternions(this._qStart, this._qEnd, u);
          f.mesh.quaternion.copy(this._qMid);

          const scStage1 = f.startScale + (endState.scale - f.startScale) * u + arcSin * 0.06;
          f.mesh.scale.setScalar(scStage1);
        } else {
          f.mesh.visible = false;
          if (!f.handMesh) {
            const tmpl = this.assets.getResourceCardTemplate(f.cardKey, true);
            if (tmpl) {
              const hm = this.assets.cloneCard(tmpl, false);
              this.handFanPlane.add(hm);
              f.handMesh = hm;
            }
          }
          if (f.handMesh && f.gapObj?.tuckStartSlotPos && f.gapObj?.slotPosePos) {
            const v = easeOutCubic((t - split) / (1 - split));
            f.handMesh.position.lerpVectors(f.gapObj.tuckStartSlotPos, f.gapObj.slotPosePos, v);
            if (f.gapObj.slotPoseRot) f.handMesh.rotation.copy(f.gapObj.slotPoseRot);
            f.handMesh.scale.setScalar(f.gapObj.cardScale || 0.205);
          }
        }
      } else if (f.slideStartPos) {
        // 3-stage tuck-under-stack: (1) fly to open outer edge parallel to tray dividers,
        // (2) slide straight in underneath lifted stack, (3) rest while stack drops back down!
        const splitFly = 0.52;
        const splitSlide = 0.84;
        if (f.startQuat) this._qStart.copy(f.startQuat);
        else this._qStart.setFromEuler(f.startRot);
        if (endState.quat) this._qEnd.copy(endState.quat);
        else this._qEnd.setFromEuler(endState.rot);

        if (t < splitFly) {
          const u = easeInOutCubic(t / splitFly);
          const arcU = Math.sin(u * Math.PI);
          this._v3.lerpVectors(f.startPos, f.slideStartPos, u);
          this._v3.y += arcU * Math.max(1.2, f.arcPeak - Math.max(f.startPos.y, f.slideStartPos.y));
          f.mesh.position.copy(this._v3);
          this._qMid.slerpQuaternions(this._qStart, this._qEnd, u);
          f.mesh.quaternion.copy(this._qMid);
          f.mesh.scale.setScalar(f.startScale + (endState.scale - f.startScale) * u);
        } else if (t < splitSlide) {
          const v = easeInOutCubic((t - splitFly) / (splitSlide - splitFly));
          this._v3.lerpVectors(f.slideStartPos, endState.pos, v);
          f.mesh.position.copy(this._v3);
          f.mesh.quaternion.copy(this._qEnd);
          f.mesh.scale.setScalar(endState.scale);
        } else {
          f.mesh.position.copy(endState.pos);
          f.mesh.quaternion.copy(this._qEnd);
          f.mesh.scale.setScalar(endState.scale);
        }
      } else {
        if (f.exitAbovePos) {
          // Mirror two-stage exit: pull card cleanly UP out of fan first (zero neighbor clipping!), then arc to tray!
          const split = 0.34;
          if (t < split) {
            const v = easeOutCubic(t / split);
            arcSin = 0;
            this._v3.lerpVectors(f.startPos, f.exitAbovePos, v);
          } else {
            const u = easeInOutCubic((t - split) / (1 - split));
            arcSin = Math.sin(u * Math.PI);
            this._v3.lerpVectors(f.exitAbovePos, endState.pos, u);
            this._v3.y += arcSin * Math.max(1.5, f.arcPeak - Math.max(f.exitAbovePos.y, endState.pos.y));
          }
          f.mesh.position.copy(this._v3);
        } else if (endState.oppApproachPos) {
          // Two-stage arrival into opponent fan: arc to open edge of bottom slot (0..0.72), then slide cleanly into slot (0.72..1)!
          const split = 0.72;
          if (t < split) {
            const u = easeInOutCubic(t / split);
            arcSin = Math.sin(u * Math.PI);
            this._v3.lerpVectors(f.startPos, endState.oppApproachPos, u);
            this._v3.y += arcSin * Math.max(1.6, f.arcPeak - Math.max(f.startPos.y, endState.oppApproachPos.y));
          } else {
            const v = easeOutCubic((t - split) / (1 - split));
            arcSin = 0;
            this._v3.lerpVectors(endState.oppApproachPos, endState.pos, v);
          }
          f.mesh.position.copy(this._v3);
        } else {
          this._v3.lerpVectors(f.startPos, endState.pos, k);
          this._v3.y += arcSin * Math.max(1.8, f.arcPeak - Math.max(f.startPos.y, endState.pos.y));
          f.mesh.position.copy(this._v3);
        }

        // Smooth orientation slerp (rotates upright & tips face toward opponent during flight!)
        if (f.startQuat) this._qStart.copy(f.startQuat);
        else this._qStart.setFromEuler(f.startRot);
        if (endState.quat) this._qEnd.copy(endState.quat);
        else this._qEnd.setFromEuler(endState.rot);
        const rotBlend = f.isRecipientOpp
          ? easeInOutCubic(Math.min(1, Math.max(0, (t - 0.12) / 0.85)))
          : f.exitAbovePos
          ? easeInOutCubic(Math.max(0, (t - 0.3) / 0.7))
          : k;
        this._qMid.slerpQuaternions(this._qStart, this._qEnd, rotBlend);
        f.mesh.quaternion.copy(this._qMid);

        // Exact scale blend from tray -> destination card scale (no oversized ballooning!)
        const sc = f.startScale + (endState.scale - f.startScale) * k + arcSin * 0.06;
        f.mesh.scale.setScalar(sc);
      }

      if (t >= 1) {
        if (f.trayLiftSlotKey) {
          const traySt = this.traySlotStates.get(f.trayLiftSlotKey);
          if (traySt && traySt.slotHolder && traySt.baseSlotY != null) {
            traySt.slotHolder.position.y = traySt.baseSlotY;
          }
        }
        this.flightGroup.remove(f.mesh);
        if (f.handMesh) {
          this.handFanPlane.remove(f.handMesh);
          f.handMesh = null;
        }
        this.flights.splice(i, 1);
        if (f.trackPendingId && f.cardKind !== 'award') {
          this._addPendingArrival(f.trackPendingId, f.cardKind === 'dev' ? 'dev' : 'resource', f.cardKey, -1);
          // For opponent fans, spawn landed card at its reserved slot (0, then 1 behind it, etc.) so arrivals queue cleanly behind each other!
          if (f.isRecipientOpp && (f.cardKind === 'resource' || f.cardKind === 'backDouble')) {
            const stOpp = this.opponentStations.get(f.trackPendingId);
            const tmplBack = this.assets.cardBacks.double;
            if (stOpp && tmplBack) {
              const landSlot = f.gapObj?.slotIdx ?? 0;
              const landTotal = Math.max(1, f.gapObj?.totalSlots ?? stOpp.cardItems.length + 1);
              const pose = this._computeOpponentCardSlotPose(landSlot, landTotal);
              const m = this.assets.cloneCard(tmplBack, true);
              m.userData = { clickKind: 'oppStation', playerId: f.trackPendingId };
              m.position.copy(pose.pos);
              m.rotation.copy(pose.rot);
              m.scale.setScalar(pose.scale);
              stOpp.fanGroup.add(m);
              stOpp.cardItems.splice(Math.min(landSlot, stOpp.cardItems.length), 0, {
                mesh: m,
                targetPos: pose.pos.clone(),
                targetRot: pose.rot.clone(),
                targetScale: pose.scale,
              });
            }
          }
          const list = this.incomingGaps.get(f.trackPendingId);
          if (list) {
            if (f.isRecipientOpp && (f.cardKind === 'resource' || f.cardKind === 'backDouble')) {
              for (const g of list) {
                if (g.flightId > f.id) g.landedAhead = (g.landedAhead || 0) + 1;
              }
            }
            const gi = list.findIndex((g) => g.flightId === f.id);
            if (gi >= 0) list.splice(gi, 1);
          }
          if (f.isRecipientOpp && (f.cardKind === 'resource' || f.cardKind === 'backDouble') && this._lastStateRef) {
            const pOpp = this._lastStateRef.players?.[f.trackPendingId];
            const stOpp = this.opponentStations.get(f.trackPendingId);
            if (pOpp && stOpp) this._layoutOpponentFanTargets(pOpp, stOpp);
          }
        }
        if (f.onArrive) f.onArrive();
      }
    }

    // 4. Butter-smooth human hand card interpolation inside planar fan (selection lift + hover pop + neighbor parting)
    const hoveredResIdx = this.hoveredItem?.clickKind === 'handRes' ? this.hoveredItem.idx : -1;
    const hoveredDevId = this.hoveredItem?.clickKind === 'handDev' ? this.hoveredItem.cardId : null;
    for (const item of this.humanCardMeshes) {
      const isHover = item.idx === hoveredResIdx;
      item.hover += ((isHover ? 1 : 0) - item.hover) * Math.min(1, dt * 16);
      const selTarget = item.selectedForDiscard ? 1 : 0;
      item.selAnim = (item.selAnim || 0) + (selTarget - (item.selAnim || 0)) * Math.min(1, dt * 15);

      // Nudge adjacent neighbors gently aside horizontally so hovered card separates crisply
      let nudgeX = 0;
      if (hoveredResIdx >= 0 && item.idx !== hoveredResIdx) {
        const diff = item.idx - hoveredResIdx;
        if (Math.abs(diff) <= 2) {
          nudgeX = (diff > 0 ? 1 : -1) * (0.14 / Math.abs(diff));
        }
      }

      // Inside handFanPlane: -Z is UP along card height, +Y is FORWARD toward camera, rot.y is fan angle
      const isDraggedCard = Boolean(this._handDrag?.dragging && this._handDrag.idx === item.idx);
      const dragLift = isDraggedCard
        ? Math.max(-0.28, Math.min(1.15, (this._handDrag.dragPxUp || 0) / 85))
        : 0;
      const liftAlongCard =
        item.selAnim * 0.68 +
        item.hover * (item.selectedForDiscard ? 0.16 : 0.38) +
        dragLift;
      const popForward =
        item.selAnim * 0.28 +
        item.hover * (item.selectedForDiscard ? 0.1 : 0.18) +
        (isDraggedCard ? 0.22 : 0);
      const tx = item.basePos.x + nudgeX;
      const ty = item.basePos.y + popForward;
      const tz = item.basePos.z - liftAlongCard;
      const tRotY = item.baseRot.y * (1 - item.hover * 0.35 - item.selAnim * 0.2 - (isDraggedCard ? 0.6 : 0));
      const tScale = (item.baseScale || 0.205) * (1 + item.selAnim * 0.08 + item.hover * 0.1 + (isDraggedCard ? 0.06 : 0));

      if (
        Math.abs(tx - item.mesh.position.x) > 0.001 ||
        Math.abs(ty - item.mesh.position.y) > 0.001 ||
        Math.abs(tz - item.mesh.position.z) > 0.001 ||
        Math.abs(tRotY - item.mesh.rotation.y) > 0.001 ||
        Math.abs(tScale - item.mesh.scale.x) > 0.001
      ) {
        movedThisFrame = true;
      }
      item.mesh.position.x += (tx - item.mesh.position.x) * smoothLerp;
      item.mesh.position.y += (ty - item.mesh.position.y) * smoothLerp;
      item.mesh.position.z += (tz - item.mesh.position.z) * smoothLerp;
      item.mesh.rotation.y += (tRotY - item.mesh.rotation.y) * smoothLerp;
      const curS = item.mesh.scale.x + (tScale - item.mesh.scale.x) * smoothLerp;
      item.mesh.scale.setScalar(curS);
    }

    for (const item of this.viewerDevMeshes) {
      const targetH = item.card.id === hoveredDevId ? 1 : 0;
      item.hover += (targetH - item.hover) * Math.min(1, dt * 16);
      const ty = item.targetPos.y + item.hover * 0.35;
      if (
        Math.abs(item.targetPos.x - item.mesh.position.x) > 0.001 ||
        Math.abs(ty - item.mesh.position.y) > 0.001 ||
        Math.abs(item.targetPos.z - item.mesh.position.z) > 0.001
      ) {
        movedThisFrame = true;
      }
      item.mesh.position.x += (item.targetPos.x - item.mesh.position.x) * smoothLerp;
      item.mesh.position.z += (item.targetPos.z - item.mesh.position.z) * smoothLerp;
      item.mesh.position.y += (ty - item.mesh.position.y) * smoothLerp;
    }
    for (const aItem of this._viewerAwardItems || []) {
      if (aItem.mesh.position.distanceToSquared(aItem.targetPos) > 0.00001) movedThisFrame = true;
      aItem.mesh.position.lerp(aItem.targetPos, smoothLerp);
    }

    // 5. Close-up card inspect flip-up / gentle float / lay-down animation
    if (this.inspectState) {
      if (this.inspectState.flipAnim) {
        const fa = this.inspectState.flipAnim;
        if (fa.delay > 0) {
          fa.delay -= dt;
        }
        if (!(fa.delay > 0)) {
          if (fa.started === false) {
            fa.started = true;
            fa.mesh.visible = true;
            if (fa.onLaunch) fa.onLaunch();
          }
          fa.elapsed += dt;
          const u = Math.min(1, fa.elapsed / fa.duration);
          const e = fa.mode === 'up' ? easeOutCubic(u) : easeInOutCubic(u);
          const p = fa.mode === 'up' ? e : 1 - e;

          this._v3.lerpVectors(fa.floorPos, fa.endPos, p);
          const arcH = fa.arcHeight !== undefined ? fa.arcHeight : fa.mode === 'up' ? 2.6 : 2.2;
          if (arcH) this._v3.y += Math.sin(e * Math.PI) * arcH;
          fa.mesh.position.copy(this._v3);

          // Clean 180° flip sideways around local Z combined with smooth pitch tilt & tray yaw
          if (fa.startBaseQuat) this._qStart.copy(fa.startBaseQuat);
          else this._qStart.set(0, 0, 0, 1);
          this._qMid.slerpQuaternions(this._qStart, fa.endBaseQuat, p);
          if (fa.noSideFlip) {
            fa.mesh.quaternion.copy(this._qMid);
          } else {
            this._qEnd.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI * (1 - p));
            fa.mesh.quaternion.copy(this._qMid).multiply(this._qEnd);
          }

          const sc = fa.startScale + (fa.endScale - fa.startScale) * p;
          fa.mesh.scale.setScalar(sc);

          if (u >= 1) {
            this.flightGroup.remove(fa.mesh);
            this.inspectState.flipAnim = null;
            if (fa.mode === 'up') {
              this.inspectState.mesh.visible = true;
              this.inspectState.elapsed = 0;
            } else {
              this.inspectState = null;
              this.inspectingDevCardId = null;
              this.inspectingAwardType = null;
              this.inspectingKnightPlayerId = null;
              this._syncViewerTableVisibility();
              if (this.onCardSound) this.onCardSound('place');
            }
          }
        }
      } else {
        this.inspectState.elapsed += dt;
        const bobT = this.inspectState.elapsed + (this.inspectState.bobPhaseOffset || 0);
        const sway = Math.sin(bobT * 2.1) * 0.08;
        this.inspectState.mesh.rotation.set(this.inspectState.baseRotX, sway, sway * 0.3);
        this.inspectState.mesh.position.y =
          this.inspectState.basePosY + Math.sin(bobT * 2.5) * 0.08;
        if (
          this.inspectState.autoDismissSec > 0 &&
          this.inspectState.elapsed >= this.inspectState.autoDismissSec
        ) {
          this.closeInspect();
        }
      }
    }

    // 6. Update floating opponent name badges ONLY
    this._updateBadgesScreenPositions(rendererWidth, rendererHeight);

    this._lastUpdateMoved = movedThisFrame;
    const nowBusy = this.isAnimationBusy();
    if (this._wasAnimBusy && !nowBusy && this.onAnimationIdle) {
      this.onAnimationIdle();
    }
    this._wasAnimBusy = nowBusy;
  }

  setKeepBadgesOnScreen(keep) {
    this.keepBadgesOnScreen = Boolean(keep);
  }

  setShowSecretVpHint(show) {
    this.showSecretVpHint = show !== false;
  }

  _updateBadgesScreenPositions(vw, vh) {
    if (!this.badgeLayerEl) return;
    this.camera.updateMatrixWorld(true);
    if (!this._badgeCamRight) this._badgeCamRight = new THREE.Vector3();
    if (!this._badgeCenterTmp) this._badgeCenterTmp = new THREE.Vector3();
    if (!this._badgeEdgeTmp) this._badgeEdgeTmp = new THREE.Vector3();
    this._badgeCamRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this._badgeCenterTmp.set(0, 2.5, 0);
    this._badgeEdgeTmp.copy(this._badgeCenterTmp).addScaledVector(this._badgeCamRight, 4.0);
    this._badgeCenterTmp.project(this.camera);
    this._badgeEdgeTmp.project(this.camera);
    const stud4Px = Math.hypot(
      (this._badgeEdgeTmp.x - this._badgeCenterTmp.x) * 0.5 * vw,
      (this._badgeEdgeTmp.y - this._badgeCenterTmp.y) * 0.5 * vh
    );
    const zoomScale = THREE.MathUtils.clamp(stud4Px / 49, 0.4, 1.42);

    const getVisibleRect = (el) => {
      if (!el || el.classList.contains('hidden')) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };
    const topRightRect = this.keepBadgesOnScreen
      ? getVisibleRect(document.querySelector('.hud-top-right .utility-controls'))
      : null;
    const turnFeedRect = this.keepBadgesOnScreen
      ? getVisibleRect(document.getElementById('turn-feed-panel'))
      : null;
    const buildBottomEl = this.keepBadgesOnScreen ? document.getElementById('hud-game-bottom') : null;
    const isBuildRight = Boolean(buildBottomEl?.classList.contains('bar-right'));
    const buildRects =
      this.keepBadgesOnScreen && buildBottomEl && !buildBottomEl.classList.contains('hidden')
        ? [
            getVisibleRect(buildBottomEl.querySelector('.hud-game-dock')),
            getVisibleRect(document.getElementById('hud-self-vp')),
          ].filter(Boolean)
        : [];

    for (const [pid, badge] of this.stationBadges.entries()) {
      const st = this.opponentStations.get(pid);
      if (!st) continue;
      this._v3.copy(st.badgeAnchor).project(this.camera);
      if (this._v3.z > 1) {
        badge.el.style.opacity = '0';
        badge.el.style.pointerEvents = 'none';
        continue;
      }
      const rawX = (this._v3.x * 0.5 + 0.5) * vw;
      const rawY = (-this._v3.y * 0.5 + 0.5) * vh;
      badge.el.style.setProperty('--pfb-zoom-scale', zoomScale.toFixed(3));
      const rect = badge.el.getBoundingClientRect();
      const rectW = rect.width;
      const rectH = rect.height;
      const halfW = (rectW > 0 ? rectW : (badge.el.offsetWidth || 150) * zoomScale) * 0.5 + 10;
      const badgeH = rectH > 0 ? rectH : (badge.el.offsetHeight || 34) * zoomScale;
      let sx = rawX;
      let sy = rawY;
      if (this.keepBadgesOnScreen) {
        const pad = 8;
        sx = Math.max(halfW, Math.min(vw - halfW, rawX));
        sy = Math.max(46, Math.min(vh - 180, rawY));
        // Avoid top-left dice bowl
        if (sx - halfW < 205 && sy < 195) {
          sx = Math.max(sx, 205 + halfW);
        }
        // Avoid left-side turn log panel
        if (
          turnFeedRect &&
          sx - halfW < turnFeedRect.right + pad &&
          sx + halfW > turnFeedRect.left - pad &&
          sy > turnFeedRect.top - pad &&
          sy - badgeH < turnFeedRect.bottom + pad
        ) {
          sx = Math.max(sx, turnFeedRect.right + pad + halfW);
        }
        // Avoid top-right utility bar (Quit Game / Camera / Overview / Settings / Fullscreen)
        if (
          topRightRect &&
          sx + halfW > topRightRect.left - pad &&
          sx - halfW < topRightRect.right + pad &&
          sy - badgeH < topRightRect.bottom + pad &&
          sy > topRightRect.top - pad
        ) {
          sy = Math.max(sy, topRightRect.bottom + badgeH + pad);
        }
        // Avoid building dock & self VP pill (right-side vertical bar or bottom horizontal bar)
        for (const br of buildRects) {
          if (
            sx + halfW > br.left - pad &&
            sx - halfW < br.right + pad &&
            sy > br.top - pad &&
            sy - badgeH < br.bottom + pad
          ) {
            if (isBuildRight) {
              sx = Math.min(sx, br.left - pad - halfW);
            } else {
              sy = Math.min(sy, br.top - pad);
            }
          }
        }
        sx = Math.max(halfW, Math.min(vw - halfW, sx));
        sy = Math.max(badgeH + pad, Math.min(vh - pad, sy));
        badge.el.style.opacity = '1';
        badge.el.style.pointerEvents = '';
      } else {
        const visible = rawX + halfW >= 0 && rawX - halfW <= vw && rawY >= 0 && rawY - 46 <= vh;
        badge.el.style.opacity = visible ? '1' : '0';
        badge.el.style.pointerEvents = visible ? '' : 'none';
      }
      badge.el.style.left = `${Math.round(sx)}px`;
      badge.el.style.top = `${Math.round(sy)}px`;
      badge.el.style.transform = '';
    }
  }
}
