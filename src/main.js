import { nextBoardTarget } from './boardNavigation.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AssetStore, buildLayoutMorphPlan, resetLayoutTransforms } from './assetLoader.js';
import { generateShuffledBoard, getTokenPips, RESOURCE_LABELS } from './boardGenerator.js';
import { createIslandEnvironment } from './environment.js';
import {
  canPlaceRoad,
  canPlaceSettlement,
  canUpgradeCity,
  createBoardState,
  PIECE_LIMITS,
  placeRoad,
  placeSettlement,
  upgradeToCity,
} from './rules.js';
import {
  playBrickSnap,
  playCardSound,
  playRobberThud,
  playShuffleCascade,
  preloadBrickSounds,
  startLongBrickCascadeLoop,
} from './sound.js';
import { CardStage } from './cardStage.js';
import { GameController } from './gameController.js';
import { generateGameThumbnails } from './iconThumbnails.js';
import { applyDOMTranslations, getLang, setLang, t, tAward, tColor, tRes, tRuleReason } from './i18n.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeBlossomIn(t, rampEnd = 0.26, minScale = 0.08) {
  if (t >= 1) return 1;
  const p = Math.min(1, t / rampEnd);
  return minScale + (1 - minScale) * (1 - (1 - p) * (1 - p));
}

function easeFadeOutScale(t, holdUntil = 0.14) {
  if (t >= 1) return 0.0001;
  if (t <= holdUntil) return 1;
  const p = (t - holdUntil) / (1 - holdUntil);
  return Math.max(0.0001, 1 - p * p);
}

class InselbauerApp {
  constructor() {
    this.container = document.getElementById('scene-container');
    this.assets = new AssetStore();
    this.assetsReady = false;
    this.assetsReadyPromise = null;
    this.gameHooks = null;
    this.gameController = null;

    this.modeKey = '3-4';
    this.activePlayerId = 'rot';
    this.activeTool = 'inspect';
    this.enforceRules = true;
    this.actionBarPos = 'right';

    this.boardConfig = null; // { robberHexId, tiles }
    this.boardState = null;

    this.boardGroup = new THREE.Group();
    this.hexGroup = new THREE.Group();
    this.tokenGroup = new THREE.Group();
    this.pieceGroup = new THREE.Group();
    this.exitGroup = new THREE.Group();
    this.colliderGroup = new THREE.Group();
    this.indicatorGroup = new THREE.Group();
    this.ghostGroup = new THREE.Group();
    this.mapLabelGroup = new THREE.Group();
    this.overviewResourceGroup = new THREE.Group();
    this.overviewTileGroup = new THREE.Group();
    this.overviewPieceGroup = new THREE.Group();
    this.keyboardFocusGroup = new THREE.Group();
    this.logHighlightGroup = new THREE.Group();

    this.hexMeshes = new Map(); // hexId -> Object3D
    this.tokenMeshes = new Map(); // hexId -> Object3D
    this.questionMeshes = new Map(); // hexId -> Object3D
    this.placedVertexMeshes = new Map(); // vertexId -> Object3D
    this.placedEdgeMeshes = new Map(); // edgeId -> Object3D
    this.robberMesh = null;
    this.robberAnim = null;
    this.dropAnims = [];
    this.hexIntroAnims = [];
    this.hexExitAnims = [];
    this.meshExitAnims = [];
    this.hexInstanceRecords = new Map();
    this._introDummy = new THREE.Object3D();
    this.layoutMorphAnim = null;
    this._cachedMorphPlan = null;
    this._morphSoundTimers = [];
    this._morphSoundLoop = null;
    this._hexSoundLoop = null;
    this._hexExitSoundLoop = null;
    this._robberLeanQuat = new THREE.Quaternion();
    this._morphDummyPos = new THREE.Vector3();
    this._morphDummyQuat = new THREE.Quaternion();
    this._morphDummyScale = new THREE.Vector3();
    this._morphDummyMat = new THREE.Matrix4();
    this._morphZeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    this.camLerpAnim = null;
    this.avoidAdjacentSameResource = true;
    this.camViewMode = 'angle';
    this.camMovedSinceReset = false;
    this._programmaticCamMove = false;
    this.isSandboxMode = false;
    this.boardRevealAnim = null;

    this.edgeColliders = [];
    this.vertexColliders = [];
    this.hexColliders = [];
    this.hexCollidersByHex = new Map();
    this.indicatorMeshes = [];

    this.hoveredTarget = null;
    this.currentGhost = null;
    this.blockedHoverMesh = null;
    this.ghostBaseY = 0;
    this.hiddenForHover = null;

    this.pointer = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = null;
    this.pendingPointer = null;
    this.clock = new THREE.Clock();
    this.env = null;

    this.initScene();
    this.bindUI();
    this.boot();
  }

  initScene() {
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / window.innerHeight,
      0.25,
      900
    );
    this.camera.position.set(0, 38, 42);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.26;
    pmrem.dispose();

    // Warm tabletop daylight matching the visible sun in the sky dome
    const hemi = new THREE.HemisphereLight('#e8f4fc', '#1a496e', 0.42);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight('#fff2da', 1.15);
    this.sunLight.position.set(48, 36, -78);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 165;
    this.sunLight.shadow.bias = -0.0007;
    this.scene.add(this.sunLight);

    const rimLight = new THREE.DirectionalLight('#cce6ff', 0.42);
    rimLight.position.set(-34, 28, 52);
    this.scene.add(rimLight);

    // Endless ocean water + illustrated horizon island dome + sun at light direction
    this.env = createIslandEnvironment(this.scene, this.sunLight.position);

