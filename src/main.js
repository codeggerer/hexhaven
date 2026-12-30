import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  AssetStore,
  buildLayoutMorphPlan,
  buildScaffoldMorphPlan,
  resetLayoutTransforms,
  resetScaffoldTransforms,
} from './assetLoader.js';
import { generateShuffledBoard, getTokenPips, RESOURCE_LABELS } from './boardGenerator.js';
import { harborTypeToHavenKind, planScaffoldAssembly } from './scaffoldBorderPlanner.js';
import { getSeafarersScenario, resolveSeafarersScenario, SCREEN_CORNER_LOCAL } from './seafarersScenarios.js';
import { createIslandEnvironment } from './environment.js';
import {
  canPlaceRoad,
  canPlaceSettlement,
  canPlaceShip,
  canUpgradeCity,
  createBoardState,
  isWaterResource,
  PIECE_LIMITS,
  placeRoad,
  placeSettlement,
  placeShip,
  resolveShipDirection,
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
import { getPlayerDisplayHex, getResourceDisplayHex, setColorModeState, wcagSwatchHtml } from './colorAccessibility.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

const HEX_BADGE_COLORS = {
  holz: '#1b6b3a',
  lehm: '#a8411f',
  schaf: '#6ab029',
  weizen: '#eab308',
  erz: '#64748b',
  wueste: '#d4a359',
  goldfluss: '#eab308',
  meer: '#1d6fd6',
  nebel: '#64748b',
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
    this.scaffoldGroup = new THREE.Group();
    this.scaffoldGroup.visible = false;
    this.scaffoldHexGroup = new THREE.Group();
    this.scaffoldHexGroup.visible = false;
    this.scaffoldOverlayGroup = new THREE.Group();
    this.scaffoldOverlayGroup.visible = false;
    this.activeScaffoldPresetId = null;
    this._activeScaffoldScenarioId = null;
    this._activeScaffoldChainKeys = null;
    this._activeScaffoldLabel = '';
    this._activeScaffoldRoot = null;
    this._scaffoldEntries = [];
    this._scaffoldHexSlots = [];
    this._scaffoldHexRecords = new Map();
    this._scaffoldHarborBadges = [];
    this._scaffoldBounds = null;
    this._scaffoldModeData = null;
    this._blockedScenarioVertices = new Set();
    this._scaffoldLoadSeq = 0;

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
    this.avoidAdjacentExtremeTokens = true;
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
    this.hoveredPiece = null;
    this.showHexTooltips = false;
    this.showPieceTooltips = true;
    this.harborLabelMode = 'off';
    this.showHarborLabels = false;
    this.borderColorMode = 'default';
    this.overviewMode = false;
    this.overviewStyle = 'icons';
    this.overviewHighlight = null;
    this.overviewIconTextures = createOverviewIconTextures();
    this._overviewColoredMats = new Map();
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
    this._billboardHarbors = [];
    this._harborDownRay = new THREE.Raycaster();
    this._hexTooltipProj = new THREE.Vector3();
    this._pieceTooltipProj = new THREE.Vector3();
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
    this._rafId = null;
    this._renderHoldFrames = 2;
    this._isTabHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    this._lastStepPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this._harborSyncDirty = true;
    this._overviewSyncDirty = true;
    this._tooltipsDirty = false;
    this._prevCamPos = new THREE.Vector3();
    this._prevCamTarget = new THREE.Vector3();

    this.initScene();
    this.bindUI();
    this.boot();
  }

  initScene() {
    this.scene = new THREE.Scene();

    const { w: initW, h: initH, aspect: initAspect } = this._getViewportSize();
    this.camera = new THREE.PerspectiveCamera(42, initAspect, 0.25, 900);
    this.camera.position.set(0, 38, 42);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    this.renderer.setSize(initW, initH, false);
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
    this.env = createIslandEnvironment(this.scene, this.sunLight.position, () => this.requestRender(2));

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
      this.ghostGroup,
      this.scaffoldGroup,
      this.scaffoldHexGroup,
      this.scaffoldOverlayGroup
    );
    this.scene.add(this.boardGroup);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.22;
    this.controls.screenSpacePanning = false; // Rechtsklick-Verschieben bleibt horizontal auf Spielebene
    this.controls.minDistance = 16;
    this.controls.maxDistance = 360;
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
      this._harborSyncDirty = true;
      this._overviewSyncDirty = true;
      this._tooltipsDirty = true;
      this.requestRender(1);
    });
  }

  requestRender(frames = 1) {
    if (frames > 0) {
      this._renderHoldFrames = Math.max(this._renderHoldFrames || 0, frames);
    }
    if (!this._isTabHidden && this._rafId === null) {
      this._rafId = requestAnimationFrame(() => this.animate());
    }
  }

  boot() {
    setLang(getLang());
    applyDOMTranslations();
    this.resetCamera(true, this.camViewMode);
    this.gameController = new GameController(this);
    this.gameHooks = this.gameController.getHooks();
    this.sandbox = () => this.gameController.startSandboxMode();
    window.__inselhoff = this;
    document.addEventListener('visibilitychange', () => {
      this._isTabHidden = Boolean(document.hidden);
      if (this._isTabHidden) {
        this._lastStepPerfMs = performance.now();
        if (this._rafId !== null) {
          cancelAnimationFrame(this._rafId);
          this._rafId = null;
        }
        this.gameController?._syncBackgroundHostTicker?.();
      } else {
        this.gameController?._syncBackgroundHostTicker?.();
        this.stepBackgroundAnimations();
        this.clock.getDelta();
        this.requestRender(2);
      }
    });
    this.requestRender(3);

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
          onNeedsRender: () => this.requestRender(2),
          keepBadgesOnScreen: this.gameController?.userPrefs?.keepBadgesOnScreen ?? true,
          showSecretVpHint: this.gameController?.userPrefs?.showSecretVpHint ?? true,
        });
        const { w: vpW, h: vpH } = this._getViewportSize();
        this.cardStage.resize(vpW, vpH);
        this.cardStage.setActionBarRight(this.actionBarPos === 'right');
        this._applyBorderColorPreference();
        this.switchBoardMode('3-4', true);
        this.requestRender(3);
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
    if (this.activeScaffoldPresetId && this._scaffoldModeData) {
      return this._scaffoldModeData;
    }
    return this.assets.boardSlots.modes[this.modeKey];
  }

  getTokenWorldPos(hexId) {
    const mode = this.getModeData();
    const slot = mode?.hexes?.[hexId];
    if (this.overviewMode && !this.overviewHighlight && slot) {
      const zOffset = this.overviewStyle === 'colored' ? 0 : 1.55;
      return new THREE.Vector3(slot.x, (slot.y || 0) + 2.4, slot.z + zOffset);
    }
    const tile = this.boardConfig?.tiles?.[hexId];
    if (!slot || !tile) return new THREE.Vector3(0, 3.8, 0);
    const anchor = this.assets.boardSlots.tokenAnchors[tile.resource] || [0, 3.8, 0];
    const vec = new THREE.Vector3(anchor[0], anchor[1], anchor[2]);
    vec.applyAxisAngle(Y_AXIS, tile.rotationY || 0);
    vec.add(new THREE.Vector3(slot.x, slot.y || 0, slot.z));
    return vec;
  }

  getRobberWorldPos(hexId) {
    const pos = this.getTokenWorldPos(hexId);
    const tile = this.boardConfig?.tiles?.[hexId];
    if (tile && tile.token !== null) {
      pos.y += 0.4;
    }
    return pos;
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
      this._hidePieceTooltip();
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
    const { fromGroup, toGroup, isScaffoldMorph } = this.layoutMorphAnim;
    this.layoutMorphAnim = null;
    if (isScaffoldMorph) {
      if (fromGroup && fromGroup.parent === this.scaffoldGroup) {
        this.scaffoldGroup.remove(fromGroup);
      }
      if (toGroup) {
        resetScaffoldTransforms(toGroup);
        if (toGroup.parent !== this.scaffoldGroup) {
          this.scaffoldGroup.add(toGroup);
        }
      }
      this.markShadowDirty();
      return;
    }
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
    if (this.activeScaffoldPresetId) this.clearScaffoldPreview(false);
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

  _getViewportSize() {
    const w = Math.max(1, this.container?.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, this.container?.clientHeight || window.innerHeight || 720);
    return { w, h, aspect: Math.max(0.25, w / h) };
  }

  _getSafeScreenBounds({ previewStage = null } = {}) {
    const { w: vw, h: vh } = this._getViewportSize();
    const uiScale = this.gameController?._getUiScaleFactor?.() || 1;

    const banner = document.getElementById('phase-banner');
    const util = document.querySelector('.utility-controls');
    const inGame = Boolean(previewStage || (this.cardStage && this.cardStage.active));
    let topPx = inGame ? Math.round(18 * uiScale) : Math.round(58 * uiScale);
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
    const showSandbox = !inGame && Boolean(this.isSandboxMode);
    const isBarRight =
      this.actionBarPos === 'right' &&
      (previewStage ? true : gameBot && !gameBot.classList.contains('hidden'));
    const barBottomReserve = Math.round((vw < 960 ? 185 : 178) * Math.max(0.85, Math.min(1.4, uiScale)));
    const barRightReserve = vw < 960 ? 124 : 118;
    let bottomPx = showSandbox ? vh - 24 : vh - (vw < 960 ? 156 : 114);
    if (inGame) {
      bottomPx = vh - (isBarRight ? barRightReserve : barBottomReserve);
      if (!previewStage && !isBarRight && gameBot && !gameBot.classList.contains('hidden')) {
        const r = gameBot.getBoundingClientRect();
        if (r.height > 0 && r.top > vh * 0.45) {
          bottomPx = Math.min(bottomPx, r.top - 22);
        }
      }
    } else if (gameBot && !gameBot.classList.contains('hidden')) {
      if (isBarRight) {
        bottomPx = vh - 110;
      } else {
        const r = gameBot.getBoundingClientRect();
        if (r.height > 0) bottomPx = Math.min(bottomPx, r.top - 14);
      }
    }

    topPx = Math.min(vh * 0.28, Math.max(16, topPx));
    bottomPx = Math.max(topPx + Math.min(140, vh * 0.35), Math.min(vh - (showSandbox ? 24 : 54), bottomPx));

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
    } else if (inGame && isBarRight && !previewStage && gameBot && !gameBot.classList.contains('hidden')) {
      const r = gameBot.getBoundingClientRect();
      if (r.width > 0 && vw < 1160) {
        const safeRightPx = Math.max(vw * 0.62, r.left - 12);
        const ndcRight = (2 * safeRightPx) / vw - 1;
        ndcHalfW = Math.max(0.55, Math.min(0.92, ndcRight));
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
    const sb = this._scaffoldBounds;
    const halfX = sb ? sb.worldHalfX : isLarge ? 39.5 : 34.5;
    const halfZ = sb ? sb.worldHalfZ : isLarge ? 39.0 : 30.2;
    const flatHalfX = sb ? sb.worldHalfX * 0.72 : isLarge ? 21.0 : 18.5;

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

    const { aspect } = this._getViewportSize();
    const baseAspect = 1.6;
    let targetFov = 42;
    if (aspect < baseAspect) {
      const targetTanH = Math.tan(THREE.MathUtils.degToRad(42 * 0.5)) * baseAspect;
      const halfV = Math.atan(targetTanH / Math.max(0.65, aspect));
      targetFov = Math.min(56, Math.max(42, THREE.MathUtils.radToDeg(halfV * 2)));
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05 || Math.abs(this.camera.aspect - aspect) > 0.001) {
      this.camera.fov = targetFov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalfV = Math.tan(vFov * 0.5);
    const tanHalfH = tanHalfV * aspect;

    const { ndcCenter, ndcHalfH, ndcCenterX, ndcHalfW, isBarRight } = this._getSafeScreenBounds({ previewStage });
    const targetHalfH = ndcHalfH * (isBarRight ? 0.98 : 0.94);
    const maxAbsLimit = isBarRight ? 0.88 : 0.92;
    const targetHalfW = ndcHalfW !== null ? ndcHalfW * 0.94 : maxAbsLimit;
    const elevSin = viewMode === 'top' ? 0.99999 : 0.75;
    const elevCos = viewMode === 'top' ? 0.0004 : 0.6614;

    let d = 100;
    let xShift = 0;
    let zShift = 2.0;
    for (let it = 0; it < 18; it++) {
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
      this.requestRender(2);
      return;
    }
    this.camLerpAnim = null;
    this._programmaticCamMove = true;
    this.camera.position.copy(endPos);
    this.controls.target.copy(endTarget);
    this.controls.update();
    this.camera.updateMatrixWorld(true);
    this._programmaticCamMove = false;
    this.camMovedSinceReset = false;
    this._harborSyncDirty = true;
    this._overviewSyncDirty = true;
    this._tooltipsDirty = true;
    this.requestRender(2);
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
    const maxR = Math.max(
      this.modeKey === '5-6' ? 68 : 54,
      this._scaffoldBounds ? Math.max(this._scaffoldBounds.worldHalfX, this._scaffoldBounds.worldHalfZ) * 1.65 : 0
    );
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
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.requestRender(2);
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
    const { w: snapW, h: snapH } = this._getViewportSize();
    const previewStage = new CardStage({
      scene: this.scene,
      camera: this.camera,
      assets: this.assets,
      modeKey: this.modeKey,
      badgeLayerEl: badgeHostEl || null,
    });
    previewStage.resize(snapW, snapH);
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
    if (active && this.activeScaffoldPresetId) {
      this.clearScaffoldPreview(false);
    }
    this.boardRevealAnim = null;
    this.boardGroup.position.set(0, 0, 0);
    this.boardGroup.scale.setScalar(1);
    const showSandbox = !active && Boolean(this.isSandboxMode);
    document.getElementById('hud-brand')?.classList.toggle('hidden', !showSandbox);
    // Floating station badges replace the old turn indicator banner
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('dice-panel')?.classList.toggle('hidden', !active);
    document.getElementById('hud-game-bottom')?.classList.toggle('hidden', !active);
    if (!active) {
      document.getElementById('turn-feed-panel')?.classList.add('hidden');
      if (!showSandbox) {
        document.getElementById('btn-overview-mode')?.classList.add('hidden');
      }
    }
    if (this.cardStage) this.cardStage.setActive(active);
    this._applyBorderColorPreference();

    document.getElementById('sandbox-controls')?.classList.toggle('hidden', !showSandbox);
    document.getElementById('sandbox-players-panel')?.classList.toggle('hidden', !showSandbox);
    document.getElementById('hud-sandbox-bottom')?.classList.toggle('hidden', !showSandbox);

    if (!this.camMovedSinceReset) {
      this.resetCamera(true, this.camViewMode);
    }
    this._harborSyncDirty = true;
    this._overviewSyncDirty = true;
    this.requestRender(2);
  }

  setActivePlayerAndTool(playerId, tool) {
    this.activePlayerId = playerId;
    this.activeTool = tool;
    this._applyBorderColorPreference();
    this.clearGhost();
    this.refreshBuildIndicators();
  }

  animatePlaceRoad(playerId, edgeId, animate = true) {
    const mode = this.getModeData();
    const edge = mode.edges[edgeId];
    if (!edge) return;
    const mesh = this.assets.clonePlayerPiece(this.assets.road, playerId, false);
    mesh.userData.pieceInfo = { kind: 'road', id: edgeId, playerId };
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

  animatePlaceShip(playerId, edgeId, animate = true, yawOverride = null) {
    const mode = this.getModeData();
    const edge = mode.edges[edgeId];
    if (!edge || !this.assets.ship) return;
    const mesh = this.assets.clonePlayerPiece(this.assets.ship, playerId, false);
    mesh.userData.pieceInfo = { kind: 'ship', id: edgeId, playerId };
    mesh.position.set(edge.mx, edge.my, edge.mz);
    let yaw = yawOverride;
    if (yaw == null) {
      const stored = this.boardState?.ships?.get(edgeId);
      if (stored && stored.fromVid != null && stored.toVid != null && stored.fromVid !== stored.toVid) {
        const vFrom = mode.vertices[stored.fromVid];
        const vTo = mode.vertices[stored.toVid];
        yaw = vFrom && vTo ? Math.atan2(-(vTo.x - vFrom.x), -(vTo.z - vFrom.z)) : edge.yaw;
      } else {
        yaw = resolveShipDirection(this.boardState, mode, playerId, edgeId).yaw;
      }
    }
    mesh.rotation.y = yaw;
    this.pieceGroup.add(mesh);
    this.placedEdgeMeshes.set(edgeId, mesh);
    if (animate) {
      this.startDropAnim({
        mesh,
        targetY: edge.my,
        startOffset: 2.8,
        duration: 0.40,
        onImpact: () => {
          playBrickSnap(1.04);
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
    mesh.userData.pieceInfo = { kind: 'settlement', id: vertexId, playerId };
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
    mesh.userData.pieceInfo = { kind: 'city', id: vertexId, playerId };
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
        tokMesh.visible = true;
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
      .filter((t) => t.token !== null && this.tokenMeshes.has(t.hexId))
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
    if (this.activeScaffoldPresetId && this._blockedScenarioVertices?.size) {
      for (const vid of this._blockedScenarioVertices) {
        this.boardState.blockedVertices.add(vid);
      }
    }
    this.renderInventory();
    this.refreshBuildIndicators();
    this.markShadowDirty();
  }

  shuffleIsland(withSound = true, opts = {}) {
    const {
      avoidAdjacentSameResource = this.avoidAdjacentSameResource,
      avoidAdjacentExtremeTokens = this.avoidAdjacentExtremeTokens,
      animateIntro = false,
      introStartDelay = 0,
      cascadeSound = true,
      hideTokens = false,
      onIntroComplete = null,
      boardConfig = null,
    } = opts;

    this.clearGhost();
    if (this.activeScaffoldPresetId) this.clearScaffoldPreview(false);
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
      : generateShuffledBoard(this.modeKey, mode.hexes, {
          avoidAdjacentSameResource,
          avoidAdjacentExtremeTokens,
        });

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
    this.boardConfig.robberHexId = hexId;

    const targetPos = this.getRobberWorldPos(hexId);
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
      if (hex.isFrameSea) continue;
      const m = new THREE.Mesh(hexGeo, invisMat);
      m.position.set(hex.x, (hex.y || 0) + 2.8, hex.z);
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
    const playerColor = new THREE.Color(
      getPlayerDisplayHex(pid, this.assets.boardSlots.playerColors[pid]?.hex || '#E03131')
    );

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
    } else if (this.activeTool === 'ship') {
      const geo = new THREE.BoxGeometry(1.05, 0.08, 2.85);
      for (const edge of mode.edges) {
        if (isGame) {
          if (!validIds.has(edge.id)) continue;
        } else {
          const res = canPlaceShip(boardState, mode, pid, edge.id, this.enforceRules);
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
        if (!vtx) continue;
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
        if (hex.isFrameSea) continue;
        if (mode.isSeafarers && this.enforceRules && isWaterResource(hex.resource)) continue;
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
    const vtx = mode?.vertices?.[vertexId];
    if (vtx && vtx.hexIds.length > 0) {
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

  setShowPieceTooltips(enabled) {
    this.showPieceTooltips = Boolean(enabled);
    if (!this.showPieceTooltips) {
      this._hidePieceTooltip();
    }
  }

  setShowHarborLabels(modeOrBool) {
    const enabled = modeOrBool === true || modeOrBool === 'billboard' || modeOrBool === 'flat';
    this.harborLabelMode = enabled ? 'billboard' : 'off';
    this.showHarborLabels = enabled;
    this.refreshHarborBadges();
  }

  setBorderColorMode(modeOrBool) {
    const mode =
      modeOrBool === 'distinct' || modeOrBool === 'active_player' || modeOrBool === 'default'
        ? modeOrBool
        : modeOrBool
        ? 'distinct'
        : 'default';
    this.borderColorMode = mode;
    this._applyBorderColorPreference();
  }

  setGraphicsMode(mode) {
    const normalized = mode === 'power_saver' || mode === 'high' ? mode : 'balanced';
    this.graphicsMode = normalized;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.powerSaver = normalized === 'power_saver' ? '1' : '0';
    }
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const nextPixelRatio =
      normalized === 'power_saver' ? 1.0 : normalized === 'high' ? Math.min(dpr, 1.75) : Math.min(dpr, 1.25);
    if (this.renderer) {
      this.renderer.setPixelRatio(nextPixelRatio);
      this._syncViewportSize();
    }
    this.env?.setOceanSimple?.(normalized === 'power_saver');

    const wantShadows = normalized !== 'power_saver';
    const targetMapSize = normalized === 'high' ? 2048 : 1024;
    if (this.renderer && this.sunLight) {
      const prevShadowEnabled = Boolean(this.renderer.shadowMap.enabled);
      const sizeChanged = this.sunLight.shadow.mapSize.width !== targetMapSize;
      this.renderer.shadowMap.enabled = wantShadows;
      this.sunLight.castShadow = wantShadows;
      if (wantShadows && sizeChanged) {
        this.sunLight.shadow.mapSize.set(targetMapSize, targetMapSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
      if (prevShadowEnabled !== wantShadows && this.scene) {
        this.scene.traverse((obj) => {
          if (!obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m) m.needsUpdate = true;
          }
        });
      }
      if (wantShadows) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
    this.requestRender(2);
  }

  setDistinctBorderColor(enabled) {
    this.setBorderColorMode(enabled ? 'distinct' : 'default');
  }

  setColorMode(mode) {
    const normalized = setColorModeState(mode);
    if (!this.assetsReady || !this.assets?.boardSlots) return;
    this.assets.applyColorMode?.(normalized);
    this.gameThumbnails = generateGameThumbnails(this.assets);
    this._rebuildOverviewIcons();
    this._applyOverviewMode();
    this._applyBorderColorPreference();
    this.refreshHarborBadges?.();
    this.renderPlayerPalette?.();
    this.refreshBuildIndicators?.();
    this._hideHexTooltip();
    this._hidePieceTooltip();
    if (this.gameController?.isGameActive || this.gameController?.isSandboxScenarioPreview) {
      this.cardStage?.syncState?.(this.gameController.state, this.gameController.getVisualActivePlayerId());
    }
  }

  _getBorderActivePlayerHex() {
    let pid = null;
    if (this.gameController?.isGameActive || this.gameController?.isSandboxScenarioPreview) {
      pid = this.gameController.getVisualActivePlayerId?.() || this.activePlayerId;
    } else if (this.isSandboxMode) {
      pid = this.activePlayerId;
    }
    if (!pid) return null;
    const statePlayer = this.gameController?.state?.players?.[pid];
    const baseHex = statePlayer?.hex || this.assets?.boardSlots?.playerColors?.[pid]?.hex || null;
    if (!baseHex) return null;
    return getPlayerDisplayHex(pid, baseHex);
  }

  _ensureLayoutRimUniforms(layoutGroup) {
    if (layoutGroup.userData._rimUniforms) return layoutGroup.userData._rimUniforms;
    layoutGroup.updateMatrixWorld(true);
    const invLayout = layoutGroup.matrixWorld.clone().invert();
    const relMat = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const normals = [
      [1, 0],
      [0.5, Math.sqrt(3) / 2],
      [-0.5, Math.sqrt(3) / 2],
      [-1, 0],
      [-0.5, -Math.sqrt(3) / 2],
      [0.5, -Math.sqrt(3) / 2],
    ];
    const instMat = new THREE.Matrix4();
    const objRelMat = new THREE.Matrix4();
    const wallMax = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
    layoutGroup.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const activeMat = obj.userData?.origMat || obj.material;
      const mats = Array.isArray(activeMat) ? activeMat : [activeMat];
      if (!mats.some((m) => m?.name === 'ldraw_33_Trans_Dark_Blue')) return;
      const pos = obj.geometry.attributes.position;
      objRelMat.multiplyMatrices(invLayout, obj.matrixWorld);
      if (obj.isInstancedMesh) {
        const count = obj.count || 0;
        for (let inst = 0; inst < count; inst++) {
          const baseMat = obj.userData?.baseMatrices?.[inst];
          if (baseMat) {
            relMat.multiplyMatrices(objRelMat, baseMat);
          } else {
            obj.getMatrixAt(inst, instMat);
            relMat.multiplyMatrices(objRelMat, instMat);
          }
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(relMat);
            for (let k = 0; k < 6; k++) {
              const proj = normals[k][0] * v.x + normals[k][1] * v.z;
              if (proj > wallMax[k]) wallMax[k] = proj;
            }
          }
        }
      } else {
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(objRelMat);
          for (let k = 0; k < 6; k++) {
            const proj = normals[k][0] * v.x + normals[k][1] * v.z;
            if (proj > wallMax[k]) wallMax[k] = proj;
          }
        }
      }
    });
    const uniforms = {
      uRimActive: { value: 0.0 },
      uRimColor: { value: new THREE.Color('#0055BF') },
      uOrigBlueColor: { value: new THREE.Color('#0055BF') },
      uWallMax: { value: wallMax },
      uBoardInvMatrix: { value: new THREE.Matrix4() },
    };
    layoutGroup.userData._rimUniforms = uniforms;
    return uniforms;
  }

  _attachRimMaskShader(mat, rimUniforms) {
    if (!mat || mat.userData._rimShaderAttached) return;
    mat.userData._rimShaderAttached = true;
    mat.userData._rimUniforms = rimUniforms;
    mat.customProgramCacheKey = () => 'board-outer-rim-mask-v2';
    mat.onBeforeCompile = (shader) => {
      const u = mat.userData._rimUniforms;
      shader.uniforms.uRimActive = u.uRimActive;
      shader.uniforms.uRimColor = u.uRimColor;
      shader.uniforms.uOrigBlueColor = u.uOrigBlueColor;
      shader.uniforms.uWallMax = u.uWallMax;
      shader.uniforms.uBoardInvMatrix = u.uBoardInvMatrix;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform mat4 uBoardInvMatrix;
varying vec2 vRimBoardXZ;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec4 rimLocalPos = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  rimLocalPos = instanceMatrix * rimLocalPos;
#endif
vec4 rimWPos = modelMatrix * rimLocalPos;
vRimBoardXZ = (uBoardInvMatrix * rimWPos).xz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uRimActive;
uniform vec3 uRimColor;
uniform vec3 uOrigBlueColor;
uniform float uWallMax[6];
varying vec2 vRimBoardXZ;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if (uRimActive > 0.5) {
  float d0 = uWallMax[0] - vRimBoardXZ.x;
  float d1 = uWallMax[1] - (0.5 * vRimBoardXZ.x + 0.8660254 * vRimBoardXZ.y);
  float d2 = uWallMax[2] - (-0.5 * vRimBoardXZ.x + 0.8660254 * vRimBoardXZ.y);
  float d3 = uWallMax[3] + vRimBoardXZ.x;
  float d4 = uWallMax[4] - (-0.5 * vRimBoardXZ.x - 0.8660254 * vRimBoardXZ.y);
  float d5 = uWallMax[5] - (0.5 * vRimBoardXZ.x - 0.8660254 * vRimBoardXZ.y);
  float rimDepth = min(min(min(d0, d1), min(d2, d3)), min(d4, d5));
  diffuseColor.rgb = (rimDepth <= 2.004) ? uRimColor : uOrigBlueColor;
}`
        );
    };
    mat.needsUpdate = true;
  }

  _applyBorderColorPreference() {
    if (!this.assets?.layouts) return;
    this.boardGroup?.updateMatrixWorld?.(true);
    const activePlayerHex = this.borderColorMode === 'active_player' ? this._getBorderActivePlayerHex() : null;
    for (const layoutGroup of this.assets.layouts.values()) {
      const rimUniforms = this._ensureLayoutRimUniforms(layoutGroup);
      if (this.boardGroup) {
        rimUniforms.uBoardInvMatrix.value.copy(this.boardGroup.matrixWorld).invert();
      }
      rimUniforms.uRimActive.value = this.borderColorMode === 'active_player' && activePlayerHex ? 1.0 : 0.0;
      if (activePlayerHex) {
        rimUniforms.uRimColor.value.set(activePlayerHex);
      }
      layoutGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        const activeMat = obj.userData?.origMat || obj.material;
        if (!activeMat) return;
        const mats = Array.isArray(activeMat) ? activeMat : [activeMat];
        for (const mat of mats) {
          const isOuterRim = mat.name === 'ldraw_1_Blue' || mat.name === 'ldraw_33_Trans_Dark_Blue';
          const isInnerSea = mat.name === 'ldraw_322_Medium_Azure' || mat.name === 'ldraw_43_Trans_Light_Blue';
          if (!isOuterRim && !isInnerSea) continue;
          const isOpaqueSea = mat.name === 'ldraw_1_Blue' || mat.name === 'ldraw_322_Medium_Azure';
          if (!mat.userData.origColor) {
            mat.userData.origColor = mat.color.clone();
          }
          if (mat.name === 'ldraw_1_Blue') {
            this._attachRimMaskShader(mat, rimUniforms);
            rimUniforms.uOrigBlueColor.value.copy(mat.userData.origColor);
          }
          if (this.borderColorMode === 'active_player' && activePlayerHex) {
            if (mat.name === 'ldraw_33_Trans_Dark_Blue') {
              mat.color.set(activePlayerHex);
            } else {
              mat.color.copy(mat.userData.origColor);
            }
          } else if (this.borderColorMode === 'distinct') {
            mat.color.set(isOpaqueSea ? '#14758C' : '#126480');
          } else {
            mat.color.copy(mat.userData.origColor);
          }
          if (mat.userData._halfTransVariant?.color) {
            mat.userData._halfTransVariant.color.copy(mat.color);
          }
        }
      });
    }
    this.requestRender(2);
  }

  toggleOverviewMode() {
    this.setOverviewMode(!this.overviewMode);
  }

  setOverviewStyle(style) {
    const next = style === 'colored' ? 'colored' : 'icons';
    if (this.overviewStyle === next) return;
    this.overviewStyle = next;
    this._overviewSyncDirty = true;
    this._applyOverviewMode();
    this.requestRender(2);
  }

  setOverviewMode(enabled, highlightFilter = undefined) {
    this.overviewMode = Boolean(enabled);
    if (highlightFilter !== undefined) {
      this.overviewHighlight = highlightFilter;
    }
    this._overviewSyncDirty = true;
    this._applyOverviewMode();
    this.requestRender(2);
  }

  setOverviewHighlight(highlightFilter = null) {
    this.overviewHighlight = highlightFilter;
    this._overviewSyncDirty = true;
    this._applyOverviewMode();
    this.requestRender(2);
  }

  _getHalfTransMat(mat) {
    if (!mat) return mat;
    if (Array.isArray(mat)) return mat.map((m) => this._getHalfTransMat(m));
    if (!mat.userData._halfTransVariant) {
      const clone = mat.clone();
      clone.transparent = true;
      clone.opacity = 0.5;
      if (mat.userData._rimUniforms) {
        this._attachRimMaskShader(clone, mat.userData._rimUniforms);
      }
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

  _getOverviewTerrainColors() {
    return {
      holz: getResourceDisplayHex('holz', '#1d6b3c'),
      lehm: getResourceDisplayHex('lehm', '#b4431e'),
      schaf: getResourceDisplayHex('schaf', '#6fc427'),
      weizen: getResourceDisplayHex('weizen', '#eab308'),
      erz: getResourceDisplayHex('erz', '#707b8a'),
      wueste: getResourceDisplayHex('wueste', '#e4cd9e'),
    };
  }

  _getOverviewResourceMat(resource) {
    const key = resource || 'default';
    if (!this._overviewColoredMats.has(key)) {
      const colors = this._getOverviewTerrainColors();
      const mat = new THREE.MeshStandardMaterial({
        color: colors[key] || '#8f99a3',
        roughness: 0.56,
        metalness: 0.0,
        transparent: true,
        opacity: 0.48,
        depthWrite: true,
        side: THREE.FrontSide,
      });
      this._overviewColoredMats.set(key, mat);
    }
    return this._overviewColoredMats.get(key);
  }

  _rebuildOverviewIcons() {
    for (const mat of this._overviewColoredMats.values()) {
      mat?.dispose?.();
    }
    this._overviewColoredMats.clear();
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

    const tileSideColors = this._getOverviewTerrainColors();

    for (const tile of this.boardConfig.tiles) {
      const slot = mode.hexes[tile.hexId];
      if (!slot) continue;

      const hexPlateGeo = new THREE.CircleGeometry(5.55, 6);
      hexPlateGeo.rotateX(-Math.PI / 2);
      const hexPlate = new THREE.Mesh(hexPlateGeo, this._overviewMutedTerrainMat);
      hexPlate.userData.hexId = tile.hexId;
      hexPlate.userData.resource = tile.resource;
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
      this.overviewStyle !== 'colored' &&
        !this.activeScaffoldPresetId &&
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

    if (this.hexGroup && !this.activeScaffoldPresetId) {
      this.hexGroup.visible = !active;
    }
    if (this.overviewHexGroup && !this.activeScaffoldPresetId) {
      this.overviewHexGroup.visible = active;
      if (active) {
        const useColored = Boolean(this.overviewMode && !hl && this.overviewStyle === 'colored');
        for (const hexPlate of this.overviewHexGroup.children) {
          const hid = hexPlate.userData?.hexId;
          if (
            (hl?.robberFromHexId != null && hid === hl.robberFromHexId) ||
            (hl?.robberToHexId != null && hid === hl.robberToHexId)
          ) {
            hexPlate.material = this._overviewRobberHexMat;
          } else if (useColored) {
            hexPlate.material = this._getOverviewResourceMat(hexPlate.userData?.resource);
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
        this.robberMesh.position.copy(this.getRobberWorldPos(this.boardConfig.robberHexId));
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

    const pxPerStud = 256;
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
      const dotColor = getResourceDisplayHex(harborType, HEX_BADGE_COLORS[harborType] || '#64748b');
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

  _createHarborBadgeEl(harborType, container) {
    const isGeneric = harborType === '3:1';
    const labelText = isGeneric ? t('harbor31Label') : `2:1 ${tRes(harborType).short}`;
    const dotColor = getResourceDisplayHex(harborType, HEX_BADGE_COLORS[harborType] || '#64748b');
    const badgeEl = document.createElement('div');
    badgeEl.className = 'harbor-badge';
    badgeEl.style.setProperty('--hb-color', dotColor);
    if (!isGeneric) {
      const dot = document.createElement('span');
      dot.className = 'hb-dot';
      badgeEl.appendChild(dot);
    }
    const lbl = document.createElement('span');
    lbl.textContent = labelText;
    badgeEl.appendChild(lbl);
    container.appendChild(badgeEl);
    return badgeEl;
  }

  refreshHarborBadges() {
    const container = document.getElementById('harbor-badges');
    if (container) {
      container.innerHTML = '';
      container.classList.add('hidden');
    }
    this._billboardHarbors = [];
    if (!this.harborGroup) return;
    while (this.harborGroup.children.length > 0) {
      const holder = this.harborGroup.children[0];
      holder.traverse((obj) => {
        if (obj.isMesh || obj.isSprite) {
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

    if (this.activeScaffoldPresetId) {
      this.harborGroup.visible = false;
      if (container && Array.isArray(this._scaffoldHarborBadgeDefs) && this._scaffoldHarborBadgeDefs.length > 0) {
        this._scaffoldHarborBadges = this._scaffoldHarborBadgeDefs.map((def) => ({
          el: this._createHarborBadgeEl(def.type, container),
          localPos: new THREE.Vector3(def.x, def.y, def.z),
        }));
      } else {
        this._scaffoldHarborBadges = [];
      }
      this._harborSyncDirty = true;
      this._syncHarborBadges();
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

      if (this.harborLabelMode === 'billboard' && container) {
        const badgeEl = this._createHarborBadgeEl(h.type, container);
        this._billboardHarbors.push({
          el: badgeEl,
          localPos: new THREE.Vector3(placed.x + nx * 1.45, placed.y + 1.25, placed.z + nz * 1.45),
        });
      } else {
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
    }

    this._harborSyncDirty = true;
    this._syncHarborBadges();
    this.markShadowDirty();
  }

  _getBoardCenterStud4Px(vw = window.innerWidth, vh = window.innerHeight) {
    if (!this.camera || !this.boardGroup) return 56;
    if (!this._zoomCamRight) this._zoomCamRight = new THREE.Vector3();
    if (!this._zoomCenterTmp) this._zoomCenterTmp = new THREE.Vector3();
    if (!this._zoomEdgeTmp) this._zoomEdgeTmp = new THREE.Vector3();
    this.boardGroup.updateMatrixWorld(true);
    this._zoomCamRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this._zoomCenterTmp.set(0, 2.5, 0);
    this.boardGroup.localToWorld(this._zoomCenterTmp);
    this._zoomEdgeTmp.copy(this._zoomCenterTmp).addScaledVector(this._zoomCamRight, 4.0);
    this._zoomCenterTmp.project(this.camera);
    this._zoomEdgeTmp.project(this.camera);
    return Math.hypot(
      (this._zoomEdgeTmp.x - this._zoomCenterTmp.x) * 0.5 * vw,
      (this._zoomEdgeTmp.y - this._zoomCenterTmp.y) * 0.5 * vh
    );
  }

  _syncHarborBadges() {
    const container = document.getElementById('harbor-badges');
    const isScaffold = Boolean(this.activeScaffoldPresetId);
    const canShow = Boolean(
      (!isScaffold || this._scaffoldHarborBadges.length > 0) &&
        this.showHarborLabels &&
        this.assetsReady &&
        !this.layoutMorphAnim &&
        this.hexIntroAnims.length === 0 &&
        !this.gameController?.isIntroAnimating
    );
    if (this.harborGroup) {
      this.harborGroup.visible = Boolean(
        !isScaffold && canShow && this.harborLabelMode === 'flat' && this.harborGroup.children.length > 0
      );
    }
    if (!container) return;
    const activeHarbors = isScaffold ? this._scaffoldHarborBadges : this._billboardHarbors;
    const showDom = Boolean(canShow && (isScaffold || this.harborLabelMode === 'billboard') && activeHarbors.length > 0);
    container.classList.toggle('hidden', !showDom);
    if (!showDom) return;

    this.boardGroup.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    if (!this._hbWorldTmp) this._hbWorldTmp = new THREE.Vector3();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scale = THREE.MathUtils.clamp(this._getBoardCenterStud4Px(vw, vh) / 54, 0.24, 1.35);

    for (const item of activeHarbors) {
      const worldPos = this._hbWorldTmp.copy(item.localPos);
      this.boardGroup.localToWorld(worldPos);
      const p = worldPos.project(this.camera);
      if (p.z < -1 || p.z > 1) {
        item.el.style.visibility = 'hidden';
        continue;
      }
      const sx = (p.x * 0.5 + 0.5) * vw;
      const sy = (-p.y * 0.5 + 0.5) * vh;
      item.el.style.visibility = 'visible';
      item.el.style.setProperty('--hb-x', `${sx.toFixed(1)}px`);
      item.el.style.setProperty('--hb-y', `${sy.toFixed(1)}px`);
      item.el.style.setProperty('--hb-scale', scale.toFixed(3));
    }
  }

  _captureScaffoldHexExitAnims() {
    this._stopHexSoundLoop();
    this._clearExitAnims();
    this._scaffoldHexTopMeshes = this._scaffoldHexTopMeshes || new Map();
    if (!this.scaffoldHexGroup || this.scaffoldHexGroup.children.length === 0 || !this._scaffoldHexSlots.length) {
      this.hexIntroAnims = this.hexIntroAnims.filter((a) => !a.isScaffoldHex);
      this.scaffoldHexGroup?.clear();
      this.scaffoldOverlayGroup?.clear();
      this._scaffoldHexRecords.clear();
      this._scaffoldHexTopMeshes.clear();
      this._scaffoldHexSlots = [];
      return 0;
    }

    while (this.scaffoldHexGroup.children.length > 0) {
      this.exitGroup.add(this.scaffoldHexGroup.children[0]);
    }
    const attachedSet = new Set(this._scaffoldHexTopMeshes.values());
    while (this.scaffoldOverlayGroup && this.scaffoldOverlayGroup.children.length > 0) {
      const child = this.scaffoldOverlayGroup.children[0];
      this.exitGroup.add(child);
      if (!attachedSet.has(child)) {
        this.startExitMeshAnim({ mesh: child, liftOffset: 3.4, delay: 0, duration: 0.34 });
      }
    }

    const introByHex = new Map(
      this.hexIntroAnims.filter((a) => a.isScaffoldHex).map((a) => [a.hexId, a])
    );
    this.hexIntroAnims = this.hexIntroAnims.filter((a) => !a.isScaffoldHex);

    const activeSlots = this._scaffoldHexSlots.filter((s) => {
      const ia = introByHex.get(s.hexId);
      return !ia || ia.active;
    });
    if (!activeSlots.length) {
      this.exitGroup.clear();
      this._scaffoldHexRecords.clear();
      this._scaffoldHexTopMeshes.clear();
      this._scaffoldHexSlots = [];
      return 0;
    }

    const orderedExit = activeSlots.slice().sort((a, b) => {
      const da = Math.hypot(a.x, a.z);
      const db = Math.hypot(b.x, b.z);
      return Math.abs(db - da) > 0.5 ? db - da : Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x);
    });

    const stepDelay = Math.min(0.014, 0.16 / Math.max(1, orderedExit.length - 1));
    const dur = 0.36;
    let maxExitEnd = 0;

    orderedExit.forEach((slot, idx) => {
      const records = this._scaffoldHexRecords.get(slot.hexId) || [];
      const topMesh = this._scaffoldHexTopMeshes.get(slot.hexId) || null;
      const activeIntro = introByHex.get(slot.hexId);
      let curY = slot.y;
      if (activeIntro) {
        const p = Math.min(1, activeIntro.elapsed / activeIntro.duration);
        curY = THREE.MathUtils.lerp(activeIntro.startY, activeIntro.targetY, easeInOutCubic(p));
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
    this._scaffoldHexRecords.clear();
    this._scaffoldHexTopMeshes.clear();
    this._scaffoldHexSlots = [];
    return maxExitEnd;
  }

  _getWaterHarborTransform(edgeDir) {
    // Maps screen edge direction from water hex to its coastal neighbor while keeping
    // the octagonal water hex in the 90° grid (0°, ±90°, 180° — no 60° tilt):
    // NW/NE/SW/SE use Left/Right havens (0° / 180°);
    // W/E use straight Middle havens rotated ±90° to face the vertical W (-Z) / E (+Z) bridges.
    switch (edgeDir) {
      case 'NW':
        return { waterRotY: 0, side: 'Left' };
      case 'NE':
        return { waterRotY: 0, side: 'Right' };
      case 'E':
        return { waterRotY: -Math.PI / 2, side: 'Middle' };
      case 'SE':
        return { waterRotY: Math.PI, side: 'Left' };
      case 'SW':
        return { waterRotY: Math.PI, side: 'Right' };
      case 'W':
      default:
        return { waterRotY: Math.PI / 2, side: 'Middle' };
    }
  }

  _buildScaffoldBoardData(tiles, isSeafarers = true) {
    const hexes = tiles.map((t, i) => ({
      id: i,
      x: t.x,
      y: t.y || 0,
      z: t.z,
      resource: t.resource,
      isFrameSea: Boolean(t.isFrameSea),
    }));
    const cornerOrder = ['N', 'NE', 'SE', 'S', 'SW', 'NW'];
    const vertices = [];
    const edges = [];
    const edgeByPair = new Map();

    const getOrAddVertex = (vx, vz, hexId) => {
      let idx = vertices.findIndex((v) => Math.hypot(v.x - vx, v.z - vz) < 0.85);
      if (idx === -1) {
        idx = vertices.length;
        vertices.push({
          id: idx,
          x: vx,
          y: 3.135,
          z: vz,
          hexIds: [],
          adjacentVertexIds: [],
          edgeIds: [],
          harbor: null,
        });
      }
      if (!vertices[idx].hexIds.includes(hexId)) {
        vertices[idx].hexIds.push(hexId);
      }
      return idx;
    };

    for (const h of hexes) {
      if (h.isFrameSea) continue;
      const vIds = cornerOrder.map((ck) => {
        const off = SCREEN_CORNER_LOCAL[ck];
        return getOrAddVertex(h.x + off.dx, h.z + off.dz, h.id);
      });
      for (let k = 0; k < 6; k++) {
        const u = vIds[k];
        const v = vIds[(k + 1) % 6];
        const lo = Math.min(u, v);
        const hi = Math.max(u, v);
        const pairKey = `${lo}_${hi}`;
        let eid = edgeByPair.get(pairKey);
        if (eid === undefined) {
          eid = edges.length;
          edgeByPair.set(pairKey, eid);
          const vu = vertices[lo];
          const vv = vertices[hi];
          edges.push({
            id: eid,
            u: lo,
            v: hi,
            mx: (vu.x + vv.x) * 0.5,
            my: 3.0,
            mz: (vu.z + vv.z) * 0.5,
            yaw: Math.atan2(vv.x - vu.x, vv.z - vu.z),
            hexIds: [],
          });
          vu.edgeIds.push(eid);
          vv.edgeIds.push(eid);
          if (!vu.adjacentVertexIds.includes(hi)) vu.adjacentVertexIds.push(hi);
          if (!vv.adjacentVertexIds.includes(lo)) vv.adjacentVertexIds.push(lo);
        }
        if (!edges[eid].hexIds.includes(h.id)) {
          edges[eid].hexIds.push(h.id);
        }
      }
    }

    const robberTile = tiles.find((t) => t.isRobber && !t.isFrameSea);
    return {
      modeData: {
        isSeafarers,
        hexes,
        vertices,
        edges,
        harbors: [],
      },
      boardConfig: {
        tiles: tiles.map((t, i) => ({
          hexId: i,
          resource: t.resource,
          token: t.token ?? null,
          rotationY: t.rotationY || 0,
          isFrameSea: Boolean(t.isFrameSea),
          hiddenReveal: t.hiddenReveal || null,
        })),
        robberHexId: robberTile ? robberTile.hexId : null,
      },
    };
  }

  async _spawnScaffoldHexes(slots, { animateIntro = true, introStartDelay = 0, cascadeSound = true, scenarioResolved = null } = {}) {
    this.scaffoldHexGroup.clear();
    this.scaffoldOverlayGroup.clear();
    this._scaffoldHexRecords.clear();
    this._scaffoldHexTopMeshes = this._scaffoldHexTopMeshes || new Map();
    this._scaffoldHexTopMeshes.clear();
    this._scaffoldHexSlots = [];
    this._blockedScenarioVertices = new Set();
    this.clearPlacedPieces(false);
    if (!slots.length) return;

    let tiles = [];
    const havenTemplates = new Map();
    if (scenarioResolved) {
      const neededHavens = new Set();
      for (const sl of scenarioResolved.slotList) {
        if (sl.waterHarbor) {
          const { side } = this._getWaterHarborTransform(sl.waterHarbor.edgeDir);
          neededHavens.add(`${harborTypeToHavenKind(sl.waterHarbor.type)}${side}`);
        }
      }
      if (neededHavens.size > 0) {
        const entries = await Promise.all(
          [...neededHavens].map(async (k) => [k, await this.assets.loadScaffoldingHaven(k)])
        );
        for (const [k, tpl] of entries) {
          if (tpl) havenTemplates.set(k, tpl);
        }
      }

      for (const sl of scenarioResolved.slotList) {
        if (sl.empty) continue;
        let rotationY = 0;
        if (sl.waterHarbor) {
          rotationY = this._getWaterHarborTransform(sl.waterHarbor.edgeDir).waterRotY;
        } else if (sl.resource === 'nebel' || sl.resource === 'goldfluss') {
          rotationY = -Math.PI / 2;
        } else if (sl.resource !== 'meer') {
          rotationY = Math.floor(Math.random() * 4) * (Math.PI / 2);
        }
        tiles.push({
          hexId: tiles.length,
          x: sl.x,
          y: sl.y,
          z: sl.z,
          resource: sl.resource,
          token: sl.token ?? null,
          isRobber: Boolean(sl.isRobber),
          isPirate: Boolean(sl.isPirate),
          isPirateFrame: Boolean(sl.isPirateFrame),
          isFrameSea: Boolean(sl.isFrameSea),
          waterHarbor: sl.waterHarbor || null,
          hiddenReveal: sl.hiddenReveal || null,
          rotationY,
        });
      }
    } else {
      const desertCount = slots.length >= 19 ? Math.max(1, Math.round(slots.length / 22)) : 0;
      const basePool = ['weizen', 'schaf', 'holz', 'lehm', 'erz'];
      const bag = [];
      for (let i = 0; i < desertCount; i++) bag.push('wueste');
      for (let i = bag.length; i < slots.length; i++) {
        bag.push(basePool[(i - desertCount) % basePool.length]);
      }
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        const hasDupNeighbor = slots.some(
          (other, oi) =>
            oi < i &&
            bag[oi] === bag[i] &&
            Math.hypot(other.x - s.x, other.z - s.z) < 13.0
        );
        if (!hasDupNeighbor) continue;
        for (let k = i + 1; k < slots.length; k++) {
          if (bag[k] !== bag[i]) {
            [bag[i], bag[k]] = [bag[k], bag[i]];
            break;
          }
        }
      }
      tiles = slots.map((s, hexId) => ({
        hexId,
        x: s.x,
        y: s.y,
        z: s.z,
        resource: bag[hexId],
        token: null,
        isRobber: false,
        isFrameSea: false,
        waterHarbor: null,
        rotationY:
          bag[hexId] === 'goldfluss'
            ? -Math.PI / 2
            : Math.floor(Math.random() * 4) * (Math.PI / 2),
      }));
    }

    this._scaffoldHexSlots = tiles;
    const isScaffoldSeafarers = Boolean(
      scenarioResolved ||
        tiles.some((t) => isWaterResource(t.resource)) ||
        /^(sf|ep|custom)/.test(String(this.activeScaffoldPresetId || ''))
    );
    const { modeData, boardConfig } = this._buildScaffoldBoardData(tiles, isScaffoldSeafarers);
    this._scaffoldModeData = modeData;
    this.boardConfig = boardConfig;
    this.boardState = createBoardState(this.assets.boardSlots.playerColors);
    this.rebuildColliders();

    const tilesByResource = new Map();
    for (const tile of tiles) {
      if (!tilesByResource.has(tile.resource)) tilesByResource.set(tile.resource, []);
      tilesByResource.get(tile.resource).push(tile);
      this._scaffoldHexRecords.set(tile.hexId, []);
    }

    const dummy = new THREE.Object3D();
    for (const [resource, resTiles] of tilesByResource.entries()) {
      const hexTemplate = this.assets.hexes.get(resource);
      if (!hexTemplate) continue;
      hexTemplate.updateMatrixWorld(true);
      hexTemplate.traverse((obj) => {
        if (!obj.isMesh) return;
        const isTrans = Boolean(obj.material?.transparent);
        const im = new THREE.InstancedMesh(obj.geometry, obj.material, resTiles.length);
        for (let i = 0; i < resTiles.length; i++) {
          const tile = resTiles[i];
          dummy.position.set(tile.x, tile.y, tile.z);
          dummy.rotation.set(0, tile.rotationY, 0);
          dummy.scale.setScalar(animateIntro ? 0 : 1);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
          this._scaffoldHexRecords
            .get(tile.hexId)
            .push({ im, idx: i, slot: tile, rotationY: tile.rotationY });
        }
        im.instanceMatrix.needsUpdate = true;
        im.frustumCulled = false;
        im.castShadow = !isTrans;
        im.receiveShadow = true;
        if (isTrans) im.renderOrder = obj.renderOrder || 3;
        this.scaffoldHexGroup.add(im);
      });
    }

    // Interactive robber for Seafarers scenario (moves via Robber tool)
    if (boardConfig.robberHexId != null) {
      if (!this.robberMesh) {
        this.robberMesh = this.assets.cloneRobber(false);
        this.robberMesh.rotation.y = -Math.PI / 2;
        this.pieceGroup.add(this.robberMesh);
      }
      this.placeRobberAtHex(boardConfig.robberHexId, false);
      this.robberMesh.scale.set(1, 1, 1);
      this.robberMesh.visible = true;
    } else if (this.robberMesh) {
      this.robberMesh.visible = false;
    }

    // Update hex collider heights to match scaffold terrain anchors
    for (const tile of boardConfig.tiles) {
      const colMesh = this.hexCollidersByHex.get(tile.hexId);
      const slot = modeData.hexes[tile.hexId];
      if (!colMesh || !slot) continue;
      const h = Math.max(4.6, this.getTokenWorldPos(tile.hexId).y - (slot.y || 0) + 0.55);
      colMesh.scale.y = h;
      colMesh.position.y = (slot.y || 0) + h * 0.5;
    }

    // Build attached tokens & water-hex cutout harbors per hex + standalone vertex/edge overlays
    const tokenAnchors = this.assets.boardSlots?.tokenAnchors || {};
    const badgeDefs = [...(scenarioResolved?.assembly?.outerHarborBadges || [])];

    for (const tile of tiles) {
      const needsTop = Boolean(tile.token != null || tile.waterHarbor || tile.isPirate || tile.isPirateFrame);
      if (!needsTop) continue;
      const topGroup = new THREE.Group();
      topGroup.position.set(tile.x, tile.y, tile.z);
      topGroup.visible = !animateIntro;

      const anchorArr = tokenAnchors[tile.resource] || [0, 4.6, 0];
      const anchorLocal = new THREE.Vector3(anchorArr[0], anchorArr[1], anchorArr[2]).applyAxisAngle(
        Y_AXIS,
        tile.rotationY
      );

      if (tile.isPirate || tile.isPirateFrame) {
        const pirateTpl = this.assets.chips?.get('pirate');
        if (pirateTpl) {
          const pm = pirateTpl.clone(true);
          pm.position.copy(anchorLocal);
          pm.rotation.y = -Math.PI / 2;
          topGroup.add(pm);
        }
      }

      if (tile.token != null) {
        const tokTpl = this.assets.tokens.get(tile.token);
        if (tokTpl) {
          const tokMesh = tokTpl.clone(true);
          tokMesh.position.copy(anchorLocal);
          tokMesh.rotation.y = -Math.PI / 2;
          topGroup.add(tokMesh);
        }
      }

      if (tile.waterHarbor) {
        const { waterRotY, side } = this._getWaterHarborTransform(tile.waterHarbor.edgeDir);
        const havenKey = `${harborTypeToHavenKind(tile.waterHarbor.type)}${side}`;
        const havenTpl = havenTemplates.get(havenKey);
        if (havenTpl) {
          const harborPivot = new THREE.Group();
          harborPivot.rotation.y = waterRotY;
          const havenGrp = this.assets.cloneLayoutStrip(havenTpl);
          havenGrp.position.set(2.0, 2.6, 0.0);
          havenGrp.rotation.y = -Math.PI / 2;
          harborPivot.add(havenGrp);
          topGroup.add(harborPivot);
        }
        const localBadge = new THREE.Vector3(1.6, 5.2, 0.0).applyAxisAngle(Y_AXIS, waterRotY);
        badgeDefs.push({
          x: tile.x + localBadge.x,
          y: tile.y + localBadge.y,
          z: tile.z + localBadge.z,
          type: tile.waterHarbor.type,
        });
      }

      this.scaffoldOverlayGroup.add(topGroup);
      this._scaffoldHexTopMeshes.set(tile.hexId, topGroup);
    }

    for (const ov of scenarioResolved?.overlays || []) {
      if (ov.kind === 'vpChip') {
        const vpTpl = this.assets.chips?.get('vp');
        if (vpTpl) {
          const m = vpTpl.clone(true);
          m.position.set(ov.x, 3.14, ov.z);
          m.rotation.y = -Math.PI / 2;
          this.scaffoldOverlayGroup.add(m);
        }
      } else if (ov.kind === 'villageToken') {
        const fabTpl = this.assets.chips?.get('fabric');
        let tokY = 3.2;
        if (fabTpl) {
          const fm = fabTpl.clone(true);
          fm.position.set(ov.x, 3.14, ov.z);
          fm.rotation.y = -Math.PI / 2;
          this.scaffoldOverlayGroup.add(fm);
          tokY = 3.14 + 0.8;
        }
        const tokTpl = this.assets.tokens.get(ov.token);
        if (tokTpl) {
          const m = tokTpl.clone(true);
          m.position.set(ov.x, tokY, ov.z);
          m.rotation.y = -Math.PI / 2;
          this.scaffoldOverlayGroup.add(m);
        }
      } else if (ov.kind === 'pirateFortress') {
        const vtx = modeData.vertices.find((v) => Math.hypot(v.x - ov.x, v.z - ov.z) < 0.85);
        if (vtx) {
          this._blockedScenarioVertices.add(vtx.id);
          this.boardState.blockedVertices.add(vtx.id);
        }
        const plainTpl = this.assets.plainChip;
        const pirateTpl = this.assets.chips?.get('pirate');
        const chipH = 0.8;
        if (plainTpl) {
          for (let sIdx = 0; sIdx < 3; sIdx++) {
            const cm = this.assets.clonePlayerPiece(plainTpl, ov.playerId, false);
            cm.position.set(ov.x, 3.14 + sIdx * chipH, ov.z);
            cm.rotation.y = -Math.PI / 2;
            this.scaffoldOverlayGroup.add(cm);
          }
        }
        if (pirateTpl) {
          const pm = pirateTpl.clone(true);
          pm.position.set(ov.x, 3.14 + 3 * chipH, ov.z);
          pm.rotation.y = -Math.PI / 2;
          this.scaffoldOverlayGroup.add(pm);
        }
      } else if (ov.kind === 'piece') {
        const vtx = modeData.vertices.find((v) => Math.hypot(v.x - ov.x, v.z - ov.z) < 0.85);
        if (vtx && ov.pieceKind === 'settlement') {
          const variant = placeSettlement(this.boardState, ov.playerId, vtx.id);
          this.animatePlaceSettlement(ov.playerId, vtx.id, variant, false);
        } else {
          const tpl = ov.pieceKind === 'city' ? this.assets.cities[0] : this.assets.settlements[0];
          if (tpl) {
            const m = this.assets.clonePlayerPiece(tpl, ov.playerId, false);
            m.position.set(ov.x, 3.14, ov.z);
            m.rotation.y = Math.atan2(-ov.x, -ov.z);
            this.scaffoldOverlayGroup.add(m);
          }
        }
      } else if (ov.kind === 'shipEdge') {
        const edge = modeData.edges.find((e) => Math.hypot(e.mx - ov.x, e.mz - ov.z) < 0.85);
        if (edge) {
          const dir = resolveShipDirection(this.boardState, modeData, ov.playerId, edge.id);
          placeShip(this.boardState, ov.playerId, edge.id, dir);
          this.animatePlaceShip(ov.playerId, edge.id, false, dir.yaw);
        }
      }
    }

    this._scaffoldHarborBadgeDefs = badgeDefs;
    this.refreshHarborBadges();
    this.renderInventory();
    this.refreshBuildIndicators();

    if (!animateIntro) {
      this.markShadowDirty();
      return;
    }

    const orderedTiles = tiles.slice().sort((a, b) => {
      const da = Math.hypot(a.x, a.z);
      const db = Math.hypot(b.x, b.z);
      return Math.abs(da - db) > 0.5 ? da - db : Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x);
    });

    const stepDelay = Math.min(0.068, 1.55 / Math.max(1, orderedTiles.length - 1));
    if (cascadeSound && introStartDelay <= 0) {
      this._hexSoundLoop = startLongBrickCascadeLoop(0.08);
    }

    orderedTiles.forEach((tile, orderIdx) => {
      const records = this._scaffoldHexRecords.get(tile.hexId) || [];
      const topMesh = this._scaffoldHexTopMeshes.get(tile.hexId) || null;
      const startY = tile.y + 4.4;
      const isFirst = orderIdx === 0 && introStartDelay <= 0;
      if (topMesh) {
        topMesh.visible = isFirst;
        if (isFirst) {
          topMesh.position.y = startY;
          topMesh.scale.set(0.08, 0.08, 0.08);
        } else {
          topMesh.scale.set(0.001, 0.001, 0.001);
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
        isScaffoldHex: true,
        hexId: tile.hexId,
        records,
        topMesh,
        baseTopY: topMesh ? tile.y : 0,
        baseTopScale: topMesh ? new THREE.Vector3(1, 1, 1) : null,
        targetY: tile.y,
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
            this._syncHarborBadges();
            this.markShadowDirty();
          }
        },
      });
    });
  }

  _revealFogHex(hexId, staggerDelay = 0) {
    const mode = this.getModeData();
    const tile = this.boardConfig?.tiles?.[hexId];
    const slotTile = this._scaffoldHexSlots?.[hexId];
    const modeHex = mode?.hexes?.[hexId];
    if (!tile || !modeHex || tile.resource !== 'nebel') return null;

    const fallbackPool = ['holz', 'schaf', 'weizen', 'lehm', 'erz', 'goldfluss', 'meer'];
    const fallbackTokens = [3, 4, 5, 6, 8, 9, 10, 11];
    const picked = tile.hiddenReveal || slotTile?.hiddenReveal;
    const revealedResource =
      picked?.resource || fallbackPool[Math.floor(Math.random() * fallbackPool.length)];
    const revealedToken =
      isWaterResource(revealedResource) || revealedResource === 'wueste'
        ? null
        : picked?.token ?? fallbackTokens[Math.floor(Math.random() * fallbackTokens.length)];

    const newRotY =
      revealedResource === 'meer'
        ? 0
        : revealedResource === 'goldfluss'
          ? -Math.PI / 2
          : Math.floor(Math.random() * 4) * (Math.PI / 2);

    tile.resource = revealedResource;
    tile.token = revealedToken;
    tile.rotationY = newRotY;
    tile.hiddenReveal = null;
    if (slotTile) {
      slotTile.resource = revealedResource;
      slotTile.token = revealedToken;
      slotTile.rotationY = newRotY;
      slotTile.hiddenReveal = null;
    }
    modeHex.resource = revealedResource;

    const baseY = modeHex.y || 0;
    const exitDelay = staggerDelay;
    const exitDuration = 0.36;

    // 1) Animate the live fog hex departing upward using exact board-switch hexExitAnims
    const oldRecs = this._scaffoldHexRecords.get(hexId) || [];
    if (oldRecs.length > 0) {
      this.hexExitAnims.push({
        records: oldRecs,
        topMesh: null,
        baseTopY: 0,
        baseTopScale: null,
        startY: baseY,
        targetY: baseY + 4.1,
        delay: exitDelay,
        elapsed: 0,
        duration: exitDuration,
        active: exitDelay <= 0,
      });
      if (exitDelay <= 0) {
        playBrickSnap(1.06);
      } else {
        setTimeout(() => playBrickSnap(1.06), Math.round(exitDelay * 1000));
      }
    }

    // 2) Create revealed terrain hex (completely hidden at scale 0 until exit clears)
    const hexTemplate = this.assets.hexes.get(revealedResource);
    const startY = baseY + 4.4;
    const newRecords = [];
    if (hexTemplate) {
      hexTemplate.updateMatrixWorld(true);
      hexTemplate.traverse((obj) => {
        if (!obj.isMesh) return;
        const isTrans = Boolean(obj.material?.transparent);
        const im = new THREE.InstancedMesh(obj.geometry, obj.material, 1);
        im.setMatrixAt(0, this._morphZeroMat);
        im.instanceMatrix.needsUpdate = true;
        im.frustumCulled = false;
        im.castShadow = !isTrans;
        im.receiveShadow = true;
        if (isTrans) im.renderOrder = obj.renderOrder || 3;
        this.scaffoldHexGroup.add(im);
        newRecords.push({
          im,
          idx: 0,
          slot: slotTile || modeHex,
          rotationY: newRotY,
        });
      });
    }
    this._scaffoldHexRecords.set(hexId, newRecords);

    // Update collider height for tooltips & robber targeting on the revealed hex
    const colMesh = this.hexCollidersByHex.get(hexId);
    if (colMesh) {
      const h = Math.max(4.6, this.getTokenWorldPos(hexId).y - baseY + 0.55);
      colMesh.scale.y = h;
      colMesh.position.y = baseY + h * 0.5;
    }

    // 3) Queue exact board-switch hexIntroAnims drop + subsequent number chip drop
    const introDelay = exitDelay + exitDuration + 0.04;
    const introDuration = 0.54;
    let tokMesh = null;
    let anchorLocal = null;
    if (revealedToken != null) {
      const tokTpl = this.assets.tokens.get(revealedToken);
      if (tokTpl) {
        const tokenAnchors = this.assets.boardSlots?.tokenAnchors || {};
        const anchorArr = tokenAnchors[revealedResource] || [0, 4.6, 0];
        anchorLocal = new THREE.Vector3(anchorArr[0], anchorArr[1], anchorArr[2]).applyAxisAngle(
          Y_AXIS,
          newRotY
        );
        const topGroup = new THREE.Group();
        topGroup.position.set(modeHex.x, baseY, modeHex.z);
        tokMesh = tokTpl.clone(true);
        tokMesh.position.copy(anchorLocal);
        tokMesh.rotation.y = -Math.PI / 2;
        topGroup.add(tokMesh);
        this.scaffoldOverlayGroup.add(topGroup);
        this._scaffoldHexTopMeshes.set(hexId, topGroup);

        this.startDropAnim({
          mesh: tokMesh,
          targetY: anchorLocal.y,
          startOffset: 3.1,
          delay: introDelay + introDuration * 0.72,
          duration: 0.32,
          onImpact: () => {
            playBrickSnap(1.14);
            this.markShadowDirty();
          },
        });
      }
    }

    this.hexIntroAnims.push({
      isScaffoldHex: true,
      hexId,
      records: newRecords,
      topMesh: null,
      baseTopY: 0,
      baseTopScale: null,
      targetY: baseY,
      startY,
      delay: introDelay,
      elapsed: 0,
      duration: introDuration,
      active: false,
      onActivate: () => {
        playBrickSnap(1.18);
      },
      onLand: () => {
        playBrickSnap(0.90);
        this.markShadowDirty();
      },
    });

    return { resource: revealedResource, token: revealedToken };
  }

  _revealAdjacentFogHexesForEdge(edgeId) {
    const mode = this.getModeData();
    const edge = mode?.edges?.[edgeId];
    if (!edge) return [];
    const adjHexIds = new Set([
      ...(mode.vertices[edge.u]?.hexIds || []),
      ...(mode.vertices[edge.v]?.hexIds || []),
    ]);
    const revealedList = [];
    let revealIdx = 0;
    for (const hId of adjHexIds) {
      if (this.boardConfig?.tiles?.[hId]?.resource === 'nebel') {
        const res = this._revealFogHex(hId, revealIdx * 0.12);
        if (res) {
          revealedList.push(res);
          revealIdx += 1;
        }
      }
    }
    return revealedList;
  }

  async showSeafarersScenario(scenarioId, options = {}) {
    const scenario = getSeafarersScenario(scenarioId);
    if (!scenario) return;
    const meta = await this.assets.loadScaffoldingMeta();
    const resolved = resolveSeafarersScenario(scenario, meta, {
      shuffleHarbors: Boolean(options.shuffleHarbors),
    });
    this._activeScaffoldScenarioId = scenario.id;
    await this.showScaffoldChain(scenario.id, scenario.chain, scenario.label, {
      scenarioResolved: resolved,
      harborsOnly: Boolean(options.harborsOnly),
    });
  }

  async shuffleScaffoldHarbors() {
    if (this._activeScaffoldScenarioId) {
      await this.showSeafarersScenario(this._activeScaffoldScenarioId, {
        shuffleHarbors: true,
        harborsOnly: false,
      });
      return;
    }
    if (!this.activeScaffoldPresetId || !this._activeScaffoldChainKeys?.length) return;
    await this.showScaffoldChain(
      this.activeScaffoldPresetId,
      this._activeScaffoldChainKeys,
      this._activeScaffoldLabel || '',
      { harborsOnly: true }
    );
  }

  async showScaffoldChain(presetId, rawChainKeys, label = '', options = {}) {
    const seq = ++this._scaffoldLoadSeq;
    const harborsOnly = Boolean(options?.harborsOnly);
    const scenarioResolved = options?.scenarioResolved || null;
    if (!scenarioResolved) {
      this._activeScaffoldScenarioId = null;
    }
    const meta = await this.assets.loadScaffoldingMeta();
    if (seq !== this._scaffoldLoadSeq) return;

    // Resolve shorthand like 77f -> 77_flip, case-insensitive match against meta.strips
    const stripKeys = Object.keys(meta?.strips || {});
    const resolveKey = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) return null;
      if (meta.strips[cleaned]) return cleaned;
      const upper = cleaned.toUpperCase();
      if (meta.strips[upper]) return upper;
      const flipMatch = cleaned.match(/^(\d{2})(?:f|_?flip)$/i);
      if (flipMatch && meta.strips[`${flipMatch[1]}_flip`]) return `${flipMatch[1]}_flip`;
      return stripKeys.find((k) => k.toLowerCase() === cleaned.toLowerCase()) || null;
    };

    const resolvedKeys = rawChainKeys.map(resolveKey).filter(Boolean);
    if (!resolvedKeys.length) return;

    const assembly = scenarioResolved
      ? scenarioResolved.assembly
      : planScaffoldAssembly(resolvedKeys, meta, { presetId });
    const uniqueStripKeys = [...new Set(assembly.stripPlacements.map((s) => s.key))];
    const uniqueBorderKeys = [...new Set(assembly.borderPlacements.map((b) => b.borderKey))];
    const uniqueHavenKeys = [
      ...new Set([
        ...assembly.apexPlacements.map((a) => a.havenKey),
        ...assembly.harborPlacements.map((h) => h.havenKey),
      ]),
    ];

    await Promise.all([
      ...uniqueStripKeys.map((k) => this.assets.loadScaffoldingStrip(k)),
      ...uniqueBorderKeys.map((k) => this.assets.loadScaffoldingBorder(k)),
      ...uniqueHavenKeys.map((k) => this.assets.loadScaffoldingHaven(k)),
    ]);
    if (seq !== this._scaffoldLoadSeq) return;

    this.clearGhost();
    this._finishLayoutMorph();

    const prevRoot = this._activeScaffoldRoot || null;
    const prevEntries = Array.isArray(this._scaffoldEntries) ? this._scaffoldEntries : [];
    const hadPrev = Boolean(prevRoot && prevEntries.length > 0 && prevRoot.parent === this.scaffoldGroup);
    const exitDur = hadPrev && !harborsOnly ? this._captureScaffoldHexExitAnims() : 0;

    const nextRoot = new THREE.Group();
    const nextEntries = [];

    const addPiece = (template, item) => {
      const grp = this.assets.cloneLayoutStrip(template);
      grp.position.set(item.x, item.y, item.z);
      if (item.rotY) {
        grp.rotation.y = item.rotY;
      }
      grp.updateMatrix();
      nextRoot.add(grp);
      nextEntries.push({ key: item.key, matchKey: item.matchKey, group: grp });
    };

    for (const sp of assembly.stripPlacements) {
      const template = await this.assets.loadScaffoldingStrip(sp.key);
      addPiece(template, sp);
    }
    for (const bp of assembly.borderPlacements) {
      const template = await this.assets.loadScaffoldingBorder(bp.borderKey);
      addPiece(template, bp);
    }
    for (const ap of assembly.apexPlacements) {
      const template = await this.assets.loadScaffoldingHaven(ap.havenKey);
      addPiece(template, ap);
    }
    for (const hp of assembly.harborPlacements) {
      const template = await this.assets.loadScaffoldingHaven(hp.havenKey);
      addPiece(template, hp);
    }

    const hexSlots = assembly.hexSlots;
    const { minX, maxX, minZ, maxZ } = assembly.bounds;

    if (!hadPrev) {
      this.scaffoldGroup.clear();
    }
    this.scaffoldGroup.add(nextRoot);
    this._activeScaffoldRoot = nextRoot;
    this._scaffoldEntries = nextEntries;

    const localHalfX = Math.max(12, (maxX - minX) * 0.5);
    const localHalfZ = Math.max(12, (maxZ - minZ) * 0.5);
    const prevHalfX = this._scaffoldBounds ? this._scaffoldBounds.worldHalfZ / 1.12 : 0;
    const prevHalfZ = this._scaffoldBounds ? this._scaffoldBounds.worldHalfX / 1.12 : 0;
    const normR = Math.max(28, localHalfX, localHalfZ, prevHalfX, prevHalfZ);

    this.activeScaffoldPresetId = presetId;
    this._activeScaffoldChainKeys = [...resolvedKeys];
    this._activeScaffoldLabel = label;
    // boardGroup is rotated 90° around Y, so local X maps to world Z and local Z maps to world X
    this._scaffoldBounds = {
      worldHalfX: localHalfZ * 1.12,
      worldHalfZ: localHalfX * 1.12,
    };

    if (this.currentLayoutMesh) this.currentLayoutMesh.visible = false;
    this.hexGroup.visible = false;
    this.overviewHexGroup.visible = false;
    this.overviewRobberArrowGroup.visible = false;
    this.overviewIconGroup.visible = false;
    this.harborGroup.visible = false;
    this.tokenGroup.visible = false;
    this.pieceGroup.visible = true;
    this.indicatorGroup.visible = true;
    this.ghostGroup.visible = true;
    this.scaffoldGroup.visible = true;
    this.scaffoldHexGroup.visible = true;
    this.scaffoldOverlayGroup.visible = true;

    const plan = buildScaffoldMorphPlan(hadPrev ? prevEntries : [], nextEntries);
    const prevStripCount = prevEntries.filter((e) => !(e.matchKey || '').includes(':')).length;
    const isExpanding = assembly.stripPlacements.length >= prevStripCount;
    const touchedFrom = new Set();
    const touchedTo = new Set();

    const sliding = [];
    for (const pair of plan.matchedBricks) {
      const { start, end } = pair;
      start.im.setMatrixAt(start.idx, this._morphZeroMat);
      touchedFrom.add(start.im);

      this._morphDummyMat.compose(start.pos, start.quat, start.scale);
      end.im.setMatrixAt(end.idx, this._morphDummyMat);
      touchedTo.add(end.im);

      const centerProx = THREE.MathUtils.clamp(Math.abs(start.worldX) / normR, 0, 1);
      const t0 = isExpanding ? 0.10 + centerProx * 0.06 : 0.22 + (1 - centerProx) * 0.06;
      sliding.push({ start, end, t0, dur: 0.46 });
    }

    const departing = plan.unmatchedFrom.map((item) => {
      const radial = THREE.MathUtils.clamp(Math.hypot(item.worldX, item.worldZ) / normR, 0, 1);
      const layerTopFirst = 1 - THREE.MathUtils.clamp((item.pos.y + 0.2) / 3.8, 0, 1);
      const t0 = harborsOnly
        ? radial * 0.18
        : isExpanding
          ? radial * 0.08
          : (0.55 * layerTopFirst + 0.45 * radial) * 0.16;
      return {
        item,
        t0,
        dur: 0.24,
        liftH: harborsOnly ? 4.8 : isExpanding ? 4.4 : 5.4,
      };
    });

    const arriving = plan.unmatchedTo.map((item) => {
      item.im.setMatrixAt(item.idx, this._morphZeroMat);
      touchedTo.add(item.im);
      const layerNorm = THREE.MathUtils.clamp((item.pos.y + 0.2) / 3.8, 0, 1);
      const distNorm = THREE.MathUtils.clamp(Math.hypot(item.worldX, item.worldZ) / normR, 0, 1);
      const order = 0.55 * layerNorm + 0.45 * distNorm;
      const t0 = harborsOnly
        ? 0.28 + distNorm * 0.36
        : hadPrev
          ? isExpanding
            ? 0.34 + order * 0.34
            : 0.56 + order * 0.16
          : order * 0.52;
      return {
        item,
        t0,
        dur: 0.26,
        dropH: harborsOnly ? 5.2 : isExpanding ? 5.6 : 4.8,
      };
    });

    for (const im of touchedFrom) im.instanceMatrix.needsUpdate = true;
    for (const im of touchedTo) im.instanceMatrix.needsUpdate = true;

    const morphDelay = hadPrev && exitDur > 0 ? exitDur + 0.06 : 0;
    const morphDuration = harborsOnly ? 0.95 : hadPrev ? 1.90 : 1.15;
    const pauseAfterMorph = hadPrev ? 0.14 : 0.08;
    this.layoutMorphAnim = {
      isScaffoldMorph: true,
      fromGroup: hadPrev ? prevRoot : null,
      toGroup: nextRoot,
      sliding,
      departing,
      arriving,
      delay: morphDelay,
      elapsed: 0,
      duration: morphDuration,
    };

    this._clearMorphSoundTimers();
    const delayMs = Math.round(morphDelay * 1000);
    const sched = (ms, fn) => {
      this._morphSoundTimers.push(setTimeout(fn, ms));
    };
    if (harborsOnly) {
      sched(delayMs + 40, () => playBrickSnap(1.02));
      sched(delayMs + 420, () => playBrickSnap(0.92));
      sched(delayMs + 820, () => playBrickSnap(1.14));
    } else {
      sched(delayMs + 15, () => playBrickSnap(isExpanding ? 0.96 : 1.08));
      sched(delayMs + 140, () => playBrickSnap(isExpanding ? 0.88 : 1.0));
      this._morphSoundLoop = startLongBrickCascadeLoop(morphDelay + 0.18);
      if (hadPrev) {
        sched(delayMs + (isExpanding ? 1080 : 1320), () => playBrickSnap(0.76));
        sched(delayMs + (isExpanding ? 1150 : 1390), () => playBrickSnap(0.86));
        sched(delayMs + 1860, () => playBrickSnap(1.16));
      } else {
        sched(delayMs + 820, () => playBrickSnap(0.95));
        sched(delayMs + 1120, () => playBrickSnap(1.16));
      }

      const introStartDelay = morphDelay + morphDuration + pauseAfterMorph;
      await this._spawnScaffoldHexes(hexSlots, {
        animateIntro: true,
        introStartDelay,
        cascadeSound: true,
        scenarioResolved,
      });
    }

    this._updateShadowBounds(Math.max(48, Math.ceil(normR * 1.45)));
    if (!harborsOnly) {
      this.resetCamera(false, this.camViewMode, hadPrev ? 1.65 : 0.75, morphDelay);
    }
    this.markShadowDirty();
    const havenCount = assembly.harborPlacements.filter((h) => h.havenKey !== 'NoHaven').length +
      assembly.apexPlacements.filter((a) => a.havenKey === 'CornerWithHaven').length;
    if (label) {
      this.setStatus(`Gerüst-Vorschau: ${label} (${resolvedKeys.join(' → ')}, ${havenCount} Häfen)`);
    }
  }

  clearScaffoldPreview(restoreView = true) {
    const wasActive = Boolean(this.activeScaffoldPresetId);
    this._scaffoldLoadSeq++;
    if (this.layoutMorphAnim?.isScaffoldMorph) {
      this._finishLayoutMorph();
    }
    this._stopHexSoundLoop();
    this._clearExitAnims();
    this.hexIntroAnims = this.hexIntroAnims.filter((a) => !a.isScaffoldHex);
    this.activeScaffoldPresetId = null;
    this._activeScaffoldScenarioId = null;
    this._activeScaffoldChainKeys = null;
    this._activeScaffoldLabel = '';
    this._activeScaffoldRoot = null;
    this._scaffoldEntries = [];
    this._scaffoldHexSlots = [];
    this._scaffoldHexRecords.clear();
    this._scaffoldHexTopMeshes?.clear?.();
    this._scaffoldHarborBadgeDefs = [];
    this._scaffoldHarborBadges = [];
    this._scaffoldBounds = null;
    this._scaffoldModeData = null;
    this._blockedScenarioVertices = new Set();
    if (this.scaffoldGroup) {
      this.scaffoldGroup.clear();
      this.scaffoldGroup.visible = false;
    }
    if (this.scaffoldHexGroup) {
      this.scaffoldHexGroup.clear();
      this.scaffoldHexGroup.visible = false;
    }
    if (this.scaffoldOverlayGroup) {
      this.scaffoldOverlayGroup.clear();
      this.scaffoldOverlayGroup.visible = false;
    }
    if (this.currentLayoutMesh) this.currentLayoutMesh.visible = true;
    this.hexGroup.visible = true;
    this.tokenGroup.visible = true;
    this.pieceGroup.visible = true;
    this.indicatorGroup.visible = true;
    this.ghostGroup.visible = true;
    this._updateShadowBounds(this.modeKey === '5-6' ? 62 : 48);
    if (restoreView) {
      this.boardConfig = null;
      this.clearPlacedPieces(false);
      this.rebuildColliders();
      this.shuffleIsland(false);
    }
    this._applyOverviewMode();
    this._syncHarborBadges();
    this.refreshBuildIndicators();
    if (restoreView) {
      this.resetCamera(false, this.camViewMode, 0.35);
    }
    if (wasActive && !restoreView) {
      this.gameController?._renderSandboxScenarios?.();
    }
    this.markShadowDirty();
  }

  _hideHexTooltip() {
    this.hoveredHexId = null;
    const el = document.getElementById('hex-hover-tooltip');
    if (el) el.classList.add('hidden');
  }

  _hidePieceTooltip() {
    this.hoveredPiece = null;
    const el = document.getElementById('piece-hover-tooltip');
    if (el) el.classList.add('hidden');
  }

  _syncPieceTooltipPosition() {
    const el = document.getElementById('piece-hover-tooltip');
    if (!el) return;
    if (
      !this.showPieceTooltips ||
      !this.hoveredPiece ||
      !this.hoveredPiece.mesh?.parent ||
      !this.pieceGroup?.visible ||
      this.boardRevealAnim ||
      this.layoutMorphAnim ||
      this.gameController?.isIntroAnimating
    ) {
      this._hidePieceTooltip();
      return;
    }
    const { mesh, kind } = this.hoveredPiece;
    mesh.updateMatrixWorld(true);
    const yOffset = kind === 'city' ? 1.85 : kind === 'settlement' ? 1.4 : 0.72;
    const worldPos = this._pieceTooltipProj;
    mesh.getWorldPosition(worldPos);
    worldPos.y += yOffset;
    const pos = worldPos.clone().project(this.camera);
    if (pos.z < -1 || pos.z > 1) {
      el.classList.add('hidden');
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = (pos.x * 0.5 + 0.5) * vw;
    const sy = (-pos.y * 0.5 + 0.5) * vh - 6;
    const pieceTipScale = THREE.MathUtils.clamp(this._getBoardCenterStud4Px(vw, vh) / 52, 0.35, 1.4);
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
    el.style.setProperty('--piece-tip-scale', pieceTipScale.toFixed(3));
    el.classList.remove('hidden');
  }

  _updatePieceTooltipFromRay() {
    if (
      !this.showPieceTooltips ||
      !this.pieceGroup ||
      !this.pieceGroup.visible ||
      this.pieceGroup.children.length === 0 ||
      this.boardRevealAnim ||
      this.layoutMorphAnim ||
      this.gameController?.isIntroAnimating
    ) {
      this._hidePieceTooltip();
      return false;
    }
    const hits = this.raycaster.intersectObjects(this.pieceGroup.children, true);
    let foundMesh = null;
    let foundInfo = null;
    for (const h of hits) {
      let cur = h.object;
      while (cur && cur !== this.pieceGroup) {
        if (cur.userData?.pieceInfo) {
          foundMesh = cur;
          foundInfo = cur.userData.pieceInfo;
          break;
        }
        cur = cur.parent;
      }
      if (foundInfo) break;
    }
    if (!foundMesh || !foundInfo) {
      this._hidePieceTooltip();
      return false;
    }
    const el = document.getElementById('piece-hover-tooltip');
    if (!el) return false;
    const { playerId, kind, id } = foundInfo;
    const gs =
      this.gameController?.isGameActive || this.gameController?.isSandboxScenarioPreview
        ? this.gameController.state
        : null;
    const pObj = gs?.players?.[playerId];
    const playerName = pObj?.name || tColor(playerId);
    const baseHex = pObj?.hex || this.assets?.boardSlots?.playerColors?.[playerId]?.hex || '#94a3b8';
    const dispHex = getPlayerDisplayHex(playerId, baseHex);

    const prev = this.hoveredPiece;
    if (
      !prev ||
      prev.kind !== kind ||
      prev.id !== id ||
      prev.playerId !== playerId ||
      prev.dispHex !== dispHex ||
      prev.playerName !== playerName ||
      el.classList.contains('hidden')
    ) {
      this.hoveredPiece = { mesh: foundMesh, kind, id, playerId, dispHex, playerName };
      el.style.setProperty('--hex-badge-color', dispHex);
      el.innerHTML = wcagSwatchHtml(playerId, dispHex);
      const lbl = document.createElement('span');
      lbl.className = 'hht-label';
      lbl.textContent = playerName;
      el.appendChild(lbl);
    }
    this._syncPieceTooltipPosition();
    return true;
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

    const pos = worldCenter.clone().project(this.camera);
    if (pos.z < -1 || pos.z > 1) {
      el.classList.add('hidden');
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = (pos.x * 0.5 + 0.5) * vw;
    const sy = (-pos.y * 0.5 + 0.5) * vh;
    const hexTipScale = THREE.MathUtils.clamp(this._getBoardCenterStud4Px(vw, vh) / 55, 0.32, 2.6);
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
      const dotHex = getResourceDisplayHex(tile.resource, HEX_BADGE_COLORS[tile.resource] || '#64748b');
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
    this.requestRender(1);
  }

  updateHover(clientX, clientY) {
    if (this.cardStage && this.cardStage.active) {
      const cardHit = this.cardStage.handlePointerMove(clientX, clientY, this.renderer.domElement);
      this.renderer.domElement.style.cursor = cardHit ? 'pointer' : '';
      if (cardHit) {
        this.clearGhost();
        this._hideHexTooltip();
        this._hidePieceTooltip();
        this._isRobberPeekHovered = false;
        return;
      }
    } else if (this.renderer) {
      this.renderer.domElement.style.cursor = '';
    }

    if (!this.boardConfig || !this.assets.boardSlots) {
      this._hideHexTooltip();
      this._hidePieceTooltip();
      this._isRobberPeekHovered = false;
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const pieceHovered = this._updatePieceTooltipFromRay();
    if (pieceHovered) {
      this._hideHexTooltip();
    } else {
      this._updateHexTooltipFromRay();
    }
    this._updateRobberPeekHoverFromRay();

    const mode = this.getModeData();

    if (this.activeTool === 'inspect') {
      this.clearGhost();
      return;
    }

    let targets = [];
    if (this.activeTool === 'road' || this.activeTool === 'ship') targets = this.edgeColliders;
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
    } else if (this.activeTool === 'ship') {
      const edge = mode.edges[id];
      const check = isGame
        ? this.gameHooks.validateHover('ship', id)
        : canPlaceShip(stateObj, mode, activePid, id, this.enforceRules);
      if (!check.ok || !this.assets.ship) return;
      const ghost = this.assets.clonePlayerPiece(this.assets.ship, activePid, true);
      const dir = resolveShipDirection(stateObj, mode, activePid, id);
      this.ghostBaseY = edge.my;
      ghost.position.set(edge.mx, edge.my + 0.95, edge.mz);
      ghost.rotation.y = dir.yaw;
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
      const hexSlot = mode.hexes[id];
      const robberBlockedByWater = Boolean(mode.isSeafarers && this.enforceRules && isWaterResource(hexSlot?.resource));
      const check = isGame
        ? this.gameHooks.validateHover('robber', id)
        : { ok: !hexSlot?.isFrameSea && !robberBlockedByWater && id !== this.boardConfig.robberHexId };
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
      const ghost = this.assets.cloneRobber(true);
      const pos = this.getRobberWorldPos(id);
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

    if (this.activeTool === 'road' || this.activeTool === 'ship') {
      const ids = isGame
        ? this.gameHooks.getValidTargets(this.activeTool)
        : mode.edges
            .filter((e) =>
              (this.activeTool === 'ship'
                ? canPlaceShip(this.boardState, mode, this.activePlayerId, e.id, this.enforceRules)
                : canPlaceRoad(this.boardState, mode, this.activePlayerId, e.id, this.enforceRules)
              ).ok
            )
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
        : mode.hexes
            .filter(
              (h) =>
                !h.isFrameSea &&
                !(mode.isSeafarers && this.enforceRules && isWaterResource(h.resource)) &&
                h.id !== this.boardConfig.robberHexId
            )
            .map((h) => h.id);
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

    const formatRevealedStatus = (revealedList) =>
      revealedList
        .map((r) => {
          const label = tRes(r.resource).label || RESOURCE_LABELS[r.resource] || r.resource;
          return r.token != null ? `${label} (${r.token})` : label;
        })
        .join(', ');

    if (this.activeTool === 'road') {
      const check = canPlaceRoad(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return false;
      }
      placeRoad(this.boardState, this.activePlayerId, id);
      this.animatePlaceRoad(this.activePlayerId, id, true);
      const revealedList = this._revealAdjacentFogHexesForEdge(id);
      if (revealedList.length > 0) {
        this.setStatus(`🌫️ ${formatRevealedStatus(revealedList)}`);
      } else {
        this.setStatus(t('sbPlacedRoad', { name: tColor(this.activePlayerId) }));
      }
      this.gameController?.onSandboxPiecePlaced?.('road', this.activePlayerId, id);
    } else if (this.activeTool === 'ship') {
      const check = canPlaceShip(this.boardState, mode, this.activePlayerId, id, this.enforceRules);
      if (!check.ok) {
        this.setStatus(`⛔ ${tRuleReason(check.reason)}`);
        return false;
      }
      const dir = resolveShipDirection(this.boardState, mode, this.activePlayerId, id);
      placeShip(this.boardState, this.activePlayerId, id, dir);
      this.animatePlaceShip(this.activePlayerId, id, true, dir.yaw);

      const revealedList = this._revealAdjacentFogHexesForEdge(id);
      if (revealedList.length > 0) {
        this.setStatus(`🌫️ ${formatRevealedStatus(revealedList)}`);
      } else {
        this.setStatus(t('sbPlacedShip', { name: tColor(this.activePlayerId) }));
      }
      this.gameController?.onSandboxPiecePlaced?.('ship', this.activePlayerId, id);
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
      const hexSlot = mode.hexes[id];
      if (!hexSlot || hexSlot.isFrameSea || id === this.boardConfig.robberHexId) return false;
      if (mode.isSeafarers && this.enforceRules && isWaterResource(hexSlot.resource)) return false;
      this.clearGhost();
      if (!this.robberMesh) {
        this.robberMesh = this.assets.cloneRobber(false);
        this.robberMesh.rotation.y = -Math.PI / 2;
        this.pieceGroup.add(this.robberMesh);
      }
      this.robberMesh.visible = true;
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
    if (!container || !this.assets?.boardSlots?.playerColors) return;
    container.innerHTML = '';
    for (const [pid, info] of Object.entries(this.assets.boardSlots.playerColors)) {
      const hex = getPlayerDisplayHex(pid, info.hex);
      const btn = document.createElement('button');
      btn.className = `player-chip${pid === this.activePlayerId ? ' active' : ''}`;
      btn.innerHTML = `${wcagSwatchHtml(pid, hex)}<span>${tColor(pid)}</span>`;
      btn.addEventListener('click', () => {
        this.activePlayerId = pid;
        document.querySelectorAll('.player-chip').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        this._applyBorderColorPreference();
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

    const isSeafarers = Boolean(this.getModeData()?.isSeafarers);
    const shipRow = isSeafarers
      ? `<div class="inv-row">
        <span>${t('sbInvShips')}</span>
        <strong>${p.availableShips ?? PIECE_LIMITS.ships} / ${PIECE_LIMITS.ships}</strong>
      </div>`
      : '';

    el.innerHTML = `
      <div class="inv-row">
        <span>${t('sbInvRoads')}</span>
        <strong>${p.availableRoads} / ${PIECE_LIMITS.roads}</strong>
      </div>
      ${shipRow}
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
    const { w, h, aspect } = this._getViewportSize();
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.cardStage) {
      this.cardStage.resize(w, h);
      this.cardStage.setActionBarRight(this.actionBarPos === 'right');
    }
    this.gameController?._syncExpandedDiceScale?.();
    if (!this.camMovedSinceReset) {
      this.resetCamera(true, this.camViewMode);
    }
    this._harborSyncDirty = true;
    this._overviewSyncDirty = true;
    this._tooltipsDirty = true;
    this.requestRender(2);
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
      if (this._activeScaffoldScenarioId) {
        this.showSeafarersScenario(this._activeScaffoldScenarioId, {
          shuffleHarbors: true,
          harborsOnly: false,
        });
        return;
      }
      if (this.activeScaffoldPresetId && this._activeScaffoldChainKeys?.length) {
        this.showScaffoldChain(
          this.activeScaffoldPresetId,
          this._activeScaffoldChainKeys,
          this._activeScaffoldLabel || ''
        );
        return;
      }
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
        if (e.isPrimary === false) {
          if (this._handDragControlsPaused || this.cardStage?.isHandDragging?.()) {
            this._handDragControlsPaused = false;
            if (this.controls) this.controls.enabled = true;
            this.cardStage?.cancelHandDrag?.();
          }
          return;
        }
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
      this._hidePieceTooltip();
      if (!this.cardStage?.isHandDragging?.()) {
        this.cardStage?.clearHover();
      }
      this.requestRender(1);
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
        this._hidePieceTooltip();
        this._isRobberPeekHovered = false;
        return;
      }
      if (this.pointerDownPos) return; // Skip raycasting while orbiting camera
      if (this.cardStage && this.cardStage.active) {
        const hit = this.cardStage.handlePointerMove(e.clientX, e.clientY, canvas);
        canvas.style.cursor = hit ? 'pointer' : '';
      }
      this.pendingPointer = { x: e.clientX, y: e.clientY };
      this.requestRender(1);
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
      const tapThresh = e.pointerType === 'touch' ? 14 : 6;
      if (dist < tapThresh) {
        this.handleBoardClick(e.clientX, e.clientY);
      }
    });
    canvas.addEventListener('pointerleave', () => {
      this.pendingPointer = null;
      this._isRobberPeekHovered = false;
      if (this.cardStage) this.cardStage.clearHover();
      this.clearGhost();
      this._hideHexTooltip();
      this._hidePieceTooltip();
      this.requestRender(1);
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

  _stepSceneAnimations(dt, vpW, vpH) {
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
        this._harborSyncDirty = true;
        this._overviewSyncDirty = true;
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
    }

    if (this.cardStage && this.cardStage.active) {
      this.cardStage.update(dt, vpW, vpH);
    }
  }

  stepBackgroundAnimations() {
    const now = performance.now();
    const prev = this._lastStepPerfMs || now;
    this._lastStepPerfMs = now;
    const hasAnim = Boolean(
      this.camLerpAnim ||
        this.boardRevealAnim ||
        this.layoutMorphAnim ||
        this.hexExitAnims.length > 0 ||
        this.meshExitAnims.length > 0 ||
        this.hexIntroAnims.length > 0 ||
        this.dropAnims.length > 0 ||
        this.robberAnim ||
        (this.cardStage && this.cardStage.active && this.cardStage.isAnimationBusy())
    );
    if (!hasAnim) return;

    const { w: vpW, h: vpH } = this._getViewportSize();
    let rem = Math.min(1.5, Math.max(0.016, (now - prev) / 1000));
    let guard = 30;
    while (rem > 0.001 && guard-- > 0) {
      const stepDt = Math.min(0.05, rem);
      rem -= stepDt;
      if (this.camLerpAnim) {
        const ca = this.camLerpAnim;
        if (ca.delay > 0) {
          ca.delay -= stepDt;
        } else {
          ca.elapsed += stepDt;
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
      }
      this._stepSceneAnimations(stepDt, vpW, vpH);
    }
  }

  animate() {
    this._rafId = null;
    if (this._isTabHidden) return;
    this._lastStepPerfMs = performance.now();
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    const { w: vpW, h: vpH } = this._getViewportSize();

    if (this.pendingPointer && !this.pointerDownPos) {
      const { x, y } = this.pendingPointer;
      this.pendingPointer = null;
      this.updateHover(x, y);
      this._tooltipsDirty = true;
    }

    this._prevCamPos.copy(this.camera.position);
    this._prevCamTarget.copy(this.controls.target);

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
    const camMoved =
      this._prevCamPos.distanceToSquared(this.camera.position) > 1e-8 ||
      this._prevCamTarget.distanceToSquared(this.controls.target) > 1e-8;
    if (this.env) this.env.update(dt);

    this._stepSceneAnimations(dt, vpW, vpH);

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

    if (
      !this.robberAnim &&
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
        const basePos = this.getRobberWorldPos(rHex);
        const ease = easeInOutCubic(this._robberPeekAmt);
        this.robberMesh.position.set(basePos.x, basePos.y + ease * 2.35, basePos.z);

        if (this._robberPeekAmt === 0 || this._robberPeekAmt === 1) {
          this.markShadowDirty();
        }
      }
    }
    if (camMoved || this._tooltipsDirty) {
      this._tooltipsDirty = false;
      if (this.hoveredHexId !== null) {
        this._syncHexTooltipPosition();
      }
      if (this.hoveredPiece) {
        this._syncPieceTooltipPosition();
      }
      if (this.gameController?._hoveredAwardState) {
        this.gameController._syncAwardHoverTooltipPosition();
      }
    }
    if (this.showHarborLabels && (camMoved || this._harborSyncDirty)) {
      this._harborSyncDirty = false;
      this._syncHarborBadges();
    }
    if (this.overviewMode && (camMoved || this._overviewSyncDirty)) {
      this._overviewSyncDirty = false;
      this._syncOverviewIconsVisibility();
    }

    const hasBoardShadowAnim = Boolean(
      this.boardRevealAnim ||
        (this.layoutMorphAnim && this.layoutMorphAnim.delay <= 0) ||
        this.hexIntroAnims.some((a) => a.active) ||
        this.hexExitAnims.some((a) => a.active) ||
        this.meshExitAnims.some((a) => a.active) ||
        this.dropAnims.some((a) => a.delay <= 0) ||
        this.robberAnim ||
        (this._robberPeekAmt > 0 && this._robberPeekAmt < 1) ||
        (this.cardStage && this.cardStage.hasBoardShadowMotion())
    );
    if (hasBoardShadowAnim) {
      this.markShadowDirty();
    }

    this.renderer.autoClear = false;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.cardStage && this.cardStage.active) {
      this.renderer.clearDepth();
      this.renderer.render(this.cardStage.handScene, this.cardStage.handCamera);
    }

    if (this._renderHoldFrames > 0) {
      this._renderHoldFrames -= 1;
    }
    const robberTarget = this._isRobberPeekHovered ? 1 : 0;
    const hasOngoingMotion = Boolean(
      camMoved ||
        this.camLerpAnim ||
        this.boardRevealAnim ||
        this.layoutMorphAnim ||
        this.hexIntroAnims.length > 0 ||
        this.hexExitAnims.length > 0 ||
        this.meshExitAnims.length > 0 ||
        this.dropAnims.length > 0 ||
        this.robberAnim ||
        Math.abs(robberTarget - this._robberPeekAmt) > 1e-4 ||
        this.indicatorMeshes.length > 0 ||
        this.currentGhost ||
        this.pendingPointer ||
        (this.cardStage && this.cardStage.active && this.cardStage.hasActiveVisualMotion())
    );
    if (hasOngoingMotion || this._renderHoldFrames > 0) {
      this.requestRender(0);
    }
  }
}

new InselbauerApp();
