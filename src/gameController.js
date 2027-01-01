// Game Controller für Phase 2: Startwurf, Fragezeichen-Aufdecken, 2W6-Fokuswürfel, 15s-Handel & Bot-KI
import { DicePhysicsEngine } from './dicePhysics.js';
import {
  playDiceImpact,
  playRobberThud,
  playBrickSnap,
  playCardSound,
  playPayoutSound,
  playStealSound,
  playTradeSound,
  playDevCardSound,
  playAwardSound,
  playTurnSound,
  playUndoSound,
  playVictorySound,
  playEmoteSound,
  preloadEmoteSounds,
  setEmoteSoundsEnabled,
  setSoundEnabled,
  isSoundEnabled,
  initBackgroundMusic,
  setMusicStateChangeListener,
  getMusicState,
  setMusicEnabled,
  setMusicVolume,
  nextMusicTrack,
  prevMusicTrack,
} from './sound.js';
import { SUPPORTED_LANGS, applyDOMTranslations, isAutoColorName, setLang, t, tAward, tColor, tCountWord, tDev, tOrdinal, tRes } from './i18n.js';
import {
  getContrastInk,
  getPlayerDisplayHex,
  getPlayerLineDash,
  getPlayerSymbol,
  normalizeColorMode,
  setColorModeState,
  wcagSwatchHtml,
} from './colorAccessibility.js';
import { IslandNet, normalizeNetTransportMode } from './net.js';
import { SEAFARERS_SCENARIOS } from './seafarersScenarios.js';
import {
  EMOTE_CATALOG,
  EMOTE_BY_ID,
  getEmoteAssetUrl,
  getEmoteLabel,
  createEmotePopupNode,
} from './emotes.js';
import {
  sanitizePlayerName,
  serializeBoardConfig,
  serializeGameStateForPlayer,
  deserializeGameState,
  serializeAuthoritativeState,
  deserializeAuthoritativeState,
  encodeSaveSnapshotBase64,
  decodeSaveSnapshotBase64,
  personalizeEventForPlayer,
} from './mpSync.js';
import {
  RESOURCES,
  RESOURCE_META,
  BUILD_COSTS,
  DEV_CARD_META,
  canAfford,
  emptyHand,
  totalCards,
  createGameState,
  getActivePlayerId,
  getActivePlayer,
  getTurnOwnerId,
  getPlayerScore,
  getPlayerHarbors,
  getPlayerTradeRates,
  getValidRoadEdges,
  getValidSettlementVertices,
  getValidCityVertices,
  getPlayableDevCards,
  computePlayerLongestRoadDetail,
  canBuildRoadAt,
  canBuildSettlementAt,
  canUpgradeCityAt,
  canPlaceRobberAtHex,
  applyStarterRoll,
  performFoundingSettlement,
  performFoundingRoad,
  applyDiceRoll,
  performDiscard,
  performMoveRobber,
  performStealCard,
  performBuildRoad,
  performBuildSettlement,
  performUpgradeCity,
  performBuyDevCard,
  performPlayDevCard,
  resolveYearOfPlenty,
  resolveMonopoly,
  performBankTrade,
  canExecuteBankTradeSelection,
  performBankTradeSelection,
  performPlayerTrade,
  endTurn,
} from './gameEngine.js';
import {
  chooseBotFoundingSettlement,
  chooseBotFoundingRoad,
  chooseBotDiscard,
  chooseBotRobberHex,
  chooseBotStealVictim,
  chooseBotFreeRoadEdge,
  decideBotNextAction,
  evaluateBotTradeOffer,
  scoreVertexForBot,
} from './botAI.js';

const COLOR_ORDER = ['rot', 'blau', 'weiss', 'orange', 'gruen', 'lila'];
const TIMER_OPTIONS = [0, 15, 30, 45, 60, 90, 120];
const LS_CLIENT_ID = 'hexhaven_client_id_v1';
const LS_OFFLINE_SAVE = 'hexhaven_offline_save_v1';
const LS_HOST_SAVE = 'hexhaven_online_host_v1';
const LS_GUEST_SAVE = 'hexhaven_online_guest_v1';
const LS_OFFLINE_SAVES = 'hexhaven_offline_saves_v2';
const LS_HOST_SAVES = 'hexhaven_online_hosts_v2';
const LS_GUEST_SAVES = 'hexhaven_online_guests_v2';
const MAX_SAVED_MATCHES = 25;
const BOT_TIMING = {
  TURN_START: 1050,
  DICE_HOLD: 1050,
  POST_ROLL: 1350,
  BETWEEN_ACTIONS: 1700,
  FOUNDING_SETTLE: 950,
  FOUNDING_ROAD: 900,
  ROBBER_ACTION: 1300,
  STARTER_ROLL: 800,
  DEV_ANNOUNCE: 2450,
};

export class GameController {
  constructor(app) {
    this.app = app;
    this.isGameActive = false;
    this.state = null;
    this.diceEngine = null;
    this.isRollingDice = false;
    this.isRevealingTokens = false;
    this.isIntroAnimating = false;
    this.botToken = 0;
    this._matchSeq = 0;
    this._guestRollSeq = 0;
    this._pendingDiceResultTimer = null;
    this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    clearTimeout(this._diceEnlargeTimer);
    this._diceHoldBanner = null;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._lastDiceExpanded = null;
    this._diceResizeTimer = null;
    this._turnTimerInterval = null;
    this._turnTimerKey = '';
    this._emoteCooldownUntil = 0;
    this._emoteCooldownInterval = null;
    this._emoteSentCount = 0;
    this._emoteMatchSeq = -1;
    this._hostEmoteStats = new Map();
    this._activeEmoteTimers = new Map();
    this._emotePickerBuilt = false;
    this._botEmoteCooldowns = new Map();
    this._recentEmoteLocks = new Map();
    this._botDryStreak = new Map();
    this._botLastAwardHolders = { road: null, army: null };
    this._humanIdleTurnKey = '';
    this._humanIdleEmoteTimer = null;
    this._turnTimerDeadline = 0;
    this._turnTimerSecondsLeft = 0;
    this._robberHint = '';
    this._hoverRobberHint = '';
    this._robberHintTimer = null;
    this.turnFeedGroups = [];
    this.app.isSandboxMode = false;
    this.isUiScalePreview = false;
    this._previewScaleDraft = 100;
    this._previewSampleState = null;
    this.isSandboxScenarioPreview = false;
    this._sandboxPickFlip = false;
    this._sandboxFreeRoads = 0;
    this._sandboxWaitRobber = false;
    this._turnActivePid = null;
    this._turnActiveStartMs = 0;
    this._confettiAnimId = null;
    this._victoryShownMatchSeq = -1;
    this._quitConfirmUntil = 0;
    this._quitConfirmTimer = null;
    this._goActiveTab = 'overview';
    this._keyboardMode = false;
    this._activeSaveId = null;
    this.isSandboxHostLobbyPreview = false;
    this.isSandboxGuestLobbyPreview = false;
    this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;

    this.userPrefs = this._loadUserPrefs();
    setLang(this.userPrefs.lang);
    applyDOMTranslations();
    setSoundEnabled(this.userPrefs.soundEnabled);
    initBackgroundMusic({
      enabled: this.userPrefs.musicEnabled,
      volume: (Number(this.userPrefs.musicVolume ?? 35)) / 100,
    });
    setMusicStateChangeListener((st) => {
      if (st && typeof st.enabled === 'boolean' && this.userPrefs.musicEnabled !== st.enabled) {
        this.userPrefs.musicEnabled = st.enabled;
        this._saveUserPrefs();
      }
      this._syncMusicSettingsUI();
    });
    document.getElementById('game-build-bar')?.classList.toggle('hide-costs', !this.userPrefs.showBuildCosts);
    document.getElementById('game-build-bar')?.classList.toggle('show-counts', Boolean(this.userPrefs.showPieceCounts));
    this.app.setActionBarPosition?.(this.userPrefs.actionBarPos, false);
    this.app.setShowHexTooltips?.(this.userPrefs.showHexTooltips);
    this.app.setShowPieceTooltips?.(this.userPrefs.showPieceTooltips);
    this.app.cardStage?.setShowSecretVpHint?.(this.userPrefs.showSecretVpHint);
    this.app.setShowHarborLabels?.(this.userPrefs.harborLabelMode);
    this.app.setBorderColorMode?.(this.userPrefs.borderColorMode);
    setColorModeState(this.userPrefs.colorMode);
    this.app.setColorMode?.(this.userPrefs.colorMode);
    this.app.setOverviewStyle?.(this.userPrefs.overviewStyle);
    this.app.setGraphicsMode?.(this.userPrefs.graphicsMode);
    this._applyUiScale(this.userPrefs.uiScale);
    this._netDebugTimer = null;
    this._syncNetDebugOverlay();
    this._renderSandboxScenarios();

    // Setup Draft
    const savedDiff = ['easy', 'medium', 'hard', 'pro', 'grandmaster'].includes(this.userPrefs.botDifficulty)
      ? this.userPrefs.botDifficulty
      : 'medium';
    this.setupDraft = {
      modeKey: '3-4',
      winVp: 10,
      discardLimit: 7,
      turnTimerSec: 0,
      useSpecialBuildPhase: true,
      hideTokensInFounding: false,
      balancedTerrain: true,
      balancedNumbers: true,
      friendlyRobber: false,
      allowKnightAfterSeven: false,
      hideBankCounts: false,
      allowRoadThroughSettlements: false,
      noSplitLongestRoad: false,
      removePlayedProgressCards: true,
      bankShortageSinglePlayerPayout: true,
      strictTradeBeforeBuild: false,
      allowSmallGroupOnBigBoard: false,
      fullTurnHistory: false,
      botDifficulty: savedDiff,
      slots: [
        { id: 'rot', name: tColor('rot'), isBot: false },
        { id: 'blau', name: tColor('blau'), isBot: true },
        { id: 'weiss', name: tColor('weiss'), isBot: true },
        { id: 'orange', name: tColor('orange'), isBot: true },
      ],
    };

    // Host Rule Profiles (persisted in localStorage; excludes modeKey & botDifficulty)
    this.ruleProfiles = this._loadRuleProfiles();
    this._profilesEditMode = false;
    this._profilesSaveOpen = false;
    this._advRulesExpanded = false;
    this._applyDefaultRuleProfileToDraft();

    // Modal & Live Trade state
    this.discardDraft = emptyHand();
    this._submittedDiscardKey = null;
    this.tradeTab = 'player';
    this.bankGiveRes = 'holz';
    this.bankGetRes = 'erz';
    this.tradeRecipientId = 'ALL'; // 'ALL' = an alle senden, oder einzelne playerId
    this.playerTradeOffer = emptyHand();
    this.playerTradeRequest = emptyHand();
    this.liveTrade = null;
    this.counterTradeActorId = null;

    this.devPickMode = null;
    this.devPickChosen = [];

    // Serverless P2P Multiplayer State
    this.net = null;
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.setupPlayTab = 'home';
    this.mpView = null;
    this.mpRoomCode = null;
    this.mpNetKind = 'online';
    this.mpIsPublic = false;
    this.mpCapacity = 4;
    this.mpHumans = [];
    this.mpBotColors = [];
    this.mpPeerToColor = new Map();
    this.mpColorToPeer = new Map();
    this.mpGuestInfo = null;
    this.mpSeatClients = {};
    this.mpIsRecoveryLobby = false;
    this.mpRecoverySave = null;
    this.mpRecoverySeats = [];
    this.mpPendingRecoveryPeers = new Map();
    this.mpPendingMidGamePeers = new Map();
    this.mpPendingDisconnects = [];
    this.mpIsImportedLobby = false;
    this._tradeSeq = 0;
    this._undoStack = [];
    this._undoSeq = 0;
    this.pendingUndo = null;
    this.mpCanUndo = false;

    this._initDiceEngine();
    this._hoveredAwardState = null;
    this._feedHoverTarget = null;
    this._bindUI();
    this._setupCardStageCallbacks();
    this._checkUrlRoomInvite();
    this.openSetupModal();
    this._maybeShowEmotesPromoModal();
  }

  _syncSandboxBoardIntoPreviewState() {
    if (!this.isSandboxScenarioPreview || !this.state || !this.app?.boardState) return;
    this.state.roads = new Map(this.app.boardState.roads);
    this.state.settlements = new Map(this.app.boardState.settlements);
  }

  _syncOverviewHoverHighlight() {
    if (this._hoveredAwardState && this.state && (this.isGameActive || this.isSandboxScenarioPreview)) {
      if (this.isSandboxScenarioPreview && !this.isGameActive) {
        this._syncSandboxBoardIntoPreviewState();
      }
      const { holderId } = this._hoveredAwardState;
      if (holderId && this.state.players[holderId]) {
        const { edgeIds } = computePlayerLongestRoadDetail(this.state, holderId);
        this.app.setOverviewHighlight?.({
          edgeIds,
          vertexIds: new Set(),
          robber: false,
          muteTokens: true,
        });
        return;
      }
    }
    if (this._feedHoverTarget && this.state && this.isGameActive) {
      const tgt = this._feedHoverTarget;
      if (tgt.kind === 'road') {
        this.app.setOverviewHighlight?.({
          edgeIds: new Set([tgt.id]),
          vertexIds: new Set(),
          robber: false,
          muteTokens: true,
        });
        return;
      }
      if (tgt.kind === 'settlement' || tgt.kind === 'city') {
        this.app.setOverviewHighlight?.({
          edgeIds: new Set(),
          vertexIds: new Set([tgt.id]),
          robber: false,
          muteTokens: true,
        });
        return;
      }
      if (tgt.kind === 'robber') {
        const fromId = tgt.fromId ?? null;
        const isCurrentRobberHex = this.state.robberHexId === tgt.id || (fromId != null && this.state.robberHexId === fromId);
        const tokenIds = new Set();
        if (this.state.robberHexId !== tgt.id && this.app.tokenMeshes?.has(tgt.id)) {
          tokenIds.add(tgt.id);
        }
        if (fromId != null && this.state.robberHexId !== fromId && this.app.tokenMeshes?.has(fromId)) {
          tokenIds.add(fromId);
        }
        this.app.setOverviewHighlight?.({
          edgeIds: new Set(),
          vertexIds: new Set(),
          robber: isCurrentRobberHex,
          tokenIds: tokenIds.size > 0 ? tokenIds : null,
          robberFromHexId: fromId,
          robberToHexId: tgt.id,
          muteTokens: true,
        });
        return;
      }
    }
    this.app.setOverviewHighlight?.(null);
  }

  _setFeedHoverTarget(target) {
    if (!target || !this.isGameActive || !this.state) {
      this._clearFeedHoverHighlight();
      return;
    }
    const nextFromId = target.fromId ?? null;
    if (
      this._feedHoverTarget?.kind === target.kind &&
      this._feedHoverTarget?.id === target.id &&
      (this._feedHoverTarget?.fromId ?? null) === nextFromId
    ) {
      return;
    }
    this._feedHoverTarget = { kind: target.kind, id: target.id, fromId: nextFromId };
    const panel = document.getElementById('turn-feed-panel');
    if (panel) {
      panel.querySelectorAll('.tf-item-line.is-active-hover').forEach((el) => el.classList.remove('is-active-hover'));
      const fromSel =
        nextFromId != null ? `[data-feed-target-from-id="${nextFromId}"]` : ':not([data-feed-target-from-id])';
      const activeRow = panel.querySelector(
        `.tf-item-line.is-hoverable[data-feed-target-kind="${target.kind}"][data-feed-target-id="${target.id}"]${fromSel}`
      );
      activeRow?.classList.add('is-active-hover');
    }
    this._syncOverviewHoverHighlight();
  }

  _clearFeedHoverHighlight() {
    if (!this._feedHoverTarget) return;
    this._feedHoverTarget = null;
    document
      .querySelectorAll('#turn-feed-panel .tf-item-line.is-active-hover')
      .forEach((el) => el.classList.remove('is-active-hover'));
    this._syncOverviewHoverHighlight();
  }

  _handleCardStageHover(item) {
    const cs = this.app.cardStage;
    if (
      item?.clickKind === 'award' &&
      item.awardType === 'longestRoad' &&
      this.state &&
      (this.isGameActive || this.isSandboxScenarioPreview)
    ) {
      const holderId = cs?.awardHolderOverrides?.has('longestRoad')
        ? cs.awardHolderOverrides.get('longestRoad')
        : this.state.longestRoadPlayerId;
      if (holderId && this.state.players[holderId]) {
        if (this.isSandboxScenarioPreview && !this.isGameActive) {
          this._syncSandboxBoardIntoPreviewState();
        }
        const { length } = computePlayerLongestRoadDetail(this.state, holderId);
        const shownLen = length || this.state.longestRoadLength || 0;
        this._hoveredAwardState = { awardType: 'longestRoad', holderId };
        const el = document.getElementById('award-hover-tooltip');
        if (el) {
          el.style.setProperty('--hex-badge-color', this._getDisplayHex(holderId, '#b4822c'));
          const lbl = el.querySelector('.hht-label');
          if (lbl) lbl.textContent = `${tAward('longestRoad').title} (${shownLen})`;
        }
        this._syncAwardHoverTooltipPosition();
        this._syncOverviewHoverHighlight();
        return;
      }
    }
    this._hoveredAwardState = null;
    document.getElementById('award-hover-tooltip')?.classList.add('hidden');
    this._syncOverviewHoverHighlight();
  }

  _syncAwardHoverTooltipPosition() {
    const el = document.getElementById('award-hover-tooltip');
    const hs = this._hoveredAwardState;
    if (!el || !hs || !this.app.cardStage?.active) {
      el?.classList.add('hidden');
      return;
    }
    const scr = this.app.cardStage.getAwardScreenPos(hs.awardType, hs.holderId);
    if (!scr) {
      el.classList.add('hidden');
      return;
    }
    const sx = Math.max(72, Math.min(window.innerWidth - 72, scr.x));
    const sy = Math.max(44, Math.min(window.innerHeight - 24, scr.y - 8));
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
    el.classList.remove('hidden');
  }

  _checkUrlRoomInvite() {
    try {
      const params = new URLSearchParams(window.location.search);
      const room = (params.get('room') || '').replace(/\D/g, '');
      if (/^\d{6}$/.test(room)) {
        this.setupPlayTab = 'online';
        const codeInput = document.getElementById('input-mp-join-code');
        if (codeInput) codeInput.value = room;
        document.getElementById('mp-code-panel')?.classList.remove('hidden');
      }
    } catch {
      // ignore
    }
  }

  _isLocalHumanTurn() {
    if (
      !this.isGameActive ||
      !this.state ||
      this.state.phase === 'discard' ||
      this.isIntroAnimating ||
      this.isRevealingTokens ||
      this.isRollingDice
    ) {
      return false;
    }
    const active = getActivePlayer(this.state);
    if (!active || active.isBot) return false;
    if (this.isOnline) {
      return active.id === this.localPlayerId;
    }
    return true;
  }

  _getLocalDiscardEntry() {
    const queue = this.state?.discardQueue;
    if (!this.state || this.state.phase !== 'discard' || !Array.isArray(queue) || queue.length === 0) {
      return null;
    }
    if (this.isOnline) {
      if (!this.localPlayerId) return null;
      return queue.find((d) => d.playerId === this.localPlayerId) || null;
    }
    return queue.find((d) => !this.state.players[d.playerId]?.isBot) || queue[0];
  }

  _getDiscardSubmitKey(entry) {
    if (!this.state || !entry) return null;
    return `${this._matchSeq}:${this.state.turnNumber}:${entry.playerId}:${entry.required}`;
  }

  _initDiceEngine() {
    const canvas = document.getElementById('dice-canvas');
    if (!canvas) return;
    this.diceEngine = new DicePhysicsEngine(canvas, {
      diceCount: 2,
      holdEnabled: false,
      onImpact: (kind, intensity) => playDiceImpact(kind, intensity),
      onCupStateChange: () => this._syncDiceStage(),
      onCupDragSync: (cupSnap) => this._onLocalCupDragSync(cupSnap),
      onTrayClick: () => this.onDiceRollClick(),
    });
    this.diceEngine.resetBoard([3, 4]);
  }

  _setupCardStageCallbacks() {
    const cs = this.app.cardStage;
    if (!cs) return;

    cs.onAwardClick = (awardType) => {
      if (!this.state || (!this.isGameActive && !this.isSandboxScenarioPreview)) return;
      this._clearAllBgTimeouts();
    this._syncBackgroundHostTicker();
    this._handleCardStageHover(null);
      cs.showAwardCardInspect(awardType, this.state);
    };
    cs.onHoverChange = (item) => {
      this._handleCardStageHover(item);
    };
    cs.onPlayedKnightClick = (playerId) => {
      if (!this.state || (!this.isGameActive && !this.isSandboxScenarioPreview)) return;
      cs.showPlayedKnightInspect(playerId, this.state);
    };

    cs.onHandDevClick = (cardId) => {
      if (!this.state || (!this.isGameActive && !this.isSandboxScenarioPreview)) return;
      const pid = cs.displayedHumanId;
      const p = this.state.players[pid];
      if (!p) return;
      const card = p.devCards.find((c) => c.id === cardId);
      if (!card) return;
      if (this.isSandboxScenarioPreview && !this.isGameActive) {
        const playable = card.type !== 'vp';
        const reason = card.type === 'vp' ? t('devReasonVp') : '';
        cs.showDevCardReveal(card, { playable, reason });
        return;
      }
      const activeId = getActivePlayerId(this.state);
      const isTurn =
        pid === activeId &&
        !p.isBot &&
        (!this.isOnline || pid === this.localPlayerId) &&
        !this.isRollingDice &&
        !this.isRevealingTokens;
      const playableIds = new Set(getPlayableDevCards(this.state, pid).map((c) => c.id));
      const canPhase = this.state.phase === 'roll' || this.state.phase === 'main';
      const playable = Boolean(isTurn && canPhase && playableIds.has(card.id));

      let reason = '';
      if (card.type === 'vp') {
        reason = t('devReasonVp');
      } else if (!playable) {
        if (this.state.playedDevThisTurn) reason = t('devReasonOncePerTurn');
        else if (card.boughtTurn >= this.state.turnNumber) reason = t('devReasonBoughtThisTurn');
        else if (card.type === 'knight' && !this.state.allowKnightAfterSeven && this.state.lastDice?.sum === 7) {
          reason = t('devReasonKnightAfterSeven');
        } else if (!canPhase || !isTurn) reason = t('devReasonTurnWindow');
      }
      cs.showDevCardReveal(card, { playable, reason });
    };

    cs.onPlayInspectedDev = (card) => {
      if (!this.state || !card) return;
      if (this.isSandboxScenarioPreview && !this.isGameActive) {
        const meId = this.localPlayerId || 'rot';
        const me = this.state.players?.[meId];
        if (me?.devCards) {
          const idx = me.devCards.findIndex((c) => c.id === card.id);
          if (idx >= 0) me.devCards.splice(idx, 1);
        }
        if (card.type === 'knight') {
          if (me) me.knightsPlayed = (me.knightsPlayed || 0) + 1;
          cs?.holdPlayedKnight(meId);
          cs?.syncState(this.state, meId);
          this._announceDevCardPlay(meId, 'knight', {
            isSelf: true,
            autoDismissSec: 2.2,
            onDone: () => {
              this._sandboxWaitRobber = true;
              this.app.setActivePlayerAndTool(meId, 'robber');
              this.app.setStatus(t('phaseRobberMove'));
            },
          });
        } else if (card.type === 'roadBuilding') {
          cs?.holdDevDeckReturn();
          cs?.syncState(this.state, meId);
          this._announceDevCardPlay(meId, 'roadBuilding', {
            isSelf: true,
            autoDismissSec: 2.2,
            releaseDeckHold: true,
            onDone: () => {
              this._sandboxFreeRoads = 2;
              this.app.setActivePlayerAndTool(meId, 'road');
              this.app.setStatus(t('phaseFreeRoads', { n: 2 }));
            },
          });
        } else if (card.type === 'monopoly' || card.type === 'yearOfPlenty') {
          cs?.holdDevDeckReturn();
          cs?.syncState(this.state, meId);
          this._announceDevCardPlay(meId, card.type, {
            isSelf: true,
            autoDismissSec: 2.2,
            releaseDeckHold: true,
            onDone: () => {
              this.devPickMode = card.type;
              this.devPickActorId = meId;
              this.devPickIsOther = false;
              this.devPickChosen = [];
              this._renderDevPickModal();
              document.getElementById('modal-dev-pick')?.classList.remove('hidden');
              this._syncActionBoxCenter('modal-dev-pick');
            },
          });
        } else {
          playDevCardSound('play');
        }
        return;
      }
      if (!this.isGameActive) return;
      const pid = getTurnOwnerId(this.state);
      this._playDevCardInteractive(pid, card);
    };

    cs.canQuickTradeHand = () => this._canQuickTradeFromHand();

    cs.onHandResourceClick = (res, idx, wasSelected = false) => {
      if ((!this.isGameActive && !this.isSandboxScenarioPreview) || !this.state) return;
      const discardModal = document.getElementById('modal-discard');
      const discardEntry = discardModal && !discardModal.classList.contains('hidden') ? this._getLocalDiscardEntry() : null;
      if (discardEntry) {
        const p = this.state.players[discardEntry.playerId];
        const have = p?.resources[res] || 0;
        const cur = this.discardDraft[res] || 0;
        const sum = totalCards(this.discardDraft);
        if (wasSelected && cur > 0) {
          this.discardDraft[res] = cur - 1;
        } else if (sum < discardEntry.required && cur < have) {
          this.discardDraft[res] = cur + 1;
        } else if (cur > 0) {
          this.discardDraft[res] = cur - 1;
        }
        this._renderDiscardRows(discardEntry.playerId, discardEntry.required);
        return;
      }

      const tradeModal = document.getElementById('modal-trade');
      if (tradeModal && !tradeModal.classList.contains('hidden') && !this.liveTrade) {
        const pid = getTurnOwnerId(this.state);
        const have = this.state.players[pid]?.resources[res] || 0;
        const cur = this.playerTradeOffer[res] || 0;
        if (wasSelected && cur > 0) {
          this.playerTradeOffer[res] = cur - 1;
        } else if (cur < have) {
          this.playerTradeOffer[res] = cur + 1;
        } else if (cur > 0) {
          this.playerTradeOffer[res] = cur - 1;
        }
        this._renderTradeModal();
        return;
      }

      if (this._canQuickTradeFromHand()) {
        this.openTradeModal({ offerRes: res, handIdx: idx, handWasSelected: wasSelected });
      }
    };

    cs.onHandResourceDrag = (res, idx, direction, wasSelected = false) => {
      if (!this._canQuickTradeFromHand()) return;
      const tradeModal = document.getElementById('modal-trade');
      const isTradeOpen = Boolean(tradeModal && !tradeModal.classList.contains('hidden'));
      if (!isTradeOpen) {
        if (direction === 'up') {
          this.openTradeModal({ offerRes: res, handIdx: idx, handWasSelected: wasSelected });
        }
        return;
      }
      const pid = getTurnOwnerId(this.state);
      const have = this.state.players[pid]?.resources[res] || 0;
      const cur = this.playerTradeOffer[res] || 0;
      if (direction === 'up' && !wasSelected && cur < have) {
        this.playerTradeOffer[res] = cur + 1;
        this._renderTradeModal();
      } else if (direction === 'down' && wasSelected && cur > 0) {
        this.playerTradeOffer[res] = cur - 1;
        this._renderTradeModal();
      }
    };

    cs.onAnimationIdle = () => {
      if (this.isGameActive && this.state) {
        this._syncToolForPhase();
        this.renderAll();
      }
    };

    cs.onPlayerBadgeClick = (clickedPid) => {
      if (!this._isLocalHumanTurn()) return;
      const active = getActivePlayer(this.state);

      if (this.state.phase === 'robber_steal' && this.state._stealTargets?.includes(clickedPid)) {
        if (this.isOnline && !this.isNetHost) {
          document.getElementById('modal-steal')?.classList.add('hidden');
          this.net.sendGuestAction({ t: 'act', act: 'steal', victimId: clickedPid });
          return;
        }
        const thiefId = getActivePlayerId(this.state);
        const stealRes = performStealCard(this.state, thiefId, clickedPid);
        document.getElementById('modal-steal')?.classList.add('hidden');
        if (stealRes.ok && stealRes.stolenResource) {
          cs.animateStealCard(clickedPid, thiefId, stealRes.stolenResource, this.state);
        }
        if (stealRes.ok) {
          this._clearUndoStack();
          this._pushEventToTurnFeed({
            kind: 'steal_card',
            victimId: clickedPid,
            thiefId,
            resKey: stealRes.stolenResource || null,
          });
        }
        playStealSound();
        this._syncToolForPhase();
        this.renderAll();
        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastGameState({
            kind: 'steal_card',
            victimId: clickedPid,
            thiefId,
            resKey: stealRes.stolenResource || null,
          });
        }
        this._maybeRunBotTurn();
        return;
      }

      if (this.state.phase === 'main' && clickedPid !== active.id) {
        this.openTradeModal({ tab: 'player', recipientId: clickedPid });
      }
    };

    cs.onTraySlotClick = (slotKey) => {
      if (!this._isLocalHumanTurn()) return;
      const active = getActivePlayer(this.state);
      const pid = active.id;

      if (slotKey === 'ereigniskarte') {
        if (
          (this.state.phase === 'main' || this.state.phase === 'special_build') &&
          this.state.devDeck.length > 0 &&
          canAfford(active.resources, BUILD_COSTS.devCard)
        ) {
          this._performBuyDevAction(pid);
        }
        return;
      }

      if (RESOURCES.includes(slotKey) && this.state.phase === 'main') {
        this.openTradeModal({ tab: 'bank', getRes: slotKey });
      }
    };
  }

  _checkAwardChanges(prevRoadId, prevArmyId, { skipAnim = false } = {}) {
    const cs = this.app.cardStage;
    const out = {};
    if (!this.state) return out;
    if (this.state.longestRoadPlayerId && this.state.longestRoadPlayerId !== prevRoadId) {
      if (skipAnim) {
        cs?.holdAwardTransfer('longestRoad', prevRoadId);
      } else {
        playAwardSound();
        cs?.animateAwardTransfer('longestRoad', prevRoadId, this.state.longestRoadPlayerId, this.state);
      }
      out.awardRoad = { prev: prevRoadId, next: this.state.longestRoadPlayerId };
    }
    if (this.state.largestArmyPlayerId && this.state.largestArmyPlayerId !== prevArmyId) {
      if (skipAnim) {
        cs?.holdAwardTransfer('largestArmy', prevArmyId);
      } else {
        playAwardSound();
        cs?.animateAwardTransfer('largestArmy', prevArmyId, this.state.largestArmyPlayerId, this.state);
      }
      out.awardArmy = { prev: prevArmyId, next: this.state.largestArmyPlayerId };
    }
    return out;
  }

  _runPostPlayDevAwards(awards, onDone) {
    const cs = this.app.cardStage;
    if (awards?.awardArmy) {
      playAwardSound();
      cs?.animateAwardTransfer('largestArmy', awards.awardArmy.prev, awards.awardArmy.next, this.state, {
        onComplete: () => {
          if (awards.awardRoad) {
            playAwardSound();
            cs?.animateAwardTransfer('longestRoad', awards.awardRoad.prev, awards.awardRoad.next, this.state, {
              onComplete: onDone,
            });
          } else if (onDone) {
            onDone();
          }
        },
      });
      return;
    }
    if (awards?.awardRoad) {
      playAwardSound();
      cs?.animateAwardTransfer('longestRoad', awards.awardRoad.prev, awards.awardRoad.next, this.state, {
        onComplete: onDone,
      });
      return;
    }
    if (onDone) onDone();
  }

  // --- Hooks für InselbauerApp (3D Brett) -----------------------------------

  getHooks() {
    return {
      isGameActive: () => this.isGameActive,
      getBoardState: () => this.state,
      getActiveBuildPlayerId: () => (this.state ? getActivePlayerId(this.state) : this.app.activePlayerId),
      isHumanInteractable: () => {
        return this._isLocalHumanTurn();
      },
      getValidTargets: (tool) => {
        if (!this.state) return [];
        const pid = getActivePlayerId(this.state);
        if (tool === 'road') return getValidRoadEdges(this.state, pid);
        if (tool === 'settlement') return getValidSettlementVertices(this.state, pid);
        if (tool === 'city') return getValidCityVertices(this.state, pid);
        if (tool === 'robber') {
          return this.app
            .getModeData()
            .hexes.filter((h) => canPlaceRobberAtHex(this.state, pid, h.id))
            .map((h) => h.id);
        }
        return [];
      },
      validateHover: (tool, id) => this._validateHover(tool, id),
      setHoverHint: (msg) => {
        const next = msg || '';
        if (this._hoverRobberHint !== next) {
          this._hoverRobberHint = next;
          this._renderPhaseBanner();
        }
      },
      onClickTarget: (tool, id) => this._handleBoardAction(tool, id),
    };
  }

  _validateHover(tool, id) {
    if (!this._isLocalHumanTurn()) return { ok: false };
    const active = getActivePlayer(this.state);
    const pid = active.id;

    if (tool === 'road') {
      const okPhase =
        this.state.phase === 'founding_road' ||
        this.state.phase === 'free_roads' ||
        this.state.phase === 'main' ||
        this.state.phase === 'special_build';
      if (!okPhase) return { ok: false };
      return {
        ok: canBuildRoadAt(this.state, pid, id, {
          isFounding: this.state.phase === 'founding_road',
          foundingVertexId: this.state.founding.pendingVertexId,
          isFree: this.state.phase === 'free_roads',
        }),
      };
    }

    if (tool === 'settlement') {
      const okPhase =
        this.state.phase === 'founding_settlement' ||
        this.state.phase === 'main' ||
        this.state.phase === 'special_build';
      if (!okPhase) return { ok: false };
      return {
        ok: canBuildSettlementAt(this.state, pid, id, {
          isFounding: this.state.phase === 'founding_settlement',
        }),
      };
    }

    if (tool === 'city') {
      if (this.state.phase !== 'main' && this.state.phase !== 'special_build') return { ok: false };
      return { ok: canUpgradeCityAt(this.state, pid, id) };
    }

    if (tool === 'robber') {
      if (this.state.phase !== 'robber_move') return { ok: false };
      if (canPlaceRobberAtHex(this.state, pid, id)) return { ok: true };
      const isProtected = id !== this.state.robberHexId && Boolean(this.state.friendlyRobber);
      return {
        ok: false,
        protectedByFriendly: isProtected,
        reason: isProtected ? t('hoverFriendlyRobber') : '',
      };
    }

    return { ok: false };
  }

  _handleBoardAction(tool, id) {
    if (!this._isLocalHumanTurn()) return;
    if (this.isOnline && !this.isNetHost) {
      const hv = this._validateHover(tool, id);
      if (!hv.ok) {
        if (hv.protectedByFriendly) {
          this._robberHint = t('hoverFriendlyRobber');
          clearTimeout(this._robberHintTimer);
          this._robberHintTimer = setTimeout(() => {
            this._robberHint = '';
            this._renderPhaseBanner();
          }, 2600);
          this._renderPhaseBanner();
        }
        return;
      }
      this.app.clearGhost();
      this.net.sendGuestAction({ t: 'act', act: 'board', tool, id });
      return;
    }
    this._executeAuthoritativeBoardAction(getActivePlayerId(this.state), tool, id);
  }

  _executeAuthoritativeBoardAction(pid, tool, id) {
    if (!this.state) return false;
    const cs = this.app.cardStage;
    const prevRoad = this.state.longestRoadPlayerId;
    const prevArmy = this.state.largestArmyPlayerId;
    const wasFounding = this.state.phase === 'founding_settlement' || this.state.phase === 'founding_road';
    const undoPreSnap =
      tool === 'settlement' || tool === 'road' || tool === 'city' ? this._captureUndoPreState(pid) : null;

    let res = { ok: false };
    let ev = null;
    if (tool === 'settlement') {
      const isFounding = this.state.phase === 'founding_settlement';
      res = isFounding ? performFoundingSettlement(this.state, pid, id) : performBuildSettlement(this.state, pid, id);
      if (res.ok) {
        this.app.animatePlaceSettlement(pid, id, res.variant);
        let gainedMap = null;
        if (!isFounding) cs?.animateSpendToBank(pid, BUILD_COSTS.settlement, this.state);
        else if (res.gained?.length) {
          gainedMap = {};
          for (const g of res.gained) gainedMap[g] = (gainedMap[g] || 0) + 1;
          cs?.animatePayouts({ [pid]: gainedMap }, this.state);
        }
        ev = { kind: 'place_settlement', pid, id, variant: res.variant, isFounding, gainedMap };
      }
    } else if (tool === 'road') {
      const isFounding = this.state.phase === 'founding_road';
      const isFree = this.state.phase === 'free_roads';
      res = isFounding ? performFoundingRoad(this.state, pid, id) : performBuildRoad(this.state, pid, id);
      if (res.ok) {
        this.app.animatePlaceRoad(pid, id);
        if (!isFounding && !isFree) cs?.animateSpendToBank(pid, BUILD_COSTS.road, this.state);
        ev = { kind: 'place_road', pid, id, isFounding, isFree, revealTokens: Boolean(res.revealTokens) };
      }
    } else if (tool === 'city') {
      res = performUpgradeCity(this.state, pid, id);
      if (res.ok) {
        this.app.animateUpgradeCity(pid, id, res.variant);
        cs?.animateSpendToBank(pid, BUILD_COSTS.city, this.state);
        ev = { kind: 'upgrade_city', pid, id, variant: res.variant };
      }
    } else if (tool === 'robber') {
      res = performMoveRobber(this.state, pid, id);
      if (res.ok) {
        this.app.animateMoveRobber(id);
        if (res.autoStolen?.stolenResource) {
          cs?.animateStealCard(res.autoStolen.victimId, pid, res.autoStolen.stolenResource, this.state);
        }
        if (this.state.phase === 'robber_steal' && res.targets.length >= 2 && (!this.isOnline || pid === this.localPlayerId)) {
          this.openStealModal(res.targets);
        }
        ev = {
          kind: 'move_robber',
          pid,
          hexId: id,
          fromHexId: res.prevHexId ?? null,
          autoStolen: res.autoStolen || null,
        };
      }
    }

    if (res.ok) {
      if (tool === 'robber') {
        this._clearUndoStack();
      } else if (undoPreSnap) {
        const turnPassed = getActivePlayerId(this.state) !== pid;
        const leftFoundingToRoll = wasFounding && this.state.phase === 'roll';
        if (this.state.phase === 'gameover' || res.revealTokens || turnPassed || leftFoundingToRoll) {
          this._clearUndoStack();
        } else {
          const actionKey =
            tool === 'road' ? 'undoActionRoad' : tool === 'settlement' ? 'undoActionSettlement' : 'undoActionCity';
          this._pushUndoSnapshot(pid, actionKey, null, undoPreSnap);
        }
      }
      const awards = this._checkAwardChanges(prevRoad, prevArmy);
      if (ev && (awards.awardRoad || awards.awardArmy)) {
        Object.assign(ev, awards);
      }
      this._pushEventToTurnFeed(ev);
    }

    if (!res.ok) {
      if (tool === 'robber' && res.reason && id !== this.state.robberHexId && (!this.isOnline || pid === this.localPlayerId)) {
        this._robberHint = t('hoverFriendlyRobber');
        clearTimeout(this._robberHintTimer);
        this._robberHintTimer = setTimeout(() => {
          this._robberHint = '';
          this._renderPhaseBanner();
        }, 2600);
        this._renderPhaseBanner();
      }
      return false;
    }

    if (tool === 'robber') {
      this._robberHint = '';
      this._hoverRobberHint = '';
      clearTimeout(this._robberHintTimer);
    }

    this.app.clearGhost();

    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState(ev);
    }

    if (res.revealTokens) {
      this._triggerTokenRevealCascade();
      return true;
    }

    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    this._maybeRunBotTurn(this.state.phase === 'robber_move' ? BOT_TIMING.ROBBER_ACTION : BOT_TIMING.BETWEEN_ACTIONS);
    return true;
  }

  _triggerTokenRevealCascade() {
    this._cancelBot();
    this.isRevealingTokens = true;
    this.app.setActivePlayerAndTool(getActivePlayerId(this.state), 'inspect');
    this.renderAll();

    // Kurz nach der letzten Siedlungs-/Straßen-Landung fliegen die echten Zahlenplättchen ein
    this._scheduleBgTimeout(() => {
      if (!this.isGameActive || !this.state) return;
      this.app.revealNumberTokensCascade(() => {
        this.isRevealingTokens = false;
        this._syncToolForPhase();
        this.renderAll();
        this._maybeRunBotTurn(BOT_TIMING.TURN_START);
      });
    }, 240);
  }

  // --- Persönliche Einstellungen & Setup ------------------------------------

  _getDisplayHex(pid, fallback = '#94a3b8') {
    const baseHex =
      this.state?.players?.[pid]?.hex ||
      this.app?.assets?.boardSlots?.playerColors?.[pid]?.hex ||
      fallback;
    return getPlayerDisplayHex(pid, baseHex);
  }

  _wcagDotHtml(pid, baseHex, cls = 'swatch', extraStyle = '') {
    return wcagSwatchHtml(pid, getPlayerDisplayHex(pid, baseHex), cls, extraStyle);
  }

  _loadUserPrefs() {
    const defaults = {
      soundEnabled: true,
      musicEnabled: true,
      musicVolume: 35,
      showBuildCosts: false,
      showPieceCounts: true,
      showTurnFeed: true,
      keepBadgesOnScreen: true,
      showHexTooltips: false,
      emotesEnabled: true,
      emoteSoundsEnabled: true,
      showPieceTooltips: true,
      showSecretVpHint: true,
      harborLabelMode: 'off',
      borderColorMode: 'default',
      colorMode: 'default',
      overviewStyle: 'icons',
      graphicsMode: 'balanced',
      compactOtherDice: false,
      actionBarPos: 'right',
      lang: 'en',
      playerName: '',
      uiScale: 100,
      showNetDebug: false,
      netTransportMode: 'auto',
    };
    try {
      const raw = localStorage.getItem('inselbauer_prefs_v1');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        soundEnabled: parsed.soundEnabled !== undefined ? Boolean(parsed.soundEnabled) : true,
        musicEnabled: parsed.musicEnabled !== undefined ? Boolean(parsed.musicEnabled) : true,
        musicVolume:
          parsed.musicVolume !== undefined && Number.isFinite(Number(parsed.musicVolume))
            ? Math.max(0, Math.min(100, Math.round(Number(parsed.musicVolume))))
            : 35,
        showBuildCosts: Boolean(parsed.showBuildCosts),
        showPieceCounts: parsed.showPieceCounts !== undefined ? Boolean(parsed.showPieceCounts) : true,
        showTurnFeed: parsed.showTurnFeed !== undefined ? Boolean(parsed.showTurnFeed) : true,
        emotesEnabled: parsed.emotesEnabled !== undefined ? Boolean(parsed.emotesEnabled) : true,
        emoteSoundsEnabled:
          parsed.emoteSoundsEnabled !== undefined ? Boolean(parsed.emoteSoundsEnabled) : true,
        keepBadgesOnScreen: parsed.keepBadgesOnScreen !== undefined ? Boolean(parsed.keepBadgesOnScreen) : true,
        showHexTooltips: Boolean(parsed.showHexTooltips),
        showPieceTooltips: parsed.showPieceTooltips !== undefined ? Boolean(parsed.showPieceTooltips) : true,
        showSecretVpHint: parsed.showSecretVpHint !== undefined ? Boolean(parsed.showSecretVpHint) : true,
        harborLabelMode:
          parsed.harborLabelMode === 'billboard' || parsed.harborLabelMode === 'flat' || parsed.showHarborLabels === true
            ? 'billboard'
            : 'off',
        borderColorMode: ['default', 'distinct', 'active_player'].includes(parsed.borderColorMode)
          ? parsed.borderColorMode
          : parsed.distinctBorderColor
          ? 'distinct'
          : 'default',
        colorMode: normalizeColorMode(parsed.colorMode),
        overviewStyle: parsed.overviewStyle === 'colored' ? 'colored' : 'icons',
        graphicsMode: ['balanced', 'power_saver', 'high'].includes(parsed.graphicsMode) ? parsed.graphicsMode : 'balanced',
        compactOtherDice: Boolean(parsed.compactOtherDice),
        actionBarPos: 'right',
        lang: SUPPORTED_LANGS.includes(parsed.lang) ? parsed.lang : 'en',
        playerName: typeof parsed.playerName === 'string' ? parsed.playerName.slice(0, 16) : '',
        uiScale: Math.max(50, Math.min(200, Math.round(Number(parsed.uiScale) || 100))),
        showNetDebug: Boolean(parsed.showNetDebug),
        netTransportMode: normalizeNetTransportMode(parsed.netTransportMode),
      };
    } catch {
      return defaults;
    }
  }

  _getUiScaleFactor() {
    const pct = Number(this.userPrefs?.uiScale);
    const clamped = Number.isFinite(pct) ? Math.max(50, Math.min(200, pct)) : 100;
    return clamped / 100;
  }

  _syncExpandedDiceScale(scalePct = this.userPrefs?.uiScale) {
    const clamped = Math.max(50, Math.min(200, Math.round(Number(scalePct) || 100)));
    const scale = clamped / 100;
    const vw = Math.max(320, window.innerWidth || 1280);
    const vh = Math.max(320, window.innerHeight || 720);
    const baseW = Math.min(560, vw * 0.92);
    const maxFitScale = Math.min((vw * 0.94) / baseW, (vh - 88) / 530);
    const expScale = scale <= 1 ? scale : Math.max(1, Math.min(scale, maxFitScale));
    document.documentElement.style.setProperty('--dice-exp-scale', String(Number(expScale.toFixed(4))));
  }

  _applyUiScale(pct) {
    const clamped = Math.max(50, Math.min(200, Math.round(Number(pct) || 100)));
    document.documentElement.style.setProperty('--ui-scale', String(clamped / 100));
    this._syncExpandedDiceScale(clamped);
    this.diceEngine?.resize();
    if (!document.getElementById('modal-trade')?.classList.contains('hidden')) {
      this._syncTradeComposeCenter();
    }
    if (!document.getElementById('trade-proposal-popup')?.classList.contains('hidden')) {
      this._syncActionBoxCenter('trade-proposal-popup', {
        lockKey: 'trade_flow',
        resetKey: this._getTradeLockKey(),
        minMaxH: this._getMaxTradeBoxHeight(),
      });
    }
    if (!document.getElementById('undo-proposal-popup')?.classList.contains('hidden')) {
      this._syncActionBoxCenter('undo-proposal-popup', {
        lockKey: 'undo_live',
        resetKey: this._getTradeLockKey(),
        minMaxH: this._getMaxUndoBoxHeight(),
      });
    }
    ['modal-discard', 'modal-steal', 'modal-dev', 'modal-dev-pick'].forEach((id) => {
      if (!document.getElementById(id)?.classList.contains('hidden')) {
        this._syncActionBoxCenter(id);
      }
    });
  }

  _saveUserPrefs() {
    try {
      localStorage.setItem('inselbauer_prefs_v1', JSON.stringify(this.userPrefs));
    } catch {
      // Ignore storage quota / private mode
    }
  }

  _syncOverviewBtn() {
    const btn = document.getElementById('btn-overview-mode');
    if (!btn) return;
    const inGame = Boolean(this.isGameActive || this._isGameOverBoardView || this.app?.isSandboxMode);
    btn.classList.toggle('hidden', !inGame);
    const isOn = Boolean(this.app?.overviewMode);
    btn.classList.toggle('is-active', isOn);
    btn.setAttribute('aria-pressed', String(isOn));
  }

  _syncFullscreenBtn() {
    const btn = document.getElementById('btn-fullscreen');
    if (!btn) return;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    btn.classList.toggle('is-active', isFs);
    btn.setAttribute('aria-pressed', String(isFs));
    btn.querySelector('.fs-icon-enter')?.classList.toggle('hidden', isFs);
    btn.querySelector('.fs-icon-exit')?.classList.toggle('hidden', !isFs);
  }

  async _toggleFullscreen() {
    try {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (isFs) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else {
        const el = document.documentElement;
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
    this._syncFullscreenBtn();
  }

  setLanguage(lang) {
    const next = setLang(lang);
    this.userPrefs.lang = next;
    this._saveUserPrefs();

    for (const slot of this.setupDraft.slots) {
      if (isAutoColorName(slot.name)) {
        slot.name = tColor(slot.id);
      }
    }
    if (this.state?.players) {
      for (const [pid, p] of Object.entries(this.state.players)) {
        if (isAutoColorName(p.name)) {
          p.name = tColor(pid);
        }
      }
    }

    applyDOMTranslations();
    this.app.renderPlayerPalette?.();
    this.app.renderInventory?.();
    this.app.refreshHarborBadges?.();
    this._renderSandboxScenarios();
    this._renderTurnFeed();
    this._syncQuitButtonUI();
    if (!this.isGameActive) {
      this.app.setStatus?.(t('sbTipDefault'));
    }
    this._renderSettingsModal();
    this._renderSetupModal();
    if (this.isGameActive && this.state) {
      this.renderAll();
      if (!document.getElementById('modal-trade')?.classList.contains('hidden')) {
        this._renderTradeModal();
      }
      if (!document.getElementById('modal-dev')?.classList.contains('hidden')) {
        this.openDevModal();
      }
      if (!document.getElementById('modal-dev-pick')?.classList.contains('hidden')) {
        this._renderDevPickModal();
      }
      const discardEntry = !document.getElementById('modal-discard')?.classList.contains('hidden')
        ? this._getLocalDiscardEntry()
        : null;
      if (discardEntry) {
        this._renderDiscardRows(discardEntry.playerId, discardEntry.required);
      }
      if (this.state.phase === 'gameover') {
        this._showGameOverModal();
      }
    }
  }

  openSettingsModal() {
    this._renderSettingsModal();
    document.getElementById('modal-settings')?.classList.remove('hidden');
  }

  closeSettingsModal() {
    document.getElementById('modal-settings')?.classList.add('hidden');
  }

  _renderSettingsModal() {
    const langSel = document.getElementById('sel-pref-lang');
    if (langSel) langSel.value = this.userPrefs.lang;
    const setupLangSel = document.getElementById('sel-setup-lang');
    if (setupLangSel) setupLangSel.value = this.userPrefs.lang;
    const soundChk = document.getElementById('chk-pref-sound');
    if (soundChk) soundChk.checked = Boolean(this.userPrefs.soundEnabled);
    this._syncMusicSettingsUI();
    const costsChk = document.getElementById('chk-pref-show-costs');
    if (costsChk) costsChk.checked = Boolean(this.userPrefs.showBuildCosts);
    const countsChk = document.getElementById('chk-pref-show-counts');
    if (countsChk) countsChk.checked = Boolean(this.userPrefs.showPieceCounts);
    const feedChk = document.getElementById('chk-pref-turn-feed');
    if (feedChk) feedChk.checked = Boolean(this.userPrefs.showTurnFeed);
    const badgesChk = document.getElementById('chk-pref-keep-badges');
    if (badgesChk) badgesChk.checked = this.userPrefs.keepBadgesOnScreen !== false;
    const hexTipChk = document.getElementById('chk-pref-hex-tooltips');
    if (hexTipChk) hexTipChk.checked = Boolean(this.userPrefs.showHexTooltips);
    const emotesChk = document.getElementById('chk-pref-emotes');
    if (emotesChk) emotesChk.checked = this.userPrefs.emotesEnabled !== false;
    const emoteSoundsChk = document.getElementById('chk-pref-emote-sounds');
    if (emoteSoundsChk) emoteSoundsChk.checked = this.userPrefs.emoteSoundsEnabled !== false;
    setEmoteSoundsEnabled(this.userPrefs.emoteSoundsEnabled !== false);
    this._applyEmotePrefUI();
    const pieceTipChk = document.getElementById('chk-pref-piece-tooltips');
    if (pieceTipChk) pieceTipChk.checked = this.userPrefs.showPieceTooltips !== false;
    const secretVpChk = document.getElementById('chk-pref-secret-vp-hint');
    if (secretVpChk) secretVpChk.checked = this.userPrefs.showSecretVpHint !== false;
    const harborChk = document.getElementById('chk-pref-harbor-labels');
    if (harborChk) {
      harborChk.checked = this.userPrefs.harborLabelMode === 'billboard';
    }
    const seaColorSel = document.getElementById('sel-pref-sea-color');
    if (seaColorSel) {
      seaColorSel.value = ['default', 'distinct', 'active_player'].includes(this.userPrefs.borderColorMode)
        ? this.userPrefs.borderColorMode
        : 'default';
    }
    const colorModeSel = document.getElementById('sel-pref-color-mode');
    if (colorModeSel) colorModeSel.value = normalizeColorMode(this.userPrefs.colorMode);
    const overviewStyleSel = document.getElementById('sel-pref-overview-style');
    if (overviewStyleSel) {
      overviewStyleSel.value = this.userPrefs.overviewStyle === 'colored' ? 'colored' : 'icons';
    }
    const graphicsSel = document.getElementById('sel-pref-graphics-mode');
    if (graphicsSel) {
      graphicsSel.value = ['balanced', 'power_saver', 'high'].includes(this.userPrefs.graphicsMode)
        ? this.userPrefs.graphicsMode
        : 'balanced';
    }
    const netDebugChk = document.getElementById('chk-pref-net-debug');
    if (netDebugChk) netDebugChk.checked = Boolean(this.userPrefs.showNetDebug);
    const netTransportSel = document.getElementById('sel-pref-net-transport');
    if (netTransportSel) {
      netTransportSel.value = normalizeNetTransportMode(this.userPrefs.netTransportMode);
    }
    const scaleVal = document.getElementById('val-pref-scale');
    if (scaleVal) {
      scaleVal.textContent = `${Math.max(50, Math.min(200, Math.round(Number(this.userPrefs.uiScale) || 100)))}%`;
    }
    const exportCard = document.getElementById('settings-export-card');
    const canExport = Boolean(
      this.isGameActive &&
        this.state &&
        !this.isSandboxScenarioPreview &&
        this.state.phase !== 'gameover' &&
        (!this.isOnline || this.isNetHost)
    );
    exportCard?.classList.toggle('hidden', !canExport);
    const exportTxt = document.getElementById('txt-settings-export-save');
    if (exportTxt) {
      exportTxt.value = '';
      exportTxt.classList.add('hidden');
    }
    const exportBtn = document.getElementById('btn-settings-export-save');
    if (exportBtn) exportBtn.textContent = t('prefExportSaveBtn');

    const importCard = document.getElementById('settings-import-card');
    const canImport = Boolean(!this.isGameActive && !this.app.isSandboxMode);
    importCard?.classList.toggle('hidden', !canImport);
    document.getElementById('settings-save-group')?.classList.toggle('hidden', !canExport && !canImport);
    document.getElementById('mp-import-panel')?.classList.add('hidden');
    const importSt = document.getElementById('settings-import-status');
    if (importSt) {
      importSt.textContent = '';
      importSt.classList.add('hidden');
      importSt.classList.remove('is-error');
    }
  }

  _syncMusicSettingsUI() {
    const musicChk = document.getElementById('chk-pref-music');
    if (musicChk) musicChk.checked = Boolean(this.userPrefs.musicEnabled);
    const volPct = Math.max(0, Math.min(100, Math.round(Number(this.userPrefs.musicVolume ?? 35))));
    const volRange = document.getElementById('rng-pref-music-volume');
    if (volRange) {
      volRange.value = String(volPct);
      volRange.disabled = !this.userPrefs.musicEnabled;
    }
    const volVal = document.getElementById('val-pref-music-volume');
    if (volVal) volVal.textContent = `${volPct}%`;
    const st = getMusicState();
    const trackEl = document.getElementById('txt-music-track');
    if (trackEl) {
      trackEl.textContent = t('prefMusicCurrentTrack', { num: st.trackNumber || 1 });
    }
    document.querySelector('.settings-music-track-row')?.classList.toggle('is-paused', !this.userPrefs.musicEnabled);
  }

  _buildScalePreviewSampleState() {
    const modeKey = this.app.modeKey || '3-4';
    const colors = this.app.assets.boardSlots?.playerColors || {};
    const slotIds = modeKey === '5-6' ? ['rot', 'blau', 'weiss', 'orange', 'gruen', 'lila'] : ['rot', 'blau', 'weiss', 'orange'];
    const setupPlayers = slotIds.map((id, idx) => ({
      id,
      name: this.setupDraft?.slots?.[idx]?.name || tColor(id),
      isBot: idx !== 0,
    }));
    const sample = createGameState({
      modeKey,
      modeData: this.app.getModeData(),
      boardConfig: this.app.boardConfig,
      playerColors: colors,
      setupPlayers,
      hideTokensInFounding: false,
    });
    sample.phase = 'founding_settlement';
    sample.activePlayerIndex = 0;
    let guard = 0;
    while ((sample.phase === 'founding_settlement' || sample.phase === 'founding_road') && guard++ < 32) {
      const pid = getActivePlayerId(sample);
      if (sample.phase === 'founding_settlement') {
        const vid = chooseBotFoundingSettlement(sample, pid);
        if (!vid) break;
        const res = performFoundingSettlement(sample, pid, vid);
        if (!res.ok) break;
      } else {
        const eid = chooseBotFoundingRoad(sample, pid);
        if (!eid) break;
        const res = performFoundingRoad(sample, pid, eid);
        if (!res.ok) break;
      }
    }
    sample.phase = 'main';
    sample.activePlayerIndex = 0;
    sample.turnNumber = 8;
    const opp1 = sample.playerOrder[1] || 'blau';
    const opp2 = sample.playerOrder[2] || 'weiss';
    const opp3 = sample.playerOrder[3] || 'orange';
    sample.longestRoadPlayerId = 'rot';
    sample.longestRoadLength = 5;
    sample.players.rot.roadLength = 5;
    sample.players.rot.resources = { holz: 2, lehm: 1, schaf: 1, weizen: 1, erz: 1 };
    sample.players.rot.devCards = [
      { id: 'usp_h1', type: 'knight', boughtTurn: 2 },
      { id: 'usp_h2', type: 'roadBuilding', boughtTurn: 4 },
      { id: 'usp_h3', type: 'vp', boughtTurn: 6 },
    ];
    sample.largestArmyPlayerId = opp1;
    sample.largestArmyCount = 3;
    sample.players[opp1].knightsPlayed = 3;
    sample.players[opp1].resources = { holz: 1, lehm: 2, schaf: 1, weizen: 1, erz: 1 };
    sample.players[opp1].devCards = [
      { id: 'usp_o1_a', type: 'knight', boughtTurn: 2 },
      { id: 'usp_o1_b', type: 'monopoly', boughtTurn: 5 },
    ];
    if (sample.players[opp2]) {
      sample.players[opp2].resources = { holz: 1, lehm: 1, schaf: 1, weizen: 1, erz: 0 };
      sample.players[opp2].devCards = [{ id: 'usp_o2_a', type: 'yearOfPlenty', boughtTurn: 3 }];
    }
    if (sample.players[opp3]) {
      sample.players[opp3].resources = { holz: 2, lehm: 0, schaf: 1, weizen: 1, erz: 1 };
      sample.players[opp3].devCards = [
        { id: 'usp_o3_a', type: 'knight', boughtTurn: 1 },
        { id: 'usp_o3_b', type: 'vp', boughtTurn: 4 },
      ];
    }
    return sample;
  }

  _syncPreviewDiceCanvas() {
    const canvas = document.getElementById('usp-dice-canvas');
    if (!canvas) return;
    if (!this._previewDiceEngine) {
      this._previewDiceEngine = new DicePhysicsEngine(canvas, {
        diceCount: 2,
        holdEnabled: false,
      });
      this._previewDiceEngine.interactionEnabled = false;
    }
    this._previewDiceEngine.resetBoard([4, 2]);
    this._previewDiceEngine.resize();
  }

  _populateScalePreviewUI(sampleState) {
    const meId = sampleState.playerOrder[0] || 'rot';
    const me = sampleState.players[meId];
    const opp1Id = sampleState.playerOrder[1] || 'blau';
    const opp1 = sampleState.players[opp1Id];
    const opp2Id = sampleState.playerOrder[2] || 'weiss';
    const opp2 = sampleState.players[opp2Id];
    const opp3Id = sampleState.playerOrder[3] || 'orange';
    const opp3 = sampleState.players[opp3Id];
    const thumbs = this.app.gameThumbnails;

    // 1. Top-right utility buttons clone (show all 4 in-game buttons cleanly)
    const utilClone = document.getElementById('usp-utility-clone');
    if (utilClone) {
      utilClone.innerHTML = '';
      document.querySelectorAll('.top-stack .utility-controls > button').forEach((origBtn) => {
        const clone = origBtn.cloneNode(true);
        clone.removeAttribute('id');
        clone.classList.remove('hidden');
        if (origBtn.id === 'btn-open-setup') clone.textContent = t('btnQuitGame');
        utilClone.appendChild(clone);
      });
    }
    this._syncSelfVpHud(sampleState, meId, document.getElementById('usp-self-vp'));

    // 2. Top-left timer (3D dice canvas is synced right after overlay becomes visible)
    const timerBox = document.getElementById('usp-timer-box');
    if (timerBox) timerBox.textContent = '45s';

    // 3. Bottom-left activity log matching _renderTurnFeed() HTML/CSS 1:1
    const feedBox = document.getElementById('usp-feed-box');
    if (feedBox) {
      const sampleGroups = [
        opp2 && {
          pid: opp2Id,
          name: opp2.name || tColor(opp2Id),
          hex: getPlayerDisplayHex(opp2Id, opp2.hex || '#f2f4f7'),
          roundLabel: t('feedRoundTurn', { turn: 1 }),
          isPrev: true,
          items: [
            t('feedRolled', { sum: 9 }),
            t('feedBuiltRoad'),
          ],
        },
        opp3 && {
          pid: opp3Id,
          name: opp3.name || tColor(opp3Id),
          hex: getPlayerDisplayHex(opp3Id, opp3.hex || '#ff941a'),
          roundLabel: t('feedRoundTurn', { turn: 1 }),
          isPrev: true,
          items: [
            t('feedRolled', { sum: 5 }),
            t('feedBuiltSettle'),
          ],
        },
        opp1 && {
          pid: opp1Id,
          name: opp1.name || tColor(opp1Id),
          hex: getPlayerDisplayHex(opp1Id, opp1.hex || '#247df2'),
          roundLabel: t('feedRoundTurn', { turn: 1 }),
          isPrev: true,
          items: [
            t('feedRolled', { sum: 8 }),
            t('feedPlayerTrade', {
              name: me?.name || tColor(meId),
              give: this._formatResMap({ lehm: 1 }),
              get: this._formatResMap({ schaf: 1 }),
            }),
          ],
        },
        {
          pid: meId,
          name: me?.name || tColor(meId),
          hex: getPlayerDisplayHex(meId, me?.hex || '#e03131'),
          roundLabel: t('feedRoundTurn', { turn: 2 }),
          isPrev: false,
          isActiveTurn: true,
          items: [
            t('feedRolled', { sum: 6 }),
            t('feedBankTrade', {
              give: this._formatResMap({ holz: 3 }),
              get: this._formatResMap({ erz: 1 }),
            }),
          ],
        },
      ].filter(Boolean);
      const roomHeadHtml = `
        <div class="tf-room-head">
          <span class="tf-room-label">${t('mpFeedRoomHeading', { code: '123456' })}</span>
        </div>
      `;
      const groupsHtml = sampleGroups
        .map((grp) => {
          const itemLines = grp.items.map(
            (line) => `<div class="tf-item-line"><span class="tf-bullet">·</span><span>${line}</span></div>`
          );
          if (grp.isActiveTurn) {
            itemLines.push(`<div class="tf-item-line tf-thinking">${t('feedThinking')}</div>`);
          }
          return `
            <div class="tf-turn-group${grp.isPrev ? ' is-prev' : ''}">
              <div class="tf-turn-head">
                ${wcagSwatchHtml(grp.pid, grp.hex, 'tf-dot', `box-shadow:0 0 6px ${grp.hex}`)}
                <span class="tf-turn-name">${grp.name}</span>
                ${grp.roundLabel ? `<span class="tf-turn-tag">${grp.roundLabel}</span>` : ''}
              </div>
              <div class="tf-turn-items">${itemLines.join('')}</div>
            </div>
          `;
        })
        .join('');
      feedBox.innerHTML = `${roomHeadHtml}<div class="tf-feed-list">${groupsHtml}</div>`;
    }

    // 4. Action / build dock clone (Road / Settlement / City / Dev / Trade / End Turn)
    const dockWrap = document.getElementById('usp-dock-wrap');
    const dockClone = document.getElementById('usp-dock-clone');
    dockWrap?.classList.toggle('bar-right', true);
    if (dockClone) {
      dockClone.innerHTML = '';
      const origBar = document.getElementById('game-build-bar');
      if (origBar) {
        const barClone = origBar.cloneNode(true);
        barClone.removeAttribute('id');
        barClone.classList.toggle('hide-costs', !this.userPrefs.showBuildCosts);
        barClone.classList.toggle('show-counts', Boolean(this.userPrefs.showPieceCounts));
        barClone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
        barClone.querySelectorAll('button').forEach((btn) => {
          btn.disabled = false;
        });
        const remCounts = barClone.querySelectorAll('.gtool-rem');
        if (remCounts[0]) remCounts[0].textContent = String(Math.max(0, me?.availableRoads ?? 13));
        if (remCounts[1]) remCounts[1].textContent = String((me?.availableSettlementVariants || []).length);
        if (remCounts[2]) remCounts[2].textContent = String((me?.availableCityVariants || []).length);
        const pThumbs = thumbs?.pieces?.[meId];
        const icons = barClone.querySelectorAll('.gtool-3d-icon');
        if (icons[0] && pThumbs?.road) { icons[0].src = pThumbs.road; icons[0].classList.add('loaded'); }
        if (icons[1] && pThumbs?.settlement) { icons[1].src = pThumbs.settlement; icons[1].classList.add('loaded'); }
        if (icons[2] && pThumbs?.city) { icons[2].src = pThumbs.city; icons[2].classList.add('loaded'); }
        if (icons[3] && thumbs?.devCard) { icons[3].src = thumbs.devCard; icons[3].classList.add('loaded'); }
        dockClone.appendChild(barClone);
      }
    }

    // 5. Center Trading box clone
    const tradeCard = document.getElementById('usp-trade-card');
    if (tradeCard) {
      const cardThumbs = thumbs?.cards || {};
      const chipsHtml = [
        `<button type="button" class="player-chip active">${t('tradeAllPlayers')}</button>`,
        ...sampleState.playerOrder
          .filter((id) => id !== meId)
          .map((oid) => {
            const p = sampleState.players[oid];
            return `<button type="button" class="player-chip">${this._wcagDotHtml(oid, p.hex)}<span>${p.name}</span></button>`;
          }),
      ].join('');
      const wantHtml = RESOURCES.map((r) => {
        const rLabel = tRes(r).label;
        const src = cardThumbs[r] || '';
        const selected = r === 'erz';
        const cnt = selected ? 1 : 0;
        return `
          <div class="want-card-wrap">
            <div class="want-card-stage">
              <button type="button" class="want-card-btn${selected ? ' selected' : ''}">
                ${src ? `<img src="${src}" alt="${rLabel}" />` : `<span>${RESOURCE_META[r].icon}</span>`}
              </button>
            </div>
            <div class="want-stepper${selected ? ' is-active' : ''}">
              <button type="button" class="want-step-btn want-step-minus"${selected ? '' : ' disabled'}><svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6h7"/></svg></button>
              <span class="want-step-count${selected ? ' is-nonzero' : ''}">${cnt}</span>
              <button type="button" class="want-step-btn want-step-plus"><svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M6 2.5v7M2.5 6h7"/></svg></button>
            </div>
          </div>`;
      }).join('');
      tradeCard.innerHTML = `
        <div class="tf-head">
          <h3>${t('tradeTitle')}</h3>
          <button type="button" class="icon-mini-btn">✕</button>
        </div>
        <div class="trade-partner-row">
          <span class="trade-sublabel">${t('tradeTo')}</span>
          <div class="partner-chips">${chipsHtml}</div>
        </div>
        <div class="trade-want-block">
          <span class="trade-sublabel trade-want-label">${t('tradeWantLabel')}</span>
          <div class="ite-want-picker">${wantHtml}</div>
        </div>
        <div class="tf-actions trade-exec-actions">
          <button type="button" class="btn btn-ghost trade-bank-btn" disabled>${t('tradeBankBtn', { rate: 4 })}</button>
          <div class="pvs-arrows-badge trade-fan-arrows" aria-hidden="true">
            <svg viewBox="0 0 48 38" width="32" height="26" style="transform: rotate(90deg);">
              <path d="M4 11 H40 L33 5 M40 11 L33 17" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M44 27 H8 L15 21 M8 27 L15 33" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <button type="button" class="btn btn-primary">${t('tradeAskBtnAll')}</button>
        </div>
      `;
    }
  }

  async openUiScalePreview() {
    if (this.isUiScalePreview) return;
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    this.isUiScalePreview = true;
    this.closeSettingsModal();
    const sampleState = this._buildScalePreviewSampleState();
    this._previewSampleState = sampleState;

    const overlay = document.getElementById('ui-scale-preview-overlay');
    const bgImg = document.getElementById('usp-bg-img');
    const badgeHost = document.getElementById('usp-badges');
    const snapUrl = this.app.captureScalePreviewSnapshot(sampleState, badgeHost);
    if (bgImg && snapUrl) bgImg.src = snapUrl;

    this._populateScalePreviewUI(sampleState);
    overlay?.classList.remove('hidden');
    this._syncPreviewDiceCanvas();

    const curPct = Math.max(50, Math.min(200, Math.round(Number(this.userPrefs.uiScale) || 100)));
    this._previewScaleDraft = curPct;
    const slider = document.getElementById('range-ui-scale');
    if (slider) slider.value = String(curPct);
    this._updateUiScalePreview(curPct);
  }

  _updateUiScalePreview(pct) {
    const clamped = Math.max(50, Math.min(200, Math.round(Number(pct) || 100)));
    this._previewScaleDraft = clamped;
    const slider = document.getElementById('range-ui-scale');
    if (slider) slider.value = String(clamped);
    const minusBtn = document.getElementById('btn-scale-minus');
    const plusBtn = document.getElementById('btn-scale-plus');
    if (minusBtn) minusBtn.disabled = clamped <= 50;
    if (plusBtn) plusBtn.disabled = clamped >= 200;
    const overlay = document.getElementById('ui-scale-preview-overlay');
    overlay?.style.setProperty('--usp-preview-scale', String(clamped / 100));

    const bubble = document.getElementById('usp-live-val');
    if (bubble) {
      bubble.textContent = `${clamped}%`;
      const frac = (clamped - 50) / 150;
      bubble.style.left = `calc(${(frac * 100).toFixed(2)}% + ${((0.5 - frac) * 16).toFixed(2)}px)`;
    }

    const tradeWrap = document.getElementById('usp-trade-wrap');
    const tradeCard = document.getElementById('usp-trade-card');
    if (tradeWrap && tradeCard) {
      const scale = clamped / 100;
      const rectH = tradeCard.getBoundingClientRect().height || 0;
      const recCount = Math.max(1, (this._previewSampleState?.playerOrder?.length || 4) - 1);
      const estLiveMaxH = (225 + recCount * 48) * scale;
      const halfH = Math.round(Math.max(rectH || tradeCard.offsetHeight || 0, estLiveMaxH) * 0.5);
      if (halfH > 0) tradeWrap.style.setProperty('--action-half-h', `${halfH}px`);
    }
  }

  _teardownUiScalePreview(reopenSettings = true) {
    document.getElementById('ui-scale-preview-overlay')?.classList.add('hidden');
    const badgeHost = document.getElementById('usp-badges');
    if (badgeHost) badgeHost.innerHTML = '';
    const bgImg = document.getElementById('usp-bg-img');
    if (bgImg) bgImg.removeAttribute('src');
    this.isUiScalePreview = false;
    this._previewSampleState = null;

    if (reopenSettings) {
      this.openSettingsModal();
    }
  }

  _saveUiScalePreview() {
    const finalScale = Math.max(50, Math.min(200, Math.round(Number(this._previewScaleDraft) || 100)));
    this.userPrefs.uiScale = finalScale;
    this._saveUserPrefs();
    this._applyUiScale(finalScale);
    this._teardownUiScalePreview(true);
  }

  _syncQuitButtonUI() {
    this._syncOverviewBtn();
    const btn = document.getElementById('btn-open-setup');
    if (!btn) return;
    if (this._isGameOverBoardView) {
      btn.textContent = t('winBtnStats');
      btn.classList.remove('is-confirming');
      return;
    }
    if (!this.isGameActive) {
      btn.textContent = t('btnNewGame');
      btn.classList.remove('is-confirming');
      return;
    }
    const confirming = performance.now() < (this._quitConfirmUntil || 0);
    btn.textContent = confirming ? t('btnQuitConfirm') : t('btnQuitGame');
    btn.classList.toggle('is-confirming', confirming);
  }

  _onQuitButtonClick() {
    if (this._isGameOverBoardView) {
      this._isGameOverBoardView = false;
      this._syncQuitButtonUI();
      document.getElementById('modal-gameover')?.classList.remove('hidden');
      return;
    }
    if (!this.isGameActive) {
      this.openSetupModal();
      return;
    }
    const now = performance.now();
    if (now < (this._quitConfirmUntil || 0)) {
      this._quitToHomeLobby();
      return;
    }
    this._quitConfirmUntil = now + 3500;
    this._syncQuitButtonUI();
    clearTimeout(this._quitConfirmTimer);
    this._quitConfirmTimer = setTimeout(() => {
      this._quitConfirmUntil = 0;
      this._syncQuitButtonUI();
    }, 3550);
  }

  _quitToHomeLobby() {
    this._matchSeq += 1;
    clearTimeout(this._quitConfirmTimer);
    this._quitConfirmTimer = null;
    this._quitConfirmUntil = 0;
    this._activeSaveId = null;
    this._mpLeaveRoom();
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this._cancelBot();
    this._stopTurnTimer();
    this._clearFeedHoverHighlight();
    this._clearLiveTrade();
    this._stopVictoryConfetti();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this.isGameActive = false;
    this.isRevealingTokens = false;
    this.isIntroAnimating = false;
    this.isRollingDice = false;
    this.app.isSandboxMode = false;
    this.isSandboxScenarioPreview = false;
    this._isGameOverBoardView = false;
    this.app.cardStage?.setRevealAllDevs(false);
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._clearUndoStack();
    this.state = null;
    this._resetTurnFeed();
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');
    document.getElementById('victory-intro-overlay')?.classList.add('hidden');
    this._hideAllModals();
    this._resetBoardToLobbyBackdrop();
    this.setupPlayTab = 'home';
    this._syncQuitButtonUI();
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
    applyDOMTranslations();
  }

  _resetBoardToLobbyBackdrop() {
    this._isGameOverBoardView = false;
    this.turnFeedGroups = [];
    this._turnFeedInitialScrollDone = false;
    this._clearFeedHoverHighlight();
    const feedPanel = document.getElementById('turn-feed-panel');
    if (feedPanel) {
      feedPanel.classList.add('hidden');
      const list = document.getElementById('tf-feed-list');
      if (list) list.innerHTML = '';
    }
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');
    document.getElementById('victory-intro-overlay')?.classList.add('hidden');
    this.app.isSandboxMode = false;
    this._clearAllBgTimeouts();
    this._syncBackgroundHostTicker();
    this._handleCardStageHover(null);
    this.app.setOverviewMode?.(false);
    this._syncOverviewBtn();
    this.app.setTokensHidden(false);
    this.app.setGameModeActive(false);
    this.app.clearPlacedPieces(false);
    this.app.cardStage?.clearAllVisuals();
    this.app.setActivePlayerAndTool('rot', 'inspect');
    if (this.app.modeKey !== '3-4') {
      this.app.switchBoardMode('3-4', true);
    } else {
      this.app.shuffleIsland(false, { animateIntro: false });
    }
    this.app.camMovedSinceReset = false;
    this.app.resetCamera(true, this.app.camViewMode);
  }

  openSetupModal() {
    if (this.isOnline && this.isGameActive) {
      this._mpLeaveRoom();
    }
    if (this.mpView !== 'lobby') {
      this.setupPlayTab = 'home';
    }
    this._cancelBot();
    this._stopTurnTimer();
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');
    document.getElementById('turn-feed-panel')?.classList.add('hidden');
    this._syncOverviewBtn();
    this._clearLiveTrade();
    this._renderSetupModal();
    document.getElementById('modal-setup').classList.remove('hidden');
  }

  closeSetupModal() {
    document.getElementById('modal-setup').classList.add('hidden');
    if (this.isGameActive) this._renderPhaseBanner();
  }

  _mpClampCapacity(modeKey, curCap) {
    const minC = modeKey === '5-6' && !this.setupDraft.allowSmallGroupOnBigBoard ? 5 : 3;
    const maxC = modeKey === '5-6' ? 6 : 4;
    return Math.max(minC, Math.min(maxC, curCap || minC));
  }

  _mpGetLobbySeats() {
    if (this.mpView === 'lobby' && !this.isNetHost && this.mpGuestInfo?.seats) {
      return this.mpGuestInfo.seats;
    }
    if (this.mpView === 'lobby' && this.mpIsRecoveryLobby && this.mpRecoverySeats.length > 0) {
      return this.mpRecoverySeats.map((s) => ({
        id: s.id,
        name: s.name,
        isBot: Boolean(s.wasBot),
        isHost: Boolean(s.isHost),
        peerId: s.peerId || null,
        waiting: !s.wasBot && !s.isHost && !s.peerId,
      }));
    }
    const cap = this._mpClampCapacity(this.setupDraft.modeKey, this.mpCapacity);
    const seats = [];
    const usedColors = new Set();
    for (const h of this.mpHumans) {
      if (seats.length >= cap) break;
      if (!COLOR_ORDER.includes(h.colorId) || usedColors.has(h.colorId)) {
        const free = COLOR_ORDER.find((c) => !usedColors.has(c)) || 'rot';
        h.colorId = free;
      }
      usedColors.add(h.colorId);
      seats.push({
        id: h.colorId,
        name: h.name,
        isBot: false,
        isHost: Boolean(h.isHost),
        peerId: h.peerId,
      });
    }
    const botCount = Math.max(0, cap - seats.length);
    const resolvedBotColors = [];
    for (let i = 0; i < botCount; i++) {
      const preferred = this.mpBotColors?.[i];
      const nextColor =
        preferred && COLOR_ORDER.includes(preferred) && !usedColors.has(preferred)
          ? preferred
          : COLOR_ORDER.find((c) => !usedColors.has(c)) || 'lila';
      usedColors.add(nextColor);
      resolvedBotColors.push(nextColor);
      seats.push({
        id: nextColor,
        name: tColor(nextColor),
        isBot: true,
        isHost: false,
        peerId: null,
        botIndex: i,
      });
    }
    this.mpBotColors = resolvedBotColors;
    return seats;
  }

  _ensureSlotsMatchMode() {
    const pushSlot = () => {
      const used = new Set(this.setupDraft.slots.map((s) => s.id));
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'lila';
      this.setupDraft.slots.push({
        id: nextColor,
        name: tColor(nextColor),
        isBot: true,
      });
    };
    if (this.setupDraft.modeKey === '5-6') {
      const minSlots = this.setupDraft.allowSmallGroupOnBigBoard ? 3 : 5;
      while (this.setupDraft.slots.length < minSlots) pushSlot();
      while (this.setupDraft.slots.length > 6) this.setupDraft.slots.pop();
    } else {
      while (this.setupDraft.slots.length < 3) pushSlot();
      while (this.setupDraft.slots.length > 4) this.setupDraft.slots.pop();
    }
  }

  _renderSetupModal() {
    this._ensureSlotsMatchMode();
    const inLobby = this.mpView === 'lobby';
    const isGuestLobby = inLobby && !this.isNetHost;
    const isRecoveryHost = inLobby && this.isNetHost && this.mpIsRecoveryLobby;
    const isHome = !inLobby && this.setupPlayTab === 'home';
    const isOnlineHub = !inLobby && this.setupPlayTab === 'online';
    const isSoloSetup = !inLobby && this.setupPlayTab === 'solo';

    const titleEl = document.getElementById('setup-title');
    if (titleEl) {
      titleEl.textContent = isHome
        ? t('homeTitle')
        : isOnlineHub
        ? t('tabOnline')
        : inLobby
        ? t('mpLobbyTitle')
        : t('setupTitle');
    }
    document.getElementById('btn-setup-back')?.classList.toggle('hidden', isHome || inLobby);
    document.getElementById('setup-home-hub')?.classList.toggle('hidden', !isHome);
    if (isHome) this._renderHomeResumeSection();
    document.getElementById('setup-online-hub')?.classList.toggle('hidden', !isOnlineHub);
    document.getElementById('setup-lobby-banner')?.classList.toggle('hidden', !inLobby);
    document.getElementById('setup-config-section')?.classList.toggle('hidden', isHome || isOnlineHub || isGuestLobby || isRecoveryHost);
    document.getElementById('setup-players-section')?.classList.toggle('hidden', isHome || isOnlineHub);
    document.getElementById('setup-solo-footer')?.classList.toggle('hidden', !isSoloSetup);
    document.getElementById('setup-lobby-footer')?.classList.toggle('hidden', !inLobby);

    const mpNameInput = document.getElementById('mp-player-name');
    if (mpNameInput && !mpNameInput.value) {
      mpNameInput.value = this.userPrefs.playerName || '';
    }

    if (inLobby) {
      const codeEl = document.getElementById('mp-lobby-code');
      if (codeEl) codeEl.textContent = this.mpRoomCode || '000000';

      const hostVisRow = document.getElementById('mp-host-vis-row');
      hostVisRow?.classList.toggle('hidden', isGuestLobby || isRecoveryHost);

      document.querySelectorAll('.mp-vis-btn').forEach((b) => {
        b.classList.toggle('active', (b.dataset.vis === 'public') === this.mpIsPublic);
      });

      const waitEl = document.getElementById('mp-guest-wait-status');
      if (waitEl) {
        waitEl.classList.toggle('hidden', !isGuestLobby);
        if (isGuestLobby && this.mpGuestInfo) {
          const selfPeer = this.isSandboxGuestLobbyPreview ? 'sb_me' : this.net?.selfId;
          const selfClaimed = Boolean((this.mpGuestInfo.seats || []).find((s) => s.peerId && s.peerId === selfPeer));
          const needClaim = Boolean(this.mpGuestInfo.isRecoveryLobby && !selfClaimed);
          waitEl.textContent = needClaim ? t('mpClaimPrompt') : t('mpWaitingHost');
          waitEl.classList.toggle('is-claim-prompt', needClaim);
        } else {
          waitEl.textContent = t('mpWaitingHost');
          waitEl.classList.remove('is-claim-prompt');
        }
      }

      const seats = this._mpGetLobbySeats();
      const humanCount = seats.filter((s) => !s.isBot).length;
      const deleteAllBtn = document.getElementById('btn-mp-delete-all');
      if (deleteAllBtn) {
        deleteAllBtn.classList.toggle('hidden', !isRecoveryHost);
        deleteAllBtn.textContent = t('mpDeleteForAll');
      }

      const waitHumans = this.mpIsRecoveryLobby
        ? this.mpRecoverySeats.filter((s) => !s.wasBot && !s.isHost)
        : [];
      const joinedCount = waitHumans.filter((s) => Boolean(s.peerId)).length;
      const allHumansJoined = waitHumans.length === 0 || joinedCount >= waitHumans.length;

      const startBtn = document.getElementById('btn-mp-start');
      if (isGuestLobby) {
        startBtn?.classList.add('hidden');
      } else {
        startBtn?.classList.remove('hidden');
        if (startBtn) {
          startBtn.textContent = isRecoveryHost
            ? allHumansJoined
              ? t('mpResumeMatch')
              : t('mpImportFillBots')
            : t('mpStartGame');
          startBtn.disabled = isRecoveryHost ? false : humanCount < 2;
        }
      }
    } else {
      this.setupDraft.slots.forEach((s, idx) => {
        s.isBot = idx !== 0;
      });
    }

    document.querySelectorAll('.setup-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.setupMode === this.setupDraft.modeKey);
    });
    document.querySelectorAll('.setup-terrain-btn').forEach((b) => {
      b.classList.toggle('active', (b.dataset.balanced === 'true') === this.setupDraft.balancedTerrain);
    });
    document.querySelectorAll('.setup-numbers-btn').forEach((b) => {
      b.classList.toggle('active', (b.dataset.balanced === 'true') === this.setupDraft.balancedNumbers);
    });
    document.getElementById('chk-hide-tokens').checked = this.setupDraft.hideTokensInFounding;
    document.getElementById('chk-friendly-robber').checked = this.setupDraft.friendlyRobber;
    document.getElementById('chk-knight-after-seven').checked = this.setupDraft.allowKnightAfterSeven;
    document.getElementById('chk-hide-bank').checked = this.setupDraft.hideBankCounts;
    document.getElementById('chk-road-through-settlements').checked = this.setupDraft.allowRoadThroughSettlements;
    document.getElementById('chk-no-split-longest-road').checked = this.setupDraft.noSplitLongestRoad;
    const remProgChk = document.getElementById('chk-remove-played-progress');
    if (remProgChk) remProgChk.checked = Boolean(this.setupDraft.removePlayedProgressCards);
    const bankSingleChk = document.getElementById('chk-bank-shortage-single');
    if (bankSingleChk) bankSingleChk.checked = Boolean(this.setupDraft.bankShortageSinglePlayerPayout);
    const strictTradeChk = document.getElementById('chk-strict-trade-before-build');
    if (strictTradeChk) strictTradeChk.checked = Boolean(this.setupDraft.strictTradeBeforeBuild);
    const smallBigChk = document.getElementById('chk-small-group-big-board');
    if (smallBigChk) smallBigChk.checked = Boolean(this.setupDraft.allowSmallGroupOnBigBoard);
    document.getElementById('chk-full-turn-history').checked = this.setupDraft.fullTurnHistory;
    const activeSlots = inLobby ? this._mpGetLobbySeats() : this.setupDraft.slots;
    const is34 = activeSlots.length < 5;
    const sbpChk = document.getElementById('chk-sbp');
    if (sbpChk) {
      sbpChk.disabled = is34;
      sbpChk.checked = !is34 && this.setupDraft.useSpecialBuildPhase;
    }
    const sbpWrap = document.getElementById('wrap-sbp-toggle');
    if (sbpWrap) {
      sbpWrap.classList.remove('hidden');
      sbpWrap.classList.toggle('is-disabled', is34);
    }

    document.getElementById('range-win-vp').value = String(this.setupDraft.winVp);
    document.getElementById('val-win-vp').textContent = String(this.setupDraft.winVp);
    document.getElementById('range-discard-limit').value = String(this.setupDraft.discardLimit);
    document.getElementById('val-discard-limit').textContent = String(this.setupDraft.discardLimit);
    document.getElementById('setup-timer-label').textContent =
      this.setupDraft.turnTimerSec > 0 ? t('timerSeconds', { sec: this.setupDraft.turnTimerSec }) : t('timerOff');

    const diffKey = ['easy', 'medium', 'hard', 'pro', 'grandmaster'].includes(this.setupDraft.botDifficulty)
      ? this.setupDraft.botDifficulty
      : 'medium';
    document.querySelectorAll('.botdiff-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.botDiff === diffKey);
      b.disabled = isGuestLobby;
    });

    const playersTitleEl = document.getElementById('setup-players-title');
    if (playersTitleEl) {
      playersTitleEl.innerHTML = t('setupPlayersBots', { n: activeSlots.length });
    } else {
      const cntEl = document.getElementById('setup-player-count');
      if (cntEl) cntEl.textContent = String(activeSlots.length);
    }

    this._syncAdvRulesUI();
    this._renderRuleProfilesBar();

    const countBtns = document.getElementById('setup-count-btns');
    countBtns?.classList.toggle('hidden', isGuestLobby || isRecoveryHost);
    const botDiffCard = document.getElementById('wrap-bot-diff');
    if (botDiffCard) {
      botDiffCard.classList.toggle('hidden', isRecoveryHost || isGuestLobby);
    }
    if (inLobby) {
      const minAllowed = Math.max(3, this.mpHumans.length);
      document.getElementById('btn-remove-slot').disabled = this.mpCapacity <= minAllowed;
      document.getElementById('btn-add-slot').disabled = this.mpCapacity >= 6;
    } else {
      document.getElementById('btn-remove-slot').disabled = this.setupDraft.slots.length <= 3;
      document.getElementById('btn-add-slot').disabled = this.setupDraft.slots.length >= 6;
    }

    const list = document.getElementById('setup-slots-list');
    list.innerHTML = '';
    const colors = this.app.assets.boardSlots?.playerColors || {};
    const FALLBACK_HEX = {
      rot: '#e03131',
      blau: '#247df2',
      weiss: '#f2f4f7',
      orange: '#ff941a',
      gruen: '#34ad48',
      lila: '#a64ca0',
    };

    activeSlots.forEach((slot) => {
      const row = document.createElement('div');
      row.className = 'setup-slot-row';
      const cInfo = colors[slot.id] || { hex: FALLBACK_HEX[slot.id] || '#e03131', name: slot.id };
      const cName = tColor(slot.id);

      const colorBtn = document.createElement('button');
      colorBtn.type = 'button';
      colorBtn.className = 'slot-color-btn';
      const dispHex = getPlayerDisplayHex(slot.id, cInfo.hex);
      colorBtn.style.background = dispHex;
      colorBtn.style.setProperty('--wcag-ink', getContrastInk(dispHex));
      const sym = getPlayerSymbol(slot.id);
      if (sym) colorBtn.dataset.wcagSym = sym;
      if (isGuestLobby || isRecoveryHost) {
        colorBtn.disabled = true;
      } else {
        colorBtn.title = t('slotChangeColor', { color: cName });
        colorBtn.addEventListener('click', () => {
          if (inLobby) {
            const usedAllColors = new Set(activeSlots.map((s) => s.id));
            if (slot.isBot) {
              const bIdx = typeof slot.botIndex === 'number' ? slot.botIndex : -1;
              if (bIdx < 0) return;
              const curIdx = COLOR_ORDER.indexOf(slot.id);
              for (let step = 1; step <= COLOR_ORDER.length; step++) {
                const cand = COLOR_ORDER[(curIdx + step) % COLOR_ORDER.length];
                if (!usedAllColors.has(cand)) {
                  this.mpBotColors[bIdx] = cand;
                  this._renderSetupModal();
                  this._mpBroadcastLobby();
                  return;
                }
              }
              return;
            }
            const hObj = this.mpHumans.find((h) => h.peerId === slot.peerId);
            if (!hObj) return;
            const usedHumanColors = new Set(this.mpHumans.map((h) => h.colorId));
            const curIdx = COLOR_ORDER.indexOf(hObj.colorId);
            for (let step = 1; step <= COLOR_ORDER.length; step++) {
              const cand = COLOR_ORDER[(curIdx + step) % COLOR_ORDER.length];
              if (!usedAllColors.has(cand)) {
                hObj.colorId = cand;
                this._renderSetupModal();
                this._mpBroadcastLobby();
                return;
              }
            }
            for (let step = 1; step <= COLOR_ORDER.length; step++) {
              const cand = COLOR_ORDER[(curIdx + step) % COLOR_ORDER.length];
              if (!usedHumanColors.has(cand)) {
                hObj.colorId = cand;
                this._renderSetupModal();
                this._mpBroadcastLobby();
                return;
              }
            }
            return;
          }
          const used = new Set(this.setupDraft.slots.map((s) => s.id));
          const curIdx = COLOR_ORDER.indexOf(slot.id);
          for (let step = 1; step <= COLOR_ORDER.length; step++) {
            const cand = COLOR_ORDER[(curIdx + step) % COLOR_ORDER.length];
            if (!used.has(cand)) {
              const shouldRename = isAutoColorName(slot.name);
              slot.id = cand;
              if (shouldRename) {
                slot.name = tColor(cand);
              }
              this._renderSetupModal();
              return;
            }
          }
        });
      }

      let nameEl;
      if (inLobby) {
        nameEl = document.createElement('span');
        nameEl.className = 'slot-name-text';
        nameEl.textContent = slot.name;
      } else {
        nameEl = document.createElement('input');
        nameEl.type = 'text';
        nameEl.className = 'slot-name-input';
        nameEl.maxLength = 18;
        nameEl.value = slot.name;
        nameEl.addEventListener('input', (e) => {
          slot.name = e.target.value;
        });
      }

      if (inLobby) {
        const inRecovery = Boolean(this.mpIsRecoveryLobby || (isGuestLobby && this.mpGuestInfo?.isRecoveryLobby));
        const isYou = Boolean(
          (this.net?.selfId && slot.peerId === this.net.selfId) ||
            (this.isSandboxHostLobbyPreview && slot.isHost) ||
            (this.isSandboxGuestLobbyPreview && slot.peerId === 'sb_me')
        );
        const isWaiting = Boolean(slot.waiting);
        const isJoinedGuest = Boolean(!slot.isBot && !slot.isHost && !isWaiting && inRecovery);

        const selfPeer = this.isSandboxGuestLobbyPreview ? 'sb_me' : this.net?.selfId;
        const selfClaimed = Boolean((this.mpGuestInfo?.seats || []).find((s) => s.peerId && s.peerId === selfPeer));
        const canClaimSeat = Boolean(
          isGuestLobby &&
            inRecovery &&
            !slot.isBot &&
            !slot.isHost &&
            isWaiting &&
            (!selfClaimed || this.mpGuestInfo?.allowSwitch)
        );

        if (canClaimSeat) {
          const claimBtn = document.createElement('button');
          claimBtn.type = 'button';
          claimBtn.className = 'btn btn-primary btn-compact slot-claim-btn';
          claimBtn.textContent = t('mpClaimSeatBtn');
          claimBtn.addEventListener('click', () => {
            if (this.isSandboxGuestLobbyPreview && this.mpGuestInfo?.seats) {
              for (const s of this.mpGuestInfo.seats) {
                if (s.peerId === 'sb_me') {
                  s.peerId = null;
                  s.waiting = true;
                }
              }
              const chosen = this.mpGuestInfo.seats.find((s) => s.id === slot.id);
              if (chosen) {
                chosen.peerId = 'sb_me';
                chosen.waiting = false;
              }
              this._renderSetupModal();
              return;
            }
            this.net?.sendGuestAction({
              t: 'claim_seat',
              colorId: slot.id,
              clientId: this._getClientId(),
            });
          });
          row.append(colorBtn, nameEl, claimBtn);
        } else {
          const badge = document.createElement('span');
          badge.className = `slot-role-pill${isYou ? ' is-you' : isWaiting ? ' is-waiting' : isJoinedGuest ? ' is-connected' : ''}${this.isSandboxHostLobbyPreview && !slot.isBot && !slot.isHost ? ' is-clickable' : ''}`;
          badge.textContent = slot.isBot
            ? t('mpBotTag')
            : slot.isHost
            ? isYou
              ? `${t('mpHostTag')} (${t('mpYouTag')})`
              : t('mpHostTag')
            : isYou
            ? t('mpYouTag')
            : isWaiting
            ? t('mpWaitingRejoinTag')
            : isJoinedGuest
            ? t('mpConnectedTag')
            : t('slotHuman');
          if (this.isSandboxHostLobbyPreview && !slot.isBot && !slot.isHost) {
            badge.addEventListener('click', () => {
              const targetSeat = this.mpRecoverySeats.find((s) => s.id === slot.id);
              if (!targetSeat) return;
              targetSeat.peerId = targetSeat.peerId ? null : `sb_${slot.id}`;
              this._renderSetupModal();
            });
          }
          row.append(colorBtn, nameEl, badge);
        }
      } else {
        const badge = document.createElement('span');
        badge.className = `slot-role-pill${slot.isBot ? '' : ' is-you'}`;
        badge.textContent = slot.isBot ? t('slotBot') : t('slotHuman');
        row.append(colorBtn, nameEl, badge);
      }
      list.appendChild(row);
    });
  }

  async startSandboxMode() {
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    this._mpLeaveRoom();
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this._cancelBot();
    this._stopTurnTimer();
    this._clearFeedHoverHighlight();
    this._clearLiveTrade();
    this.isGameActive = false;
    this.isRevealingTokens = false;
    this.isIntroAnimating = false;
    this.isRollingDice = false;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._clearUndoStack();
    this.isSandboxScenarioPreview = false;
    this.state = null;
    this._resetTurnFeed();
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');
    this.closeSetupModal();
    this._hideAllModals();
    this.app.isSandboxMode = true;
    this.app.camMovedSinceReset = false;
    this.app.setTokensHidden(false);
    this.app.setGameModeActive(false);
    this.app.clearPlacedPieces();
    this.app.refreshBuildIndicators();
    this._renderSandboxScenarios();
    this._syncQuitButtonUI();
    applyDOMTranslations();
    this.app.resetCamera(true, this.app.camViewMode);
  }

  async startNewMatch() {
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    this._mpLeaveRoom();
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this._startMatchInternal();
    applyDOMTranslations();
  }

  _startMatchInternal() {
    this._cancelBot();
    this._stopTurnTimer();
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');
    document.getElementById('turn-feed-panel')?.classList.add('hidden');
    this._syncOverviewBtn();
    this._clearLiveTrade();
    this.closeSetupModal();
    this._hideAllModals();
    this.app.isSandboxMode = false;
    this.isSandboxScenarioPreview = false;
    this._isGameOverBoardView = false;
    this.app.cardStage?.setRevealAllDevs(false);
    this._resetTurnFeed();

    if (this.setupDraft.modeKey !== this.app.modeKey) {
      this.app.switchBoardMode(this.setupDraft.modeKey, true);
    } else {
      this.app.clearPlacedPieces();
    }

    this.app.avoidAdjacentSameResource = this.setupDraft.balancedTerrain;
    this.app.avoidAdjacentExtremeTokens = this.setupDraft.balancedNumbers;
    this.isIntroAnimating = true;
    this.isGameActive = true;
    this.isRollingDice = false;
    this.isRevealingTokens = false;
    this._activeSaveId = this.isOnline ? this.mpRoomCode || null : `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this._clearAllBgTimeouts();
    this._syncBackgroundHostTicker();
    this._matchSeq += 1;
    this._victoryShownMatchSeq = -1;
    this._turnActivePid = null;
    this._turnActiveStartMs = 0;
    this._stopVictoryConfetti();
    document.getElementById('victory-intro-overlay')?.classList.add('hidden');
    this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    clearTimeout(this._diceEnlargeTimer);
    this._diceHoldBanner = null;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._clearUndoStack();
    this.app.cardStage?.clearAllVisuals();

    // Zuerst Felder + ?-Steine ins leere Gitter fliegen lassen, danach startet Würfeln!
    this.app.shuffleIsland(false, {
      avoidAdjacentSameResource: this.setupDraft.balancedTerrain,
      avoidAdjacentExtremeTokens: this.setupDraft.balancedNumbers,
      animateIntro: true,
      hideTokens: this.setupDraft.hideTokensInFounding,
      onIntroComplete: () => {
        if (!this.isGameActive || !this.state) return;
        this.isIntroAnimating = false;
        this._syncToolForPhase();
        this.renderAll();
        this._maybeRunBotTurn(BOT_TIMING.TURN_START);
      },
    });

    const modeData = this.app.getModeData();
    this.state = createGameState({
      modeKey: this.setupDraft.modeKey,
      modeData,
      boardConfig: this.app.boardConfig,
      playerColors: this.app.assets.boardSlots.playerColors,
      setupPlayers: this.setupDraft.slots,
      useSpecialBuildPhase: this.setupDraft.useSpecialBuildPhase,
      hideTokensInFounding: this.setupDraft.hideTokensInFounding,
      friendlyRobber: this.setupDraft.friendlyRobber,
      allowKnightAfterSeven: this.setupDraft.allowKnightAfterSeven,
      hideBankCounts: this.setupDraft.hideBankCounts,
      allowRoadThroughSettlements: this.setupDraft.allowRoadThroughSettlements,
      noSplitLongestRoad: this.setupDraft.noSplitLongestRoad,
      removePlayedProgressCards: this.setupDraft.removePlayedProgressCards,
      bankShortageSinglePlayerPayout: this.setupDraft.bankShortageSinglePlayerPayout,
      strictTradeBeforeBuild: this.setupDraft.strictTradeBeforeBuild,
      fullTurnHistory: this.setupDraft.fullTurnHistory,
      discardLimit: this.setupDraft.discardLimit,
      turnTimerSec: this.setupDraft.turnTimerSec,
      winVp: this.setupDraft.winVp,
      botDifficulty: this.setupDraft.botDifficulty,
    });

    this.app.setGameModeActive(true);

    if (this.diceEngine) {
      this.diceEngine.resetBoard([3, 4]);
    }

    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (!this.app.camMovedSinceReset) {
      this.app.resetCamera(true, this.app.camViewMode);
    }
    playTurnSound('start');
  }

  // --- Serverless P2P Multiplayer (Lobby, Sync & Broadcasts) ----------------

  _syncNetDebugOverlay() {
    const show = Boolean(this.userPrefs?.showNetDebug);
    const el = document.getElementById('net-debug-panel');
    if (el) el.classList.toggle('hidden', !show);
    if (this._netDebugTimer) {
      clearInterval(this._netDebugTimer);
      this._netDebugTimer = null;
    }
    if (show) {
      this._renderNetDebugPanel();
      this._netDebugTimer = setInterval(() => this._renderNetDebugPanel(), 2000);
    }
  }

  _renderNetDebugPanel(infoOverride = null) {
    const el = document.getElementById('net-debug-panel');
    if (!el || !this.userPrefs?.showNetDebug) return;

    const info =
      infoOverride ||
      (this.net && typeof this.net.getDebugInfo === 'function'
        ? this.net.getDebugInfo()
        : {
            requestedMode: normalizeNetTransportMode(this.userPrefs.netTransportMode),
            activeTransport: 'idle',
            fallbackActive: false,
            role: 'idle',
            roomCode: null,
            trysteroPeers: 0,
            peerJsPeers: 0,
            openRelays: [],
            totalRelays: 0,
            lastError: null,
          });

    const transportLabels = {
      idle: 'Idle',
      'trystero-nostr': 'Trystero · Nostr',
      'trystero-nostr-legacy': 'Trystero · Nostr (v0.22)',
      'trystero-mqtt': 'Trystero · MQTT',
      'trystero-torrent': 'Trystero · BitTorrent',
      peerjs: 'PeerJS (0.peerjs.com)',
      local: 'Local (BroadcastChannel)',
    };
    const modeLabels = {
      auto: 'Auto',
      trystero_nostr: 'Forced: Nostr',
      trystero_mqtt: 'Forced: MQTT',
      trystero_torrent: 'Forced: BitTorrent',
      peerjs: 'Forced: PeerJS',
      local: 'Forced: Local',
    };

    const activeLabel = transportLabels[info.activeTransport] || info.activeTransport || 'Idle';
    const modeLabel = modeLabels[info.requestedMode] || info.requestedMode || 'Auto';

    let dotClass = 'net-debug-dot';
    if (info.activeTransport === 'local') dotClass += ' is-local';
    else if (info.activeTransport === 'peerjs') dotClass += ' is-fallback';
    else if (info.activeTransport && info.activeTransport !== 'idle') dotClass += ' is-online';

    el.textContent = '';

    const head = document.createElement('div');
    head.className = 'net-debug-head';
    const dot = document.createElement('span');
    dot.className = dotClass;
    const title = document.createElement('span');
    title.textContent = `NET: ${activeLabel} (${modeLabel})`;
    head.appendChild(dot);
    head.appendChild(title);
    el.appendChild(head);

    const roleRow = document.createElement('div');
    roleRow.className = 'net-debug-row';
    const roleText =
      info.role === 'host'
        ? `Host · #${info.roomCode || '—'}`
        : info.role === 'guest'
          ? `Guest · #${info.roomCode || '—'}`
          : 'Not in room';
    const standbys = [];
    if (info.activeTransport !== 'trystero-mqtt' && info.mqttStandby) standbys.push('MQTT');
    if (info.activeTransport !== 'peerjs' && info.fallbackActive) standbys.push('PeerJS');
    const standbyTag = standbys.length > 0 ? ` · ${standbys.join(' + ')} standby` : '';
    roleRow.textContent = `${roleText}${standbyTag}`;
    el.appendChild(roleRow);

    const peersRow = document.createElement('div');
    peersRow.className = 'net-debug-row';
    const peerParts = [`Primary ${info.trysteroPeers || 0}`];
    if (info.mqttStandby || info.mqttPeers) peerParts.push(`MQTT ${info.mqttPeers || 0}`);
    peerParts.push(`PeerJS ${info.peerJsPeers || 0}`);
    peersRow.textContent = `Peers: ${peerParts.join(' · ')}`;
    el.appendChild(peersRow);

    if (info.totalRelays > 0) {
      const relayRow = document.createElement('div');
      relayRow.className = 'net-debug-row';
      const hosts = Array.isArray(info.openRelays) && info.openRelays.length > 0
        ? ` (${info.openRelays.slice(0, 3).join(', ')})`
        : '';
      relayRow.textContent = `Relays: ${info.openRelays.length}/${info.totalRelays} open${hosts}`;
      el.appendChild(relayRow);
    }

    if (info.lastError) {
      const errRow = document.createElement('div');
      errRow.className = 'net-debug-err';
      errRow.textContent = `Last error: ${info.lastError}`;
      el.appendChild(errRow);
    }
  }

  _ensureNet() {
    if (this.net) {
      this.net.setTransportMode?.(this.userPrefs.netTransportMode);
      return this.net;
    }
    this.net = new IslandNet(
      {
        onPeerJoin: (peerId) => {
          if (!this.isNetHost || !peerId) return;
          if (this.mpView === 'lobby' && this.mpHumans.some((h) => h.peerId === peerId)) {
            this._mpBroadcastLobby(peerId);
          } else if (this.isOnline && this.isGameActive && this.mpPeerToColor.has(peerId)) {
            this._mpBroadcastGameState(null, peerId);
          }
        },
        onPeerLeave: (peerId) => this._mpHandlePeerLeave(peerId),
        onHostReceive: (msg, peerId) => this._mpHandleHostReceive(msg, peerId),
        onGuestState: (msg) => this._mpHandleGuestState(msg),
        onRemoteFx: (fx, peerId) => this._mpHandleRemoteFx(fx, peerId),
        onDebugChange: (info) => this._renderNetDebugPanel(info),
        onHostLost: () => {
          if (!this.isOnline || this.isNetHost) return;
          this._mpLeaveRoom();
          this.isGameActive = false;
          this.state = null;
          this._hideAllModals();
          this._resetBoardToLobbyBackdrop();
          this.setupPlayTab = 'online';
          this.mpView = null;
          this.openSetupModal();
          this._mpSetHubStatus(t('mpErrHostLeft'), true);
        },
      },
      {
        transportMode: this.userPrefs.netTransportMode,
      }
    );
    return this.net;
  }

  _mpSetHubStatus(msg, isError = false) {
    const el = document.getElementById('mp-hub-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', Boolean(isError));
  }

  _mpGetSavedPlayerName() {
    const inp = document.getElementById('mp-player-name');
    const name = sanitizePlayerName(inp?.value || this.userPrefs.playerName, t('defaultPlayerName'));
    this.userPrefs.playerName = name;
    this._saveUserPrefs();
    return name;
  }

  _mpSyncDirectory() {
    if (!this.net || !this.isNetHost) return;
    const seats = this._mpGetLobbySeats();
    const humanCount = this.mpHumans.length;
    const open =
      this.mpView === 'lobby' &&
      !this.mpIsRecoveryLobby &&
      this.mpIsPublic &&
      !this.isGameActive &&
      humanCount < seats.length;

    this.net.updateDirectoryAd(
      open
        ? {
            open: true,
            code: this.mpRoomCode,
            hostName: this.mpHumans[0]?.name || t('defaultPlayerName'),
            count: humanCount,
            maxPlayers: seats.length,
          }
        : null
    );
  }

  _mpBroadcastLobby(targetPeerId = null) {
    if (!this.net || !this.isNetHost || this.mpView !== 'lobby') return;
    this._mpSyncDirectory();
    const seats = this._mpGetLobbySeats();
    this.net.broadcastState(
      {
        kind: 'lobby',
        roomCode: this.mpRoomCode,
        isPublic: this.mpIsPublic,
        isRecoveryLobby: Boolean(this.mpIsRecoveryLobby),
        allowSwitch: Boolean(this.mpIsImportedLobby),
        capacity: seats.length,
        modeKey: this.setupDraft.modeKey,
        balancedTerrain: this.setupDraft.balancedTerrain,
        balancedNumbers: this.setupDraft.balancedNumbers,
        winVp: this.setupDraft.winVp,
        discardLimit: this.setupDraft.discardLimit,
        turnTimerSec: this.setupDraft.turnTimerSec,
        hideTokensInFounding: this.setupDraft.hideTokensInFounding,
        friendlyRobber: this.setupDraft.friendlyRobber,
        allowKnightAfterSeven: this.setupDraft.allowKnightAfterSeven,
        hideBankCounts: this.setupDraft.hideBankCounts,
        allowRoadThroughSettlements: this.setupDraft.allowRoadThroughSettlements,
        noSplitLongestRoad: this.setupDraft.noSplitLongestRoad,
        removePlayedProgressCards: this.setupDraft.removePlayedProgressCards,
        bankShortageSinglePlayerPayout: this.setupDraft.bankShortageSinglePlayerPayout,
        strictTradeBeforeBuild: this.setupDraft.strictTradeBeforeBuild,
        allowSmallGroupOnBigBoard: this.setupDraft.allowSmallGroupOnBigBoard,
        fullTurnHistory: this.setupDraft.fullTurnHistory,
        useSpecialBuildPhase: this.setupDraft.useSpecialBuildPhase,
        botDifficulty: this.setupDraft.botDifficulty,
        seats,
      },
      targetPeerId
    );
  }

  async _mpCreateRoom() {
    const name = this._mpGetSavedPlayerName();
    this._mpSetHubStatus(t('mpConnecting'), false);
    const createBtn = document.getElementById('btn-mp-create');
    if (createBtn) createBtn.disabled = true;
    try {
      const n = this._ensureNet();
      const code = n.generateRoomCode();
      const kind = await n.hostRoom(code, { open: false });
      this.mpNetKind = kind;
      this.isOnline = true;
      this.isNetHost = true;
      this.mpRoomCode = code;
      this.mpIsPublic = false;
      this.mpCapacity = this._mpClampCapacity(this.setupDraft.modeKey, this.setupDraft.slots.length);
      this.mpIsRecoveryLobby = false;
      this.mpRecoverySave = null;
      this.mpRecoverySeats = [];
      this.mpSeatClients = {};
      this.mpHumans = [{ peerId: n.selfId, clientId: this._getClientId(), name, colorId: 'rot', isHost: true }];
      this.mpBotColors = [];
      this.mpView = 'lobby';
      this.mpGuestInfo = null;
      this._mpSetHubStatus('', false);
      this._renderSetupModal();
      this._mpSyncDirectory();
    } catch {
      this._mpSetHubStatus(t('mpErrTimeout'), true);
    } finally {
      if (createBtn) createBtn.disabled = false;
    }
  }

  async _mpJoinByCode(explicitCode = null, reconnectMeta = null) {
    const raw = String(explicitCode || document.getElementById('input-mp-join-code')?.value || '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(raw)) {
      this._mpSetHubStatus(t('mpErrInvalidCode'), true);
      return;
    }
    const name = sanitizePlayerName(reconnectMeta?.playerName || this._mpGetSavedPlayerName(), t('defaultPlayerName'));
    const statusTarget = reconnectMeta ? 'setup-resume-status' : 'mp-hub-status';
    const setStatus = (msg, isErr) => {
      if (statusTarget === 'setup-resume-status') {
        const el = document.getElementById('setup-resume-status');
        if (el) {
          el.textContent = msg || '';
          el.classList.toggle('is-error', Boolean(isErr));
        }
      } else {
        this._mpSetHubStatus(msg, isErr);
      }
    };
    setStatus(t('mpConnecting'), false);
    const joinBtn = document.getElementById('btn-mp-join');
    const randBtn = document.getElementById('btn-mp-random');
    const resumeBtns = Array.from(document.querySelectorAll('.setup-resume-btn'));
    if (joinBtn) joinBtn.disabled = true;
    if (randBtn) randBtn.disabled = true;
    resumeBtns.forEach((b) => {
      b.disabled = true;
    });
    try {
      const n = this._ensureNet();
      await n.init();
      const res = await n.joinRoomByCode(raw, name, 8500, {
        clientId: reconnectMeta?.clientId || this._getClientId(),
        colorId: reconnectMeta?.seatColorId || null,
      });
      this.mpNetKind = res.kind;
      this.isOnline = true;
      this.isNetHost = false;
      this.mpRoomCode = raw;
      setStatus('', false);
      this._mpHandleGuestState(res.state);
    } catch (err) {
      const m = err?.message;
      if (m === 'deleted') {
        this._clearSavedGuestSession(raw);
        this._renderHomeResumeSection();
        setStatus(t('mpRoomDeletedNotice'), true);
        return;
      }
      const key = m === 'full' ? 'mpErrFull' : m === 'started' ? 'mpErrStarted' : 'mpErrTimeout';
      setStatus(t(key), true);
    } finally {
      if (joinBtn) joinBtn.disabled = false;
      if (randBtn) randBtn.disabled = false;
      resumeBtns.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  async _mpJoinRandom() {
    this._mpGetSavedPlayerName();
    this._mpSetHubStatus(t('mpSearching'), false);
    const randBtn = document.getElementById('btn-mp-random');
    const createBtn = document.getElementById('btn-mp-create');
    if (randBtn) randBtn.disabled = true;
    if (createBtn) createBtn.disabled = true;
    try {
      const n = this._ensureNet();
      const info = await n.init();
      this.mpNetKind = info.kind;
      const ad = await n.findRandomPublicRoom(4200);
      await this._mpJoinByCode(ad.code);
    } catch {
      this._mpSetHubStatus(t('mpErrNoPublic'), true);
    } finally {
      if (randBtn) randBtn.disabled = false;
      if (createBtn) createBtn.disabled = false;
    }
  }

  _mpLeaveRoom() {
    if (this.net) {
      this.net.leaveAll();
    }
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this.mpView = null;
    this.mpRoomCode = null;
    this.mpHumans = [];
    this.mpBotColors = [];
    this.mpPeerToColor.clear();
    this.mpColorToPeer.clear();
    this.mpGuestInfo = null;
    this.mpIsRecoveryLobby = false;
    this.mpRecoverySave = null;
    this.mpRecoverySeats = [];
    this.mpPendingRecoveryPeers?.clear();
    this.mpPendingMidGamePeers?.clear();
    this.mpPendingDisconnects = [];
    this.mpIsImportedLobby = false;
    this.mpSeatClients = {};
    document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
    applyDOMTranslations();
  }

  async _mpHostStartMatch() {
    if (this.isSandboxHostLobbyPreview) {
      this._exitSandboxHostLobbyPreview();
      return;
    }
    if (!this.isNetHost || this.mpView !== 'lobby') return;
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    if (this.mpIsRecoveryLobby && this.mpRecoverySave) {
      await this._mpStartRecoveredMatch();
      return;
    }
    const seats = this._mpGetLobbySeats();
    const humanCount = seats.filter((s) => !s.isBot).length;
    if (humanCount < 2) return;

    this.mpView = null;
    this.isOnline = true;
    this.isNetHost = true;
    this.mpPeerToColor.clear();
    this.mpColorToPeer.clear();
    this.mpSeatClients = {};
    for (const s of seats) {
      const hObj = this.mpHumans.find((h) => h.peerId === s.peerId);
      this.mpSeatClients[s.id] = {
        id: s.id,
        name: s.name,
        isBot: Boolean(s.isBot),
        isHost: Boolean(s.isHost),
        clientId: hObj?.clientId || null,
      };
      if (!s.isBot && s.peerId) {
        this.mpPeerToColor.set(s.peerId, s.id);
        this.mpColorToPeer.set(s.id, s.peerId);
      }
    }

    const hostSeat = seats.find((s) => s.isHost) || seats[0];
    this.localPlayerId = hostSeat.id;
    this.app.cardStage?.setLocalPlayerId(this.localPlayerId);
    this.setupDraft.slots = seats.map((s) => ({
      id: s.id,
      name: s.name,
      isBot: Boolean(s.isBot),
    }));

    this._mpSyncDirectory();
    this._startMatchInternal();
    applyDOMTranslations();
    this._syncQuitButtonUI();

    const boardSnapshot = serializeBoardConfig(this.app.boardConfig);
    for (const s of seats) {
      if (!s.isBot && !s.isHost && s.peerId) {
        this.net.broadcastState(
          {
            kind: 'match_start',
            modeKey: this.setupDraft.modeKey,
            boardConfig: boardSnapshot,
            seatColorId: s.id,
            matchSeq: this._matchSeq,
            state: serializeGameStateForPlayer(this.state, s.id),
          },
          s.peerId
        );
      }
    }
  }

  _mpReturnToLobby() {
    if (!this.isOnline || !this.isNetHost) return;
    this._cancelBot();
    this._stopTurnTimer();
    this._clearLiveTrade();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this._hideAllModals();
    this.isGameActive = false;
    this.state = null;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this._resetBoardToLobbyBackdrop();
    this.mpView = 'lobby';
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
    this._mpBroadcastLobby();
    applyDOMTranslations();
  }

  _mpBroadcastGameState(ev = null, targetPeerId = null, extra = {}) {
    if (!this.isOnline || !this.isNetHost || !this.net || !this.state) return;
    for (const h of this.mpHumans) {
      if (h.isHost || !h.peerId) continue;
      if (targetPeerId && h.peerId !== targetPeerId) continue;
      const colorId = this.mpPeerToColor.get(h.peerId) || h.colorId;
      const topUndo = this._undoStack?.length ? this._undoStack[this._undoStack.length - 1] : null;
      const canUndoForSeat = Boolean(
        topUndo &&
          topUndo.actorId === colorId &&
          !this.pendingUndo &&
          this.state.phase !== 'gameover' &&
          this.state.phase !== 'determine_starter' &&
          this.state.phase !== 'discard' &&
          this.state.phase !== 'robber' &&
          this.state.phase !== 'robber_steal' &&
          getActivePlayerId(this.state) === colorId
      );
      this.net.broadcastState(
        {
          kind: 'game_state',
          matchSeq: this._matchSeq,
          seatColorId: colorId,
          boardConfig: targetPeerId ? serializeBoardConfig(this.app.boardConfig) : null,
          state: serializeGameStateForPlayer(this.state, colorId),
          ev: personalizeEventForPlayer(ev, colorId),
          liveTrade: this._mpSnapshotLiveTrade(),
          liveUndo: this._mpSnapshotPendingUndo(),
          canUndo: canUndoForSeat,
          ...(targetPeerId || extra.includeTurnFeed
            ? { turnFeedGroups: structuredClone(this.turnFeedGroups || []) }
            : {}),
          ...extra,
        },
        h.peerId
      );
    }
  }

  _mpSnapshotLiveTrade() {
    const lt = this.liveTrade;
    if (!lt) return null;
    return {
      tradeId: lt.tradeId,
      proposerId: lt.proposerId,
      offer: { ...lt.offer },
      request: { ...lt.request },
      recipients: [...lt.recipients],
      responses: { ...lt.responses },
      remMs: lt.finished ? 0 : Math.max(0, lt.deadline - performance.now()),
      finished: Boolean(lt.finished),
      succeeded: Boolean(lt.succeeded),
      acceptedBy: lt.acceptedBy || null,
      resultText: lt.resultText || '',
      isCounterOffer: Boolean(lt.isCounterOffer),
    };
  }

  _mpApplyGuestLiveTrade(snap) {
    if (!snap) {
      if (this.liveTrade) {
        this._closeTradeUI();
      }
      return;
    }
    if (this.liveTrade && this.liveTrade.intervalId) clearInterval(this.liveTrade.intervalId);
    this.liveTrade = {
      tradeId: snap.tradeId,
      proposerId: snap.proposerId,
      isCounterOffer: Boolean(snap.isCounterOffer),
      offer: { ...snap.offer },
      request: { ...snap.request },
      recipients: [...snap.recipients],
      responses: { ...snap.responses },
      deadline: performance.now() + (snap.remMs || 0),
      finished: Boolean(snap.finished),
      succeeded: Boolean(snap.succeeded),
      acceptedBy: snap.acceptedBy || null,
      resultText: snap.resultText || '',
      intervalId: null,
      botTimeouts: [],
    };
    const lt = this.liveTrade;
    if (!lt.finished && snap.remMs > 0) {
      lt.intervalId = setInterval(() => {
        if (!this.liveTrade || this.liveTrade !== lt || lt.finished) return;
        const rem = Math.max(0, lt.deadline - performance.now());
        this._updateLiveTradeTimerOnly(rem);
      }, 100);
    }
    const involved =
      lt.proposerId === this.localPlayerId || lt.recipients.includes(this.localPlayerId);
    if (involved) {
      document.getElementById('modal-trade')?.classList.add('hidden');
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      document.getElementById('trade-proposal-popup')?.classList.remove('hidden');
      this._renderLiveTradeView();
    }
  }

  _mpHandlePeerLeave(peerId) {
    if (!this.isNetHost || !peerId) return;
    if (this.mpView === 'lobby') {
      if (this.mpIsRecoveryLobby && this.mpRecoverySeats.length > 0) {
        this.mpPendingRecoveryPeers?.delete(peerId);
        let changed = false;
        for (const s of this.mpRecoverySeats) {
          if (s.peerId === peerId && !s.isHost) {
            s.peerId = null;
            changed = true;
          }
        }
        const idx = this.mpHumans.findIndex((h) => h.peerId === peerId);
        if (idx >= 0 && !this.mpHumans[idx].isHost) {
          this.mpHumans.splice(idx, 1);
          changed = true;
        }
        if (changed) {
          this._renderSetupModal();
          this._mpBroadcastLobby();
        }
        return;
      }
      const idx = this.mpHumans.findIndex((h) => h.peerId === peerId);
      if (idx >= 0 && !this.mpHumans[idx].isHost) {
        this.mpHumans.splice(idx, 1);
        this._renderSetupModal();
        this._mpBroadcastLobby();
      }
      return;
    }
    if (this.isOnline && this.isGameActive && this.state) {
      const colorId = this.mpPeerToColor.get(peerId);
      if (colorId && this.state.players[colorId]) {
        const p = this.state.players[colorId];
        const cleanName = p.name.replace(/ \(Bot\)$/, '');
        const idx = this.mpHumans.findIndex((h) => h.peerId === peerId);
        if (idx >= 0) this.mpHumans.splice(idx, 1);
        this.mpPeerToColor.delete(peerId);
        this.mpColorToPeer.delete(colorId);

        if (!this.mpPendingDisconnects.some((d) => d.colorId === colorId)) {
          this.mpPendingDisconnects.push({ colorId, name: cleanName });
        }
        this._cancelBot();
        this._syncTurnTimer();
        this._renderMpDisconnectModal(false);
        const first = this.mpPendingDisconnects[0];
        const hex = this.state?.players?.[first.colorId]?.hex || this.app?.assets?.boardSlots?.playerColors?.[first.colorId]?.hex || '#ff941a';
        this.net?.sendFX({ fx: 'disconnect_pause', colorId: first.colorId, name: first.name, hex });
      }
    }
  }

  _renderMpDisconnectModal(isGuestView = false) {
    const modal = document.getElementById('modal-mp-disconnect');
    if (!modal) return;
    if (!this.mpPendingDisconnects || this.mpPendingDisconnects.length === 0) {
      modal.classList.add('hidden');
      return;
    }
    const cur = this.mpPendingDisconnects[0];
    const hex = getPlayerDisplayHex(
      cur.colorId,
      cur.hex || this.state?.players?.[cur.colorId]?.hex || this.app?.assets?.boardSlots?.playerColors?.[cur.colorId]?.hex || '#ff941a'
    );
    const dot = document.getElementById('mp-disconnect-dot');
    if (dot) {
      dot.style.background = hex;
      dot.style.setProperty('--wcag-ink', getContrastInk(hex));
      const sym = getPlayerSymbol(cur.colorId);
      if (sym) dot.dataset.wcagSym = sym;
    }
    const titleEl = document.getElementById('mp-disconnect-title');
    if (titleEl) titleEl.textContent = t('mpDisconnectTitle', { name: cur.name });
    document.getElementById('mp-disconnect-guest-wait')?.classList.toggle('hidden', !isGuestView);
    document.getElementById('mp-disconnect-actions')?.classList.toggle('hidden', isGuestView);
    modal.classList.remove('hidden');
  }

  _resolveMpDisconnectAsBots() {
    if (this.isSandboxDisconnectPreview) {
      this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;
      this.mpPendingDisconnects = [];
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      return;
    }
    if (!this.isOnline || !this.isNetHost || !this.state) {
      this.mpPendingDisconnects = [];
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      return;
    }
    for (const d of this.mpPendingDisconnects) {
      const p = this.state.players?.[d.colorId];
      if (!p) continue;
      p.isBot = true;
      if (!p.name.includes('Bot')) p.name = `${p.name} (Bot)`;
    }
    this.mpPendingDisconnects = [];
    document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
    this.net?.sendFX({ fx: 'disconnect_resume' });
    this._mpBroadcastGameState();
    this.renderAll();
    this._syncTurnTimer();
    if (this.state.phase === 'discard') {
      this._processDiscardQueue();
    } else {
      this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
    }
  }

  _mpPauseToRecoveryLobby() {
    if (this.isSandboxDisconnectPreview) {
      this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;
      this.mpPendingDisconnects = [];
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      this._triggerSandboxHostLobbyPreview();
      return;
    }
    if (!this.isOnline || !this.isNetHost || !this.state || !this.mpRoomCode) return;
    this._persistActiveSession();
    const disconnectedSet = new Set(this.mpPendingDisconnects.map((d) => d.colorId));
    this.mpPendingDisconnects = [];
    document.getElementById('modal-mp-disconnect')?.classList.add('hidden');

    const saved = {
      version: 2,
      saveId: this.mpRoomCode,
      savedAt: Date.now(),
      roomCode: this.mpRoomCode,
      mpIsPublic: Boolean(this.mpIsPublic),
      localPlayerId: this.localPlayerId || 'rot',
      modeKey: this.state.modeKey,
      boardConfig: serializeBoardConfig(this.app.boardConfig),
      state: serializeAuthoritativeState(this.state),
      setupDraft: structuredClone(this.setupDraft),
      seatClients: structuredClone(this.mpSeatClients),
      turnFeedGroups: structuredClone(this.turnFeedGroups || []),
    };

    const hostClientId = this._getClientId();
    const selfId = this.net?.selfId || 'host';
    this.mpRecoverySeats = (this.state.playerOrder || []).map((pid) => {
      const p = this.state.players?.[pid];
      const meta = this.mpSeatClients?.[pid] || {};
      const isHost = pid === this.localPlayerId;
      const connectedPeerId = isHost ? selfId : this.mpColorToPeer.get(pid) || null;
      const isDisc = disconnectedSet.has(pid);
      const wasBot = !isHost && !connectedPeerId && !isDisc && Boolean(p?.isBot);
      const cleanName = (meta.name || p?.name || tColor(pid)).replace(/ \(Bot\)$/, '');
      return {
        id: pid,
        name: cleanName,
        wasBot,
        isHost,
        clientId: isHost ? hostClientId : meta.clientId || null,
        peerId: connectedPeerId,
      };
    });

    this.mpHumans = this.mpRecoverySeats
      .filter((s) => !s.wasBot && s.peerId)
      .map((s) => ({
        peerId: s.peerId,
        clientId: s.clientId || null,
        name: s.name,
        colorId: s.id,
        isHost: s.isHost,
      }));

    this._cancelBot();
    this._stopTurnTimer();
    this._clearFeedHoverHighlight();
    this._clearLiveTrade();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this._hideAllModals();
    this.isGameActive = false;
    this.state = null;
    this.app.setGameModeActive(false);
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('robber-alert-box')?.classList.add('is-hidden');
    document.getElementById('hud-self-vp')?.classList.add('hidden');

    this.mpRecoverySave = saved;
    this.mpIsRecoveryLobby = true;
    this.mpIsImportedLobby = false;
    this.mpPendingRecoveryPeers.clear();
    this.mpPendingMidGamePeers.clear();
    this.mpCapacity = this.mpRecoverySeats.length;
    this.mpView = 'lobby';
    this.mpGuestInfo = null;
    this.setupPlayTab = 'online';

    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
    this._mpBroadcastLobby();
    applyDOMTranslations();
  }

  _mpHandleHostReceive(msg, peerId) {
    if (!this.isNetHost || !msg) return;
    if (msg.t === 'hello') {
      const existing = this.mpHumans.find((h) => h.peerId === peerId);
      const cleanName = sanitizePlayerName(msg.name, t('defaultPlayerName'));
      const recClientId = msg.reconnectClientId || msg.clientId || null;
      if (existing) {
        existing.name = cleanName;
        if (recClientId) existing.clientId = recClientId;
        if (this.mpView === 'lobby') {
          this._renderSetupModal();
          this._mpBroadcastLobby(peerId);
        } else if (this.isGameActive) {
          this._mpBroadcastGameState(null, peerId);
        }
        return;
      }

      if (this.mpView === 'lobby' && this.mpIsRecoveryLobby && this.mpRecoverySeats.length > 0) {
        const claimed = this.mpRecoverySeats.find((s) => s.peerId === peerId);
        if (claimed || this.mpPendingRecoveryPeers?.has(peerId)) {
          this._mpBroadcastLobby(peerId);
          return;
        }
        const hasOpenHumanSeat = this.mpRecoverySeats.some((s) => !s.wasBot && !s.isHost && !s.peerId);
        if (!hasOpenHumanSeat) {
          this.net.sendReject(peerId, 'full');
          return;
        }
        this.mpPendingRecoveryPeers.set(peerId, { peerId, clientId: recClientId, name: cleanName });
        this._mpBroadcastLobby(peerId);
        return;
      }

      // Laufende Partie: bekannten/getrennten Gast nahtlos wieder auf seinen Sitz lassen oder Sitzwahl anbieten
      if (this.mpView !== 'lobby' && this.isOnline && this.isGameActive && this.state) {
        const hasBotOrWaiting = (this.state.playerOrder || []).some(
          (pid) =>
            pid !== this.localPlayerId &&
            (this.state.players?.[pid]?.isBot || this.mpPendingDisconnects.some((d) => d.colorId === pid))
        );
        if (!hasBotOrWaiting) {
          this.net.sendReject(peerId, 'started');
          return;
        }
        const seatColorId = this._mpMatchMidGameSeat(recClientId, msg.preferColorId, cleanName);
        if (!seatColorId || !this.state.players?.[seatColorId]) {
          // Unbekannter Browser / manuelle Code-Eingabe: Gast wählen lassen, wer er war
          this.mpPendingMidGamePeers.set(peerId, { peerId, clientId: recClientId, name: cleanName });
          const hasFormerHumanOpen = (this.state.playerOrder || []).some((pid) => {
            if (pid === this.localPlayerId || this.mpColorToPeer.has(pid)) return false;
            const p = this.state.players?.[pid];
            const isDisc = this.mpPendingDisconnects.some((d) => d.colorId === pid);
            const wasHuman = !this.mpSeatClients?.[pid]?.isBot;
            return isDisc || (Boolean(p?.isBot) && wasHuman);
          });
          const midSeats = (this.state.playerOrder || []).map((pid) => {
            const p = this.state.players[pid];
            const isHost = pid === this.localPlayerId;
            const isDisc = this.mpPendingDisconnects.some((d) => d.colorId === pid);
            const wasRealBot = !isHost && !isDisc && Boolean(p?.isBot) && this.mpSeatClients?.[pid]?.isBot === true;
            const isOpenSeat =
              !isHost &&
              !this.mpColorToPeer.has(pid) &&
              (isDisc || (Boolean(p?.isBot) && (!hasFormerHumanOpen || !wasRealBot)));
            return {
              id: pid,
              name: p?.name || tColor(pid),
              isBot: Boolean(wasRealBot && hasFormerHumanOpen),
              isHost,
              peerId: isHost ? this.net.selfId : this.mpColorToPeer.get(pid) || null,
              waiting: isOpenSeat,
            };
          });
          this.net.broadcastState(
            {
              kind: 'pick_midgame_seat',
              roomCode: this.mpRoomCode,
              isPublic: this.mpIsPublic,
              isRecoveryLobby: true,
              allowSwitch: false,
              capacity: midSeats.length,
              modeKey: this.state.modeKey,
              seats: midSeats,
            },
            peerId
          );
          return;
        }
        this._mpAttachMidGamePeerToSeat(peerId, seatColorId, recClientId, cleanName);
        return;
      }

      if (this.mpView !== 'lobby') {
        this.net.sendReject(peerId, 'started');
        return;
      }
      const cap = this._mpClampCapacity(this.setupDraft.modeKey, this.mpCapacity);
      if (this.mpHumans.length >= cap) {
        this.net.sendReject(peerId, 'full');
        return;
      }
      const used = new Set(this.mpHumans.map((h) => h.colorId));
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'lila';
      this.mpHumans.push({ peerId, clientId: recClientId, name: cleanName, colorId: nextColor, isHost: false });
      this._renderSetupModal();
      this._mpBroadcastLobby();
      return;
    }

    if (msg.t === 'claim_seat' && this.mpView !== 'lobby' && this.isOnline && this.isGameActive && this.state) {
      const pid = msg.colorId;
      const p = this.state.players?.[pid];
      const canTake =
        p &&
        pid !== this.localPlayerId &&
        !this.mpColorToPeer.has(pid) &&
        (Boolean(p.isBot) || this.mpPendingDisconnects.some((d) => d.colorId === pid));
      if (!canTake) return;
      const pending = this.mpPendingMidGamePeers.get(peerId);
      this.mpPendingMidGamePeers.delete(peerId);
      this._mpAttachMidGamePeerToSeat(
        peerId,
        pid,
        pending?.clientId || msg.clientId || null,
        p.name.replace(/ \(Bot\)$/, '')
      );
      return;
    }

    if (msg.t === 'claim_seat' && this.mpView === 'lobby' && this.mpIsRecoveryLobby) {
      const target = this.mpRecoverySeats.find((s) => s.id === msg.colorId && !s.wasBot && !s.isHost);
      if (!target || (target.peerId && target.peerId !== peerId)) {
        this._mpBroadcastLobby(peerId);
        return;
      }
      for (const s of this.mpRecoverySeats) {
        if (s.peerId === peerId) s.peerId = null;
      }
      const pending = this.mpPendingRecoveryPeers.get(peerId);
      target.peerId = peerId;
      if (pending?.clientId || msg.clientId) target.clientId = pending?.clientId || msg.clientId;
      this.mpPendingRecoveryPeers.delete(peerId);
      this.mpHumans = this.mpHumans.filter((h) => h.colorId !== target.id && h.peerId !== peerId);
      this.mpHumans.push({
        peerId,
        clientId: target.clientId || null,
        name: target.name,
        colorId: target.id,
        isHost: false,
      });
      this._renderSetupModal();
      this._mpBroadcastLobby();
      return;
    }

    if (msg.t !== 'act' || !this.isOnline || !this.isGameActive || !this.state) return;
    const actorPid = this.mpPeerToColor.get(peerId);
    if (!actorPid) return;
    const activeId = getActivePlayerId(this.state);

    if (msg.act === 'discard') {
      const req = this.state.discardQueue?.find((d) => d.playerId === actorPid);
      if (this.state.phase !== 'discard' || !req) return;
      const res = performDiscard(this.state, actorPid, msg.plan);
      if (!res.ok) {
        this._mpBroadcastGameState(null, peerId);
        return;
      }
      this._clearUndoStack();
      this.app.cardStage?.animateSpendToBank(actorPid, msg.plan, this.state);
      this._pushEventToTurnFeed({ kind: 'discard', pid: actorPid, plan: msg.plan });
      this._mpBroadcastGameState({ kind: 'discard', pid: actorPid, plan: msg.plan });
      this._processDiscardQueue();
      return;
    }

    if (msg.act === 'trade_respond') {
      const lt = this.liveTrade;
      if (!lt || lt.finished || lt.tradeId !== msg.tradeId || !lt.recipients.includes(actorPid)) return;
      if (msg.accept) {
        this._acceptLiveTrade(actorPid);
      } else {
        lt.responses[actorPid] = 'rejected';
        if (lt.recipients.every((id) => lt.responses[id] === 'rejected')) {
          this._finishLiveTrade(false, this._getTradeRejectedBanner(lt));
        } else {
          this._renderLiveTradeView();
          this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
        }
      }
      return;
    }

    if (msg.act === 'trade_close') {
      if (this.liveTrade && this.liveTrade.proposerId === actorPid) {
        this._closeTradeUI();
        this.net.broadcastFx({ fx: 'trade_sync', liveTrade: null });
        this.renderAll();
      }
      return;
    }

    if (msg.act === 'trade_counter') {
      if (this.state.phase !== 'main') return;
      const turnOwnerId = getTurnOwnerId(this.state);
      if (!turnOwnerId || actorPid === turnOwnerId) return;
      this._clearLiveTrade();
      this._startLivePlayerTradeAuthoritative(actorPid, msg.offer, msg.request, turnOwnerId, {
        isCounterOffer: true,
      });
      return;
    }

    if (msg.act === 'undo_respond') {
      const pu = this.pendingUndo;
      if (!pu || pu.finished || pu.undoId !== msg.undoId || !pu.voters.includes(actorPid)) return;
      this._respondUndoVote(actorPid, Boolean(msg.accept));
      return;
    }

    if (msg.act === 'undo_cancel') {
      const pu = this.pendingUndo;
      if (pu && !pu.finished && pu.undoId === msg.undoId && pu.requesterId === actorPid) {
        this._cancelPendingUndo();
      }
      return;
    }

    if (msg.act === 'emote') {
      if (EMOTE_BY_ID.has(msg.emoteId)) {
        const now = performance.now();
        if (this._emoteMatchSeq !== this._matchSeq) {
          this._resetEmoteSessionCounters();
        }
        const st = this._hostEmoteStats.get(actorPid) || { count: 0, lastAt: 0 };
        const minGap = 4800;
        if (now - st.lastAt < minGap) return;
        st.count += 1;
        st.lastAt = now;
        this._hostEmoteStats.set(actorPid, st);
        this.showPlayerEmote(actorPid, msg.emoteId);
        this.net?.broadcastFx({ fx: 'emote', playerId: actorPid, emoteId: msg.emoteId });
      }
      return;
    }

    if (this.state.phase === 'discard' || actorPid !== activeId) return;

    if (msg.act === 'dice_shake') {
      if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
      if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      this._triggerDiceShakeAuthoritative();
    } else if (msg.act === 'dice_cup_drag') {
      if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
      if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      if (this.diceEngine && msg.cupSnapshot && this.diceEngine.mode === 'interactive_cup') {
        this.diceEngine.applyCupSnapshot(msg.cupSnapshot, 'interactive_cup', true);
        this.net.broadcastFx({ fx: 'dice_cup_drag', rollerId: actorPid, cupSnapshot: msg.cupSnapshot });
      }
    } else if (msg.act === 'dice_roll') {
      if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
      if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      const remoteCupMode = Boolean(msg.cupMode && msg.cupSnapshot);
      if (remoteCupMode && this.diceEngine) {
        this.diceEngine.applyCupSnapshot(msg.cupSnapshot, 'interactive_cup', true);
      }
      this._executePhysicsRoll(msg.shakeDuration || 0.44, remoteCupMode);
    } else if (msg.act === 'board') {
      this._executeAuthoritativeBoardAction(actorPid, msg.tool, msg.id);
    } else if (msg.act === 'steal') {
      if (this.state.phase !== 'robber_steal') return;
      const stealRes = performStealCard(this.state, actorPid, msg.victimId);
      if (!stealRes.ok) return;
      this._clearUndoStack();
      if (stealRes.stolenResource) {
        this.app.cardStage?.animateStealCard(msg.victimId, actorPid, stealRes.stolenResource, this.state);
      }
      playStealSound();
      this._syncToolForPhase();
      this.renderAll();
      this._mpBroadcastGameState({
        kind: 'steal_card',
        victimId: msg.victimId,
        thiefId: actorPid,
        resKey: stealRes.stolenResource || null,
      });
      this._maybeRunBotTurn();
    } else if (msg.act === 'buy_dev') {
      this._performBuyDevAction(actorPid);
    } else if (msg.act === 'play_dev') {
      this._performPlayDevAuthoritative(actorPid, msg.cardId);
    } else if (msg.act === 'dev_pick') {
      this._performDevPickAuthoritative(actorPid, msg.mode, msg.chosen || []);
    } else if (msg.act === 'bank_trade') {
      this._performBankTradeAuthoritative(actorPid, msg.offer, msg.request);
    } else if (msg.act === 'trade_start') {
      if (this.state.phase !== 'main') return;
      this.playerTradeOffer = { ...msg.offer };
      this.playerTradeRequest = { ...msg.request };
      this.tradeRecipientId = msg.recipientId || 'ALL';
      this._startLivePlayerTradeAuthoritative(actorPid, msg.offer, msg.request, msg.recipientId || 'ALL');
    } else if (msg.act === 'end_turn') {
      this._performEndTurnAuthoritative();
    } else if (msg.act === 'undo_request') {
      this._startUndoRequestAuthoritative(actorPid);
    }
  }

  async _mpHandleGuestState(msg) {
    if (!msg || this.isNetHost) return;
    if (msg.kind === 'lobby' || msg.kind === 'pick_midgame_seat') {
      this.mpPendingDisconnects = [];
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      const wasActive = this.isGameActive || this._isGameOverBoardView;
      if (wasActive) {
        this._cancelBot();
        this._stopTurnTimer();
        this._clearLiveTrade();
        this._clearUndoStack();
        this.app.cardStage?.closeInspect({ skipReturnAnim: true });
        this._hideAllModals();
        this.isGameActive = false;
        this.state = null;
        this._resetBoardToLobbyBackdrop();
      }
      this.isOnline = true;
      this.mpRoomCode = msg.roomCode || this.mpRoomCode;
      this.mpIsPublic = Boolean(msg.isPublic);
      this.mpCapacity = msg.capacity || 4;
      this.setupDraft.modeKey = msg.modeKey || '3-4';
      if (msg.balancedTerrain !== undefined) {
        this.setupDraft.balancedTerrain = Boolean(msg.balancedTerrain);
      }
      if (msg.balancedNumbers !== undefined) {
        this.setupDraft.balancedNumbers = Boolean(msg.balancedNumbers);
      }
      if (msg.allowRoadThroughSettlements !== undefined) {
        this.setupDraft.allowRoadThroughSettlements = Boolean(msg.allowRoadThroughSettlements);
      }
      if (msg.noSplitLongestRoad !== undefined) {
        this.setupDraft.noSplitLongestRoad = Boolean(msg.noSplitLongestRoad);
      }
      if (msg.removePlayedProgressCards !== undefined) {
        this.setupDraft.removePlayedProgressCards = Boolean(msg.removePlayedProgressCards);
      }
      if (msg.bankShortageSinglePlayerPayout !== undefined) {
        this.setupDraft.bankShortageSinglePlayerPayout = Boolean(msg.bankShortageSinglePlayerPayout);
      }
      if (msg.strictTradeBeforeBuild !== undefined) {
        this.setupDraft.strictTradeBeforeBuild = Boolean(msg.strictTradeBeforeBuild);
      }
      if (msg.allowSmallGroupOnBigBoard !== undefined) {
        this.setupDraft.allowSmallGroupOnBigBoard = Boolean(msg.allowSmallGroupOnBigBoard);
      }
      if (msg.useSpecialBuildPhase !== undefined) {
        this.setupDraft.useSpecialBuildPhase = Boolean(msg.useSpecialBuildPhase);
      }
      if (msg.hideTokensInFounding !== undefined) {
        this.setupDraft.hideTokensInFounding = Boolean(msg.hideTokensInFounding);
      }
      if (msg.fullTurnHistory !== undefined) {
        this.setupDraft.fullTurnHistory = Boolean(msg.fullTurnHistory);
      }
      if (msg.allowKnightAfterSeven !== undefined) {
        this.setupDraft.allowKnightAfterSeven = Boolean(msg.allowKnightAfterSeven);
      }
      if (msg.botDifficulty) this.setupDraft.botDifficulty = msg.botDifficulty;
      this.mpGuestInfo = msg;
      this.setupPlayTab = 'online';
      this.mpView = 'lobby';
      const selfSeat = (msg.seats || []).find((s) => s.peerId === this.net?.selfId);
      if (selfSeat) this.localPlayerId = selfSeat.id;
      this._renderSetupModal();
      document.getElementById('modal-setup')?.classList.remove('hidden');
      applyDOMTranslations();
      return;
    }

    if (msg.kind === 'match_start') {
      if (!this.app.assetsReady && this.app.assetsReadyPromise) {
        await this.app.assetsReadyPromise;
      }
      this._cancelBot();
      this._stopTurnTimer();
      document.getElementById('phase-banner')?.classList.add('hidden');
      document.getElementById('robber-alert-box')?.classList.add('is-hidden');
      this._clearLiveTrade();
      this._clearUndoStack();
      this.closeSetupModal();
      this._hideAllModals();
      this.mpView = null;
      this.isOnline = true;
      this.isNetHost = false;
      this.localPlayerId = msg.seatColorId;
      this._matchSeq = msg.matchSeq || 1;
      this.app.cardStage?.setLocalPlayerId(this.localPlayerId);
      this.app.cardStage?.clearAllVisuals();

      if (msg.modeKey !== this.app.modeKey) {
        this.app.switchBoardMode(msg.modeKey, true);
      } else {
        this.app.clearPlacedPieces();
      }

      this.state = deserializeGameState(msg.state);
      this.state.modeData = this.app.getModeData();
      if (Array.isArray(msg.turnFeedGroups)) {
        this.turnFeedGroups = structuredClone(msg.turnFeedGroups);
      }
      const hasExistingBoardState =
        this.state.roads.size > 0 || this.state.settlements.size > 0 || this.state.turnNumber > 1 || this.state.phase !== 'determine_starter';

      if (hasExistingBoardState) {
        this.isIntroAnimating = false;
        this.isGameActive = true;
        this.isRollingDice = false;
        this.isRevealingTokens = false;
        this._diceHoldUntil = 0;
        this._diceEnlargeWaitUntil = 0;
        clearTimeout(this._diceEnlargeTimer);
        this._starterBannerHold = null;
        this._visualTurnPid = null;

        this._hydrateBoardFromState(msg.boardConfig, this.state);
      } else {
        this.isIntroAnimating = true;
        this.isGameActive = true;
        this.isRollingDice = false;
        this.isRevealingTokens = false;
        this._diceHoldUntil = 0;
        this._diceEnlargeWaitUntil = 0;
        clearTimeout(this._diceEnlargeTimer);
        this._starterBannerHold = null;
        this._visualTurnPid = null;

        this.app.shuffleIsland(false, {
          boardConfig: msg.boardConfig,
          animateIntro: true,
          hideTokens: this.state.hideTokensInFounding,
          onIntroComplete: () => {
            if (!this.isGameActive || !this.state) return;
            this.isIntroAnimating = false;
            this._syncToolForPhase();
            this.renderAll();
          },
        });
      }

      this.app.setGameModeActive(true);
      if (this.diceEngine) this.diceEngine.resetBoard([3, 4]);
      this._saveGuestSession();
      this._syncToolForPhase();
      this.renderAll();
      if (!this.app.camMovedSinceReset) {
        this.app.resetCamera(true, this.app.camViewMode);
      }
      playTurnSound('start');
      applyDOMTranslations();
      this._syncQuitButtonUI();
      return;
    }

    if (msg.kind === 'game_state' && msg.state) {
      if (!this.app.assetsReady && this.app.assetsReadyPromise) {
        await this.app.assetsReadyPromise;
      }
      if (msg.seatColorId) {
        this.localPlayerId = msg.seatColorId;
        this.app.cardStage?.setLocalPlayerId(this.localPlayerId);
      }
      this.state = deserializeGameState(msg.state);
      this.state.modeData = this.app.getModeData();
      if (Array.isArray(msg.turnFeedGroups)) {
        this.turnFeedGroups = structuredClone(msg.turnFeedGroups);
      }
      this.mpCanUndo = Boolean(msg.canUndo);
      if (Array.isArray(msg.turnFeedGroups)) {
        this.turnFeedGroups = structuredClone(msg.turnFeedGroups);
      }
      if (this.state.phase === 'gameover') {
        this._clearSavedGuestSession();
      } else {
        this._saveGuestSession();
      }
      if (msg.ev?.kind === 'undo_applied') {
        this._applyRemoteUndoReset(msg.ev);
      } else if (msg.ev) {
        this._mpApplyRemoteEvent(msg.ev);
      }
      if (msg.liveTrade !== undefined) {
        this._mpApplyGuestLiveTrade(msg.liveTrade);
      }
      if (msg.liveUndo !== undefined) {
        this._mpApplyGuestLiveUndo(msg.liveUndo);
      }
      this._mpSyncGuestPrompts();
      this._syncToolForPhase();
      this.renderAll();
    }
  }

  _mpSyncGuestPrompts() {
    if (!this.isOnline || this.isNetHost || !this.state) return;
    // 1. Discard prompt (parallel for all affected online guests)
    const discardEl = document.getElementById('modal-discard');
    const localDiscard = this._getLocalDiscardEntry();
    const discardKey = localDiscard ? this._getDiscardSubmitKey(localDiscard) : null;
    if (!localDiscard) {
      this._submittedDiscardKey = null;
    }
    const canShowDicePrompts = !this.isRollingDice && performance.now() >= this._diceHoldUntil;
    const needLocalDiscard = Boolean(
      localDiscard && canShowDicePrompts && this._submittedDiscardKey !== discardKey
    );
    if (needLocalDiscard) {
      if (discardEl?.classList.contains('hidden')) {
        this.openDiscardModal(localDiscard.playerId, localDiscard.required);
      }
    } else {
      discardEl?.classList.add('hidden');
      if (document.getElementById('modal-trade')?.classList.contains('hidden')) {
        this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      }
    }

    // 2. Steal prompt
    const stealEl = document.getElementById('modal-steal');
    const needLocalSteal =
      this.state.phase === 'robber_steal' &&
      getActivePlayerId(this.state) === this.localPlayerId &&
      (this.state._stealTargets?.length || 0) >= 2;
    if (needLocalSteal) {
      if (stealEl?.classList.contains('hidden')) {
        this.openStealModal(this.state._stealTargets);
      }
    } else {
      stealEl?.classList.add('hidden');
    }

    // 3. Year of Plenty / Monopoly pick prompt
    const pickEl = document.getElementById('modal-dev-pick');
    const needPick =
      (this.state.phase === 'year_of_plenty' || this.state.phase === 'monopoly') &&
      getTurnOwnerId(this.state) === this.localPlayerId &&
      this.app.cardStage?.inspectState?.kind !== 'dev-announce';
    if (needPick) {
      const nextMode = this.state.phase === 'year_of_plenty' ? 'yearOfPlenty' : 'monopoly';
      if (pickEl?.classList.contains('hidden') || this.devPickMode !== nextMode) {
        this.devPickMode = nextMode;
        this.devPickChosen = [];
        this._renderDevPickModal();
        pickEl?.classList.remove('hidden');
      }
    } else {
      pickEl?.classList.add('hidden');
    }
  }

  _mpApplyRemoteEvent(ev) {
    if (!ev || !this.state) return;
    const cs = this.app.cardStage;
    if (ev.kind === 'place_settlement') {
      this.app.animatePlaceSettlement(ev.pid, ev.id, ev.variant);
      if (!ev.isFounding) cs?.animateSpendToBank(ev.pid, BUILD_COSTS.settlement, this.state);
      else if (ev.gainedMap) cs?.animatePayouts({ [ev.pid]: ev.gainedMap }, this.state);
    } else if (ev.kind === 'place_road') {
      this.app.animatePlaceRoad(ev.pid, ev.id);
      if (!ev.isFounding && !ev.isFree) cs?.animateSpendToBank(ev.pid, BUILD_COSTS.road, this.state);
      if (ev.revealTokens) this._triggerTokenRevealCascade();
    } else if (ev.kind === 'upgrade_city') {
      this.app.animateUpgradeCity(ev.pid, ev.id, ev.variant);
      cs?.animateSpendToBank(ev.pid, BUILD_COSTS.city, this.state);
    } else if (ev.kind === 'move_robber') {
      this.app.animateMoveRobber(ev.hexId);
      if (ev.autoStolen) {
        cs?.animateStealCard(ev.autoStolen.victimId, ev.pid, ev.autoStolen.stolenResource, this.state);
      }
    } else if (ev.kind === 'steal_card') {
      cs?.animateStealCard(ev.victimId, ev.thiefId, ev.resKey, this.state);
      playStealSound();
    } else if (ev.kind === 'discard') {
      if (ev.pid && ev.pid !== this.localPlayerId) {
        cs?.animateSpendToBank(ev.pid, ev.plan, this.state);
      }
    } else if (ev.kind === 'discard_batch') {
      for (const item of ev.items || []) {
        if (item?.pid && item.pid !== this.localPlayerId) {
          cs?.animateSpendToBank(item.pid, item.plan, this.state);
        }
      }
    } else if (ev.kind === 'buy_dev') {
      playDevCardSound('buy');
      cs?.animateBuyDevCard(ev.pid, ev.card, BUILD_COSTS.devCard, this.state);
    } else if (ev.kind === 'play_dev') {
      playDevCardSound('play');
      const isMe = ev.pid === this.localPlayerId;
      if (ev.devType === 'knight') {
        cs?.holdPlayedKnight(ev.pid);
      } else if (ev.devType === 'roadBuilding' || ev.devType === 'yearOfPlenty' || ev.devType === 'monopoly') {
        cs?.holdDevDeckReturn();
      }
      if (ev.devType === 'monopoly' && ev.monopolyHold?.takenByVictim) {
        cs?.holdPendingMonopoly(ev.pid, ev.monopolyHold.resKey, ev.monopolyHold.takenByVictim);
      }
      if (ev.awardRoad) cs?.holdAwardTransfer('longestRoad', ev.awardRoad.prev);
      if (ev.awardArmy) cs?.holdAwardTransfer('largestArmy', ev.awardArmy.prev);
      const holdDeck = ev.devType === 'roadBuilding' || ev.devType === 'yearOfPlenty' || ev.devType === 'monopoly';
      const evAwards = { awardRoad: ev.awardRoad, awardArmy: ev.awardArmy };
      if (isMe) {
        const isPick = ev.devType === 'monopoly' || ev.devType === 'yearOfPlenty';
        const seq = this._matchSeq;
        this._announceDevCardPlay(ev.pid, ev.devType, {
          isSelf: true,
          autoDismissSec: 2.2,
          releaseDeckHold: holdDeck,
          onDone: () => {
            if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
            if (isPick) this._mpSyncGuestPrompts();
            else {
              this._runPostPlayDevAwards(evAwards, () => {
                if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
                this._syncToolForPhase();
                this.renderAll();
              });
            }
          },
        });
      } else {
        const waitForPick = ev.devType === 'monopoly' || ev.devType === 'yearOfPlenty';
        const seq = this._matchSeq;
        this._announceDevCardPlay(ev.pid, ev.devType, {
          autoDismissSec: waitForPick ? 0 : 2.35,
          releaseDeckHold: holdDeck,
          onDone: waitForPick
            ? null
            : () => {
                if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
                this._runPostPlayDevAwards(evAwards, () => {
                  if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
                  this._syncToolForPhase();
                  this.renderAll();
                });
              },
        });
      }
    } else if (ev.kind === 'year_of_plenty') {
      const runYoP = () => {
        if (ev.gainedMap) cs?.animatePayouts({ [ev.pid]: ev.gainedMap }, this.state);
      };
      if (cs?.inspectState?.kind === 'dev-announce') {
        const prevCb = cs.inspectState.onClose;
        cs.inspectState.onClose = () => {
          prevCb?.();
          runYoP();
        };
        cs.closeInspect();
      } else {
        runYoP();
      }
    } else if (ev.kind === 'monopoly') {
      if (ev.totalTaken > 0) cs?.holdPendingMonopoly(ev.pid, ev.resKey, ev.takenByVictim);
      const runMono = () => {
        if (ev.totalTaken > 0) cs?.animateMonopolyTransfer(ev.pid, ev.resKey, ev.takenByVictim, this.state);
      };
      if (cs?.inspectState?.kind === 'dev-announce') {
        const prevCb = cs.inspectState.onClose;
        cs.inspectState.onClose = () => {
          prevCb?.();
          runMono();
        };
        cs.closeInspect();
      } else {
        runMono();
      }
    } else if (ev.kind === 'bank_trade') {
      cs?.animateSpendToBank(ev.pid, ev.offer, this.state);
      cs?.animatePayouts({ [ev.pid]: ev.req }, this.state);
      playTradeSound(true);
    } else if (ev.kind === 'player_trade') {
      const seq = this._matchSeq;
      const hasPopup =
        this.liveTrade && !document.getElementById('trade-proposal-popup')?.classList.contains('hidden');
      if (hasPopup) {
        cs?.holdPendingPlayerTrade(ev.fromId, ev.toId, ev.offer, ev.req);
      }
      const runTradeAnim = () => {
        if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
        this._closeTradeUI();
        cs?.animatePlayerTrade(ev.fromId, ev.toId, ev.offer, ev.req, this.state, {
          alreadyReservedPending: hasPopup,
        });
        playTradeSound(false);
      };
      if (hasPopup) {
        setTimeout(runTradeAnim, 1050);
      } else {
        runTradeAnim();
      }
    }
    this._pushEventToTurnFeed(ev);
    if (ev.kind !== 'play_dev') {
      if (ev.awardRoad) {
        playAwardSound();
        cs?.animateAwardTransfer('longestRoad', ev.awardRoad.prev, ev.awardRoad.next, this.state);
      }
      if (ev.awardArmy) {
        playAwardSound();
        cs?.animateAwardTransfer('largestArmy', ev.awardArmy.prev, ev.awardArmy.next, this.state);
      }
    }
  }

  _mpHandleRemoteFx(fx) {
    if (fx?.fx === 'room_deleted' && this.isOnline && !this.isNetHost) {
      if (!fx.roomCode || fx.roomCode === this.mpRoomCode) {
        this._clearSavedGuestSession(fx.roomCode || this.mpRoomCode);
        this._mpLeaveRoom();
        this.isGameActive = false;
        this.state = null;
        this._hideAllModals();
        this._resetBoardToLobbyBackdrop();
        this.setupPlayTab = 'home';
        this.mpView = null;
        this.openSetupModal();
        const stEl = document.getElementById('setup-resume-status');
        if (stEl) {
          stEl.textContent = t('mpRoomDeletedNotice');
          stEl.classList.add('is-error');
        }
      }
      return;
    }
    if (fx.fx === 'disconnect_pause' && this.isOnline && !this.isNetHost && this.isGameActive) {
      this.mpPendingDisconnects = [{ colorId: fx.colorId, name: fx.name || tColor(fx.colorId), hex: fx.hex }];
      this._renderMpDisconnectModal(true);
      return;
    }
    if (fx.fx === 'disconnect_resume' && this.isOnline && !this.isNetHost) {
      this.mpPendingDisconnects = [];
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      return;
    }
    if (!this.isOnline || this.isNetHost || !this.isGameActive || !fx) return;
    if (fx.fx === 'trade_sync') {
      this._mpApplyGuestLiveTrade(fx.liveTrade);
      return;
    }
    if (fx.fx === 'undo_sync') {
      this._mpApplyGuestLiveUndo(fx.liveUndo);
      return;
    }
    if (fx.fx === 'emote') {
      if (fx.playerId && fx.playerId !== this.localPlayerId && EMOTE_BY_ID.has(fx.emoteId)) {
        this.showPlayerEmote(fx.playerId, fx.emoteId);
      }
      return;
    }
    if (fx.fx === 'dice_cup_drag' && this.diceEngine) {
      if (fx.rollerId === this.localPlayerId || this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      if (fx.cupSnapshot) {
        this.diceEngine.applyCupSnapshot(fx.cupSnapshot, 'interactive_cup', false);
      }
      return;
    }
    if (fx.fx === 'dice_shake' && this.diceEngine) {
      if (fx.cupSnapshot) {
        this.diceEngine.applyCupSnapshot(fx.cupSnapshot, 'interactive_cup', false);
      } else if (fx.cupOpen) {
        this.diceEngine.shakeCup(0.45, fx.seed);
      } else {
        this.diceEngine.loadCup([false, false], false, fx.seed);
      }
      this._syncDiceStage();
      return;
    }
    if (fx.fx === 'dice_roll_start' && this.diceEngine) {
      this._guestRollSeq += 1;
      clearTimeout(this._pendingDiceResultTimer);
      this._pendingDiceResultTimer = null;
      this._visualTurnPid = null;
      this.isRollingDice = true;
      this._renderPhaseBanner();
      this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      this.app._applyBorderColorPreference?.();
      this._syncDiceStage();
      if (fx.cupMode && fx.cupSnapshot) {
        this.diceEngine.applyCupSnapshot(fx.cupSnapshot, 'interactive_cup', true);
        this.diceEngine.throwCup(null, fx.seed, fx.targetValues || null);
      } else if (this.diceEngine.mode === 'interactive_cup' && fx.cupMode !== false) {
        this.diceEngine.throwCup(null, fx.seed, fx.targetValues || null);
      } else {
        this.diceEngine.quickRoll([false, false], fx.shakeDuration || 0.44, null, fx.seed, fx.targetValues || null);
      }
      return;
    }
    if (fx.fx === 'dice_roll_result') {
      const seq = this._matchSeq;
      const rollSeq = this._guestRollSeq;
      const arrivedAt = performance.now();
      let finalized = false;

      const finalizeResult = () => {
        if (finalized || !this.isGameActive || !this.state || seq !== this._matchSeq || rollSeq !== this._guestRollSeq) return;
        finalized = true;
        clearTimeout(this._pendingDiceResultTimer);
        this._pendingDiceResultTimer = null;

        this.isRollingDice = false;
        const holdMs = fx.holdMs || 900;
        const remainingHold = Math.max(350, holdMs - (performance.now() - arrivedAt));
        this._diceHoldUntil = performance.now() + remainingHold;
        if (this.diceEngine && fx.snapshot) {
          this.diceEngine.applySettledSnapshot(fx.snapshot.values, fx.snapshot.held, fx.snapshot.poses);
        }
        if (fx.state) {
          this.state = deserializeGameState(fx.state);
          this.state.modeData = this.app.getModeData();
        }
        this._visualTurnPid = fx.visualTurnPid || fx.rollerId || null;
        this._starterBannerHold = fx.starterHold || null;
        if (fx.isStarter) {
          if (fx.sum != null) {
            const r = fx.starterRound || 1;
            this._pushTurnFeed(fx.rollerId, t('feedRolled', { sum: fx.sum }), {
              turnKey: `starter:${r}:${fx.rollerId}`,
              roundMeta: { kind: 'starter', round: r },
              roundLabel: r > 1 ? t('feedRoundTie', { round: r }) : t('feedRoundStarter'),
              i18n: { key: 'feedRolled', sum: fx.sum },
            });
          }
          if (fx.stage === 'winner') playTurnSound('starter_win');
          else if (fx.stage === 'tiebreaker') playTurnSound('starter_tie');
          else playTurnSound('starter_roll');
        } else {
          this._pushTurnFeed(fx.rollerId, t('feedRolled', { sum: fx.sum }), {
            i18n: { key: 'feedRolled', sum: fx.sum },
          });
          if (fx.sum === 7) {
            playRobberThud();
          } else if (fx.hasPayouts && fx.payouts) {
            this.app.cardStage?.holdPendingPayouts(fx.payouts, this.state);
          }
        }
        this.renderAll();

        setTimeout(() => {
          if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
          this._diceHoldUntil = 0;
          this._diceEnlargeWaitUntil = 0;
          clearTimeout(this._diceEnlargeTimer);
          this._starterBannerHold = null;
          if (fx.isStarter) {
            const nextActive = getActivePlayer(this.state);
            const waitForBot = this.state.phase === 'determine_starter' && nextActive?.isBot;
            if (!waitForBot) this._visualTurnPid = null;
            this._syncToolForPhase();
            this.renderAll();
            return;
          }
          this._visualTurnPid = null;
          this._syncDiceStage();
          if (fx.hasPayouts && fx.payouts) {
            setTimeout(() => {
              if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
              playPayoutSound();
              this.app.cardStage?.animatePayouts(fx.payouts, this.state, {
                startPlayerId: fx.rollerId,
                cardStagger: 0.085,
                playerGap: 0.26,
                alreadyReservedPending: true,
              });
              this._syncToolForPhase();
              this.renderAll();
            }, 260);
            return;
          }
          this._mpSyncGuestPrompts();
          this._syncToolForPhase();
          this.renderAll();
        }, remainingHold);
      };

      clearTimeout(this._pendingDiceResultTimer);
      if (this.diceEngine && this.diceEngine.mode !== 'idle') {
        this.diceEngine.onceRollSettled(finalizeResult);
        this._pendingDiceResultTimer = setTimeout(finalizeResult, 600);
      } else {
        finalizeResult();
      }
    }
  }

  _mpBroadcastPerPeerFx(buildPayloadForColorId) {
    if (!this.isOnline || !this.isNetHost || !this.net) return;
    for (const h of this.mpHumans) {
      if (h.isHost || !h.peerId) continue;
      const colorId = this.mpPeerToColor.get(h.peerId) || h.colorId;
      this.net.broadcastFx(buildPayloadForColorId(colorId), h.peerId);
    }
  }

  // --- Physik-Würfel & zentriertes Großformat beim Würfeln -------------------

  onDiceRollClick(shakeDuration = 0.44) {
    if (!this.isGameActive || !this.state || this.isRollingDice || this.isIntroAnimating || performance.now() < this._diceHoldUntil) return;
    if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
    const active = getActivePlayer(this.state);
    if (!active || active.isBot) return;
    if (this.isOnline) {
      if (active.id !== this.localPlayerId) return;
      if (!this.isNetHost) {
        const cupMode = Boolean(this.diceEngine && this.diceEngine.mode === 'interactive_cup');
        const cupSnapshot = cupMode ? this.diceEngine.getCupSnapshot() : null;
        if (this.diceEngine) this.diceEngine.dragState = null;
        this.net.sendGuestAction({ t: 'act', act: 'dice_roll', shakeDuration, cupMode, cupSnapshot });
        return;
      }
    }
    this._executePhysicsRoll(shakeDuration);
  }

  _onLocalCupDragSync(cupSnap) {
    if (!this.isOnline || !this.isGameActive || !this.state || !cupSnap) return;
    if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
    if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
    const active = getActivePlayer(this.state);
    if (!active || active.isBot || active.id !== this.localPlayerId) return;
    if (this.isNetHost) {
      this.net.broadcastFx({ fx: 'dice_cup_drag', rollerId: active.id, cupSnapshot: cupSnap });
    } else {
      this.net.sendGuestAction({ t: 'act', act: 'dice_cup_drag', cupSnapshot: cupSnap });
    }
  }

  onDiceShakeClick() {
    if (!this.isGameActive || !this.state || this.isRollingDice || performance.now() < this._diceHoldUntil) return;
    if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
    const active = getActivePlayer(this.state);
    if (!active || active.isBot || !this.diceEngine) return;
    if (this.isOnline) {
      if (active.id !== this.localPlayerId) return;
      if (!this.isNetHost) {
        this.net.sendGuestAction({ t: 'act', act: 'dice_shake' });
        return;
      }
    }
    this._triggerDiceShakeAuthoritative();
  }

  _triggerDiceShakeAuthoritative() {
    if (!this.diceEngine) return;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const cupOpen = this.diceEngine.mode === 'interactive_cup';
    if (cupOpen) {
      this.diceEngine.shakeCup(0.45, seed);
    } else {
      this.diceEngine.loadCup([false, false], false, seed);
    }
    this._syncDiceStage();
    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'dice_shake', cupOpen, seed, cupSnapshot: this.diceEngine.getCupSnapshot() });
    }
  }

  getVisualActivePlayerId() {
    if (this._visualTurnPid && this.state?.players?.[this._visualTurnPid]) {
      return this._visualTurnPid;
    }
    return this.state ? getActivePlayerId(this.state) : null;
  }

  _rollDieFace() {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / 6) * 6;
      let val = 0;
      do {
        crypto.getRandomValues(buf);
        val = buf[0];
      } while (val >= limit);
      return (val % 6) + 1;
    }
    return Math.floor(Math.random() * 6) + 1;
  }

  _executePhysicsRoll(shakeDuration = 0.44, forceCupMode = null) {
    if (!this.diceEngine || this.isRollingDice) return;
    const seq = this._matchSeq;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const targetValues = [this._rollDieFace(), this._rollDieFace()];
    const rollerId = getActivePlayerId(this.state);
    const isStarterStart = this.state.phase === 'determine_starter';
    const cupMode =
      forceCupMode !== null ? Boolean(forceCupMode) : Boolean(this.diceEngine.mode === 'interactive_cup');
    const cupSnapshot = cupMode ? this.diceEngine.getCupSnapshot() : null;

    this._clearUndoStack();
    this._visualTurnPid = null;
    this.isRollingDice = true;
    this._renderPhaseBanner();
    this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
    this.app._applyBorderColorPreference?.();
    this._syncDiceStage();

    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({
        fx: 'dice_roll_start',
        seed,
        shakeDuration,
        targetValues,
        isStarter: isStarterStart,
        rollerId,
        cupMode,
        cupSnapshot,
      });
    }

    const handleSettled = (values) => {
      this.isRollingDice = false;
      if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
      const d1 = targetValues[0] || values[0] || 1;
      const d2 = targetValues[1] || values[1] || 1;

      const curRollerId = getActivePlayerId(this.state);
      const isStarter = this.state.phase === 'determine_starter';
      const holdMs = isStarter ? 900 : BOT_TIMING.DICE_HOLD;
      this._diceHoldUntil = performance.now() + holdMs;
      const snap = this.diceEngine?.getSettledSnapshot?.() || null;

      if (isStarter) {
        const prevScores = { ...(this.state.starterRoll?.scores || {}) };
        const prevContenders = [...(this.state.starterRoll?.contenders || [])];
        const prevRound = this.state.starterRoll?.round || 1;
        const sr = applyStarterRoll(this.state, d1, d2);
        this._starterBannerHold = {
          round: prevRound,
          contenders: prevContenders,
          scores: { ...prevScores, [curRollerId]: sr.sum },
          stage: sr.stage,
          maxSum: sr.maxSum,
          winnerId: sr.winnerId || null,
          winners: sr.winners || null,
        };
        // Keep previous roller marked while their dice settle/display until next player actually gets roll button / rolls!
        this._visualTurnPid = curRollerId;
        this._pushTurnFeed(curRollerId, t('feedRolled', { sum: sr.sum }), {
          turnKey: `starter:${prevRound}:${curRollerId}`,
          roundMeta: { kind: 'starter', round: prevRound },
          roundLabel: prevRound > 1 ? t('feedRoundTie', { round: prevRound }) : t('feedRoundStarter'),
          i18n: { key: 'feedRolled', sum: sr.sum },
        });
        if (sr.stage === 'winner') {
          playTurnSound('starter_win');
        } else if (sr.stage === 'tiebreaker') {
          playTurnSound('starter_tie');
        } else {
          playTurnSound('starter_roll');
        }

        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastPerPeerFx((colorId) => ({
            fx: 'dice_roll_result',
            rollerId: curRollerId,
            isStarter: true,
            sum: sr.sum,
            starterRound: prevRound,
            stage: sr.stage,
            holdMs,
            snapshot: snap,
            visualTurnPid: curRollerId,
            starterHold: this._starterBannerHold,
            state: serializeGameStateForPlayer(this.state, colorId),
          }));
        }

        this.renderAll();
        this._scheduleBgTimeout(() => {
          if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
          this._diceHoldUntil = 0;
          this._diceEnlargeWaitUntil = 0;
          clearTimeout(this._diceEnlargeTimer);
          this._starterBannerHold = null;
          this._visualTurnPid = null;
          this._syncToolForPhase();
          this.renderAll();
          this._maybeRunBotTurn(BOT_TIMING.STARTER_ROLL);
        }, holdMs);
        return;
      }

      if (this.state.phase !== 'roll') return;
      const res = applyDiceRoll(this.state, d1, d2);
      this._pushTurnFeed(curRollerId, t('feedRolled', { sum: res.sum }), {
        i18n: { key: 'feedRolled', sum: res.sum },
      });
      this._onDiceRollBotEmotes(curRollerId, res);
      const hasPayouts = res.sum !== 7 && Object.keys(res.payouts || {}).length > 0;
      if (res.sum === 7) {
        this._visualTurnPid = curRollerId;
        playRobberThud();
      } else if (hasPayouts) {
        // Hold new cards in bank trays while expanded dice bowl still shows the rolled number
        this.app.cardStage?.holdPendingPayouts(res.payouts, this.state);
      }

      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastPerPeerFx((colorId) => ({
          fx: 'dice_roll_result',
          rollerId: curRollerId,
          isStarter: false,
          sum: res.sum,
          hasPayouts,
          payouts: hasPayouts ? res.payouts : null,
          holdMs,
          snapshot: snap,
          visualTurnPid: res.sum === 7 ? curRollerId : null,
          state: serializeGameStateForPlayer(this.state, colorId),
        }));
      }

      this.renderAll();
      this._scheduleBgTimeout(() => {
        if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
        // 1. First dismiss/collapse the expanded dice panel cleanly out of the center
        this._diceHoldUntil = 0;
        this._diceEnlargeWaitUntil = 0;
        clearTimeout(this._diceEnlargeTimer);
        this._visualTurnPid = null;
        this._syncDiceStage();

        if (hasPayouts) {
          // 2. After dice panel finishes shrinking, deal cards clockwise player-by-player starting from roller!
          this._scheduleBgTimeout(() => {
            if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
            playPayoutSound();
            const payoutSec =
              this.app.cardStage?.animatePayouts(res.payouts, this.state, {
                startPlayerId: curRollerId,
                cardStagger: 0.085,
                playerGap: 0.26,
                alreadyReservedPending: true,
              }) || 0;
            this._syncToolForPhase();
            this.renderAll();
            this._maybeRunBotTurn(Math.max(BOT_TIMING.POST_ROLL, Math.round(payoutSec * 1000) + 180));
          }, 260);
          return;
        }

        this._syncToolForPhase();
        this.renderAll();
        if (this.state.phase === 'discard') {
          this._processDiscardQueue();
        } else {
          this._maybeRunBotTurn(BOT_TIMING.POST_ROLL);
        }
      }, holdMs);
    };

    if (cupMode) {
      this.diceEngine.throwCup(handleSettled, seed, targetValues);
    } else {
      this.diceEngine.quickRoll([false, false], shakeDuration, handleSettled, seed, targetValues);
    }
  }

  _syncDiceStage() {
    const panel = document.getElementById('dice-panel');
    const actionsEl = document.getElementById('dice-panel-actions');
    const rollBtn = document.getElementById('btn-dice-roll');
    const shakeBtn = document.getElementById('btn-dice-shake');
    const miniSumEl = document.getElementById('dice-mini-sum');
    const sizeToggleBtn = document.getElementById('btn-dice-size-toggle');
    if (!panel || !actionsEl || !rollBtn || !shakeBtn) return;

    const active = this.state ? getActivePlayer(this.state) : null;
    const visualRollerPid = this.getVisualActivePlayerId?.() || active?.id;
    const visualRoller = (visualRollerPid && this.state?.players?.[visualRollerPid]) || active;
    const isSelfDiceTurn = Boolean(
      visualRoller &&
        !visualRoller.isBot &&
        (!this.isOnline || visualRoller.id === this.localPlayerId)
    );
    const isRollStage =
      this.isGameActive &&
      this.state &&
      !this.isIntroAnimating &&
      !this.isRevealingTokens &&
      (this.state.phase === 'determine_starter' || this.state.phase === 'roll');
    const holdingResult = performance.now() < this._diceHoldUntil;
    const waitingToEnlarge = performance.now() < (this._diceEnlargeWaitUntil || 0);
    const rawWantExpanded = Boolean((isRollStage && !waitingToEnlarge) || this.isRollingDice || holdingResult);
    const compactOthers = Boolean(this.userPrefs?.compactOtherDice);
    const expanded = Boolean(rawWantExpanded && (!compactOthers || isSelfDiceTurn));

    panel.classList.toggle('expanded', expanded);
    if (expanded) this.closeEmotePicker();

    this._syncStarterStatusBar(expanded);

    if (sizeToggleBtn) {
      const showSizeToggle = Boolean(this.isGameActive && (!expanded || !isSelfDiceTurn));
      sizeToggleBtn.classList.toggle('hidden', !showSizeToggle);
      const isExpandIcon = !expanded && compactOthers;
      sizeToggleBtn.innerHTML = isExpandIcon
        ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"/></svg>'
        : '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4"/></svg>';
      const tipKey = isExpandIcon ? 'diceSizeExpandTitle' : 'diceSizeCollapseTitle';
      sizeToggleBtn.title = t(tipKey);
      sizeToggleBtn.setAttribute('aria-label', t(tipKey));
    }

    if (miniSumEl) {
      const lastSum = this.state?.lastDice?.sum;
      const showMiniSum = Boolean(this.isGameActive && !expanded && lastSum != null && !this.isRollingDice);
      miniSumEl.textContent = showMiniSum ? String(lastSum) : '';
      miniSumEl.classList.toggle('hidden', !showMiniSum);
    }

    // Nur Würfeln & Becher Button anzeigen, wenn groß und lokaler Mensch dran ist
    const showHumanButtons = Boolean(
      expanded &&
        isRollStage &&
        !this.isRollingDice &&
        !holdingResult &&
        active &&
        !active.isBot &&
        (!this.isOnline || active.id === this.localPlayerId)
    );
    actionsEl.classList.toggle('hidden', !showHumanButtons);
    if (this.diceEngine) {
      this.diceEngine.setInteractiveEnabled(showHumanButtons);
    }

    if (showHumanButtons) {
      const cupOpen = this.diceEngine && this.diceEngine.mode === 'interactive_cup';
      rollBtn.textContent = cupOpen ? t('diceDump') : t('diceRoll');
      shakeBtn.textContent = cupOpen ? t('diceShake') : t('diceCup');
    }

    if (this._lastDiceExpanded !== expanded) {
      this._lastDiceExpanded = expanded;
      if (this.diceEngine) {
        this.diceEngine.resize();
        clearTimeout(this._diceResizeTimer);
        this._diceResizeTimer = setTimeout(() => this.diceEngine?.resize(), 240);
      }
    }
  }

  _syncStarterStatusBar(expanded) {
    const statusEl = document.getElementById('dice-starter-status');
    if (!statusEl) return;
    const hold = this._starterBannerHold;
    const showStarter = Boolean(
      this.isGameActive &&
        this.state &&
        expanded &&
        (this.state.phase === 'determine_starter' || hold)
    );
    if (!showStarter) {
      statusEl.classList.add('hidden');
      statusEl.classList.remove('is-tie', 'is-win');
      return;
    }

    const sr = this.state.starterRoll || { round: 1, contenders: [], scores: {} };
    const scores = hold ? hold.scores : sr.scores || {};
    const contenders = hold ? hold.contenders : sr.contenders || [];
    const round = hold ? hold.round : sr.round || 1;
    const entries = contenders
      .filter((pid) => scores[pid] != null)
      .map((pid) => ({ pid, sum: scores[pid], player: this.state.players[pid] }))
      .filter((e) => e.player);

    statusEl.classList.remove('hidden', 'is-tie', 'is-win');

    if (hold?.stage === 'winner' && hold.winnerId && this.state.players[hold.winnerId]) {
      const w = this.state.players[hold.winnerId];
      const wHex = getPlayerDisplayHex(hold.winnerId, w.hex);
      const wSym = getPlayerSymbol(hold.winnerId);
      statusEl.classList.add('is-win');
      statusEl.innerHTML = `<span class="dss-player is-top"><i${wSym ? ` data-wcag-sym="${wSym}"` : ''} style="background:${wHex};--wcag-ink:${getContrastInk(wHex)}"></i><strong>${t('starterWinner', { name: w.name, val: hold.maxSum })}</strong></span>`;
      return;
    }

    if (entries.length === 0) {
      if (round > 1) {
        statusEl.classList.add('is-tie');
        const chips = contenders
          .map((pid) => this.state.players[pid])
          .filter(Boolean)
          .map((p) => {
            const pHex = getPlayerDisplayHex(p.id, p.hex);
            const pSym = getPlayerSymbol(p.id);
            return `<span class="dss-player"><i${pSym ? ` data-wcag-sym="${pSym}"` : ''} style="background:${pHex};--wcag-ink:${getContrastInk(pHex)}"></i>${p.name}</span>`;
          })
          .join('');
        statusEl.innerHTML = `<span class="dss-label">${t('starterTiebreakerPrompt')}</span>${chips}`;
      } else {
        statusEl.innerHTML = `<span class="dss-label">${t('starterPrompt')}</span>`;
      }
      return;
    }

    const maxScore = Math.max(...entries.map((e) => e.sum));
    const leaders = entries.filter((e) => e.sum === maxScore);

    if (leaders.length >= 2) {
      statusEl.classList.add('is-tie');
      const leaderChips = leaders
        .map((l) => {
          const lHex = getPlayerDisplayHex(l.pid, l.player.hex);
          const lSym = getPlayerSymbol(l.pid);
          return `<span class="dss-player is-top"><i${lSym ? ` data-wcag-sym="${lSym}"` : ''} style="background:${lHex};--wcag-ink:${getContrastInk(lHex)}"></i><strong>${l.player.name}</strong><span class="dss-score">${l.sum}</span></span>`;
        })
        .join('');
      statusEl.innerHTML = `<span class="dss-label">${t('starterTie')}</span>${leaderChips}`;
    } else {
      const top = leaders[0];
      const topHex = getPlayerDisplayHex(top.pid, top.player.hex);
      const topSym = getPlayerSymbol(top.pid);
      statusEl.innerHTML = `<span class="dss-label">${t('starterHighest')}</span><span class="dss-player is-top"><i${topSym ? ` data-wcag-sym="${topSym}"` : ''} style="background:${topHex};--wcag-ink:${getContrastInk(topHex)}"></i><strong>${top.player.name}</strong><span class="dss-score">${top.sum}</span></span>`;
    }
  }

  // --- Abwerfen, Stehlen, 15s-Broadcast-Handel & Dev-Karten ------------------

  _processDiscardQueue() {
    if (!this.state || (this.state.phase !== 'discard' && this.state.phase !== 'robber_move')) return;
    if (this.isOnline && !this.isNetHost) return;

    const botDiscards = [];
    if (this.state.phase === 'discard' && Array.isArray(this.state.discardQueue)) {
      const botEntries = this.state.discardQueue.filter((d) => this.state.players[d.playerId]?.isBot);
      for (const entry of botEntries) {
        if (this.state.phase !== 'discard') break;
        const plan = chooseBotDiscard(this.state, entry.playerId, entry.required);
        const res = performDiscard(this.state, entry.playerId, plan);
        if (res.ok) {
          this.app.cardStage?.animateSpendToBank(entry.playerId, plan, this.state);
          this._pushEventToTurnFeed({ kind: 'discard', pid: entry.playerId, plan });
          botDiscards.push({ pid: entry.playerId, plan });
        }
      }
    }

    if (this.isOnline && this.isNetHost && botDiscards.length > 0) {
      const ev =
        botDiscards.length === 1
          ? { kind: 'discard', pid: botDiscards[0].pid, plan: botDiscards[0].plan }
          : { kind: 'discard_batch', items: botDiscards };
      this._mpBroadcastGameState(ev);
    }

    if (this.state.phase === 'discard' && this.state.discardQueue.length > 0) {
      const localEntry = this._getLocalDiscardEntry();
      if (localEntry && document.getElementById('modal-discard')?.classList.contains('hidden')) {
        this.openDiscardModal(localEntry.playerId, localEntry.required);
      }
      this.renderAll();
      return;
    }

    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    this._maybeRunBotTurn(this.state.phase === 'robber_move' ? BOT_TIMING.ROBBER_ACTION : BOT_TIMING.BETWEEN_ACTIONS);
  }

  _syncActionBoxCenter(backdropId, { lockKey = null, resetKey = null, minMaxH = 0 } = {}) {
    const wrap = document.getElementById(backdropId);
    const card = wrap?.querySelector('.modal-card, .tabletop-float-card');
    if (!wrap || !card || wrap.classList.contains('hidden')) return;
    // Automatically close the emote picker whenever an important game dialog opens
    this.closeEmotePicker();
    const rectH = card.getBoundingClientRect().height || 0;
    const h = Math.max(rectH || card.offsetHeight || 0, minMaxH || 0);
    if (!(h > 0)) return;
    let halfH = Math.round(h * 0.5);
    if (lockKey) {
      if (!this._actionBoxLocks) this._actionBoxLocks = {};
      if (resetKey !== null && this._actionBoxLocks[`${lockKey}_k`] !== resetKey) {
        this._actionBoxLocks[`${lockKey}_k`] = resetKey;
        this._actionBoxLocks[lockKey] = 0;
      }
      halfH = Math.max(halfH, this._actionBoxLocks[lockKey] || 0);
      this._actionBoxLocks[lockKey] = halfH;
    }
    wrap.style.setProperty('--action-half-h', `${halfH}px`);
  }

  openDiscardModal(playerId, required) {
    this._closeTradeUI();
    this.discardDraft = emptyHand();
    this._renderDiscardRows(playerId, required);
    document.getElementById('modal-discard').classList.remove('hidden');
    this._syncActionBoxCenter('modal-discard');
  }

  _renderDiscardRows(playerId, required) {
    this.app.cardStage?.setDiscardSelection(this.discardDraft, true);
    const p = this.state.players[playerId];
    const sum = totalCards(this.discardDraft);
    const thumbs = this.app.gameThumbnails?.cards || {};

    const titleEl = document.getElementById('discard-title');
    if (titleEl) {
      titleEl.innerHTML = t('discardTitleHtml', {
        hex: getPlayerDisplayHex(playerId, p.hex),
        name: p.name,
        required: tCountWord(required),
      });
    }
    const progEl = document.getElementById('discard-progress');
    if (progEl) progEl.textContent = `${sum} / ${required}`;

    const rowEl = document.getElementById('discard-chosen-row');
    rowEl.innerHTML = '';

    for (const r of RESOURCES) {
      const cnt = this.discardDraft[r] || 0;
      const rLabel = tRes(r).label;
      for (let i = 0; i < cnt; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-brick-card';
        btn.dataset.discardRes = r;
        btn.title = t('discardPutBack', { label: rLabel });
        const src = thumbs[r] || '';
        btn.innerHTML = `
          ${src ? `<img src="${src}" alt="${rLabel}" />` : `<span>${RESOURCE_META[r].icon}</span>`}
          <span class="mlc-remove">×</span>
        `;
        btn.addEventListener('click', () => {
          this.discardDraft[r] = Math.max(0, (this.discardDraft[r] || 0) - 1);
          this._renderDiscardRows(playerId, required);
        });
        rowEl.appendChild(btn);
      }
    }

    for (let k = sum; k < required; k++) {
      const slot = document.createElement('div');
      slot.className = 'mini-brick-slot-empty';
      rowEl.appendChild(slot);
    }

    const confirmBtn = document.getElementById('btn-discard-confirm');
    confirmBtn.textContent = t('discardConfirm');
    confirmBtn.disabled = sum !== required;
  }

  openStealModal(targets) {
    const el = document.getElementById('steal-targets');
    el.innerHTML = '';
    for (const pid of targets) {
      const opp = this.state.players[pid];
      const row = document.createElement('div');
      row.className = 'steal-row';
      row.innerHTML = `
        <span style="display:inline-flex;align-items:center;gap:8px;">
          ${this._wcagDotHtml(pid, opp.hex)}
          <strong>${opp.name}</strong>
          <small style="color:var(--muted)">${t('stealCardsCount', { n: totalCards(opp.resources) })}</small>
        </span>
        <button type="button" class="btn btn-primary">${t('stealDrawBtn')}</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        if (this.isOnline && !this.isNetHost) {
          document.getElementById('modal-steal').classList.add('hidden');
          this.net.sendGuestAction({ t: 'act', act: 'steal', victimId: pid });
          return;
        }
        const thiefId = getActivePlayerId(this.state);
        const stealRes = performStealCard(this.state, thiefId, pid);
        document.getElementById('modal-steal').classList.add('hidden');
        if (stealRes.ok && stealRes.stolenResource) {
          this.app.cardStage?.animateStealCard(pid, thiefId, stealRes.stolenResource, this.state);
        }
        if (stealRes.ok) {
          this._clearUndoStack();
          this._pushEventToTurnFeed({
            kind: 'steal_card',
            victimId: pid,
            thiefId,
            resKey: stealRes.stolenResource || null,
          });
        }
        playStealSound();
        this._syncToolForPhase();
        this.renderAll();
        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastGameState({
            kind: 'steal_card',
            victimId: pid,
            thiefId,
            resKey: stealRes.stolenResource || null,
          });
        }
        this._maybeRunBotTurn();
      });
      el.appendChild(row);
    }
    document.getElementById('modal-steal').classList.remove('hidden');
    this._syncActionBoxCenter('modal-steal');
  }

  // --- Inline Tabletop Trade & Visual Opponent Trade Pop-Up ------------------

  _canQuickTradeFromHand() {
    if (!this.isGameActive || !this.state || this.state.phase !== 'main') return false;
    if (!this._isLocalHumanTurn() || this.liveTrade || this.pendingUndo || this._isCardAnimBusy()) return false;
    const blockingIds = ['modal-discard', 'modal-steal', 'modal-dev', 'modal-dev-pick', 'modal-setup', 'modal-settings', 'modal-gameover', 'trade-proposal-popup', 'undo-proposal-popup'];
    for (const id of blockingIds) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) return false;
    }
    return true;
  }

  openTradeModal(opts = {}) {
    if (!this.state || this.state.phase !== 'main') return;
    if (this.state.strictTradeBeforeBuild && this.state.hasBuiltThisTurn) return;
    const tradeEl = document.getElementById('modal-trade');
    if (tradeEl && !tradeEl.classList.contains('hidden') && !opts.recipientId && !opts.getRes && !opts.offerRes && !this.liveTrade) {
      this._closeTradeUI();
      return;
    }
    this._clearLiveTrade();
    this.tradeRecipientId = opts.recipientId || 'ALL';
    this.playerTradeOffer = emptyHand();
    this.playerTradeRequest = emptyHand();
    if (opts.getRes && RESOURCES.includes(opts.getRes)) {
      this.playerTradeRequest[opts.getRes] = 1;
    }
    if (opts.offerRes && RESOURCES.includes(opts.offerRes)) {
      const pid = getTurnOwnerId(this.state);
      const have = this.state.players[pid]?.resources[opts.offerRes] || 0;
      if (have > 0) {
        this.playerTradeOffer[opts.offerRes] = 1;
        if (opts.handIdx != null) {
          this.app.cardStage?.rememberHandCardInteraction(opts.offerRes, opts.handIdx, Boolean(opts.handWasSelected));
        }
      }
    }
    this._renderTradeModal();
    tradeEl?.classList.remove('hidden');
    this._syncTradeComposeCenter();
    this.renderAll();
  }

  _getTradeLockKey() {
    const count = Math.max(2, (this.state?.playerOrder || []).length || 4);
    const scale = this.userPrefs?.uiScale || 100;
    return `${count}:${scale}`;
  }

  _getMaxTradeBoxHeight() {
    if (!this.state) return 0;
    const maxRecCount = Math.max(1, (this.state.playerOrder || []).length - 1);
    const scale = this._getUiScaleFactor();
    return Math.round((330 + maxRecCount * 47) * scale);
  }

  _getMaxUndoBoxHeight() {
    if (!this.state) return 0;
    const maxVoterCount = Math.max(1, (this.state.playerOrder || []).length - 1);
    const scale = this._getUiScaleFactor();
    return Math.round((195 + maxVoterCount * 47) * scale);
  }

  _syncTradeComposeCenter() {
    if (!this.state) return;
    const estLiveMaxH = this._getMaxTradeBoxHeight();
    this._pendingTradeComposeMaxH = estLiveMaxH;
    this._syncActionBoxCenter('modal-trade', {
      lockKey: 'trade_flow',
      resetKey: this._getTradeLockKey(),
      minMaxH: estLiveMaxH,
    });
  }

  _cancelOrCloseLiveTrade() {
    const hadLive = Boolean(this.liveTrade);
    const isMyLive = Boolean(
      this.liveTrade && (!this.isOnline || this.liveTrade.proposerId === this.localPlayerId)
    );
    if (this.isOnline && !this.isNetHost && isMyLive) {
      this.net?.sendGuestAction({ t: 'act', act: 'trade_close' });
    }
    this._closeTradeUI();
    if (this.isOnline && this.isNetHost && hadLive) {
      this.net?.broadcastFx({ fx: 'trade_sync', liveTrade: null });
    }
    this.renderAll();
  }

  _closeTradeUI() {
    this._clearLiveTrade();
    this._pendingTradeComposeMaxH = 0;
    document.getElementById('modal-trade')?.classList.add('hidden');
    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    const discardOpen = !document.getElementById('modal-discard')?.classList.contains('hidden');
    if (!discardOpen) {
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
    }
  }

  _clearLiveTrade() {
    if (!this.liveTrade) return;
    if (this.liveTrade.intervalId) clearInterval(this.liveTrade.intervalId);
    for (const t of this.liveTrade.botTimeouts) this._clearBgTimeout(t);
    this.liveTrade = null;
    this.counterTradeActorId = null;
  }

  _openCounterTradeModal(responderId) {
    if (!this.state || this.state.phase !== 'main') return;
    const turnOwnerId = getTurnOwnerId(this.state);
    if (!turnOwnerId || responderId === turnOwnerId) return;
    this._clearLiveTrade();
    this.counterTradeActorId = responderId;
    this.tradeRecipientId = turnOwnerId;
    this.playerTradeOffer = emptyHand();
    this.playerTradeRequest = emptyHand();
    this.app.cardStage?.syncState(this.state, responderId);
    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    document.getElementById('modal-trade')?.classList.remove('hidden');
    this._renderTradeModal();
    this._syncTradeComposeCenter();
  }

  _renderTradeModal() {
    const isCounter = Boolean(this.counterTradeActorId);
    const turnOwnerId = getTurnOwnerId(this.state);
    const pid = isCounter ? this.counterTradeActorId : turnOwnerId;
    if (isCounter) {
      this.tradeRecipientId = turnOwnerId;
    }
    const player = this.state.players[pid];
    const rates = getPlayerTradeRates(this.state, pid);
    const thumbs = this.app.gameThumbnails?.cards || {};

    if (this.liveTrade) {
      document.getElementById('modal-trade')?.classList.add('hidden');
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      document.getElementById('trade-proposal-popup')?.classList.remove('hidden');
      this._renderLiveTradeView();
      return;
    }

    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    this.app.cardStage?.setDiscardSelection(this.playerTradeOffer, true);

    // Target chips
    const partnerBox = document.getElementById('trade-partner-list');
    partnerBox.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `player-chip${!isCounter && this.tradeRecipientId === 'ALL' ? ' active' : ''}${isCounter ? ' is-locked-disabled' : ''}`;
    allBtn.disabled = isCounter;
    allBtn.textContent = t('tradeAllPlayers');
    if (!isCounter) {
      allBtn.addEventListener('click', () => {
        this.tradeRecipientId = 'ALL';
        this._renderTradeModal();
      });
    }
    partnerBox.appendChild(allBtn);

    for (const oid of this.state.playerOrder) {
      if (oid === pid) continue;
      const opp = this.state.players[oid];
      const lockedOut = isCounter && oid !== turnOwnerId;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `player-chip${this.tradeRecipientId === oid ? ' active' : ''}${lockedOut ? ' is-locked-disabled' : ''}`;
      chip.disabled = lockedOut;
      chip.innerHTML = `${this._wcagDotHtml(oid, opp.hex)}<span>${opp.name}</span>`;
      if (!lockedOut) {
        chip.addEventListener('click', () => {
          this.tradeRecipientId = oid;
          this._renderTradeModal();
        });
      }
      partnerBox.appendChild(chip);
    }

    // Clickable 3D brick resource cards centered ("Du wünschst"); only 2:1 specialized harbor shows under its card
    const harbors = getPlayerHarbors(this.state, pid);
    const generalRate = harbors.has('3:1') ? 3 : 4;
    const offerSum = totalCards(this.playerTradeOffer);
    const wantEl = document.getElementById('ite-want-picker');
    wantEl.innerHTML = '';
    for (const r of RESOURCES) {
      const cnt = this.playerTradeRequest[r] || 0;
      const rLabel = tRes(r).label;
      const wrap = document.createElement('div');
      wrap.className = 'want-card-wrap';

      const cardStageBox = document.createElement('div');
      cardStageBox.className = 'want-card-stage';

      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = `want-card-btn${cnt > 0 ? ' selected' : ''}`;
      cardBtn.title = t('tradeRequestAddTitle', { label: rLabel });
      const src = thumbs[r] || '';
      cardBtn.innerHTML = src
        ? `<img src="${src}" alt="${rLabel}" />`
        : `<span>${RESOURCE_META[r].icon}</span>`;
      cardBtn.addEventListener('click', () => {
        this.playerTradeRequest[r] = (this.playerTradeRequest[r] || 0) + 1;
        this._renderTradeModal();
      });
      cardStageBox.appendChild(cardBtn);
      wrap.appendChild(cardStageBox);

      const stepper = document.createElement('div');
      stepper.className = `want-stepper${cnt > 0 ? ' is-active' : ''}`;

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'want-step-btn want-step-minus';
      minusBtn.innerHTML =
        '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6h7"/></svg>';
      minusBtn.disabled = cnt <= 0;
      minusBtn.title = t('tradeRequestSubTitle', { label: rLabel });
      minusBtn.setAttribute('aria-label', t('tradeRequestSubTitle', { label: rLabel }));
      minusBtn.addEventListener('click', () => {
        if ((this.playerTradeRequest[r] || 0) > 0) {
          this.playerTradeRequest[r] = Math.max(0, (this.playerTradeRequest[r] || 0) - 1);
          this._renderTradeModal();
        }
      });

      const countSpan = document.createElement('span');
      countSpan.className = `want-step-count${cnt > 0 ? ' is-nonzero' : ''}`;
      countSpan.textContent = String(cnt);

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'want-step-btn want-step-plus';
      plusBtn.innerHTML =
        '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M6 2.5v7M2.5 6h7"/></svg>';
      plusBtn.disabled = false;
      plusBtn.title = t('tradeRequestAddTitle', { label: rLabel });
      plusBtn.setAttribute('aria-label', t('tradeRequestAddTitle', { label: rLabel }));
      plusBtn.addEventListener('click', () => {
        this.playerTradeRequest[r] = (this.playerTradeRequest[r] || 0) + 1;
        this._renderTradeModal();
      });

      stepper.appendChild(minusBtn);
      stepper.appendChild(countSpan);
      stepper.appendChild(plusBtn);
      wrap.appendChild(stepper);

      if (rates[r] === 2) {
        const rateRow = document.createElement('div');
        rateRow.className = 'want-rate-row want-rate-harbor';
        rateRow.textContent = '2:1';
        wrap.appendChild(rateRow);
      }

      wantEl.appendChild(wrap);
    }

    // Bank/Harbor vs Ask Opponents side-by-side buttons
    const reqSum = totalCards(this.playerTradeRequest);
    const canBank = canExecuteBankTradeSelection(this.state, pid, this.playerTradeOffer, this.playerTradeRequest);
    const offeredRes = RESOURCES.filter((r) => (this.playerTradeOffer[r] || 0) > 0);
    let displayRate = generalRate;
    if (offeredRes.length > 0) {
      const uniqueRates = [...new Set(offeredRes.map((r) => rates[r] || generalRate))];
      displayRate = uniqueRates.length === 1 ? uniqueRates[0] : Math.min(...uniqueRates);
    }
    const bankBtn = document.getElementById('btn-exec-bank-trade');
    bankBtn.disabled = isCounter || !canBank;
    bankBtn.textContent = displayRate === 4 ? t('tradeBankPlainBtn') : t('tradeBankBtn', { rate: displayRate });

    const askBtn = document.getElementById('btn-send-player-trade');
    const hasTradeOverlap = RESOURCES.some(
      (r) => (this.playerTradeOffer[r] || 0) > 0 && (this.playerTradeRequest[r] || 0) > 0
    );
    askBtn.disabled = !(offerSum > 0 && reqSum > 0 && !hasTradeOverlap);
    if (this.tradeRecipientId !== 'ALL' && this.state.players[this.tradeRecipientId]) {
      askBtn.textContent = t('tradeAskBtnOne', { name: this.state.players[this.tradeRecipientId].name });
    } else {
      askBtn.textContent = t('tradeAskBtnAll');
    }
    this._syncTradeComposeCenter();
  }

  _editRejectedTrade() {
    this._clearLiveTrade();
    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    document.getElementById('modal-trade')?.classList.remove('hidden');
    this._renderTradeModal();
    this._syncTradeComposeCenter();
    this.renderAll();
  }

  _startLivePlayerTrade() {
    const isCounter = Boolean(this.counterTradeActorId);
    const turnOwnerId = getTurnOwnerId(this.state);
    const proposerId = isCounter ? this.counterTradeActorId : turnOwnerId;
    const recipientId = isCounter ? turnOwnerId : this.tradeRecipientId || 'ALL';
    const offer = { ...this.playerTradeOffer };
    const request = { ...this.playerTradeRequest };
    this.counterTradeActorId = null;
    if (this.isOnline && !this.isNetHost) {
      this.net.sendGuestAction(
        isCounter
          ? { t: 'act', act: 'trade_counter', offer, request }
          : { t: 'act', act: 'trade_start', offer, request, recipientId }
      );
      return;
    }
    this._startLivePlayerTradeAuthoritative(proposerId, offer, request, recipientId, {
      isCounterOffer: isCounter,
    });
  }

  _startLivePlayerTradeAuthoritative(proposerId, offer, request, recipientId = 'ALL', { isCounterOffer = false } = {}) {
    if (RESOURCES.some((r) => (offer?.[r] || 0) > 0 && (request?.[r] || 0) > 0)) return;
    const proposer = this.state?.players?.[proposerId];
    const durationMs = proposer?.isBot ? 12000 : 15000;
    const turnOwnerId = getTurnOwnerId(this.state);
    const recipients = isCounterOffer
      ? [turnOwnerId]
      : recipientId === 'ALL'
      ? this.state.playerOrder.filter((id) => id !== proposerId)
      : [recipientId];

    const responses = {};
    for (const rid of recipients) {
      responses[rid] = 'pending';
    }

    this.liveTrade = {
      tradeId: ++this._tradeSeq,
      proposerId,
      isCounterOffer: Boolean(isCounterOffer),
      offer: { ...offer },
      request: { ...request },
      recipients,
      responses,
      durationMs,
      deadline: performance.now() + durationMs,
      finished: false,
      succeeded: false,
      resultText: '',
      intervalId: null,
      botTimeouts: [],
    };

    const lt = this.liveTrade;

    lt.intervalId = setInterval(() => {
      if (!this.liveTrade || this.liveTrade !== lt || lt.finished) return;
      const rem = Math.max(0, lt.deadline - performance.now());
      if (rem <= 0) {
        this._finishLiveTrade(false, t('tradeExpiredBanner'));
      } else {
        this._updateLiveTradeTimerOnly(rem);
      }
    }, 100);

    const botRecipients = recipients.filter((rid) => {
      const opp = this.state.players[rid];
      return opp && opp.isBot && lt.responses[rid] === 'pending';
    });
    const hasHumanRecipient = recipients.some((rid) => {
      const opp = this.state.players[rid];
      return opp && !opp.isBot;
    });
    const shuffledBotSlots = [...botRecipients.keys()];
    for (let i = shuffledBotSlots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffledBotSlots[i], shuffledBotSlots[j]] = [shuffledBotSlots[j], shuffledBotSlots[i]];
    }

    botRecipients.forEach((rid, idx) => {
      const slot = shuffledBotSlots[idx];
      const delay = hasHumanRecipient
        ? 720 + slot * 640 + Math.floor(Math.random() * 320)
        : 440 + slot * 360 + Math.floor(Math.random() * 240);
      const tId = this._scheduleBgTimeout(() => {
        if (!this.liveTrade || this.liveTrade !== lt || lt.finished) return;
        const ok = evaluateBotTradeOffer(this.state, rid, lt.offer, lt.request, lt.proposerId);
        if (ok) {
          this._maybeTriggerBotEmote(rid, ['deal-handshake'], 0.18, [300, 700]);
          this._acceptLiveTrade(rid);
        } else {
          this._maybeTriggerBotEmote(rid, ['nope', 'confused-sheep'], 0.18, [250, 700]);
          lt.responses[rid] = 'rejected';
          if (lt.recipients.every((id) => lt.responses[id] === 'rejected')) {
            this._finishLiveTrade(false, this._getTradeRejectedBanner(lt));
          } else {
            this._renderLiveTradeView();
            if (this.isOnline && this.isNetHost) {
              this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
            }
          }
        }
      }, delay);
      lt.botTimeouts.push(tId);
    });

    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    }
    this._renderTradeModal();
  }

  _updateLiveTradeTimerOnly(remMs) {
    const badge = document.getElementById('ptrade-timer-badge');
    const fill = document.getElementById('ptrade-timer-fill');
    const total = this.liveTrade?.durationMs || 15000;
    if (badge) badge.textContent = `${(remMs / 1000).toFixed(1)}s`;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, (remMs / total) * 100))}%`;
  }

  _acceptLiveTrade(responderId) {
    const lt = this.liveTrade;
    if (!lt || lt.finished) return;
    if (lt.isSandboxPreview) {
      const sbRes = performPlayerTrade(this.state, lt.proposerId, responderId, lt.offer, lt.request);
      if (sbRes.ok) {
        this.app.cardStage?.holdPendingPlayerTrade(lt.proposerId, responderId, lt.offer, lt.request);
        this.app.cardStage?.syncState(this.state, this.localPlayerId || 'rot');
      }
      lt.responses[responderId] = 'accepted';
      lt.acceptedBy = responderId;
      const partner = this.state.players[responderId];
      this._finishLiveTrade(true, t('tradeAcceptedBanner', { name: partner.name }));
      setTimeout(() => {
        if (this.liveTrade === lt) {
          this._closeTradeUI();
          this.app.cardStage?.animatePlayerTrade(lt.proposerId, responderId, lt.offer, lt.request, this.state, {
            alreadyReservedPending: Boolean(sbRes.ok),
          });
          playTradeSound(false);
        }
      }, 1050);
      return;
    }
    if (this.isOnline && !this.isNetHost) {
      this.net.sendGuestAction({ t: 'act', act: 'trade_respond', tradeId: lt.tradeId, accept: true });
      return;
    }
    const turnOwnerId = getTurnOwnerId(this.state);
    const isCounter = Boolean(lt.isCounterOffer || lt.proposerId !== turnOwnerId);
    const execFromId = isCounter ? responderId : lt.proposerId;
    const execToId = isCounter ? lt.proposerId : responderId;
    const execOffer = isCounter ? lt.request : lt.offer;
    const execReq = isCounter ? lt.offer : lt.request;

    const undoPreSnap = this._captureUndoPreState(execFromId);
    const res = performPlayerTrade(this.state, execFromId, execToId, execOffer, execReq);
    if (!res.ok) {
      lt.responses[responderId] = 'rejected';
      if (lt.recipients.every((id) => lt.responses[id] === 'rejected')) {
        this._finishLiveTrade(false, t('tradeInvalidBanner'));
      } else {
        this._renderLiveTradeView();
        if (this.isOnline && this.isNetHost) {
          this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
        }
      }
      return;
    }

    this.app.cardStage?.holdPendingPlayerTrade(execFromId, execToId, execOffer, execReq);
    if (this.state.phase === 'gameover') {
      this._clearUndoStack();
    } else {
      this._pushUndoSnapshot(execFromId, 'undoActionPlayerTrade', [execToId], undoPreSnap);
    }
    lt.responses[responderId] = 'accepted';
    lt.acceptedBy = responderId;
    const partner = this.state.players[responderId];
    this._pushEventToTurnFeed({
      kind: 'player_trade',
      fromId: execFromId,
      toId: execToId,
      offer: execOffer,
      req: execReq,
    });
    this._finishLiveTrade(true, t('tradeAcceptedBanner', { name: partner.name }));
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({
        kind: 'player_trade',
        fromId: execFromId,
        toId: execToId,
        offer: execOffer,
        req: execReq,
      });
    }
    this.renderAll();
    const seq = this._matchSeq;
    this._scheduleBgTimeout(() => {
      if (this.liveTrade === lt && seq === this._matchSeq) {
        this._closeTradeUI();
        if (this.isOnline && this.isNetHost) {
          this.net.broadcastFx({ fx: 'trade_sync', liveTrade: null });
        }
        this.app.cardStage?.animatePlayerTrade(execFromId, execToId, execOffer, execReq, this.state, {
          alreadyReservedPending: true,
        });
        playTradeSound(false);
        this.renderAll();
        if (this.state && getActivePlayer(this.state)?.isBot) {
          this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
        }
      }
    }, 1050);
  }

  _getTradeRejectedBanner(lt) {
    if (lt?.recipients?.length === 1) {
      const onlyPlayer = this.state?.players?.[lt.recipients[0]];
      if (onlyPlayer?.name) {
        return t('tradeOneRejectedBanner', { name: onlyPlayer.name });
      }
    }
    return t('tradeAllRejectedBanner');
  }

  _finishLiveTrade(success, msg) {
    const lt = this.liveTrade;
    if (!lt) return;
    lt.finished = true;
    lt.succeeded = Boolean(success);
    lt.resultText = msg;
    if (lt.intervalId) clearInterval(lt.intervalId);
    for (const t of lt.botTimeouts) this._clearBgTimeout(t);
    lt.intervalId = null;
    lt.botTimeouts = [];
    this._renderLiveTradeView();
    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    }
    if (!lt.succeeded && !lt.isSandboxPreview) {
      const isBotProposer = Boolean(this.state?.players?.[lt.proposerId]?.isBot);
      const dismissDelayMs = isBotProposer ? 950 : 3000;
      const seq = this._matchSeq;
      this._scheduleBgTimeout(() => {
        if (this.liveTrade === lt && seq === this._matchSeq) {
          this._closeTradeUI();
          if (this.isOnline && this.isNetHost) {
            this.net.broadcastFx({ fx: 'trade_sync', liveTrade: null });
          }
          this.renderAll();
          if (this.state && getActivePlayer(this.state)?.isBot) {
            this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
          }
        }
      }, dismissDelayMs);
    }
  }

  _renderTradeFan(containerEl, cardMap, thumbs) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    const keys = [];
    for (const r of RESOURCES) {
      for (let i = 0; i < (cardMap[r] || 0); i++) keys.push(r);
    }
    const n = keys.length;
    if (n === 0) return;

    const stepDeg = n > 1 ? Math.min(11, 44 / (n - 1)) : 0;
    const overlapPx = n > 1 ? Math.min(36, 12 + n * 2.2) : 0;
    const maxDropPx = Math.min(14, Math.max(0, (n - 1) * 1.8));

    const inner = document.createElement('div');
    inner.className = 'pvs-fan-inner';

    keys.forEach((r, i) => {
      const t = n > 1 ? i - (n - 1) / 2 : 0;
      const normT = n > 1 ? (2 * i) / (n - 1) - 1 : 0;
      const rot = t * stepDeg;
      const arcY = normT * normT * maxDropPx;

      const card = document.createElement('div');
      card.className = 'pvs-fan-card';
      card.style.zIndex = String(i + 1);
      if (i > 0) card.style.marginLeft = `-${overlapPx.toFixed(1)}px`;
      card.style.transform = `translateY(${arcY.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
      const src = thumbs[r] || '';
      card.innerHTML = src
        ? `<img src="${src}" alt="${RESOURCE_META[r].label}" />`
        : `<span>${RESOURCE_META[r].icon}</span>`;
      inner.appendChild(card);
    });

    containerEl.appendChild(inner);

    const cardW = 62;
    const cardH = 84;
    const stepX = cardW - overlapPx;
    const outerCenterX = ((n - 1) * 0.5) * stepX;
    const maxRotRad = (((n - 1) * 0.5 * stepDeg) * Math.PI) / 180;
    const outerTiltHalfW = cardW * 0.5 * Math.cos(maxRotRad) + 59 * Math.sin(maxRotRad);
    const unscaledW = 2 * (outerCenterX + outerTiltHalfW) + 8;
    const unscaledH = cardH + maxDropPx + 12;

    const applyScale = () => {
      const availW = containerEl.clientWidth > 40 ? containerEl.clientWidth - 12 : 196;
      const availH = containerEl.clientHeight > 40 ? containerEl.clientHeight - 8 : 100;
      const fanScale = Math.max(0.28, Math.min(1, availW / unscaledW, availH / unscaledH));
      inner.style.transform = fanScale < 0.995 ? `scale(${fanScale.toFixed(3)})` : '';
    };
    applyScale();
    if (containerEl.clientWidth <= 40) {
      requestAnimationFrame(() => {
        if (inner.isConnected) applyScale();
      });
    }
  }

  _renderLiveTradeView() {
    const lt = this.liveTrade;
    if (!lt) return;
    const proposer = this.state.players[lt.proposerId];
    const thumbs = this.app.gameThumbnails?.cards || {};

    const titleEl = document.getElementById('trade-popup-title-el');
    const proposerHex = getPlayerDisplayHex(proposer.id, proposer.hex);
    if (titleEl) {
      titleEl.innerHTML = t('tradePopupFromHtml', { hex: proposerHex, name: proposer.name });
    }

    const singleTarget = lt.recipients.length === 1 ? this.state.players[lt.recipients[0]] : null;
    const acceptedPartner = lt.acceptedBy ? this.state.players[lt.acceptedBy] : null;
    const firstHumanTarget = lt.recipients.map((id) => this.state.players[id]).find((p) => p && !p.isBot);

    if (!proposer.isBot && !firstHumanTarget) {
      // Proposer's own view (all targets are bots): Left = "You give", Right = "<Target> gives"
      document.getElementById('pvs-left-label').innerHTML = t('tradeYouGive', { hex: proposerHex });
      const partnerDisplay = acceptedPartner || singleTarget;
      document.getElementById('pvs-right-label').innerHTML = partnerDisplay
        ? t('tradeOtherGives', { hex: getPlayerDisplayHex(partnerDisplay.id, partnerDisplay.hex), name: partnerDisplay.name })
        : t('tradeSomeoneGives');
    } else if (proposer.isBot && !firstHumanTarget) {
      // Bot-to-bot offer observer view
      document.getElementById('pvs-left-label').innerHTML = t('tradeOtherGives', {
        hex: proposerHex,
        name: proposer.name,
      });
      const partnerDisplay = acceptedPartner || singleTarget;
      document.getElementById('pvs-right-label').innerHTML = partnerDisplay
        ? t('tradeOtherGives', { hex: getPlayerDisplayHex(partnerDisplay.id, partnerDisplay.hex), name: partnerDisplay.name })
        : t('tradeSomeoneGives');
    } else {
      // Responder/hotseat view: Left = "<Proposer> gives", Right = "You give"
      const rightColorPlayer = acceptedPartner || singleTarget || firstHumanTarget;
      document.getElementById('pvs-left-label').innerHTML = t('tradeOtherGives', {
        hex: proposerHex,
        name: proposer.name,
      });
      document.getElementById('pvs-right-label').innerHTML = rightColorPlayer
        ? t('tradeYouGive', { hex: getPlayerDisplayHex(rightColorPlayer.id, rightColorPlayer.hex) })
        : t('tradePlainYouGive');
    }
    this._renderTradeFan(document.getElementById('pvs-left-cards'), lt.offer, thumbs);
    this._renderTradeFan(document.getElementById('pvs-right-cards'), lt.request, thumbs);

    const resBanner = document.getElementById('ptrade-live-summary');
    if (lt.finished && lt.resultText) {
      resBanner.textContent = lt.resultText;
      resBanner.classList.toggle('rejected', !lt.succeeded);
      resBanner.classList.remove('hidden');
    } else {
      resBanner.classList.add('hidden');
      resBanner.classList.remove('rejected');
    }

    const editBtn = document.getElementById('btn-edit-live-trade');
    const cancelBtn = document.getElementById('btn-cancel-live-trade');
    const isMyProposal =
      !proposer?.isBot &&
      !lt.isSandboxPreview &&
      (!this.isOnline || lt.proposerId === this.localPlayerId);
    const canEditTrade = lt.finished && !lt.succeeded && isMyProposal;
    const canCancelOrClose = isMyProposal && (!lt.finished || !lt.succeeded);
    editBtn?.classList.toggle('hidden', !canEditTrade);
    if (cancelBtn) {
      cancelBtn.classList.toggle('hidden', !canCancelOrClose);
      cancelBtn.textContent = !lt.finished ? t('tradeCancelBtn') : t('tradeCloseBtn');
    }

    const remMs = lt.finished ? 0 : Math.max(0, lt.deadline - performance.now());
    this._updateLiveTradeTimerOnly(remMs);

    const list = document.getElementById('ptrade-responses');
    const tradeKey = String(lt.tradeId || lt.deadline || 'live');
    if (lt.finished) {
      list.innerHTML = '';
      delete list.dataset.tradeId;
      list.classList.add('hidden');
      this._syncActionBoxCenter('trade-proposal-popup', {
        lockKey: 'trade_flow',
        resetKey: this._getTradeLockKey(),
        minMaxH: this._getMaxTradeBoxHeight(),
      });
      return;
    }
    list.classList.remove('hidden');
    if (list.dataset.tradeId !== tradeKey) {
      list.innerHTML = '';
      list.dataset.tradeId = tradeKey;
    }
    const orderedRecipients = [...lt.recipients].sort((a, b) => {
      const pa = this.state.players[a];
      const pb = this.state.players[b];
      const aSelf = !pa?.isBot && (!this.isOnline || a === this.localPlayerId) ? 1 : 0;
      const bSelf = !pb?.isBot && (!this.isOnline || b === this.localPlayerId) ? 1 : 0;
      return aSelf - bSelf;
    });

    const handleRejectClick = (rid) => {
      if (lt.isSandboxPreview) {
        lt.responses[rid] = 'rejected';
        this._finishLiveTrade(false, this._getTradeRejectedBanner(lt));
        setTimeout(() => {
          if (this.liveTrade === lt) this._closeTradeUI();
        }, 900);
        return;
      }
      if (this.isOnline && !this.isNetHost) {
        this.net.sendGuestAction({ t: 'act', act: 'trade_respond', tradeId: lt.tradeId, accept: false });
        return;
      }
      lt.responses[rid] = 'rejected';
      if (lt.recipients.every((id) => lt.responses[id] === 'rejected')) {
        this._finishLiveTrade(false, this._getTradeRejectedBanner(lt));
      } else {
        this._renderLiveTradeView();
        if (this.isOnline && this.isNetHost) {
          this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
        }
      }
    };

    for (const rid of orderedRecipients) {
      const opp = this.state.players[rid];
      const st = lt.responses[rid];
      let row = list.querySelector(`[data-resp-rid="${rid}"]`);
      const isNewRow = !row;
      if (!row) {
        row = document.createElement('div');
        row.dataset.respRid = rid;
        list.appendChild(row);
      }

      const oppHex = getPlayerDisplayHex(rid, opp.hex);
      const left = `<span style="display:inline-flex;align-items:center;gap:8px;">${this._wcagDotHtml(rid, opp.hex)}<strong style="color:${oppHex}">${opp.name}</strong></span>`;
      const isSelfResponder = !opp.isBot && (!this.isOnline || rid === this.localPlayerId);
      if (isSelfResponder && st === 'pending' && !lt.finished) {
        const canAccept = canAfford(opp.resources, lt.request);
        const canCounter = !lt.isCounterOffer && !lt.isSandboxPreview && rid !== getTurnOwnerId(this.state);
        if (isNewRow || !row.classList.contains('is-self-actions')) {
          row.className = 'ptrade-resp-row is-self-actions';
          row.innerHTML = `
            <div class="ptrade-resp-actions-wide">
              <button type="button" class="btn btn-primary" data-yes="${rid}" ${canAccept ? '' : 'disabled'}>${t('tradeAcceptBtn')}</button>
              ${canCounter ? `<button type="button" class="btn btn-secondary" data-counter="${rid}">${t('tradeCounterBtn')}</button>` : ''}
              <button type="button" class="btn btn-ghost" data-no="${rid}">${t('tradeRejectBtn')}</button>
            </div>
          `;
          row.querySelector(`[data-yes="${rid}"]`)?.addEventListener('click', () => this._acceptLiveTrade(rid));
          row.querySelector(`[data-counter="${rid}"]`)?.addEventListener('click', () => this._openCounterTradeModal(rid));
          row.querySelector(`[data-no="${rid}"]`)?.addEventListener('click', () => handleRejectClick(rid));
        } else {
          const yesBtn = row.querySelector(`[data-yes="${rid}"]`);
          if (yesBtn) yesBtn.disabled = !canAccept;
        }
      } else {
        let rightHtml = '';
        if (st === 'accepted') rightHtml = `<span style="color:#4ade80;font-weight:700;">${t('tradeRespYes')}</span>`;
        else if (st === 'rejected') rightHtml = `<span style="color:#f87171;">${t('tradeRespNo')}</span>`;
        else if (lt.finished) rightHtml = `<span style="color:var(--muted);">${t('tradeRespExpired')}</span>`;
        else {
          rightHtml = `<span style="color:var(--muted);">${t('tradeRespThinking')}</span>`;
        }
        row.className = 'ptrade-resp-row';
        const nextHtml = `${left}${rightHtml}`;
        if (row.innerHTML !== nextHtml) {
          row.innerHTML = nextHtml;
        }
      }
    }
    this._syncActionBoxCenter('trade-proposal-popup', {
      lockKey: 'trade_flow',
      resetKey: this._getTradeLockKey(),
      minMaxH: this._getMaxTradeBoxHeight(),
    });
  }

  openDevModal() {
    if (!this.state) return;
    const pid = getTurnOwnerId(this.state);
    const p = this.state.players[pid];
    const playableIds = new Set(getPlayableDevCards(this.state, pid).map((c) => c.id));
    const list = document.getElementById('dev-cards-list');
    list.innerHTML = '';

    if (p.devCards.length === 0) {
      list.innerHTML = `<p class="modal-desc">${t('devModalEmpty')}</p>`;
    } else {
      for (const card of p.devCards) {
        const meta = DEV_CARD_META[card.type];
        const locDev = tDev(card.type);
        const canPlay = playableIds.has(card.id);
        const item = document.createElement('div');
        item.className = 'dev-card-item';
        item.innerHTML = `
          <div>
            <strong>${locDev.label || meta.label}</strong>
            <div class="modal-desc">${locDev.desc || meta.desc}</div>
          </div>
          <button type="button" class="btn ${canPlay ? 'btn-primary' : 'btn-ghost'}" ${canPlay ? '' : 'disabled'}>
            ${card.type === 'vp' ? t('devVpSecret') : canPlay ? t('devPlay') : t('devNextTurn')}
          </button>
        `;
        if (canPlay) {
          item.querySelector('button').addEventListener('click', () => {
            document.getElementById('modal-dev').classList.add('hidden');
            this._playDevCardInteractive(pid, card);
          });
        }
        list.appendChild(item);
      }
    }
    document.getElementById('modal-dev').classList.remove('hidden');
    this._syncActionBoxCenter('modal-dev');
  }

  _performBuyDevAction(pid) {
    if (!this.state) return;
    if (this.isOnline && !this.isNetHost) {
      this.net.sendGuestAction({ t: 'act', act: 'buy_dev' });
      return;
    }
    const res = performBuyDevCard(this.state, pid);
    if (!res.ok) return;
    this._clearUndoStack();
    playDevCardSound('buy');
    this.app.cardStage?.animateBuyDevCard(pid, res.card, BUILD_COSTS.devCard, this.state);
    this._pushEventToTurnFeed({ kind: 'buy_dev', pid, card: res.card });
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({ kind: 'buy_dev', pid, card: res.card });
    }
  }

  _playDevCardInteractive(pid, card) {
    if (this.isOnline && !this.isNetHost) {
      this.net.sendGuestAction({ t: 'act', act: 'play_dev', cardId: card.id });
      return;
    }
    this._performPlayDevAuthoritative(pid, card.id);
  }

  _performPlayDevAuthoritative(pid, cardId) {
    const p = this.state?.players?.[pid];
    const card = p?.devCards?.find((c) => c.id === cardId);
    if (!card) return;
    if (card.type === 'yearOfPlenty' || card.type === 'monopoly') {
      const undoPreSnap = card.type === 'yearOfPlenty' ? this._captureUndoPreState(pid) : null;
      const res = performPlayDevCard(this.state, pid, card.id);
      if (!res.ok) return;
      if (card.type === 'monopoly' || this.state.phase === 'gameover') {
        this._clearUndoStack();
      } else if (undoPreSnap) {
        this._pushUndoSnapshot(pid, 'undoActionYearOfPlenty', null, undoPreSnap);
      }
      this.app.cardStage?.holdDevDeckReturn();
      this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: card.type });
      this.renderAll();
      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastGameState({ kind: 'play_dev', pid, devType: card.type });
      }
      if (!this.isOnline || pid === this.localPlayerId) {
        const seq = this._matchSeq;
        this._announceDevCardPlay(pid, card.type, {
          isSelf: true,
          autoDismissSec: 2.2,
          releaseDeckHold: true,
          onDone: () => {
            if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
            this.devPickMode = card.type;
            this.devPickActorId = pid;
            this.devPickIsOther = false;
            this.devPickChosen = [];
            this._renderDevPickModal();
            document.getElementById('modal-dev-pick')?.classList.remove('hidden');
            this._syncActionBoxCenter('modal-dev-pick');
          },
        });
      } else {
        this._announceDevCardPlay(pid, card.type, { autoDismissSec: 0, releaseDeckHold: true });
      }
      return;
    }

    const prevRoad = this.state.longestRoadPlayerId;
    const prevArmy = this.state.largestArmyPlayerId;
    const undoPreSnap = card.type === 'roadBuilding' ? this._captureUndoPreState(pid) : null;
    const res = performPlayDevCard(this.state, pid, card.id);
    if (!res.ok) return;
    if (card.type === 'knight') {
      this._clearUndoStack();
      this.app.cardStage?.holdPlayedKnight(pid);
    } else if (card.type === 'roadBuilding') {
      if (this.state.phase === 'gameover') this._clearUndoStack();
      else if (undoPreSnap) this._pushUndoSnapshot(pid, 'undoActionRoadBuilding', null, undoPreSnap);
      this.app.cardStage?.holdDevDeckReturn();
    }
    const awards = this._checkAwardChanges(prevRoad, prevArmy, { skipAnim: true });
    this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: card.type });
    playDevCardSound('play');
    this.app.setActivePlayerAndTool(pid, 'inspect');
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({ kind: 'play_dev', pid, devType: card.type, ...awards });
    }
    const isSelfActor = !this.isOnline || pid === this.localPlayerId;
    const seq = this._matchSeq;
    this._announceDevCardPlay(pid, card.type, {
      isSelf: isSelfActor,
      autoDismissSec: 2.2,
      releaseDeckHold: card.type === 'roadBuilding',
      onDone: () => {
        if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
        this._runPostPlayDevAwards(awards, () => {
          if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
          this._syncToolForPhase();
          this.renderAll();
        });
      },
    });
  }

  _performDevPickAuthoritative(pid, mode, chosen) {
    if (!this.state) return;
    const cs = this.app.cardStage;
    if (cs?.inspectState?.kind === 'dev-announce') {
      cs.closeInspect({ skipReturnAnim: true });
    }
    let ev = null;
    if (mode === 'yearOfPlenty') {
      const undoPreSnap = this._captureUndoPreState(pid);
      const yRes = resolveYearOfPlenty(this.state, pid, chosen);
      if (!yRes.ok) return;
      if (this.state.phase === 'gameover') this._clearUndoStack();
      else this._pushUndoSnapshot(pid, 'undoActionYearOfPlenty', null, undoPreSnap);
      const gm = {};
      for (const g of yRes.gainedKeys || []) gm[g] = (gm[g] || 0) + 1;
      if (yRes.gainedKeys?.length) cs?.animatePayouts({ [pid]: gm }, this.state);
      ev = { kind: 'year_of_plenty', pid, gainedMap: yRes.gainedKeys?.length ? gm : null };
    } else if (mode === 'monopoly') {
      const resKey = chosen[0];
      const mRes = resolveMonopoly(this.state, pid, resKey);
      if (!mRes.ok) return;
      this._clearUndoStack();
      if (mRes.totalTaken > 0) cs?.animateMonopolyTransfer(pid, resKey, mRes.takenByVictim, this.state);
      ev = { kind: 'monopoly', pid, resKey, totalTaken: mRes.totalTaken, takenByVictim: mRes.takenByVictim };
    }
    this._pushEventToTurnFeed(ev);
    document.getElementById('modal-dev-pick')?.classList.add('hidden');
    if (mode === 'monopoly') playStealSound();
    else playPayoutSound();
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState(ev);
    }
  }

  _performBankTradeAuthoritative(pid, offer, req) {
    if (!this.state) return;
    const undoPreSnap = this._captureUndoPreState(pid);
    const res = performBankTradeSelection(this.state, pid, offer, req);
    if (!res.ok) return;
    if (this.state.phase === 'gameover') {
      this._clearUndoStack();
    } else {
      this._pushUndoSnapshot(pid, 'undoActionBankTrade', null, undoPreSnap);
    }
    this._closeTradeUI();
    this.app.cardStage?.animateSpendToBank(pid, offer, this.state);
    this.app.cardStage?.animatePayouts({ [pid]: req }, this.state);
    this._pushEventToTurnFeed({ kind: 'bank_trade', pid, offer, req });
    playTradeSound(true);
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({ kind: 'bank_trade', pid, offer, req });
    }
  }

  _holdDiceEnlarge(ms = 1000) {
    this._diceEnlargeWaitUntil = performance.now() + ms;
    clearTimeout(this._diceEnlargeTimer);
    this._diceEnlargeTimer = setTimeout(() => {
      this._diceEnlargeWaitUntil = 0;
      this._syncDiceStage();
      this._syncTurnTimer();
      this._renderPhaseBanner();
    }, ms + 20);
  }

  _performEndTurnAuthoritative() {
    if (!this.state) return;
    this._clearUndoStack();
    this.app.cardStage?.closeInspect();
    this._closeTradeUI();
    endTurn(this.state);
    this._holdDiceEnlarge(1000);
    playTurnSound('end');
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: null });
      this._mpBroadcastGameState();
    }
    this._maybeRunBotTurn();
  }

  _captureUndoPreState(actorId) {
    if (!this.state || !actorId) return null;
    if (this.isOnline && !this.isNetHost) return null;
    if (this.state.players?.[actorId]?.isBot) return null;
    return {
      stateSnapshot: serializeAuthoritativeState(this.state),
      turnFeedSnapshot: structuredClone(this.turnFeedGroups || []),
    };
  }

  _pushUndoSnapshot(actorId, actionKey, voters = null, preSnap = null) {
    if (!preSnap || !actorId || !this.state) return;
    if (this.isOnline && !this.isNetHost) return;
    if (this.state.players?.[actorId]?.isBot) return;
    this._undoStack.push({
      actorId,
      actionKey,
      voters: Array.isArray(voters) ? [...voters] : null,
      stateSnapshot: preSnap.stateSnapshot,
      turnFeedSnapshot: preSnap.turnFeedSnapshot,
    });
  }

  _closePendingUndoUI() {
    if (this.pendingUndo?.intervalId) clearInterval(this.pendingUndo.intervalId);
    if (this.pendingUndo?.closeTimer) this._clearBgTimeout(this.pendingUndo.closeTimer);
    if (Array.isArray(this.pendingUndo?.sandboxTimeouts)) {
      for (const tid of this.pendingUndo.sandboxTimeouts) clearTimeout(tid);
    }
    this.pendingUndo = null;
    document.getElementById('undo-proposal-popup')?.classList.add('hidden');
  }

  _clearUndoStack(closePending = true) {
    this._undoStack = [];
    this.mpCanUndo = false;
    if (closePending && this.pendingUndo) {
      this._closePendingUndoUI();
      if (this.isOnline && this.isNetHost) {
        this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: null });
      }
    }
  }

  _canLocalPlayerUndo() {
    if (!this.isGameActive || !this.state || this.isRevealingTokens || this.isIntroAnimating || this.isRollingDice) {
      return false;
    }
    if (performance.now() < this._diceHoldUntil || this.pendingUndo || this.liveTrade || this._isCardAnimBusy()) {
      return false;
    }
    const disallowedPhases = [
      'gameover',
      'determine_starter',
      'discard',
      'robber',
      'robber_move',
      'robber_steal',
      'monopoly',
    ];
    if (disallowedPhases.includes(this.state.phase)) return false;
    const localId = this.isOnline ? this.localPlayerId : getActivePlayerId(this.state);
    if (!localId || getActivePlayerId(this.state) !== localId) return false;
    if (this.state.players?.[localId]?.isBot) return false;
    if (this.isOnline && !this.isNetHost) {
      return Boolean(this.mpCanUndo);
    }
    const top = this._undoStack?.length ? this._undoStack[this._undoStack.length - 1] : null;
    return Boolean(top && top.actorId === localId);
  }

  onUndoClick() {
    if (!this._canLocalPlayerUndo()) return;
    const actorId = this.isOnline ? this.localPlayerId : getActivePlayerId(this.state);
    this.app.cardStage?.setHoverCostHighlight(null, false);
    if (this.isOnline && !this.isNetHost) {
      this.net?.sendGuestAction({ t: 'act', act: 'undo_request' });
      return;
    }
    this._startUndoRequestAuthoritative(actorId);
  }

  _mpSnapshotPendingUndo() {
    const pu = this.pendingUndo;
    if (!pu) return null;
    return {
      undoId: pu.undoId,
      requesterId: pu.requesterId,
      actionKey: pu.actionKey,
      voters: [...pu.voters],
      responses: { ...pu.responses },
      remMs: pu.finished ? 0 : Math.max(0, pu.deadline - performance.now()),
      finished: Boolean(pu.finished),
      resultText: pu.resultText || '',
    };
  }

  _mpApplyGuestLiveUndo(snap) {
    if (!snap) {
      if (this.pendingUndo) {
        this._closePendingUndoUI();
        this._syncTurnTimer();
        this.renderAll();
      }
      return;
    }
    if (this.pendingUndo?.intervalId) clearInterval(this.pendingUndo.intervalId);
    if (this.pendingUndo?.closeTimer) clearTimeout(this.pendingUndo.closeTimer);
    this.pendingUndo = {
      undoId: snap.undoId,
      requesterId: snap.requesterId,
      actionKey: snap.actionKey,
      voters: [...(snap.voters || [])],
      responses: { ...(snap.responses || {}) },
      durationMs: 15000,
      deadline: performance.now() + Math.max(0, snap.remMs || 0),
      finished: Boolean(snap.finished),
      resultText: snap.resultText || '',
      intervalId: null,
      closeTimer: null,
    };
    const pu = this.pendingUndo;
    if (!pu.finished) {
      pu.intervalId = setInterval(() => {
        if (!this.pendingUndo || this.pendingUndo !== pu || pu.finished) return;
        this._updateUndoTimerOnly();
      }, 80);
    }
    this._syncTurnTimer();
    this._renderUndoProposalView();
  }

  _startUndoRequestAuthoritative(actorPid, opts = {}) {
    if (!this.state || this.pendingUndo || this.liveTrade || this.isRollingDice) return;
    const isSbPreview = Boolean(opts.isSandboxPreview);
    const top = this._undoStack?.length ? this._undoStack[this._undoStack.length - 1] : null;
    if (!top || top.actorId !== actorPid) return;
    if (!isSbPreview && getActivePlayerId(this.state) !== actorPid) return;
    const voters = Array.isArray(opts.forceVoters)
      ? [...opts.forceVoters]
      : Array.isArray(top.voters)
      ? top.voters.filter((id) => id !== actorPid && this.state.players?.[id] && !this.state.players[id].isBot)
      : (this.state.playerOrder || []).filter(
          (id) => id !== actorPid && this.state.players?.[id] && !this.state.players[id].isBot
        );
    if (voters.length === 0) {
      this._executeUndoAuthoritative();
      return;
    }
    this.app.clearGhost();
    this._closeTradeUI();
    document.getElementById('modal-dev')?.classList.add('hidden');
    const pu = {
      undoId: ++this._undoSeq,
      requesterId: actorPid,
      actionKey: top.actionKey,
      voters,
      responses: Object.fromEntries(voters.map((id) => [id, 'pending'])),
      durationMs: 15000,
      deadline: performance.now() + 15000,
      finished: false,
      resultText: '',
      intervalId: null,
      closeTimer: null,
      sandboxTimeouts: [],
      isSandboxPreview: isSbPreview,
    };
    pu.intervalId = setInterval(() => {
      if (!this.pendingUndo || this.pendingUndo !== pu || pu.finished) return;
      this._updateUndoTimerOnly();
      if (performance.now() >= pu.deadline) {
        this._finishPendingUndo(false, t('undoExpiredMsg'));
      }
    }, 80);
    this.pendingUndo = pu;
    this._syncTurnTimer();
    this._renderUndoProposalView();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: this._mpSnapshotPendingUndo() });
    }
  }

  _respondUndoVote(voterId, accept) {
    const pu = this.pendingUndo;
    if (!pu || pu.finished || !pu.voters.includes(voterId)) return;
    pu.responses[voterId] = accept ? 'yes' : 'no';
    if (!accept) {
      const vName = this.state?.players?.[voterId]?.name || tColor(voterId);
      this._finishPendingUndo(false, t('undoRejectedMsg', { player: vName }));
      return;
    }
    if (pu.voters.every((id) => pu.responses[id] === 'yes')) {
      this._finishPendingUndo(true, t('undoApprovedMsg', { action: t(pu.actionKey) }));
      return;
    }
    this._renderUndoProposalView();
    if (this.isOnline && this.isNetHost) {
      this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: this._mpSnapshotPendingUndo() });
    }
  }

  _cancelPendingUndo() {
    if (!this.pendingUndo) return;
    this._closePendingUndoUI();
    this._syncTurnTimer();
    if (this.isOnline && this.isNetHost) {
      this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: null });
    }
    this.renderAll();
  }

  _finishPendingUndo(approved, message = '') {
    const pu = this.pendingUndo;
    if (!pu || pu.finished) return;
    pu.finished = true;
    if (pu.intervalId) {
      clearInterval(pu.intervalId);
      pu.intervalId = null;
    }
    pu.resultText = message;
    if (approved) {
      this._closePendingUndoUI();
      if (this.isOnline && this.isNetHost) {
        this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: null });
      }
      this._executeUndoAuthoritative();
      return;
    }
    this._renderUndoProposalView();
    if (this.isOnline && this.isNetHost) {
      this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: this._mpSnapshotPendingUndo() });
    }
    const seq = this._matchSeq;
    pu.closeTimer = this._scheduleBgTimeout(() => {
      if (this.pendingUndo === pu && seq === this._matchSeq) {
        this._closePendingUndoUI();
        this._syncTurnTimer();
        if (this.isOnline && this.isNetHost) {
          this.net?.broadcastFx({ fx: 'undo_sync', liveUndo: null });
        }
        this.renderAll();
      }
    }, 1450);
  }

  _updateUndoTimerOnly() {
    const pu = this.pendingUndo;
    if (!pu) return;
    const total = pu.durationMs || 15000;
    const remMs = pu.finished ? 0 : Math.max(0, pu.deadline - performance.now());
    const badge = document.getElementById('undo-timer-text');
    const fill = document.getElementById('undo-timer-fill');
    if (badge) badge.textContent = `${(remMs / 1000).toFixed(1)}s`;
    if (fill) {
      const pct = Math.max(0, Math.min(100, (remMs / total) * 100));
      fill.style.width = `${pct}%`;
      fill.style.background = 'var(--ok)';
    }
  }

  _renderUndoProposalView() {
    const pu = this.pendingUndo;
    const popupEl = document.getElementById('undo-proposal-popup');
    if (!pu || !popupEl || !this.state) return;

    const reqPlayer = this.state.players?.[pu.requesterId];
    const reqName = reqPlayer?.name || tColor(pu.requesterId);
    const qEl = document.getElementById('undo-proposal-question');
    if (qEl) {
      const playerHtml = `<span class="undo-q-dot-wrap">${this._wcagDotHtml(pu.requesterId, reqPlayer?.hex)}</span><strong style="color:var(--ink)">${reqName}</strong>`;
      const actionHtml = `<strong style="color:var(--brass)">${t(pu.actionKey)}</strong>`;
      qEl.innerHTML = t('undoQuestion', { player: playerHtml, action: actionHtml });
    }

    const resBanner = document.getElementById('undo-live-summary');
    if (resBanner) {
      if (pu.finished && pu.resultText) {
        resBanner.textContent = pu.resultText;
        resBanner.classList.add('rejected');
        resBanner.classList.remove('hidden');
      } else {
        resBanner.classList.add('hidden');
        resBanner.classList.remove('rejected');
      }
    }

    const localId = this.isOnline || this.isSandboxScenarioPreview ? this.localPlayerId : null;
    const isRequester = Boolean(localId && pu.requesterId === localId);
    const btnCancel = document.getElementById('btn-undo-cancel');
    if (btnCancel) {
      btnCancel.classList.toggle('hidden', pu.finished || !isRequester);
      btnCancel.disabled = pu.finished || !isRequester;
    }

    const respList = document.getElementById('undo-responses');
    const undoKey = String(pu.undoId || pu.deadline || 'undo');
    if (respList) {
      if (pu.finished) {
        respList.innerHTML = '';
        delete respList.dataset.undoId;
        respList.classList.add('hidden');
      } else {
        respList.classList.remove('hidden');
        if (respList.dataset.undoId !== undoKey) {
          respList.innerHTML = '';
          respList.dataset.undoId = undoKey;
        }
        const orderedVoters = [...pu.voters].sort((a, b) => {
          const aSelf = a === localId ? 1 : 0;
          const bSelf = b === localId ? 1 : 0;
          return aSelf - bSelf;
        });

        const handleVoteClick = (vid, accept) => {
          if (this.isOnline && !this.isNetHost) {
            respList.querySelectorAll('button').forEach((b) => {
              b.disabled = true;
            });
            this.net?.sendGuestAction({ t: 'act', act: 'undo_respond', undoId: pu.undoId, accept });
            return;
          }
          this._respondUndoVote(vid, accept);
        };

        for (const vid of orderedVoters) {
          const vp = this.state.players?.[vid];
          if (!vp) continue;
          const st = pu.responses[vid] || 'pending';
          let row = respList.querySelector(`[data-undo-vid="${vid}"]`);
          const isNewRow = !row;
          if (!row) {
            row = document.createElement('div');
            row.dataset.undoVid = vid;
            respList.appendChild(row);
          }

          const left = `<span style="display:inline-flex;align-items:center;gap:8px;">${this._wcagDotHtml(vid, vp.hex)}<strong style="color:var(--ink)">${vp.name}</strong></span>`;
          const isSelfVoter = Boolean(localId && vid === localId);
          if (isSelfVoter && st === 'pending' && !pu.finished) {
            if (isNewRow || !row.classList.contains('is-self-actions')) {
              row.className = 'ptrade-resp-row is-self-actions';
              row.innerHTML = `
                <div class="ptrade-resp-actions-wide">
                  <button type="button" class="btn btn-primary" data-undo-yes="${vid}">${t('undoYes')}</button>
                  <button type="button" class="btn btn-ghost" data-undo-no="${vid}">${t('undoNo')}</button>
                </div>
              `;
              row.querySelector(`[data-undo-yes="${vid}"]`)?.addEventListener('click', () => handleVoteClick(vid, true));
              row.querySelector(`[data-undo-no="${vid}"]`)?.addEventListener('click', () => handleVoteClick(vid, false));
            }
          } else {
            let rightHtml = '';
            if (st === 'yes') {
              rightHtml = `<span style="color:#4ade80;font-weight:700;">${t('undoRespYes')}</span>`;
            } else if (st === 'no') {
              rightHtml = `<span style="color:#f87171;">${t('undoRespNo')}</span>`;
            } else {
              rightHtml = `<span style="color:var(--muted);">${t('undoRespPending')}</span>`;
            }
            row.className = 'ptrade-resp-row';
            const nextHtml = `${left}${rightHtml}`;
            if (row.innerHTML !== nextHtml) {
              row.innerHTML = nextHtml;
            }
          }
        }
      }
    }

    this._updateUndoTimerOnly();
    popupEl.classList.remove('hidden');
    this._syncActionBoxCenter('undo-proposal-popup', {
      lockKey: 'undo_live',
      resetKey: this._getTradeLockKey(),
      minMaxH: this._getMaxUndoBoxHeight(),
    });
  }

  _executeUndoAuthoritative() {
    if (!this.state || !this._undoStack?.length) return false;
    const entry = this._undoStack.pop();
    this._closePendingUndoUI();
    this._closeTradeUI();
    this.app.clearGhost();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this.app.cardStage?.cancelPendingVisualFlights();
    document.getElementById('modal-dev')?.classList.add('hidden');
    document.getElementById('modal-steal')?.classList.add('hidden');
    document.getElementById('modal-discard')?.classList.add('hidden');

    this.state = deserializeAuthoritativeState(entry.stateSnapshot, this.app.boardConfig, this.app.getModeData());
    if (this.isSandboxScenarioPreview && !this.isGameActive && this.app?.boardState) {
      this.app.boardState.roads = new Map(this.state.roads || []);
      this.app.boardState.settlements = new Map(this.state.settlements || []);
    }
    this.turnFeedGroups = structuredClone(entry.turnFeedSnapshot || []);
    this._rebuildBoardPiecesFromState(this.state);
    this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());

    if (this.state.phase === 'year_of_plenty') {
      const pid = getTurnOwnerId(this.state);
      if (!this.isOnline || pid === this.localPlayerId) {
        this.devPickMode = 'yearOfPlenty';
        this.devPickActorId = pid;
        this.devPickIsOther = false;
        this.devPickChosen = [];
        this._renderDevPickModal();
        document.getElementById('modal-dev-pick')?.classList.remove('hidden');
        this._syncActionBoxCenter('modal-dev-pick');
      } else {
        document.getElementById('modal-dev-pick')?.classList.add('hidden');
      }
    } else {
      document.getElementById('modal-dev-pick')?.classList.add('hidden');
    }

    playUndoSound();
    if (this.isGameActive) {
      this._syncToolForPhase();
      this._syncQuitButtonUI();
      this.renderAll();
    }
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({
        kind: 'undo_applied',
        actorId: entry.actorId,
        actionKey: entry.actionKey,
        turnFeedGroups: structuredClone(this.turnFeedGroups || []),
      });
    }
    return true;
  }

  _applyRemoteUndoReset(ev) {
    if (!this.state) return;
    this._closePendingUndoUI();
    this._closeTradeUI();
    this.app.clearGhost();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this.app.cardStage?.cancelPendingVisualFlights();
    document.getElementById('modal-dev')?.classList.add('hidden');
    if (Array.isArray(ev?.turnFeedGroups)) {
      this.turnFeedGroups = structuredClone(ev.turnFeedGroups);
    }
    this._rebuildBoardPiecesFromState(this.state);
    this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
    playUndoSound();
  }

  _renderDevPickModal() {
    const isYoP = this.devPickMode === 'yearOfPlenty';
    const totalBankCards = this.state?.bank
      ? RESOURCES.reduce((sum, r) => sum + Math.max(0, this.state.bank[r] || 0), 0)
      : 95;
    const maxPick = isYoP ? Math.min(2, totalBankCards) : 1;
    if (this.devPickChosen.length > maxPick) {
      this.devPickChosen.length = maxPick;
    }
    const thumbs = this.app.gameThumbnails?.cards || {};
    const actorId = this.devPickActorId || (this.state ? getTurnOwnerId(this.state) : this.app.activePlayerId || 'rot');
    const actor = this.state?.players?.[actorId];
    const locDev = tDev(this.devPickMode || 'monopoly');
    const actorBar = document.getElementById('dev-pick-actor-bar');
    if (actorBar) {
      const hex = getPlayerDisplayHex(actorId, actor?.hex || '#d11a1a');
      const isMe = !this.devPickIsOther && (!actor?.isBot || this.isSandboxScenarioPreview);
      const line = isMe
        ? t('devPickYouActivate', { card: locDev.label })
        : t('devActivatesLine', { name: actor?.name || tColor(actorId), card: locDev.label });
      actorBar.innerHTML = `${wcagSwatchHtml(actorId, hex, 'tf-dot', `box-shadow:0 0 8px ${hex}`)}<span>${line}</span>`;
      actorBar.classList.remove('hidden');
    }

    document.getElementById('dev-pick-title').textContent = isYoP ? t('devPickYoPTitle') : t('devPickMonoTitle');
    const descEl = document.getElementById('dev-pick-desc');
    if (descEl) {
      descEl.textContent = '';
      descEl.classList.add('hidden');
    }
    const countBadgeEl = document.getElementById('dev-pick-count');
    if (countBadgeEl) {
      countBadgeEl.textContent = `${this.devPickChosen.length} / ${maxPick}`;
      countBadgeEl.classList.toggle('hidden', !isYoP);
    }

    const grid = document.getElementById('dev-pick-grid');
    grid.innerHTML = '';
    for (const r of RESOURCES) {
      const countChosen = this.devPickChosen.filter((x) => x === r).length;
      const bankCount = this.state?.bank?.[r] ?? 19;
      const disabled = isYoP && bankCount <= countChosen;
      const rLabel = tRes(r).label;

      const wrap = document.createElement('div');
      wrap.className = 'want-card-wrap';

      const stage = document.createElement('div');
      stage.className = 'want-card-stage';

      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = `want-card-btn${countChosen > 0 ? ' selected' : ''}`;
      cardBtn.disabled = disabled;
      cardBtn.title = rLabel;
      const src = thumbs[r] || '';
      cardBtn.innerHTML = src
        ? `<img src="${src}" alt="${rLabel}" />`
        : `<span>${RESOURCE_META[r].icon}</span>`;
      cardBtn.addEventListener('click', () => {
        if (isYoP) {
          if (maxPick <= 0) return;
          if (this.devPickChosen.length >= maxPick) this.devPickChosen.shift();
          this.devPickChosen.push(r);
        } else {
          this.devPickChosen = [r];
        }
        this._renderDevPickModal();
      });
      stage.appendChild(cardBtn);

      if (countChosen > 0) {
        const badge = document.createElement('span');
        badge.className = 'want-count-badge';
        badge.textContent = isYoP ? `${countChosen}×` : '✓';
        stage.appendChild(badge);

        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'want-minus-btn';
        minusBtn.textContent = '−';
        minusBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = this.devPickChosen.indexOf(r);
          if (idx >= 0) this.devPickChosen.splice(idx, 1);
          this._renderDevPickModal();
        });
        stage.appendChild(minusBtn);
      }

      wrap.appendChild(stage);
      grid.appendChild(wrap);
    }

    const selEl = document.getElementById('dev-pick-selection');
    if (selEl) {
      selEl.classList.add('hidden');
      selEl.textContent = '';
    }
    document.getElementById('btn-dev-pick-confirm').disabled = this.devPickChosen.length !== maxPick;
  }

  // --- Hintergrund-Tab-Ausführung (Web Worker Heartbeat) -------------------

  _scheduleBgTimeout(fn, delayMs = 0) {
    const ms = Math.max(0, Number(delayMs) || 0);
    const id = ++this._bgTimeoutSeq;
    const rawId = setTimeout(() => {
      if (!this._bgTimeouts.has(id)) return;
      this._bgTimeouts.delete(id);
      fn();
    }, ms);
    this._bgTimeouts.set(id, { dueAt: performance.now() + ms, fn, rawId });
    return id;
  }

  _clearBgTimeout(id) {
    if (!id) return;
    const entry = this._bgTimeouts.get(id);
    if (entry) {
      clearTimeout(entry.rawId);
      this._bgTimeouts.delete(id);
    } else {
      clearTimeout(id);
    }
  }

  _clearAllBgTimeouts() {
    for (const entry of this._bgTimeouts.values()) {
      clearTimeout(entry.rawId);
    }
    this._bgTimeouts.clear();
  }

  _flushBgTimeouts() {
    if (this._bgTimeouts.size === 0) return;
    const now = performance.now();
    const due = [];
    for (const [id, entry] of this._bgTimeouts.entries()) {
      if (entry.dueAt <= now) {
        due.push([id, entry]);
      }
    }
    for (const [id, entry] of due) {
      if (!this._bgTimeouts.has(id)) continue;
      this._bgTimeouts.delete(id);
      clearTimeout(entry.rawId);
      entry.fn();
    }
  }

  _ensureBgWorker() {
    if (this._bgWorker || typeof Worker === 'undefined' || typeof Blob === 'undefined') return this._bgWorker;
    try {
      const src = [
        'let t=null;',
        'self.onmessage=(e)=>{',
        'if(e.data==="start"&&!t){t=setInterval(()=>self.postMessage(1),100);}',
        'else if(e.data==="stop"&&t){clearInterval(t);t=null;}',
        '};',
      ].join('');
      const blob = new Blob([src], { type: 'application/javascript' });
      this._bgWorkerUrl = URL.createObjectURL(blob);
      this._bgWorker = new Worker(this._bgWorkerUrl);
      this._bgWorker.onmessage = () => this._onBackgroundHostTick();
    } catch {
      this._bgWorker = null;
    }
    return this._bgWorker;
  }

  _syncBackgroundHostTicker() {
    const isHidden = typeof document !== 'undefined' && Boolean(document.hidden);
    const shouldRun = isHidden && (this.isGameActive || this.isRevealingTokens || this.isRollingDice);
    if (shouldRun) {
      const worker = this._ensureBgWorker();
      if (worker && !this._bgWorkerRunning) {
        this._bgWorkerRunning = true;
        worker.postMessage('start');
      }
    } else if (this._bgWorker && this._bgWorkerRunning) {
      this._bgWorkerRunning = false;
      this._bgWorker.postMessage('stop');
      if (!isHidden) {
        this.diceEngine?.render?.();
      }
    }
  }

  _onBackgroundHostTick() {
    if (typeof document !== 'undefined' && !document.hidden) {
      this._syncBackgroundHostTicker();
      return;
    }
    if (!this.isGameActive && !this.isRevealingTokens && !this.isRollingDice) {
      this._syncBackgroundHostTicker();
      return;
    }
    this.app?.stepBackgroundAnimations?.();
    this.diceEngine?.stepBackground?.();
    this._flushBgTimeouts();
    this._tickTurnTimer();

    if (!this.isOnline || this.isNetHost) {
      const lt = this.liveTrade;
      if (lt && !lt.finished && performance.now() >= lt.deadline) {
        this._finishLiveTrade(false, t('tradeExpiredBanner'));
      }
      const pu = this.pendingUndo;
      if (pu && !pu.finished && performance.now() >= pu.deadline) {
        this._finishPendingUndo(false, t('undoExpiredMsg'));
      }
    }
  }

  // --- Bot-Orchestrierung ---------------------------------------------------

  _executeBotPlayDevCard(pid, act, token, prevRoad, prevArmy) {
    const res = performPlayDevCard(this.state, pid, act.cardId, act.params);
    if (!res.ok) return false;
    if (res.type === 'knight') this.app.cardStage?.holdPlayedKnight(pid);
    else if (res.type === 'roadBuilding' || res.type === 'yearOfPlenty' || res.type === 'monopoly') {
      this.app.cardStage?.holdDevDeckReturn();
    }
    let monopolyHold = null;
    if (res.type === 'monopoly' && res.totalTaken > 0) {
      this.app.cardStage?.holdPendingMonopoly(pid, res.resource, res.takenByVictim);
      monopolyHold = { resKey: res.resource, takenByVictim: res.takenByVictim };
    }
    const awards = this._checkAwardChanges(prevRoad, prevArmy, { skipAnim: true });
    this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: res.type });
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({ kind: 'play_dev', pid, devType: res.type, monopolyHold, ...awards });
    }
    this.renderAll();
    const curTok = token;
    this._announceDevCardPlay(pid, res.type, {
      releaseDeckHold: res.type !== 'knight',
      onDone: () => this._runBotPlayedDevFollowup(pid, res, awards, curTok),
    });
    return true;
  }

  _runBotPlayedDevFollowup(pid, res, awards, curTok) {
    this._botActionWaitUntil = performance.now() + 500;
    const seq = this._matchSeq;
    this._scheduleBgTimeout(() => {
      if (curTok !== this.botToken || seq !== this._matchSeq || !this.isGameActive || !this.state) return;
      const cs = this.app.cardStage;
      let followEv = null;
      if (res.type === 'yearOfPlenty' && res.gainedKeys?.length) {
        const gm = {};
        for (const g of res.gainedKeys) gm[g] = (gm[g] || 0) + 1;
        cs?.animatePayouts({ [pid]: gm }, this.state);
        followEv = { kind: 'year_of_plenty', pid, gainedMap: gm };
      } else if (res.type === 'monopoly' && res.totalTaken > 0) {
        cs?.animateMonopolyTransfer(pid, res.resource, res.takenByVictim, this.state);
        followEv = { kind: 'monopoly', pid, resKey: res.resource, totalTaken: res.totalTaken, takenByVictim: res.takenByVictim };
      }
      if (followEv) {
        this._pushEventToTurnFeed(followEv);
        if (this.isOnline && this.isNetHost) this._mpBroadcastGameState(followEv);
      }
      this._runPostPlayDevAwards(awards, () => {
        if (curTok !== this.botToken || !this.isGameActive || !this.state) return;
        this._syncToolForPhase();
        this.renderAll();
        this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
      });
    }, 500);
  }

  _cancelBot() {
    this.botToken += 1;
  }

  _maybeRunBotTurn(delayMs = BOT_TIMING.TURN_START) {
    if (!this.isGameActive || !this.state || this.isIntroAnimating || this.isRevealingTokens || this.state.phase === 'gameover') return;
    if (this.mpPendingDisconnects?.length > 0) return;
    if (this.isOnline && !this.isNetHost) return;
    const active = getActivePlayer(this.state);
    if (!active || !active.isBot) return;

    const token = ++this.botToken;
    const waitEnlargeMs = Math.max(0, (this._diceEnlargeWaitUntil || 0) - performance.now());
    const effectiveDelay = waitEnlargeMs > 0 ? Math.max(delayMs, waitEnlargeMs + 320) : delayMs;
    this._scheduleBgTimeout(() => {
      if (token !== this.botToken || !this.isGameActive || !this.state) return;
      this._stepBot(token);
    }, effectiveDelay);
  }

  _isCardAnimBusy() {
    return Boolean(this.app.cardStage?.isAnimationBusy?.());
  }

  _stepBot(token) {
    if (token !== this.botToken || !this.isGameActive || !this.state || this.isRevealingTokens) return;
    if (this.liveTrade) return;
    if (this._isCardAnimBusy() || performance.now() < (this._botActionWaitUntil || 0)) {
      this._maybeRunBotTurn(200);
      return;
    }
    if (this.isOnline && !this.isNetHost) return;
    if (this.state.phase === 'gameover') {
      this._showGameOverModal();
      return;
    }
    const active = getActivePlayer(this.state);
    if (!active || !active.isBot) return;

    const pid = active.id;
    const phase = this.state.phase;

    if (phase === 'determine_starter') {
      const botScore = getPlayerScore(this.state, pid, true);
      this._maybeTriggerBotEmote(pid, ['nervous-sweat'], botScore >= 7 ? 0.07 : 0.03, [120, 320]);
      this._executePhysicsRoll(0.36);
      return;
    }

    if (phase === 'founding_settlement') {
      const vid = chooseBotFoundingSettlement(this.state, pid);
      const res = performFoundingSettlement(this.state, pid, vid);
      let gainedMap = null;
      if (res.ok) {
        this.app.animatePlaceSettlement(pid, vid, res.variant);
        if (res.gained?.length) {
          gainedMap = {};
          for (const g of res.gained) gainedMap[g] = (gainedMap[g] || 0) + 1;
          this.app.cardStage?.animatePayouts({ [pid]: gainedMap }, this.state);
        }
        const stEv = { kind: 'place_settlement', pid, id: vid, variant: res.variant, isFounding: true, gainedMap };
        this._pushEventToTurnFeed(stEv);
        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastGameState(stEv);
        }
      }
      this.renderAll();
      this._maybeRunBotTurn(BOT_TIMING.FOUNDING_ROAD);
      return;
    }

    if (phase === 'founding_road') {
      const prevRoad = this.state.longestRoadPlayerId;
      const prevArmy = this.state.largestArmyPlayerId;
      const eid = chooseBotFoundingRoad(this.state, pid);
      const res = performFoundingRoad(this.state, pid, eid);
      if (res.ok) {
        this.app.animatePlaceRoad(pid, eid);
        const awards = this._checkAwardChanges(prevRoad, prevArmy);
        const rdEv = { kind: 'place_road', pid, id: eid, isFounding: true, isFree: false, revealTokens: Boolean(res.revealTokens), ...awards };
        this._pushEventToTurnFeed(rdEv);
        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastGameState(rdEv);
        }
      }
      if (res.revealTokens) {
        this._triggerTokenRevealCascade();
        return;
      }
      this._syncToolForPhase();
      this.renderAll();
      this._maybeRunBotTurn(BOT_TIMING.FOUNDING_SETTLE);
      return;
    }

    if (phase === 'roll') {
      const act = decideBotNextAction(this.state, pid);
      if (act.type === 'playDev') {
        const prevRoad = this.state.longestRoadPlayerId;
        const prevArmy = this.state.largestArmyPlayerId;
        if (this._executeBotPlayDevCard(pid, act, token, prevRoad, prevArmy)) return;
        this.renderAll();
        this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
        return;
      }
      const botScore = getPlayerScore(this.state, pid, true);
      this._maybeTriggerBotEmote(pid, ['nervous-sweat'], botScore >= 7 ? 0.07 : 0.03, [120, 320]);
      this._executePhysicsRoll(0.36);
      return;
    }

    if (phase === 'discard') {
      this._processDiscardQueue();
      return;
    }

    if (phase === 'robber_move') {
      const hx = chooseBotRobberHex(this.state, pid);
      const res = performMoveRobber(this.state, pid, hx);
      if (res.ok) {
        this.app.animateMoveRobber(hx);
        const mvEv = {
          kind: 'move_robber',
          pid,
          hexId: hx,
          fromHexId: res.prevHexId ?? null,
          autoStolen: res.autoStolen || null,
        };
        this._pushEventToTurnFeed(mvEv);
        if (res.autoStolen?.stolenResource) {
          this.app.cardStage?.animateStealCard(res.autoStolen.victimId, pid, res.autoStolen.stolenResource, this.state);
        }
        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastGameState(mvEv);
        }
      }
      this.renderAll();
      this._maybeRunBotTurn(BOT_TIMING.ROBBER_ACTION);
      return;
    }

    if (phase === 'robber_steal') {
      const victim = chooseBotStealVictim(this.state, pid, this.state._stealTargets || []);
      let ev = null;
      if (victim) {
        const stealRes = performStealCard(this.state, pid, victim);
        if (stealRes.ok && stealRes.stolenResource) {
          this.app.cardStage?.animateStealCard(victim, pid, stealRes.stolenResource, this.state);
        }
        ev = { kind: 'steal_card', victimId: victim, thiefId: pid, resKey: stealRes.stolenResource || null };
        this._pushEventToTurnFeed(ev);
      } else {
        this.state.phase = this.state.returnPhaseAfterRobber || 'main';
      }
      if (this.isOnline && this.isNetHost) this._mpBroadcastGameState(ev);
      this.renderAll();
      this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
      return;
    }

    if (phase === 'free_roads') {
      const eid = chooseBotFreeRoadEdge(this.state, pid);
      let ev = null;
      if (eid != null && this.state.freeRoadsRemaining > 0) {
        const prevRoad = this.state.longestRoadPlayerId;
        const prevArmy = this.state.largestArmyPlayerId;
        const res = performBuildRoad(this.state, pid, eid, { isFree: true });
        if (res.ok) {
          this.app.animatePlaceRoad(pid, eid);
          const awards = this._checkAwardChanges(prevRoad, prevArmy);
          ev = { kind: 'place_road', pid, id: eid, isFounding: false, isFree: true, ...awards };
          this._pushEventToTurnFeed(ev);
        }
      } else {
        this.state.freeRoadsRemaining = 0;
        this.state.phase = this.state.returnPhaseAfterRobber || 'main';
      }
      if (this.isOnline && this.isNetHost) this._mpBroadcastGameState(ev);
      this.renderAll();
      this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
      return;
    }

    if (phase === 'main' || phase === 'special_build') {
      const act = decideBotNextAction(this.state, pid);
      const prevRoad = this.state.longestRoadPlayerId;
      const prevArmy = this.state.largestArmyPlayerId;
      const cs = this.app.cardStage;
      let didAction = true;
      let ev = null;
      if (act.type === 'buildCity') {
        const res = performUpgradeCity(this.state, pid, act.vertexId);
        if (res.ok) {
          cs?.animateSpendToBank(pid, BUILD_COSTS.city, this.state);
          const seq = this._matchSeq;
          this._botActionWaitUntil = performance.now() + 1150;
          this._scheduleBgTimeout(() => {
            if (seq === this._matchSeq && this.isGameActive) {
              this.app.animateUpgradeCity(pid, act.vertexId, res.variant);
            }
          }, 750);
          ev = { kind: 'upgrade_city', pid, id: act.vertexId, variant: res.variant };
        }
      } else if (act.type === 'buildSettlement') {
        const res = performBuildSettlement(this.state, pid, act.vertexId);
        if (res.ok) {
          cs?.animateSpendToBank(pid, BUILD_COSTS.settlement, this.state);
          const seq = this._matchSeq;
          this._botActionWaitUntil = performance.now() + 1150;
          this._scheduleBgTimeout(() => {
            if (seq === this._matchSeq && this.isGameActive) {
              this.app.animatePlaceSettlement(pid, act.vertexId, res.variant);
            }
          }, 750);
          ev = { kind: 'place_settlement', pid, id: act.vertexId, variant: res.variant, isFounding: false };
        }
      } else if (act.type === 'buildRoad') {
        const res = performBuildRoad(this.state, pid, act.edgeId);
        if (res.ok) {
          cs?.animateSpendToBank(pid, BUILD_COSTS.road, this.state);
          const seq = this._matchSeq;
          this._botActionWaitUntil = performance.now() + 1150;
          this._scheduleBgTimeout(() => {
            if (seq === this._matchSeq && this.isGameActive) {
              this.app.animatePlaceRoad(pid, act.edgeId);
            }
          }, 750);
          ev = { kind: 'place_road', pid, id: act.edgeId, isFounding: false, isFree: false };
        }
      } else if (act.type === 'buyDevCard') {
        const res = performBuyDevCard(this.state, pid);
        if (res.ok) {
          cs?.animateBuyDevCard(pid, res.card, BUILD_COSTS.devCard, this.state);
          this._botActionWaitUntil = performance.now() + 1500;
          ev = { kind: 'buy_dev', pid, card: res.card };
        }
      } else if (act.type === 'bankTrade') {
        const cost = getPlayerTradeRates(this.state, pid)[act.giveRes] || 4;
        const res = performBankTrade(this.state, pid, act.giveRes, act.getRes, 1);
        if (res.ok) {
          cs?.animateSpendToBank(pid, { [act.giveRes]: cost }, this.state);
          const seq = this._matchSeq;
          this._botActionWaitUntil = performance.now() + 1350;
          this._scheduleBgTimeout(() => {
            if (seq === this._matchSeq && this.isGameActive && this.state) {
              cs?.animatePayouts({ [pid]: { [act.getRes]: 1 } }, this.state);
            }
          }, 750);
          ev = { kind: 'bank_trade', pid, offer: { [act.giveRes]: cost }, req: { [act.getRes]: 1 } };
        }
      } else if (act.type === 'proposeTrade') {
        this.state.botTradeAttemptsThisTurn = (this.state.botTradeAttemptsThisTurn || 0) + 1;
        this._startLivePlayerTradeAuthoritative(pid, act.offer, act.request, act.recipientId || 'ALL');
        return;
      } else if (act.type === 'playDev') {
        if (this._executeBotPlayDevCard(pid, act, token, prevRoad, prevArmy)) return;
      } else {
        didAction = false;
        endTurn(this.state);
        this._holdDiceEnlarge(1000);
      }
      if (ev) this._pushEventToTurnFeed(ev);
      const awards = this._checkAwardChanges(prevRoad, prevArmy);
      if (ev && (awards.awardRoad || awards.awardArmy)) ev = { ...ev, ...awards };
      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastGameState(ev);
      }

      if (this.state.phase === 'gameover') {
        this.renderAll();
        this._showGameOverModal();
        return;
      }

      this._syncToolForPhase();
      this.renderAll();
      this._maybeRunBotTurn(didAction ? BOT_TIMING.BETWEEN_ACTIONS : BOT_TIMING.TURN_START);
    }
  }

  // --- HUD Synchronisation & Rendering --------------------------------------

  _syncToolForPhase() {
    if (!this.state) return;
    if (this.isIntroAnimating || this.isRevealingTokens || (this.isOnline && getActivePlayerId(this.state) !== this.localPlayerId)) {
      this.app.setActivePlayerAndTool(getActivePlayerId(this.state), 'inspect');
      return;
    }
    const active = getActivePlayer(this.state);
    if (!active || active.isBot) {
      this.app.setActivePlayerAndTool(active?.id || 'rot', 'inspect');
      return;
    }

    let nextTool = 'inspect';
    if (this.state.phase === 'founding_settlement') nextTool = 'settlement';
    else if (this.state.phase === 'founding_road' || this.state.phase === 'free_roads') nextTool = 'road';
    else if (this.state.phase === 'robber_move') nextTool = 'robber';

    this.app.setActivePlayerAndTool(active.id, nextTool);
  }

  _stopTurnTimer() {
    if (this._turnTimerInterval) {
      clearInterval(this._turnTimerInterval);
      this._turnTimerInterval = null;
    }
    this._turnTimerKey = '';
    this._turnTimerDeadline = 0;
    this._turnTimerSecondsLeft = 0;
    this._turnTimerPausedMsLeft = 0;
    this._turnTimerPausedKey = '';
    this._robberHint = '';
    this._hoverRobberHint = '';
    clearTimeout(this._robberHintTimer);
    this._robberHintTimer = null;
    document.getElementById('turn-timer-box')?.classList.add('is-hidden');
  }

  _canHumanTimerRun() {
    if (
      !this.isGameActive ||
      !this.state ||
      this.state.turnTimerSec <= 0 ||
      this.isIntroAnimating ||
      this.isRevealingTokens ||
      this.isRollingDice ||
      this.state.phase === 'discard' ||
      performance.now() < this._diceHoldUntil ||
      performance.now() < (this._diceEnlargeWaitUntil || 0) ||
      this.state.phase === 'gameover'
    ) {
      return false;
    }
    const active = getActivePlayer(this.state);
    return Boolean(active && !active.isBot);
  }

  _syncTurnTimer() {
    if (!this.isGameActive || !this.state || this.state.turnTimerSec <= 0 || this.state.phase === 'gameover') {
      this._stopTurnTimer();
      return;
    }
    if (this.state.phase === 'discard' || this.mpPendingDisconnects?.length > 0 || this.pendingUndo) {
      if (this._turnTimerDeadline > 0) {
        this._turnTimerPausedMsLeft = Math.max(0, this._turnTimerDeadline - performance.now());
        this._turnTimerPausedKey = this._turnTimerKey;
        this._turnTimerDeadline = 0;
      }
      this._renderPhaseBanner();
      return;
    }
    if (!this._canHumanTimerRun()) {
      this._turnTimerDeadline = 0;
      this._turnTimerSecondsLeft = 0;
      this._renderPhaseBanner();
      return;
    }

    const activeId = getActivePlayerId(this.state);
    const key = [
      this.state.turnNumber,
      this.state.phase,
      activeId,
      this.state.phase === 'determine_starter' ? this.state.starterRoll.index : '',
      this.state.founding.index,
      this.state.specialBuildIndex,
    ].join(':');

    if (key !== this._turnTimerKey || this._turnTimerDeadline === 0) {
      this._turnTimerKey = key;
      const resumeMs =
        this._turnTimerPausedMsLeft > 0 && this._turnTimerPausedKey === key
          ? this._turnTimerPausedMsLeft
          : this.state.turnTimerSec * 1000;
      this._turnTimerPausedMsLeft = 0;
      this._turnTimerPausedKey = '';
      this._turnTimerDeadline = performance.now() + resumeMs;
      this._turnTimerSecondsLeft = Math.max(0, Math.ceil(resumeMs / 1000));
      this._renderPhaseBanner();
    }

    if (!this._turnTimerInterval) {
      this._turnTimerInterval = setInterval(() => this._tickTurnTimer(), 250);
    }
  }

  _tickTurnTimer() {
    if (!this._canHumanTimerRun() || this._turnTimerDeadline <= 0) return;
    const msLeft = this._turnTimerDeadline - performance.now();
    const secs = Math.max(0, Math.ceil(msLeft / 1000));
    if (secs !== this._turnTimerSecondsLeft) {
      this._turnTimerSecondsLeft = secs;
      this._renderPhaseBanner();
    }
    if (msLeft <= 0) {
      this._handleTurnTimeout();
    }
  }

  _handleTurnTimeout() {
    if (!this._canHumanTimerRun() || !this.state) return;
    if (this.isOnline && !this.isNetHost) return;
    const phase = this.state.phase;
    const activeId = getActivePlayerId(this.state);
    this._turnTimerKey = '';
    this._turnTimerDeadline = 0;
    this._turnTimerSecondsLeft = 0;
    this._clearUndoStack();

    if (phase === 'determine_starter' || phase === 'roll') {
      this._executePhysicsRoll(0.28);
      return;
    }
    if (phase === 'discard' && this.state.discardQueue.length > 0) {
      const head = this.state.discardQueue[0];
      const plan = chooseBotDiscard(this.state, head.playerId, head.required);
      const discRes = performDiscard(this.state, head.playerId, plan);
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      this.app.cardStage?.animateSpendToBank(head.playerId, plan, this.state);
      if (discRes.ok) {
        this._pushEventToTurnFeed({ kind: 'discard', pid: head.playerId, plan });
      }
      document.getElementById('modal-discard')?.classList.add('hidden');
      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastGameState({ kind: 'discard', pid: head.playerId, plan });
      }
      this._processDiscardQueue();
      return;
    }
    const prevRoad = this.state.longestRoadPlayerId;
    const prevArmy = this.state.largestArmyPlayerId;
    const cs = this.app.cardStage;
    let timeoutEv = null;
    if (phase === 'founding_settlement') {
      const vid = chooseBotFoundingSettlement(this.state, activeId);
      const res = performFoundingSettlement(this.state, activeId, vid);
      if (res.ok) {
        this.app.animatePlaceSettlement(activeId, vid, res.variant);
        let gainedMap = null;
        if (res.gained?.length) {
          gainedMap = {};
          for (const g of res.gained) gainedMap[g] = (gainedMap[g] || 0) + 1;
          cs?.animatePayouts({ [activeId]: gainedMap }, this.state);
        }
        timeoutEv = { kind: 'place_settlement', pid: activeId, id: vid, variant: res.variant, isFounding: true, gainedMap };
      }
    } else if (phase === 'founding_road') {
      const eid = chooseBotFoundingRoad(this.state, activeId);
      const res = performFoundingRoad(this.state, activeId, eid);
      if (res.ok) {
        this.app.animatePlaceRoad(activeId, eid);
        timeoutEv = { kind: 'place_road', pid: activeId, id: eid, isFounding: true, isFree: false, revealTokens: Boolean(res.revealTokens) };
      }
      if (res.revealTokens) {
        if (timeoutEv) this._pushEventToTurnFeed(timeoutEv);
        if (this.isOnline && this.isNetHost) this._mpBroadcastGameState(timeoutEv);
        this._triggerTokenRevealCascade();
        return;
      }
    } else if (phase === 'robber_move') {
      const hx = chooseBotRobberHex(this.state, activeId);
      const res = performMoveRobber(this.state, activeId, hx);
      if (res.ok) {
        this.app.animateMoveRobber(hx);
        if (res.autoStolen?.stolenResource) {
          cs?.animateStealCard(res.autoStolen.victimId, activeId, res.autoStolen.stolenResource, this.state);
        }
        timeoutEv = {
          kind: 'move_robber',
          pid: activeId,
          hexId: hx,
          fromHexId: res.prevHexId ?? null,
          autoStolen: res.autoStolen || null,
        };
        if (this.state.phase === 'robber_steal' && res.targets.length >= 2) {
          this._pushEventToTurnFeed(timeoutEv);
          if (this.isOnline && this.isNetHost) this._mpBroadcastGameState(timeoutEv);
          timeoutEv = null;
          const victim = chooseBotStealVictim(this.state, activeId, res.targets);
          if (victim) {
            const sr = performStealCard(this.state, activeId, victim);
            if (sr.ok && sr.stolenResource) {
              cs?.animateStealCard(victim, activeId, sr.stolenResource, this.state);
              timeoutEv = { kind: 'steal_card', victimId: victim, thiefId: activeId, resKey: sr.stolenResource };
            }
          }
        }
      }
    } else if (phase === 'robber_steal') {
      const victim = chooseBotStealVictim(this.state, activeId, this.state._stealTargets || []);
      if (victim) {
        const sr = performStealCard(this.state, activeId, victim);
        if (sr.ok && sr.stolenResource) {
          cs?.animateStealCard(victim, activeId, sr.stolenResource, this.state);
          timeoutEv = { kind: 'steal_card', victimId: victim, thiefId: activeId, resKey: sr.stolenResource };
        }
      } else this.state.phase = this.state.returnPhaseAfterRobber || 'main';
      document.getElementById('modal-steal')?.classList.add('hidden');
    } else if (phase === 'free_roads') {
      this.state.freeRoadsRemaining = 0;
      this.state.phase = this.state.returnPhaseAfterRobber || 'main';
    } else if (phase === 'year_of_plenty') {
      this._hideAllModals();
      const ownerId = getTurnOwnerId(this.state);
      const yopRes = resolveYearOfPlenty(this.state, ownerId, ['holz', 'lehm']);
      if (yopRes.ok && yopRes.gainedKeys?.length) {
        const gm = {};
        for (const g of yopRes.gainedKeys) gm[g] = (gm[g] || 0) + 1;
        cs?.animatePayouts({ [ownerId]: gm }, this.state);
        timeoutEv = { kind: 'year_of_plenty', pid: ownerId, gainedMap: gm };
      }
    } else if (phase === 'monopoly') {
      this._hideAllModals();
      const ownerId = getTurnOwnerId(this.state);
      const mRes = resolveMonopoly(this.state, ownerId, 'erz');
      if (mRes.ok && mRes.totalTaken > 0) {
        cs?.animateMonopolyTransfer(ownerId, 'erz', mRes.takenByVictim, this.state);
        timeoutEv = { kind: 'monopoly', pid: ownerId, resKey: 'erz', takenByVictim: mRes.takenByVictim, totalTaken: mRes.totalTaken };
      }
    } else if (phase === 'main' || phase === 'special_build') {
      this._clearLiveTrade();
      this._hideAllModals();
      endTurn(this.state);
      this._holdDiceEnlarge(1000);
    }
    const awards = this._checkAwardChanges(prevRoad, prevArmy);
    if (timeoutEv) {
      this._pushEventToTurnFeed(timeoutEv);
    }

    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      const mergedEv = timeoutEv || (awards.awardRoad || awards.awardArmy ? { kind: 'awards_only' } : null);
      this._mpBroadcastGameState(mergedEv ? { ...mergedEv, ...awards } : null);
    }
    this._maybeRunBotTurn(this.state.phase === 'robber_move' ? BOT_TIMING.ROBBER_ACTION : BOT_TIMING.BETWEEN_ACTIONS);
  }

  _renderPhaseBanner() {
    const activePlayer = this.state ? getActivePlayer(this.state) : null;
    const isDiceExpanded = Boolean(
      this.isRollingDice ||
        performance.now() < this._diceHoldUntil ||
        performance.now() < (this._diceEnlargeWaitUntil || 0)
    );
    const showRobberAlert = Boolean(
      this.isGameActive &&
        this.state &&
        this.state.phase === 'robber_move' &&
        !this.isIntroAnimating &&
        !this.isRevealingTokens &&
        !isDiceExpanded &&
        activePlayer &&
        !activePlayer.isBot &&
        (!this.isOnline || activePlayer.id === this.localPlayerId)
    );

    const robberAlertEl = document.getElementById('robber-alert-box');
    if (robberAlertEl) {
      if (showRobberAlert) {
        const textEl = robberAlertEl.querySelector('.robber-alert-text');
        if (textEl) textEl.textContent = t('robberMoveHint');
        robberAlertEl.classList.remove('is-hidden');
      } else {
        robberAlertEl.classList.add('is-hidden');
      }
    }

    const timerEl = document.getElementById('turn-timer-box');
    const showTimer =
      !showRobberAlert &&
      this.isGameActive &&
      this.state &&
      this.state.phase !== 'gameover' &&
      this.state.turnTimerSec > 0 &&
      this._turnTimerDeadline > 0 &&
      this._canHumanTimerRun();
    const secs = Math.max(0, this._turnTimerSecondsLeft);
    if (timerEl) {
      if (showTimer) {
        timerEl.textContent = `${secs}s`;
        timerEl.classList.toggle('urgent', secs <= 8);
        timerEl.classList.remove('is-hidden');
      } else {
        timerEl.classList.add('is-hidden');
      }
    }

    const banner = document.getElementById('phase-banner');
    if (!banner) return;
    if (!this.isGameActive || !this.state || this.state.phase === 'gameover') {
      banner.classList.add('hidden');
      return;
    }

    const visId = this.getVisualActivePlayerId();
    const active = (visId && this.state.players[visId]) || activePlayer;
    const activeHint = this.state.phase === 'robber_move' ? (this._robberHint || this._hoverRobberHint) : '';

    if (!activeHint) {
      banner.classList.add('hidden');
      return;
    }

    banner.classList.remove('hidden');
    banner.style.setProperty('--banner-hex', getPlayerDisplayHex(active.id, active.hex || '#fbbf24'));
    banner.innerHTML = `<span class="turn-timer-pill urgent">${activeHint}</span>`;
  }

  _resetTurnFeed() {
    this._clearFeedHoverHighlight();
    this.turnFeedGroups = [];
    this._turnFeedInitialScrollDone = false;
    this._renderTurnFeed();
  }

  _formatResMap(map) {
    if (!map) return '';
    const parts = [];
    for (const r of RESOURCES) {
      const n = map[r] || 0;
      if (n > 0) parts.push(`${n}× ${tRes(r).label}`);
    }
    return parts.join(', ');
  }

  _getRoundNumber(turnNumber = this.state?.turnNumber) {
    const nPlayers = Math.max(1, this.state?.playerOrder?.length || 4);
    const safeTurn = Math.max(1, Number(turnNumber) || 1);
    return Math.floor((safeTurn - 1) / nPlayers) + 1;
  }

  _getCurrentTurnFeedMeta(pidOverride = null) {
    if (!this.state) return { turnKey: null, roundLabel: '', roundMeta: null };
    const pid = pidOverride || getActivePlayerId(this.state);
    const phase = this.state.phase;
    if (this._starterBannerHold) {
      const r = this._starterBannerHold.round || 1;
      const roundMeta = { kind: 'starter', round: r };
      return {
        turnKey: `starter:${r}:${pid}`,
        roundMeta,
        roundLabel: r > 1 ? t('feedRoundTie', { round: r }) : t('feedRoundStarter'),
      };
    }
    if (phase === 'determine_starter') {
      const r = this.state.starterRoll?.round || 1;
      const roundMeta = { kind: 'starter', round: r };
      return {
        turnKey: `starter:${r}:${pid}`,
        roundMeta,
        roundLabel: r > 1 ? t('feedRoundTie', { round: r }) : t('feedRoundStarter'),
      };
    }
    if (phase === 'founding_settlement' || phase === 'founding_road') {
      const step = this.state.founding?.index ?? 0;
      const nPlayers = this.state.playerOrder?.length || 4;
      const round = step >= nPlayers ? 2 : 1;
      const roundMeta = { kind: 'founding', round };
      return {
        turnKey: `founding:${step}:${pid}`,
        roundMeta,
        roundLabel: t('feedRoundFounding', { round }),
      };
    }
    if (phase === 'special_build') {
      return {
        turnKey: `sb:${this.state.turnNumber}:${pid}`,
        roundMeta: { kind: 'special_build' },
        roundLabel: t('phaseSpecialBuild'),
      };
    }
    const round = this._getRoundNumber(this.state.turnNumber);
    return {
      turnKey: `t${this.state.turnNumber}:${pid}`,
      roundMeta: { kind: 'turn', round },
      roundLabel: t('feedRoundTurn', { turn: round }),
    };
  }

  _getFoundingStepFeedMeta(pid, step) {
    const nPlayers = this.state?.playerOrder?.length || 4;
    const safeStep = Math.max(0, Number(step) || 0);
    const round = safeStep >= nPlayers ? 2 : 1;
    return {
      turnKey: `founding:${safeStep}:${pid}`,
      roundMeta: { kind: 'founding', round },
      roundLabel: t('feedRoundFounding', { round }),
    };
  }

  _getFeedPlayerName(pid, fallback = '') {
    return (pid && this.state?.players?.[pid]?.name) || fallback || (pid ? tColor(pid) : '');
  }

  _formatFeedGroupLabel(grp) {
    const m = grp?.roundMeta;
    if (m?.kind === 'starter') {
      return (m.round || 1) > 1 ? t('feedRoundTie', { round: m.round }) : t('feedRoundStarter');
    }
    if (m?.kind === 'founding') {
      return t('feedRoundFounding', { round: m.round || 1 });
    }
    if (m?.kind === 'special_build') {
      return t('phaseSpecialBuild');
    }
    if (m?.kind === 'turn') {
      return t('feedRoundTurn', { turn: m.round || 1 });
    }
    return grp?.roundLabel || '';
  }

  _formatFeedEntryText(entry) {
    if (typeof entry === 'string') return entry;
    const d = entry?.i18n;
    if (!d?.key) return entry?.text || '';
    switch (d.key) {
      case 'feedRolled':
        return t('feedRolled', { sum: d.sum });
      case 'feedBuiltRoad':
        return t('feedBuiltRoad');
      case 'feedBuiltSettle':
        return t('feedBuiltSettle');
      case 'feedBuiltCity':
        return t('feedBuiltCity');
      case 'feedBoughtDev':
        return t('feedBoughtDev');
      case 'feedPlayedDev':
        return t('feedPlayedDev', { card: tDev(d.devType).label || d.devType });
      case 'feedYoPGained': {
        const items = this._formatResMap(d.gainedMap);
        return items
          ? t('feedYoPGained', { items })
          : t('feedPlayedDev', { card: tDev('yearOfPlenty').label });
      }
      case 'feedMonoTaken':
        return t('feedMonoTaken', { res: tRes(d.resKey).label, n: d.totalTaken || 0 });
      case 'feedRobberMoved':
        return t('feedRobberMoved');
      case 'feedStoleCard':
        return t('feedStoleCard', { name: this._getFeedPlayerName(d.victimId, d.victimName) });
      case 'feedDiscarded':
        return t('feedDiscarded', { n: d.n || 0 });
      case 'feedBankTrade':
        return t('feedBankTrade', {
          give: this._formatResMap(d.offer),
          get: this._formatResMap(d.req),
        });
      case 'feedPlayerTrade':
        return t('feedPlayerTrade', {
          name: this._getFeedPlayerName(d.toId, d.toName),
          give: this._formatResMap(d.offer),
          get: this._formatResMap(d.req),
        });
      default:
        return entry?.text || '';
    }
  }

  _pushTurnFeed(
    pid,
    text,
    { turnKey = null, roundLabel = null, roundMeta = null, target = null, i18n = null, isSubEvent = false } = {}
  ) {
    if (!this.state || !pid || !text) return;
    const player = this.state.players?.[pid];
    if (!player) return;
    const meta = this._getCurrentTurnFeedMeta(pid);
    const resolvedKey = turnKey || meta.turnKey;
    const resolvedMeta = roundMeta || meta.roundMeta || null;
    const resolvedLabel = roundLabel ?? meta.roundLabel;

    let grp = this.turnFeedGroups.find((g) => g.pid === pid && g.turnKey === resolvedKey);
    if (!grp) {
      // Ohne komplette Historie nur reguläre alte Züge desselben Spielers ersetzen (Discard löscht den letzten Zug nicht)
      if (!this.state.fullTurnHistory) {
        this.turnFeedGroups = isSubEvent
          ? this.turnFeedGroups.filter((g) => !(g.pid === pid && g.isSubEvent))
          : this.turnFeedGroups.filter((g) => g.pid !== pid);
      }
      grp = {
        turnKey: resolvedKey,
        roundMeta: resolvedMeta,
        roundLabel: resolvedLabel,
        pid,
        name: player.name,
        hex: player.hex,
        isSubEvent: Boolean(isSubEvent),
        items: [],
      };
      this.turnFeedGroups.push(grp);
    } else {
      if (resolvedMeta && !grp.roundMeta) grp.roundMeta = resolvedMeta;
      if (resolvedLabel && !grp.roundLabel) grp.roundLabel = resolvedLabel;
    }
    grp.items.push({ text, i18n: i18n ? structuredClone(i18n) : null, target });
    this._renderTurnFeed();
  }

  _pushEventToTurnFeed(ev) {
    if (!ev || !this.state) return;
    if (ev.kind === 'place_road') {
      const opts = ev.isFounding
        ? this._getFoundingStepFeedMeta(ev.pid, (this.state.founding?.index ?? 1) - 1)
        : {};
      if (ev.id != null) opts.target = { kind: 'road', id: ev.id };
      opts.i18n = { key: 'feedBuiltRoad' };
      this._pushTurnFeed(ev.pid, t('feedBuiltRoad'), opts);
    } else if (ev.kind === 'place_settlement') {
      const opts = ev.isFounding ? this._getFoundingStepFeedMeta(ev.pid, this.state.founding?.index ?? 0) : {};
      if (ev.id != null) opts.target = { kind: 'settlement', id: ev.id };
      opts.i18n = { key: 'feedBuiltSettle' };
      this._pushTurnFeed(ev.pid, t('feedBuiltSettle'), opts);
    } else if (ev.kind === 'upgrade_city') {
      this._pushTurnFeed(ev.pid, t('feedBuiltCity'), {
        target: ev.id != null ? { kind: 'city', id: ev.id } : null,
        i18n: { key: 'feedBuiltCity' },
      });
    } else if (ev.kind === 'buy_dev') {
      this._pushTurnFeed(ev.pid, t('feedBoughtDev'), {
        i18n: { key: 'feedBoughtDev' },
      });
    } else if (ev.kind === 'play_dev' && ev.devType) {
      this._pushTurnFeed(ev.pid, t('feedPlayedDev', { card: tDev(ev.devType).label || ev.devType }), {
        i18n: { key: 'feedPlayedDev', devType: ev.devType },
      });
      if (ev.devType === 'knight') {
        this._maybeTriggerBotEmote(ev.pid, ['knight-flex'], 0.09, [450, 900]);
      }
    } else if (ev.kind === 'year_of_plenty') {
      const items = this._formatResMap(ev.gainedMap);
      this._pushTurnFeed(
        ev.pid,
        items ? t('feedYoPGained', { items }) : t('feedPlayedDev', { card: tDev('yearOfPlenty').label }),
        {
          i18n: { key: 'feedYoPGained', gainedMap: ev.gainedMap || null },
        }
      );
    } else if (ev.kind === 'monopoly') {
      this._pushTurnFeed(ev.pid, t('feedMonoTaken', { res: tRes(ev.resKey).label, n: ev.totalTaken || 0 }), {
        i18n: { key: 'feedMonoTaken', resKey: ev.resKey, totalTaken: ev.totalTaken || 0 },
      });
      this._maybeTriggerBotEmote(ev.pid, ['monopoly-magnet'], 0.45, [350, 750]);
    } else if (ev.kind === 'move_robber') {
      this._pushTurnFeed(ev.pid, t('feedRobberMoved'), {
        target: ev.hexId != null ? { kind: 'robber', id: ev.hexId, fromId: ev.fromHexId ?? null } : null,
        i18n: { key: 'feedRobberMoved' },
      });
      if (ev.autoStolen?.victimId) {
        const vName = this._getFeedPlayerName(ev.autoStolen.victimId);
        this._pushTurnFeed(ev.pid, t('feedStoleCard', { name: vName }), {
          i18n: { key: 'feedStoleCard', victimId: ev.autoStolen.victimId, victimName: vName },
        });
        this._onRobberStealBotEmotes(ev.pid, ev.autoStolen.victimId);
      }
    } else if (ev.kind === 'steal_card' && ev.victimId && ev.thiefId) {
      const vName = this._getFeedPlayerName(ev.victimId);
      this._pushTurnFeed(ev.thiefId, t('feedStoleCard', { name: vName }), {
        i18n: { key: 'feedStoleCard', victimId: ev.victimId, victimName: vName },
      });
      this._onRobberStealBotEmotes(ev.thiefId, ev.victimId);
    } else if (ev.kind === 'discard' && ev.pid) {
      const n = totalCards(ev.plan || {});
      const round = this._getRoundNumber(this.state.turnNumber);
      this._pushTurnFeed(ev.pid, t('feedDiscarded', { n }), {
        isSubEvent: true,
        turnKey: `discard:${this.state.turnNumber || 1}:${ev.pid}`,
        roundMeta: { kind: 'turn', round },
        roundLabel: t('feedRoundTurn', { turn: round }),
        i18n: { key: 'feedDiscarded', n },
      });
    } else if (ev.kind === 'discard_batch') {
      const round = this._getRoundNumber(this.state.turnNumber);
      for (const item of ev.items || []) {
        if (item?.pid) {
          const n = totalCards(item.plan || {});
          this._pushTurnFeed(item.pid, t('feedDiscarded', { n }), {
            isSubEvent: true,
            turnKey: `discard:${this.state.turnNumber || 1}:${item.pid}`,
            roundMeta: { kind: 'turn', round },
            roundLabel: t('feedRoundTurn', { turn: round }),
            i18n: { key: 'feedDiscarded', n },
          });
        }
      }
    } else if (ev.kind === 'bank_trade') {
      this._pushTurnFeed(
        ev.pid,
        t('feedBankTrade', {
          give: this._formatResMap(ev.offer),
          get: this._formatResMap(ev.req),
        }),
        {
          i18n: { key: 'feedBankTrade', offer: ev.offer, req: ev.req },
        }
      );
    } else if (ev.kind === 'player_trade') {
      const pTo = this._getFeedPlayerName(ev.toId);
      this._pushTurnFeed(
        ev.fromId,
        t('feedPlayerTrade', {
          name: pTo,
          give: this._formatResMap(ev.offer),
          get: this._formatResMap(ev.req),
        }),
        {
          i18n: { key: 'feedPlayerTrade', toId: ev.toId, toName: pTo, offer: ev.offer, req: ev.req },
        }
      );
    }
  }

  _renderTurnFeed() {
    const panel = document.getElementById('turn-feed-panel');
    if (!panel) return;
    const roomHeadEl = document.getElementById('tf-room-head');
    const roomLabelEl = document.getElementById('tf-room-label');
    const listEl = document.getElementById('tf-feed-list');
    const showRoomHead = Boolean(this.isGameActive && this.isOnline && this.mpRoomCode);
    const showFeedItems = Boolean(this.isGameActive && this.userPrefs.showTurnFeed && this.state);

    if (!showRoomHead && !showFeedItems) {
      this._clearFeedHoverHighlight();
      panel.classList.add('hidden');
      panel.classList.remove('has-history', 'is-room-only');
      roomHeadEl?.classList.add('hidden');
      if (listEl) listEl.innerHTML = '';
      return;
    }

    if (roomHeadEl) {
      roomHeadEl.classList.toggle('hidden', !showRoomHead);
      if (showRoomHead && roomLabelEl) {
        const copiedActive = performance.now() < (this._roomCopiedUntil || 0);
        roomHeadEl.classList.toggle('is-copied', copiedActive);
        roomLabelEl.textContent = copiedActive ? t('mpCopied') : t('mpFeedRoomHeading', { code: this.mpRoomCode });
      }
    }

    const scrollHost = listEl || panel;
    const fullHistory = showFeedItems && Boolean(this.state?.fullTurnHistory);
    const prevScrollTop = scrollHost.scrollTop;
    const wasAtBottom = scrollHost.scrollHeight - scrollHost.scrollTop - scrollHost.clientHeight <= 16;
    panel.classList.toggle('has-history', fullHistory);

    let groups = [];
    const activePid = showFeedItems && this.state.phase !== 'gameover' ? this.getVisualActivePlayerId() : null;
    if (showFeedItems) {
      const activeMeta = activePid ? this._getCurrentTurnFeedMeta(activePid) : { turnKey: null, roundLabel: '', roundMeta: null };
      const currentTurnKey = activeMeta.turnKey;

      groups = this.turnFeedGroups.map((g) => ({ ...g, isActiveTurn: false }));
      if (activePid && this.state.players?.[activePid] && this.state.phase !== 'discard') {
        const p = this.state.players[activePid];
        const existingIdx = groups.findIndex((g) => g.pid === activePid && g.turnKey === currentTurnKey);
        if (existingIdx >= 0) {
          groups[existingIdx].isActiveTurn = true;
          if (!groups[existingIdx].roundMeta && activeMeta.roundMeta) groups[existingIdx].roundMeta = activeMeta.roundMeta;
          if (!groups[existingIdx].roundLabel && activeMeta.roundLabel) groups[existingIdx].roundLabel = activeMeta.roundLabel;
        } else {
          if (!fullHistory) {
            groups = groups.filter((g) => g.pid !== activePid);
          }
          groups.push({
            turnKey: currentTurnKey,
            roundMeta: activeMeta.roundMeta,
            roundLabel: activeMeta.roundLabel,
            pid: activePid,
            name: p.name,
            hex: p.hex,
            items: [],
            isActiveTurn: true,
          });
        }
      }
    }

    if (!showRoomHead && groups.length === 0) {
      this._clearFeedHoverHighlight();
      panel.classList.add('hidden');
      panel.classList.remove('has-history', 'is-room-only');
      if (listEl) listEl.innerHTML = '';
      return;
    }

    panel.classList.remove('hidden');
    panel.classList.toggle('is-room-only', showRoomHead && groups.length === 0);
    const len = groups.length;
    let activeTargetVisible = false;
    const groupsHtml = groups
      .map((grp, idx) => {
        const isPrev = activePid ? !grp.isActiveTurn : idx < len - 1;
        const visibleItems = fullHistory ? grp.items : grp.items.slice(-5);
        const itemLines = visibleItems.map((entry) => {
          const line = this._formatFeedEntryText(entry);
          const tgt = typeof entry === 'string' ? null : entry?.target || null;
          const isHover = Boolean(
            tgt &&
              this._feedHoverTarget &&
              this._feedHoverTarget.kind === tgt.kind &&
              this._feedHoverTarget.id === tgt.id &&
              (this._feedHoverTarget.fromId ?? null) === (tgt.fromId ?? null)
          );
          if (isHover) activeTargetVisible = true;
          const hoverCls = tgt ? ` is-hoverable${isHover ? ' is-active-hover' : ''}` : '';
          const fromAttr = tgt?.fromId != null ? ` data-feed-target-from-id="${tgt.fromId}"` : '';
          const dataAttrs = tgt
            ? ` data-feed-target-kind="${tgt.kind}" data-feed-target-id="${tgt.id}"${fromAttr}`
            : '';
          return `<div class="tf-item-line${hoverCls}"${dataAttrs}><span class="tf-bullet">·</span><span>${line}</span></div>`;
        });
        if (grp.isActiveTurn) {
          itemLines.push(`<div class="tf-item-line tf-thinking">${t('feedThinking')}</div>`);
        }
        const dispHex = getPlayerDisplayHex(grp.pid, grp.hex);
        const dispName = this._getFeedPlayerName(grp.pid, grp.name);
        const dispRoundLabel = this._formatFeedGroupLabel(grp);
        return `
          <div class="tf-turn-group${isPrev ? ' is-prev' : ''}">
            <div class="tf-turn-head">
              ${wcagSwatchHtml(grp.pid, dispHex, 'tf-dot', `box-shadow:0 0 6px ${dispHex}`)}
              <span class="tf-turn-name">${dispName}</span>
              ${dispRoundLabel ? `<span class="tf-turn-tag">${dispRoundLabel}</span>` : ''}
            </div>
            <div class="tf-turn-items">${itemLines.join('')}</div>
          </div>
        `;
      })
      .join('');
    if (listEl) {
      listEl.innerHTML = groupsHtml;
    } else {
      panel.innerHTML = groupsHtml;
    }

    if (this._feedHoverTarget && !activeTargetVisible) {
      this._clearFeedHoverHighlight();
    }

    if (wasAtBottom || !this._turnFeedInitialScrollDone) {
      scrollHost.scrollTop = scrollHost.scrollHeight;
      this._turnFeedInitialScrollDone = true;
    } else {
      scrollHost.scrollTop = prevScrollTop;
    }
  }

  _announceDevCardPlay(pid, devType, { isSelf = false, autoDismissSec = 2.35, releaseDeckHold = false, onDone = null } = {}) {
    const p = this.state?.players?.[pid];
    const locDev = tDev(devType);
    const useSelf = Boolean(isSelf || (!this.isSandboxScenarioPreview && pid === this.localPlayerId && !p?.isBot));
    const actionText = useSelf
      ? t('devPickYouActivate', { card: locDev.label || devType })
      : t('devActivatesLine', { name: p?.name || tColor(pid), card: locDev.label || devType });
    if (this.app.cardStage?.active) {
      this.app.cardStage.showActionCardAnnouncement(pid, devType, p, {
        actionText,
        desc: locDev.desc,
        autoDismissSec,
        releaseDeckHold,
        onDone,
      });
    } else {
      onDone?.();
    }
  }

  _getSandboxScaffoldPresets() {
    return [
      { id: 'normal', label: 'Normal (Standard)', chain: null },
      { id: 'basis_34', label: 'Basis 3–4 (3,4,5,4,3)', chain: ['A3', '34', '45', '54', '43', '3E'] },
      { id: 'basis_56', label: 'Basis 5–6 (3..6..3)', chain: ['A3', '34', '45', '56', '65', '54', '43', '3E'] },
      { id: 'sf_34_s', label: 'Seefahrer S (4..7..4)', chain: ['A4', '45', '56', '67', '76', '65', '54', '4E'] },
      { id: 'sf_34_m', label: 'Seefahrer M (4..7,7..4)', chain: ['A4', '45', '56', '67', '77', '76', '65', '54', '4E'] },
      { id: 'sf_34_l', label: 'Seefahrer L (4..7,7,7..4)', chain: ['A4', '45', '56', '67', '77', '77', '76', '65', '54', '4E'] },
      { id: 'sf_56_s', label: 'Seefahrer 5–6 S (4..8..4)', chain: ['A4', '45', '56', '67', '78', '87', '76', '65', '54', '4E'] },
      { id: 'sf_56_m', label: 'Seefahrer 5–6 M (4..8,8..4)', chain: ['A4', '45', '56', '67', '78', '88', '87', '76', '65', '54', '4E'] },
      { id: 'sf_56_l', label: 'Seefahrer 5–6 L (4..8,8,8..4)', chain: ['A4', '45', '56', '67', '78', '88', '88', '87', '76', '65', '54', '4E'] },
      { id: 'sf_56_5', label: 'Seefahrer 5–6 (5..8,8..5)', chain: ['A5', '56', '67', '78', '88', '87', '76', '65', '5E'] },
      { id: 'ep_34_3', label: 'E&P 3–4 (3..7×5..3)', chain: ['A3', '34', '45', '56', '67', '77', '77', '77', '77', '76', '65', '54', '43', '3E'] },
      { id: 'ep_34_4', label: 'E&P 3–4 (4..7×5..4)', chain: ['A4', '45', '56', '67', '77', '77', '77', '77', '76', '65', '54', '4E'] },
      { id: 'ep_56_s', label: 'E&P 5–6 (5..9×3..5)', chain: ['A5', '56', '67', '78', '89', '99', '99', '98', '87', '76', '65', '5E'] },
      { id: 'ep_56_l', label: 'E&P 5–6 Lang (5..9×5..5)', chain: ['A5', '56', '67', '78', '89', '99', '99', '99', '99', '98', '87', '76', '65', '5E'] },
    ];
  }

  _renderSandboxScenarios() {
    const box = document.getElementById('sandbox-scenarios');
    if (!box) return;
    const persp = this.sandboxScenarioPersp === 'you' ? 'you' : 'opp';
    const buttons =
      persp === 'you'
        ? [
            ['self_trade', 'sbScenTradeSelf'],
            ['self_undo', 'sbScenUndoSelf'],
            ['self_undo_trade', 'sbScenUndoTradeSelf'],
            ['self_discard', 'sbScenDiscard'],
            ['self_steal', 'sbScenSteal'],
            ['self_dev_hand', 'sbScenDevHand'],
            ['self_buy', 'sbScenBuyCard'],
            ['self_knight', 'sbScenSelfKnight'],
            ['self_roadBuilding', 'sbScenSelfRoads'],
            ['self_monopoly', 'sbScenSelfMono'],
            ['self_yearOfPlenty', 'sbScenSelfYoP'],
            ['award_road_you', 'sbScenAwardRoad'],
            ['award_army_you', 'sbScenAwardArmy'],
          ]
        : [
            ['trade_offer', 'sbScenTradeOffer'],
            ['opp_undo', 'sbScenUndoOpp'],
            ['opp_undo_trade', 'sbScenUndoTradeOpp'],
            ['opp_discard', 'sbScenOppDiscard'],
            ['knight', 'sbScenKnight'],
            ['roadBuilding', 'sbScenRoads'],
            ['monopoly', 'sbScenMonopoly'],
            ['yearOfPlenty', 'sbScenYoP'],
            ['award_road_opp', 'sbScenAwardRoad'],
            ['award_army_opp', 'sbScenAwardArmy'],
          ];
    const winScenario = persp === 'you' ? ['i_won', 'sbScenIWon'] : ['opp_won', 'sbScenOppWon'];
    const scaffoldPresets = this._getSandboxScaffoldPresets();
    const activeScaffoldId = this.app.activeScaffoldPresetId || 'normal';
    const customDefault = this._lastCustomScaffoldChain || 'A4,45,56,67,77,77f,76,65,54,4E';
    box.innerHTML = `
      <div class="sb-scenarios-head">
        <span class="sb-scenarios-title">${t('sbScenariosTitle')}</span>
        <div class="sb-persp-seg">
          <button type="button" class="sb-persp-btn${persp === 'opp' ? ' active' : ''}" data-sb-persp="opp">${t('sbPerspOpp')}</button>
          <button type="button" class="sb-persp-btn${persp === 'you' ? ' active' : ''}" data-sb-persp="you">${t('sbPerspYou')}</button>
        </div>
      </div>
      <div class="sb-scenarios-grid">
        ${buttons
          .map(
            ([id, key]) =>
              `<button type="button" class="sb-scenario-btn" data-sb-scenario="${id}">${t(key)}</button>`
          )
          .join('')}
      </div>
      <div class="sb-win-row is-single">
        <button type="button" class="sb-scenario-btn is-win-btn" data-sb-scenario="${winScenario[0]}">${t(winScenario[1])}</button>
      </div>
      <div class="sb-win-row">
        <button type="button" class="sb-scenario-btn" data-sb-scenario="host_lobby">${t('sbScenHostLobby')}</button>
        <button type="button" class="sb-scenario-btn" data-sb-scenario="guest_lobby">${t('sbScenGuestLobby')}</button>
      </div>
      <div class="sb-win-row">
        <button type="button" class="sb-scenario-btn" data-sb-scenario="disconnect_prompt">${t('sbScenDisconnect')}</button>
        <button type="button" class="sb-scenario-btn" data-sb-scenario="guest_disconnect">${t('sbScenGuestDisconnect')}</button>
      </div>
      <div class="sb-scaffold-sec">
        <div class="sb-scenarios-head">
          <span class="sb-scenarios-title">Gerüst-Layouts (Rand &amp; Häfen)</span>
        </div>
        <div class="sb-scaffold-grid">
          ${scaffoldPresets
            .map(
              (p) =>
                `<button type="button" class="sb-scenario-btn${activeScaffoldId === p.id ? ' active' : ''}" data-sb-scaffold="${p.id}">${p.label}</button>`
            )
            .join('')}
        </div>
        <div class="sb-scaffold-custom">
          <input type="text" id="inp-sb-scaffold-chain" class="sb-scaffold-input" value="${customDefault}" placeholder="A4,45,56,67,77,77f,76,65,54,4E" />
          <button type="button" id="btn-sb-scaffold-custom" class="sb-scenario-btn">Laden</button>
          <button type="button" id="btn-sb-scaffold-harbors" class="sb-scenario-btn"${this.app.activeScaffoldPresetId ? '' : ' disabled'}>Häfen mischen</button>
        </div>
      </div>
      <div class="sb-scaffold-sec">
        <div class="sb-scenarios-head">
          <span class="sb-scenarios-title">Seefahrer-Szenarien (1–8)</span>
        </div>
        <div class="sb-scaffold-grid">
          ${SEAFARERS_SCENARIOS.map(
            (sc) =>
              `<button type="button" class="sb-scenario-btn${activeScaffoldId === sc.id ? ' active' : ''}" data-sb-seafarers="${sc.id}">${sc.num}. ${sc.label} (${sc.players})</button>`
          ).join('')}
        </div>
      </div>
    `;
    box.querySelectorAll('[data-sb-persp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sandboxScenarioPersp = btn.dataset.sbPersp === 'you' ? 'you' : 'opp';
        this._renderSandboxScenarios();
      });
    });
    box.querySelectorAll('[data-sb-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => this._triggerSandboxScenario(btn.dataset.sbScenario));
    });
    box.querySelectorAll('[data-sb-scaffold]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = btn.dataset.sbScaffold;
        const preset = scaffoldPresets.find((x) => x.id === pid);
        if (!preset || !preset.chain) {
          this.app.clearScaffoldPreview(true);
        } else {
          await this.app.showScaffoldChain(preset.id, preset.chain, preset.label);
        }
        this._renderSandboxScenarios();
      });
    });
    box.querySelectorAll('[data-sb-seafarers]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await this.app.showSeafarersScenario(btn.dataset.sbSeafarers);
        this._renderSandboxScenarios();
      });
    });
    const customInp = document.getElementById('inp-sb-scaffold-chain');
    const applyCustom = async () => {
      const raw = (customInp?.value || '').trim();
      if (!raw) return;
      this._lastCustomScaffoldChain = raw;
      const keys = raw.split(/[\s,;→>-]+/).filter(Boolean);
      if (!keys.length) return;
      await this.app.showScaffoldChain('custom', keys, 'Custom');
      this._renderSandboxScenarios();
    };
    document.getElementById('btn-sb-scaffold-custom')?.addEventListener('click', applyCustom);
    document.getElementById('btn-sb-scaffold-harbors')?.addEventListener('click', async () => {
      await this.app.shuffleScaffoldHarbors();
    });
    customInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyCustom();
    });
  }

  _ensureSandboxPreviewState() {
    if (this.isGameActive && this.state) return this.state;
    const modeKey = this.app.modeKey || '3-4';
    const colors = this.app.assets.boardSlots?.playerColors || {};
    const slotIds = modeKey === '5-6' ? ['rot', 'blau', 'weiss', 'orange', 'gruen', 'lila'] : ['rot', 'blau', 'weiss', 'orange'];
    const humanId = this.app.activePlayerId && slotIds.includes(this.app.activePlayerId) ? this.app.activePlayerId : 'rot';
    if (!this.state || this.state.modeKey !== modeKey || !this.isSandboxScenarioPreview) {
      const setupPlayers = slotIds.map((id) => ({
        id,
        name: tColor(id),
        isBot: id !== humanId,
      }));
      this.state = createGameState({
        modeKey,
        modeData: this.app.getModeData(),
        boardConfig: this.app.boardConfig,
        playerColors: colors,
        setupPlayers,
      });
      this.state.phase = 'main';
      this.state.activePlayerIndex = Math.max(0, slotIds.indexOf(humanId));
      this.state.turnNumber = 4;
      for (const id of slotIds) {
        const pr = this.state.players[id];
        pr.resources = { holz: 2, lehm: 1, schaf: 2, weizen: 2, erz: 2 };
      }
    }
    this.isSandboxScenarioPreview = true;
    this._syncSandboxBoardIntoPreviewState();
    this.localPlayerId = humanId;
    if (!this.app.cardStage?.active) {
      this.app.cardStage?.setLocalPlayerId(humanId);
      this.app.cardStage?.setActive(true);
    }
    this.app.cardStage?.syncState(this.state, humanId);
    return this.state;
  }

  _triggerSandboxHostLobbyPreview() {
    this._hideAllModals();
    this.isSandboxHostLobbyPreview = true;
    this.isSandboxGuestLobbyPreview = false;
    this.isOnline = false;
    this.isNetHost = true;
    this.mpView = 'lobby';
    this.mpRoomCode = '482910';
    this.mpIsPublic = false;
    this.mpIsRecoveryLobby = true;
    this.mpIsImportedLobby = true;
    this.mpCapacity = 4;
    this.mpRecoverySave = null;
    this.mpGuestInfo = null;
    const hostName = this._mpGetSavedPlayerName() || tColor('rot');
    this.mpRecoverySeats = [
      { id: 'rot', name: hostName, wasBot: false, isHost: true, peerId: 'sb_host' },
      { id: 'blau', name: 'Max', wasBot: false, isHost: false, peerId: 'sb_p2' },
      { id: 'orange', name: 'Anna', wasBot: false, isHost: false, peerId: null },
      { id: 'weiss', name: 'Tim (Bot)', wasBot: true, isHost: false, peerId: null },
    ];
    this.mpHumans = [
      { peerId: 'sb_host', name: hostName, colorId: 'rot', isHost: true },
      { peerId: 'sb_p2', name: 'Max', colorId: 'blau', isHost: false },
    ];
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
  }

  _triggerSandboxGuestLobbyPreview() {
    this._hideAllModals();
    this.isSandboxHostLobbyPreview = false;
    this.isSandboxGuestLobbyPreview = true;
    this.isOnline = false;
    this.isNetHost = false;
    this.mpView = 'lobby';
    this.mpRoomCode = '482910';
    this.mpIsPublic = false;
    this.mpIsRecoveryLobby = true;
    this.mpIsImportedLobby = true;
    this.mpCapacity = 4;
    this.mpRecoverySave = null;
    this.mpGuestInfo = {
      kind: 'lobby',
      roomCode: '482910',
      isPublic: false,
      isRecoveryLobby: true,
      capacity: 4,
      modeKey: '3-4',
      winVp: 10,
      balancedTerrain: true,
      balancedNumbers: true,
      seats: [
        { id: 'rot', name: 'Alex', isBot: false, isHost: true, peerId: 'sb_host', waiting: false },
        { id: 'blau', name: 'Max', isBot: false, isHost: false, peerId: null, waiting: true },
        { id: 'orange', name: 'Anna', isBot: false, isHost: false, peerId: null, waiting: true },
        { id: 'weiss', name: 'Tim (Bot)', isBot: true, isHost: false, peerId: null, waiting: false },
      ],
    };
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
  }

  _exitSandboxHostLobbyPreview() {
    if (!this.isSandboxHostLobbyPreview && !this.isSandboxGuestLobbyPreview) return;
    this.isSandboxHostLobbyPreview = false;
    this.isSandboxGuestLobbyPreview = false;
    this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;
    this.isOnline = false;
    this.isNetHost = false;
    this.mpView = null;
    this.mpRoomCode = null;
    this.mpIsRecoveryLobby = false;
    this.mpIsImportedLobby = false;
    this.mpRecoverySave = null;
    this.mpGuestInfo = null;
    this.mpRecoverySeats = [];
    this.mpHumans = [];
    this.closeSetupModal();
  }

  _triggerSandboxDisconnectPreview(isGuestView = false) {
    this._hideAllModals();
    this.isSandboxDisconnectPreview = true;
    this.mpPendingDisconnects = [{ colorId: 'orange', name: 'Anna', hex: '#ff941a' }];
    this._renderMpDisconnectModal(isGuestView);
  }

  _triggerSandboxUndoPreview(kind) {
    const state = this._ensureSandboxPreviewState();
    const cs = this.app.cardStage;
    const meId = this.localPlayerId || 'rot';
    const oppId = state.playerOrder.find((id) => id !== meId) || 'blau';
    const isTrade = kind === 'self_undo_trade' || kind === 'opp_undo_trade';
    const isSelf = kind === 'self_undo' || kind === 'self_undo_trade';
    const actorId = isSelf ? meId : oppId;
    const partnerId = isSelf ? oppId : meId;

    this._hideAllModals();
    cs?.closeInspect({ skipReturnAnim: true });
    this._clearUndoStack();

    const preSnap = {
      stateSnapshot: serializeAuthoritativeState(state),
      turnFeedSnapshot: structuredClone(this.turnFeedGroups || []),
    };

    let actionKey = 'undoActionRoad';
    let voters = state.playerOrder.filter((id) => id !== actorId);

    if (isTrade) {
      actionKey = 'undoActionPlayerTrade';
      voters = [partnerId];
      const actorP = state.players[actorId];
      const partnerP = state.players[partnerId];
      if (actorP?.resources && partnerP?.resources) {
        if ((actorP.resources.holz || 0) < 1) actorP.resources.holz = 1;
        if ((partnerP.resources.schaf || 0) < 1) partnerP.resources.schaf = 1;
        preSnap.stateSnapshot = serializeAuthoritativeState(state);
        actorP.resources.holz -= 1;
        actorP.resources.schaf = (actorP.resources.schaf || 0) + 1;
        partnerP.resources.schaf -= 1;
        partnerP.resources.holz = (partnerP.resources.holz || 0) + 1;
        cs?.syncState(state, meId);
      }
    } else {
      const mode = this.app.getModeData();
      const bState = this.app.boardState;
      const freeEdgeKey = Object.keys(mode.edges || {}).find(
        (eid) => !bState?.roads?.has(eid) && !bState?.roads?.has(Number(eid))
      );
      if (freeEdgeKey !== undefined) {
        bState?.roads?.set(freeEdgeKey, { playerId: actorId });
        state.roads?.set(freeEdgeKey, { playerId: actorId });
        this.app.animatePlaceRoad(actorId, freeEdgeKey, true);
        playBrickSnap(1.0);
      }
    }

    this._undoStack.push({
      actorId,
      actionKey,
      voters: isTrade ? [partnerId] : null,
      stateSnapshot: preSnap.stateSnapshot,
      turnFeedSnapshot: preSnap.turnFeedSnapshot,
    });

    this._startUndoRequestAuthoritative(actorId, {
      forceVoters: voters,
      isSandboxPreview: true,
    });

    const pu = this.pendingUndo;
    if (!pu) return;
    const simOpps = voters.filter((id) => id !== meId);
    simOpps.forEach((vid, idx) => {
      const delay = 950 + idx * 750;
      const tid = setTimeout(() => {
        if (!this.pendingUndo || this.pendingUndo !== pu || pu.finished) return;
        this._respondUndoVote(vid, true);
      }, delay);
      pu.sandboxTimeouts.push(tid);
    });
  }

  _triggerSandboxScenario(kind) {
    if (kind === 'self_undo' || kind === 'self_undo_trade' || kind === 'opp_undo' || kind === 'opp_undo_trade') {
      this._triggerSandboxUndoPreview(kind);
      return;
    }
    if (kind === 'host_lobby') {
      this._triggerSandboxHostLobbyPreview();
      return;
    }
    if (kind === 'guest_lobby') {
      this._triggerSandboxGuestLobbyPreview();
      return;
    }
    if (kind === 'disconnect_prompt') {
      this._triggerSandboxDisconnectPreview(false);
      return;
    }
    if (kind === 'guest_disconnect') {
      this._triggerSandboxDisconnectPreview(true);
      return;
    }
    const state = this._ensureSandboxPreviewState();
    const cs = this.app.cardStage;
    const meId = this.localPlayerId || 'rot';
    const oppId = state.playerOrder.find((id) => id !== meId) || 'blau';
    const opp = state.players[oppId];
    this._hideAllModals();
    cs?.closeInspect({ skipReturnAnim: true });

    if (kind === 'trade_offer') {
      this._clearLiveTrade();
      const offer = { holz: 2, lehm: 0, schaf: 0, weizen: 0, erz: 0 };
      const request = { holz: 0, lehm: 0, schaf: 1, weizen: 1, erz: 0 };
      const recipients = state.playerOrder.filter((id) => id !== oppId);
      const responses = {};
      for (const rid of recipients) responses[rid] = 'pending';
      this.liveTrade = {
        tradeId: ++this._tradeSeq,
        proposerId: oppId,
        offer,
        request,
        recipients,
        responses,
        acceptedBy: null,
        expiresAt: performance.now() + 15000,
        deadline: performance.now() + 15000,
        intervalId: null,
        botTimeouts: [],
        finished: false,
        succeeded: false,
        resultText: '',
        isSandboxPreview: true,
      };
      const lt = this.liveTrade;
      const otherBots = recipients.filter((id) => id !== meId);
      const shuffled = [...otherBots.keys()].sort(() => Math.random() - 0.5);
      otherBots.forEach((rid, idx) => {
        const delay = 750 + shuffled[idx] * 650 + Math.floor(Math.random() * 350);
        const tId = setTimeout(() => {
          if (!this.liveTrade || this.liveTrade !== lt || lt.finished) return;
          lt.responses[rid] = 'rejected';
          this._renderLiveTradeView();
        }, delay);
        lt.botTimeouts.push(tId);
      });
      lt.intervalId = setInterval(() => this._tickLiveTrade(), 80);
      document.getElementById('trade-proposal-popup')?.classList.remove('hidden');
      this._renderLiveTradeView();
      return;
    }

    if (kind === 'dev_pick') {
      this._sandboxPickFlip = !this._sandboxPickFlip;
      this.devPickMode = this._sandboxPickFlip ? 'monopoly' : 'yearOfPlenty';
      this.devPickActorId = meId;
      this.devPickIsOther = false;
      this.devPickChosen = [];
      this._renderDevPickModal();
      document.getElementById('modal-dev-pick')?.classList.remove('hidden');
      this._syncActionBoxCenter('modal-dev-pick');
      return;
    }

    if (kind === 'knight') {
      opp.knightsPlayed = (opp.knightsPlayed || 0) + 1;
      cs?.holdPlayedKnight(oppId);
      cs?.syncState(state, meId);
      this._announceDevCardPlay(oppId, 'knight', {
        onDone: () => {
          const tiles = this.app.boardConfig?.tiles || [];
          const cand = tiles.find((tl) => tl.hexId !== this.app.boardConfig?.robberHexId);
          if (cand) {
            this.app.animateMoveRobber(cand.hexId);
            playRobberThud();
            setTimeout(() => {
              cs?.animateStealCard(meId, oppId, 'holz', state);
              playStealSound();
            }, 520);
          }
        },
      });
      return;
    }

    if (kind === 'roadBuilding') {
      const idxRb = state.devDeck.indexOf('roadBuilding');
      if (idxRb >= 0) state.devDeck.splice(idxRb, 1);
      else if (state.devDeck.length > 0) state.devDeck.pop();
      state.devDeck.unshift('roadBuilding');
      this._announceDevCardPlay(oppId, 'roadBuilding', {
        onDone: () => {
          const mode = this.app.getModeData();
          const bState = this.app.boardState;
          const allEdges = Object.keys(mode.edges || {});
          const freeEdges = allEdges.filter((eid) => !bState?.roads?.has(eid));
          const picked = [];
          for (const eid of freeEdges) {
            if (picked.length === 0) {
              picked.push(eid);
            } else {
              const e0 = mode.edges[picked[0]];
              const e1 = mode.edges[eid];
              if (e1.u === e0.u || e1.u === e0.v || e1.v === e0.u || e1.v === e0.v) {
                picked.push(eid);
                break;
              }
            }
          }
          if (picked.length < 2 && freeEdges.length >= 2) {
            picked[1] = freeEdges.find((e) => e !== picked[0]);
          }
          picked.slice(0, 2).forEach((eid, idx) => {
            setTimeout(() => {
              if (!eid) return;
              bState?.roads?.set(eid, { playerId: oppId });
              this.app.animatePlaceRoad(oppId, eid, true);
              playBrickSnap(0.95 + idx * 0.14);
            }, idx * 480);
          });
        },
      });
      return;
    }

    if (kind === 'i_won' || kind === 'opp_won') {
      this._triggerSandboxVictory(kind === 'i_won');
      return;
    }

    if (kind === 'monopoly') {
      const idxMo = state.devDeck.indexOf('monopoly');
      if (idxMo >= 0) state.devDeck.splice(idxMo, 1);
      else if (state.devDeck.length > 0) state.devDeck.pop();
      state.devDeck.unshift('monopoly');
      this._announceDevCardPlay(oppId, 'monopoly', {
        onDone: () => {
          const takenByVictim = {};
          for (const pid of state.playerOrder) {
            if (pid !== oppId) {
              const pObj = state.players[pid];
              if (pid === meId && (pObj.resources.erz || 0) < 2) {
                pObj.resources.erz = 2;
                cs?.syncState(state, meId);
              }
              takenByVictim[pid] = 2;
              if (pObj?.resources) {
                pObj.resources.erz = Math.max(0, (pObj.resources.erz || 0) - 2);
              }
            }
          }
          if (state.players[oppId]?.resources) {
            state.players[oppId].resources.erz = (state.players[oppId].resources.erz || 0) + Object.values(takenByVictim).reduce((a, b) => a + b, 0);
          }
          cs?.animateMonopolyTransfer(oppId, 'erz', takenByVictim, state);
          playStealSound();
        },
      });
      return;
    }

    if (kind === 'yearOfPlenty') {
      const idxYp = state.devDeck.indexOf('yearOfPlenty');
      if (idxYp >= 0) state.devDeck.splice(idxYp, 1);
      else if (state.devDeck.length > 0) state.devDeck.pop();
      state.devDeck.unshift('yearOfPlenty');
      this._announceDevCardPlay(oppId, 'yearOfPlenty', {
        onDone: () => {
          cs?.animatePayouts({ [oppId]: { holz: 1, weizen: 1 } }, state);
          playPayoutSound();
        },
      });
      return;
    }

    if (kind === 'self_trade') {
      this.playerTradeOffer = emptyHand();
      this.playerTradeRequest = emptyHand();
      this.tradeRecipientId = 'ALL';
      this._renderTradeModal();
      document.getElementById('modal-trade')?.classList.remove('hidden');
      this._syncTradeComposeCenter();
      return;
    }

    if (kind === 'self_discard') {
      const me = state.players[meId];
      me.resources = { holz: 2, lehm: 2, schaf: 2, weizen: 2, erz: 2 };
      state.phase = 'discard';
      state.returnPhaseAfterRobber = 'main';
      state.discardQueue = [{ playerId: meId, required: 5 }];
      cs?.syncState(state, meId);
      this.openDiscardModal(meId, 5);
      return;
    }

    if (kind === 'opp_discard') {
      opp.resources = { holz: 2, lehm: 2, schaf: 2, weizen: 2, erz: 2 };
      const plan = { holz: 1, lehm: 1, schaf: 1, weizen: 1, erz: 1 };
      for (const r of RESOURCES) opp.resources[r] -= plan[r];
      cs?.animateSpendToBank(oppId, plan, state);
      cs?.syncState(state, meId);
      playCardSound('place');
      return;
    }

    if (kind === 'self_steal') {
      const targets = state.playerOrder.filter((id) => id !== meId).slice(0, 3);
      for (const tid of targets) {
        if (totalCards(state.players[tid].resources) === 0) {
          state.players[tid].resources = { holz: 2, lehm: 1, schaf: 1, weizen: 1, erz: 0 };
        }
      }
      state.activePlayerIndex = Math.max(0, state.playerOrder.indexOf(meId));
      state.phase = 'robber_steal';
      state.returnPhaseAfterRobber = 'main';
      cs?.syncState(state, meId);
      this.openStealModal(targets);
      return;
    }

    if (kind === 'self_dev_hand') {
      const me = state.players[meId];
      state.activePlayerIndex = Math.max(0, state.playerOrder.indexOf(meId));
      state.phase = 'main';
      state.turnNumber = Math.max(4, state.turnNumber || 4);
      state.playedDevThisTurn = false;
      me.devCards = [
        { id: 'sb-k', type: 'knight', boughtTurn: 1 },
        { id: 'sb-rb', type: 'roadBuilding', boughtTurn: 1 },
        { id: 'sb-yp', type: 'yearOfPlenty', boughtTurn: 1 },
        { id: 'sb-mo', type: 'monopoly', boughtTurn: 1 },
        { id: 'sb-vp', type: 'vp', boughtTurn: 1 },
      ];
      cs?.syncState(state, meId);
      this.openDevModal();
      return;
    }

    if (kind === 'self_buy') {
      const card = { id: `sb_buy_${Date.now()}`, type: 'knight', boughtTurn: 3, played: false };
      state.players[meId].devCards.push(card);
      playDevCardSound('buy');
      cs?.animateBuyDevCard(meId, card, BUILD_COSTS.devCard, state);
      return;
    }

    if (kind === 'award_road_you' || kind === 'award_road_opp') {
      const targetId = kind === 'award_road_you' ? meId : oppId;
      const prevId = state.longestRoadPlayerId;
      state.longestRoadPlayerId = targetId;
      state.longestRoadLength = Math.max(5, state.longestRoadLength || 5);
      state.players[targetId].roadLength = state.longestRoadLength;
      playAwardSound();
      cs?.animateAwardTransfer('longestRoad', prevId, targetId, state);
      return;
    }

    if (kind === 'award_army_you' || kind === 'award_army_opp') {
      const targetId = kind === 'award_army_you' ? meId : oppId;
      const prevId = state.largestArmyPlayerId;
      state.largestArmyPlayerId = targetId;
      state.largestArmyCount = Math.max(3, state.largestArmyCount || 3);
      state.players[targetId].knightsPlayed = Math.max(state.players[targetId].knightsPlayed || 0, 3);
      playAwardSound();
      cs?.animateAwardTransfer('largestArmy', prevId, targetId, state);
      return;
    }

    if (kind.startsWith('self_')) {
      const devType = kind.slice(5);
      const card = { id: `sb_self_${devType}`, type: devType, boughtTurn: 1, played: false };
      cs?.showDevCardReveal(card, { playable: true });
    }
  }

  onSandboxPiecePlaced(kind, playerId) {
    if (!this.isSandboxScenarioPreview || this.isGameActive) return;
    this._syncSandboxBoardIntoPreviewState();
    if (kind === 'road' && this._sandboxFreeRoads > 0) {
      this._sandboxFreeRoads -= 1;
      if (this._sandboxFreeRoads <= 0) {
        this.app.setActivePlayerAndTool(playerId, 'inspect');
      } else {
        this.app.setStatus(t('phaseFreeRoads', { n: this._sandboxFreeRoads }));
      }
    } else if (kind === 'robber' && this._sandboxWaitRobber) {
      this._sandboxWaitRobber = false;
      const oppId = this.state?.playerOrder?.find((id) => id !== playerId) || 'blau';
      setTimeout(() => {
        this.app.cardStage?.animateStealCard(oppId, playerId, 'holz', this.state);
        playStealSound();
      }, 360);
      this.app.setActivePlayerAndTool(playerId, 'inspect');
    }
  }

  _trackTurnTime(nextPid, forceFlush = false) {
    if (!this.state?.stats?.perPlayer) return;
    const now = performance.now();
    if (this._turnActivePid && this._turnActiveStartMs > 0 && (forceFlush || this._turnActivePid !== nextPid)) {
      const entry = this.state.stats.perPlayer[this._turnActivePid];
      if (entry) {
        entry.totalTurnMs += Math.max(0, now - this._turnActiveStartMs);
        entry.turnCount += 1;
      }
      this._turnActiveStartMs = now;
    }
    if (!this._turnActivePid || this._turnActivePid !== nextPid) {
      this._turnActivePid = nextPid;
      this._turnActiveStartMs = now;
    }
  }

  _triggerSandboxVictory(isSelfWin) {
    const state = this._ensureSandboxPreviewState();
    const meId = this.localPlayerId || 'rot';
    const oppId = state.playerOrder.find((id) => id !== meId) || 'blau';
    state.winnerId = isSelfWin ? meId : oppId;
    state.turnNumber = 48;
    const now = Date.now();
    state.stats = {
      startedAtMs: now - (14 * 60 + 28) * 1000,
      endedAtMs: now,
      diceCounts: { 2: 2, 3: 4, 4: 6, 5: 8, 6: 11, 7: 10, 8: 12, 9: 9, 10: 5, 11: 3, 12: 2 },
      perPlayer: {},
    };
    state.playerOrder.forEach((pid, i) => {
      const isW = pid === state.winnerId;
      state.stats.perPlayer[pid] = {
        resourcesGained: isW ? 58 : 34 + i * 5,
        devCardsBought: isW ? 5 : 2 + (i % 3),
        devCardsPlayed: isW ? 4 : 1 + (i % 2),
        lostToSeven: 2 + i * 2,
        turnCount: 12,
        totalTurnMs: (isW ? 46 : 38 + i * 9) * 1000,
      };
    });
    // Beispiel-Verlauf inkl. Gleichständen und Führungswechseln (für Mario-Party-Diagramm)
    const sampleHistory = [];
    for (let turn = 1; turn <= state.turnNumber; turn++) {
      const scores = {};
      state.playerOrder.forEach((pid, i) => {
        if (turn <= 4) {
          scores[pid] = 2;
        } else if (pid === state.winnerId) {
          const base = 2 + Math.floor(((turn - 4) / (state.turnNumber - 4)) * 7);
          scores[pid] = turn === state.turnNumber ? 10 : Math.min(9, base + (turn >= 26 && turn <= 34 ? 2 : 0));
        } else if (i % 2 === 0) {
          scores[pid] = turn >= 18 && turn <= 25 ? 6 : Math.min(8, 2 + Math.floor((turn / state.turnNumber) * 6));
        } else {
          scores[pid] = turn >= 35 ? Math.max(4, 7 - (i % 3)) : Math.min(7, 2 + Math.floor((turn / 36) * 5));
        }
      });
      sampleHistory.push({ turn, scores });
    }
    state.stats.vpHistory = sampleHistory;
    this._victoryShownMatchSeq = -1;
    this._showGameOverModal(true);
  }

  _syncSelfVpHud(state, playerId, elOverride = null) {
    const el = elOverride || document.getElementById('hud-self-vp');
    if (!el) return;
    const p = state?.players?.[playerId];
    if (!elOverride && (!this.isGameActive || !state || !p)) {
      el.classList.add('hidden');
      return;
    }
    if (!p) {
      el.classList.add('hidden');
      return;
    }
    const totalVp = getPlayerScore(state, playerId, true);
    const visibleVp = getPlayerScore(state, playerId, false);
    const secretVp = Math.max(0, totalVp - visibleVp);
    el.style.setProperty('--self-hex', getPlayerDisplayHex(playerId, p.hex || '#e03131'));
    const pillEl = el.querySelector('.hsv-pill');
    if (pillEl) pillEl.textContent = t('winVpShort', { vp: totalVp });
    el.title = secretVp > 0 ? t('hudSelfVpTooltip', { visible: visibleVp, secret: secretVp }) : '';
    el.classList.remove('hidden');
  }

  renderAll() {
    if (!this.isGameActive || !this.state) return;
    const state = this.state;
    const active = getActivePlayer(state);
    const activeId = active.id;
    const isHuman = !active.isBot;
    const isMyTurn = isHuman && (!this.isOnline || activeId === this.localPlayerId);

    if (state.phase === 'gameover') {
      this._trackTurnTime(activeId, true);
      this._showGameOverModal(false);
    } else {
      this._trackTurnTime(activeId, false);
    }
    this._syncBotAwardEmotes();
    this._syncHumanIdleBotEmote();
    if (this._isImportantGameModalOpen()) {
      this.closeEmotePicker();
    }

    // 1. Sync 3D Tabletop Card Trays, Opponent Floating Stations, Bottom Hand & Colored Station Badges
    this.app.cardStage?.syncState(state, this.getVisualActivePlayerId());
    this.app._applyBorderColorPreference?.();

    // 2. Contextual robber hint / timer sync
    this._renderPhaseBanner();

    const displayPid =
      this.isOnline && this.localPlayerId && state.players[this.localPlayerId]
        ? this.localPlayerId
        : isHuman
        ? activeId
        : state.playerOrder.find((id) => !state.players[id].isBot) || activeId;
    const dispPlayer = state.players[displayPid];
    this._syncSelfVpHud(state, displayPid);

    const handEl = document.getElementById('hand-cards');
    handEl.innerHTML = '';
    for (const r of RESOURCES) {
      const count = dispPlayer.resources[r] || 0;
      const meta = RESOURCE_META[r];
      const card = document.createElement('div');
      card.className = `brick-res-card${count === 0 ? ' zero' : ''}`;
      card.style.background = meta.bg;
      card.innerHTML = `
        <span class="res-icon">${meta.icon}</span>
        <span class="res-count">${count}</span>
      `;
      handEl.appendChild(card);
    }

    // 3. Aktionsleiste unten
    const canAct = isMyTurn && !this.isRevealingTokens && !this.isRollingDice && performance.now() >= this._diceHoldUntil;
    const canBuildPhase = canAct && (state.phase === 'main' || state.phase === 'special_build');
    const isMainPhase = canAct && state.phase === 'main';

    const btnRoad = document.querySelector('[data-game-tool="road"]');
    const btnSettle = document.querySelector('[data-game-tool="settlement"]');
    const btnCity = document.querySelector('[data-game-tool="city"]');

    btnRoad.disabled = !(
      canAct &&
      (state.phase === 'founding_road' ||
        state.phase === 'free_roads' ||
        (canBuildPhase && canAfford(active.resources, BUILD_COSTS.road) && getValidRoadEdges(state, activeId).length > 0))
    );
    btnSettle.disabled = !(
      canAct &&
      (state.phase === 'founding_settlement' ||
        (canBuildPhase && canAfford(active.resources, BUILD_COSTS.settlement) && getValidSettlementVertices(state, activeId).length > 0))
    );
    btnCity.disabled = !(
      canBuildPhase &&
      canAfford(active.resources, BUILD_COSTS.city) &&
      getValidCityVertices(state, activeId).length > 0
    );

    document.getElementById('btn-buy-dev').disabled = !(
      canBuildPhase &&
      state.devDeck.length > 0 &&
      canAfford(active.resources, BUILD_COSTS.devCard)
    );

    const undoBtn = document.getElementById('btn-undo-action');
    if (undoBtn) {
      undoBtn.disabled = !this._canLocalPlayerUndo();
    }

    // Sync colored 3D piece icons for road/settlement/city + (!) dev card icon
    const thumbs = this.app.gameThumbnails;
    const pThumbs = thumbs?.pieces?.[displayPid];
    const setIcon = (id, src) => {
      const img = document.getElementById(id);
      if (!img) return;
      if (src) {
        if (img.src !== src) img.src = src;
        img.classList.add('loaded');
      } else {
        img.classList.remove('loaded');
      }
    };
    setIcon('icon-tool-road', pThumbs?.road);
    setIcon('icon-tool-settlement', pThumbs?.settlement);
    setIcon('icon-tool-city', pThumbs?.city);
    setIcon('icon-tool-dev', thumbs?.devCard);
    const buildBar = document.getElementById('game-build-bar');
    if (buildBar) {
      buildBar.classList.toggle('hide-costs', !this.userPrefs.showBuildCosts);
      buildBar.classList.toggle('show-counts', Boolean(this.userPrefs.showPieceCounts));
    }
    if (dispPlayer) {
      const roadCntEl = document.getElementById('count-tool-road');
      if (roadCntEl) roadCntEl.textContent = String(Math.max(0, dispPlayer.availableRoads ?? 0));
      const settleCntEl = document.getElementById('count-tool-settlement');
      if (settleCntEl) settleCntEl.textContent = String((dispPlayer.availableSettlementVariants || []).length);
      const cityCntEl = document.getElementById('count-tool-city');
      if (cityCntEl) cityCntEl.textContent = String((dispPlayer.availableCityVariants || []).length);
    }

    const tradeBtn = document.getElementById('btn-open-trade');
    const tradeLockedByBuild = Boolean(state.strictTradeBeforeBuild && state.hasBuiltThisTurn);
    tradeBtn.disabled = !isMainPhase || tradeLockedByBuild;
    const tradeOpen = !document.getElementById('modal-trade')?.classList.contains('hidden');
    if (tradeLockedByBuild && tradeOpen) {
      this._closeTradeUI();
    }
    tradeBtn.classList.toggle('active', Boolean(isMainPhase && !tradeLockedByBuild && tradeOpen));

    const endTurnBtn = document.getElementById('btn-end-turn');
    endTurnBtn.disabled = !(canAct && !this._isCardAnimBusy() && (state.phase === 'main' || state.phase === 'special_build'));
    const endTurnLabel = endTurnBtn.querySelector('.gtool-top');
    if (endTurnLabel) {
      endTurnLabel.textContent = state.phase === 'special_build' ? t('btnSpecialEnd') : t('btnEndTurn');
    }

    document.querySelectorAll('[data-game-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.gameTool === this.app.activeTool);
    });

    const activeToolCost = canBuildPhase ? BUILD_COSTS[this.app.activeTool] : null;
    this.app.cardStage?.setActiveBuildCostHighlight(activeToolCost, Boolean(activeToolCost));

    this._syncDiceStage();
    this._syncTurnTimer();
    this._renderTurnFeed();
    this._persistActiveSession();
  }

  _getClientId() {
    try {
      let id = localStorage.getItem(LS_CLIENT_ID);
      if (!id) {
        id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(LS_CLIENT_ID, id);
      }
      return id;
    } catch {
      return `c_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  _readStorageJson(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _writeStorageJson(key, obj) {
    try {
      localStorage.setItem(key, JSON.stringify(obj));
    } catch {
      // ignore storage quota errors
    }
  }

  _removeStorageKey(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  _escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  _readSaveList(listKey, legacyKey, normalizeFn) {
    const rawArr = this._readStorageJson(listKey);
    if (Array.isArray(rawArr)) {
      return rawArr.map(normalizeFn).filter(Boolean);
    }
    const legacy = this._readStorageJson(legacyKey);
    if (legacy) {
      const normalized = normalizeFn(legacy);
      if (normalized) {
        this._writeSaveList(listKey, [normalized]);
        this._removeStorageKey(legacyKey);
        return [normalized];
      }
      this._removeStorageKey(legacyKey);
    }
    return [];
  }

  _writeSaveList(listKey, items) {
    const trimmed = items
      .slice()
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
      .slice(0, MAX_SAVED_MATCHES);
    for (let cap = trimmed.length; cap >= 0; cap--) {
      try {
        localStorage.setItem(listKey, JSON.stringify(trimmed.slice(0, cap)));
        return;
      } catch {
        // Storage quota exceeded: try fewer entries
      }
    }
  }

  _upsertSaveListItem(listKey, legacyKey, normalizeFn, entry, matchKey = 'saveId') {
    const list = this._readSaveList(listKey, legacyKey, normalizeFn).filter(
      (item) => item[matchKey] !== entry[matchKey]
    );
    list.unshift(entry);
    this._writeSaveList(listKey, list);
  }

  _removeFromSaveList(listKey, legacyKey, normalizeFn, idValue, matchKey = 'saveId') {
    if (!idValue) {
      this._removeStorageKey(listKey);
      this._removeStorageKey(legacyKey);
      return;
    }
    const list = this._readSaveList(listKey, legacyKey, normalizeFn).filter(
      (item) => item[matchKey] !== idValue
    );
    this._writeSaveList(listKey, list);
  }

  _getOfflineSaves() {
    return this._readSaveList(LS_OFFLINE_SAVES, LS_OFFLINE_SAVE, (s) => {
      if (!s?.state?.playerOrder?.length || !s?.boardConfig?.tiles) return null;
      return {
        ...s,
        saveId: s.saveId || `off_${s.savedAt || Date.now()}`,
        playerCount: s.playerCount || s.state.playerOrder.length,
        savedAt: s.savedAt || 0,
      };
    });
  }

  _getHostSaves() {
    return this._readSaveList(LS_HOST_SAVES, LS_HOST_SAVE, (s) => {
      if (!s?.roomCode || !s?.state?.playerOrder?.length || !s?.boardConfig?.tiles) return null;
      return {
        ...s,
        saveId: s.roomCode,
        playerCount: s.playerCount || s.state.playerOrder.length,
        participants:
          Array.isArray(s.participants) && s.participants.length
            ? s.participants
            : s.state.playerOrder.map((pid) => s.state.players?.[pid]?.name || tColor(pid)),
        savedAt: s.savedAt || 0,
      };
    });
  }

  _getGuestSaves() {
    return this._readSaveList(LS_GUEST_SAVES, LS_GUEST_SAVE, (s) => {
      if (!s?.roomCode) return null;
      return {
        ...s,
        saveId: s.roomCode,
        playerCount: Number(s.playerCount) || 0,
        turnNumber: Number(s.turnNumber) || 0,
        participants:
          Array.isArray(s.participants) && s.participants.length
            ? s.participants
            : s.playerName
            ? [s.playerName]
            : [],
        savedAt: s.savedAt || 0,
      };
    });
  }

  _clearSavedOfflineSession(saveId = null) {
    this._removeFromSaveList(
      LS_OFFLINE_SAVES,
      LS_OFFLINE_SAVE,
      (s) => (s?.state?.playerOrder?.length && s?.boardConfig?.tiles ? { ...s, saveId: s.saveId || `off_${s.savedAt || 0}` } : null),
      saveId
    );
  }

  _clearSavedHostSession(roomCode = null) {
    this._removeFromSaveList(
      LS_HOST_SAVES,
      LS_HOST_SAVE,
      (s) => (s?.roomCode ? { ...s, saveId: s.roomCode } : null),
      roomCode,
      'roomCode'
    );
  }

  _clearSavedGuestSession(roomCode = null) {
    this._removeFromSaveList(
      LS_GUEST_SAVES,
      LS_GUEST_SAVE,
      (s) => (s?.roomCode ? { ...s, saveId: s.roomCode } : null),
      roomCode,
      'roomCode'
    );
  }

  _saveGuestSession() {
    if (!this.isOnline || this.isNetHost || !this.mpRoomCode || !this.localPlayerId) return;
    if (this.state?.phase === 'gameover') {
      this._clearSavedGuestSession(this.mpRoomCode);
      return;
    }
    const order = this.state?.playerOrder || [];
    const participants = order.map((pid) => this.state?.players?.[pid]?.name || tColor(pid));
    this._upsertSaveListItem(
      LS_GUEST_SAVES,
      LS_GUEST_SAVE,
      (s) => (s?.roomCode ? { ...s, saveId: s.roomCode } : null),
      {
        version: 2,
        saveId: this.mpRoomCode,
        roomCode: this.mpRoomCode,
        seatColorId: this.localPlayerId,
        playerName: this.state?.players?.[this.localPlayerId]?.name || this._mpGetSavedPlayerName(),
        clientId: this._getClientId(),
        playerCount: order.length,
        participants,
        turnNumber: this.state?.turnNumber || 1,
        modeKey: this.state?.modeKey || '3-4',
        savedAt: Date.now(),
      },
      'roomCode'
    );
  }

  _persistActiveSession() {
    if (!this.isGameActive || !this.state || this.isSandboxScenarioPreview) return;
    if (this.state.phase === 'gameover') {
      if (!this.isOnline) this._clearSavedOfflineSession(this._activeSaveId);
      else if (this.isNetHost) this._clearSavedHostSession(this.mpRoomCode);
      else this._clearSavedGuestSession(this.mpRoomCode);
      return;
    }

    const order = this.state.playerOrder || [];
    const participants = order.map((pid) => this.state.players?.[pid]?.name || tColor(pid));

    if (!this.isOnline) {
      const saveId =
        this._activeSaveId ||
        (this._activeSaveId = `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      this._upsertSaveListItem(
        LS_OFFLINE_SAVES,
        LS_OFFLINE_SAVE,
        (s) => (s?.state?.playerOrder?.length && s?.boardConfig?.tiles ? { ...s, saveId: s.saveId || `off_${s.savedAt || 0}` } : null),
        {
          version: 2,
          saveId,
          savedAt: Date.now(),
          modeKey: this.state.modeKey,
          playerCount: order.length,
          participants,
          boardConfig: serializeBoardConfig(this.app.boardConfig),
          state: serializeAuthoritativeState(this.state),
          setupDraft: structuredClone(this.setupDraft),
          turnFeedGroups: structuredClone(this.turnFeedGroups || []),
        },
        'saveId'
      );
      return;
    }

    if (this.isNetHost && this.mpRoomCode) {
      const seatClients = { ...this.mpSeatClients };
      for (const pid of order) {
        const p = this.state.players?.[pid];
        if (!p) continue;
        const prev = seatClients[pid] || {};
        const hObj = this.mpHumans.find((h) => h.colorId === pid);
        seatClients[pid] = {
          id: pid,
          name: p.name.replace(/ \(Bot\)$/, ''),
          isBot: prev.isBot !== undefined ? Boolean(prev.isBot) : Boolean(p.isBot),
          isHost: Boolean(prev.isHost || pid === this.localPlayerId),
          clientId: hObj?.clientId || prev.clientId || null,
        };
      }
      this.mpSeatClients = seatClients;
      this._upsertSaveListItem(
        LS_HOST_SAVES,
        LS_HOST_SAVE,
        (s) => (s?.roomCode ? { ...s, saveId: s.roomCode } : null),
        {
          version: 2,
          saveId: this.mpRoomCode,
          savedAt: Date.now(),
          roomCode: this.mpRoomCode,
          mpIsPublic: Boolean(this.mpIsPublic),
          localPlayerId: this.localPlayerId || 'rot',
          modeKey: this.state.modeKey,
          playerCount: order.length,
          participants,
          boardConfig: serializeBoardConfig(this.app.boardConfig),
          state: serializeAuthoritativeState(this.state),
          setupDraft: structuredClone(this.setupDraft),
          seatClients,
          turnFeedGroups: structuredClone(this.turnFeedGroups || []),
        },
        'roomCode'
      );
    }
  }

  _hydrateBoardFromState(boardConfigSnapshot, state) {
    if (!state) return;
    if (state.modeKey !== this.app.modeKey) {
      this.app.switchBoardMode(state.modeKey, true);
    } else {
      this.app.clearPlacedPieces(false);
    }
    const hydratedBoard = boardConfigSnapshot
      ? {
          ...boardConfigSnapshot,
          robberHexId: state.robberHexId ?? boardConfigSnapshot.robberHexId,
        }
      : this.app.boardConfig;

    this.app.shuffleIsland(false, {
      boardConfig: hydratedBoard,
      animateIntro: false,
      hideTokens: !state.tokensRevealed,
    });

    this._rebuildBoardPiecesFromState(state);
  }

  _rebuildBoardPiecesFromState(state) {
    if (!state) return;
    this.app.clearPlacedPieces(false);
    if (state.roads instanceof Map) {
      for (const [edgeId, road] of state.roads.entries()) {
        if (road?.playerId) {
          this.app.animatePlaceRoad(road.playerId, Number(edgeId), false);
        }
      }
    }
    if (state.settlements instanceof Map) {
      for (const [vertexId, st] of state.settlements.entries()) {
        if (!st?.playerId) continue;
        if (st.kind === 'city') {
          this.app.animateUpgradeCity(st.playerId, Number(vertexId), st.variant ?? 0, false);
        } else {
          this.app.animatePlaceSettlement(st.playerId, Number(vertexId), st.variant ?? 0, false);
        }
      }
    }
    if (state.robberHexId !== undefined && state.robberHexId !== null) {
      this.app.placeRobberAtHex?.(state.robberHexId, false);
    }
  }

  _renderHomeResumeSection() {
    const wrap = document.getElementById('setup-resume-wrap');
    const list = document.getElementById('setup-resume-list');
    const statusEl = document.getElementById('setup-resume-status');
    if (!wrap || !list) return;
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.classList.remove('is-error');
    }

    const hostSaves = this._getHostSaves();
    const hostCodes = new Set(hostSaves.map((s) => s.roomCode));
    const guestSaves = this._getGuestSaves().filter((g) => !hostCodes.has(g.roomCode));
    const offlineSaves = this._getOfflineSaves();

    const entries = [
      ...hostSaves.map((s) => ({
        kind: 'host',
        id: s.roomCode,
        savedAt: s.savedAt || 0,
        count: s.playerCount || s.state.playerOrder.length,
        turn: s.state.turnNumber || 1,
        participants: s.participants || [],
        title: t('homeResumeHost', { code: s.roomCode }),
        primary: true,
      })),
      ...guestSaves.map((s) => ({
        kind: 'guest',
        id: s.roomCode,
        savedAt: s.savedAt || 0,
        count: s.playerCount || 0,
        turn: s.turnNumber || 0,
        participants: s.participants || [],
        title: t('homeReconnectRoom', { code: s.roomCode }),
        primary: true,
      })),
      ...offlineSaves.map((s) => ({
        kind: 'offline',
        id: s.saveId,
        savedAt: s.savedAt || 0,
        count: s.playerCount || s.state.playerOrder.length,
        turn: s.state.turnNumber || 1,
        participants: [],
        title: t('homeResumeOffline'),
        primary: false,
      })),
    ].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

    if (entries.length === 0) {
      wrap.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    const makeTrashSvg = () =>
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

    const delTitle = this._escapeHtml(t('homeDeleteSaveTitle'));
    list.innerHTML = entries
      .map((entry, idx) => {
        const metaText =
          entry.count > 0 && entry.turn > 0
            ? t('homeResumeMetaCount', { count: entry.count, turn: entry.turn })
            : entry.count > 0
            ? t('homeResumePlayersCount', { count: entry.count })
            : '';
        const playersHtml =
          entry.kind !== 'offline' && entry.participants.length > 0
            ? `<span class="setup-resume-players">${entry.participants.map((n) => this._escapeHtml(n)).join(', ')}</span>`
            : '';
        const safeId = this._escapeHtml(entry.id);
        return `
          <div class="setup-resume-row">
            <button type="button" class="btn ${entry.primary ? 'btn-primary' : 'btn-ghost'} setup-resume-btn" data-resume-kind="${entry.kind}" data-resume-id="${safeId}">
              <span class="setup-resume-num">${idx + 1}.</span>
              <span class="setup-resume-body">
                <span class="setup-resume-main">${this._escapeHtml(entry.title)}</span>
                ${playersHtml}
              </span>
              ${metaText ? `<span class="setup-resume-meta">${this._escapeHtml(metaText)}</span>` : ''}
            </button>
            <button type="button" class="btn btn-ghost btn-compact setup-resume-del" data-del-kind="${entry.kind}" data-del-id="${safeId}" title="${delTitle}" aria-label="${delTitle}">
              ${makeTrashSvg()}
            </button>
          </div>
        `;
      })
      .join('');
    wrap.classList.remove('hidden');

    list.querySelectorAll('[data-resume-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const { resumeKind, resumeId } = btn.dataset;
        if (resumeKind === 'offline') this._resumeOfflineSave(resumeId);
        else if (resumeKind === 'host') this._mpResumeHostingSavedMatch(resumeId);
        else if (resumeKind === 'guest') this._mpReconnectSavedGuest(resumeId);
      });
    });
    list.querySelectorAll('[data-del-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const { delKind, delId } = btn.dataset;
        if (delKind === 'offline') this._clearSavedOfflineSession(delId);
        else if (delKind === 'host') this._clearSavedHostSession(delId);
        else if (delKind === 'guest') this._clearSavedGuestSession(delId);
        this._renderHomeResumeSection();
      });
    });
  }

  async _resumeOfflineSave(saveId = null) {
    const allSaves = this._getOfflineSaves();
    const saved = saveId ? allSaves.find((s) => s.saveId === saveId) : allSaves[0];
    if (!saved?.state || !saved?.boardConfig) {
      if (saveId) this._clearSavedOfflineSession(saveId);
      this._renderHomeResumeSection();
      return;
    }
    this._activeSaveId = saved.saveId;
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    this._mpLeaveRoom();
    this._cancelBot();
    this._stopTurnTimer();
    this._clearLiveTrade();
    this.closeSetupModal();
    this._hideAllModals();
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this.app.isSandboxMode = false;
    this.isSandboxScenarioPreview = false;
    this._isGameOverBoardView = false;
    this.app.cardStage?.setRevealAllDevs(false);
    this._matchSeq += 1;
    this._victoryShownMatchSeq = -1;
    this._turnActivePid = null;
    this._turnActiveStartMs = 0;

    if (saved.setupDraft) {
      this.setupDraft = { ...this.setupDraft, ...saved.setupDraft };
    }

    if (saved.modeKey !== this.app.modeKey) {
      this.app.switchBoardMode(saved.modeKey, true);
    }
    const modeData = this.app.getModeData();
    this.state = deserializeAuthoritativeState(saved.state, saved.boardConfig, modeData);
    this.turnFeedGroups = Array.isArray(saved.turnFeedGroups) ? saved.turnFeedGroups : [];
    this.isIntroAnimating = false;
    this.isGameActive = true;
    this.isRollingDice = false;
    this.isRevealingTokens = false;
    this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._clearUndoStack();

    this.app.cardStage?.clearAllVisuals();
    this._hydrateBoardFromState(saved.boardConfig, this.state);
    this.app.setGameModeActive(true);
    if (this.diceEngine) this.diceEngine.resetBoard([3, 4]);
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (!this.app.camMovedSinceReset) {
      this.app.resetCamera(true, this.app.camViewMode);
    }
    applyDOMTranslations();
    if (this.state.phase === 'discard') {
      this._processDiscardQueue();
    } else {
      this._maybeRunBotTurn(BOT_TIMING.TURN_START);
    }
  }

  async _mpEnterRecoveryLobby(saved, { reuseRoomCode = true, isImported = false, triggerBtnId = null, statusElId = 'setup-resume-status' } = {}) {
    if (!saved?.state || !saved?.boardConfig) return false;
    const statusEl = document.getElementById(statusElId);
    const btn = triggerBtnId ? document.getElementById(triggerBtnId) : null;
    const resumeBtns = Array.from(document.querySelectorAll('.setup-resume-btn'));
    if (btn) btn.disabled = true;
    resumeBtns.forEach((b) => {
      b.disabled = true;
    });
    if (statusEl) {
      statusEl.textContent = t('mpConnecting');
      statusEl.classList.remove('hidden', 'is-error');
    }
    try {
      if (this.isOnline || this.net) {
        this._mpLeaveRoom();
      }
      const n = this._ensureNet();
      const targetCode = reuseRoomCode && saved.roomCode ? saved.roomCode : n.generateRoomCode();
      const kind = await n.hostRoom(targetCode, { open: false });
      this.mpNetKind = kind;
      this.isOnline = true;
      this.isNetHost = true;
      this.mpRoomCode = targetCode;
      this.mpIsPublic = Boolean(saved.mpIsPublic);
      this.mpRecoverySave = saved;
      this.mpIsRecoveryLobby = true;
      this.mpIsImportedLobby = Boolean(isImported);
      this.mpPendingRecoveryPeers.clear();
      if (saved.setupDraft) {
        this.setupDraft = { ...this.setupDraft, ...saved.setupDraft };
      }
      this.mpCapacity = saved.state.playerOrder.length;
      const hostColor = saved.localPlayerId || saved.state.playerOrder[0] || 'rot';
      const hostClientId = this._getClientId();
      const seatClients = saved.seatClients || {};
      this.mpRecoverySeats = saved.state.playerOrder.map((pid) => {
        const p = saved.state.players?.[pid];
        const meta = seatClients[pid] || {};
        const isHost = Boolean(meta.isHost || pid === hostColor);
        const wasBot = meta.isBot !== undefined ? Boolean(meta.isBot) : Boolean(p?.isBot);
        const cleanName = (meta.name || p?.name || tColor(pid)).replace(/ \(Bot\)$/, '');
        return {
          id: pid,
          name: cleanName,
          wasBot,
          isHost,
          clientId: isHost ? hostClientId : isImported ? null : meta.clientId || null,
          peerId: isHost ? n.selfId : null,
        };
      });
      const hostSeat = this.mpRecoverySeats.find((s) => s.isHost) || this.mpRecoverySeats[0];
      this.mpHumans = [
        {
          peerId: n.selfId,
          clientId: hostClientId,
          name: hostSeat.name,
          colorId: hostSeat.id,
          isHost: true,
        },
      ];
      this.mpSeatClients = { ...seatClients };
      this.mpView = 'lobby';
      this.mpGuestInfo = null;
      if (statusEl) statusEl.textContent = '';
      document.getElementById('mp-import-panel')?.classList.add('hidden');
      this._renderSetupModal();
      this._mpBroadcastLobby();
      return true;
    } catch {
      if (statusEl) {
        statusEl.textContent = t('mpErrTimeout');
        statusEl.classList.remove('hidden');
        statusEl.classList.add('is-error');
      }
      return false;
    } finally {
      if (btn) btn.disabled = false;
      resumeBtns.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  async _mpResumeHostingSavedMatch(roomCode = null) {
    const allHosts = this._getHostSaves();
    const saved = roomCode ? allHosts.find((s) => s.roomCode === roomCode) : allHosts[0];
    if (!saved?.roomCode || !saved?.state || !saved?.boardConfig) {
      if (roomCode) this._clearSavedHostSession(roomCode);
      this._renderHomeResumeSection();
      return;
    }
    await this._mpEnterRecoveryLobby(saved, {
      reuseRoomCode: true,
      isImported: false,
      triggerBtnId: null,
      statusElId: 'setup-resume-status',
    });
  }

  async _mpImportAndHostFromBase64() {
    const inputEl = document.getElementById('input-mp-import');
    const stEl = document.getElementById('settings-import-status');
    const raw = inputEl?.value || '';
    let decoded = null;
    try {
      decoded = decodeSaveSnapshotBase64(raw);
    } catch {
      if (stEl) {
        stEl.textContent = t('mpImportErrInvalid');
        stEl.classList.remove('hidden');
        stEl.classList.add('is-error');
      }
      return;
    }
    const ok = await this._mpEnterRecoveryLobby(decoded, {
      reuseRoomCode: false,
      isImported: true,
      triggerBtnId: 'btn-mp-import-submit',
      statusElId: 'settings-import-status',
    });
    if (ok) {
      if (inputEl) inputEl.value = '';
      if (stEl) {
        stEl.textContent = '';
        stEl.classList.add('hidden');
        stEl.classList.remove('is-error');
      }
      this.closeSettingsModal();
      document.getElementById('modal-setup')?.classList.remove('hidden');
    }
  }

  async _exportCurrentMatchBase64() {
    if (!this.isGameActive || !this.state || (this.isOnline && !this.isNetHost)) return;
    const snap = encodeSaveSnapshotBase64({
      modeKey: this.state.modeKey,
      boardConfig: serializeBoardConfig(this.app.boardConfig),
      state: serializeAuthoritativeState(this.state),
      setupDraft: structuredClone(this.setupDraft),
      seatClients: structuredClone(this.mpSeatClients),
      turnFeedGroups: structuredClone(this.turnFeedGroups || []),
      localPlayerId: this.localPlayerId || this.state.playerOrder[0],
    });
    const txt = document.getElementById('txt-settings-export-save');
    if (txt) {
      txt.value = snap;
      txt.classList.remove('hidden');
      txt.focus();
      txt.select();
    }
    try {
      await navigator.clipboard?.writeText(snap);
      const btn = document.getElementById('btn-settings-export-save');
      if (btn) {
        btn.textContent = t('mpCopied');
        setTimeout(() => {
          btn.textContent = t('prefExportSaveBtn');
        }, 1600);
      }
    } catch {
      // textarea fallback already populated & selected
    }
  }

  async _mpStartRecoveredMatch() {
    const saved = this.mpRecoverySave;
    if (!saved?.state || !saved?.boardConfig) return;

    this.mpView = null;
    this.isOnline = true;
    this.isNetHost = true;
    this.mpPeerToColor.clear();
    this.mpColorToPeer.clear();

    if (saved.modeKey !== this.app.modeKey) {
      this.app.switchBoardMode(saved.modeKey, true);
    }
    const modeData = this.app.getModeData();
    this.state = deserializeAuthoritativeState(saved.state, saved.boardConfig, modeData);
    this.turnFeedGroups = Array.isArray(saved.turnFeedGroups) ? saved.turnFeedGroups : [];

    for (const s of this.mpRecoverySeats) {
      const p = this.state.players?.[s.id];
      if (!p) continue;
      if (s.isHost || (!s.wasBot && s.peerId)) {
        p.isBot = false;
        p.name = s.name;
        this.mpPeerToColor.set(s.peerId, s.id);
        this.mpColorToPeer.set(s.id, s.peerId);
      } else {
        p.isBot = true;
        if (!p.name.includes('Bot') && !s.wasBot) {
          p.name = `${s.name} (Bot)`;
        }
      }
      this.mpSeatClients[s.id] = {
        id: s.id,
        name: s.name,
        isBot: Boolean(s.wasBot),
        isHost: Boolean(s.isHost),
        clientId: s.clientId || null,
      };
    }

    const hostSeat = this.mpRecoverySeats.find((s) => s.isHost) || this.mpRecoverySeats[0];
    this.localPlayerId = hostSeat.id;
    for (const pendingPeerId of this.mpPendingRecoveryPeers.keys()) {
      this.net?.sendReject(pendingPeerId, 'started');
    }
    this.mpPendingRecoveryPeers.clear();
    this.mpIsRecoveryLobby = false;
    this.mpIsImportedLobby = false;
    this.mpRecoverySave = null;
    this.mpRecoverySeats = [];
    document.getElementById('mp-import-panel')?.classList.add('hidden');

    this._cancelBot();
    this._stopTurnTimer();
    this.closeSetupModal();
    this._hideAllModals();
    this.app.cardStage?.setLocalPlayerId(this.localPlayerId);
    this.app.cardStage?.clearAllVisuals();
    this.app.isSandboxMode = false;
    this.isSandboxScenarioPreview = false;
    this._isGameOverBoardView = false;
    this.app.cardStage?.setRevealAllDevs(false);
    this._matchSeq += 1;
    this._victoryShownMatchSeq = -1;
    this.isIntroAnimating = false;
    this.isGameActive = true;
    this.isRollingDice = false;
    this.isRevealingTokens = false;
    this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._submittedDiscardKey = null;
    this._clearUndoStack();

    this._mpSyncDirectory();
    this._hydrateBoardFromState(saved.boardConfig, this.state);
    this.app.setGameModeActive(true);
    if (this.diceEngine) this.diceEngine.resetBoard([3, 4]);
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (!this.app.camMovedSinceReset) {
      this.app.resetCamera(true, this.app.camViewMode);
    }
    applyDOMTranslations();

    const boardSnapshot = serializeBoardConfig(this.app.boardConfig);
    for (const h of this.mpHumans) {
      if (h.isHost || !h.peerId) continue;
      this.net.broadcastState(
        {
          kind: 'match_start',
          modeKey: this.state.modeKey,
          boardConfig: boardSnapshot,
          seatColorId: h.colorId,
          matchSeq: this._matchSeq,
          state: serializeGameStateForPlayer(this.state, h.colorId),
          turnFeedGroups: structuredClone(this.turnFeedGroups || []),
        },
        h.peerId
      );
    }

    if (this.state.phase === 'discard') {
      this._processDiscardQueue();
    } else {
      this._maybeRunBotTurn(BOT_TIMING.TURN_START);
    }
  }

  _mpMatchRecoverySeat(clientId, preferColorId, cleanName) {
    const waiting = this.mpRecoverySeats.filter((s) => !s.wasBot && !s.isHost && !s.peerId);
    if (waiting.length === 0) return null;
    if (clientId) {
      const byId = waiting.find((s) => s.clientId && s.clientId === clientId);
      if (byId) return byId;
    }
    if (preferColorId) {
      const byColor = waiting.find((s) => s.id === preferColorId);
      if (byColor) return byColor;
    }
    if (cleanName) {
      const byName = waiting.find((s) => s.name.toLowerCase() === cleanName.toLowerCase());
      if (byName) return byName;
    }
    return waiting[0];
  }

  _mpAttachMidGamePeerToSeat(peerId, seatColorId, recClientId, cleanName) {
    const p = this.state?.players?.[seatColorId];
    if (!p) return;
    p.isBot = false;
    p.name = cleanName || p.name.replace(/ \(Bot\)$/, '');
    const meta = this.mpSeatClients[seatColorId] || { id: seatColorId, isHost: false };
    meta.isBot = false;
    meta.name = p.name;
    if (recClientId) meta.clientId = recClientId;
    this.mpSeatClients[seatColorId] = meta;

    this.mpPendingDisconnects = this.mpPendingDisconnects.filter((d) => d.colorId !== seatColorId);
    if (this.mpPendingDisconnects.length === 0) {
      document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      this.net?.sendFX({ fx: 'disconnect_resume' });
    } else {
      const next = this.mpPendingDisconnects[0];
      const nHex = this.state?.players?.[next.colorId]?.hex || '#ff941a';
      this._renderMpDisconnectModal(false);
      this.net?.sendFX({ fx: 'disconnect_pause', colorId: next.colorId, name: next.name, hex: nHex });
    }

    const prevPeerId = this.mpColorToPeer.get(seatColorId);
    if (prevPeerId && prevPeerId !== peerId) this.mpPeerToColor.delete(prevPeerId);
    this.mpHumans = this.mpHumans.filter((h) => h.colorId !== seatColorId && h.peerId !== peerId);
    this.mpHumans.push({
      peerId,
      clientId: recClientId,
      name: p.name,
      colorId: seatColorId,
      isHost: false,
    });
    this.mpPeerToColor.set(peerId, seatColorId);
    this.mpColorToPeer.set(seatColorId, peerId);

    this.net.broadcastState(
      {
        kind: 'match_start',
        modeKey: this.state.modeKey,
        boardConfig: serializeBoardConfig(this.app.boardConfig),
        seatColorId,
        matchSeq: this._matchSeq,
        state: serializeGameStateForPlayer(this.state, seatColorId),
      },
      peerId
    );
    this._mpBroadcastGameState();
    this.renderAll();
    this._syncTurnTimer();
    if (this.state.phase === 'discard') {
      this._processDiscardQueue();
    } else {
      this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
    }
  }

  _mpMatchMidGameSeat(clientId, preferColorId, cleanName) {
    const order = this.state?.playerOrder || [];
    const pendingIds = new Set(this.mpPendingDisconnects.map((d) => d.colorId));
    const candidates = order.filter(
      (pid) =>
        pid !== this.localPlayerId &&
        !this.mpColorToPeer.has(pid) &&
        (this.state.players?.[pid]?.isBot || pendingIds.has(pid))
    );
    if (candidates.length === 0) return null;
    if (clientId) {
      const byClient = candidates.find((pid) => this.mpSeatClients?.[pid]?.clientId === clientId);
      if (byClient) return byClient;
    }
    if (preferColorId && candidates.includes(preferColorId)) {
      const meta = this.mpSeatClients?.[preferColorId];
      if (!meta || !meta.isBot || pendingIds.has(preferColorId)) return preferColorId;
    }
    if (cleanName) {
      const lower = cleanName.toLowerCase();
      const byName = candidates.find(
        (pid) => (this.mpSeatClients?.[pid]?.name || this.state.players[pid].name.replace(/ \(Bot\)$/, '')).toLowerCase() === lower
      );
      if (byName) return byName;
    }
    if (pendingIds.size === 1) {
      const only = candidates.find((pid) => pendingIds.has(pid));
      if (only) return only;
    }
    return null;
  }

  async _mpReconnectSavedGuest(roomCode = null) {
    const allGuests = this._getGuestSaves();
    const saved = roomCode ? allGuests.find((s) => s.roomCode === roomCode) : allGuests[0];
    if (!saved?.roomCode) {
      if (roomCode) this._clearSavedGuestSession(roomCode);
      this._renderHomeResumeSection();
      return;
    }
    await this._mpJoinByCode(saved.roomCode, saved);
  }

  _mpDeleteSavedGameForAll() {
    if (this.isSandboxHostLobbyPreview) {
      this._exitSandboxHostLobbyPreview();
      return;
    }
    if (!this.isNetHost || !this.mpIsRecoveryLobby) return;
    const code = this.mpRoomCode;
    this.net?.broadcastRoomDeleted(code);
    this._clearSavedHostSession(code);
    this._clearSavedGuestSession(code);
    this.mpIsRecoveryLobby = false;
    this.mpIsImportedLobby = false;
    this.mpRecoverySave = null;
    this.mpRecoverySeats = [];
    this.mpPendingRecoveryPeers.clear();
    setTimeout(() => {
      this._mpLeaveRoom();
      this.setupPlayTab = 'home';
      this._renderSetupModal();
    }, 180);
  }

  _startVictoryConfetti() {
    this._stopVictoryConfetti();
    const canvas = document.getElementById('victory-confetti-canvas');
    if (!canvas) return;
    canvas.classList.remove('hidden');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    const colors = ['#fbbf24', '#38bdf8', '#4ade80', '#f87171', '#f472b6', '#ffffff'];
    const particles = Array.from({ length: 130 }, () => ({
      x: Math.random() * w,
      y: -20 - Math.random() * h * 0.45,
      vx: (Math.random() - 0.5) * 3.2,
      vy: 2.6 + Math.random() * 4.2,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.16,
      pw: 7 + Math.random() * 6,
      ph: 4 + Math.random() * 4,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));

    const start = performance.now();
    const step = (now) => {
      const elapsed = now - start;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let alive = 0;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.04;
        p.rot += p.vr;
        if (p.y < h + 30) alive += 1;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = elapsed > 3200 ? Math.max(0, 1 - (elapsed - 3200) / 900) : 0.95;
        ctx.fillRect(-p.pw * 0.5, -p.ph * 0.5, p.pw, p.ph);
        ctx.restore();
      }
      if (alive > 0 && elapsed < 4200) {
        this._confettiAnimId = requestAnimationFrame(step);
      } else {
        this._stopVictoryConfetti();
      }
    };
    this._confettiAnimId = requestAnimationFrame(step);
  }

  _stopVictoryConfetti() {
    if (this._confettiAnimId) {
      cancelAnimationFrame(this._confettiAnimId);
      this._confettiAnimId = null;
    }
    document.getElementById('victory-confetti-canvas')?.classList.add('hidden');
  }

  _formatMatchDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  _setGameOverTab(tabKey = 'overview') {
    const tabs = ['overview', 'timeline', 'resources', 'dice', 'activity'];
    const valid = tabs.includes(tabKey) ? tabKey : 'overview';
    this._goActiveTab = valid;
    document.querySelectorAll('.go-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.goTab === valid);
    });
    tabs.forEach((k) => {
      document.getElementById(`go-panel-${k}`)?.classList.toggle('hidden', k !== valid);
    });
  }

  _renderGameOverTimelineChart(state, sorted, isSandboxPreview = false) {
    const legendEl = document.getElementById('gameover-vp-legend');
    const chartEl = document.getElementById('gameover-vp-chart');
    if (!chartEl) return;

    const history = Array.isArray(state?.stats?.vpHistory) ? state.stats.vpHistory : [];
    if (legendEl) {
      legendEl.innerHTML = sorted
        .map((pid, idx) => {
          const p = state.players[pid];
          const finalVp = isSandboxPreview
            ? history[history.length - 1]?.scores?.[pid] ?? (pid === state.winnerId ? 10 : Math.max(4, 9 - idx))
            : getPlayerScore(state, pid, true);
          return `
            <button type="button" class="go-vp-legend-item" data-vp-legend="${pid}">
              ${this._wcagDotHtml(pid, p.hex)}
              <span>${p.name}</span>
              <span class="go-vp-legend-val">${finalVp}</span>
            </button>
          `;
        })
        .join('');
    }

    if (history.length === 0) {
      chartEl.innerHTML = `<div class="go-vp-empty">${t('statTimelineEmpty')}</div>`;
      return;
    }

    const playerIds = state.playerOrder.slice();
    const targetVp = Math.max(3, Number(state.winVp) || 10);
    let maxScore = targetVp;
    for (const pt of history) {
      for (const pid of playerIds) {
        const s = Number(pt.scores?.[pid] ?? 0);
        if (s > maxScore) maxScore = s;
      }
    }
    const yMax = Math.max(targetVp, maxScore);

    const W = 680;
    const H = 246;
    const padL = 36;
    const padR = 22;
    const padT = 18;
    const padB = 36;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const pxPerVp = plotH / Math.max(1, yMax);

    const xForIdx = (i) => {
      if (history.length <= 1) return padL + plotW * 0.5;
      return padL + (i / (history.length - 1)) * plotW;
    };
    const baseYForVp = (vp) => padT + plotH - (Math.max(0, vp) / Math.max(1, yMax)) * plotH;

    // Anti-Überlagerung: Bei exakt gleichem VP-Wert im selben Zug werden die Linien leicht vertikal versetzt
    const seriesCoords = {};
    playerIds.forEach((pid) => {
      seriesCoords[pid] = [];
    });

    const maxSpanPx = Math.min(20, Math.max(9, pxPerVp * 0.58));
    history.forEach((pt, i) => {
      const x = xForIdx(i);
      const groups = new Map();
      for (const pid of playerIds) {
        const vp = Number(pt.scores?.[pid] ?? 0);
        if (!groups.has(vp)) groups.set(vp, []);
        groups.get(vp).push(pid);
      }
      for (const [vp, group] of groups.entries()) {
        const baseY = baseYForVp(vp);
        const k = group.length;
        const step = k > 1 ? Math.min(5, maxSpanPx / (k - 1)) : 0;
        group.forEach((pid, rank) => {
          const offsetY = k > 1 ? (rank - (k - 1) / 2) * step : 0;
          const clampedY = Math.max(padT - 6, Math.min(padT + plotH + 6, baseY + offsetY));
          seriesCoords[pid].push({ x, y: clampedY, vp, turn: pt.turn });
        });
      }
    });

    const yStep = yMax <= 12 ? 1 : 2;
    let gridSvg = '';
    for (let v = 0; v <= yMax; v += yStep) {
      const y = baseYForVp(v);
      const isTarget = v === targetVp;
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
          stroke="${isTarget ? 'rgba(245, 158, 11, 0.52)' : 'rgba(148, 163, 184, 0.14)'}"
          stroke-width="${isTarget ? '1.3' : '1'}"
          ${isTarget ? 'stroke-dasharray="5 4"' : ''} />
        <text class="${isTarget ? 'go-vp-target-label' : 'go-vp-axis-label'}" x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${v}</text>
      `;
    }
    if (targetVp % yStep !== 0) {
      const ty = baseYForVp(targetVp);
      gridSvg += `
        <line x1="${padL}" y1="${ty.toFixed(1)}" x2="${W - padR}" y2="${ty.toFixed(1)}"
          stroke="rgba(245, 158, 11, 0.55)" stroke-width="1.3" stroke-dasharray="5 4" />
        <text class="go-vp-target-label" x="${padL - 8}" y="${(ty + 3.5).toFixed(1)}" text-anchor="end">${targetVp}</text>
      `;
    }

    // X-Achse: Zugnummern 1 … N gleichmäßig beschriften
    const maxXTicks = Math.min(history.length, 8);
    const xTickIndices = new Set([0, history.length - 1]);
    if (history.length > 2) {
      for (let tIdx = 1; tIdx < maxXTicks - 1; tIdx++) {
        xTickIndices.add(Math.round((tIdx / (maxXTicks - 1)) * (history.length - 1)));
      }
    }
    let xAxisSvg = '';
    Array.from(xTickIndices)
      .sort((a, b) => a - b)
      .forEach((idx) => {
        const x = xForIdx(idx);
        const turnNum = history[idx].turn;
        xAxisSvg += `
          <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(148, 163, 184, 0.08)" stroke-width="1" />
          <text class="go-vp-axis-label" x="${x.toFixed(1)}" y="${H - 18}" text-anchor="middle">${turnNum}</text>
        `;
      });
    xAxisSvg += `<text class="go-vp-axis-label" x="${(padL + plotW * 0.5).toFixed(1)}" y="${H - 3}" text-anchor="middle" opacity="0.78">${t('statTimelineAxisTurns')}</text>`;

    // Sieger als letztes zeichnen, damit seine Linie bei Kreuzungen gut oben liegt
    const drawOrder = playerIds
      .slice()
      .sort((a, b) => (a === state.winnerId ? 1 : b === state.winnerId ? -1 : 0));

    const linesSvg = drawOrder
      .map((pid) => {
        const p = state.players[pid];
        const dispHex = getPlayerDisplayHex(pid, p.hex);
        const dash = getPlayerLineDash(pid);
        const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
        const pts = seriesCoords[pid] || [];
        const pointsAttr = pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
        const lastPt = pts[pts.length - 1];
        const isWinner = pid === state.winnerId;
        const singleDots =
          pts.length === 1 && lastPt
            ? `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="5" fill="${dispHex}" stroke="rgba(10,16,26,0.9)" stroke-width="1.5" />`
            : '';
        return `
          <g class="go-vp-line-group" data-vp-pid="${pid}">
            ${
              pts.length > 1
                ? `<polyline points="${pointsAttr}" fill="none" stroke="rgba(10, 16, 26, 0.85)" stroke-width="5.2" stroke-linejoin="round" stroke-linecap="round"${dashAttr} />
                   <polyline points="${pointsAttr}" fill="none" stroke="${dispHex}" stroke-width="${isWinner ? '3.1' : '2.6'}" stroke-linejoin="round" stroke-linecap="round"${dashAttr} />`
                : singleDots
            }
            ${
              lastPt
                ? `<circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="${isWinner ? '5.2' : '4'}" fill="${dispHex}" stroke="${isWinner ? '#fbbf24' : 'rgba(10,16,26,0.92)'}" stroke-width="${isWinner ? '2' : '1.4'}" />`
                : ''
            }
          </g>
        `;
      })
      .join('');

    chartEl.innerHTML = `
      <svg class="go-vp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${t('statTabTimeline')}">
        ${gridSvg}
        ${xAxisSvg}
        <line id="go-vp-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="rgba(248, 250, 252, 0.36)" stroke-width="1.2" stroke-dasharray="3 3" visibility="hidden" />
        ${linesSvg}
        <rect id="go-vp-hit" x="${padL}" y="${padT - 8}" width="${plotW}" height="${plotH + 16}" fill="transparent" />
      </svg>
      <div id="go-vp-tooltip" class="go-vp-tooltip hidden"></div>
    `;

    // Interaktive Legende (Fokus auf einen Spieler)
    let focusedPid = null;
    const applyFocus = () => {
      legendEl?.querySelectorAll('[data-vp-legend]').forEach((btn) => {
        const pid = btn.dataset.vpLegend;
        btn.classList.toggle('is-active', focusedPid === pid);
        btn.classList.toggle('is-dimmed', Boolean(focusedPid && focusedPid !== pid));
      });
      chartEl.querySelectorAll('.go-vp-line-group').forEach((grp) => {
        const pid = grp.dataset.vpPid;
        grp.classList.toggle('is-dimmed', Boolean(focusedPid && focusedPid !== pid));
      });
    };
    legendEl?.querySelectorAll('[data-vp-legend]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.vpLegend;
        focusedPid = focusedPid === pid ? null : pid;
        applyFocus();
      });
    });

    // Hover-Tooltip pro Zug
    const svg = chartEl.querySelector('.go-vp-svg');
    const hit = chartEl.querySelector('#go-vp-hit');
    const crosshair = chartEl.querySelector('#go-vp-crosshair');
    const tooltip = chartEl.querySelector('#go-vp-tooltip');
    if (svg && hit && crosshair && tooltip) {
      const updateTip = (clientX) => {
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        const svgX = ((clientX - rect.left) / rect.width) * W;
        const frac = history.length <= 1 ? 0 : Math.max(0, Math.min(1, (svgX - padL) / plotW));
        const idx = Math.round(frac * (history.length - 1));
        const pt = history[idx];
        if (!pt) return;
        const cx = xForIdx(idx);
        crosshair.setAttribute('x1', cx.toFixed(1));
        crosshair.setAttribute('x2', cx.toFixed(1));
        crosshair.setAttribute('visibility', 'visible');

        const rows = sorted
          .slice()
          .sort((a, b) => Number(pt.scores?.[b] ?? 0) - Number(pt.scores?.[a] ?? 0))
          .map((pid) => {
            const p = state.players[pid];
            return `
              <div class="go-vp-tip-row">
                <span class="go-vp-tip-name">${this._wcagDotHtml(pid, p.hex)}${p.name}</span>
                <strong>${Number(pt.scores?.[pid] ?? 0)}</strong>
              </div>
            `;
          })
          .join('');
        tooltip.innerHTML = `<div class="go-vp-tip-title">${t('statTimelineTurn', { n: pt.turn })}</div>${rows}`;
        tooltip.classList.remove('hidden');

        // Legende läuft mit der vertikalen Linie mit (CSS-zoom-korrigiert für UI-Skalierung)
        const chartRect = chartEl.getBoundingClientRect();
        const zoomX = chartEl.clientWidth && chartRect.width ? chartEl.clientWidth / chartRect.width : 1;
        const zoomY = chartEl.clientHeight && chartRect.height ? chartEl.clientHeight / chartRect.height : 1;
        const chartWLocal = chartEl.clientWidth || chartRect.width;
        const lineXLocal = (rect.left - chartRect.left + (cx / W) * rect.width) * zoomX;
        const tipW = tooltip.offsetWidth || 136;
        const tipGap = 10;
        const onLeftHalf = cx <= padL + plotW * 0.5;
        let tipLeft = onLeftHalf ? lineXLocal + tipGap : lineXLocal - tipW - tipGap;
        if (tipLeft + tipW > chartWLocal - 6) {
          tipLeft = lineXLocal - tipW - tipGap;
        } else if (tipLeft < 6) {
          tipLeft = lineXLocal + tipGap;
        }
        tipLeft = Math.max(6, Math.min(Math.max(6, chartWLocal - tipW - 6), tipLeft));
        const tipTop = Math.max(6, (rect.top - chartRect.top + (padT / H) * rect.height) * zoomY);
        tooltip.style.left = `${Math.round(tipLeft)}px`;
        tooltip.style.top = `${Math.round(tipTop)}px`;
      };
      hit.addEventListener('pointermove', (e) => updateTip(e.clientX));
      hit.addEventListener('pointerenter', (e) => updateTip(e.clientX));
      svg.addEventListener('pointerleave', () => {
        crosshair.setAttribute('visibility', 'hidden');
        tooltip.classList.add('hidden');
      });
    }
  }

  _showGameOverModal(isSandboxPreview = false) {
    if (!isSandboxPreview && this._victoryShownMatchSeq === this._matchSeq) return;
    this._victoryShownMatchSeq = this._matchSeq;
    this._isGameOverBoardView = false;
    this.app.cardStage?.setRevealAllDevs(true);
    if (this.state) {
      this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
    }

    this._cancelBot();
    this._stopTurnTimer();
    this._clearFeedHoverHighlight();
    this._clearLiveTrade();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this._hideAllModals();
    const state = this.state;
    const winner = state.players[state.winnerId];
    if (!isSandboxPreview) {
      this._onGameOverBotEmotes(state.winnerId);
    }
    const isSelfWin = isSandboxPreview
      ? state.winnerId === (this.localPlayerId || 'rot')
      : !winner?.isBot && (!this.isOnline || winner?.id === this.localPlayerId);

    const getFinalSandboxVp = (pid, idx) =>
      state.stats?.vpHistory?.[state.stats.vpHistory.length - 1]?.scores?.[pid] ??
      (pid === state.winnerId ? 10 : Math.max(4, 9 - idx));

    const sorted = state.playerOrder
      .slice()
      .sort((a, b) => {
        if (a === state.winnerId) return -1;
        if (b === state.winnerId) return 1;
        if (isSandboxPreview) return getFinalSandboxVp(b, 0) - getFinalSandboxVp(a, 0);
        return getPlayerScore(state, b, true) - getPlayerScore(state, a, true);
      });

    let viewerId = null;
    if (isSandboxPreview) {
      viewerId = this.localPlayerId || 'rot';
    } else if (this.isOnline) {
      viewerId = this.localPlayerId;
    } else {
      const humans = state.playerOrder.filter((pid) => state.players[pid] && !state.players[pid].isBot);
      if (humans.length === 1) viewerId = humans[0];
    }

    let viewerPlaceText = '';
    if (!isSelfWin && viewerId && state.players[viewerId] && viewerId !== state.winnerId) {
      let rank = sorted.indexOf(viewerId) + 1;
      if (!isSandboxPreview) {
        const viewerVp = getPlayerScore(state, viewerId, true);
        let ahead = 1;
        for (const pid of sorted) {
          if (pid === state.winnerId || pid === viewerId) continue;
          if (getPlayerScore(state, pid, true) > viewerVp) ahead += 1;
        }
        rank = ahead + 1;
      }
      if (rank >= 2) {
        viewerPlaceText = t('winYourPlace', { place: tOrdinal(rank) });
      }
    }

    const introEl = document.getElementById('victory-intro-overlay');
    document.getElementById('victory-hero-badge')?.classList.toggle('hidden', !isSelfWin);
    document.getElementById('gameover-win-badge')?.classList.toggle('hidden', !isSelfWin);
    const heroTitleEl = document.getElementById('victory-hero-title');
    const winHex = getPlayerDisplayHex(state.winnerId, winner.hex);
    if (heroTitleEl) {
      const label = isSelfWin ? t('winYouWon') : t('winOtherWon', { name: winner.name });
      heroTitleEl.innerHTML = `${wcagSwatchHtml(state.winnerId, winHex, 'victory-hero-dot', `box-shadow:0 0 14px ${winHex}`)}<span>${label}</span>`;
    }
    const heroPlaceEl = document.getElementById('victory-hero-place');
    if (heroPlaceEl) {
      heroPlaceEl.textContent = viewerPlaceText;
      heroPlaceEl.classList.toggle('hidden', !viewerPlaceText);
    }

    const durationSec = state.stats?.startedAtMs
      ? ((state.stats.endedAtMs || Date.now()) - state.stats.startedAtMs) / 1000
      : 0;
    const goTitleEl = document.getElementById('gameover-winner-title');
    if (goTitleEl) {
      const winLabel = isSelfWin ? t('winYouWon') : t('winOtherWon', { name: winner.name });
      goTitleEl.innerHTML = `${wcagSwatchHtml(state.winnerId, winHex, 'gameover-winner-dot', `box-shadow:0 0 10px ${winHex}`)}<span>${winLabel}</span>`;
    }
    const goPlaceEl = document.getElementById('gameover-player-place');
    if (goPlaceEl) {
      goPlaceEl.textContent = viewerPlaceText;
      goPlaceEl.classList.toggle('hidden', !viewerPlaceText);
    }
    document.getElementById('gameover-subtitle').textContent = t('winSubtitle', {
      turn: state.turnNumber,
      time: this._formatMatchDuration(durationSec),
    });

    const standings = document.getElementById('gameover-standings');

    const calcResEconomy = (st) => {
      const dice = st.diceGained ?? st.resourcesGained ?? 0;
      const robIn = st.robberGained || 0;
      const devIn = st.devResGained || 0;
      const trIn = st.tradeGained || 0;
      const trOut = st.tradeGiven || 0;
      const lost = (st.lostToSeven || 0) + (st.robberLost || 0) + (st.monoLost || 0);
      const net = dice + robIn + devIn + trIn - (lost + trOut);
      return { dice, robIn, devIn, trNet: trIn - trOut, lost, net };
    };

    const selfPid =
      this.localPlayerId ||
      state.playerOrder.find((id) => !state.players[id]?.isBot) ||
      state.playerOrder[0];

    // Tab 1: Overview
    const ovHead = `
      <div class="go-stat-head is-6col">
        <span>${t('statColPlayer')}</span>
        <span>VP</span>
        <span>${t('statColNetScore')}</span>
        <span>${t('statColDev')}</span>
        <span>${t('statColLost7')}</span>
        <span>${t('statColAvgTurn')}</span>
      </div>
    `;
    const ovRows = sorted
      .map((pid, idx) => {
        const p = state.players[pid];
        const vp = isSandboxPreview ? getFinalSandboxVp(pid, idx) : getPlayerScore(state, pid, true);
        const st = state.stats?.perPlayer?.[pid] || {};
        const eco = calcResEconomy(st);
        const avgSec = st.turnCount > 0 ? `${(st.totalTurnMs / st.turnCount / 1000).toFixed(1)}s` : '—';
        const isSelfRow = pid === selfPid;
        return `
          <div class="go-stat-row is-6col${isSelfRow ? ' is-winner' : ''}">
            <span class="go-stat-player">
              ${this._wcagDotHtml(pid, p.hex)}
              <strong>${p.name}</strong>
            </span>
            <span class="go-stat-vp">${vp}</span>
            <span class="go-stat-num">${eco.net < 0 ? `-${Math.abs(eco.net)}` : eco.net}</span>
            <span class="go-stat-num">${st.devCardsBought || 0}</span>
            <span class="go-stat-num">${st.lostToSeven || 0}</span>
            <span class="go-stat-num">${avgSec}</span>
          </div>
        `;
      })
      .join('');
    standings.innerHTML = ovHead + ovRows;

    // Tab 2: Resources (Colonist Resource Score Breakdown + Produced by Type)
    this._goSelectedResPid = selfPid;
    const renderResTab = () => {
      const resTableEl = document.getElementById('gameover-resources-table');
      if (resTableEl) {
        const rHead = `
          <div class="go-stat-head is-7col">
            <span>${t('statColPlayer')}</span>
            <span>${t('statColDiceRes')}</span>
            <span>${t('statColRobPlus')}</span>
            <span>${t('statColDevRes')}</span>
            <span>${t('statColTradeNet')}</span>
            <span>${t('statColLost')}</span>
            <span>${t('statColNetScore')}</span>
          </div>
        `;
        const rRows = sorted
          .map((pid) => {
            const p = state.players[pid];
            const st = state.stats?.perPlayer?.[pid] || {};
            const eco = calcResEconomy(st);
            const isSelected = this._goSelectedResPid === pid;
            return `
              <div class="go-stat-row is-7col is-selectable${isSelected ? ' is-selected' : ''}" data-go-res-pid="${pid}" role="button" tabindex="0">
                <span class="go-stat-player">
                  ${this._wcagDotHtml(pid, p.hex)}
                  <strong>${p.name}</strong>
                </span>
                <span class="go-stat-num">${eco.dice}</span>
                <span class="go-stat-num">${eco.robIn}</span>
                <span class="go-stat-num">${eco.devIn}</span>
                <span class="go-stat-num">${eco.trNet < 0 ? `-${Math.abs(eco.trNet)}` : eco.trNet}</span>
                <span class="go-stat-num">${eco.lost > 0 ? `-${eco.lost}` : '0'}</span>
                <span class="go-stat-num">${eco.net < 0 ? `-${Math.abs(eco.net)}` : eco.net}</span>
              </div>
            `;
          })
          .join('');
        resTableEl.innerHTML = rHead + rRows;
        resTableEl.querySelectorAll('[data-go-res-pid]').forEach((row) => {
          const selectRow = () => {
            const pid = row.dataset.goResPid;
            if (!pid || this._goSelectedResPid === pid) return;
            this._goSelectedResPid = pid;
            renderResTab();
          };
          row.addEventListener('click', selectRow);
          row.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectRow();
            }
          });
        });
      }
      const resBreakdownEl = document.getElementById('gameover-res-breakdown');
      if (resBreakdownEl) {
        const totals = emptyHand();
        const targetPids =
          this._goSelectedResPid && state.players[this._goSelectedResPid]
            ? [this._goSelectedResPid]
            : state.playerOrder;
        for (const pid of targetPids) {
          const byRes = state.stats?.perPlayer?.[pid]?.byRes;
          if (!byRes) continue;
          for (const r of RESOURCES) totals[r] += byRes[r] || 0;
        }
        resBreakdownEl.innerHTML = RESOURCES.map((r) => {
          const label = tRes(r).label;
          return `
            <div class="go-res-chip">
              <span class="go-res-chip-lbl">${label}</span>
              <span class="go-res-chip-val">${totals[r]}</span>
            </div>
          `;
        }).join('');
      }
    };
    renderResTab();

    // Tab 3: Dice Distribution
    const counts = state.stats?.diceCounts || {};
    const diceSumEl = document.getElementById('gameover-dice-summary');
    if (diceSumEl) {
      diceSumEl.classList.add('hidden');
      diceSumEl.innerHTML = '';
    }
    const chartEl = document.getElementById('gameover-dice-chart');
    if (chartEl) {
      const maxVal = Math.max(1, ...Object.values(counts).map((v) => Number(v) || 0));
      let colsHtml = '';
      for (let s = 2; s <= 12; s++) {
        const val = Number(counts[s]) || 0;
        const pct = Math.round((val / maxVal) * 100);
        colsHtml += `
          <div class="go-dice-col${s === 7 ? ' is-seven' : ''}">
            <span class="go-dice-cnt">${val}x</span>
            <div class="go-dice-bar-wrap">
              <div class="go-dice-bar" style="height:${Math.max(4, pct)}%"></div>
            </div>
            <span class="go-dice-num">${s}</span>
          </div>
        `;
      }
      chartEl.innerHTML = colsHtml;
    }

    // Tab 4: Activity & Builds
    const actTableEl = document.getElementById('gameover-activity-table');
    if (actTableEl) {
      const aHead = `
        <div class="go-stat-head is-7col">
          <span>${t('statColPlayer')}</span>
          <span>${t('statColSettle')}</span>
          <span>${t('statColCity')}</span>
          <span>${t('statColRoad')}</span>
          <span>${t('statColKnights')}</span>
          <span>${t('statColProgress')}</span>
          <span>${t('statColTrades')}</span>
        </div>
      `;
      const aRows = sorted
        .map((pid) => {
          const p = state.players[pid];
          const st = state.stats?.perPlayer?.[pid] || {};
          const isSelfRow = pid === selfPid;
          const trades = (st.playerTradesCount || 0) + (st.bankTradesCount || 0);
          return `
            <div class="go-stat-row is-7col${isSelfRow ? ' is-winner' : ''}">
              <span class="go-stat-player">
                ${this._wcagDotHtml(pid, p.hex)}
                <strong>${p.name}</strong>
              </span>
              <span class="go-stat-num">${st.settlementsBuilt || 0}</span>
              <span class="go-stat-num">${st.citiesBuilt || 0}</span>
              <span class="go-stat-num">${st.roadsBuilt || 0}</span>
              <span class="go-stat-num">${p.knightsPlayed || 0}</span>
              <span class="go-stat-num">${st.progressPlayed || 0}</span>
              <span class="go-stat-num">${trades}</span>
            </div>
          `;
        })
        .join('');
      actTableEl.innerHTML = aHead + aRows;
    }

    this._renderGameOverTimelineChart(state, sorted, isSandboxPreview);

    this._setGameOverTab('overview');

    const goBoardBtn = document.getElementById('btn-gameover-board');
    if (goBoardBtn) {
      goBoardBtn.textContent = t('winViewBoard');
    }
    document.getElementById('btn-gameover-lobby')?.classList.toggle('hidden', isSandboxPreview || !(this.isOnline && this.isNetHost));
    const goRematchBtn = document.getElementById('btn-gameover-rematch');
    if (goRematchBtn) {
      goRematchBtn.textContent = t('winPlayAgain');
      goRematchBtn.classList.toggle('hidden', isSandboxPreview || this.isOnline);
    }
    const goSetupBtn = document.getElementById('btn-gameover-setup');
    if (goSetupBtn) {
      goSetupBtn.textContent = isSandboxPreview
        ? t('winCloseBtn')
        : this.isOnline
        ? t('mpLeaveMatch')
        : t('winLeaveGame');
      goSetupBtn.dataset.sbClose = isSandboxPreview ? '1' : '0';
    }
    this._syncQuitButtonUI();

    if (isSelfWin) {
      this._startVictoryConfetti();
      playVictorySound(true);
    } else {
      playVictorySound(false);
    }

    const revealStatsModal = () => {
      introEl?.classList.add('hidden');
      document.getElementById('modal-gameover')?.classList.remove('hidden');
    };

    if (introEl) {
      introEl.classList.remove('hidden');
      const timer = this._scheduleBgTimeout(revealStatsModal, isSelfWin ? 2200 : 1850);
      introEl.onclick = () => {
        this._clearBgTimeout(timer);
        revealStatsModal();
      };
    } else {
      revealStatsModal();
    }
  }

  _hideAllModals() {
    ['modal-discard', 'modal-steal', 'modal-mp-disconnect', 'modal-trade', 'trade-proposal-popup', 'undo-proposal-popup', 'modal-dev', 'modal-dev-pick', 'modal-gameover'].forEach((id) => {
      document.getElementById(id)?.classList.add('hidden');
    });
    this.app.cardStage?.setDiscardSelection(emptyHand(), false);
  }

  // --- UI Event Bindings ----------------------------------------------------

  _bindUI() {
    document.getElementById('btn-home-bots')?.addEventListener('click', () => {
      if (this.mpView === 'lobby') return;
      this.setupPlayTab = 'solo';
      this._renderSetupModal();
    });
    document.getElementById('btn-home-online')?.addEventListener('click', () => {
      if (this.mpView === 'lobby') return;
      this.setupPlayTab = 'online';
      this._mpSetHubStatus('');
      this._renderSetupModal();
    });
    document.getElementById('btn-setup-back')?.addEventListener('click', () => {
      if (this.mpView === 'lobby') return;
      this.setupPlayTab = 'home';
      this._mpSetHubStatus('');
      this._renderSetupModal();
    });
    document.querySelectorAll('.go-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._setGameOverTab(btn.dataset.goTab));
    });

    document.getElementById('mp-player-name')?.addEventListener('input', (e) => {
      this.userPrefs.playerName = e.target.value;
      this._saveUserPrefs();
    });
    document.getElementById('btn-mp-disc-bot')?.addEventListener('click', () => this._resolveMpDisconnectAsBots());
    document.getElementById('btn-mp-disc-wait')?.addEventListener('click', () => this._mpPauseToRecoveryLobby());
    document.getElementById('modal-mp-disconnect')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-mp-disconnect' && this.isSandboxDisconnectPreview) {
        this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;
        this.mpPendingDisconnects = [];
        document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      }
    });
    document.getElementById('btn-mp-create')?.addEventListener('click', () => this._mpCreateRoom());
    document.getElementById('btn-mp-random')?.addEventListener('click', () => this._mpJoinRandom());
    document.getElementById('btn-mp-code-toggle')?.addEventListener('click', () => {
      const panel = document.getElementById('mp-code-panel');
      if (!panel) return;
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) {
        document.getElementById('input-mp-join-code')?.focus();
      }
    });
    document.getElementById('btn-settings-import-toggle')?.addEventListener('click', () => {
      const panel = document.getElementById('mp-import-panel');
      if (!panel) return;
      panel.classList.toggle('hidden');
      const stEl = document.getElementById('settings-import-status');
      if (stEl) {
        stEl.textContent = '';
        stEl.classList.add('hidden');
        stEl.classList.remove('is-error');
      }
      if (!panel.classList.contains('hidden')) {
        document.getElementById('input-mp-import')?.focus();
      }
    });
    document.getElementById('btn-mp-import-cancel')?.addEventListener('click', () => {
      document.getElementById('mp-import-panel')?.classList.add('hidden');
    });
    document.getElementById('btn-mp-import-submit')?.addEventListener('click', () => this._mpImportAndHostFromBase64());
    document.getElementById('btn-settings-export-save')?.addEventListener('click', () => this._exportCurrentMatchBase64());
    document.getElementById('btn-mp-join')?.addEventListener('click', () => this._mpJoinByCode());
    document.getElementById('input-mp-join-code')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._mpJoinByCode();
      }
    });
    const handleLobbyCodeCopy = async () => {
      if (!(await this._copyRoomCodeToClipboard())) return;
      const btn = document.getElementById('btn-mp-copy-code');
      if (btn) {
        btn.textContent = t('mpCopied');
        clearTimeout(this._lobbyCopyTimer);
        this._lobbyCopyTimer = setTimeout(() => {
          btn.textContent = t('mpCopy');
        }, 1600);
      }
    };
    document.getElementById('btn-mp-copy-code')?.addEventListener('click', handleLobbyCodeCopy);
    document.getElementById('mp-lobby-code')?.addEventListener('click', handleLobbyCodeCopy);
    document.getElementById('mp-lobby-code')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleLobbyCodeCopy();
      }
    });
    document.getElementById('tf-room-head')?.addEventListener('click', async () => {
      if (!(await this._copyRoomCodeToClipboard())) return;
      this._roomCopiedUntil = performance.now() + 1600;
      this._renderTurnFeed();
      clearTimeout(this._roomCopiedTimer);
      this._roomCopiedTimer = setTimeout(() => {
        this._roomCopiedUntil = 0;
        this._renderTurnFeed();
      }, 1600);
    });
    document.querySelectorAll('.mp-vis-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView !== 'lobby' || !this.isNetHost) return;
        this.mpIsPublic = btn.dataset.vis === 'public';
        this._renderSetupModal();
        this._mpBroadcastLobby();
      });
    });
    document.getElementById('btn-mp-leave')?.addEventListener('click', () => {
      if (this.isSandboxHostLobbyPreview || this.isSandboxGuestLobbyPreview) {
        this._exitSandboxHostLobbyPreview();
        return;
      }
      this._mpLeaveRoom();
      this.setupPlayTab = 'online';
      this._renderSetupModal();
    });
    document.getElementById('btn-mp-delete-all')?.addEventListener('click', () => this._mpDeleteSavedGameForAll());
    document.getElementById('btn-mp-start')?.addEventListener('click', () => this._mpHostStartMatch());
    document.getElementById('btn-gameover-lobby')?.addEventListener('click', () => this._mpReturnToLobby());

    document.querySelectorAll('.setup-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView === 'lobby' && !this.isNetHost) return;
        const nextMode = btn.dataset.setupMode === '5-6' ? '5-6' : '3-4';
        if (this.setupDraft.modeKey === nextMode) return;
        this.setupDraft.modeKey = nextMode;
        if (this.mpView === 'lobby') {
          const desired = nextMode === '5-6'
            ? (this.setupDraft.allowSmallGroupOnBigBoard ? this.mpCapacity : Math.max(5, this.mpHumans.length))
            : 4;
          this.mpCapacity = this._mpClampCapacity(nextMode, desired);
        } else {
          this._ensureSlotsMatchMode();
        }
        this.app.switchBoardMode(nextMode, false, { animateTransition: true });
        this._renderSetupModal();
        if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
      });
    });

    document.querySelectorAll('.setup-terrain-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView === 'lobby' && !this.isNetHost) return;
        this.setupDraft.balancedTerrain = btn.dataset.balanced === 'true';
        this.app.avoidAdjacentSameResource = this.setupDraft.balancedTerrain;
        this.app.shuffleIsland(true, {
          avoidAdjacentSameResource: this.setupDraft.balancedTerrain,
          avoidAdjacentExtremeTokens: this.setupDraft.balancedNumbers,
        });
        this._renderSetupModal();
        if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
      });
    });

    document.querySelectorAll('.setup-numbers-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView === 'lobby' && !this.isNetHost) return;
        this.setupDraft.balancedNumbers = btn.dataset.balanced === 'true';
        this.app.avoidAdjacentExtremeTokens = this.setupDraft.balancedNumbers;
        this.app.shuffleIsland(true, {
          avoidAdjacentSameResource: this.setupDraft.balancedTerrain,
          avoidAdjacentExtremeTokens: this.setupDraft.balancedNumbers,
        });
        this._renderSetupModal();
        if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
      });
    });

    const onRuleToggleChanged = () => {
      this._syncAdvRulesUI();
      this._renderRuleProfilesBar();
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    };

    document.getElementById('btn-toggle-adv-rules')?.addEventListener('click', () => {
      this._advRulesExpanded = !this._advRulesExpanded;
      this._syncAdvRulesUI();
    });

    document.getElementById('btn-profiles-edit')?.addEventListener('click', () => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this._profilesEditMode = !this._profilesEditMode;
      if (this._profilesEditMode) this._profilesSaveOpen = false;
      this._renderRuleProfilesBar();
    });

    document.getElementById('setup-profile-save-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      const inp = document.getElementById('inp-profile-name');
      const name = (inp?.value || '').trim().slice(0, 28);
      if (!name) {
        inp?.focus();
        return;
      }
      this._createCustomRuleProfile(name);
      if (inp) inp.value = '';
      this._profilesSaveOpen = false;
      this._renderRuleProfilesBar();
    });

    document.getElementById('btn-profile-save-cancel')?.addEventListener('click', () => {
      this._profilesSaveOpen = false;
      const inp = document.getElementById('inp-profile-name');
      if (inp) inp.value = '';
      this._renderRuleProfilesBar();
    });

    document.getElementById('chk-hide-tokens').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.hideTokensInFounding = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-friendly-robber').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.friendlyRobber = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-knight-after-seven').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.allowKnightAfterSeven = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-hide-bank').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.hideBankCounts = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-sbp').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.useSpecialBuildPhase = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-road-through-settlements').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.allowRoadThroughSettlements = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-no-split-longest-road').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.noSplitLongestRoad = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-remove-played-progress')?.addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.removePlayedProgressCards = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-bank-shortage-single')?.addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.bankShortageSinglePlayerPayout = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-strict-trade-before-build')?.addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.strictTradeBeforeBuild = e.target.checked;
      onRuleToggleChanged();
    });

    document.getElementById('chk-small-group-big-board')?.addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.allowSmallGroupOnBigBoard = e.target.checked;
      if (!this.setupDraft.allowSmallGroupOnBigBoard && this.setupDraft.modeKey === '5-6') {
        if (this.mpView === 'lobby') {
          this.mpCapacity = this._mpClampCapacity('5-6', this.mpCapacity);
        } else {
          this._ensureSlotsMatchMode();
        }
      }
      this._renderSetupModal();
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('chk-full-turn-history').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.fullTurnHistory = e.target.checked;
      onRuleToggleChanged();
    });

    // Personal In-Game Settings Modal & Fullscreen / Overview Toggle
    document.getElementById('btn-overview-mode')?.addEventListener('click', () => {
      this.app.toggleOverviewMode?.();
      this._syncOverviewBtn();
    });
    this._syncOverviewBtn();

    const feedPanel = document.getElementById('turn-feed-panel');
    if (feedPanel) {
      feedPanel.addEventListener('pointerover', (e) => {
        const row = e.target.closest?.('.tf-item-line.is-hoverable');
        if (!row) {
          this._clearFeedHoverHighlight();
          return;
        }
        const kind = row.dataset.feedTargetKind;
        const id = Number(row.dataset.feedTargetId);
        const fromIdRaw = row.dataset.feedTargetFromId;
        const fromId = fromIdRaw !== undefined && fromIdRaw !== '' ? Number(fromIdRaw) : null;
        if (!kind || !Number.isFinite(id)) {
          this._clearFeedHoverHighlight();
          return;
        }
        this._setFeedHoverTarget({ kind, id, fromId: Number.isFinite(fromId) ? fromId : null });
      });
      feedPanel.addEventListener('pointerout', (e) => {
        if (!feedPanel.contains(e.relatedTarget) || !e.relatedTarget?.closest?.('.tf-item-line.is-hoverable')) {
          this._clearFeedHoverHighlight();
        }
      });
      feedPanel.addEventListener('pointerleave', () => {
        this._clearFeedHoverHighlight();
      });
    }
    document.getElementById('btn-fullscreen')?.addEventListener('click', () => this._toggleFullscreen());
    document.addEventListener('fullscreenchange', () => this._syncFullscreenBtn());
    document.addEventListener('webkitfullscreenchange', () => this._syncFullscreenBtn());
    this._syncFullscreenBtn();
    document.getElementById('btn-open-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-close-settings')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('modal-settings')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-settings') this.closeSettingsModal();
    });
    document.getElementById('btn-open-scale-preview')?.addEventListener('click', () => this.openUiScalePreview());
    document.getElementById('range-ui-scale')?.addEventListener('input', (e) => {
      this._updateUiScalePreview(Number(e.target.value));
    });
    document.getElementById('btn-scale-minus')?.addEventListener('click', () => {
      this._updateUiScalePreview((this._previewScaleDraft ?? 100) - 1);
    });
    document.getElementById('btn-scale-plus')?.addEventListener('click', () => {
      this._updateUiScalePreview((this._previewScaleDraft ?? 100) + 1);
    });
    document.getElementById('btn-save-ui-scale')?.addEventListener('click', () => this._saveUiScalePreview());
    window.addEventListener('resize', () => {
      if (!this.isUiScalePreview || !this._previewSampleState) return;
      const bgImg = document.getElementById('usp-bg-img');
      const badgeHost = document.getElementById('usp-badges');
      const snapUrl = this.app.captureScalePreviewSnapshot(this._previewSampleState, badgeHost);
      if (bgImg && snapUrl) bgImg.src = snapUrl;
      this._syncPreviewDiceCanvas();
      this._updateUiScalePreview(this._previewScaleDraft);
    });
    document.getElementById('sel-pref-lang')?.addEventListener('change', (e) => {
      this.setLanguage(e.target.value);
    });
    document.getElementById('sel-setup-lang')?.addEventListener('change', (e) => {
      this.setLanguage(e.target.value);
    });
    document.getElementById('chk-pref-sound')?.addEventListener('change', (e) => {
      this.userPrefs.soundEnabled = e.target.checked;
      setSoundEnabled(this.userPrefs.soundEnabled);
      this._saveUserPrefs();
    });
    document.getElementById('chk-pref-music')?.addEventListener('change', (e) => {
      this.userPrefs.musicEnabled = e.target.checked;
      setMusicEnabled(this.userPrefs.musicEnabled);
      this._saveUserPrefs();
      this._syncMusicSettingsUI();
    });
    document.getElementById('rng-pref-music-volume')?.addEventListener('input', (e) => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
      this.userPrefs.musicVolume = pct;
      setMusicVolume(pct / 100);
      this._saveUserPrefs();
      this._syncMusicSettingsUI();
    });
    document.getElementById('btn-music-prev')?.addEventListener('click', () => {
      prevMusicTrack({ autoplay: true });
      this._syncMusicSettingsUI();
    });
    document.getElementById('btn-music-next')?.addEventListener('click', () => {
      nextMusicTrack({ autoplay: true });
      this._syncMusicSettingsUI();
    });
    document.getElementById('chk-pref-show-costs')?.addEventListener('change', (e) => {
      this.userPrefs.showBuildCosts = e.target.checked;
      document.getElementById('game-build-bar')?.classList.toggle('hide-costs', !this.userPrefs.showBuildCosts);
      this._saveUserPrefs();
    });
    document.getElementById('chk-pref-show-counts')?.addEventListener('change', (e) => {
      this.userPrefs.showPieceCounts = e.target.checked;
      document.getElementById('game-build-bar')?.classList.toggle('show-counts', Boolean(this.userPrefs.showPieceCounts));
      this._saveUserPrefs();
    });
    document.getElementById('chk-pref-turn-feed')?.addEventListener('change', (e) => {
      this.userPrefs.showTurnFeed = e.target.checked;
      this._saveUserPrefs();
      this._renderTurnFeed();
    });
    document.getElementById('chk-pref-keep-badges')?.addEventListener('change', (e) => {
      this.userPrefs.keepBadgesOnScreen = e.target.checked;
      this._saveUserPrefs();
      this.app.cardStage?.setKeepBadgesOnScreen?.(this.userPrefs.keepBadgesOnScreen);
    });
    document.getElementById('chk-pref-hex-tooltips')?.addEventListener('change', (e) => {
      this.userPrefs.showHexTooltips = e.target.checked;
      this._saveUserPrefs();
      this.app.setShowHexTooltips?.(this.userPrefs.showHexTooltips);
    });
    document.getElementById('chk-pref-emotes')?.addEventListener('change', (e) => {
      this.userPrefs.emotesEnabled = e.target.checked;
      this._saveUserPrefs();
      this._applyEmotePrefUI();
    });
    document.getElementById('chk-pref-emote-sounds')?.addEventListener('change', (e) => {
      this.userPrefs.emoteSoundsEnabled = e.target.checked;
      this._saveUserPrefs();
      setEmoteSoundsEnabled(this.userPrefs.emoteSoundsEnabled);
    });
    document.getElementById('chk-pref-piece-tooltips')?.addEventListener('change', (e) => {
      this.userPrefs.showPieceTooltips = e.target.checked;
      this._saveUserPrefs();
      this.app.setShowPieceTooltips?.(this.userPrefs.showPieceTooltips);
    });
    document.getElementById('chk-pref-secret-vp-hint')?.addEventListener('change', (e) => {
      this.userPrefs.showSecretVpHint = e.target.checked;
      this._saveUserPrefs();
      this.app.cardStage?.setShowSecretVpHint?.(this.userPrefs.showSecretVpHint);
      if (this.state && (this.isGameActive || this.isSandboxScenarioPreview)) {
        this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      }
    });
    document.getElementById('chk-pref-harbor-labels')?.addEventListener('change', (e) => {
      const val = e.target.checked ? 'billboard' : 'off';
      this.userPrefs.harborLabelMode = val;
      this._saveUserPrefs();
      this.app.setShowHarborLabels?.(val);
    });
    document.getElementById('sel-pref-sea-color')?.addEventListener('change', (e) => {
      const val = ['default', 'distinct', 'active_player'].includes(e.target.value) ? e.target.value : 'default';
      this.userPrefs.borderColorMode = val;
      this._saveUserPrefs();
      this.app.setBorderColorMode?.(val);
    });
    document.getElementById('sel-pref-overview-style')?.addEventListener('change', (e) => {
      const val = e.target.value === 'colored' ? 'colored' : 'icons';
      this.userPrefs.overviewStyle = val;
      this._saveUserPrefs();
      this.app.setOverviewStyle?.(val);
    });
    document.getElementById('sel-pref-graphics-mode')?.addEventListener('change', (e) => {
      const val = ['balanced', 'power_saver', 'high'].includes(e.target.value) ? e.target.value : 'balanced';
      this.userPrefs.graphicsMode = val;
      this._saveUserPrefs();
      this.app.setGraphicsMode?.(val);
    });
    document.getElementById('chk-pref-net-debug')?.addEventListener('change', (e) => {
      this.userPrefs.showNetDebug = Boolean(e.target.checked);
      this._saveUserPrefs();
      this._syncNetDebugOverlay();
    });
    document.getElementById('sel-pref-net-transport')?.addEventListener('change', (e) => {
      const val = normalizeNetTransportMode(e.target.value);
      this.userPrefs.netTransportMode = val;
      this._saveUserPrefs();
      if (this.net) {
        this.net.setTransportMode(val);
      } else {
        this._renderNetDebugPanel();
      }
    });
    document.getElementById('sel-pref-color-mode')?.addEventListener('change', (e) => {
      this.userPrefs.colorMode = normalizeColorMode(e.target.value);
      this._saveUserPrefs();
      this.app.setColorMode?.(this.userPrefs.colorMode);
      this._renderSetupModal();
      this._renderTurnFeed();
      if (this.isUiScalePreview && this._previewSampleState) {
        this._populateScalePreviewUI(this._previewSampleState);
      }
      if (!document.getElementById('modal-trade')?.classList.contains('hidden')) {
        this._renderTradeModal();
      }
      if (!document.getElementById('trade-proposal-popup')?.classList.contains('hidden')) {
        this._renderLiveTradeView();
      }
      if (!document.getElementById('modal-discard')?.classList.contains('hidden')) {
        const dEntry = this._getLocalDiscardEntry?.();
        if (dEntry) this._renderDiscardRows(dEntry.playerId, dEntry.required);
      }
      if (this.isGameActive && this.state) {
        this.renderAll();
        if (!document.getElementById('modal-gameover')?.classList.contains('hidden')) {
          this._showGameOverModal(false);
        }
      }
    });

    document.getElementById('range-win-vp').addEventListener('input', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.winVp = Number(e.target.value);
      document.getElementById('val-win-vp').textContent = String(this.setupDraft.winVp);
      this._renderRuleProfilesBar();
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('range-discard-limit').addEventListener('input', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.discardLimit = Number(e.target.value);
      document.getElementById('val-discard-limit').textContent = String(this.setupDraft.discardLimit);
      this._renderRuleProfilesBar();
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    const stepTimer = (dir) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      const idx = TIMER_OPTIONS.indexOf(this.setupDraft.turnTimerSec);
      const cur = idx >= 0 ? idx : 0;
      const next = (cur + dir + TIMER_OPTIONS.length) % TIMER_OPTIONS.length;
      this.setupDraft.turnTimerSec = TIMER_OPTIONS[next];
      this._renderSetupModal();
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    };
    document.getElementById('btn-timer-prev').addEventListener('click', () => stepTimer(-1));
    document.getElementById('btn-timer-next').addEventListener('click', () => stepTimer(1));

    document.querySelectorAll('.botdiff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView === 'lobby' && !this.isNetHost) return;
        const diff = btn.dataset.botDiff;
        if (!['easy', 'medium', 'hard', 'pro', 'grandmaster'].includes(diff)) return;
        this.setupDraft.botDifficulty = diff;
        this.userPrefs.botDifficulty = diff;
        this._saveUserPrefs();
        this._renderSetupModal();
        if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
      });
    });

    document.getElementById('btn-add-slot').addEventListener('click', () => {
      if (this.mpView === 'lobby') {
        if (!this.isNetHost || this.mpCapacity >= 6) return;
        this.mpCapacity += 1;
        if (this.mpCapacity >= 5 && this.setupDraft.modeKey !== '5-6') {
          this.setupDraft.modeKey = '5-6';
          this.app.switchBoardMode('5-6', false, { animateTransition: true });
        }
        this._renderSetupModal();
        this._mpBroadcastLobby();
        return;
      }
      if (this.setupDraft.slots.length >= 6) return;
      const used = new Set(this.setupDraft.slots.map((s) => s.id));
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'lila';
      this.setupDraft.slots.push({
        id: nextColor,
        name: tColor(nextColor),
        isBot: true,
      });
      if (this.setupDraft.slots.length >= 5) {
        this.setupDraft.modeKey = '5-6';
        this.app.switchBoardMode('5-6', false, { animateTransition: true });
      }
      this._renderSetupModal();
    });

    document.getElementById('btn-remove-slot').addEventListener('click', () => {
      if (this.mpView === 'lobby') {
        if (!this.isNetHost) return;
        const minCap = Math.max(3, this.mpHumans.length);
        if (this.mpCapacity <= minCap) return;
        this.mpCapacity -= 1;
        if (this.mpCapacity <= 4 && this.setupDraft.modeKey === '5-6' && !this.setupDraft.allowSmallGroupOnBigBoard) {
          this.setupDraft.modeKey = '3-4';
          this.app.switchBoardMode('3-4', false, { animateTransition: true });
        }
        this._renderSetupModal();
        this._mpBroadcastLobby();
        return;
      }
      if (this.setupDraft.slots.length <= 3) return;
      this.setupDraft.slots.pop();
      if (this.setupDraft.slots.length <= 4 && this.setupDraft.modeKey === '5-6' && !this.setupDraft.allowSmallGroupOnBigBoard) {
        this.setupDraft.modeKey = '3-4';
        this.app.switchBoardMode('3-4', false, { animateTransition: true });
      }
      this._renderSetupModal();
    });

    document.getElementById('btn-start-match')?.addEventListener('click', () => this.startNewMatch());
    document.getElementById('btn-open-setup')?.addEventListener('click', () => this._onQuitButtonClick());
    document.getElementById('btn-gameover-board')?.addEventListener('click', () => {
      this._stopVictoryConfetti();
      document.getElementById('modal-gameover')?.classList.add('hidden');
      this._isGameOverBoardView = true;
      this.app.cardStage?.setRevealAllDevs(true);
      if (this.state) {
        this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      }
      this._syncQuitButtonUI();
    });
    document.getElementById('btn-gameover-rematch')?.addEventListener('click', () => {
      this._stopVictoryConfetti();
      this._isGameOverBoardView = false;
      this.app.cardStage?.setRevealAllDevs(false);
      document.getElementById('modal-gameover')?.classList.add('hidden');
      this.startNewMatch();
    });
    document.getElementById('btn-gameover-setup')?.addEventListener('click', (e) => {
      this._stopVictoryConfetti();
      if (e.currentTarget.dataset.sbClose === '1') {
        this._isGameOverBoardView = false;
        this.app.cardStage?.setRevealAllDevs(false);
        document.getElementById('modal-gameover')?.classList.add('hidden');
        this._syncQuitButtonUI();
        return;
      }
      this._quitToHomeLobby();
    });

    // Dice panel buttons
    document.getElementById('btn-dice-roll').addEventListener('click', () => this.onDiceRollClick(0.44));
    document.getElementById('btn-dice-shake').addEventListener('click', () => this.onDiceShakeClick());
    document.getElementById('btn-dice-size-toggle')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.userPrefs.compactOtherDice = !this.userPrefs.compactOtherDice;
      this._saveUserPrefs();
      this._syncDiceStage();
    });

    // Bottom Game Toolbar (zweiter Klick auf aktives Feld wählt ab! + Hover hebt benötigte Handkarten hervor)
    document.querySelectorAll('[data-game-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.isGameActive || !this.state || this.isRevealingTokens || !this._isLocalHumanTurn()) return;
        this.app.cardStage?.setHoverCostHighlight(null, false);
        const clickedTool = btn.dataset.gameTool;
        const nextTool = this.app.activeTool === clickedTool ? 'inspect' : clickedTool;
        this.app.setActivePlayerAndTool(getActivePlayerId(this.state), nextTool);
        this.renderAll();
      });
      const costKey = btn.dataset.gameTool;
      btn.addEventListener('pointerenter', () => {
        if (!this.isGameActive || !this.state || btn.disabled) return;
        if (this.state.phase !== 'main' && this.state.phase !== 'special_build') return;
        const cost = BUILD_COSTS[costKey];
        if (cost) this.app.cardStage?.setHoverCostHighlight(cost, true);
      });
      btn.addEventListener('pointerleave', () => {
        this.app.cardStage?.setHoverCostHighlight(null, false);
      });
    });

    const buyDevBtn = document.getElementById('btn-buy-dev');
    buyDevBtn.addEventListener('click', () => {
      if (!this.state || !this._isLocalHumanTurn()) return;
      this.app.cardStage?.setHoverCostHighlight(null, false);
      const pid = getActivePlayerId(this.state);
      this._performBuyDevAction(pid);
    });
    buyDevBtn.addEventListener('pointerenter', () => {
      if (!this.isGameActive || !this.state || buyDevBtn.disabled) return;
      if (this.state.phase !== 'main' && this.state.phase !== 'special_build') return;
      this.app.cardStage?.setHoverCostHighlight(BUILD_COSTS.devCard, true);
    });
    buyDevBtn.addEventListener('pointerleave', () => {
      this.app.cardStage?.setHoverCostHighlight(null, false);
    });

    document.getElementById('btn-open-dev')?.addEventListener('click', () => this.openDevModal());
    document.getElementById('btn-close-dev')?.addEventListener('click', () => {
      document.getElementById('modal-dev')?.classList.add('hidden');
    });

    document.getElementById('btn-dev-pick-confirm').addEventListener('click', () => {
      if (!this.state) return;
      if (this.isSandboxScenarioPreview && !this.isGameActive) {
        const mode = this.devPickMode;
        const chosen = [...this.devPickChosen];
        const actorId = this.devPickActorId || 'rot';
        document.getElementById('modal-dev-pick').classList.add('hidden');
        if (mode === 'yearOfPlenty') {
          const gm = {};
          for (const g of chosen) gm[g] = (gm[g] || 0) + 1;
          this.app.cardStage?.animatePayouts({ [actorId]: gm }, this.state);
        } else if (mode === 'monopoly' && chosen[0]) {
          const taken = {};
          for (const pid of this.state.playerOrder) {
            if (pid !== actorId) taken[pid] = 1;
          }
          this.app.cardStage?.animateMonopolyTransfer(actorId, chosen[0], taken, this.state);
        }
        if (mode === 'monopoly') playStealSound();
        else playPayoutSound();
        return;
      }
      if (!this._isLocalHumanTurn()) return;
      const mode = this.devPickMode;
      const chosen = [...this.devPickChosen];
      document.getElementById('modal-dev-pick').classList.add('hidden');
      if (this.isOnline && !this.isNetHost) {
        this.net?.sendGuestAction({ t: 'act', act: 'dev_pick', mode, chosen });
        return;
      }
      this._performDevPickAuthoritative(getTurnOwnerId(this.state), mode, chosen);
    });

    // Inline Trade events
    document.getElementById('btn-open-trade').addEventListener('click', () => this.openTradeModal());
    document.getElementById('btn-close-trade').addEventListener('click', () => {
      this._cancelOrCloseLiveTrade();
    });
    document.getElementById('btn-exec-bank-trade').addEventListener('click', () => {
      if (!this.state || !this._isLocalHumanTurn()) return;
      const pid = getTurnOwnerId(this.state);
      const offer = { ...this.playerTradeOffer };
      const req = { ...this.playerTradeRequest };
      if (this.isOnline && !this.isNetHost) {
        this._closeTradeUI();
        this.net?.sendGuestAction({ t: 'act', act: 'bank_trade', offer, request: req });
        this.renderAll();
        return;
      }
      this._performBankTradeAuthoritative(pid, offer, req);
    });
    document.getElementById('btn-send-player-trade').addEventListener('click', () => this._startLivePlayerTrade());
    document.getElementById('btn-edit-live-trade')?.addEventListener('click', () => this._editRejectedTrade());
    document.getElementById('btn-cancel-live-trade').addEventListener('click', () => {
      this._cancelOrCloseLiveTrade();
    });

    // Inline Discard events (cards glide directly from center graphic slots into bank trays!)
    document.getElementById('btn-discard-auto')?.addEventListener('click', () => {
      const entry = this._getLocalDiscardEntry();
      if (!entry) return;
      this.discardDraft = chooseBotDiscard(this.state, entry.playerId, entry.required);
      this._renderDiscardRows(entry.playerId, entry.required);
    });
    document.getElementById('btn-discard-confirm').addEventListener('click', () => {
      const entry = this._getLocalDiscardEntry();
      if (!entry) return;
      const plan = { ...this.discardDraft };
      if (this.isOnline && !this.isNetHost) {
        const discardKey = this._getDiscardSubmitKey(entry);
        if (this._submittedDiscardKey === discardKey) return;
        this._submittedDiscardKey = discardKey;
        this.app.cardStage?.setDiscardSelection(emptyHand(), false);
        this.app.cardStage?.animateSpendToBank(entry.playerId, plan, this.state);
        document.getElementById('modal-discard').classList.add('hidden');
        this.net?.sendGuestAction({ t: 'act', act: 'discard', plan });
        return;
      }
      const res = performDiscard(this.state, entry.playerId, plan);
      if (!res.ok) return;
      this._clearUndoStack();
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      this.app.cardStage?.animateSpendToBank(entry.playerId, plan, this.state);
      this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      this._pushEventToTurnFeed({ kind: 'discard', pid: entry.playerId, plan });
      document.getElementById('modal-discard').classList.add('hidden');
      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastGameState({ kind: 'discard', pid: entry.playerId, plan });
      }
      this._processDiscardQueue();
    });

    document.getElementById('btn-end-turn').addEventListener('click', () => {
      if (!this.state || !this._isLocalHumanTurn() || this._isCardAnimBusy()) return;
      if (this.isOnline && !this.isNetHost) {
        this.app.cardStage?.closeInspect();
        this._closeTradeUI();
        this.net?.sendGuestAction({ t: 'act', act: 'end_turn' });
        return;
      }
      this._performEndTurnAuthoritative();
    });

    document.getElementById('btn-close-emotes-promo')?.addEventListener('click', () => {
      this.closeEmotesPromoModal();
    });
    document.getElementById('modal-emotes-promo')?.addEventListener('pointerdown', (e) => {
      if (e.target.id === 'modal-emotes-promo') {
        this.closeEmotesPromoModal();
      }
    });

    document.getElementById('btn-open-emotes')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleEmotePicker();
    });
    document.getElementById('btn-close-emotes')?.addEventListener('click', () => {
      this.closeEmotePicker();
    });
    document.addEventListener('pointerdown', (e) => {
      const picker = document.getElementById('modal-emotes');
      if (!picker || picker.classList.contains('hidden')) return;
      if (e.target.closest('.emote-picker-card') || e.target.closest('#btn-open-emotes')) return;
      this.closeEmotePicker();
    });

    document.getElementById('btn-undo-action')?.addEventListener('click', () => {
      this.onUndoClick();
    });
    document.getElementById('btn-undo-cancel')?.addEventListener('click', () => {
      const pu = this.pendingUndo;
      const localId = this.isOnline || this.isSandboxScenarioPreview ? this.localPlayerId : null;
      if (!pu || pu.finished || !localId || pu.requesterId !== localId) return;
      if (this.isOnline && !this.isNetHost) {
        this.net?.sendGuestAction({ t: 'act', act: 'undo_cancel', undoId: pu.undoId });
        return;
      }
      this._cancelPendingUndo();
    });

    window.addEventListener('keydown', (e) => this._handleGlobalKeyDown(e));
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'mouse' || e.pointerType === 'touch' || e.pointerType === 'pen') {
          this._keyboardMode = false;
        }
      },
      { capture: true, passive: true }
    );
    window.addEventListener(
      'touchstart',
      () => {
        this._keyboardMode = false;
      },
      { capture: true, passive: true }
    );
  }

  async _copyRoomCodeToClipboard() {
    if (!this.mpRoomCode) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(this.mpRoomCode);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = this.mpRoomCode;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch (_) {
      return false;
    }
  }

  _getTopVisibleModal() {
    const modalIds = [
      'ui-scale-preview-overlay',
      'modal-settings',
      'modal-gameover',
      'modal-dev-pick',
      'modal-steal',
      'modal-discard',
      'modal-dev',
      'trade-proposal-popup',
      'undo-proposal-popup',
      'modal-trade',
      'modal-setup',
    ];
    for (const id of modalIds) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        return el;
      }
    }
    return null;
  }

  _handleModalTabTrap(e, modalEl) {
    const selector =
      'button:not([disabled]):not(.hidden), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"]):not([disabled])';
    const focusables = Array.from(modalEl.querySelectorAll(selector)).filter((el) => {
      if (el.closest('.hidden')) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
    });
    if (focusables.length === 0) return false;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!modalEl.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return true;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
      return true;
    }
    if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
      return true;
    }
    return true;
  }

  _handleEscapeKey() {
    const isOpen = (id) => {
      const el = document.getElementById(id);
      return Boolean(el && !el.classList.contains('hidden'));
    };

    if (isOpen('ui-scale-preview-overlay')) {
      this._teardownUiScalePreview(true);
      return true;
    }
    if (isOpen('modal-emotes-promo')) {
      this.closeEmotesPromoModal();
      return true;
    }
    if (isOpen('modal-emotes')) {
      this.closeEmotePicker();
      return true;
    }
    if (isOpen('modal-settings')) {
      this.closeSettingsModal();
      return true;
    }
    if (isOpen('modal-gameover')) {
      this._isGameOverBoardView = true;
      document.getElementById('modal-gameover')?.classList.add('hidden');
      this._syncQuitButtonUI();
      this.renderAll();
      return true;
    }
    if (isOpen('modal-mp-disconnect')) {
      if (this.isSandboxDisconnectPreview) {
        this.isSandboxDisconnectPreview = false;
    this._bgTimeouts = new Map();
    this._bgTimeoutSeq = 0;
    this._bgWorker = null;
    this._bgWorkerUrl = null;
    this._bgWorkerRunning = false;
        this.mpPendingDisconnects = [];
        document.getElementById('modal-mp-disconnect')?.classList.add('hidden');
      }
      return true;
    }
    // Mandatory overlays must not be dismissed via Escape
    if (isOpen('modal-dev-pick') || isOpen('modal-steal') || isOpen('modal-discard')) {
      return true;
    }
    if (isOpen('modal-dev')) {
      document.getElementById('modal-dev')?.classList.add('hidden');
      return true;
    }
    if (isOpen('undo-proposal-popup')) {
      const pu = this.pendingUndo;
      const localId = this.isOnline || this.isSandboxScenarioPreview ? this.localPlayerId : null;
      if (pu && !pu.finished && localId && pu.requesterId === localId) {
        if (this.isOnline && !this.isNetHost) {
          this.net?.sendGuestAction({ t: 'act', act: 'undo_cancel', undoId: pu.undoId });
        } else {
          this._cancelPendingUndo();
        }
      }
      return true;
    }
    if (isOpen('trade-proposal-popup')) {
      const hasPendingSelfChoice = Boolean(
        this.liveTrade &&
          !this.liveTrade.finished &&
          document.querySelector('#ptrade-responses .ptrade-resp-row.is-self-actions')
      );
      if (hasPendingSelfChoice) return true;
      this._cancelOrCloseLiveTrade();
      return true;
    }
    if (isOpen('modal-trade')) {
      this._cancelOrCloseLiveTrade();
      return true;
    }
    if (isOpen('modal-setup')) {
      if (this.isSandboxHostLobbyPreview || this.isSandboxGuestLobbyPreview) {
        this._exitSandboxHostLobbyPreview();
        return true;
      }
      return false;
    }

    const cs = this.app.cardStage;
    const inspect = cs?.inspectState;
    if (inspect && !(inspect.autoDismissSec > 0) && !String(inspect.kind || '').endsWith('-return')) {
      cs.closeInspect();
      return true;
    }
    if (this.app.activeTool !== 'inspect' && this.app.hoveredTarget) {
      this.app.clearGhost();
      return true;
    }
    return false;
  }

  _handleGlobalKeyDown(e) {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'MediaTrackNext') {
      e.preventDefault();
      nextMusicTrack({ autoplay: true });
      return;
    }
    if (e.key === 'MediaTrackPrevious') {
      e.preventDefault();
      prevMusicTrack({ autoplay: true });
      return;
    }
    if (e.key === 'MediaPlayPause') {
      e.preventDefault();
      setMusicEnabled(!getMusicState().enabled);
      return;
    }
    if (e.key === 'MediaStop') {
      e.preventDefault();
      setMusicEnabled(false);
      return;
    }

    const target = e.target;
    const tag = target?.tagName?.toUpperCase?.() || '';
    const isTextInput =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(target?.isContentEditable);

    if (e.key === 'Tab') {
      const topModal = this._getTopVisibleModal();
      if (topModal) {
        this._handleModalTabTrap(e, topModal);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (this._handleEscapeKey()) {
        e.preventDefault();
      }
      return;
    }

    if (isTextInput) return;

    const lowerKey = e.key.toLowerCase();
    if (e.shiftKey && e.key === 'ArrowRight') {
      e.preventDefault();
      nextMusicTrack({ autoplay: true });
      return;
    }
    if (e.shiftKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      prevMusicTrack({ autoplay: true });
      return;
    }
    if (!e.shiftKey && lowerKey === 'm') {
      e.preventDefault();
      setMusicEnabled(!getMusicState().enabled);
      return;
    }
    if (lowerKey === 'f') {
      e.preventDefault();
      this._toggleFullscreen();
      return;
    }
    if (!e.shiftKey && lowerKey === 'e') {
      if (this.isGameActive && this.state) {
        const pickerEl = document.getElementById('modal-emotes');
        if (pickerEl && !pickerEl.classList.contains('hidden')) {
          e.preventDefault();
          this.closeEmotePicker();
          return;
        }
        if (!this._getTopVisibleModal() && !this._isImportantGameModalOpen()) {
          e.preventDefault();
          this.openEmotePicker();
          return;
        }
      }
    }

    const topModal = this._getTopVisibleModal();

    // Live Trade proposal response shortcuts (Y/J/A = Accept, N/D/X = Decline)
    if (topModal?.id === 'trade-proposal-popup') {
      const selfRow = topModal.querySelector('#ptrade-responses .ptrade-resp-row.is-self-actions');
      if (selfRow) {
        if (lowerKey === 'y' || lowerKey === 'j' || lowerKey === 'a') {
          const yesBtn = selfRow.querySelector('[data-yes]');
          if (yesBtn && !yesBtn.disabled) {
            e.preventDefault();
            yesBtn.click();
          }
          return;
        }
        if (lowerKey === 'n' || lowerKey === 'd' || lowerKey === 'x') {
          const noBtn = selfRow.querySelector('[data-no]');
          if (noBtn && !noBtn.disabled) {
            e.preventDefault();
            noBtn.click();
          }
          return;
        }
      }
      return;
    }

    if (topModal) return;

    // Board Navigation (Arrow keys + Enter) when a placement/robber tool is active
    const arrowDirs = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    if (arrowDirs[e.key]) {
      this._keyboardMode = true;
      if (this.app.activeTool !== 'inspect') {
        e.preventDefault();
        const [dx, dy] = arrowDirs[e.key];
        this.app.navigateBoardTarget?.(dx, dy);
      }
      return;
    }

    const isOnInteractiveControl = Boolean(
      target?.closest?.('button, [role="button"], [role="switch"], [role="tab"], a, summary')
    );

    if (e.key === 'Enter' && !isOnInteractiveControl) {
      if (this.app.activeTool !== 'inspect' && this.app.hoveredTarget) {
        e.preventDefault();
        this.app.confirmHoveredTarget?.();
      }
      return;
    }

    // Spacebar -> Roll Dice when roll controls are active
    if (e.code === 'Space' || e.key === ' ') {
      if (isOnInteractiveControl) return;
      const dicePanel = document.getElementById('dice-panel');
      const diceActions = document.getElementById('dice-panel-actions');
      const rollBtn = document.getElementById('btn-dice-roll');
      if (
        dicePanel &&
        !dicePanel.classList.contains('hidden') &&
        diceActions &&
        !diceActions.classList.contains('hidden') &&
        rollBtn &&
        !rollBtn.disabled
      ) {
        e.preventDefault();
        this.onDiceRollClick(0.44);
      }
      return;
    }

    // Number keys 1-6 -> Quick-select actions in Game Build Bar (or 0-4 in Sandbox)
    if (/^[0-6]$/.test(e.key)) {
      if (this.isGameActive && this.state) {
        const gameMap = {
          '1': document.querySelector('[data-game-tool="road"]'),
          '2': document.querySelector('[data-game-tool="settlement"]'),
          '3': document.querySelector('[data-game-tool="city"]'),
          '4': document.getElementById('btn-buy-dev'),
          '5': document.getElementById('btn-open-trade'),
          '6': document.getElementById('btn-end-turn'),
        };
        const btn = gameMap[e.key];
        if (btn && !btn.disabled && !btn.classList.contains('hidden') && !btn.closest('.hidden')) {
          e.preventDefault();
          btn.click();
        }
        return;
      }

      if (this.app.isSandboxMode) {
        const sbMap = {
          '0': 'inspect',
          '1': 'road',
          '2': 'settlement',
          '3': 'city',
          '4': 'robber',
          '5': 'ship',
        };
        const toolName = sbMap[e.key];
        if (toolName) {
          const btn = document.querySelector(`#hud-sandbox-bottom .tool-btn[data-tool="${toolName}"]`);
          if (btn && !btn.disabled) {
            e.preventDefault();
            btn.click();
          }
        }
      }
    }
  }

  _maybeShowEmotesPromoModal() {
    try {
      if (localStorage.getItem('hexhaven_seen_emotes_announcement_v1') === '1') return;
    } catch {
      return;
    }
    const modal = document.getElementById('modal-emotes-promo');
    const grid = document.getElementById('emote-promo-grid');
    if (!modal || !grid) return;

    grid.innerHTML = '';
    for (const item of EMOTE_CATALOG) {
      const label = getEmoteLabel(item.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emote-picker-tile emote-promo-tile';
      btn.dataset.emoteId = item.id;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const img = document.createElement('img');
      img.className = 'emote-picker-img';
      img.src = getEmoteAssetUrl(item.id);
      img.alt = label;
      img.draggable = false;
      btn.appendChild(img);
      btn.addEventListener('click', async () => {
        playEmoteSound(item.id);
        const node = await createEmotePopupNode(item.id);
        if (!node) return;
        btn.innerHTML = '';
        btn.appendChild(node);
      });
      grid.appendChild(btn);
    }
    modal.classList.remove('hidden');
  }

  closeEmotesPromoModal() {
    const modal = document.getElementById('modal-emotes-promo');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    try {
      localStorage.setItem('hexhaven_seen_emotes_announcement_v1', '1');
    } catch {
      // ignore storage errors
    }
  }

  _isImportantGameModalOpen() {
    const dicePanel = document.getElementById('dice-panel');
    if (dicePanel && !dicePanel.classList.contains('hidden') && dicePanel.classList.contains('expanded')) {
      return true;
    }
    const ids = [
      'modal-trade',
      'modal-discard',
      'modal-steal',
      'modal-dev',
      'modal-dev-pick',
      'modal-setup',
      'modal-settings',
      'modal-gameover',
      'trade-proposal-popup',
      'undo-proposal-popup',
      'modal-mp-disconnect',
    ];
    return ids.some((id) => {
      const el = document.getElementById(id);
      return Boolean(el && !el.classList.contains('hidden'));
    });
  }

  _ensureEmotePickerBuilt() {
    const grid = document.getElementById('emote-picker-grid');
    if (!grid) return;
    if (this._emotePickerBuilt) {
      // Refresh localized labels & tooltips in case user switched language
      grid.querySelectorAll('.emote-picker-tile[data-emote-id]').forEach((btn) => {
        const label = getEmoteLabel(btn.dataset.emoteId);
        btn.title = label;
        btn.setAttribute('aria-label', label);
        const img = btn.querySelector('img');
        if (img) img.alt = label;
        const lbl = btn.querySelector('.emote-picker-label');
        if (lbl) lbl.textContent = label;
      });
      return;
    }
    grid.innerHTML = '';
    for (const item of EMOTE_CATALOG) {
      const label = getEmoteLabel(item.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emote-picker-tile';
      btn.dataset.emoteId = item.id;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const img = document.createElement('img');
      img.className = 'emote-picker-img';
      img.src = getEmoteAssetUrl(item.id);
      img.alt = label;
      img.draggable = false;
      btn.appendChild(img);
      const lbl = document.createElement('span');
      lbl.className = 'emote-picker-label';
      lbl.textContent = label;
      btn.appendChild(lbl);
      btn.addEventListener('click', () => this.triggerLocalEmote(item.id));
      grid.appendChild(btn);
    }
    this._emotePickerBuilt = true;
  }

  _applyEmotePrefUI() {
    const enabled = this.userPrefs?.emotesEnabled !== false;
    const btn = document.getElementById('btn-open-emotes');
    if (btn) btn.classList.toggle('hidden', !enabled);
    if (!enabled) {
      this.closeEmotePicker();
      this._clearAllActiveEmotes();
    }
  }

  _clearAllActiveEmotes() {
    for (const entry of this._activeEmoteTimers.values()) {
      clearTimeout(entry.exitTimer);
      clearTimeout(entry.removeTimer);
      entry.el?.remove();
    }
    this._activeEmoteTimers.clear();
  }

  _resetEmoteSessionCounters() {
    this._emoteMatchSeq = this._matchSeq;
    this._emoteSentCount = 0;
    this._emoteCooldownUntil = 0;
    this._hostEmoteStats.clear();
    this._botEmoteCooldowns.clear();
    this._recentEmoteLocks.clear();
    this._botDryStreak.clear();
    this._botLastAwardHolders = {
      road: this.state?.longestRoadPlayerId || null,
      army: this.state?.largestArmyPlayerId || null,
    };
    this._humanIdleTurnKey = '';
    clearTimeout(this._humanIdleEmoteTimer);
    this._humanIdleEmoteTimer = null;
    if (this._emoteCooldownInterval) {
      clearTimeout(this._emoteCooldownInterval);
      this._emoteCooldownInterval = null;
    }
    const btn = document.getElementById('btn-open-emotes');
    if (btn) {
      btn.classList.remove('is-cooldown');
      btn.disabled = false;
    }
    const lbl = btn?.querySelector('.undo-dock-label');
    if (lbl) lbl.textContent = 'Emotes';
  }

  _maybeTriggerBotEmote(botId, candidates, chance, delayRange = [450, 1150]) {
    if (!this.isGameActive || !this.state) return false;
    if (this.isOnline && !this.isNetHost) return false;
    if (this._emoteMatchSeq !== this._matchSeq) {
      this._resetEmoteSessionCounters();
    }
    const p = this.state.players?.[botId];
    if (!p?.isBot) return false;
    if (!Array.isArray(candidates) || candidates.length === 0) return false;
    if (Math.random() > chance) return false;

    const now = performance.now();
    if (now < (this._botEmoteCooldowns.get(botId) || 0)) return false;

    // Pick a candidate that is NOT locked by another bot's recent emote (prevents duplicates!)
    const unlocked = candidates.filter(
      (id) => EMOTE_BY_ID.has(id) && now >= (this._recentEmoteLocks.get(id) || 0)
    );
    if (unlocked.length === 0) return false;

    // Prefer first candidate 65% of the time, otherwise pick randomly among unlocked alternatives
    const chosenId =
      unlocked.length === 1 || Math.random() < 0.65
        ? unlocked[0]
        : unlocked[1 + Math.floor(Math.random() * (unlocked.length - 1))];

    this._botEmoteCooldowns.set(botId, now + 18000 + Math.floor(Math.random() * 8000));
    this._recentEmoteLocks.set(chosenId, now + 6000);

    const [minDelay, maxDelay] = delayRange;
    const delay = minDelay + Math.floor(Math.random() * Math.max(0, maxDelay - minDelay));
    const seq = this._matchSeq;

    this._scheduleBgTimeout(() => {
      if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
      this.showPlayerEmote(botId, chosenId);
      if (this.isOnline && this.isNetHost) {
        this.net?.broadcastFx({ fx: 'emote', playerId: botId, emoteId: chosenId });
      }
    }, delay);
    return true;
  }

  _onDiceRollBotEmotes(rollerId, rollRes) {
    if (!this.state || !rollRes) return;
    if (this.isOnline && !this.isNetHost) return;
    const sum = rollRes.sum;

    if (sum === 7) {
      // Roller bot celebrates the 7 bomb
      this._maybeTriggerBotEmote(rollerId, ['seven-bomb', 'laughing-settler'], 0.2, [550, 1050]);
      // At most 1 bot that must discard reacts with pain
      let reacted = 0;
      for (const entry of this.state.discardQueue || []) {
        if (reacted >= 1) break;
        if (this._maybeTriggerBotEmote(entry.playerId, ['crying-sheep', 'angry-settler', 'facepalm'], 0.22, [700, 1300])) {
          reacted += 1;
        }
      }
      return;
    }

    const payouts = rollRes.payouts || {};
    let reactions = 0;

    for (const pid of this.state.playerOrder || []) {
      const p = this.state.players?.[pid];
      if (!p?.isBot) continue;
      const got = payouts[pid] && totalCards(payouts[pid]) > 0;
      if (got) {
        this._botDryStreak.set(pid, 0);
        if ((sum === 2 || sum === 12) && reactions < 1) {
          if (this._maybeTriggerBotEmote(pid, ['twelve-miracle'], 0.28, [850, 1450])) {
            reactions += 1;
          }
        } else if ((p.hand?.schaf || 0) >= 4 && reactions < 1) {
          if (this._maybeTriggerBotEmote(pid, ['sheep-avalanche'], 0.14, [950, 1550])) {
            reactions += 1;
          }
        }
      } else {
        const dry = (this._botDryStreak.get(pid) || 0) + 1;
        this._botDryStreak.set(pid, dry);
        if (dry >= 5 && reactions < 1) {
          if (this._maybeTriggerBotEmote(pid, ['desert-drought'], 0.18, [900, 1500])) {
            this._botDryStreak.set(pid, 0);
            reactions += 1;
          }
        }
      }
    }
  }

  _onRobberStealBotEmotes(thiefId, victimId) {
    if (!this.state) return;
    if (this.isOnline && !this.isNetHost) return;
    this._maybeTriggerBotEmote(thiefId, ['robber', 'laughing-settler'], 0.2, [400, 900]);
    const victim = this.state.players?.[victimId];
    if (victim?.isBot) {
      const vScore = getPlayerScore(this.state, victimId, true);
      const pool = vScore >= 8
        ? ['innocent-angel', 'angry-settler', 'side-eye']
        : ['angry-settler', 'side-eye', 'crying-sheep'];
      this._maybeTriggerBotEmote(victimId, pool, vScore >= 8 ? 0.26 : 0.2, [650, 1250]);
    }
  }

  _syncBotAwardEmotes() {
    if (!this.state || (this.isOnline && !this.isNetHost)) return;
    if (this._emoteMatchSeq !== this._matchSeq) {
      this._resetEmoteSessionCounters();
    }
    const curRoad = this.state.longestRoadPlayerId || null;
    const curArmy = this.state.largestArmyPlayerId || null;
    if (curRoad && curRoad !== this._botLastAwardHolders.road) {
      this._maybeTriggerBotEmote(curRoad, ['longest-road'], 0.45, [450, 900]);
    }
    if (curArmy && curArmy !== this._botLastAwardHolders.army) {
      this._maybeTriggerBotEmote(curArmy, ['knight-flex'], 0.42, [450, 900]);
    }
    this._botLastAwardHolders.road = curRoad;
    this._botLastAwardHolders.army = curArmy;
  }

  _syncHumanIdleBotEmote() {
    if (!this.isGameActive || !this.state || (this.isOnline && !this.isNetHost)) return;
    const phase = this.state.phase;
    const active = getActivePlayer(this.state);
    if (!active || active.isBot || phase === 'gameover' || phase === 'discard') {
      clearTimeout(this._humanIdleEmoteTimer);
      this._humanIdleEmoteTimer = null;
      this._humanIdleTurnKey = '';
      return;
    }
    const turnKey = `${this._matchSeq}:${this.state.turnNumber}:${phase}:${active.id}`;
    if (turnKey === this._humanIdleTurnKey) return;
    this._humanIdleTurnKey = turnKey;
    clearTimeout(this._humanIdleEmoteTimer);
    const seq = this._matchSeq;
    this._humanIdleEmoteTimer = setTimeout(() => {
      if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
      if (this._humanIdleTurnKey !== turnKey) return;
      const bots = (this.state.playerOrder || []).filter((id) => this.state.players?.[id]?.isBot);
      if (bots.length === 0) return;
      const botId = bots[Math.floor(Math.random() * bots.length)];
      this._maybeTriggerBotEmote(botId, ['snoring-sheep'], 0.22, [100, 400]);
    }, 25000);
  }

  _onGameOverBotEmotes(winnerId) {
    if (!this.state || (this.isOnline && !this.isNetHost)) return;
    clearTimeout(this._humanIdleEmoteTimer);
    this._humanIdleEmoteTimer = null;
    if (winnerId && this.state.players?.[winnerId]?.isBot) {
      this._maybeTriggerBotEmote(winnerId, ['gg-trophy', 'laughing-settler'], 0.65, [300, 700]);
    }
    const losingBots = (this.state.playerOrder || []).filter(
      (id) => id !== winnerId && this.state.players?.[id]?.isBot
    );
    if (losingBots.length > 0) {
      const pick = losingBots[Math.floor(Math.random() * losingBots.length)];
      this._maybeTriggerBotEmote(pick, ['gg-trophy', 'facepalm', 'crying-sheep'], 0.3, [650, 1200]);
    }
  }

  openEmotePicker() {
    if (this.userPrefs?.emotesEnabled === false) return;
    if (!this.isGameActive || !this.state || this._isImportantGameModalOpen()) return;
    if (performance.now() < this._emoteCooldownUntil) return;
    this._ensureEmotePickerBuilt();
    preloadEmoteSounds(EMOTE_CATALOG.map((e) => e.id));
    document.getElementById('modal-emotes')?.classList.remove('hidden');
    document.getElementById('btn-open-emotes')?.classList.add('is-open');
  }

  closeEmotePicker() {
    document.getElementById('modal-emotes')?.classList.add('hidden');
    document.getElementById('btn-open-emotes')?.classList.remove('is-open');
  }

  toggleEmotePicker() {
    if (this.userPrefs?.emotesEnabled === false) return;
    const picker = document.getElementById('modal-emotes');
    if (!picker) return;
    if (picker.classList.contains('hidden')) {
      this.openEmotePicker();
    } else {
      this.closeEmotePicker();
    }
  }

  triggerLocalEmote(emoteId) {
    if (this.userPrefs?.emotesEnabled === false) return;
    if (!this.isGameActive || !this.state || !EMOTE_BY_ID.has(emoteId)) return;
    if (this._emoteMatchSeq !== this._matchSeq) {
      this._resetEmoteSessionCounters();
    }
    const now = performance.now();
    this.closeEmotePicker();
    if (now < this._emoteCooldownUntil) return;

    this._emoteSentCount += 1;
    // Enforce 5s cooldown: gray out & disable Emotes button without countdown text
    const cooldownMs = 5000;
    this._emoteCooldownUntil = now + cooldownMs;

    const btn = document.getElementById('btn-open-emotes');
    const lbl = btn?.querySelector('.undo-dock-label');
    if (lbl) lbl.textContent = 'Emotes';
    if (this._emoteCooldownInterval) {
      clearTimeout(this._emoteCooldownInterval);
      this._emoteCooldownInterval = null;
    }
    if (btn) {
      btn.classList.add('is-cooldown');
      btn.disabled = true;
    }
    this._emoteCooldownInterval = setTimeout(() => {
      this._emoteCooldownInterval = null;
      if (btn) {
        btn.classList.remove('is-cooldown');
        btn.disabled = false;
      }
    }, cooldownMs);

    const pid =
      (this.isOnline || this.isSandboxScenarioPreview ? this.localPlayerId : null) ||
      this.app.cardStage?.displayedHumanId ||
      this.getVisualActivePlayerId() ||
      this.state.playerOrder?.[0];

    if (!pid) return;
    this.showPlayerEmote(pid, emoteId);

    if (this.isOnline) {
      if (this.isNetHost) {
        this.net?.broadcastFx({ fx: 'emote', playerId: pid, emoteId });
      } else {
        this.net?.sendGuestAction({ t: 'act', act: 'emote', emoteId });
      }
    }
  }

  async showPlayerEmote(playerId, emoteId) {
    if (this.userPrefs?.emotesEnabled === false) return;
    if (!EMOTE_BY_ID.has(emoteId)) return;

    const oppBadge = document.querySelector(`.player-fan-badge[data-player-id="${playerId}"]`);
    const selfVp = document.getElementById('hud-self-vp');
    const hostEl = oppBadge || selfVp;
    if (!hostEl) return;

    const prev = this._activeEmoteTimers.get(playerId);
    if (prev) {
      clearTimeout(prev.exitTimer);
      clearTimeout(prev.removeTimer);
      prev.el?.remove();
      this._activeEmoteTimers.delete(playerId);
    }

    const node = await createEmotePopupNode(emoteId);
    if (!node) return;

    playEmoteSound(emoteId);

    const anchor = document.createElement('div');
    anchor.className = `emote-pop-anchor ${oppBadge ? 'is-below-opp' : 'is-above-self'}`;
    anchor.appendChild(node);
    hostEl.appendChild(anchor);

    const exitDelayMs =
      emoteId === 'crying-sheep'
        ? 1780
        : emoteId === 'snoring-sheep'
        ? 4500
        : emoteId === 'gg-trophy'
        ? 4100
        : 2850;
    const exitTimer = setTimeout(() => {
      anchor.classList.add('is-exiting');
    }, exitDelayMs);
    const removeTimer = setTimeout(() => {
      anchor.remove();
      const cur = this._activeEmoteTimers.get(playerId);
      if (cur && cur.el === anchor) {
        this._activeEmoteTimers.delete(playerId);
      }
    }, exitDelayMs + 300);

    this._activeEmoteTimers.set(playerId, { el: anchor, exitTimer, removeTimer });
  }

  // --- Host Rule Profiles & Collapsible Advanced Settings ------------------

  _getStandardRuleProfileRules() {
    return {
      balancedTerrain: true,
      balancedNumbers: true,
      winVp: 10,
      discardLimit: 7,
      turnTimerSec: 0,
      hideTokensInFounding: false,
      friendlyRobber: false,
      allowKnightAfterSeven: false,
      hideBankCounts: false,
      allowRoadThroughSettlements: false,
      noSplitLongestRoad: false,
      removePlayedProgressCards: true,
      bankShortageSinglePlayerPayout: true,
      strictTradeBeforeBuild: false,
      allowSmallGroupOnBigBoard: false,
      useSpecialBuildPhase: true,
      fullTurnHistory: false,
    };
  }

  _sanitizeRuleProfileRules(raw = {}) {
    const std = this._getStandardRuleProfileRules();
    return {
      balancedTerrain: raw.balancedTerrain !== undefined ? Boolean(raw.balancedTerrain) : std.balancedTerrain,
      balancedNumbers: raw.balancedNumbers !== undefined ? Boolean(raw.balancedNumbers) : std.balancedNumbers,
      winVp: Number.isFinite(Number(raw.winVp)) ? Math.max(3, Math.min(20, Math.round(Number(raw.winVp)))) : std.winVp,
      discardLimit: Number.isFinite(Number(raw.discardLimit))
        ? Math.max(5, Math.min(20, Math.round(Number(raw.discardLimit))))
        : std.discardLimit,
      turnTimerSec: Number.isFinite(Number(raw.turnTimerSec)) ? Math.max(0, Math.round(Number(raw.turnTimerSec))) : std.turnTimerSec,
      hideTokensInFounding:
        raw.hideTokensInFounding !== undefined ? Boolean(raw.hideTokensInFounding) : std.hideTokensInFounding,
      friendlyRobber: raw.friendlyRobber !== undefined ? Boolean(raw.friendlyRobber) : std.friendlyRobber,
      allowKnightAfterSeven:
        raw.allowKnightAfterSeven !== undefined ? Boolean(raw.allowKnightAfterSeven) : std.allowKnightAfterSeven,
      hideBankCounts: raw.hideBankCounts !== undefined ? Boolean(raw.hideBankCounts) : std.hideBankCounts,
      allowRoadThroughSettlements:
        raw.allowRoadThroughSettlements !== undefined
          ? Boolean(raw.allowRoadThroughSettlements)
          : std.allowRoadThroughSettlements,
      noSplitLongestRoad:
        raw.noSplitLongestRoad !== undefined ? Boolean(raw.noSplitLongestRoad) : std.noSplitLongestRoad,
      removePlayedProgressCards:
        raw.removePlayedProgressCards !== undefined
          ? Boolean(raw.removePlayedProgressCards)
          : std.removePlayedProgressCards,
      bankShortageSinglePlayerPayout:
        raw.bankShortageSinglePlayerPayout !== undefined
          ? Boolean(raw.bankShortageSinglePlayerPayout)
          : std.bankShortageSinglePlayerPayout,
      strictTradeBeforeBuild:
        raw.strictTradeBeforeBuild !== undefined ? Boolean(raw.strictTradeBeforeBuild) : std.strictTradeBeforeBuild,
      allowSmallGroupOnBigBoard:
        raw.allowSmallGroupOnBigBoard !== undefined
          ? Boolean(raw.allowSmallGroupOnBigBoard)
          : std.allowSmallGroupOnBigBoard,
      useSpecialBuildPhase:
        raw.useSpecialBuildPhase !== undefined ? Boolean(raw.useSpecialBuildPhase) : std.useSpecialBuildPhase,
      fullTurnHistory: raw.fullTurnHistory !== undefined ? Boolean(raw.fullTurnHistory) : std.fullTurnHistory,
    };
  }

  _loadRuleProfiles() {
    const fallback = { defaultId: 'standard', custom: [] };
    try {
      const raw = localStorage.getItem('hexhaven_rule_profiles_v1');
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      const custom = Array.isArray(parsed.custom)
        ? parsed.custom
            .filter((p) => p && typeof p.id === 'string' && p.id !== 'standard' && typeof p.name === 'string' && p.name.trim())
            .map((p) => ({
              id: p.id,
              name: p.name.trim().slice(0, 28),
              rules: this._sanitizeRuleProfileRules(p.rules || {}),
            }))
        : [];
      const validIds = new Set(['standard', ...custom.map((p) => p.id)]);
      const defaultId = validIds.has(parsed.defaultId) ? parsed.defaultId : 'standard';
      return { defaultId, custom };
    } catch {
      return fallback;
    }
  }

  _saveRuleProfiles() {
    try {
      localStorage.setItem('hexhaven_rule_profiles_v1', JSON.stringify(this.ruleProfiles));
    } catch {
      // ignore storage errors
    }
  }

  _getAllRuleProfiles() {
    const std = {
      id: 'standard',
      name: t('setupProfilesStandard'),
      builtin: true,
      rules: this._getStandardRuleProfileRules(),
    };
    const all = [std, ...(this.ruleProfiles?.custom || []).map((p) => ({ ...p, builtin: false }))];
    const defId = this.ruleProfiles?.defaultId || 'standard';
    all.sort((a, b) => {
      if (a.id === defId && b.id !== defId) return -1;
      if (b.id === defId && a.id !== defId) return 1;
      return 0;
    });
    return all;
  }

  _extractDraftProfileRules() {
    return this._sanitizeRuleProfileRules(this.setupDraft);
  }

  _profileMatchesDraft(rules) {
    const cur = this._extractDraftProfileRules();
    const target = this._sanitizeRuleProfileRules(rules);
    const inLobby = this.mpView === 'lobby';
    const activeSlots = inLobby ? this._mpGetLobbySeats() : this.setupDraft.slots;
    const is34 = activeSlots.length < 5;
    for (const k of Object.keys(target)) {
      if (k === 'useSpecialBuildPhase' && is34) continue;
      if (cur[k] !== target[k]) return false;
    }
    return true;
  }

  _applyDefaultRuleProfileToDraft() {
    const all = this._getAllRuleProfiles();
    const def = all.find((p) => p.id === this.ruleProfiles?.defaultId) || all[0];
    if (!def) return;
    Object.assign(this.setupDraft, this._sanitizeRuleProfileRules(def.rules));
  }

  _applyRuleProfile(profile) {
    if (!profile) return;
    const prevTerrain = this.setupDraft.balancedTerrain;
    const prevNumbers = this.setupDraft.balancedNumbers;
    const rules = this._sanitizeRuleProfileRules(profile.rules);
    Object.assign(this.setupDraft, rules);

    if (prevTerrain !== rules.balancedTerrain || prevNumbers !== rules.balancedNumbers) {
      this.app.avoidAdjacentSameResource = this.setupDraft.balancedTerrain;
      this.app.avoidAdjacentExtremeTokens = this.setupDraft.balancedNumbers;
      this.app.shuffleIsland(true, {
        avoidAdjacentSameResource: this.setupDraft.balancedTerrain,
        avoidAdjacentExtremeTokens: this.setupDraft.balancedNumbers,
      });
    }

    this._profilesSaveOpen = false;
    this._renderSetupModal();
    if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
  }

  _createCustomRuleProfile(name) {
    const cleanName = String(name || '').trim().slice(0, 28);
    if (!cleanName) return;
    const id = `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.ruleProfiles.custom.push({
      id,
      name: cleanName,
      rules: this._extractDraftProfileRules(),
    });
    this._saveRuleProfiles();
  }

  _deleteCustomRuleProfile(profileId) {
    if (!profileId || profileId === 'standard') return;
    this.ruleProfiles.custom = (this.ruleProfiles.custom || []).filter((p) => p.id !== profileId);
    if (this.ruleProfiles.defaultId === profileId) {
      this.ruleProfiles.defaultId = 'standard';
    }
    this._saveRuleProfiles();
    this._renderRuleProfilesBar();
  }

  _setDefaultRuleProfile(profileId) {
    const all = this._getAllRuleProfiles();
    if (!all.some((p) => p.id === profileId)) return;
    this.ruleProfiles.defaultId = profileId;
    this._saveRuleProfiles();
    this._renderRuleProfilesBar();
  }

  _syncAdvRulesUI() {
    const body = document.getElementById('setup-adv-rules-body');
    const toggleBtn = document.getElementById('btn-toggle-adv-rules');
    if (body) body.classList.toggle('hidden', !this._advRulesExpanded);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', this._advRulesExpanded ? 'true' : 'false');
  }

  _renderRuleProfilesBar() {
    const bar = document.getElementById('setup-profiles-bar');
    const listEl = document.getElementById('setup-profiles-list');
    const editBtn = document.getElementById('btn-profiles-edit');
    const editHint = document.getElementById('setup-profiles-edit-hint');
    if (!bar || !listEl) return;

    const isGuestLobby = this.mpView === 'lobby' && !this.isNetHost;
    bar.classList.toggle('hidden', isGuestLobby);
    if (isGuestLobby) return;

    const isEdit = Boolean(this._profilesEditMode);
    if (editBtn) {
      editBtn.textContent = isEdit ? t('setupProfilesDone') : t('setupProfilesEdit');
      editBtn.classList.toggle('is-active', isEdit);
    }
    if (editHint) {
      editHint.classList.toggle('hidden', !isEdit);
    }

    const profiles = this._getAllRuleProfiles();
    const defId = this.ruleProfiles?.defaultId || 'standard';
    let anyMatches = false;

    listEl.innerHTML = '';
    for (const prof of profiles) {
      const matches = this._profileMatchesDraft(prof.rules);
      if (matches) anyMatches = true;
      const isDefault = prof.id === defId;

      const pill = document.createElement('div');
      pill.className = 'profile-pill';
      pill.setAttribute('role', 'button');
      pill.setAttribute('tabindex', '0');
      if (isEdit && isDefault) {
        pill.classList.add('is-default-edit');
      } else if (!isEdit && matches) {
        pill.classList.add('is-active');
      }

      if (isDefault && isEdit) {
        const star = document.createElement('span');
        star.className = 'profile-pill-star';
        star.textContent = '★';
        pill.appendChild(star);
      }

      const nameSpan = document.createElement('span');
      nameSpan.textContent = prof.name;
      pill.appendChild(nameSpan);

      const activate = () => {
        if (isEdit) {
          this._setDefaultRuleProfile(prof.id);
        } else {
          this._applyRuleProfile(prof);
        }
      };
      pill.addEventListener('click', activate);
      pill.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });

      if (isEdit && !prof.builtin) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'profile-pill-del';
        delBtn.setAttribute('aria-label', `Delete ${prof.name}`);
        delBtn.innerHTML =
          '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.2h11M6 4.2V2.8h4v1.4M4.2 4.2l.6 9h6.4l.6-9M6.8 6.8v4M9.2 6.8v4"/></svg>';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._deleteCustomRuleProfile(prof.id);
        });
        pill.appendChild(delBtn);
      }

      listEl.appendChild(pill);
    }

    if (!isEdit && !anyMatches) {
      if (this._profilesSaveOpen) {
        const form = document.createElement('form');
        form.className = 'setup-profile-save-form';
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.id = 'inp-profile-name';
        inp.className = 'profile-name-input';
        inp.maxLength = 28;
        inp.autocomplete = 'off';
        inp.placeholder = t('setupProfilesNamePlaceholder');

        const okBtn = document.createElement('button');
        okBtn.type = 'submit';
        okBtn.className = 'profile-save-ok-btn';
        okBtn.textContent = t('setupProfilesSaveConfirm');

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'profile-save-cancel-btn';
        cancelBtn.setAttribute('aria-label', 'Cancel');
        cancelBtn.textContent = '✕';
        cancelBtn.addEventListener('click', () => {
          this._profilesSaveOpen = false;
          this._renderRuleProfilesBar();
        });

        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const name = (inp.value || '').trim().slice(0, 28);
          if (!name) {
            inp.focus();
            return;
          }
          this._createCustomRuleProfile(name);
          this._profilesSaveOpen = false;
          this._renderRuleProfilesBar();
        });

        form.appendChild(inp);
        form.appendChild(okBtn);
        form.appendChild(cancelBtn);
        listEl.appendChild(form);
      } else {
        const saveTrig = document.createElement('button');
        saveTrig.type = 'button';
        saveTrig.className = 'profile-save-trigger-btn';
        saveTrig.textContent = t('setupProfilesSaveBtn');
        saveTrig.addEventListener('click', () => {
          this._profilesSaveOpen = true;
          this._renderRuleProfilesBar();
          const inp = document.getElementById('inp-profile-name');
          if (inp) setTimeout(() => inp.focus(), 10);
        });
        listEl.appendChild(saveTrig);
      }
    }
  }
}
