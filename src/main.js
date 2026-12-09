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
import { createOverviewIconTextures } from './overviewIcons.js';
import { applyDOMTranslations, getLang, setLang, t, tColor, tRes, tRuleReason } from './i18n.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

const HEX_BADGE_COLORS = {
  holz: '#1b6b3a',
  lehm: '#a8411f',
  schaf: '#6ab029',
  weizen: '#eab308',
  erz: '#64748b',
  wueste: '#d4a359',
};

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
    this.overviewHexGroup = new THREE.Group();
    this.overviewHexGroup.visible = false;
    this.overviewRobberArrowGroup = new THREE.Group();
    this.overviewRobberArrowGroup.visible = false;
    this.overviewIconGroup = new THREE.Group();
    this.overviewIconGroup.visible = false;
    this.harborGroup = new THREE.Group();
    this.tokenGroup = new THREE.Group();
    this.pieceGroup = new THREE.Group();
    this.exitGroup = new THREE.Group();
    this.colliderGroup = new THREE.Group();
    this.indicatorGroup = new THREE.Group();
    this.ghostGroup = new THREE.Group();

    this.hexMeshes = new Map(); // hexId -> Object3D
    this.tokenMeshes = new Map(); // hexId -> Object3D
    this.questionMeshes = new Map(); // hexId -> Object3D
    this.placedVertexMeshes = new Map(); // vertexId -> Object3D
    this.placedEdgeMeshes = new Map(); // edgeId -> Object3D
    this.robberMesh = null;
    this.robberAnim = null;
    this._isRobberPeekHovered = false;
    this._robberPeekAmt = 0;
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
    this.hoveredHexId = null;
    this.showHexTooltips = false;
    this.showHarborLabels = false;
    this.distinctBorderColor = false;
    this.overviewMode = false;
    this.overviewHighlight = null;
    this.overviewIconTextures = createOverviewIconTextures();
    this._overviewMutedTerrainMat = new THREE.MeshStandardMaterial({
      color: '#8f99a3',
      roughness: 0.62,
      metalness: 0.0,
      transparent: true,
      opacity: 0.25,
      depthWrite: true,
      side: THREE.FrontSide,
    });
    this._overviewMutedBorderMat = new THREE.MeshStandardMaterial({
      color: '#7a8490',
      roughness: 0.62,
      metalness: 0.0,
      transparent: true,
      opacity: 0.22,
      depthWrite: true,
      side: THREE.FrontSide,
    });
    this._overviewMutedPieceMat = new THREE.MeshStandardMaterial({
      color: '#6b7580',
      roughness: 0.55,
      metalness: 0.0,
      transparent: true,
      opacity: 0.24,
      depthWrite: true,
      side: THREE.FrontSide,
    });
    this._overviewRobberHexMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      roughness: 0.52,
      metalness: 0.0,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this._overviewRobberArrowMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      roughness: 0.45,
      metalness: 0.0,
      transparent: true,
      opacity: 0.56,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._harborTexCache = new Map();
    this._harborDownRay = new THREE.Raycaster();
    this._hexTooltipProj = new THREE.Vector3();
    this.currentGhost = null;
    this.blockedHoverMesh = null;
    this.ghostBaseY = 0;
    this.hiddenForHover = null;

    this.pointer = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = null;
    this._handDragControlsPaused = false;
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
      this.overviewHexGroup,
      this.overviewRobberArrowGroup,
      this.overviewIconGroup,
      this.harborGroup,
      this.tokenGroup,
      this.pieceGroup,
      this.exitGroup,
      this.colliderGroup,
      this.indicatorGroup,
      this.ghostGroup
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
    this.sandbox = () => this.gameController.startSandboxMode();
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
        this._applyBorderColorPreference();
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

  getModeData() {
    return this.assets.boardSlots.modes[this.modeKey];
  }

  getTokenWorldPos(hexId) {
    const mode = this.getModeData();
    const slot = mode.hexes[hexId];
    if (this.overviewMode && !this.overviewHighlight && slot) {
      return new THREE.Vector3(slot.x, slot.y + 2.4, slot.z + 1.55);
    }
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
    this.refreshHarborBadges();
    this._applyOverviewMode();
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
    const sandCtrl = document.getElementById('sandbox-controls');
    const sandPlayers = document.getElementById('sandbox-players-panel');
    const showSandbox = import.meta.env.DEV && !inGame && Boolean(this.isSandboxMode);
    const isBarRight =
      this.actionBarPos === 'right' &&
      (previewStage ? true : gameBot && !gameBot.classList.contains('hidden'));
    let bottomPx = showSandbox ? vh - 24 : vh - (vw < 960 ? 156 : 114);
    if (inGame) {
      bottomPx = vh - (vw < 960 ? (isBarRight ? 128 : 185) : isBarRight ? 124 : 180);
    } else if (gameBot && !gameBot.classList.contains('hidden')) {
      if (isBarRight) {
        bottomPx = vh - 110;
      } else {
        const r = gameBot.getBoundingClientRect();
        if (r.height > 0) bottomPx = Math.min(bottomPx, r.top - 14);
      }
    }

    topPx = Math.min(vh * 0.28, Math.max(16, topPx));
    bottomPx = Math.max(topPx + 140, Math.min(vh - (showSandbox ? 24 : 54), bottomPx));

    let ndcCenterX = 0;
    let ndcHalfW = null;
    if (showSandbox) {
      let leftPx = 16;
      if (sandCtrl && !sandCtrl.classList.contains('hidden')) {
        const r = sandCtrl.getBoundingClientRect();
        if (r.width > 0) leftPx = Math.max(leftPx, r.right + 16);
      }
      if (sandBot && !sandBot.classList.contains('hidden')) {
        const r = sandBot.getBoundingClientRect();
        if (r.width > 0) leftPx = Math.max(leftPx, r.right + 16);
      }
      let rightPx = vw - 16;
      if (sandPlayers && !sandPlayers.classList.contains('hidden')) {
        const r = sandPlayers.getBoundingClientRect();
        if (r.width > 0) rightPx = Math.min(rightPx, r.left - 16);
      }
      if (rightPx - leftPx >= 180) {
        const ndcLeft = (2 * leftPx) / vw - 1;
        const ndcRight = (2 * rightPx) / vw - 1;
        ndcCenterX = (ndcLeft + ndcRight) * 0.5;
        ndcHalfW = (ndcRight - ndcLeft) * 0.5;
      }
    }

    const ndcTop = 1 - (2 * topPx) / vh;
    const ndcBottom = 1 - (2 * bottomPx) / vh;
    return {
      ndcCenter: (ndcTop + ndcBottom) * 0.5,
      ndcHalfH: (ndcTop - ndcBottom) * 0.5,
      ndcCenterX,
      ndcHalfW,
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

    const { ndcCenter, ndcHalfH, ndcCenterX, ndcHalfW, isBarRight } = this._getSafeScreenBounds({ previewStage });
    const targetHalfH = ndcHalfH * (isBarRight ? 0.98 : 0.94);
    const maxAbsLimit = isBarRight ? 0.86 : 0.92;
    const targetHalfW = ndcHalfW !== null ? ndcHalfW * 0.94 : maxAbsLimit;
    const elevSin = viewMode === 'top' ? 0.99999 : 0.75;
    const elevCos = viewMode === 'top' ? 0.0004 : 0.6614;

    let d = 100;
    let xShift = 0;
    let zShift = 2.0;
    for (let it = 0; it < 14; it++) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [px, py, pz] of pts) {
        const dx = px - xShift;
        const dy = py - 1.8;
        const dz = pz - zShift;
        const zc = d - dy * elevSin - dz * elevCos;
        const yc = dy * elevCos - dz * elevSin;
        const nx = dx / (zc * tanHalfH);
        const ny = yc / (zc * tanHalfV);
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
      }
      const curHalfW = (maxX - minX) * 0.5;
      const curHalfH = (maxY - minY) * 0.5;
      d *= Math.max(curHalfH / targetHalfH, curHalfW / targetHalfW);
      const curCenterX = (minX + maxX) * 0.5;
      const curCenterY = (minY + maxY) * 0.5;
      xShift += (curCenterX - ndcCenterX) * (d * tanHalfH);
      zShift += ((ndcCenter - curCenterY) * (d * tanHalfV)) / elevSin;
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
      mesh.visible = true;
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
    const prevOverviewVis = this.overviewIconGroup.visible;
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
      this.overviewIconGroup.visible = false;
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
      this.overviewIconGroup.visible = prevOverviewVis;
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
    const showSandbox = import.meta.env.DEV && !active && Boolean(this.isSandboxMode);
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
    if (this.overviewHighlight) this._applyOverviewMode();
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
    if (this.overviewHighlight) this._applyOverviewMode();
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
    if (this.overviewHighlight) this._applyOverviewMode();
  }

  setTokensHidden(hidden) {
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
    this._rebuildOverviewIcons();
    this._applyOverviewMode();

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
          topMesh.visible = isFirst;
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
    this._isRobberPeekHovered = false;
    this._robberPeekAmt = 0;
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

  setShowHexTooltips(enabled) {
    this.showHexTooltips = Boolean(enabled);
    if (!this.showHexTooltips) {
      this._hideHexTooltip();
    }
  }

  setShowHarborLabels(enabled) {
    this.showHarborLabels = Boolean(enabled);
    this.refreshHarborBadges();
  }

  setDistinctBorderColor(enabled) {
    this.distinctBorderColor = Boolean(enabled);
    this._applyBorderColorPreference();
  }

  _applyBorderColorPreference() {
    if (!this.assets?.layouts) return;
    for (const layoutGroup of this.assets.layouts.values()) {
      layoutGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        const activeMat = obj.userData?.origMat || obj.material;
        if (!activeMat) return;
        const mats = Array.isArray(activeMat) ? activeMat : [activeMat];
        for (const mat of mats) {
          const isOpaqueSea = mat.name === 'ldraw_1_Blue' || mat.name === 'ldraw_322_Medium_Azure';
          const isTransSea =
            mat.name === 'ldraw_33_Trans_Dark_Blue' || mat.name === 'ldraw_43_Trans_Light_Blue';
          if (!isOpaqueSea && !isTransSea) continue;
          if (!mat.userData.origColor) {
            mat.userData.origColor = mat.color.clone();
          }
          if (this.distinctBorderColor) {
            mat.color.set(isOpaqueSea ? '#14758C' : '#126480');
          } else {
            mat.color.copy(mat.userData.origColor);
          }
        }
      });
    }
  }

  toggleOverviewMode() {
    this.setOverviewMode(!this.overviewMode);
  }

  setOverviewMode(enabled, highlightFilter = undefined) {
    this.overviewMode = Boolean(enabled);
    if (highlightFilter !== undefined) {
      this.overviewHighlight = highlightFilter;
    }
    this._applyOverviewMode();
  }

  setOverviewHighlight(highlightFilter = null) {
    this.overviewHighlight = highlightFilter;
    this._applyOverviewMode();
  }

  _getHalfTransMat(mat) {
    if (!mat) return mat;
    if (Array.isArray(mat)) return mat.map((m) => this._getHalfTransMat(m));
    if (!mat.userData._halfTransVariant) {
      const clone = mat.clone();
      clone.transparent = true;
      clone.opacity = 0.5;
      clone.needsUpdate = true;
      mat.userData._halfTransVariant = clone;
    }
    return mat.userData._halfTransVariant;
  }

  _setSubtreeOverviewTranslucent(root, translucent) {
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (translucent) {
        if (obj.userData.origMat === undefined) {
          obj.userData.origMat = obj.material;
          obj.userData.origCastShadow = obj.castShadow;
          obj.userData.origReceiveShadow = obj.receiveShadow;
          obj.userData.origRenderOrder = obj.renderOrder;
        }
        obj.material = this._getHalfTransMat(obj.userData.origMat);
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.renderOrder = 3;
      } else if (obj.userData.origMat !== undefined) {
        obj.material = obj.userData.origMat;
        obj.castShadow = obj.userData.origCastShadow;
        obj.receiveShadow = obj.userData.origReceiveShadow;
        obj.renderOrder = obj.userData.origRenderOrder;
      }
    });
  }

  _setSubtreeOverviewMuted(root, muted, mutedMat) {
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (muted) {
        if (obj.userData.origMat === undefined) {
          obj.userData.origMat = obj.material;
          obj.userData.origCastShadow = obj.castShadow;
          obj.userData.origReceiveShadow = obj.receiveShadow;
          obj.userData.origRenderOrder = obj.renderOrder;
        }
        obj.material = mutedMat;
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.renderOrder = 1;
      } else if (obj.userData.origMat !== undefined) {
        obj.material = obj.userData.origMat;
        obj.castShadow = obj.userData.origCastShadow;
        obj.receiveShadow = obj.userData.origReceiveShadow;
        obj.renderOrder = obj.userData.origRenderOrder;
      }
    });
  }

  _rebuildOverviewIcons() {
    while (this.overviewHexGroup.children.length > 0) {
      const child = this.overviewHexGroup.children[0];
      this.overviewHexGroup.remove(child);
      child.geometry?.dispose?.();
    }
    while (this.overviewIconGroup.children.length > 0) {
      const child = this.overviewIconGroup.children[0];
      this.overviewIconGroup.remove(child);
      child.geometry?.dispose?.();
      if (Array.isArray(child.material)) {
        for (const m of child.material) m?.dispose?.();
      } else {
        child.material?.dispose?.();
      }
    }
    if (!this.boardConfig || !this.assets?.boardSlots) return;
    const mode = this.getModeData();
    if (!mode?.hexes) return;

    const tileSideColors = {
      holz: '#1d6b3c',
      lehm: '#8a3418',
      schaf: '#4d8a1e',
      weizen: '#b8860b',
      erz: '#525c6a',
      wueste: '#E4CD9E',
    };

    for (const tile of this.boardConfig.tiles) {
      const slot = mode.hexes[tile.hexId];
      if (!slot) continue;

      const hexPlateGeo = new THREE.CircleGeometry(5.55, 6);
      hexPlateGeo.rotateX(-Math.PI / 2);
      const hexPlate = new THREE.Mesh(hexPlateGeo, this._overviewMutedTerrainMat);
      hexPlate.userData.hexId = tile.hexId;
      hexPlate.position.set(slot.x, slot.y + 2.4, slot.z);
      hexPlate.renderOrder = 1;
      this.overviewHexGroup.add(hexPlate);

      const tex = this.overviewIconTextures?.get(tile.resource);
      if (!tex) continue;

      const w = 1.95;
      const d = 2.92;
      const plateH = 0.4;
      const geo = new THREE.BoxGeometry(w, plateH, d);
      const sideMat = new THREE.MeshStandardMaterial({
        color: tileSideColors[tile.resource] || '#5a6a7e',
        roughness: 0.45,
        metalness: 0.0,
        transparent: true,
        opacity: 0.5,
      });
      const topMat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: tex,
        roughness: 0.45,
        metalness: 0.0,
        transparent: true,
        opacity: 0.5,
      });
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      mesh.rotation.y = -Math.PI / 2;
      mesh.position.set(slot.x, slot.y + 2.4 + plateH * 0.5, slot.z - 1.55);
      mesh.renderOrder = 3;
      this.overviewIconGroup.add(mesh);
    }
  }

  _syncOverviewIconsVisibility() {
    if (!this.overviewIconGroup) return;
    this.overviewIconGroup.visible = Boolean(
      this.overviewMode &&
        !this.overviewHighlight &&
        !this.boardRevealAnim &&
        !this.layoutMorphAnim &&
        this.hexIntroAnims.length === 0 &&
        !this.gameController?.isIntroAnimating
    );
  }

  _applyOverviewMode() {
    const active = Boolean(this.overviewMode || this.overviewHighlight);
    const hl = this.overviewHighlight;

    if (this.hexGroup) {
      this.hexGroup.visible = !active;
    }
    if (this.overviewHexGroup) {
      this.overviewHexGroup.visible = active;
      if (active) {
        for (const hexPlate of this.overviewHexGroup.children) {
          const hid = hexPlate.userData?.hexId;
          if (
            (hl?.robberFromHexId != null && hid === hl.robberFromHexId) ||
            (hl?.robberToHexId != null && hid === hl.robberToHexId)
          ) {
            hexPlate.material = this._overviewRobberHexMat;
          } else {
            hexPlate.material = this._overviewMutedTerrainMat;
          }
        }
      }
    }
    this._syncOverviewRobberArrow(active ? hl : null);
    if (this.currentLayoutMesh) {
      this._setSubtreeOverviewMuted(this.currentLayoutMesh, active, this._overviewMutedBorderMat);
    }

    for (const [edgeId, mesh] of this.placedEdgeMeshes.entries()) {
      const muteEdge = Boolean(active && hl && !hl.edgeIds?.has(edgeId));
      this._setSubtreeOverviewMuted(mesh, muteEdge, this._overviewMutedPieceMat);
    }
    for (const [vertexId, mesh] of this.placedVertexMeshes.entries()) {
      const muteVertex = Boolean(active && hl && !hl.vertexIds?.has(vertexId));
      this._setSubtreeOverviewMuted(mesh, muteVertex, this._overviewMutedPieceMat);
    }
    if (this.robberMesh) {
      const muteRobber = Boolean(active && hl && !hl.robber);
      this._setSubtreeOverviewMuted(this.robberMesh, muteRobber, this._overviewMutedPieceMat);
    }
    if (hl?.tokenIds && this.tokenGroup) {
      const keepTokMeshes = new Set();
      for (const hexId of hl.tokenIds) {
        const tm = this.tokenMeshes.get(hexId);
        if (tm) keepTokMeshes.add(tm);
      }
      for (const child of this.tokenGroup.children) {
        const muteChild = Boolean(active && !keepTokMeshes.has(child));
        if (muteChild) {
          this._setSubtreeOverviewMuted(child, true, this._overviewMutedPieceMat);
        } else if (this.overviewMode) {
          this._setSubtreeOverviewTranslucent(child, true);
        } else {
          this._setSubtreeOverviewMuted(child, false, this._overviewMutedPieceMat);
        }
      }
    } else if (active && hl && hl.muteTokens) {
      this._setSubtreeOverviewMuted(this.tokenGroup, true, this._overviewMutedPieceMat);
    } else if (this.overviewMode) {
      this._setSubtreeOverviewTranslucent(this.tokenGroup, true);
    } else {
      this._setSubtreeOverviewTranslucent(this.tokenGroup, false);
    }

    if (this.boardConfig?.tiles && !this.hexIntroAnims?.length) {
      for (const tile of this.boardConfig.tiles) {
        const targetPos = this.getTokenWorldPos(tile.hexId);
        const tm = this.tokenMeshes.get(tile.hexId);
        if (tm) {
          tm.position.copy(targetPos);
        }
        const qm = this.questionMeshes.get(tile.hexId);
        if (qm) {
          qm.position.copy(targetPos);
        }
        for (const anim of this.dropAnims) {
          if (anim.mesh === tm || anim.mesh === qm) {
            anim.targetY = targetPos.y;
          }
        }
      }
      if (this.robberMesh && this.boardConfig.robberHexId != null && !this.robberAnim) {
        this.robberMesh.position.copy(this.getTokenWorldPos(this.boardConfig.robberHexId));
      }
    }

    this._syncOverviewIconsVisibility();
    this.markShadowDirty();
  }

  _syncOverviewRobberArrow(hl) {
    if (!this.overviewRobberArrowGroup) return;
    while (this.overviewRobberArrowGroup.children.length > 0) {
      const ch = this.overviewRobberArrowGroup.children[0];
      this.overviewRobberArrowGroup.remove(ch);
      ch.geometry?.dispose?.();
    }
    if (!hl || hl.robberFromHexId == null || hl.robberToHexId == null || hl.robberFromHexId === hl.robberToHexId) {
      this.overviewRobberArrowGroup.visible = false;
      return;
    }
    const mode = this.getModeData();
    const fromSlot = mode?.hexes?.[hl.robberFromHexId];
    const toSlot = mode?.hexes?.[hl.robberToHexId];
    if (!fromSlot || !toSlot) {
      this.overviewRobberArrowGroup.visible = false;
      return;
    }
    const dx = toSlot.x - fromSlot.x;
    const dz = toSlot.z - fromSlot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.8) {
      this.overviewRobberArrowGroup.visible = false;
      return;
    }

    const pad = Math.min(0.45, dist * 0.08);
    const arrowLen = dist - pad * 2;
    const headLen = Math.min(1.55, arrowLen * 0.42);
    const shaftLen = Math.max(0.2, arrowLen - headLen);
    const shaftHalfW = 0.24;
    const headHalfW = 0.72;

    const shape = new THREE.Shape();
    shape.moveTo(0, -shaftHalfW);
    shape.lineTo(shaftLen, -shaftHalfW);
    shape.lineTo(shaftLen, -headHalfW);
    shape.lineTo(arrowLen, 0);
    shape.lineTo(shaftLen, headHalfW);
    shape.lineTo(shaftLen, shaftHalfW);
    shape.lineTo(0, shaftHalfW);
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const arrowMesh = new THREE.Mesh(geo, this._overviewRobberArrowMat);
    const nx = dx / dist;
    const nz = dz / dist;
    arrowMesh.position.set(
      fromSlot.x + nx * pad,
      Math.max(fromSlot.y, toSlot.y) + 3.45,
      fromSlot.z + nz * pad
    );
    arrowMesh.rotation.y = -Math.atan2(dz, dx);
    arrowMesh.renderOrder = 6;
    this.overviewRobberArrowGroup.add(arrowMesh);
    this.overviewRobberArrowGroup.visible = true;
  }

  _getHarborPlaqueTexture(harborType) {
    const isGeneric = harborType === '3:1';
    const labelText = isGeneric ? t('harbor31Label') : `2:1 ${tRes(harborType).short}`;
    const cacheKey = `${harborType}::${labelText}`;
    if (this._harborTexCache.has(cacheKey)) {
      return this._harborTexCache.get(cacheKey);
    }

    const pxPerStud = 128;
    const plaqueH = 1.40;
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    const fontPx = Math.round(pxPerStud * 0.65);
    const fontStr = `800 ${fontPx}px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    mctx.font = fontStr;
    const metrics = mctx.measureText(labelText);
    const textW = metrics.width;

    const showDot = !isGeneric;
    const padX = Math.round(pxPerStud * 0.27);
    const dotDia = showDot ? Math.round(pxPerStud * 0.35) : 0;
    const dotGap = showDot ? Math.round(pxPerStud * 0.18) : 0;
    const contentW = dotDia + dotGap + textW;
    const canvasH = Math.round(plaqueH * pxPerStud);
    const canvasW = Math.max(Math.round(pxPerStud * 2.4), Math.ceil(padX * 2 + contentW));
    const plaqueW = canvasW / pxPerStud;

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');

    const pad = 7;
    const rw = canvasW - pad * 2;
    const rh = canvasH - pad * 2;
    const rad = Math.min(34, rh * 0.28);

    const drawRoundedRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };

    // Card-tray badge surface matching .tray-slot-badge
    drawRoundedRect(pad, pad, rw, rh, rad);
    ctx.fillStyle = 'rgba(26, 37, 52, 0.95)';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(186, 210, 240, 0.42)';
    ctx.stroke();

    const startX = (canvasW - contentW) * 0.5;
    const centerY = canvasH * 0.5;

    if (showDot) {
      const dotColor = HEX_BADGE_COLORS[harborType] || '#64748b';
      const dotCx = startX + dotDia * 0.5;
      ctx.beginPath();
      ctx.arc(dotCx, centerY, dotDia * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.stroke();
    }

    ctx.font = fontStr;
    ctx.fillStyle = '#f2f6fa';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const ascent = metrics.actualBoundingBoxAscent || fontPx * 0.72;
    const descent = metrics.actualBoundingBoxDescent || fontPx * 0.12;
    const textY = centerY + (ascent - descent) * 0.5;
    const textX = startX + dotDia + dotGap;
    ctx.fillText(labelText, textX, textY);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    texture.needsUpdate = true;

    const entry = { texture, width: plaqueW, height: plaqueH };
    this._harborTexCache.set(cacheKey, entry);
    return entry;
  }

  _sampleBorderTopAndCenter(anchorX, anchorZ, nx, nz) {
    if (!this.currentLayoutMesh) return { x: anchorX, y: 3.22, z: anchorZ };
    this.boardGroup.updateMatrixWorld(true);
    // Raycast across the 2-stud-wide border along normal (nx, nz) to locate exact smooth surface center
    const samples = [];
    for (let step = -1.6; step <= 1.61; step += 0.1) {
      const lx = anchorX + nx * step;
      const lz = anchorZ + nz * step;
      const origin = this.boardGroup.localToWorld(new THREE.Vector3(lx, 8.0, lz));
      this._harborDownRay.set(origin, new THREE.Vector3(0, -1, 0));
      const hits = this._harborDownRay.intersectObject(this.currentLayoutMesh, true);
      for (const hit of hits) {
        const mname = hit.object?.material?.name;
        if (mname === 'ldraw_33_Trans_Dark_Blue' || mname === 'ldraw_1_Blue') {
          const localHit = this.boardGroup.worldToLocal(hit.point.clone());
          if (localHit.y >= 3.12 && localHit.y <= 3.45) {
            samples.push({ step, y: localHit.y, isDarkRim: mname === 'ldraw_33_Trans_Dark_Blue' });
            break;
          }
        }
      }
    }
    if (samples.length > 0) {
      const darkHits = samples.filter((s) => s.isDarkRim);
      const use = darkHits.length > 0 ? darkHits : samples;
      const midStep = (use[0].step + use[use.length - 1].step) * 0.5;
      const avgY = Math.max(...use.map((s) => s.y));
      return { x: anchorX + nx * midStep, y: avgY + 0.025, z: anchorZ + nz * midStep };
    }
    return { x: anchorX, y: 3.22, z: anchorZ };
  }

  refreshHarborBadges() {
    const container = document.getElementById('harbor-badges');
    if (container) {
      container.innerHTML = '';
      container.classList.add('hidden');
    }
    if (!this.harborGroup) return;
    while (this.harborGroup.children.length > 0) {
      const holder = this.harborGroup.children[0];
      holder.traverse((obj) => {
        if (obj.isMesh) {
          obj.geometry?.dispose?.();
          obj.material?.dispose?.();
        }
      });
      this.harborGroup.remove(holder);
    }

    if (!this.showHarborLabels || !this.assets.boardSlots) {
      this.harborGroup.visible = false;
      return;
    }

    const mode = this.getModeData();
    const harbors = mode?.harbors || [];
    const S3 = Math.sqrt(3) / 2;
    const planes =
      this.modeKey === '5-6'
        ? [
            [-1, 0, 37.68],
            [1, 0, 37.68],
            [-0.5, -S3, 33.24],
            [0.5, -S3, 33.24],
            [-0.5, S3, 33.24],
            [0.5, S3, 33.24],
          ]
        : [
            [-1, 0, 28.68],
            [1, 0, 28.68],
            [-0.5, -S3, 28.68],
            [0.5, -S3, 28.68],
            [-0.5, S3, 28.68],
            [0.5, S3, 28.68],
          ];

    for (const h of harbors) {
      // Align 2:1 harbors with their 2x2 round tile; start from ship mast for corner detection
      const baseX = h.tileX ?? h.x;
      const baseZ = h.tileZ ?? h.z;

      const planeHits = planes
        .map(([pxN, pzN, distPlane]) => ({
          nx: pxN,
          nz: pzN,
          d: distPlane - (pxN * baseX + pzN * baseZ),
        }))
        .sort((a, b) => a.d - b.d);

      const first = planeHits[0];
      const second = planeHits[1];
      const isCorner = second && Math.abs(second.d - first.d) < 0.35;

      let nx = first.nx;
      let nz = first.nz;
      let placed;
      if (isCorner) {
        const bx = first.nx + second.nx;
        const bz = first.nz + second.nz;
        const blen = Math.hypot(bx, bz) || 1;
        nx = bx / blen;
        nz = bz / blen;
        // Place corner plaques symmetrically along the outward corner bisector, tucked onto the corner
        const cornerRadial = 1.38;
        placed = {
          x: baseX + nx * cornerRadial,
          y: 3.25,
          z: baseZ + nz * cornerRadial,
        };
      } else {
        const projX = baseX + nx * first.d;
        const projZ = baseZ + nz * first.d;
        placed = this._sampleBorderTopAndCenter(projX, projZ, nx, nz);
        if (h.type === '3:1') {
          // 3:1 ship hulls overhang slightly; small outward nudge keeps clear without losing rim centering
          placed.x += nx * 0.08;
          placed.z += nz * 0.08;
        }
      }

      const { texture, width, height } = this._getHarborPlaqueTexture(h.type);
      const geo = new THREE.PlaneGeometry(width, height);
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        side: THREE.FrontSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = 4;

      const holder = new THREE.Group();
      holder.position.set(placed.x, placed.y, placed.z);
      holder.rotation.y = Math.atan2(nx, nz);
      holder.add(mesh);
      this.harborGroup.add(holder);
    }

    this._syncHarborBadges();
    this.markShadowDirty();
  }

  _syncHarborBadges() {
    const container = document.getElementById('harbor-badges');
    if (container && !container.classList.contains('hidden')) {
      container.classList.add('hidden');
    }
    if (!this.harborGroup) return;
    this.harborGroup.visible = Boolean(
      this.showHarborLabels &&
        this.assetsReady &&
        !this.layoutMorphAnim &&
        this.hexIntroAnims.length === 0 &&
        !this.gameController?.isIntroAnimating &&
        this.harborGroup.children.length > 0
    );
  }

  _hideHexTooltip() {
    this.hoveredHexId = null;
    const el = document.getElementById('hex-hover-tooltip');
    if (el) el.classList.add('hidden');
  }

  _syncHexTooltipPosition() {
    const el = document.getElementById('hex-hover-tooltip');
    if (!el) return;
    if (
      !this.showHexTooltips ||
      this.hoveredHexId === null ||
      !this.boardConfig ||
      this.boardRevealAnim ||
      this.layoutMorphAnim ||
      this.gameController?.isIntroAnimating
    ) {
      this._hideHexTooltip();
      return;
    }
    const tile = this.boardConfig.tiles[this.hoveredHexId];
    const slot = this.getModeData()?.hexes?.[this.hoveredHexId];
    if (!tile || !slot) {
      this._hideHexTooltip();
      return;
    }
    this.boardGroup.updateMatrixWorld();
    const worldCenter = this._hexTooltipProj.set(slot.x, (slot.y || 0) + 2.45, slot.z);
    this.boardGroup.localToWorld(worldCenter);

    if (!this._hexTooltipCamRight) this._hexTooltipCamRight = new THREE.Vector3();
    if (!this._hexTooltipEdgeProj) this._hexTooltipEdgeProj = new THREE.Vector3();
    this._hexTooltipCamRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const edgeWorld = this._hexTooltipEdgeProj.copy(worldCenter).addScaledVector(this._hexTooltipCamRight, 5.2);

    const pos = worldCenter.clone().project(this.camera);
    edgeWorld.project(this.camera);
    if (pos.z < -1 || pos.z > 1) {
      el.classList.add('hidden');
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = (pos.x * 0.5 + 0.5) * vw;
    const sy = (-pos.y * 0.5 + 0.5) * vh;
    const halfHexPx = Math.hypot((edgeWorld.x - pos.x) * 0.5 * vw, (edgeWorld.y - pos.y) * 0.5 * vh);
    const hexTipScale = THREE.MathUtils.clamp((halfHexPx * 2) / 165, 0.28, 2.6);
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
    el.style.setProperty('--hex-tip-scale', hexTipScale.toFixed(3));
    el.classList.remove('hidden');
  }

  _updateHexTooltipFromRay() {
    if (
      !this.showHexTooltips ||
      !this.boardConfig ||
      this.boardRevealAnim ||
      this.layoutMorphAnim ||
      this.gameController?.isIntroAnimating ||
      this.hexColliders.length === 0
    ) {
      this._hideHexTooltip();
      return;
    }
    const hits = this.raycaster.intersectObjects(this.hexColliders, false);
    if (hits.length === 0) {
      this._hideHexTooltip();
      return;
    }
    const hexId = hits[0].object.userData.id;
    const tile = this.boardConfig.tiles[hexId];
    if (!tile) {
      this._hideHexTooltip();
      return;
    }
    const el = document.getElementById('hex-hover-tooltip');
    if (!el) return;
    if (this.hoveredHexId !== hexId || el.classList.contains('hidden')) {
      this.hoveredHexId = hexId;
      const dotHex = HEX_BADGE_COLORS[tile.resource] || '#64748b';
      el.style.setProperty('--hex-badge-color', dotHex);
      const lbl = el.querySelector('.hht-label');
      if (lbl) lbl.textContent = tRes(tile.resource).label;
    }
    this._syncHexTooltipPosition();
  }

  _updateRobberPeekHoverFromRay() {
    if (
      !this.boardConfig ||
      this.boardConfig.robberHexId == null ||
      !this.robberMesh ||
      !this.robberMesh.visible ||
      this.robberAnim ||
      this.boardRevealAnim ||
      this.layoutMorphAnim ||
      this.gameController?.isIntroAnimating
    ) {
      this._isRobberPeekHovered = false;
      return;
    }
    const robberHits = this.raycaster.intersectObject(this.robberMesh, true);
    if (robberHits.length > 0) {
      this._isRobberPeekHovered = true;
      return;
    }
    const hexHits = this.raycaster.intersectObjects(this.hexColliders, false);
    if (hexHits.length > 0 && hexHits[0].object?.userData?.id === this.boardConfig.robberHexId) {
      this._isRobberPeekHovered = true;
      return;
    }
    this._isRobberPeekHovered = false;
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
        this.clearGhost();
        this._hideHexTooltip();
        this._isRobberPeekHovered = false;
        return;
      }
    } else if (this.renderer) {
      this.renderer.domElement.style.cursor = '';
    }

    if (!this.boardConfig || !this.assets.boardSlots) {
      this._hideHexTooltip();
      this._isRobberPeekHovered = false;
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    this._updateHexTooltipFromRay();
    this._updateRobberPeekHoverFromRay();

    const mode = this.getModeData();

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
    this._previewTarget(kind, id);
  }

  _previewTarget(kind, id) {
    const mode = this.getModeData();
    if (!mode) return;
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

  _getValidBoardCandidates() {
    const mode = this.getModeData();
    if (!mode || !this.boardConfig || this.activeTool === 'inspect') return [];
    const isGame = this.gameHooks && this.gameHooks.isGameActive();

    if (this.activeTool === 'road') {
      const ids = isGame
        ? this.gameHooks.getValidTargets('road')
        : mode.edges
            .filter((e) => canPlaceRoad(this.boardState, mode, this.activePlayerId, e.id, this.enforceRules).ok)
            .map((e) => e.id);
      return ids.map((id) => {
        const e = mode.edges[id];
        return e ? { kind: 'edge', id, x: e.mx, y: e.my, z: e.mz } : null;
      }).filter(Boolean);
    }

    if (this.activeTool === 'settlement' || this.activeTool === 'city') {
      const ids = isGame
        ? this.gameHooks.getValidTargets(this.activeTool)
        : mode.vertices
            .filter((v) =>
              this.activeTool === 'city'
                ? canUpgradeCity(this.boardState, this.activePlayerId, v.id).ok
                : canPlaceSettlement(this.boardState, mode, this.activePlayerId, v.id, this.enforceRules).ok
            )
            .map((v) => v.id);
      return ids.map((id) => {
        const v = mode.vertices[id];
        return v ? { kind: 'vertex', id, x: v.x, y: v.y, z: v.z } : null;
      }).filter(Boolean);
    }

    if (this.activeTool === 'robber') {
      const ids = isGame
        ? this.gameHooks.getValidTargets('robber')
        : mode.hexes.filter((h) => h.id !== this.boardConfig.robberHexId).map((h) => h.id);
      return ids.map((id) => {
        const pos = this.getTokenWorldPos(id);
        return pos ? { kind: 'hex', id, x: pos.x, y: pos.y, z: pos.z } : null;
      }).filter(Boolean);
    }

    return [];
  }

  navigateBoardTarget(dirX, dirY) {
    const candidates = this._getValidBoardCandidates();
    if (candidates.length === 0 || !this.camera) return false;

    const proj = new THREE.Vector3();
    const projected = candidates.map((c) => {
      proj.set(c.x, c.y, c.z).project(this.camera);
      return { ...c, sx: proj.x, sy: -proj.y };
    });

    const cur = this.hoveredTarget
      ? projected.find((c) => c.kind === this.hoveredTarget.kind && c.id === this.hoveredTarget.id)
      : null;

    let chosen = null;
    if (!cur) {
      let bestDist = Infinity;
      for (const c of projected) {
        const d = c.sx * c.sx + c.sy * c.sy;
        if (d < bestDist) {
          bestDist = d;
          chosen = c;
        }
      }
    } else {
      let bestScore = Infinity;
      for (const c of projected) {
        if (c === cur) continue;
        const dx = c.sx - cur.sx;
        const dy = c.sy - cur.sy;
        const dot = dx * dirX + dy * dirY;
        if (dot <= 0.008) continue;
        const perp = Math.abs(dx * dirY - dy * dirX);
        const score = Math.hypot(dx, dy) + perp * 2.1;
        if (score < bestScore) {
          bestScore = score;
          chosen = c;
        }
      }
    }

    if (chosen) {
      this._previewTarget(chosen.kind, chosen.id);
    }
    return Boolean(chosen || cur);
  }

  confirmHoveredTarget() {
    if (this.activeTool === 'inspect' || !this.hoveredTarget) return false;

    const { id } = this.hoveredTarget;
    if (this.gameHooks && this.gameHooks.isGameActive()) {
      this.gameHooks.onClickTarget(this.activeTool, id);
      return true;
    }

    const mode = this.getModeData();

    if (this.activeTool === 'road') {
      const check = canPlaceRoad(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return false;
      }
      placeRoad(this.boardState, this.activePlayerId, id);
      this.animatePlaceRoad(this.activePlayerId, id, true);
      this.setStatus(t('sbPlacedRoad', { name: tColor(this.activePlayerId) }));
      this.gameController?.onSandboxPiecePlaced?.('road', this.activePlayerId, id);
    } else if (this.activeTool === 'settlement') {
      const check = canPlaceSettlement(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return false;
      }
      const variant = placeSettlement(this.boardState, this.activePlayerId, id);
      this.animatePlaceSettlement(this.activePlayerId, id, variant, true);
      this.setStatus(
        t('sbPlacedSettle', { variant: variant + 1, name: tColor(this.activePlayerId) })
      );
      this.gameController?.onSandboxPiecePlaced?.('settlement', this.activePlayerId, id);
    } else if (this.activeTool === 'city') {
      const check = canUpgradeCity(this.boardState, this.activePlayerId, id);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return false;
      }
      this.clearGhost();
      const cityVar = upgradeToCity(this.boardState, this.activePlayerId, id);
      this.animateUpgradeCity(this.activePlayerId, id, cityVar, true);
      this.setStatus(t('sbUpgradedCity', { variant: cityVar + 1 }));
      this.gameController?.onSandboxPiecePlaced?.('city', this.activePlayerId, id);
    } else if (this.activeTool === 'robber') {
      if (id === this.boardConfig.robberHexId) return false;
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
    return true;
  }

  handleBoardClick(clientX, clientY) {
    if (this.cardStage && this.cardStage.active) {
      if (this.cardStage.handleClick(clientX, clientY, this.renderer.domElement)) {
        return;
      }
    }
    if (this.activeTool === 'inspect') return;
    this.updateHover(clientX, clientY);
    this.confirmHoveredTarget();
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
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button === 0 && this.cardStage?.active && this.cardStage.handlePointerDown?.(e.clientX, e.clientY, canvas)) {
          this._handDragControlsPaused = true;
          if (this.controls) this.controls.enabled = false;
        }
      },
      { capture: true }
    );
    canvas.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pendingPointer = null;
      this._hideHexTooltip();
      if (!this.cardStage?.isHandDragging?.()) {
        this.cardStage?.clearHover();
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (this.cardStage?.isHandDragging?.()) {
        this.cardStage.handlePointerDragMove(e.clientX, e.clientY);
        canvas.style.cursor = 'grabbing';
        return;
      }
      if (e.target !== canvas) {
        if (this.cardStage && this.cardStage.active) {
          this.cardStage.clearHover();
        }
        canvas.style.cursor = '';
        this.pendingPointer = null;
        this._hideHexTooltip();
        this._isRobberPeekHovered = false;
        return;
      }
      if (this.pointerDownPos) return; // Skip raycasting while orbiting camera
      if (this.cardStage && this.cardStage.active) {
        const hit = this.cardStage.handlePointerMove(e.clientX, e.clientY, canvas);
        canvas.style.cursor = hit ? 'pointer' : '';
      }
      this.pendingPointer = { x: e.clientX, y: e.clientY };
    });
    const finishHandDrag = (e, isCancel = false) => {
      if (!this._handDragControlsPaused && !this.cardStage?.isHandDragging?.()) return;
      this._handDragControlsPaused = false;
      if (this.controls) this.controls.enabled = true;
      canvas.style.cursor = '';
      if (isCancel) {
        this.cardStage?.cancelHandDrag?.();
        return;
      }
      const dragRes = this.cardStage?.handlePointerUp?.(e.clientX, e.clientY, canvas);
      if (dragRes?.wasDrag) {
        this.pointerDownPos = null;
      }
    };
    window.addEventListener('pointerup', (e) => finishHandDrag(e, false), { capture: true });
    window.addEventListener('pointercancel', (e) => finishHandDrag(e, true), { capture: true });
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
      this._isRobberPeekHovered = false;
      if (this.cardStage) this.cardStage.clearHover();
      this.clearGhost();
      this._hideHexTooltip();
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
            if (anim.topMesh) anim.topMesh.visible = true;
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
      if (this.hexIntroAnims.length === 0) {
        this._stopHexSoundLoop();
        if (this.overviewMode || this.overviewHighlight) {
          this._applyOverviewMode();
        }
      }
    }

    // Unified smooth drop-in + blossom scale for roads, settlements, cities, and tokens
    if (this.dropAnims.length > 0) {
      for (let i = this.dropAnims.length - 1; i >= 0; i--) {
        const anim = this.dropAnims[i];
        if (anim.delay > 0) {
          anim.delay -= dt;
          if (anim.delay <= 0) {
            anim.mesh.visible = true;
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
    } else if (
      this.robberMesh &&
      this.robberMesh.visible &&
      this.boardConfig &&
      this.boardConfig.robberHexId != null &&
      !this.boardRevealAnim &&
      !this.layoutMorphAnim &&
      !this.gameController?.isIntroAnimating
    ) {
      const peekTarget = this._isRobberPeekHovered ? 1 : 0;
      if (Math.abs(peekTarget - this._robberPeekAmt) > 1e-4) {
        const speed = peekTarget > this._robberPeekAmt ? 11.5 : 10.5;
        this._robberPeekAmt += (peekTarget - this._robberPeekAmt) * Math.min(1, dt * speed);
        if (Math.abs(peekTarget - this._robberPeekAmt) < 0.002) {
          this._robberPeekAmt = peekTarget;
        }
        const rHex = this.boardConfig.robberHexId;
        const basePos = this.getTokenWorldPos(rHex);
        const ease = easeInOutCubic(this._robberPeekAmt);
        this.robberMesh.position.set(basePos.x, basePos.y + ease * 2.35, basePos.z);

        const tok = this.tokenMeshes.get(rHex);
        if (tok && this.questionMeshes.size === 0 && !this.questionMeshes.has(rHex)) {
          const shouldShow = this._robberPeekAmt > 0.08;
          if (tok.visible !== shouldShow) {
            tok.visible = shouldShow;
            this.markShadowDirty();
          }
        }
        if (this._robberPeekAmt === 0 || this._robberPeekAmt === 1) {
          this.markShadowDirty();
        }
      }
    }

    if (this.cardStage && this.cardStage.active) {
      this.cardStage.update(dt, window.innerWidth, window.innerHeight);
    }
    if (this.hoveredHexId !== null) {
      this._syncHexTooltipPosition();
    }
    if (this.showHarborLabels) {
      this._syncHarborBadges();
    }
    if (this.overviewMode) {
      this._syncOverviewIconsVisibility();
    }
    if (this.gameController?._hoveredAwardState) {
      this.gameController._syncAwardHoverTooltipPosition();
    }

    if (
      this.boardRevealAnim ||
      (this.layoutMorphAnim && this.layoutMorphAnim.delay <= 0) ||
      this.hexIntroAnims.some((a) => a.active) ||
      this.hexExitAnims.some((a) => a.active) ||
      this.meshExitAnims.some((a) => a.active) ||
      this.dropAnims.some((a) => a.delay <= 0) ||
      this.robberAnim ||
      (this._robberPeekAmt > 0 && this._robberPeekAmt < 1) ||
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

new InselbauerApp();