    this.boardGroup.rotation.y = Math.PI / 2; // Gerade Brettkanten oben & unten für alle Ansichten
    this.boardGroup.add(
      this.hexGroup,
      this.tokenGroup,
      this.pieceGroup,
      this.exitGroup,
      this.colliderGroup,
      this.indicatorGroup,
      this.ghostGroup, this.mapLabelGroup, this.overviewResourceGroup, this.overviewTileGroup, this.overviewPieceGroup, this.keyboardFocusGroup, this.logHighlightGroup
    );
    this.scene.add(this.boardGroup);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.22;
    this.controls.screenSpacePanning = false; // Rechtsklick-Verschieben bleibt horizontal auf Spielebene
    this.controls.minDistance = 16;
    this.controls.maxDistance = 240;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minPolarAngle = 0.04;
    this.controls.target.set(0, 1.8, 0);
    this._camStartPos = new THREE.Vector3();
    this._camStartTarget = new THREE.Vector3();
    this.controls.addEventListener('start', () => {
      if (!this._programmaticCamMove) {
        this._camStartPos.copy(this.camera.position);
        this._camStartTarget.copy(this.controls.target);
        this.camLerpAnim = null;
      }
    });
    this.controls.addEventListener('change', () => {
      if (
        !this._programmaticCamMove &&
        this._camStartPos &&
        (this.camera.position.distanceTo(this._camStartPos) > 0.25 ||
          this.controls.target.distanceTo(this._camStartTarget) > 0.15)
      ) {
        this.camMovedSinceReset = true;
      }
    });
  }

  boot() {
    setLang(getLang());
    applyDOMTranslations();
    this.resetCamera(true, this.camViewMode);
    this.gameController = new GameController(this);
    this.gameHooks = this.gameController.getHooks();
    window.__inselhoff = this;
    this.animate();

    this.assetsReadyPromise = this.assets
      .loadAll()
      .then(() => {
        this.renderPlayerPalette();
        this.gameThumbnails = generateGameThumbnails(this.assets);
        this.cardStage = new CardStage({
          scene: this.scene,
          camera: this.camera,
          assets: this.assets,
          modeKey: this.modeKey,
          onCardSound: (kind) => playCardSound(kind),
          keepBadgesOnScreen: this.gameController?.userPrefs?.keepBadgesOnScreen ?? true,
        });
        this.cardStage.setActionBarRight(this.actionBarPos === 'right');
        this.switchBoardMode('3-4', true);
        const stillInSetup =
          !this.gameController.isGameActive &&
          !this.gameController.isSandboxScenarioPreview &&
          !document.getElementById('modal-setup')?.classList.contains('hidden');
        if (stillInSetup) {
          const { startScale, startPos } = this._computeLobbySpawnTransform();
          this.boardGroup.position.copy(startPos);
          this.boardGroup.scale.setScalar(startScale);
          this.boardRevealAnim = {
            elapsed: 0,
            duration: 0.95,
            startScale,
            endScale: 1.0,
            startPos,
            endPos: new THREE.Vector3(0, 0, 0),
            skipFirstDelta: true,
          };
        } else {
          this.boardGroup.position.set(0, 0, 0);
          this.boardGroup.scale.setScalar(1);
          this.boardRevealAnim = null;
        }
        preloadBrickSounds();
        this.assetsReady = true;
        this.gameController._setupCardStageCallbacks();
        if (!document.getElementById('modal-setup')?.classList.contains('hidden')) {
          this.gameController._renderSetupModal();
        }
      })
      .catch((err) => {
        console.error(err);
      });
  }

  _showResourceTooltip(clientX, clientY) {
    if (!this.resourceTooltip) {
      this.resourceTooltip = document.createElement('div');
      this.resourceTooltip.className = 'board-tooltip';
      this.resourceTooltip.setAttribute('role', 'tooltip');
      document.body.appendChild(this.resourceTooltip);
    }
    const hit = this.raycaster.intersectObjects(this.hexColliders, false)[0];
    const tile = hit && this.boardConfig.tiles.find((tile) => tile.hexId === hit.object.userData.id);
    this.resourceTooltip.hidden = !tile;
    if (!tile) return;
    this.resourceTooltip.textContent = tRes(tile.resource).label || RESOURCE_LABELS[tile.resource] || tile.resource;
    this.resourceTooltip.style.left = `${Math.min(clientX + 16, window.innerWidth - 180)}px`;
    this.resourceTooltip.style.top = `${Math.min(clientY + 16, window.innerHeight - 40)}px`;
  }

  _showAwardTooltip(clientX, clientY, awardType) {
    if (!this.resourceTooltip) {
      this.resourceTooltip = document.createElement('div');
      this.resourceTooltip.className = 'board-tooltip';
      this.resourceTooltip.setAttribute('role', 'tooltip');
      document.body.appendChild(this.resourceTooltip);
    }
    const state = this.gameController?.isGameActive ? this.gameController.state : null;
    if (!state) {
      this.resourceTooltip.hidden = true;
      return;
    }
    const isRoad = awardType === 'longestRoad';
    const holderId = isRoad ? state.longestRoadPlayerId : state.largestArmyPlayerId;
    const holder = holderId ? state.players?.[holderId] : null;
    const len = isRoad
      ? (state.longestRoadLength || (holderId ? state.players?.[holderId]?.roadLength : 0) || 0)
      : (state.largestArmyCount || (holderId ? state.players?.[holderId]?.knightsPlayed : 0) || 0);
    const title = tAward(awardType)?.title || (isRoad ? 'Longest Road' : 'Largest Army');
    this.resourceTooltip.textContent = holder
      ? `${title}: ${len} (${holder.name})`
      : `${title}: ${len}`;
    this.resourceTooltip.hidden = false;
    this.resourceTooltip.style.left = `${Math.min(clientX + 16, window.innerWidth - 220)}px`;
    this.resourceTooltip.style.top = `${Math.min(clientY + 16, window.innerHeight - 40)}px`;
  }

  _mapLabel(text, x, y, z, width = 5, group = this.mapLabelGroup) {
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff8e7'; ctx.font = 'bold 96px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#172531'; ctx.lineWidth = 10; ctx.strokeText(text, 256, 65, 490);
    ctx.fillText(text, 256, 65, 490);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 4), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    sprite.rotation.x = -Math.PI / 2; sprite.rotation.z = -Math.PI / 2;
    sprite.position.set(x, y, z);
    group.add(sprite);
    return sprite;
  }

  _rebuildMapLabels(hideTokens = false) {
    for (const group of [this.mapLabelGroup, this.overviewResourceGroup]) for (const label of [...group.children]) {
      label.geometry.dispose(); label.material.map.dispose(); label.material.dispose(); group.remove(label);
    }
    for (const mesh of [...this.overviewTileGroup.children]) {
      mesh.geometry.dispose(); mesh.material.dispose(); this.overviewTileGroup.remove(mesh);
    }
    const resourceIcons = { holz: '🌲', lehm: '🧱', schaf: '🐑', weizen: '🌾', erz: '⛰', wueste: '☀' };
    for (const tile of this.boardConfig.tiles) {
      const slot = this.getModeData().hexes[tile.hexId];
      const geometry = new THREE.CylinderGeometry(5.75, 5.75, .12, 6);
      const plate = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#b8c2c7', transparent: true, opacity: .38, depthWrite: false }));
      plate.position.set(slot.x, 3.1, slot.z); this.overviewTileGroup.add(plate);
      this._mapLabel(resourceIcons[tile.resource], slot.x - 1.8, 3.25, slot.z, 8, this.overviewResourceGroup);
    }
    this.overviewResourceGroup.visible = Boolean(this.overviewMode);
    this.overviewTileGroup.visible = Boolean(this.overviewMode);
    for (const harbor of this.getModeData().harbors || []) {
      const icons = { holz: '🌲', lehm: '🧱', schaf: '🐑', weizen: '🌾', erz: '⛰' };
      const text = harbor.type === '3:1' ? '3:1' : `${icons[harbor.type] || ''} 2:1`;
      const distance = Math.hypot(harbor.x, harbor.z) || 1;
      const outward = 6.5 / distance;
      this._mapLabel(text, harbor.x * (1 + outward), 3.4, harbor.z * (1 + outward), harbor.type === '3:1' ? 7 : 9);
    }

  }

  _refreshOverviewPieces() {
    for (const mesh of [...this.overviewPieceGroup.children]) {
      mesh.geometry.dispose(); mesh.material.map?.dispose(); mesh.material.dispose(); this.overviewPieceGroup.remove(mesh);
    }
    this.overviewPieceGroup.visible = Boolean(this.overviewMode);
    for (const mesh of [...this.placedEdgeMeshes.values(), ...this.placedVertexMeshes.values()]) { mesh.userData.overviewPiece = true; mesh.visible = !this.overviewMode; }
    if (this.robberMesh) { this.robberMesh.userData.overviewPiece = true; this.robberMesh.visible = !this.overviewMode; }
    if (!this.overviewMode || !this.boardConfig) return;
    const mode = this.getModeData();
    const state = this.gameController?.isGameActive ? this.gameController.state : this.boardState;
    if (!state) return;
    const add = (geometry, color, position) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color }));
      mesh.position.copy(position); this.overviewPieceGroup.add(mesh); return mesh;
    };
    const color = id => this.assets.boardSlots.playerColors[id]?.hex || '#ffffff';
    for (const [id, road] of state.roads) {
      const edge = mode.edges[id], a = mode.vertices[edge.u], b = mode.vertices[edge.v];
      const start = new THREE.Vector3(a.x, a.y + .35, a.z), end = new THREE.Vector3(b.x, b.y + .35, b.z);
      const direction = end.clone().sub(start), center = start.clone().add(end).multiplyScalar(.5);
      for (const [radius, ink, yOffset] of [[.48, '#fff8e7', 0], [.38, '#101820', .16], [.28, color(road.playerId), .34]]) {
        const line = add(new THREE.CylinderGeometry(radius, radius, direction.length(), 8), ink, center.clone().add(new THREE.Vector3(0, yOffset, 0)));
        line.quaternion.setFromUnitVectors(Y_AXIS, direction.clone().normalize());
      }
    }
    for (const [id, building] of state.settlements) {
      const vertex = mode.vertices[id], city = building.kind === 'city';
      const position = new THREE.Vector3(vertex.x, vertex.y + .65, vertex.z);
      add(city ? new THREE.BoxGeometry(2.85, .2, 2.85) : new THREE.CylinderGeometry(1.43, 1.43, .2, 32), '#fff8e7', position);
      position.y += .12;
      add(city ? new THREE.BoxGeometry(2.5, .2, 2.5) : new THREE.CylinderGeometry(1.25, 1.25, .2, 32), '#101820', position);
      position.y += .15;
      add(city ? new THREE.BoxGeometry(1.95, .2, 1.95) : new THREE.CylinderGeometry(.95, .95, .2, 32), color(building.playerId), position);
    }
    const robber = this.getTokenWorldPos(this.boardConfig.robberHexId);
    add(new THREE.CylinderGeometry(1, 1, .3, 32), '#101820', robber.clone().add(new THREE.Vector3(0, .3, 0)));
    this._mapLabel('!', robber.x, robber.y + .5, robber.z, 5, this.overviewPieceGroup);
  }

  setOverviewMode(enabled) {
    this.overviewMode = enabled;
    this.overviewResourceGroup.visible = enabled;
    this.overviewTileGroup.visible = enabled;
    this.hexGroup.visible = !enabled;
    this._overviewMaterials ||= new WeakMap();
    const groups = [this.hexGroup, this.assets.layouts.get(this.modeKey)];
    for (const group of groups) group?.traverse((mesh) => {
      if (!mesh.isMesh) return;
      if (!this._overviewMaterials.has(mesh)) {
        const original = mesh.material;
        const muted = (Array.isArray(original) ? original : [original]).map((material) => {
          const copy = material.clone();
          copy.color?.set('#b6b3ab'); copy.transparent = true; copy.opacity = .24;
          copy.depthWrite = false; return copy;
        });
        this._overviewMaterials.set(mesh, { original, muted: Array.isArray(original) ? muted : muted[0] });
      }
      const materials = this._overviewMaterials.get(mesh);
      mesh.material = enabled ? materials.muted : materials.original;
      mesh.castShadow = !enabled;
    });
    if (this.boardConfig) {
      for (const [hexId, mesh] of this.tokenMeshes) {
        const position = this.getTokenWorldPos(hexId); mesh.position.copy(position);
        for (const animation of this.dropAnims) if (animation.mesh === mesh) animation.targetY = position.y;
        for (const animation of this.hexIntroAnims) if (animation.topMesh === mesh) animation.baseTopY = position.y;
      }
      this.placeRobberAtHex(this.boardConfig.robberHexId, false);
    }
    this._refreshOverviewPieces();
  }

  highlightLogTarget(target) {
    for (const mesh of [...this.logHighlightGroup.children]) {
      mesh.geometry.dispose(); mesh.material.dispose(); this.logHighlightGroup.remove(mesh);
    }
    if (!target) return;
    const mode = this.getModeData();
    const point = target.kind === 'hex' ? this.getTokenWorldPos(target.id)
      : target.kind === 'edge' ? (() => { const e = mode.edges[target.id]; return e && { x: e.mx, y: e.my, z: e.mz }; })()
      : mode.vertices[target.id];
    if (!point) return;
    const geo = new THREE.RingGeometry(1.3, 1.8, 32); geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#ffe000', side: THREE.DoubleSide, depthTest: false }));
    mesh.position.set(point.x, point.y + 1, point.z); mesh.renderOrder = 20;
    this.logHighlightGroup.add(mesh);
  }

  getModeData() {
    return this.assets.boardSlots.modes[this.modeKey];
  }

  getTokenWorldPos(hexId) {
    const mode = this.getModeData();
    const slot = mode.hexes[hexId];
    if (this.overviewMode) return new THREE.Vector3(slot.x + 1.8, 3.25, slot.z);
    const tile = this.boardConfig.tiles[hexId];
    const anchor = this.assets.boardSlots.tokenAnchors[tile.resource];
    const vec = new THREE.Vector3(anchor[0], anchor[1], anchor[2]);
    vec.applyAxisAngle(Y_AXIS, tile.rotationY);
    vec.add(new THREE.Vector3(slot.x, slot.y, slot.z));
    return vec;
  }

  _clearMorphSoundTimers() {
    for (const id of this._morphSoundTimers) clearTimeout(id);
    this._morphSoundTimers.length = 0;
    if (this._morphSoundLoop) {
      this._morphSoundLoop.stop();
      this._morphSoundLoop = null;
    }
  }

  _stopHexSoundLoop() {
    if (this._hexSoundLoop) {
      this._hexSoundLoop.stop();
      this._hexSoundLoop = null;
    }
  }

  _stopHexExitSoundLoop() {
    if (this._hexExitSoundLoop) {
      this._hexExitSoundLoop.stop();
      this._hexExitSoundLoop = null;
    }
  }

  _clearExitAnims() {
    this._stopHexExitSoundLoop();
    this.hexExitAnims = [];
    this.meshExitAnims = [];
    this.exitGroup.clear();
  }

  startExitMeshAnim({ mesh, liftOffset = 2.0, delay = 0, duration = 0.36, onComplete = null }) {
    if (mesh.parent !== this.exitGroup) {
      this.exitGroup.add(mesh);
    }
    this.meshExitAnims.push({
      mesh,
      startY: mesh.position.y,
      targetY: mesh.position.y + liftOffset,
      baseScale: mesh.scale.clone(),
      delay,
      elapsed: 0,
      duration,
      active: delay <= 0,
      onComplete,
    });
  }

  _captureBoardExitAnims(includePlaced = false, sourceModeKey = this.modeKey) {
    this._clearExitAnims();
    const mode = this.assets.boardSlots?.modes?.[sourceModeKey] || this.getModeData();
    let maxExitEnd = 0;

    if (this.boardConfig && this.hexInstanceRecords.size > 0 && this.hexGroup.children.length > 0) {
      while (this.hexGroup.children.length > 0) {
        this.exitGroup.add(this.hexGroup.children[0]);
      }

      const introByHex = new Map(this.hexIntroAnims.map((a) => [a.hexId, a]));
      const activeTiles = this.boardConfig.tiles.filter((t) => {
        if (!mode.hexes[t.hexId]) return false;
        const ia = introByHex.get(t.hexId);
        return !ia || ia.active;
      });
      this.hexIntroAnims = [];

      if (activeTiles.length > 0) {
        const orderedExit = activeTiles.slice().sort((a, b) => {
          const ha = mode.hexes[a.hexId];
          const hb = mode.hexes[b.hexId];
          if (!ha || !hb) return 0;
          const da = Math.hypot(ha.x, ha.z);
          const db = Math.hypot(hb.x, hb.z);
          return Math.abs(db - da) > 0.5 ? db - da : Math.atan2(ha.z, ha.x) - Math.atan2(hb.z, hb.x);
        });

        const stepDelay = Math.min(0.014, 0.16 / Math.max(1, orderedExit.length - 1));
        const dur = 0.36;

        let exitRobberClone = null;
        if (this.robberMesh && this.robberMesh.visible) {
          exitRobberClone = this.assets.cloneRobber(false);
          exitRobberClone.position.copy(this.robberMesh.position);
          exitRobberClone.quaternion.copy(this.robberMesh.quaternion);
          exitRobberClone.scale.copy(this.robberMesh.scale);
          this.exitGroup.add(exitRobberClone);
        }

        orderedExit.forEach((tile, idx) => {
          const slot = mode.hexes[tile.hexId];
          const records = this.hexInstanceRecords.get(tile.hexId) || [];
          const activeIntro = introByHex.get(tile.hexId);
          let curY = slot.y;
          if (activeIntro) {
            const p = Math.min(1, activeIntro.elapsed / activeIntro.duration);
            curY = THREE.MathUtils.lerp(activeIntro.startY, activeIntro.targetY, easeInOutCubic(p));
          }

          let topMesh = null;
          if (tile.hexId === this.boardConfig.robberHexId) {
            topMesh = exitRobberClone;
          } else if (this.questionMeshes.has(tile.hexId)) {
            topMesh = this.questionMeshes.get(tile.hexId);
            this.questionMeshes.delete(tile.hexId);
          } else if (this.tokenMeshes.has(tile.hexId)) {
            topMesh = this.tokenMeshes.get(tile.hexId);
            this.tokenMeshes.delete(tile.hexId);
          }
          if (topMesh && topMesh.visible) {
            if (topMesh.parent !== this.exitGroup) this.exitGroup.add(topMesh);
          } else {
            topMesh = null;
          }

          const delay = idx * stepDelay;
          maxExitEnd = Math.max(maxExitEnd, delay + dur);
          this.hexExitAnims.push({
            records,
            topMesh,
            baseTopY: topMesh ? topMesh.position.y : 0,
            baseTopScale: topMesh ? topMesh.scale.clone() : null,
            startY: curY,
            targetY: curY + 4.1,
            delay,
            elapsed: 0,
            duration: dur,
            active: delay <= 0,
          });
        });

        this._hexExitSoundLoop = startLongBrickCascadeLoop(0.01);
      }
      while (this.tokenGroup.children.length > 0) {
        this.exitGroup.add(this.tokenGroup.children[0]);
      }
      this.hexInstanceRecords.clear();
      this.tokenMeshes.clear();
      this.questionMeshes.clear();
    }

    if (includePlaced) {
      let pieceIdx = 0;
      for (const m of this.placedVertexMeshes.values()) {
        this.pieceGroup.remove(m);
        const delay = Math.min(0.14, pieceIdx * 0.015);
        maxExitEnd = Math.max(maxExitEnd, delay + 0.34);
        this.startExitMeshAnim({ mesh: m, liftOffset: 2.3, delay, duration: 0.34 });
        pieceIdx++;
      }
      for (const m of this.placedEdgeMeshes.values()) {
        this.pieceGroup.remove(m);
        const delay = Math.min(0.14, pieceIdx * 0.012);
        maxExitEnd = Math.max(maxExitEnd, delay + 0.32);
        this.startExitMeshAnim({ mesh: m, liftOffset: 2.1, delay, duration: 0.32 });
        pieceIdx++;
      }
      this.placedVertexMeshes.clear();
      this.placedEdgeMeshes.clear();
    }

    return maxExitEnd;
  }

  _updateShadowBounds(sBound) {
    this.sunLight.shadow.camera.left = -sBound;
    this.sunLight.shadow.camera.right = sBound;
    this.sunLight.shadow.camera.top = sBound;
    this.sunLight.shadow.camera.bottom = -sBound;
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  _finishLayoutMorph() {
    this._clearMorphSoundTimers();
    if (!this.layoutMorphAnim) return;
    const { fromGroup, toGroup } = this.layoutMorphAnim;
    this.layoutMorphAnim = null;
    if (fromGroup) {
      this.boardGroup.remove(fromGroup);
      resetLayoutTransforms(fromGroup);
    }
    if (toGroup) {
      resetLayoutTransforms(toGroup);
      if (toGroup.parent !== this.boardGroup) {
        this.boardGroup.add(toGroup);
      }
    }
    this.currentLayoutMesh = toGroup;
    this._updateShadowBounds(this.modeKey === '5-6' ? 46 : 34);
    this.markShadowDirty();
  }

  _startLayoutMorph(fromMode, toMode, fromGroup, toGroup, startDelay = 0) {
    const group34 = this.assets.layouts.get('3-4');
    const group56 = this.assets.layouts.get('5-6');
    if (!this._cachedMorphPlan && group34 && group56) {
      this._cachedMorphPlan = buildLayoutMorphPlan(group34, group56);
    }
    const plan = this._cachedMorphPlan;
    if (!plan) return false;

    const isExpanding = fromMode === '3-4' && toMode === '5-6';
    resetLayoutTransforms(fromGroup);
    resetLayoutTransforms(toGroup);
    if (fromGroup.parent !== this.boardGroup) this.boardGroup.add(fromGroup);
    if (toGroup.parent !== this.boardGroup) this.boardGroup.add(toGroup);

    const touchedFrom = new Set();
    const touchedTo = new Set();

    const sliding = [];
    for (const pair of plan.matchedPairs) {
      const start = isExpanding ? pair.a : pair.b;
      const end = isExpanding ? pair.b : pair.a;
      start.im.setMatrixAt(start.idx, this._morphZeroMat);
      touchedFrom.add(start.im);

      this._morphDummyMat.compose(start.pos, start.quat, start.scale);
      end.im.setMatrixAt(end.idx, this._morphDummyMat);
      touchedTo.add(end.im);

      const centerProx = THREE.MathUtils.clamp(Math.abs(start.pos.x) / 38, 0, 1);
      const t0 = isExpanding ? 0.10 + centerProx * 0.06 : 0.22 + (1 - centerProx) * 0.06;
      sliding.push({ start, end, t0, dur: 0.46 });
    }

    const srcDepart = isExpanding ? plan.unmatched34 : plan.unmatched56;
    const departing = srcDepart.map((item) => {
      const radial = THREE.MathUtils.clamp(Math.hypot(item.pos.x, item.pos.z) / 38, 0, 1);
      const layerTopFirst = 1 - THREE.MathUtils.clamp((item.pos.y + 0.2) / 3.8, 0, 1);
      const t0 = isExpanding ? radial * 0.08 : (0.55 * layerTopFirst + 0.45 * radial) * 0.16;
      return {
        item,
        t0,
        dur: isExpanding ? 0.24 : 0.24,
        liftH: isExpanding ? 4.4 : 5.4,
      };
    });

    const srcArrive = isExpanding ? plan.unmatched56 : plan.unmatched34;
    const arriving = srcArrive.map((item) => {
      item.im.setMatrixAt(item.idx, this._morphZeroMat);
      touchedTo.add(item.im);
      const layerNorm = THREE.MathUtils.clamp((item.pos.y + 0.2) / 3.8, 0, 1);
      const distNorm = THREE.MathUtils.clamp(Math.hypot(item.pos.x, item.pos.z) / 38, 0, 1);
      const order = 0.55 * layerNorm + 0.45 * distNorm;
      const t0 = isExpanding ? 0.34 + order * 0.34 : 0.56 + order * 0.16;
      return {
        item,
        t0,
        dur: 0.26,
        dropH: isExpanding ? 5.6 : 4.8,
      };
    });

    for (const im of touchedFrom) im.instanceMatrix.needsUpdate = true;
    for (const im of touchedTo) im.instanceMatrix.needsUpdate = true;

    const morphDuration = 1.90;
    const pauseAfterMorph = 0.24;

    this.layoutMorphAnim = {
      fromGroup,
      toGroup,
      sliding,
      departing,
      arriving,
      delay: startDelay,
      elapsed: 0,
      duration: morphDuration,
    };

    // Tactile brick sound choreography: continuous cascade loop (with random jumps if > long_version.wav)
    // plus crisp brick snap clicks, stopping cleanly right when the frame finishes locking
    this._clearMorphSoundTimers();
    const delayMs = Math.round(startDelay * 1000);
    const sched = (ms, fn) => {
      this._morphSoundTimers.push(setTimeout(fn, ms));
    };
    sched(delayMs + 15, () => playBrickSnap(isExpanding ? 0.96 : 1.08));
    sched(delayMs + 140, () => playBrickSnap(isExpanding ? 0.88 : 1.0));
    this._morphSoundLoop = startLongBrickCascadeLoop(startDelay + 0.18);
    sched(delayMs + (isExpanding ? 1080 : 1320), () => playBrickSnap(0.76));
    sched(delayMs + (isExpanding ? 1150 : 1390), () => playBrickSnap(0.86));
    sched(delayMs + 1860, () => playBrickSnap(1.16));

    this.markShadowDirty();
    return { morphDuration, pauseAfterMorph, startDelay };
  }

  switchBoardMode(modeKey, immediateCam = false, opts = {}) {
    const { animateTransition = false } = opts;
    const prevMode = this.modeKey;
    this._finishLayoutMorph();
    this.boardRevealAnim = null;
    this.boardGroup.position.set(0, 0, 0);
    this.boardGroup.scale.setScalar(1);

    this.modeKey = modeKey;
    if (this.cardStage) this.cardStage.setModeKey(modeKey);
    document.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === modeKey);
    });

    // Keep wide shadow bounds during animated transitions so 5-6 bricks & ocean trays cast clean shadows
    const prevLayoutMesh = this.currentLayoutMesh;
    const nextLayoutMesh = this.assets.layouts.get(modeKey);
    const shouldAnimate =
      animateTransition && prevLayoutMesh && nextLayoutMesh && prevLayoutMesh !== nextLayoutMesh;
    const sBound = shouldAnimate || modeKey === '5-6' ? 62 : 48;
    this._updateShadowBounds(sBound);

    let exitDur = 0;
    if (shouldAnimate) {
      exitDur = this._captureBoardExitAnims(true, prevMode);
    } else {
      this._clearExitAnims();
    }

    const morphDelay = exitDur > 0 ? exitDur + 0.06 : 0;
    this.currentLayoutMesh = nextLayoutMesh;
    const morphInfo = shouldAnimate
      ? this._startLayoutMorph(prevMode, modeKey, prevLayoutMesh, nextLayoutMesh, morphDelay)
      : null;

    if (morphInfo) {
      this.boardConfig = null;
      this.clearPlacedPieces(false);
      this.rebuildColliders();
      this.shuffleIsland(false, {
        animateIntro: true,
        introStartDelay: morphInfo.startDelay + morphInfo.morphDuration + morphInfo.pauseAfterMorph,
        cascadeSound: true,
      });
      this.resetCamera(false, 'angle', 1.65, morphInfo.startDelay);
    } else {
      if (prevLayoutMesh && prevLayoutMesh !== nextLayoutMesh) {
        this.boardGroup.remove(prevLayoutMesh);
      }
      if (nextLayoutMesh) {
        resetLayoutTransforms(nextLayoutMesh);
        this.boardGroup.add(nextLayoutMesh);
      }
      this.boardConfig = null;
      this.clearPlacedPieces(false);
      this.rebuildColliders();
      this.shuffleIsland(false);
      this.resetCamera(immediateCam);
    }

    this.renderInventory();
    this.refreshBuildIndicators();
    this.setStatus(
      t('sbModeChanged', { mode: modeKey === '5-6' ? t('mode56Label') : t('mode34Label') })
    );
  }

  _computeLobbySpawnTransform() {
    const startPos = new THREE.Vector3(0, 0, 0);
    const card = document.querySelector('#modal-setup .setup-card');
    if (!card) return { startScale: 0.08, startPos };
    const r = card.getBoundingClientRect();
    if (!(r.width > 40 && r.height > 40)) return { startScale: 0.08, startPos };
    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(320, window.innerHeight);
    this.camera.updateMatrixWorld(true);

    // Center the board spawn directly behind the UI card center on any screen size
    const cardCx = r.left + r.width * 0.5;
    const cardCy = r.top + r.height * 0.5;
    const ndcCx = (cardCx / vw) * 2 - 1;
    const ndcCy = 1 - (cardCy / vh) * 2;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcCx, ndcCy), this.camera);
    const hit = raycaster.ray.intersectPlane(new THREE.Plane(Y_AXIS, 0), startPos);
    if (!hit) startPos.set(0, 0, 0);

    const pad = 14;
    const minX = r.left + pad;
    const maxX = r.right - pad;
    const minY = r.top + pad;
    const maxY = r.bottom - pad;
    if (minX >= maxX || minY >= maxY) return { startScale: 0.005, startPos };
    const isLarge = this.modeKey === '5-6';
    const hx = isLarge ? 46 : 40;
    const hz = isLarge ? 45 : 36;
    const corners = [
      [-hx, 0, -hz], [hx, 0, -hz], [-hx, 5.0, -hz], [hx, 5.0, -hz],
      [-hx, 0, hz], [hx, 0, hz], [-hx, 5.0, hz], [hx, 5.0, hz],
    ];
    const v = new THREE.Vector3();
    for (const s of [0.12, 0.08, 0.05, 0.03, 0.015, 0.005, 0.001]) {
      let fits = true;
      for (const [cx, cy, cz] of corners) {
        v.set(startPos.x + cx * s, startPos.y + cy * s, startPos.z + cz * s).project(this.camera);
        const sx = (v.x * 0.5 + 0.5) * vw;
        const sy = (-v.y * 0.5 + 0.5) * vh;
        if (sx < minX || sx > maxX || sy < minY || sy > maxY) {
          fits = false;
          break;
        }
      }
      if (fits) return { startScale: s, startPos };
    }
    return { startScale: 0.001, startPos };
  }

  _getSafeScreenBounds({ previewStage = null } = {}) {
    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(320, window.innerHeight);

    const banner = document.getElementById('phase-banner');
    const util = document.querySelector('.utility-controls');
    const inGame = Boolean(previewStage || (this.cardStage && this.cardStage.active));
    let topPx = inGame ? 18 : 58;
    if (!previewStage && banner && !banner.classList.contains('hidden')) {
      const r = banner.getBoundingClientRect();
      if (r.height > 0) topPx = Math.max(topPx, r.bottom + 10);
    }
    if (!inGame && util) {
      const r = util.getBoundingClientRect();
      if (r.height > 0) topPx = Math.max(topPx, r.bottom + 10);
    }

    const gameBot = document.getElementById('hud-game-bottom');
    const sandBot = document.getElementById('hud-sandbox-bottom');
    const isBarRight =
      this.actionBarPos === 'right' &&
      (previewStage ? true : gameBot && !gameBot.classList.contains('hidden'));
    let bottomPx = vh - (vw < 960 ? 156 : 114);
    if (inGame) {
      bottomPx = vh - (vw < 960 ? (isBarRight ? 128 : 185) : isBarRight ? 124 : 180);
    } else if (gameBot && !gameBot.classList.contains('hidden')) {
      if (isBarRight) {
        bottomPx = vh - 110;
      } else {
        const r = gameBot.getBoundingClientRect();
        if (r.height > 0) bottomPx = Math.min(bottomPx, r.top - 14);
      }
    } else if (sandBot && !sandBot.classList.contains('hidden')) {
      const r = sandBot.getBoundingClientRect();
      // A vertical tool rail occupies the left edge, not the bottom half of the board.
      if (r.height > 0 && r.width >= r.height) bottomPx = Math.min(bottomPx, r.top - 14);
    }

    topPx = Math.min(vh * 0.28, Math.max(16, topPx));
    bottomPx = Math.max(topPx + 140, Math.min(vh - 54, bottomPx));

    const ndcTop = 1 - (2 * topPx) / vh;
    const ndcBottom = 1 - (2 * bottomPx) / vh;
    return {
      ndcCenter: (ndcTop + ndcBottom) * 0.5,
      ndcHalfH: (ndcTop - ndcBottom) * 0.5,
      isBarRight,
    };
  }

  setActionBarPosition(pos, animateCam = true) {
    this.actionBarPos = pos === 'right' ? 'right' : 'bottom';
    const isRight = this.actionBarPos === 'right';
    const gameBot = document.getElementById('hud-game-bottom');
    gameBot?.classList.toggle('bar-right', isRight);
    this.cardStage?.setActionBarRight(isRight);
    if (animateCam && !this.camMovedSinceReset) {
      this.resetCamera(false, this.camViewMode, 0.32);
    }
  }

  resetCamera(immediate = false, viewMode = 'angle', lerpDuration = 0, startDelay = 0, previewStage = null) {
    const stageRef = previewStage || this.cardStage;
    if (stageRef) stageRef.setCamViewMode(viewMode);
    const isLarge = this.modeKey === '5-6';
    const halfX = isLarge ? 39.5 : 34.5;
    const halfZ = isLarge ? 39.0 : 30.2;
    const flatHalfX = isLarge ? 21.0 : 18.5;

    // 8 äußere Eckpunkte des um 90° gedrehten sechseckigen Bretts (+ leichte Berghöhe hinten)
    const pts = [
      [-flatHalfX, 1.4, -halfZ],
      [flatHalfX, 1.4, -halfZ],
      [-flatHalfX, 3.6, -halfZ],
      [flatHalfX, 3.6, -halfZ],
      [-halfX, 1.8, 0],
      [halfX, 1.8, 0],
      [-flatHalfX, 1.4, halfZ],
      [flatHalfX, 1.4, halfZ],
      ...(stageRef ? stageRef.getStageCameraPoints() : []),
    ];

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = Math.max(0.5, window.innerWidth / Math.max(1, window.innerHeight));
    const tanHalfV = Math.tan(vFov * 0.5);
    const tanHalfH = tanHalfV * aspect;

    const { ndcCenter, ndcHalfH, isBarRight } = this._getSafeScreenBounds({ previewStage });
    const targetHalfH = ndcHalfH * (isBarRight ? 0.98 : 0.94);
    const maxAbsLimit = isBarRight ? 0.86 : 0.92;
    const elevSin = viewMode === 'top' ? 0.99999 : 0.75;
    const elevCos = viewMode === 'top' ? 0.0004 : 0.6614;

    // Sandbox has two side rails; fit between them without changing gameplay framing.
    const fitSandboxRails = this.isSandboxMode && !previewStage && window.innerWidth >= 960;
    const leftRail = document.getElementById('hud-sandbox-bottom')?.getBoundingClientRect();
    const rightRail = document.getElementById('sandbox-players-panel')?.getBoundingClientRect();
    const safeLeft = fitSandboxRails ? (leftRail?.right || 0) + 16 : 0;
    const safeRight = fitSandboxRails ? (rightRail?.left || window.innerWidth) - 16 : window.innerWidth;
    const centerX = (safeLeft + safeRight) / window.innerWidth - 1;
    const halfW = Math.max(.25, (safeRight - safeLeft) / window.innerWidth) * .96;
    let xShift = 0;
    let d = 100;
    let zShift = 2.0;
    for (let it = 0; it < 14; it++) {
      let minY = Infinity;
      let maxY = -Infinity;
      let maxAbsX = 0, minX = Infinity, maxX = -Infinity;
      for (const [px, py, pz] of pts) {
        const dy = py - 1.8;
        const dz = pz - zShift;
        const zc = d - dy * elevSin - dz * elevCos;
        const yc = dy * elevCos - dz * elevSin;
        const signedX = (px - xShift) / (zc * tanHalfH);
        const nx = Math.abs(signedX);
        minX = Math.min(minX, signedX); maxX = Math.max(maxX, signedX);
        const ny = yc / (zc * tanHalfV);
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
        if (nx > maxAbsX) maxAbsX = nx;
      }
      const curHalfH = (maxY - minY) * 0.5;
      d *= Math.max(curHalfH / targetHalfH, fitSandboxRails ? (maxX - minX) / (2 * halfW) : maxAbsX / maxAbsLimit);
      if (fitSandboxRails) xShift += ((minX + maxX) / 2 - centerX) * d * tanHalfH;
      const curCenter = (minY + maxY) * 0.5;
      zShift += ((ndcCenter - curCenter) * (d * tanHalfV)) / elevSin;
    }
    if (viewMode === 'top') {
      zShift += 4.2;
    }

    this.camViewMode = viewMode;
    const endPos = new THREE.Vector3(xShift, 1.8 + d * elevSin, zShift + d * elevCos);
    const endTarget = new THREE.Vector3(xShift, 1.8, zShift);
    if (lerpDuration > 0 && !immediate) {
      this.camLerpAnim = {
        startPos: this.camera.position.clone(),
        startTarget: this.controls.target.clone(),
        endPos,
        endTarget,
        delay: startDelay,
        elapsed: 0,
        duration: lerpDuration,
      };
      this.camMovedSinceReset = false;
      return;
    }
    this.camLerpAnim = null;
    this._programmaticCamMove = true;
    this.camera.position.copy(endPos);
    this.controls.target.copy(endTarget);
    this.controls.update();
    this._programmaticCamMove = false;
    this.camMovedSinceReset = false;
  }

  toggleCameraView() {
    if (this.camMovedSinceReset) {
      this.resetCamera(true, 'angle');
    } else {
      const next = this.camViewMode === 'angle' ? 'top' : 'angle';
      this.resetCamera(true, next);
    }
  }

  clampCameraTarget() {
    const t = this.controls.target;
    t.y = 1.8;
    const maxR = this.modeKey === '5-6' ? 68 : 54;
    const r = Math.hypot(t.x, t.z);
    if (r > maxR) {
      const s = maxR / r;
      const nx = t.x * s;
      const nz = t.z * s;
      this.camera.position.x += nx - t.x;
      this.camera.position.z += nz - t.z;
      t.x = nx;
      t.z = nz;
    }
    if (this.camera.position.y < 5.5) this.camera.position.y = 5.5;
  }

  markShadowDirty() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  startDropAnim({ mesh, targetY, startOffset = 3.1, delay = 0, duration = 0.40, onImpact = null }) {
    const baseScale = mesh.scale.clone();
    mesh.position.y = targetY + startOffset;
    if (delay > 0) {
      mesh.visible = false;
      mesh.scale.copy(baseScale).multiplyScalar(0.001);
    } else {
      mesh.visible = !(this.overviewMode && mesh.userData.overviewPiece);
      mesh.scale.copy(baseScale).multiplyScalar(0.08);
    }
    this.dropAnims.push({
      mesh,
      startY: targetY + startOffset,
      targetY,
      baseScale,
      delay,
      elapsed: 0,
      duration,
      onImpact,
    });
  }

  captureScalePreviewSnapshot(sampleState, badgeHostEl) {
    if (!this.assetsReady || !sampleState) return '';
    const prevCamPos = this.camera.position.clone();
    const prevCamTarget = this.controls.target.clone();
    const prevCamViewMode = this.camViewMode;
    const prevCamMoved = this.camMovedSinceReset;
    const prevCamLerp = this.camLerpAnim;
    const prevProg = this._programmaticCamMove;
    const prevBoardPos = this.boardGroup.position.clone();
    const prevBoardScale = this.boardGroup.scale.clone();
    const prevPieceVis = this.pieceGroup.visible;
    const prevGhostVis = this.ghostGroup.visible;
    const prevIndicatorVis = this.indicatorGroup.visible;
    const prevExitVis = this.exitGroup.visible;
    const prevCardRootVis = this.cardStage ? this.cardStage.rootGroup.visible : true;
    const prevHandVis = this.cardStage ? this.cardStage.handScene.visible : true;

    const prevTokenVis = [];
    for (const m of this.tokenMeshes.values()) {
      prevTokenVis.push([m, m.visible]);
      m.visible = true;
    }
    const prevQuestionVis = [];
    for (const m of this.questionMeshes.values()) {
      prevQuestionVis.push([m, m.visible]);
      m.visible = false;
    }

    if (badgeHostEl) badgeHostEl.innerHTML = '';
    const samplePieceGroup = new THREE.Group();
    const previewStage = new CardStage({
      scene: this.scene,
      camera: this.camera,
      assets: this.assets,
      modeKey: this.modeKey,
      badgeLayerEl: badgeHostEl || null,
    });
    previewStage.resize(window.innerWidth, window.innerHeight);
    previewStage.setActionBarRight(this.actionBarPos === 'right');
    previewStage.setLocalPlayerId(sampleState.playerOrder[0] || 'rot');
    previewStage.setActive(true);

    let dataUrl = '';
    try {
      this.camLerpAnim = null;
      this.boardGroup.position.set(0, 0, 0);
      this.boardGroup.scale.setScalar(1);
      this.pieceGroup.visible = false;
      this.ghostGroup.visible = false;
      this.indicatorGroup.visible = false;
      this.exitGroup.visible = false;
      if (this.cardStage) {
        this.cardStage.rootGroup.visible = false;
        this.cardStage.handScene.visible = false;
      }

      this.boardGroup.add(samplePieceGroup);
      const mode = this.getModeData();
      for (const [vid, s] of sampleState.settlements.entries()) {
        const vtx = mode.vertices[vid];
        if (!vtx) continue;
        const src = s.kind === 'city' ? this.assets.cities[s.variant] : this.assets.settlements[s.variant];
        const mesh = this.assets.clonePlayerPiece(src, s.playerId, false);
        mesh.position.set(vtx.x, vtx.y, vtx.z);
        mesh.rotation.y = this.getVertexOrientation(vid);
        samplePieceGroup.add(mesh);
      }
      for (const [eid, r] of sampleState.roads.entries()) {
        const edge = mode.edges[eid];
        if (!edge) continue;
        const mesh = this.assets.clonePlayerPiece(this.assets.road, r.playerId, false);
        mesh.position.set(edge.mx, edge.my, edge.mz);
        mesh.rotation.y = edge.yaw;
        samplePieceGroup.add(mesh);
      }

      previewStage.syncState(sampleState, sampleState.playerOrder[0] || 'rot');
      this.resetCamera(true, 'angle', 0, 0, previewStage);
      this.camera.updateMatrixWorld(true);
      previewStage.update(2.0, window.innerWidth, window.innerHeight);

      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.autoClear = false;
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.clearDepth();
      this.renderer.render(previewStage.handScene, previewStage.handCamera);
      dataUrl = this.renderer.domElement.toDataURL('image/png');
    } finally {
      this.boardGroup.remove(samplePieceGroup);
      this.scene.remove(previewStage.rootGroup);
      this.boardGroup.position.copy(prevBoardPos);
      this.boardGroup.scale.copy(prevBoardScale);
      this.pieceGroup.visible = prevPieceVis;
      this.ghostGroup.visible = prevGhostVis;
      this.indicatorGroup.visible = prevIndicatorVis;
      this.exitGroup.visible = prevExitVis;
      if (this.cardStage) {
        this.cardStage.rootGroup.visible = prevCardRootVis;
        this.cardStage.handScene.visible = prevHandVis;
      }
      for (const [m, v] of prevTokenVis) m.visible = v;
      for (const [m, v] of prevQuestionVis) m.visible = v;
      this._programmaticCamMove = true;
      this.camera.position.copy(prevCamPos);
      this.controls.target.copy(prevCamTarget);
      this.camViewMode = prevCamViewMode;
      this.camMovedSinceReset = prevCamMoved;
      this.camLerpAnim = prevCamLerp;
      this.controls.update();
      this._programmaticCamMove = prevProg;
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.autoClear = false;
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      if (this.cardStage && this.cardStage.active) {
        this.renderer.clearDepth();
        this.renderer.render(this.cardStage.handScene, this.cardStage.handCamera);
      }
    }
    return dataUrl;
  }

  setGameModeActive(active) {
    this.boardRevealAnim = null;
    this.boardGroup.position.set(0, 0, 0);
    this.boardGroup.scale.setScalar(1);
    const showSandbox = !active && Boolean(this.isSandboxMode);
    document.getElementById('hud-brand')?.classList.toggle('hidden', !showSandbox);
    // Floating station badges replace the old turn indicator banner
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('dice-panel')?.classList.toggle('hidden', !active);
    document.getElementById('hud-game-bottom')?.classList.toggle('hidden', !active);
    document.getElementById('btn-fullscreen')?.classList.toggle('hidden', !active);
    if (this.cardStage) this.cardStage.setActive(active);

    document.getElementById('sandbox-controls')?.classList.toggle('hidden', !showSandbox);
    document.getElementById('sandbox-players-panel')?.classList.toggle('hidden', !showSandbox);
    document.getElementById('hud-sandbox-bottom')?.classList.toggle('hidden', !showSandbox);

    if (!this.camMovedSinceReset) {
      this.resetCamera(true, this.camViewMode);
    }
  }

  setActivePlayerAndTool(playerId, tool) {
    this.activePlayerId = playerId;
    this.activeTool = tool;
    this.clearGhost();
    this.refreshBuildIndicators();
  }

  animatePlaceRoad(playerId, edgeId, animate = true) {
    const mode = this.getModeData();
    const edge = mode.edges[edgeId];
    if (!edge) return;
    const mesh = this.assets.clonePlayerPiece(this.assets.road, playerId, false);
    mesh.position.set(edge.mx, edge.my, edge.mz);
    mesh.rotation.y = edge.yaw;
    this.pieceGroup.add(mesh);
    this.placedEdgeMeshes.set(edgeId, mesh);
    this._refreshOverviewPieces();
    if (animate) {
      this.startDropAnim({
        mesh,
        targetY: edge.my,
        startOffset: 2.8,
        duration: 0.40,
        onImpact: () => {
          playBrickSnap(1.1);
          this.markShadowDirty();
        },
      });
    } else {
      this.markShadowDirty();
    }
  }

  animatePlaceSettlement(playerId, vertexId, variant, animate = true) {
    const mode = this.getModeData();
    const vtx = mode.vertices[vertexId];
    if (!vtx) return;
    const mesh = this.assets.clonePlayerPiece(this.assets.settlements[variant], playerId, false);
    mesh.position.set(vtx.x, vtx.y, vtx.z);
    mesh.rotation.y = this.getVertexOrientation(vertexId);
    this.pieceGroup.add(mesh);
    this.placedVertexMeshes.set(vertexId, mesh);
    this._refreshOverviewPieces();
    if (animate) {
      this.startDropAnim({
        mesh,
        targetY: vtx.y,
        startOffset: 3.1,
        duration: 0.42,
        onImpact: () => {
          playBrickSnap(0.95);
          this.markShadowDirty();
        },
      });
    } else {
      this.markShadowDirty();
    }
  }

  animateUpgradeCity(playerId, vertexId, cityVar, animate = true) {
    const mode = this.getModeData();
    const vtx = mode.vertices[vertexId];
    if (!vtx) return;
    const prevMesh = this.placedVertexMeshes.get(vertexId);
    if (prevMesh) {
      this.dropAnims = this.dropAnims.filter((a) => a.mesh !== prevMesh);
      this.pieceGroup.remove(prevMesh);
      if (animate) {
        this.startExitMeshAnim({ mesh: prevMesh, liftOffset: 1.5, duration: 0.34 });
      }
    }
    this.markShadowDirty();

    const mesh = this.assets.clonePlayerPiece(this.assets.cities[cityVar], playerId, false);
    mesh.position.set(vtx.x, vtx.y, vtx.z);
    mesh.rotation.y = this.getVertexOrientation(vertexId);
    this.pieceGroup.add(mesh);
    this.placedVertexMeshes.set(vertexId, mesh);
    this._refreshOverviewPieces();
    if (animate) {
      this.startDropAnim({
        mesh,
        targetY: vtx.y,
        startOffset: 3.4,
        delay: 0.12,
        duration: 0.44,
        onImpact: () => {
          playBrickSnap(0.75);
          this.markShadowDirty();
        },
      });
    } else {
      this.markShadowDirty();
    }
  }

  setTokensHidden(hidden) {
    if (this.boardConfig) this._rebuildMapLabels(hidden);
    for (const qm of this.questionMeshes.values()) {
      this.tokenGroup.remove(qm);
    }
    this.questionMeshes.clear();

    if (!this.boardConfig) return;
    for (const tile of this.boardConfig.tiles) {
      const tokMesh = this.tokenMeshes.get(tile.hexId);
      if (!tokMesh) continue;
      if (hidden) {
        tokMesh.visible = false;
        if (this.assets.questionToken) {
          const qm = this.assets.questionToken.clone(true);
          const pos = this.getTokenWorldPos(tile.hexId);
          qm.position.copy(pos);
          qm.rotation.y = -Math.PI / 2;
          this.tokenGroup.add(qm);
          this.questionMeshes.set(tile.hexId, qm);
        }
      } else {
        tokMesh.visible = tile.hexId !== this.boardConfig.robberHexId;
      }
    }
    this.markShadowDirty();
  }

  revealNumberTokensCascade(onComplete) {
    for (const qm of this.questionMeshes.values()) {
      this.tokenGroup.remove(qm);
    }
    this.questionMeshes.clear();

    if (!this.boardConfig) {
      if (onComplete) onComplete();
      return;
    }

    const mode = this.getModeData();
    const numbered = this.boardConfig.tiles
      .filter((t) => t.token !== null && t.hexId !== this.boardConfig.robberHexId && this.tokenMeshes.has(t.hexId))
      .slice()
      .sort((a, b) => {
        const ha = mode.hexes[a.hexId];
        const hb = mode.hexes[b.hexId];
        const da = Math.hypot(ha.x, ha.z);
        const db = Math.hypot(hb.x, hb.z);
        return Math.abs(da - db) > 0.5 ? da - db : Math.atan2(ha.z, ha.x) - Math.atan2(hb.z, hb.x);
      });

    if (numbered.length === 0) {
      if (onComplete) onComplete();
      return;
    }

    const stepDelay = Math.min(0.115, 1.95 / Math.max(1, numbered.length - 1));
    this._stopHexSoundLoop();
    this._hexSoundLoop = startLongBrickCascadeLoop(0.24);

    numbered.forEach((tile, idx) => {
      const tokMesh = this.tokenMeshes.get(tile.hexId);
      const basePos = this.getTokenWorldPos(tile.hexId);
      tokMesh.position.copy(basePos);
      tokMesh.visible = true;
      this.startDropAnim({
        mesh: tokMesh,
        targetY: basePos.y,
        startOffset: 3.6,
        delay: idx * stepDelay,
        duration: 0.42,
        onImpact: () => {
          if (idx === numbered.length - 1) {
            this._stopHexSoundLoop();
            this.markShadowDirty();
            if (onComplete) onComplete();
          }
        },
      });
    });
  }

  animateMoveRobber(hexId, animate = true) {
    this.placeRobberAtHex(hexId, animate);
  }

  clearPlacedPieces(animate = false) {
    this.clearGhost();
    this.dropAnims = [];
    if (animate) {
      let idx = 0;
      for (const m of this.placedVertexMeshes.values()) {
        this.pieceGroup.remove(m);
        this.startExitMeshAnim({
          mesh: m,
          liftOffset: 2.2,
          delay: Math.min(0.15, idx * 0.015),
          duration: 0.34,
        });
        idx++;
      }
      for (const m of this.placedEdgeMeshes.values()) {
        this.pieceGroup.remove(m);
        this.startExitMeshAnim({
          mesh: m,
          liftOffset: 2.0,
          delay: Math.min(0.15, idx * 0.012),
          duration: 0.32,
        });
        idx++;
      }
      if (idx > 0) playBrickSnap(1.12);
    } else {
      for (const m of this.placedVertexMeshes.values()) this.pieceGroup.remove(m);
      for (const m of this.placedEdgeMeshes.values()) this.pieceGroup.remove(m);
    }
    this.placedVertexMeshes.clear();
    this.placedEdgeMeshes.clear();
    this.boardState = createBoardState(this.assets.boardSlots.playerColors);
    this.renderInventory();
    this.refreshBuildIndicators();
    this.markShadowDirty();
  }

  shuffleIsland(withSound = true, opts = {}) {
    const {
      avoidAdjacentSameResource = this.avoidAdjacentSameResource,
      animateIntro = false,
      introStartDelay = 0,
      cascadeSound = true,
      hideTokens = false,
      onIntroComplete = null,
      boardConfig = null,
    } = opts;

    this.clearGhost();
    this._stopHexSoundLoop();
    this.hexIntroAnims = [];
    this.hexInstanceRecords.clear();
    this.hexGroup.clear();
    this.tokenGroup.clear();
    this.hexMeshes.clear();
    this.tokenMeshes.clear();
    this.questionMeshes.clear();

    const mode = this.getModeData();
    this.boardConfig = boardConfig
      ? {
          ...boardConfig,
          tiles: boardConfig.tiles.map((t) => ({ ...t })),
          robberHexId: boardConfig.robberHexId,
        }
      : generateShuffledBoard(this.modeKey, mode.hexes, { avoidAdjacentSameResource });

    // Group terrain hexes by resource into InstancedMeshes (~42 draw calls instead of ~210)
    const tilesByResource = new Map();
    for (const tile of this.boardConfig.tiles) {
      if (!tilesByResource.has(tile.resource)) tilesByResource.set(tile.resource, []);
      tilesByResource.get(tile.resource).push(tile);
      this.hexInstanceRecords.set(tile.hexId, []);

      if (tile.token !== null) {
        const tokTemplate = this.assets.tokens.get(tile.token);
        const tokMesh = tokTemplate.clone(true);
        const pos = this.getTokenWorldPos(tile.hexId);
        tokMesh.position.copy(pos);
        // Zahlenchip zeigt trotz 90°-Brettdrehung aufrecht zum Spieler
        tokMesh.rotation.y = -Math.PI / 2;
        if (tile.hexId === this.boardConfig.robberHexId) {
          tokMesh.visible = false;
        }
        this.tokenGroup.add(tokMesh);
        this.tokenMeshes.set(tile.hexId, tokMesh);
      }
    }

    const dummy = new THREE.Object3D();
    for (const [resource, tiles] of tilesByResource.entries()) {
      const hexTemplate = this.assets.hexes.get(resource);
      hexTemplate.updateMatrixWorld(true);
      hexTemplate.traverse((obj) => {
        if (!obj.isMesh) return;
        const im = new THREE.InstancedMesh(obj.geometry, obj.material, tiles.length);
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          const slot = mode.hexes[tile.hexId];
          dummy.position.set(slot.x, slot.y, slot.z);
          dummy.rotation.set(0, tile.rotationY, 0);
          dummy.scale.set(animateIntro ? 0 : 1, animateIntro ? 0 : 1, animateIntro ? 0 : 1);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
          this.hexInstanceRecords.get(tile.hexId).push({ im, idx: i, slot, rotationY: tile.rotationY });
        }
        im.instanceMatrix.needsUpdate = true;
        im.frustumCulled = false;
        im.castShadow = true;
        im.receiveShadow = true;
        this.hexGroup.add(im);
      });
    }

    if (!this.robberMesh) {
      this.robberMesh = this.assets.cloneRobber(false);
      this.robberMesh.rotation.y = -Math.PI / 2;
      this.pieceGroup.add(this.robberMesh);
    }
    this.placeRobberAtHex(this.boardConfig.robberHexId, false);
    if (this.robberMesh) {
      this.robberMesh.scale.set(1, 1, 1);
      this.robberMesh.visible = true;
    }
    this.setTokensHidden(hideTokens);
    this._rebuildMapLabels(hideTokens);
    this.setOverviewMode(Boolean(this.overviewMode));

    for (const tile of this.boardConfig.tiles) {
      const colMesh = this.hexCollidersByHex.get(tile.hexId);
      const slot = mode.hexes[tile.hexId];
      if (!colMesh || !slot) continue;
      const h = Math.max(4.6, this.getTokenWorldPos(tile.hexId).y - slot.y + 0.55);
      colMesh.scale.y = h;
      colMesh.position.y = slot.y + h * 0.5;
    }

    if (animateIntro) {
      const orderedTiles = this.boardConfig.tiles.slice().sort((a, b) => {
        const ha = mode.hexes[a.hexId];
        const hb = mode.hexes[b.hexId];
        const da = Math.hypot(ha.x, ha.z);
        const db = Math.hypot(hb.x, hb.z);
        return Math.abs(da - db) > 0.5 ? da - db : Math.atan2(ha.z, ha.x) - Math.atan2(hb.z, hb.x);
      });

      const stepDelay = Math.min(0.088, 1.65 / Math.max(1, orderedTiles.length - 1));
      if (cascadeSound && introStartDelay <= 0) {
        this._hexSoundLoop = startLongBrickCascadeLoop(0.08);
      }

      orderedTiles.forEach((tile, orderIdx) => {
        const slot = mode.hexes[tile.hexId];
        const records = this.hexInstanceRecords.get(tile.hexId) || [];
        let topMesh = null;
        if (tile.hexId === this.boardConfig.robberHexId) {
          topMesh = this.robberMesh;
        } else if (hideTokens) {
          topMesh = this.questionMeshes.get(tile.hexId) || null;
        } else {
          topMesh = this.tokenMeshes.get(tile.hexId) || null;
        }
        const baseTopY = topMesh ? topMesh.position.y : 0;
        const baseTopScale = topMesh ? topMesh.scale.clone() : null;
        const startY = slot.y + 4.4;
        const isFirst = orderIdx === 0 && introStartDelay <= 0;
        if (topMesh) {
          topMesh.visible = isFirst && !(this.overviewMode && topMesh.userData.overviewPiece);
          if (isFirst) {
            topMesh.position.y = baseTopY + (startY - slot.y);
            topMesh.scale.copy(baseTopScale).multiplyScalar(0.08);
          } else {
            topMesh.scale.copy(baseTopScale).multiplyScalar(0.001);
          }
        }
        if (isFirst) {
          for (const rec of records) {
            dummy.position.set(rec.slot.x, startY, rec.slot.z);
            dummy.rotation.set(0, rec.rotationY, 0);
            dummy.scale.set(0.08, 0.08, 0.08);
            dummy.updateMatrix();
            rec.im.setMatrixAt(rec.idx, dummy.matrix);
            rec.im.instanceMatrix.needsUpdate = true;
          }
        }
        this.hexIntroAnims.push({
          hexId: tile.hexId,
          records,
          topMesh,
          baseTopY,
          baseTopScale,
          targetY: slot.y,
          startY,
          delay: introStartDelay + orderIdx * stepDelay,
          elapsed: 0,
          duration: 0.54,
          active: isFirst,
          onActivate:
            !isFirst && orderIdx === 0 && cascadeSound
              ? () => {
                  this._stopHexSoundLoop();
                  this._hexSoundLoop = startLongBrickCascadeLoop(0);
                }
              : null,
          onLand: () => {
            if (orderIdx === orderedTiles.length - 1) {
              this._stopHexSoundLoop();
              this.markShadowDirty();
              if (onIntroComplete) onIntroComplete();
            }
          },
        });
      });
    } else {
      this.markShadowDirty();
      if (onIntroComplete) onIntroComplete();
    }

    if (withSound) {
      if (!animateIntro) playShuffleCascade();
      this.setStatus(
        `Insel neu gemischt (${this.modeKey === '5-6' ? '30 Felder' : '19 Felder'}).`
      );
    }
  }

  placeRobberAtHex(hexId, animate = true) {
    const prevHexId = this.boardConfig.robberHexId;
    if (prevHexId !== null && prevHexId !== hexId) {
      const prevTok = this.tokenMeshes.get(prevHexId);
      if (prevTok) {
        if (animate) {
          this.startDropAnim({
            mesh: prevTok,
            targetY: this.getTokenWorldPos(prevHexId).y,
            startOffset: 0,
            delay: 0.14,
            duration: 0.26,
          });
        } else {
          prevTok.scale.set(1, 1, 1);
          prevTok.visible = true;
        }
      }
    }

    this.boardConfig.robberHexId = hexId;
    // Swap out number token on the target hex and place robber directly on that stud
    const nextTok = this.tokenMeshes.get(hexId);
    if (nextTok) {
      this.dropAnims = this.dropAnims.filter((a) => a.mesh !== nextTok);
      nextTok.visible = false;
    }

    this.boardConfig.robberHexId = hexId;
    this._rebuildMapLabels(Boolean(this.gameController?.state && !this.gameController.state.tokensRevealed));
    this._refreshOverviewPieces();
    const targetPos = this.getTokenWorldPos(hexId);
    if (animate) {
      const dx = targetPos.x - this.robberMesh.position.x;
      const dz = targetPos.z - this.robberMesh.position.z;
      const tiltAxis = new THREE.Vector3(dz, 0, -dx);
      const hasTravel = tiltAxis.lengthSq() > 1e-6;
      if (hasTravel) tiltAxis.normalize();
      playBrickSnap(1.16);
      this.robberAnim = {
        start: this.robberMesh.position.clone(),
        end: targetPos.clone(),
        elapsed: 0,
        duration: 0.68,
        baseYaw: -Math.PI / 2,
        tiltAxis,
        hasTravel,
      };
    } else {
      this.robberMesh.position.copy(targetPos);
      this.robberMesh.rotation.set(0, -Math.PI / 2, 0);
      this.robberMesh.scale.set(1, 1, 1);
      this.robberAnim = null;
      this.markShadowDirty();
    }
  }

  rebuildColliders() {
    this.colliderGroup.clear();
    this.edgeColliders = [];
    this.vertexColliders = [];
    this.hexColliders = [];
    this.hexCollidersByHex = new Map();

    const mode = this.getModeData();
    const invisMat = new THREE.MeshBasicMaterial({ visible: false });

    const edgeGeo = new THREE.BoxGeometry(1.45, 1.3, 3.8);
    for (const edge of mode.edges) {
      const m = new THREE.Mesh(edgeGeo, invisMat);
      m.position.set(edge.mx, edge.my + 0.3, edge.mz);
      m.rotation.y = edge.yaw;
      m.userData = { kind: 'edge', id: edge.id };
      this.colliderGroup.add(m);
      this.edgeColliders.push(m);
    }

    const vtxGeo = new THREE.CylinderGeometry(1.15, 1.15, 1.8, 12);
    for (const vtx of mode.vertices) {
      const m = new THREE.Mesh(vtxGeo, invisMat);
      m.position.set(vtx.x, vtx.y + 0.4, vtx.z);
      m.userData = { kind: 'vertex', id: vtx.id };
      this.colliderGroup.add(m);
      this.vertexColliders.push(m);
    }

    const hexGeo = new THREE.CylinderGeometry(5.15, 5.15, 1.0, 6);
    hexGeo.rotateY(Math.PI / 6);
    for (const hex of mode.hexes) {
      const m = new THREE.Mesh(hexGeo, invisMat);
      m.position.set(hex.x, hex.y + 2.8, hex.z);
      m.scale.y = 5.6;
      m.userData = { kind: 'hex', id: hex.id };
      this.colliderGroup.add(m);
      this.hexColliders.push(m);
      this.hexCollidersByHex.set(hex.id, m);
    }
  }

  refreshBuildIndicators() {
    this.indicatorGroup.clear();
    this.indicatorMeshes = [];

    if (this.activeTool === 'inspect' || !this.boardConfig) return;

    const isGame = this.gameHooks && this.gameHooks.isGameActive();
    if (isGame && !this.gameHooks.isHumanInteractable()) return;

    const mode = this.getModeData();
    const pid = isGame ? this.gameHooks.getActiveBuildPlayerId() : this.activePlayerId;
    const boardState = isGame ? this.gameHooks.getBoardState() : this.boardState;
    const validIds = isGame ? new Set(this.gameHooks.getValidTargets(this.activeTool)) : null;
    const playerColor = new THREE.Color(this.assets.boardSlots.playerColors[pid].hex);

    if (this.activeTool === 'road') {
      const geo = new THREE.BoxGeometry(0.92, 0.08, 2.85);
      for (const edge of mode.edges) {
        if (isGame) {
          if (!validIds.has(edge.id)) continue;
        } else {
          const res = canPlaceRoad(boardState, mode, pid, edge.id, this.enforceRules);
          if (!res.ok) continue;
        }
        const mat = new THREE.MeshBasicMaterial({
          color: playerColor,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(edge.mx, edge.my + 0.24, edge.mz);
        mesh.rotation.y = edge.yaw;
        mesh.renderOrder = 5;
        this.indicatorGroup.add(mesh);
        this.indicatorMeshes.push(mesh);
      }
    } else if (this.activeTool === 'settlement') {
      const geo = new THREE.RingGeometry(0.75, 1.05, 24);
      geo.rotateX(-Math.PI / 2);
      for (const vtx of mode.vertices) {
        if (isGame) {
          if (!validIds.has(vtx.id)) continue;
        } else {
          const res = canPlaceSettlement(boardState, mode, pid, vtx.id, this.enforceRules);
          if (!res.ok) continue;
        }
        const mat = new THREE.MeshBasicMaterial({
          color: playerColor,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(vtx.x, vtx.y + 0.05, vtx.z);
        mesh.renderOrder = 5;
        this.indicatorGroup.add(mesh);
        this.indicatorMeshes.push(mesh);
      }
    } else if (this.activeTool === 'city') {
      const geo = new THREE.RingGeometry(1.05, 1.4, 24);
      geo.rotateX(-Math.PI / 2);
      for (const [vid, occ] of boardState.settlements.entries()) {
        if (occ.playerId !== pid || occ.kind !== 'settlement') continue;
        if (isGame) {
          if (!validIds.has(vid)) continue;
        } else {
          const canUp = canUpgradeCity(boardState, pid, vid);
          if (!canUp.ok) continue;
        }
        const vtx = mode.vertices[vid];
        const mat = new THREE.MeshBasicMaterial({
          color: '#fbbf24',
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(vtx.x, vtx.y + 0.06, vtx.z);
        mesh.renderOrder = 5;
        this.indicatorGroup.add(mesh);
        this.indicatorMeshes.push(mesh);
      }
    } else if (this.activeTool === 'robber') {
      const geo = new THREE.RingGeometry(1.18, 1.62, 28);
      geo.rotateX(-Math.PI / 2);
      for (const hex of mode.hexes) {
        if (isGame ? !validIds.has(hex.id) : hex.id === this.boardConfig.robberHexId) continue;
        const pos = this.getTokenWorldPos(hex.id);
        const mat = new THREE.MeshBasicMaterial({
          color: '#fbbf24',
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(pos.x, pos.y + 0.45, pos.z);
        mesh.renderOrder = 7;
        this.indicatorGroup.add(mesh);
        this.indicatorMeshes.push(mesh);
      }
    }
  }

  getVertexOrientation(vertexId) {
    const mode = this.getModeData();
    const vtx = mode.vertices[vertexId];
    if (vtx.hexIds.length > 0) {
      const h = mode.hexes[vtx.hexIds[0]];
      return Math.atan2(h.x - vtx.x, h.z - vtx.z);
    }
    return 0;
  }

  clearGhost() {
    if (this.currentGhost) {
      this.ghostGroup.remove(this.currentGhost);
      this.currentGhost = null;
    }
    if (this.blockedHoverMesh) {
      this.ghostGroup.remove(this.blockedHoverMesh);
      this.blockedHoverMesh = null;
    }
    if (this.hiddenForHover) {
      this.hiddenForHover.visible = true;
      this.hiddenForHover = null;
    }
    if (this.gameHooks && this.gameHooks.setHoverHint) {
      this.gameHooks.setHoverHint('');
    }
    this.hoveredTarget = null;
  }

  updateHover(clientX, clientY) {
    if (this.cardStage && this.cardStage.active) {
      const cardHit = this.cardStage.handlePointerMove(clientX, clientY, this.renderer.domElement);
      this.renderer.domElement.style.cursor = cardHit ? 'pointer' : '';
      if (cardHit) {
        if (cardHit.clickKind === 'award' && cardHit.awardType) {
          this._showAwardTooltip(clientX, clientY, cardHit.awardType);
        } else if (this.resourceTooltip) {
          this.resourceTooltip.hidden = true;
        }
        this.clearGhost();
        return;
      }
    } else if (this.renderer) {
      this.renderer.domElement.style.cursor = '';
    }

    if (!this.boardConfig || !this.assets.boardSlots) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const mode = this.getModeData();
    this._showResourceTooltip(clientX, clientY);

    if (this.activeTool === 'inspect') {
      this.clearGhost();
      return;
    }

    let targets = [];
    if (this.activeTool === 'road') targets = this.edgeColliders;
    else if (this.activeTool === 'settlement' || this.activeTool === 'city') targets = this.vertexColliders;
    else if (this.activeTool === 'robber') targets = this.hexColliders;

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) {
      this.clearGhost();
      return;
    }

    const { kind, id } = hits[0].object.userData;
    if (this.hoveredTarget && this.hoveredTarget.kind === kind && this.hoveredTarget.id === id) {
      return;
    }

    this.clearGhost();
    this.hoveredTarget = { kind, id };

    const isGame = this.gameHooks && this.gameHooks.isGameActive();
    const activePid = isGame ? this.gameHooks.getActiveBuildPlayerId() : this.activePlayerId;
    const stateObj = isGame ? this.gameHooks.getBoardState() : this.boardState;

    if (this.activeTool === 'road') {
      const edge = mode.edges[id];
      const check = isGame
        ? this.gameHooks.validateHover('road', id)
        : canPlaceRoad(stateObj, mode, activePid, id, this.enforceRules);
      if (!check.ok) return;
      const ghost = this.assets.clonePlayerPiece(this.assets.road, activePid, true);
      this.ghostBaseY = edge.my;
      ghost.position.set(edge.mx, edge.my + 0.95, edge.mz);
      ghost.rotation.y = edge.yaw;
      this.ghostGroup.add(ghost);
      this.currentGhost = ghost;
    } else if (this.activeTool === 'settlement') {
      const vtx = mode.vertices[id];
      const check = isGame
        ? this.gameHooks.validateHover('settlement', id)
        : canPlaceSettlement(stateObj, mode, activePid, id, this.enforceRules);
      if (!check.ok) return;
      const nextVariant = stateObj.players[activePid].availableSettlementVariants[0];
      const ghost = this.assets.clonePlayerPiece(this.assets.settlements[nextVariant], activePid, true);
      this.ghostBaseY = vtx.y;
      ghost.position.set(vtx.x, vtx.y + 0.95, vtx.z);
      ghost.rotation.y = this.getVertexOrientation(id);
      this.ghostGroup.add(ghost);
      this.currentGhost = ghost;
    } else if (this.activeTool === 'city') {
      const vtx = mode.vertices[id];
      const check = isGame
        ? this.gameHooks.validateHover('city', id)
        : canUpgradeCity(stateObj, activePid, id);
      if (!check.ok) return;
      const nextCityVar = stateObj.players[activePid].availableCityVariants[0];
      const ghost = this.assets.clonePlayerPiece(this.assets.cities[nextCityVar], activePid, true);
      this.ghostBaseY = vtx.y + 1.55;
      ghost.position.set(vtx.x, this.ghostBaseY + 0.95, vtx.z);
      ghost.rotation.y = this.getVertexOrientation(id);
      this.ghostGroup.add(ghost);
      this.currentGhost = ghost;
    } else if (this.activeTool === 'robber') {
      const check = isGame
        ? this.gameHooks.validateHover('robber', id)
        : { ok: id !== this.boardConfig.robberHexId };
      if (!check.ok) {
        if (check.protectedByFriendly) {
          const pos = this.getTokenWorldPos(id);
          const geo = new THREE.RingGeometry(1.18, 1.62, 28);
          geo.rotateX(-Math.PI / 2);
          const mat = new THREE.MeshBasicMaterial({
            color: '#ef4444',
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const blocked = new THREE.Mesh(geo, mat);
          blocked.position.set(pos.x, pos.y + 0.46, pos.z);
          blocked.renderOrder = 8;
          this.ghostGroup.add(blocked);
          this.blockedHoverMesh = blocked;
          if (this.gameHooks && this.gameHooks.setHoverHint) {
            this.gameHooks.setHoverHint(check.reason || t('hoverFriendlyRobber'));
          }
        }
        return;
      }
      const tok = this.tokenMeshes.get(id);
      if (tok) {
        tok.visible = false;
        this.hiddenForHover = tok;
      }
      const ghost = this.assets.cloneRobber(true);
      const pos = this.getTokenWorldPos(id);
      this.ghostBaseY = pos.y;
      ghost.position.set(pos.x, pos.y + 0.95, pos.z);
      ghost.rotation.y = -Math.PI / 2;
      this.ghostGroup.add(ghost);
      this.currentGhost = ghost;
    }
  }

  _keyboardTargets() {
    if (!this.boardConfig || !this.assetsReady) return [];
    const tool = this.activeTool, mode = this.getModeData(), game = this.gameHooks?.isGameActive();
    const kind = tool === 'road' ? 'edge' : ['settlement', 'city'].includes(tool) ? 'vertex' : 'hex';
    const slots = kind === 'edge' ? mode.edges : kind === 'vertex' ? mode.vertices : mode.hexes;
    return slots.filter(slot => {
      if (tool === 'inspect') return true;
      if (game) return this.gameHooks.validateHover(tool, slot.id).ok;
      if (!this.isSandboxMode) return false;
      if (tool === 'road') return canPlaceRoad(this.boardState, mode, this.activePlayerId, slot.id, this.enforceRules).ok;
      if (tool === 'settlement') return canPlaceSettlement(this.boardState, mode, this.activePlayerId, slot.id, this.enforceRules).ok;
      if (tool === 'city') return canUpgradeCity(this.boardState, this.activePlayerId, slot.id).ok;
      return slot.id !== this.boardConfig.robberHexId;
    }).map(slot => {
      const world = kind === 'edge' ? new THREE.Vector3(slot.mx, slot.my, slot.mz)
        : kind === 'hex' ? this.getTokenWorldPos(slot.id) : new THREE.Vector3(slot.x, slot.y, slot.z);
      const screen = this.boardGroup.localToWorld(world.clone()).project(this.camera);
      return { id: slot.id, kind, world, x: screen.x, y: -screen.y };
    });
  }

  _showKeyboardTarget(target) {
    for (const mesh of [...this.keyboardFocusGroup.children]) {
      mesh.geometry.dispose(); mesh.material.dispose(); this.keyboardFocusGroup.remove(mesh);
    }
    this.keyboardTarget = target ? { id: target.id, tool: this.activeTool } : null;
    if (!target) return;
    const geometry = new THREE.RingGeometry(1.35, 1.75, 32); geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: '#ffdd00', side: THREE.DoubleSide, depthTest: false }));
    mesh.position.copy(target.world); mesh.position.y += .6; mesh.renderOrder = 20; this.keyboardFocusGroup.add(mesh);
    const tile = target.kind === 'hex' && this.boardConfig.tiles.find(tile => tile.hexId === target.id);
    const name = tile ? tRes(tile.resource).label : t(`sb${this.activeTool === 'road' ? 'Road' : this.activeTool === 'city' ? 'City' : 'Settle'}`);
    const visibleNumber = this.isSandboxMode || !this.gameController?.state?.hideTokensInFounding || this.gameController?.state?.tokensRevealed;
    const message = `${name}${tile?.token && visibleNumber ? ` ${tile.token}` : ''} · ${target.id + 1}. ${this.activeTool === 'inspect' ? t('boardInspectKeys') : t('boardPlaceKeys')}`;
    this.keyboardStatus.textContent = message;
  }

  _setBoardKeyboardInput(active) {
    this._boardKeyboardInput = active;
    if (!this.keyboardStatus) return;
    const visible = active && document.activeElement === this.renderer.domElement;
    this.keyboardStatus.classList.toggle('hidden', !visible);
    if (!visible) this._showKeyboardTarget(null);
    else if (!this.keyboardTarget || this.keyboardTarget.tool !== this.activeTool) {
      this._showKeyboardTarget(nextBoardTarget(this._keyboardTargets(), null, 'Home'));
    }
  }

  focusKeyboardBoard() {
    this._boardKeyboardInput = true;
    this.renderer.domElement.focus({ preventScroll: true });
    this._setBoardKeyboardInput(true);
    this._showKeyboardTarget(nextBoardTarget(this._keyboardTargets(), null, 'Home'));
  }

  handleBoardClick(clientX, clientY) {
    if (this.cardStage && this.cardStage.active) {
      if (this.cardStage.handleClick(clientX, clientY, this.renderer.domElement)) {
        return;
      }
    }
    if (this.activeTool === 'inspect') return;
    this.updateHover(clientX, clientY);
    if (!this.hoveredTarget) return;

    const { id } = this.hoveredTarget;
    this.activateBoardTarget(id);
  }

  activateBoardTarget(id) {
    if (this.gameHooks && this.gameHooks.isGameActive()) {
      this.gameHooks.onClickTarget(this.activeTool, id);
      return;
    }

    const mode = this.getModeData();

    if (this.activeTool === 'road') {
      const check = canPlaceRoad(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return;
      }
      placeRoad(this.boardState, this.activePlayerId, id);
      this.animatePlaceRoad(this.activePlayerId, id, true);
      this.setStatus(t('sbPlacedRoad', { name: tColor(this.activePlayerId) }));
      this.gameController?.onSandboxPiecePlaced?.('road', this.activePlayerId, id);
    } else if (this.activeTool === 'settlement') {
      const check = canPlaceSettlement(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return;
      }
      const variant = placeSettlement(this.boardState, this.activePlayerId, id);
      this.animatePlaceSettlement(this.activePlayerId, id, variant, true);
      this.setStatus(
        t('sbPlacedSettle', { variant: variant + 1, name: tColor(this.activePlayerId) })
      );
    } else if (this.activeTool === 'city') {
      const check = canUpgradeCity(this.boardState, this.activePlayerId, id);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return;
      }
      this.clearGhost();
      const cityVar = upgradeToCity(this.boardState, this.activePlayerId, id);
      this.animateUpgradeCity(this.activePlayerId, id, cityVar, true);
      this.setStatus(t('sbUpgradedCity', { variant: cityVar + 1 }));
    } else if (this.activeTool === 'robber') {
      if (id === this.boardConfig.robberHexId) return;
      this.clearGhost();
      this.placeRobberAtHex(id, true);
      const tile = this.boardConfig.tiles[id];
      const resLabel = tRes(tile.resource).label || RESOURCE_LABELS[tile.resource];
      const tokenPart = tile.token ? t('sbMovedRobberToken', { token: tile.token }) : '';
      this.setStatus(t('sbMovedRobber', { res: resLabel, tokenPart }));
      this.gameController?.onSandboxPiecePlaced?.('robber', this.activePlayerId, id);
    }

    this.clearGhost();
    this.renderInventory();
    this.refreshBuildIndicators();
  }

  renderPlayerPalette() {
    const container = document.getElementById('player-list');
    container.innerHTML = '';
    for (const [pid, info] of Object.entries(this.assets.boardSlots.playerColors)) {
      const btn = document.createElement('button');
      btn.className = `player-chip${pid === this.activePlayerId ? ' active' : ''}`;
      btn.innerHTML = `<span class="swatch" style="background:${info.hex}"></span><span>${tColor(pid)}</span>`;
      btn.addEventListener('click', () => {
        this.activePlayerId = pid;
        document.querySelectorAll('.player-chip').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        this.clearGhost();
        this.renderInventory();
        this.refreshBuildIndicators();
      });
      container.appendChild(btn);
    }
  }

  renderInventory() {
    this._refreshOverviewPieces();
    const el = document.getElementById('inventory-card');
    if (!this.boardState) return;
    const p = this.boardState.players[this.activePlayerId];

    const sPips = [0, 1, 2, 3, 4]
      .map((i) => {
        const avail = p.availableSettlementVariants.includes(i);
        return `<span class="pip${avail ? '' : ' used'}">S${i + 1}</span>`;
      })
      .join('');

    const cPips = [0, 1, 2, 3]
      .map((i) => {
        const avail = p.availableCityVariants.includes(i);
        return `<span class="pip${avail ? '' : ' used'}">C${i + 1}</span>`;
      })
      .join('');

    el.innerHTML = `
      <div class="inv-row">
        <span>${t('sbInvRoads')}</span>
        <strong>${p.availableRoads} / ${PIECE_LIMITS.roads}</strong>
      </div>
      <div class="inv-row">
        <span>${t('sbInvSettles')}</span>
        <div class="inv-pips">${sPips}</div>
      </div>
      <div class="inv-row">
        <span>${t('sbInvCities')}</span>
        <div class="inv-pips">${cPips}</div>
      </div>
    `;
  }

  setStatus(msg) {
    const el = document.getElementById('status-toast');
    if (el) el.textContent = msg;
  }

  _syncViewportSize() {
    const w = Math.max(1, this.container?.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container?.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.cardStage) this.cardStage.resize(w, h);
    this.gameController?._syncExpandedDiceScale?.();
    if (!this.camMovedSinceReset) {
      this.resetCamera(true, this.camViewMode);
    }
  }

  bindUI() {
    const scheduleViewportSync = () => {
      this._syncViewportSize();
      requestAnimationFrame(() => this._syncViewportSize());
      clearTimeout(this._fsResizeTimer);
      this._fsResizeTimer = setTimeout(() => this._syncViewportSize(), 180);
    };

    window.addEventListener('resize', () => this._syncViewportSize());
    window.addEventListener('orientationchange', scheduleViewportSync);
    window.visualViewport?.addEventListener('resize', () => this._syncViewportSize());
    document.addEventListener('fullscreenchange', scheduleViewportSync);
    document.addEventListener('webkitfullscreenchange', scheduleViewportSync);
    if (typeof ResizeObserver !== 'undefined' && this.container) {
      this._sceneResizeObserver = new ResizeObserver(() => this._syncViewportSize());
      this._sceneResizeObserver.observe(this.container);
    }

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mode !== this.modeKey) {
          this.switchBoardMode(btn.dataset.mode, false, { animateTransition: true });
        }
      });
    });

    document.getElementById('btn-shuffle').addEventListener('click', () => {
      const exitDur = this._captureBoardExitAnims(false);
      this.shuffleIsland(true, {
        animateIntro: true,
        introStartDelay: exitDur > 0 ? exitDur + 0.08 : 0,
        cascadeSound: true,
      });
      this.refreshBuildIndicators();
    });

    document.getElementById('btn-clear').addEventListener('click', () => {
      this.clearPlacedPieces(true);
      this.setStatus(t('sbCleared'));
    });

    document.getElementById('btn-reset-cam').addEventListener('click', () => {
      this.toggleCameraView();
    });

    document.getElementById('chk-rules').addEventListener('change', (e) => {
      this.enforceRules = e.target.checked;
      this.clearGhost();
      this.refreshBuildIndicators();
      this.setStatus(this.enforceRules ? t('sbRulesOn') : t('sbRulesOff'));
    });

    document.querySelectorAll('.tool-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTool = btn.dataset.tool;
        document.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.clearGhost();
        this.refreshBuildIndicators();
      });
    });

    const canvas = this.renderer.domElement;
    canvas.tabIndex = 0; canvas.setAttribute('role', 'group'); canvas.setAttribute('aria-label', t('boardKeyboardLabel'));
    this.keyboardStatus = document.createElement('p'); this.keyboardStatus.className = 'board-keyboard-status hidden';
    this.keyboardStatus.setAttribute('role', 'status'); document.body.appendChild(this.keyboardStatus);
    // Pointer focus (including OrbitControls dragging) is not keyboard navigation.
    window.addEventListener('keydown', event => { if (event.key === 'Tab') this._boardKeyboardInput = true; }, true);
    for (const type of ['pointerdown', 'pointermove']) window.addEventListener(type, () => this._setBoardKeyboardInput(false), { capture: true, passive: true });
    canvas.addEventListener('focus', () => this._setBoardKeyboardInput(Boolean(this._boardKeyboardInput)));
    canvas.addEventListener('blur', () => this._setBoardKeyboardInput(false));
    canvas.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('.modal-backdrop:not(.hidden)')) return;
      if (this.isSandboxMode && ['0', '1', '2', '3', '4'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        document.querySelector(`[data-tool="${['inspect', 'road', 'settlement', 'city', 'robber'][Number(event.key)]}"]`)?.click(); this.focusKeyboardBoard(); return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { this._setBoardKeyboardInput(false); canvas.blur(); return; }
      const hadKeyboardTarget = this._boardKeyboardInput && this.keyboardTarget?.tool === this.activeTool;
      this._setBoardKeyboardInput(true);
      const targets = this._keyboardTargets();
      // First Enter after mouse use reveals the target; it must not place an unseen piece.
      if (event.key === 'Enter' && !hadKeyboardTarget) return;
      const currentId = this.keyboardTarget?.tool === this.activeTool ? this.keyboardTarget.id : null;
      if (event.key === 'Enter') {
        const target = targets.find(target => target.id === currentId);
        if (target && this.activeTool !== 'inspect') this.activateBoardTarget(target.id);
        this._showKeyboardTarget(nextBoardTarget(this._keyboardTargets(), currentId, 'ArrowRight'));
      } else this._showKeyboardTarget(nextBoardTarget(targets, currentId, event.key));
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pendingPointer = null;
    });
    window.addEventListener('pointermove', (e) => {
      if (e.target !== canvas) {
        if (this.cardStage && this.cardStage.active) {
          this.cardStage.clearHover();
        }
        canvas.style.cursor = '';
        this.pendingPointer = null;
        if (this.resourceTooltip) this.resourceTooltip.hidden = true;
        return;
      }
      if (this.pointerDownPos) return; // Skip raycasting while orbiting camera
      if (this.cardStage && this.cardStage.active) {
        const hit = this.cardStage.handlePointerMove(e.clientX, e.clientY, canvas);
        canvas.style.cursor = hit ? 'pointer' : '';
      }
      this.pendingPointer = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!this.pointerDownPos) return;
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (dist < 6) {
        this.handleBoardClick(e.clientX, e.clientY);
      }
    });
    canvas.addEventListener('pointerleave', () => {
      this.pendingPointer = null;
      if (this.cardStage) this.cardStage.clearHover();
      if (this.resourceTooltip) this.resourceTooltip.hidden = true;
      this.clearGhost();
    });
  }

  _stepLayoutMorph(dt) {
    const m = this.layoutMorphAnim;
    if (!m) return;
    if (m.delay > 0) {
      m.delay -= dt;
      return;
    }
    m.elapsed += dt;
    const p = Math.min(1, m.elapsed / m.duration);
    const touched = new Set();
    const pos = this._morphDummyPos;
    const quat = this._morphDummyQuat;
    const scale = this._morphDummyScale;
    const mat = this._morphDummyMat;
    const smooth = (edge0, edge1, x) => {
      const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    for (const d of m.departing) {
      if (d.done) continue;
      const { item, t0, dur, liftH } = d;
      const u = THREE.MathUtils.clamp((p - t0) / dur, 0, 1);
      if (u <= 0) continue;
      if (u >= 1) {
        d.done = true;
        item.im.setMatrixAt(item.idx, this._morphZeroMat);
        touched.add(item.im);
        continue;
      }
      const easeOut = 1 - (1 - u) * (1 - u);
      const shrink = u < 0.45 ? 1 : Math.max(0, 1 - (u - 0.45) / 0.55);
      pos.copy(item.pos);
      pos.y += liftH * easeOut;
      scale.copy(item.scale).multiplyScalar(shrink);
      mat.compose(pos, item.quat, scale);
      item.im.setMatrixAt(item.idx, mat);
      touched.add(item.im);
    }

    for (const s of m.sliding) {
      if (s.done) continue;
      const { start, end, t0, dur } = s;
      const u = THREE.MathUtils.clamp((p - t0) / dur, 0, 1);
      if (u <= 0) continue;
      if (u >= 1) {
        s.done = true;
        end.im.setMatrixAt(end.idx, end.im.userData.baseMatrices[end.idx]);
        touched.add(end.im);
        continue;
      }
      const hx = smooth(0.06, 0.90, u);
      pos.lerpVectors(start.pos, end.pos, hx);
      quat.slerpQuaternions(start.quat, end.quat, hx);
      let lift = 0;
      if (u < 0.20) {
        lift = 1.65 * Math.sin((u / 0.20) * Math.PI * 0.5);
      } else if (u < 0.80) {
        lift = 1.65;
      } else {
        const down = (u - 0.80) / 0.20;
        lift = 1.65 * (1 - down * down * down);
      }
      pos.y += lift;
      mat.compose(pos, quat, end.scale);
      end.im.setMatrixAt(end.idx, mat);
      touched.add(end.im);
    }

    for (const a of m.arriving) {
      if (a.done) continue;
      const { item, t0, dur, dropH } = a;
      const u = THREE.MathUtils.clamp((p - t0) / dur, 0, 1);
      if (u <= 0) continue;
      if (u >= 1) {
        a.done = true;
        item.im.setMatrixAt(item.idx, item.im.userData.baseMatrices[item.idx]);
        touched.add(item.im);
        continue;
      }
      const easeIn = u * u * u;
      const visScale = u < 0.16 ? u / 0.16 : 1;
      pos.copy(item.pos);
      pos.y += dropH * (1 - easeIn);
      scale.copy(item.scale).multiplyScalar(visScale);
      mat.compose(pos, item.quat, scale);
      item.im.setMatrixAt(item.idx, mat);
      touched.add(item.im);
    }

    for (const im of touched) {
      im.instanceMatrix.needsUpdate = true;
    }

    if (p >= 1) {
      this._finishLayoutMorph();
    }
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    if (this.pendingPointer && !this.pointerDownPos) {
      const { x, y } = this.pendingPointer;
      this.pendingPointer = null;
      this.updateHover(x, y);
    }

    if (this.camLerpAnim) {
      const ca = this.camLerpAnim;
      if (ca.delay > 0) {
        ca.delay -= dt;
        this.controls.update();
      } else {
        ca.elapsed += dt;
        const t = Math.min(1, ca.elapsed / ca.duration);
        const ease = easeInOutCubic(t);
        this._programmaticCamMove = true;
        this.camera.position.lerpVectors(ca.startPos, ca.endPos, ease);
        this.controls.target.lerpVectors(ca.startTarget, ca.endTarget, ease);
        if (t >= 1) {
          this.camera.position.copy(ca.endPos);
          this.controls.target.copy(ca.endTarget);
          this.camLerpAnim = null;
        }
        this.controls.update();
        this._programmaticCamMove = false;
      }
    } else {
      this.controls.update();
    }
    this.clampCameraTarget();
    if (this.env) this.env.update(dt);
    if (this.boardRevealAnim) {
      const br = this.boardRevealAnim;
      if (br.skipFirstDelta) {
        br.skipFirstDelta = false;
      } else {
        br.elapsed += dt;
      }
      const t = Math.min(1, br.elapsed / br.duration);
      const ease = easeOutCubic(t);
      const s = br.startScale + (br.endScale - br.startScale) * ease;
      this.boardGroup.scale.setScalar(s);
      if (br.startPos && br.endPos) {
        this.boardGroup.position.lerpVectors(br.startPos, br.endPos, ease);
      }
      if (t >= 1) {
        this.boardGroup.scale.setScalar(1);
        this.boardGroup.position.set(0, 0, 0);
        this.boardRevealAnim = null;
      }
    }
    if (this.layoutMorphAnim) this._stepLayoutMorph(dt);

    // Smooth upward fade/shrink animations for departing terrain hexes
    if (this.hexExitAnims.length > 0) {
      const touchedIm = new Set();
      for (let i = this.hexExitAnims.length - 1; i >= 0; i--) {
        const anim = this.hexExitAnims[i];
        if (!anim.active) {
          anim.delay -= dt;
          if (anim.delay <= 0) {
            anim.active = true;
          } else {
            continue;
          }
        }
        anim.elapsed += dt;
        const t = Math.min(1, anim.elapsed / anim.duration);
        const easeY = easeInOutCubic(t);
        const visScale = t >= 1 ? 0 : easeFadeOutScale(t);
        const curY = THREE.MathUtils.lerp(anim.startY, anim.targetY, easeY);
        for (const rec of anim.records) {
          if (t >= 1) {
            rec.im.setMatrixAt(rec.idx, this._morphZeroMat);
          } else {
            this._introDummy.position.set(rec.slot.x, curY, rec.slot.z);
            this._introDummy.rotation.set(0, rec.rotationY, 0);
            this._introDummy.scale.set(visScale, visScale, visScale);
            this._introDummy.updateMatrix();
            rec.im.setMatrixAt(rec.idx, this._introDummy.matrix);
          }
          touchedIm.add(rec.im);
        }
        if (anim.topMesh) {
          if (t >= 1) {
            this.exitGroup.remove(anim.topMesh);
          } else {
            anim.topMesh.position.y = anim.baseTopY + (curY - anim.startY);
            if (anim.baseTopScale) {
              anim.topMesh.scale.copy(anim.baseTopScale).multiplyScalar(visScale);
            }
          }
        }
        if (t >= 1) {
          this.hexExitAnims.splice(i, 1);
        }
      }
      for (const im of touchedIm) im.instanceMatrix.needsUpdate = true;
      if (this.hexExitAnims.length === 0) {
        this._stopHexExitSoundLoop();
        if (this.meshExitAnims.length === 0) this.exitGroup.clear();
        this.markShadowDirty();
      }
    }

    // Smooth upward fade/shrink animations for replaced settlements & cleared pieces
    if (this.meshExitAnims.length > 0) {
      for (let i = this.meshExitAnims.length - 1; i >= 0; i--) {
        const anim = this.meshExitAnims[i];
        if (!anim.active) {
          anim.delay -= dt;
          if (anim.delay <= 0) {
            anim.active = true;
          } else {
            continue;
          }
        }
        anim.elapsed += dt;
        const t = Math.min(1, anim.elapsed / anim.duration);
        const easeY = easeInOutCubic(t);
        const visScale = easeFadeOutScale(t, 0.16);
        anim.mesh.position.y = THREE.MathUtils.lerp(anim.startY, anim.targetY, easeY);
        anim.mesh.scale.copy(anim.baseScale).multiplyScalar(visScale);
        if (t >= 1) {
          this.exitGroup.remove(anim.mesh);
          anim.mesh.scale.copy(anim.baseScale);
          if (anim.onComplete) anim.onComplete();
          this.meshExitAnims.splice(i, 1);
        }
      }
      if (this.meshExitAnims.length === 0) {
        if (this.hexExitAnims.length === 0) this.exitGroup.clear();
        this.markShadowDirty();
      }
    }

    // Gentle pulse on build indicators
    if (this.indicatorMeshes.length > 0) {
      const pulse = 0.5 + 0.25 * Math.sin(elapsed * 4.2);
      for (const m of this.indicatorMeshes) {
        m.material.opacity = pulse;
      }
    }

    // Pronounced elevated hover bounce for solid preview pieces
    if (this.currentGhost) {
      const bob = 0.95 + 0.36 * (0.5 + 0.5 * Math.sin(elapsed * 5.6));
      this.currentGhost.position.y = this.ghostBaseY + bob;
    }

    // Staggered fly-in animation for terrain hexes (+ attached ? chip / robber)
    if (this.hexIntroAnims.length > 0) {
      const touchedIm = new Set();
      for (let i = this.hexIntroAnims.length - 1; i >= 0; i--) {
        const anim = this.hexIntroAnims[i];
        if (!anim.active) {
          anim.delay -= dt;
          if (anim.delay <= 0) {
            anim.active = true;
            if (anim.topMesh) anim.topMesh.visible = !(this.overviewMode && anim.topMesh.userData.overviewPiece);
            if (anim.onActivate) anim.onActivate();
          } else {
            continue;
          }
        }
        anim.elapsed += dt;
        const t = Math.min(1, anim.elapsed / anim.duration);
        const easeY = easeInOutCubic(t);
        const visScale = easeBlossomIn(t);
        const curY = THREE.MathUtils.lerp(anim.startY, anim.targetY, easeY);
        for (const rec of anim.records) {
          this._introDummy.position.set(rec.slot.x, curY, rec.slot.z);
          this._introDummy.rotation.set(0, rec.rotationY, 0);
          this._introDummy.scale.set(visScale, visScale, visScale);
          this._introDummy.updateMatrix();
          rec.im.setMatrixAt(rec.idx, this._introDummy.matrix);
          touchedIm.add(rec.im);
        }
        if (anim.topMesh) {
          anim.topMesh.position.y = anim.baseTopY + (curY - anim.targetY);
          if (anim.baseTopScale) {
            anim.topMesh.scale.copy(anim.baseTopScale).multiplyScalar(visScale);
          }
        }
        if (t >= 1) {
          if (anim.topMesh) {
            anim.topMesh.position.y = anim.baseTopY;
            if (anim.baseTopScale) anim.topMesh.scale.copy(anim.baseTopScale);
          }
          if (anim.onLand) anim.onLand();
          this.hexIntroAnims.splice(i, 1);
        }
      }
      for (const im of touchedIm) im.instanceMatrix.needsUpdate = true;
      if (this.hexIntroAnims.length === 0) this._stopHexSoundLoop();
    }

    // Unified smooth drop-in + blossom scale for roads, settlements, cities, and tokens
    if (this.dropAnims.length > 0) {
      for (let i = this.dropAnims.length - 1; i >= 0; i--) {
        const anim = this.dropAnims[i];
        if (anim.delay > 0) {
          anim.delay -= dt;
          if (anim.delay <= 0) {
            anim.mesh.visible = !(this.overviewMode && anim.mesh.userData.overviewPiece);
            anim.mesh.scale.copy(anim.baseScale).multiplyScalar(0.08);
          } else {
            continue;
          }
        }
        anim.elapsed += dt;
        const t = Math.min(1, anim.elapsed / anim.duration);
        const easeY = easeInOutCubic(t);
        const visScale = easeBlossomIn(t, 0.28);
        anim.mesh.position.y = THREE.MathUtils.lerp(anim.startY, anim.targetY, easeY);
        anim.mesh.scale.copy(anim.baseScale).multiplyScalar(visScale);
        if (t >= 1) {
          anim.mesh.position.y = anim.targetY;
          anim.mesh.scale.copy(anim.baseScale);
          if (anim.onImpact) anim.onImpact();
          this.dropAnims.splice(i, 1);
        }
      }
    }

    // Refined unified robber leap with cubic S-curve, forward bank, and soft landing
    if (this.robberAnim && this.robberMesh) {
      const ra = this.robberAnim;
      ra.elapsed += dt;
      const t = Math.min(1, ra.elapsed / ra.duration);
      const ease = easeInOutCubic(t);
      this.robberMesh.position.lerpVectors(ra.start, ra.end, ease);
      this.robberMesh.position.y += Math.sin(ease * Math.PI) * 4.0;
      const bell = Math.sin(t * Math.PI);
      const baseQuat = this._morphDummyQuat.setFromAxisAngle(Y_AXIS, ra.baseYaw);
      if (ra.hasTravel) {
        const leanQuat = this._robberLeanQuat.setFromAxisAngle(ra.tiltAxis, bell * 0.13);
        this.robberMesh.quaternion.multiplyQuaternions(leanQuat, baseQuat);
      }
      const sy = 1 + 0.055 * bell;
      const sxz = 1 - 0.025 * bell;
      this.robberMesh.scale.set(sxz, sy, sxz);
      if (t >= 1) {
        this.robberMesh.position.copy(ra.end);
        this.robberMesh.rotation.set(0, ra.baseYaw, 0);
        this.robberMesh.scale.set(1, 1, 1);
        this.robberAnim = null;
        playRobberThud();
        this.markShadowDirty();
      }
    }

    if (this.cardStage && this.cardStage.active) {
      this.cardStage.update(dt, window.innerWidth, window.innerHeight);
    }

    if (
      this.boardRevealAnim ||
      (this.layoutMorphAnim && this.layoutMorphAnim.delay <= 0) ||
      this.hexIntroAnims.some((a) => a.active) ||
      this.hexExitAnims.some((a) => a.active) ||
      this.meshExitAnims.some((a) => a.active) ||
      this.dropAnims.some((a) => a.delay <= 0) ||
      this.robberAnim ||
      (this.cardStage && this.cardStage.hasActiveAnimations())
    ) {
      this.markShadowDirty();
    }

    this.renderer.autoClear = false;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.cardStage && this.cardStage.active) {
      this.renderer.clearDepth();
      this.renderer.render(this.cardStage.handScene, this.cardStage.handCamera);
    }
  }
}

const app = new InselbauerApp();
if (import.meta.env.DEV) window.__hexhaven = app;
