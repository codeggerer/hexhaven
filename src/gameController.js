import { visibleHistory } from './history.js';
import { createBackup, encodeBackup, encodeVerifiedBackup, decodeVerifiedBackup } from './sessionBackup.js';
// Game Controller für Phase 2: Startwurf, Fragezeichen-Aufdecken, 2W6-Fokuswürfel, 15s-Handel & Bot-KI
import { DicePhysicsEngine } from './dicePhysics.js';
import { playCardSound, playDiceImpact, playRobberThud, playToneChime, setSoundEnabled, isSoundEnabled } from './sound.js';
import { SUPPORTED_LANGS, applyDOMTranslations, isAutoColorName, setLang, t, tColor, tCountWord, tDev, tOrdinal, tRes } from './i18n.js';
import { IslandNet } from './net.js';
import {
  sanitizePlayerName,
  serializeBoardConfig,
  serializeGameStateForPlayer,
  deserializeGameState,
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

const COLOR_ORDER = ['rot', 'blau', 'gelb', 'gruen', 'schwarz', 'weiss'];
const TIMER_OPTIONS = [0, 15, 30, 45, 60, 90, 120];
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
    this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    clearTimeout(this._diceEnlargeTimer);
    this._diceHoldBanner = null;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this._lastDiceExpanded = null;
    this._diceResizeTimer = null;
    this._turnTimerInterval = null;
    this._turnTimerKey = '';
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

    this.userPrefs = this._loadUserPrefs();
    setLang(this.userPrefs.lang);
    applyDOMTranslations();
    setSoundEnabled(this.userPrefs.soundEnabled);
    document.getElementById('game-build-bar')?.classList.toggle('hide-costs', !this.userPrefs.showBuildCosts);
    document.getElementById('game-build-bar')?.classList.toggle('show-counts', Boolean(this.userPrefs.showPieceCounts));
    this.app.setActionBarPosition?.(this.userPrefs.actionBarPos, false);
    this._applyUiScale(this.userPrefs.uiScale);
    this._renderSandboxScenarios();

    // Setup Draft
    const savedDiff = ['easy', 'medium', 'hard', 'pro'].includes(this.userPrefs.botDifficulty)
      ? this.userPrefs.botDifficulty
      : 'medium';
    this.setupDraft = {
      modeKey: '3-4',
      winVp: 10,
      discardLimit: 7,
      turnTimerSec: 0,
      useSpecialBuildPhase: false,
      hideTokensInFounding: true,
      balancedTerrain: true,
      friendlyRobber: false,
      hideBankCounts: false,
      historyMode: 'full',
      botDifficulty: savedDiff,
      slots: [
        { id: 'rot', name: tColor('rot'), isBot: false },
        { id: 'blau', name: tColor('blau'), isBot: true },
        { id: 'gelb', name: tColor('gelb'), isBot: true },
        { id: 'gruen', name: tColor('gruen'), isBot: true },
      ],
    };

    // Modal & Live Trade state
    this.discardDraft = emptyHand();
    this.tradeTab = 'player';
    this.bankGiveRes = 'holz';
    this.bankGetRes = 'erz';
    this.tradeRecipientId = 'ALL'; // 'ALL' = an alle senden, oder einzelne playerId
    this.playerTradeOffer = emptyHand();
    this.playerTradeRequest = emptyHand();
    this.liveTrade = null;
    this.pendingTrades = new Map();
    this.isTradeComposing = false;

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
    this.mpPeerToColor = new Map();
    this.mpColorToPeer = new Map();
    this.mpGuestInfo = null;
    this._resumeSeats = new Map();
    this._disconnectTimers = new Map();
    this._waitingSeats = new Set();
    this._pendingSeatRequests = new Map();
    this._tradeSeq = 0;

    this._initDiceEngine();
    if (import.meta.env.DEV) {
      const button = document.createElement('button');
      button.id = 'btn-home-sandbox'; button.type = 'button'; button.className = 'btn btn-ghost';
      button.textContent = 'Sandbox · Dev';
      document.getElementById('setup-home-hub')?.appendChild(button);
    }
    const overviewButton = document.createElement('button');
    overviewButton.type = 'button'; overviewButton.id = 'btn-overview'; overviewButton.className = 'btn btn-ghost';
    overviewButton.textContent = '◉'; overviewButton.title = t('overviewTitle'); overviewButton.setAttribute('aria-label', t('overviewTitle'));
    overviewButton.setAttribute('aria-pressed', 'false');
    overviewButton.addEventListener('click', () => {
      this.app.setOverviewMode(!this.app.overviewMode);
      overviewButton.setAttribute('aria-pressed', String(this.app.overviewMode));
    });
    document.querySelector('.utility-controls')?.appendChild(overviewButton);
    this._chatMessages = [];
    this._chatUnread = false;
    this._initChatUI();
    window.addEventListener('pagehide', () => this._saveHostGameLocally());
    window.addEventListener('online', () => this._retryReconnectNow());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this._retryReconnectNow(); });
    this._initBackupUI();
    this._initResumeUI();
    this._bindUI();
    this._setupCardStageCallbacks();
    this._checkUrlRoomInvite();

    this.openSetupModal();
  }

  _initBackupUI() {
    const button = document.createElement('button');
    button.id = 'btn-game-save'; button.className = 'btn btn-ghost'; button.type = 'button';
    button.textContent = 'Save / restore game';
    document.querySelector('.settings-list').appendChild(button);
    const historyRule = document.createElement('label'); historyRule.className = 'rule-card';
    historyRule.innerHTML = `<span class="rule-text"><strong data-i18n="historyRuleTitle">${t('historyRuleTitle')}</strong><small data-i18n="historyRuleDesc">${t('historyRuleDesc')}</small></span><input type="checkbox" id="chk-history-mode" class="rule-toggle" checked />`;
    document.querySelector('.settings-list').appendChild(historyRule);
    const setupHistory = historyRule.cloneNode(true); setupHistory.querySelector('input').id = 'chk-setup-history';
    document.querySelector('.setup-rules-grid').appendChild(setupHistory);
    for (const id of ['chk-history-mode', 'chk-setup-history']) document.getElementById(id).onchange = event => this._setHistoryMode(event.target.checked);

    const modal = document.createElement('div'); modal.id = 'modal-game-save'; modal.className = 'modal-backdrop hidden';
    modal.innerHTML = `<section class="modal-card settings-modal-card" role="dialog" aria-modal="true" aria-labelledby="save-title">
      <div class="modal-head"><h2 id="save-title">Save / restore game</h2><button type="button" class="icon-mini-btn" id="btn-close-save" aria-label="Close">✕</button></div>
      <div class="settings-list">
        <p>Host saves contain the full game, including private hands. Keep the export with the host.</p>
        <button type="button" id="btn-export-save" class="btn btn-primary">Export game as Base64</button>
        <button type="button" id="btn-copy-save" class="btn btn-ghost">Copy export</button>
        <button type="button" id="btn-download-save" class="btn btn-ghost">Download export</button>
        <label for="save-data">Paste a Base64 save or JSON export</label><textarea id="save-data" rows="6" spellcheck="false"></textarea>
        <label for="save-file">Or upload an export file</label><input id="save-file" type="file" accept=".txt,.json,.hexhaven,text/plain,application/json" />
        <label for="save-host-color">Your color after restoring</label><select id="save-host-color"></select>
        <button type="button" id="btn-import-save" class="btn btn-primary">Restore into a new room</button>
        <button type="button" id="btn-restore-local" class="btn btn-ghost">Load last locally saved host game</button>
        <p id="save-status" role="status"></p>
      </div></section>`;
    document.body.appendChild(modal);
    const recovery = document.createElement('aside'); recovery.id = 'recovery-requests'; recovery.className = 'recovery-requests hidden'; recovery.setAttribute('aria-live', 'polite');
    document.body.appendChild(recovery);
    const status = (message) => { document.getElementById('save-status').textContent = message; };
    const data = document.getElementById('save-data');
    const colorSelect = document.getElementById('save-host-color');
    for (const id of COLOR_ORDER) { const option = document.createElement('option'); option.value = id; option.textContent = tColor(id); colorSelect.appendChild(option); }
    button.addEventListener('click', () => {
      document.getElementById('btn-export-save').disabled = !this.state || (this.isOnline && !this.isNetHost);
      modal.classList.remove('hidden'); status(this.isNetHost && this.mpRoomCode ? `Room: ${this.mpRoomCode}` : '');
    });
    document.getElementById('btn-close-save').onclick = () => modal.classList.add('hidden');
    document.getElementById('btn-export-save').onclick = async () => {
      try {
        if (this.isOnline && !this.isNetHost) throw new Error('Only the host can export the full game.');
        data.value = await encodeVerifiedBackup(createBackup(this.state, this.app.boardConfig, this.setupDraft));
        await decodeVerifiedBackup(data.value, this.app.assets.boardSlots);
        status('Export generated and SHA-256 verified. Download the file and verify a restore before closing the old host tab.');
      } catch (error) { status(error.message); }
    };
    document.getElementById('btn-copy-save').onclick = async () => {
      try { await navigator.clipboard.writeText(data.value); status('Copied.'); }
      catch { data.focus(); data.select(); status('Select and copy the export with your keyboard.'); }
    };
    document.getElementById('btn-download-save').onclick = () => {
      if (!data.value.trim()) { status('Export the game first.'); return; }
      const url = URL.createObjectURL(new Blob([data.value], { type: 'text/plain' }));
      const link = document.createElement('a'); link.href = url; link.download = 'hexhaven-save.txt'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    document.getElementById('save-file').onchange = async (event) => {
      const file = event.target.files[0]; if (!file) return;
      if (file.size > 10_000_000) { status('Save exceeds 10 MB.'); return; }
      data.value = await file.text(); status('File loaded. Select your color, then restore.');
    };
    document.getElementById('btn-restore-local').onclick = () => {
      try { data.value = localStorage.getItem('hexhaven.hostSave') || ''; status(data.value ? 'Saved game loaded. Select your color, then restore.' : 'No locally saved host game.'); }
      catch { status('Local storage is unavailable.'); }
    };
    document.getElementById('btn-import-save').onclick = async () => {
      const importButton = document.getElementById('btn-import-save'); importButton.disabled = true;
      try { await this._restoreGameBackup(data.value, colorSelect.value); modal.classList.add('hidden'); this.closeSettingsModal(); }
      catch (error) { status(error.message); }
      finally { importButton.disabled = false; }
    };
  }

  _initResumeUI() {
    const panel = document.createElement('div'); panel.id = 'saved-session-actions';
    panel.className = 'settings-list'; panel.setAttribute('aria-label', 'Saved games');
    document.getElementById('setup-home-hub').appendChild(panel);
    const room = document.createElement('button'); room.id = 'btn-current-room';
    room.type = 'button'; room.className = 'btn btn-ghost hidden';
    room.onclick = async () => {
      try { await navigator.clipboard.writeText(this.mpRoomCode); room.textContent = `Room ${this.mpRoomCode} · Copied`; }
      catch { room.textContent = `Room ${this.mpRoomCode}`; }
    };
    document.querySelector('.utility-controls').appendChild(room);
  }

  _renderResumeUI() {
    const panel = document.getElementById('saved-session-actions');
    if (!panel) return;
    panel.replaceChildren();
    const add = (id, label, action) => {
      const button = document.createElement('button'); button.id = id; button.type = 'button';
      button.className = 'btn btn-ghost'; button.textContent = label;
      button.onclick = async () => {
        button.disabled = true;
        try { await action(); }
        catch (error) { const status = document.createElement('p'); status.role = 'status'; status.textContent = error.message; panel.appendChild(status); }
        finally { button.disabled = false; }
      };
      panel.appendChild(button);
    };
    try {
      const guest = JSON.parse(localStorage.getItem('hexhaven.resumeRoom') || 'null');
      if (guest && /^\d{6}$/.test(guest.code)) add('btn-resume-guest', `Reconnect to room ${guest.code}`, async () => {
        this.setupPlayTab = 'online'; this._renderSetupModal();
        document.getElementById('input-mp-join-code').value = guest.code;
        document.getElementById('mp-code-panel').classList.remove('hidden');
        await this._mpJoinByCode(guest.code);
      });
      const solo = localStorage.getItem('hexhaven.soloSave');
      if (solo) add('btn-resume-solo', 'Resume offline game', () => this._restoreGameBackup(solo, null, { offline: true }));
      const host = JSON.parse(localStorage.getItem('hexhaven.hostSession') || 'null');
      if (host?.backup && /^\d{6}$/.test(host.code)) add('btn-resume-host', `Resume hosting room ${host.code}`, () => this._restoreGameBackup(host.backup, host.color, { session: host }));
    } catch { /* Saved games are optional when browser storage is unavailable. */ }
  }

  _setHistoryMode(full) {
    if (this.isOnline && !this.isNetHost) return;
    const mode = full ? 'full' : 'recent'; this.setupDraft.historyMode = mode;
    if (this.isGameActive && this.state) { this.state.historyMode = mode; this._renderTurnFeed(); this._mpBroadcastGameState(); this._saveHostGameLocally(); }
    this._renderSettingsModal();
    if (!this.isGameActive) this._renderSetupModal();
  }

  _saveHostGameLocally() {
    if (!this.isGameActive || !this.state || this.isSandboxScenarioPreview || (this.isOnline && !this.isNetHost)) return;
    try {
      const backup = this._exportGameBackup();
      if (!this.isOnline) localStorage.setItem('hexhaven.soloSave', backup);
      else {
        localStorage.setItem('hexhaven.hostSave', backup);
        localStorage.setItem('hexhaven.hostSession', JSON.stringify({ backup, code: this.mpRoomCode,
          color: this.localPlayerId, reservations: [...this._resumeSeats].map(([token, human]) => [token, { colorId: human.colorId, name: human.name }]) }));
      }
    } catch { /* Export remains available if storage is full or disabled. */ }
  }

  _exportGameBackup() {
    if (this.isOnline && !this.isNetHost) throw new Error('Only the host can export the full game.');
    return encodeBackup(createBackup(this.state, this.app.boardConfig, this.setupDraft));
  }

  async _restoreGameBackup(text, hostColor, { offline = false, session = null } = {}) {
    if (!this.app.assetsReady) await this.app.assetsReadyPromise;
    const backup = await decodeVerifiedBackup(text, this.app.assets.boardSlots);
    if (!offline && !backup.state.players[hostColor]) throw new Error('Choose a color present in the saved game.');
    if (!this.app.assetsReady) await this.app.assetsReadyPromise;
    this._cancelBot(); this._stopTurnTimer(); this._closeTradeUI(); this._mpLeaveRoom();
    const net = offline ? null : this._ensureNet();
    const code = offline ? null : session?.code || net.generateRoomCode();
    if (net) this.mpNetKind = await net.hostRoom(code);
    this._restoredBackupInfo = { turn: backup.state.turnNumber, phase: backup.state.phase, integrityVerified: backup.integrityVerified };
    this.state = backup.state;
    if (!offline) this.state.players[hostColor].isBot = false;
    this.setupDraft = { ...this.setupDraft, ...backup.setupDraft, modeKey: this.state.modeKey,
      slots: this.state.playerOrder.map(id => ({ id, name: this.state.players[id].name, isBot: this.state.players[id].isBot })) };
    this.isOnline = !offline; this.isNetHost = !offline; this.isGameActive = true; this.isIntroAnimating = false; this.isRollingDice = false; this.isRevealingTokens = false;
    this._matchSeq++; this._diceHoldUntil = 0; this._starterBannerHold = null; this._visualTurnPid = null;
    this.mpRoomCode = code; this.localPlayerId = offline ? null : hostColor; this.mpView = null;
    this._restoredRoom = !offline; this._restoredGuestMode = offline ? null : 'wait'; this._recoveryPanelDismissed = false;
    if (!offline) {
      this.mpHumans = [{ peerId: net.selfId, colorId: hostColor, name: this.state.players[hostColor].name, isHost: true }];
      this.mpPeerToColor.set(net.selfId, hostColor); this.mpColorToPeer.set(hostColor, net.selfId);
      for (const [token, saved] of session?.reservations || []) {
        if (!this.state.players[saved.colorId] || saved.colorId === hostColor) continue;
        const human = { ...saved, peerId: null, disconnected: true, isHost: false };
        this._resumeSeats.set(token, human); this.mpHumans.push(human);
      }
      for (const id of this.state.playerOrder) if (id !== hostColor && (!this.state.players[id].isBot || this.mpHumans.some(h => h.colorId === id))) {
        this.state.players[id].isBot = false; this._scheduleSeatBot(id);
      }
    }
    this.closeSetupModal(); this._hideAllModals();
    if (this.app.modeKey !== this.state.modeKey) this.app.switchBoardMode(this.state.modeKey, true);
    this.app.clearPlacedPieces(false);
    this.app.shuffleIsland(false, { boardConfig: backup.boardConfig, hideTokens: !this.state.tokensRevealed });
    for (const [id, road] of this.state.roads) this.app.animatePlaceRoad(road.playerId, id, false);
    for (const [id, building] of this.state.settlements) {
      if (building.kind === 'city') this.app.animateUpgradeCity(building.playerId, id, building.variant, false);
      else this.app.animatePlaceSettlement(building.playerId, id, building.variant, false);
    }
    this.app.placeRobberAtHex(this.state.robberHexId, false);
    this.app.setGameModeActive(true); this.app.cardStage?.setLocalPlayerId(this.localPlayerId);
    this.turnFeedGroups = structuredClone(this.state.publicHistory || []);
    this.diceEngine?.resetBoard(this.state.lastDice ? [this.state.lastDice.d1, this.state.lastDice.d2] : [3, 4]);
    this._syncToolForPhase(); this.renderAll(); this._renderRecoveryRequests();
    this._processDiscardQueue(); this._maybeRunBotTurn();
  }

  _scheduleSeatBot(colorId) {
    clearTimeout(this._disconnectTimers.get(colorId)); this._disconnectTimers.delete(colorId); this._waitingSeats.add(colorId);
    if (this._restoredRoom && this._restoredGuestMode === 'wait') return;
    if (this._restoredRoom && this._restoredGuestMode === 'bots') {
      this.state.players[colorId].isBot = true;
      return;
    }
    this._disconnectTimers.set(colorId, setTimeout(() => {
      this._disconnectTimers.delete(colorId);
      if (!this.isNetHost || !this.state?.players[colorId] || !this._waitingSeats.has(colorId)) return;
      this.state.players[colorId].isBot = true;
      this._mpBroadcastGameState(); this.renderAll(); this._processDiscardQueue(); this._maybeRunBotTurn();
    }, 60000));
  }

  _setRestoredGuestMode(mode) {
    if (!this.isNetHost || !this._restoredRoom || !this.state || !['wait', 'bots'].includes(mode)) return;
    this._cancelBot();
    this._restoredGuestMode = mode;
    for (const id of this._waitingSeats) {
      if (this.mpColorToPeer.has(id) || !this.state.players[id]) continue;
      clearTimeout(this._disconnectTimers.get(id)); this._disconnectTimers.delete(id);
      this.state.players[id].isBot = mode === 'bots';
    }
    this._mpBroadcastGameState(); this._syncToolForPhase(); this.renderAll(); this._renderRecoveryRequests();
    this._processDiscardQueue(); this._maybeRunBotTurn();
  }

  _renderRecoveryRequests() {
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('recovery-requests'); if (!panel) return;
    const requests = [...this._pendingSeatRequests.entries()];
    const hasOpenHumanSeat = Boolean(
      this.state?.playerOrder?.some((id) => id !== this.localPlayerId && !this.state.players[id]?.isBot && !this.mpColorToPeer.has(id))
      || this.mpHumans?.some((h) => !h.isHost && h.disconnected)
    );
    if (this._restoredRoom && !requests.length && !hasOpenHumanSeat) {
      this._restoredRoom = false;
    }
    const shouldHide = !this.isNetHost || this._recoveryPanelDismissed || (!requests.length && !this._restoredRoom);
    panel.classList.toggle('hidden', shouldHide);
    if (shouldHide) return;
    const receipt = this._restoredBackupInfo;
    panel.innerHTML = `<div class="recovery-head"><strong>Restored room: ${this._escapeHtml(this.mpRoomCode)}</strong><button type="button" class="icon-mini-btn recovery-close-btn" id="btn-recovery-close" aria-label="Hide recovery panel">✕</button></div>${receipt ? `<p>Imported turn ${receipt.turn} · ${this._escapeHtml(receipt.phase)} · ${receipt.integrityVerified ? 'SHA-256 verified' : 'Legacy save without checksum'}. Compare the board and private hands before closing the old host tab.</p>` : ''}<p>Share the room code. Assign each returning player a color below. ${this._restoredGuestMode === 'wait' ? 'Waiting for guests without a time limit.' : 'Unoccupied saved human seats are controlled by bots.'} Returning guests can still reclaim their seats.</p>`;
    const closeBtn = panel.querySelector('#btn-recovery-close');
    if (closeBtn) {
      closeBtn.onclick = () => {
        this._recoveryPanelDismissed = true;
        this._renderRecoveryRequests();
      };
    }
    if (this._restoredRoom) {
      const controls = document.createElement('div'); controls.className = 'recovery-row';
      controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', 'Unoccupied player seats');
      for (const [mode, label] of [['wait', 'Wait for guests'], ['bots', 'Make remaining players bots']]) {
        const button = document.createElement('button'); button.type = 'button'; button.id = `btn-recovery-${mode}`;
        button.className = `btn ${this._restoredGuestMode === mode ? 'btn-primary' : 'btn-ghost'}`; button.textContent = label;
        button.setAttribute('aria-pressed', String(this._restoredGuestMode === mode));
        button.onclick = () => this._setRestoredGuestMode(mode); controls.appendChild(button);
      }
      panel.appendChild(controls);
    }
    for (const [peerId, request] of requests) {
      const row = document.createElement('div'); row.className = 'recovery-row';
      const label = document.createElement('span'); label.textContent = request.name;
      const select = document.createElement('select');
      for (const id of this.state.playerOrder) if (id !== this.localPlayerId && !this.mpColorToPeer.has(id)) {
        const option = document.createElement('option'); option.value = id; option.textContent = `${tColor(id)} · ${this.state.players[id].name}`; select.appendChild(option);
      }
      const accept = document.createElement('button'); accept.type = 'button'; accept.className = 'btn btn-primary'; accept.textContent = 'Assign seat'; accept.disabled = !select.options.length;
      accept.onclick = () => {
        const id = select.value; if (!id || this.mpColorToPeer.has(id)) return;
        clearTimeout(this._disconnectTimers.get(id)); this._waitingSeats.delete(id);
        const human = { peerId, colorId: id, name: this.state.players[id].name, isHost: false };
        this.mpHumans = this.mpHumans.filter(person => person.colorId !== id);
        for (const [token, person] of this._resumeSeats) if (person.colorId === id) this._resumeSeats.delete(token);
        this.mpHumans.push(human); if (request.token) this._resumeSeats.set(request.token, human);
        this.mpPeerToColor.set(peerId, id); this.mpColorToPeer.set(id, peerId); this.state.players[id].isBot = false;
        this._pendingSeatRequests.delete(peerId); this._cancelBot(); this._mpBroadcastGameState(null, peerId); this._mpBroadcastGameState(); this.renderAll(); this._renderRecoveryRequests(); this._maybeRunBotTurn();
      };
      row.append(label, select, accept); panel.appendChild(row);
    }
  }

  _initChatUI() {
    const utilBar = document.querySelector('.utility-controls');
    if (utilBar && !document.getElementById('btn-toggle-chat')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-toggle-chat';
      btn.className = 'btn btn-ghost btn-chat-toggle';
      btn.title = 'Chat';
      btn.setAttribute('aria-label', 'Chat');
      btn.setAttribute('aria-expanded', 'false');
      btn.innerHTML = '💬<span id="chat-unread-dot" class="chat-unread-dot hidden"></span>';
      btn.addEventListener('click', () => {
        const panel = document.getElementById('chat-panel');
        if (!panel) return;
        const willOpen = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !willOpen);
        btn.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) {
          this._chatUnread = false;
          document.getElementById('chat-unread-dot')?.classList.add('hidden');
          this._renderChat();
          document.getElementById('chat-input')?.focus();
        }
      });
      utilBar.appendChild(btn);
    }
    document.getElementById('btn-chat-close')?.addEventListener('click', () => {
      document.getElementById('chat-panel')?.classList.add('hidden');
      document.getElementById('btn-toggle-chat')?.setAttribute('aria-expanded', 'false');
    });
    document.getElementById('chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('chat-input');
      if (!input) return;
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      this._sendChatMessage(text);
    });
  }

  _sendChatMessage(rawText) {
    const text = String(rawText || '').trim().slice(0, 160);
    if (!text || !this.isGameActive || !this.state) return;
    if (this.isOnline && !this.isNetHost) {
      this.net?.sendAction({ act: 'chat', text });
      return;
    }
    const pid = this.localPlayerId || this.getVisualActivePlayerId();
    const p = this.state.players?.[pid];
    const entry = {
      pid,
      name: p?.name || t('defaultPlayerName'),
      hex: p?.hex || '#e8a838',
      text,
    };
    this._pushChatMessage(entry);
    if (this.isOnline && this.isNetHost) {
      this.net?.broadcastFx({ fx: 'chat_msg', msg: entry });
    }
  }

  _pushChatMessage(entry) {
    if (!entry || !entry.text) return;
    this._chatMessages.push({
      pid: entry.pid || null,
      name: String(entry.name || '').slice(0, 32),
      hex: entry.hex || '#e8a838',
      text: String(entry.text || '').slice(0, 160),
    });
    if (this._chatMessages.length > 60) {
      this._chatMessages.shift();
    }
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('chat-panel');
    if (panel?.classList.contains('hidden')) {
      this._chatUnread = true;
      document.getElementById('chat-unread-dot')?.classList.remove('hidden');
    } else {
      this._renderChat();
    }
  }

  _renderChat() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('chat-messages');
    if (!box) return;
    if (!this._chatMessages.length) {
      box.innerHTML = '<div class="chat-msg-empty">No messages yet.</div>';
      return;
    }
    box.innerHTML = this._chatMessages
      .map(
        (m) =>
          `<div class="chat-msg"><span class="chat-msg-dot" style="background:${this._escapeHtml(m.hex)}"></span><span><strong>${this._escapeHtml(m.name)}:</strong> ${this._escapeHtml(m.text)}</span></div>`
      )
      .join('');
    box.scrollTop = box.scrollHeight;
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
    if (!this.isGameActive || !this.state || this.isIntroAnimating || this.isRevealingTokens || this.isRollingDice) {
      return false;
    }
    const active = getActivePlayer(this.state);
    if (this._waitingSeats.has(active?.id)) return false;
    if (!active || active.isBot) return false;
    if (this.isOnline) {
      return active.id === this.localPlayerId;
    }
    return true;
  }

  _initDiceEngine() {
    const canvas = document.getElementById('dice-canvas');
    if (!canvas) return;
    this.diceEngine = new DicePhysicsEngine(canvas, {
      diceCount: 2,
      holdEnabled: false,
      onImpact: (kind, intensity) => playDiceImpact(kind, intensity),
      onCupStateChange: () => this._syncDiceStage(),
      onTrayClick: () => this.onDiceRollClick(),
    });
    this.diceEngine.resetBoard([3, 4]);
  }

  _setupCardStageCallbacks() {
    const cs = this.app.cardStage;
    if (!cs) return;

    cs.onAwardClick = (awardType) => {
      if (!this.state || (!this.isGameActive && !this.isSandboxScenarioPreview)) return;
      cs.showAwardCardInspect(awardType, this.state);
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
        else if (!canPhase || !isTurn) reason = t('devReasonTurnWindow');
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
          playToneChime([494, 659], 0.14, 0.06);
        }
        return;
      }
      if (!this.isGameActive) return;
      const pid = getTurnOwnerId(this.state);
      this._playDevCardInteractive(pid, card);
    };

    cs.onHandResourceClick = (res, idx, wasSelected = false) => {
      if ((!this.isGameActive && !this.isSandboxScenarioPreview) || !this.state) return;
      const discardModal = document.getElementById('modal-discard');
      if (discardModal && !discardModal.classList.contains('hidden') && this.state.discardQueue.length > 0) {
        const head = this._localDiscardEntry();
        const p = this.state.players[head.playerId];
        const have = p?.resources[res] || 0;
        const cur = this.discardDraft[res] || 0;
        const sum = totalCards(this.discardDraft);
        if (wasSelected && cur > 0) {
          this.discardDraft[res] = cur - 1;
        } else if (sum < head.required && cur < have) {
          this.discardDraft[res] = cur + 1;
        } else if (cur > 0) {
          this.discardDraft[res] = cur - 1;
        }
        this._renderDiscardRows(head.playerId, head.required);
        return;
      }

      const tradeModal = document.getElementById('modal-trade');
      if (tradeModal?.classList.contains('hidden') && this.state.phase === 'main' && this._isLocalHumanTurn() && !this.isTradeComposing) this.openTradeModal();
      if (tradeModal && !tradeModal.classList.contains('hidden') && this.isTradeComposing) {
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
        playToneChime([587, 784], 0.12, 0.06);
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
        cs?.animateAwardTransfer('longestRoad', prevRoadId, this.state.longestRoadPlayerId, this.state);
      }
      out.awardRoad = { prev: prevRoadId, next: this.state.longestRoadPlayerId };
    }
    if (this.state.largestArmyPlayerId && this.state.largestArmyPlayerId !== prevArmyId) {
      if (skipAnim) {
        cs?.holdAwardTransfer('largestArmy', prevArmyId);
      } else {
        cs?.animateAwardTransfer('largestArmy', prevArmyId, this.state.largestArmyPlayerId, this.state);
      }
      out.awardArmy = { prev: prevArmyId, next: this.state.largestArmyPlayerId };
    }
    return out;
  }

  _runPostPlayDevAwards(awards, onDone) {
    const cs = this.app.cardStage;
    if (awards?.awardArmy) {
      cs?.animateAwardTransfer('largestArmy', awards.awardArmy.prev, awards.awardArmy.next, this.state, {
        onComplete: () => {
          if (awards.awardRoad) {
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
        ev = { kind: 'move_robber', pid, hexId: id, autoStolen: res.autoStolen || null };
      }
    }

    if (res.ok) {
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
    setTimeout(() => {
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

  _loadUserPrefs() {
    const defaults = {
      soundEnabled: true,
      showBuildCosts: false,
      showPieceCounts: false,
      showTurnFeed: true,
      keepBadgesOnScreen: true,
      actionBarPos: 'right',
      lang: 'en',
      playerName: '',
      uiScale: 100,
    };
    try {
      const raw = localStorage.getItem('inselbauer_prefs_v1');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        soundEnabled: parsed.soundEnabled !== undefined ? Boolean(parsed.soundEnabled) : true,
        showBuildCosts: Boolean(parsed.showBuildCosts),
        showPieceCounts: Boolean(parsed.showPieceCounts),
        showTurnFeed: parsed.showTurnFeed !== undefined ? Boolean(parsed.showTurnFeed) : true,
        keepBadgesOnScreen: parsed.keepBadgesOnScreen !== undefined ? Boolean(parsed.keepBadgesOnScreen) : true,
        actionBarPos: parsed.actionBarPos === 'bottom' ? 'bottom' : 'right',
        lang: SUPPORTED_LANGS.includes(parsed.lang) ? parsed.lang : 'en',
        playerName: typeof parsed.playerName === 'string' ? parsed.playerName.slice(0, 16) : '',
        uiScale: Math.max(50, Math.min(200, Math.round(Number(parsed.uiScale) || 100))),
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
      this._syncActionBoxCenter('trade-proposal-popup', { minMaxH: this._pendingTradeComposeMaxH || 0 });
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
      if (this.state.phase === 'discard' && this.state.discardQueue.length > 0 && !document.getElementById('modal-discard')?.classList.contains('hidden')) {
        const head = this.state.discardQueue[0];
        this._renderDiscardRows(head.playerId, head.required);
      }
      if (this.state.phase === 'gameover') {
        this._showGameOverModal();
      }
    }
  }

  openSettingsModal() {
    if (document.getElementById('modal-settings')?.classList.contains('hidden')) this._settingsReturnFocus = document.activeElement;
    this._renderSettingsModal();
    document.getElementById('modal-settings')?.classList.remove('hidden');
    document.getElementById('btn-close-settings')?.focus({ preventScroll: true });
  }

  closeSettingsModal() {
    document.getElementById('modal-settings')?.classList.add('hidden');
    if (this._settingsReturnFocus?.isConnected && this._settingsReturnFocus.getClientRects().length) this._settingsReturnFocus.focus({ preventScroll: true });
  }

  _renderSettingsModal() {
    const history = document.getElementById('chk-history-mode');
    if (history) { history.checked = (this.state?.historyMode || this.setupDraft?.historyMode || 'full') === 'full'; history.disabled = this.isOnline && !this.isNetHost; }
    const langSel = document.getElementById('sel-pref-lang');
    if (langSel) langSel.value = this.userPrefs.lang;
    const setupLangSel = document.getElementById('sel-setup-lang');
    if (setupLangSel) setupLangSel.value = this.userPrefs.lang;
    const soundChk = document.getElementById('chk-pref-sound');
    if (soundChk) soundChk.checked = Boolean(this.userPrefs.soundEnabled);
    const costsChk = document.getElementById('chk-pref-show-costs');
    if (costsChk) costsChk.checked = Boolean(this.userPrefs.showBuildCosts);
    const countsChk = document.getElementById('chk-pref-show-counts');
    if (countsChk) countsChk.checked = Boolean(this.userPrefs.showPieceCounts);
    const feedChk = document.getElementById('chk-pref-turn-feed');
    if (feedChk) feedChk.checked = Boolean(this.userPrefs.showTurnFeed);
    const badgesChk = document.getElementById('chk-pref-keep-badges');
    if (badgesChk) badgesChk.checked = this.userPrefs.keepBadgesOnScreen !== false;
    const camMode = this.app.camViewMode || 'angle';
    document.querySelectorAll('.pref-cam-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.camMode === camMode);
    });
    const barPos = this.userPrefs.actionBarPos === 'right' ? 'right' : 'bottom';
    document.querySelectorAll('.pref-barpos-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.barPos === barPos);
    });
    const scaleVal = document.getElementById('val-pref-scale');
    if (scaleVal) {
      scaleVal.textContent = `${Math.max(50, Math.min(200, Math.round(Number(this.userPrefs.uiScale) || 100)))}%`;
    }
  }

  _buildScalePreviewSampleState() {
    const modeKey = this.app.modeKey || '3-4';
    const colors = this.app.assets.boardSlots?.playerColors || {};
    const slotIds = modeKey === '5-6' ? ['rot', 'blau', 'gelb', 'gruen', 'schwarz', 'weiss'] : ['rot', 'blau', 'gelb', 'gruen'];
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
    const opp2 = sample.playerOrder[2] || 'gelb';
    const opp3 = sample.playerOrder[3] || 'gruen';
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
    const opp2Id = sampleState.playerOrder[2] || 'gelb';
    const opp2 = sampleState.players[opp2Id];
    const opp3Id = sampleState.playerOrder[3] || 'gruen';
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

    // 2. Top-left timer (3D dice canvas is synced right after overlay becomes visible)
    const timerBox = document.getElementById('usp-timer-box');
    if (timerBox) timerBox.textContent = '45s';

    // 3. Bottom-left activity log matching _renderTurnFeed() HTML/CSS 1:1
    const feedBox = document.getElementById('usp-feed-box');
    if (feedBox) {
      const sampleGroups = [
        opp2 && {
          name: opp2.name || tColor(opp2Id),
          hex: opp2.hex || '#eab308',
          isPrev: true,
          items: [
            t('feedRolled', { sum: 9 }),
            t('feedBuiltRoad'),
          ],
        },
        opp3 && {
          name: opp3.name || tColor(opp3Id),
          hex: opp3.hex || '#22c55e',
          isPrev: true,
          items: [
            t('feedRolled', { sum: 5 }),
            t('feedBuiltSettle'),
          ],
        },
        opp1 && {
          name: opp1.name || tColor(opp1Id),
          hex: opp1.hex || '#2563eb',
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
          name: me?.name || tColor(meId),
          hex: me?.hex || '#d11a1a',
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
      feedBox.innerHTML = sampleGroups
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
                <span class="tf-dot" style="background:${grp.hex};box-shadow:0 0 6px ${grp.hex}"></span>
                <span>${this._escapeHtml(grp.name)} · ${grp.setup ? t('historySetup') : t('historyTurn', { n: grp.turn ?? this.state.turnNumber })}</span>
              </div>
              <div class="tf-turn-items">${itemLines.join('')}</div>
            </div>
          `;
        })
        .join('');
    }

    // 4. Action / build dock clone (Road / Settlement / City / Dev / Trade / End Turn)
    const dockWrap = document.getElementById('usp-dock-wrap');
    const dockClone = document.getElementById('usp-dock-clone');
    const isRight = this.userPrefs.actionBarPos === 'right';
    dockWrap?.classList.toggle('bar-right', isRight);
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
            return `<button type="button" class="player-chip"><span class="swatch" style="background:${p.hex}"></span><span>${p.name}</span></button>`;
          }),
      ].join('');
      const wantHtml = RESOURCES.map((r) => {
        const rLabel = tRes(r).label;
        const src = cardThumbs[r] || '';
        const selected = r === 'erz';
        return `
          <div class="want-card-wrap">
            <div class="want-card-stage">
              <button type="button" class="want-card-btn${selected ? ' selected' : ''}">
                ${src ? `<img src="${src}" alt="${rLabel}" />` : `<span>${RESOURCE_META[r].icon}</span>`}
              </button>
              ${selected ? '<span class="want-count-badge">1×</span><button type="button" class="want-minus-btn">−</button>' : ''}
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
        <div class="ite-want-picker">${wantHtml}</div>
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

  _saveUiScalePreview() {
    const finalScale = Math.max(50, Math.min(200, Math.round(Number(this._previewScaleDraft) || 100)));
    this.userPrefs.uiScale = finalScale;
    this._saveUserPrefs();
    this._applyUiScale(finalScale);

    document.getElementById('ui-scale-preview-overlay')?.classList.add('hidden');
    const badgeHost = document.getElementById('usp-badges');
    if (badgeHost) badgeHost.innerHTML = '';
    const bgImg = document.getElementById('usp-bg-img');
    if (bgImg) bgImg.removeAttribute('src');
    this.isUiScalePreview = false;
    this._previewSampleState = null;

    this.openSettingsModal();
  }

  _syncQuitButtonUI() {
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
    this._mpLeaveRoom();
    this.isOnline = false;
    this.isNetHost = false;
    this.localPlayerId = null;
    this.app.cardStage?.setLocalPlayerId(null);
    this._cancelBot();
    this._stopTurnTimer();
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
    this.state = null;
    this._resetTurnFeed();
    document.getElementById('phase-banner')?.classList.add('hidden');
    document.getElementById('victory-intro-overlay')?.classList.add('hidden');
    this._hideAllModals();
    this.app.isSandboxMode = false;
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
    this.setupPlayTab = 'home';
    this._syncQuitButtonUI();
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
    applyDOMTranslations();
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
    this._clearLiveTrade();
    this._renderSetupModal();
    document.getElementById('modal-setup').classList.remove('hidden');
  }

  closeSetupModal() {
    document.getElementById('modal-setup').classList.add('hidden');
  }

  _mpClampCapacity(modeKey, curCap) {
    const minC = modeKey === '5-6' ? 5 : 3;
    const maxC = modeKey === '5-6' ? 6 : 4;
    return Math.max(minC, Math.min(maxC, curCap || minC));
  }

  _mpGetLobbySeats() {
    if (this.mpView === 'lobby' && !this.isNetHost && this.mpGuestInfo?.seats) {
      return this.mpGuestInfo.seats;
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
    while (seats.length < cap) {
      const nextColor = COLOR_ORDER.find((c) => !usedColors.has(c)) || 'weiss';
      usedColors.add(nextColor);
      seats.push({
        id: nextColor,
        name: tColor(nextColor),
        isBot: true,
        isHost: false,
        peerId: null,
      });
    }
    return seats;
  }

  _ensureSlotsMatchMode() {
    const pushSlot = () => {
      const used = new Set(this.setupDraft.slots.map((s) => s.id));
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'weiss';
      this.setupDraft.slots.push({
        id: nextColor,
        name: tColor(nextColor),
        isBot: true,
      });
    };
    if (this.setupDraft.modeKey === '5-6') {
      while (this.setupDraft.slots.length < 5) pushSlot();
      while (this.setupDraft.slots.length > 6) this.setupDraft.slots.pop();
    } else {
      while (this.setupDraft.slots.length < 3) pushSlot();
      while (this.setupDraft.slots.length > 4) this.setupDraft.slots.pop();
    }
  }

  _renderSetupModal() {
    this._renderResumeUI();
    this._ensureSlotsMatchMode();
    const inLobby = this.mpView === 'lobby';
    const isGuestLobby = inLobby && !this.isNetHost;
    const history = document.getElementById('chk-setup-history');
    if (history) { history.checked = (this.mpGuestInfo?.historyMode || this.setupDraft.historyMode || 'full') === 'full'; history.disabled = isGuestLobby; }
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
    document.getElementById('setup-online-hub')?.classList.toggle('hidden', !isOnlineHub);
    document.getElementById('setup-lobby-banner')?.classList.toggle('hidden', !inLobby);
    document.getElementById('setup-config-section')?.classList.toggle('hidden', isHome || isOnlineHub || isGuestLobby);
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
      const guestSummary = document.getElementById('mp-guest-summary');
      hostVisRow?.classList.toggle('hidden', isGuestLobby);
      guestSummary?.classList.toggle('hidden', !isGuestLobby);

      document.querySelectorAll('.mp-vis-btn').forEach((b) => {
        b.classList.toggle('active', (b.dataset.vis === 'public') === this.mpIsPublic);
      });

      if (isGuestLobby && this.mpGuestInfo) {
        const g = this.mpGuestInfo;
        const visPill = document.getElementById('mp-guest-vis-pill');
        if (visPill) visPill.textContent = g.isPublic ? t('mpPublic') : t('mpPrivate');
        const rulesText = document.getElementById('mp-guest-rules-text');
        if (rulesText) {
          rulesText.textContent = t('mpGuestSummary', {
            mode: g.modeKey === '5-6' ? t('mode56Label') : t('mode34Label'),
            vp: g.winVp,
            terrain: g.balancedTerrain ? t('terrainBalanced') : t('terrainRandom'),
          });
        }
      }

      const seats = this._mpGetLobbySeats();
      const humanCount = seats.filter((s) => !s.isBot).length;
      const startBtn = document.getElementById('btn-mp-start');
      if (isGuestLobby) {
        startBtn?.classList.add('hidden');
      } else {
        startBtn?.classList.remove('hidden');
        if (startBtn) startBtn.disabled = humanCount < 2;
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
    document.getElementById('chk-hide-tokens').checked = this.setupDraft.hideTokensInFounding;
    document.getElementById('chk-friendly-robber').checked = this.setupDraft.friendlyRobber;
    document.getElementById('chk-hide-bank').checked = this.setupDraft.hideBankCounts;
    const activeSlots = inLobby ? this._mpGetLobbySeats() : this.setupDraft.slots;
    const is34 = this.setupDraft.modeKey !== '5-6' && activeSlots.length < 5;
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

    const diffKey = ['easy', 'medium', 'hard', 'pro'].includes(this.setupDraft.botDifficulty)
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

    const countBtns = document.getElementById('setup-count-btns');
    countBtns?.classList.toggle('hidden', isGuestLobby);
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
      rot: '#c91a09',
      blau: '#0055bf',
      gelb: '#f2cd37',
      gruen: '#237841',
      schwarz: '#1b2a34',
      weiss: '#f4f4f4',
    };

    activeSlots.forEach((slot) => {
      const row = document.createElement('div');
      row.className = 'setup-slot-row';
      const cInfo = colors[slot.id] || { hex: FALLBACK_HEX[slot.id] || '#c91a09', name: slot.id };
      const cName = tColor(slot.id);

      const colorBtn = document.createElement('button');
      colorBtn.type = 'button';
      colorBtn.className = 'slot-color-btn';
      colorBtn.style.background = cInfo.hex;
      if (isGuestLobby || (inLobby && slot.isBot)) {
        colorBtn.disabled = true;
      } else {
        colorBtn.title = t('slotChangeColor', { color: cName });
        colorBtn.addEventListener('click', () => {
          if (inLobby) {
            const hObj = this.mpHumans.find((h) => h.peerId === slot.peerId);
            if (!hObj) return;
            const usedHumanColors = new Set(this.mpHumans.map((h) => h.colorId));
            const curIdx = COLOR_ORDER.indexOf(hObj.colorId);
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

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'slot-name-input';
      nameInput.maxLength = 18;
      nameInput.value = slot.name;
      if (inLobby) {
        nameInput.readOnly = true;
      } else {
        nameInput.addEventListener('input', (e) => {
          slot.name = e.target.value;
        });
      }

      if (inLobby) {
        const badge = document.createElement('span');
        const isYou = this.net?.selfId && slot.peerId === this.net.selfId;
        badge.className = `slot-role-pill${isYou ? ' is-you' : ''}`;
        badge.textContent = slot.isBot
          ? t('mpBotTag')
          : slot.isHost
          ? isYou
            ? `${t('mpHostTag')} (${t('mpYouTag')})`
            : t('mpHostTag')
          : isYou
          ? t('mpYouTag')
          : t('slotHuman');
        row.append(colorBtn, nameInput, badge);
      } else {
        const badge = document.createElement('span');
        badge.className = `slot-role-pill${slot.isBot ? '' : ' is-you'}`;
        badge.textContent = slot.isBot ? t('slotBot') : t('slotHuman');
        row.append(colorBtn, nameInput, badge);
      }
      list.appendChild(row);
    });
  }

  async startSandboxMode() {
    if (!import.meta.env.DEV) return;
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
    this._clearLiveTrade();
    this.isGameActive = false;
    this.isRevealingTokens = false;
    this.isIntroAnimating = false;
    this.isRollingDice = false;
    this._starterBannerHold = null;
    this._visualTurnPid = null;
    this.isSandboxScenarioPreview = false;
    this.state = null;
    this._resetTurnFeed();
    document.getElementById('phase-banner')?.classList.add('hidden');
    this.closeSetupModal();
    this._hideAllModals();
    this.app.isSandboxMode = true;
    this.app.setTokensHidden(false);
    this.app.setGameModeActive(false);
    this.app.clearPlacedPieces();
    this.app.refreshBuildIndicators();
    this._renderSandboxScenarios();
    this._syncQuitButtonUI();
    applyDOMTranslations();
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
    this.isIntroAnimating = true;
    this.isGameActive = true;
    this.isRollingDice = false;
    this.isRevealingTokens = false;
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
    this.app.cardStage?.clearAllVisuals();

    // Zuerst Felder + ?-Steine ins leere Gitter fliegen lassen, danach startet Würfeln!
    this.app.shuffleIsland(false, {
      avoidAdjacentSameResource: this.setupDraft.balancedTerrain,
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
      hideBankCounts: this.setupDraft.hideBankCounts,
      historyMode: this.setupDraft.historyMode,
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
    playToneChime([440, 554, 659], 0.14, 0.06);
  }

  // --- Serverless P2P Multiplayer (Lobby, Sync & Broadcasts) ----------------

  _ensureNet() {
    if (this.net) return this.net;
    this.net = new IslandNet({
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
      onHostLost: () => {
        if (!this.isOnline || this.isNetHost) return;
        const resumeCode = this.mpRoomCode;
        this._mpLeaveRoom();
        this.isGameActive = false;
        this.state = null;
        this.app.setGameModeActive(false);
        this._hideAllModals();
        document.getElementById('phase-banner')?.classList.add('hidden');
        this.setupPlayTab = 'online';
        this.mpView = null;
        this.openSetupModal();
        this._mpSetHubStatus(t('mpErrHostLeft'), true);
        if (resumeCode) { this._reconnectCode = resumeCode; this._reconnectAttempt = 0; this._queueReconnect(); }
      },
    });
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
        capacity: seats.length,
        modeKey: this.setupDraft.modeKey,
        balancedTerrain: this.setupDraft.balancedTerrain,
        winVp: this.setupDraft.winVp,
        discardLimit: this.setupDraft.discardLimit,
        turnTimerSec: this.setupDraft.turnTimerSec,
        hideTokensInFounding: this.setupDraft.hideTokensInFounding,
        friendlyRobber: this.setupDraft.friendlyRobber,
        hideBankCounts: this.setupDraft.hideBankCounts,
      historyMode: this.setupDraft.historyMode,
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
      this.mpHumans = [{ peerId: n.selfId, name, colorId: 'rot', isHost: true }];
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

  _queueReconnect() {
    clearTimeout(this._reconnectTimer);
    if (!this._reconnectCode) return;
    const delay = Math.min(30000, 2500 * 2 ** (this._reconnectAttempt || 0));
    this._reconnectAttempt = (this._reconnectAttempt || 0) + 1;
    this._reconnectTimer = setTimeout(() => this._mpJoinByCode(this._reconnectCode), delay);
  }

  _retryReconnectNow() {
    if (!this._reconnectCode || this._mpJoining) return;
    clearTimeout(this._reconnectTimer); this._mpJoinByCode(this._reconnectCode);
  }

  async _mpJoinByCode(explicitCode = null) {
    if (this._mpJoining) return;
    const raw = String(explicitCode || document.getElementById('input-mp-join-code')?.value || '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(raw)) {
      this._mpSetHubStatus(t('mpErrInvalidCode'), true);
      return;
    }
    this._mpJoining = true;
    const name = this._mpGetSavedPlayerName();
    this._mpSetHubStatus(t('mpConnecting'), false);
    const joinBtn = document.getElementById('btn-mp-join');
    const randBtn = document.getElementById('btn-mp-random');
    if (joinBtn) joinBtn.disabled = true;
    if (randBtn) randBtn.disabled = true;
    try {
      const n = this._ensureNet();
      await n.init();
      let resumeToken;
      try { resumeToken = localStorage.getItem(`hexhaven.seat.${raw}`); } catch { /* Storage disabled. */ }
      resumeToken ||= crypto.randomUUID();
      try {
        localStorage.setItem(`hexhaven.seat.${raw}`, resumeToken);
      } catch { /* Rejoin remains available within this page. */ }
      this._guestResumeToken = resumeToken;
      const res = await n.joinRoomByCode(raw, name, 12000, resumeToken);
      try { localStorage.setItem('hexhaven.resumeRoom', JSON.stringify({ code: raw, savedAt: Date.now() })); } catch { /* Storage disabled. */ }
      this.mpNetKind = res.kind;
      this.isOnline = true;
      this.isNetHost = false;
      this.mpRoomCode = raw;
      this._mpSetHubStatus(res.state.kind === 'seat_pending' ? 'Connected. Waiting for the host to assign your saved color.' : '', false);
      this._reconnectCode = null; this._reconnectAttempt = 0;
    } catch (err) {
      const m = err?.message;
      const key = m === 'full' ? 'mpErrFull' : m === 'started' ? 'mpErrStarted' : 'mpErrTimeout';
      this._mpSetHubStatus(t(key), true);
      if (this._reconnectCode) this._queueReconnect();
    } finally {
      this._mpJoining = false;
      if (joinBtn) joinBtn.disabled = false;
      if (randBtn) randBtn.disabled = false;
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
    document.getElementById('btn-current-room')?.classList.add('hidden');
    clearTimeout(this._reconnectTimer); this._reconnectCode = null;
    for (const timer of this._disconnectTimers.values()) clearTimeout(timer);
    this._disconnectTimers.clear(); this._waitingSeats.clear(); this._pendingSeatRequests.clear(); this._restoredRoom = false; this._restoredGuestMode = null;
    document.getElementById('recovery-requests')?.classList.add('hidden');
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
    this._resumeSeats.clear();
    this.mpPeerToColor.clear();
    this.mpColorToPeer.clear();
    this.mpGuestInfo = null;
    applyDOMTranslations();
  }

  async _mpHostStartMatch() {
    if (!this.isNetHost || this.mpView !== 'lobby') return;
    if (!this.app.assetsReady && this.app.assetsReadyPromise) {
      await this.app.assetsReadyPromise;
    }
    const seats = this._mpGetLobbySeats();
    const humanCount = seats.filter((s) => !s.isBot).length;
    if (humanCount < 2) return;

    this.mpView = null;
    this.isOnline = true;
    this.isNetHost = true;
    this.mpPeerToColor.clear();
    this.mpColorToPeer.clear();
    for (const s of seats) {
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
    this.app.setGameModeActive(false);
    document.getElementById('phase-banner')?.classList.add('hidden');
    this.mpView = 'lobby';
    this._renderSetupModal();
    document.getElementById('modal-setup')?.classList.remove('hidden');
    this._mpBroadcastLobby();
    applyDOMTranslations();
  }

  _mpBroadcastGameState(ev = null, targetPeerId = null, extra = {}) {
    if (!this.isOnline || !this.isNetHost || !this.net || !this.state) return;
    for (const h of this.mpHumans) {
      if (h.isHost || !h.peerId || h.disconnected) continue;
      if (targetPeerId && h.peerId !== targetPeerId) continue;
      const colorId = this.mpPeerToColor.get(h.peerId) || h.colorId;
      this.net.broadcastState(
        {
          kind: 'game_state',
          matchSeq: this._matchSeq,
          seatColorId: colorId,
          boardConfig: targetPeerId ? serializeBoardConfig(this.app.boardConfig) : null,
          state: serializeGameStateForPlayer(this.state, colorId),
          ev: personalizeEventForPlayer(ev, colorId),
          liveTrade: this._mpSnapshotLiveTrade(),
          ...extra,
        },
        h.peerId
      );
    }
  }

  _mpSnapshotLiveTrade() {
    const offers = [...this._tradeRecords().values()].map(lt => ({
      tradeId: lt.tradeId, proposerId: lt.proposerId, offer: { ...lt.offer }, request: { ...lt.request },
      recipients: [...lt.recipients], responses: { ...lt.responses },
      remMs: lt.finished ? 0 : Math.max(0, lt.deadline - performance.now()), durationMs: lt.durationMs,
      finished: Boolean(lt.finished), succeeded: Boolean(lt.succeeded), acceptedBy: lt.acceptedBy || null,
      resultText: lt.resultText || '',
    }));
    if (!offers.length) return null;
    return { offers, selectedTradeId: this.liveTrade?.tradeId || offers[0].tradeId };
  }

  _mpApplyGuestLiveTrade(snap) {
    const selectedId = this.liveTrade?.tradeId;
    const awaitingNew = this._awaitingNewTrade; this._awaitingNewTrade = false;
    const composing = this.isTradeComposing;
    this._clearLiveTrade();
    this.isTradeComposing = composing;
    for (const offer of snap ? (snap.offers || [snap]) : []) {
      const lt = { ...offer, offer: { ...offer.offer }, request: { ...offer.request },
        recipients: [...offer.recipients], responses: { ...offer.responses },
        durationMs: offer.durationMs || 15000, deadline: performance.now() + (offer.remMs || 0),
        intervalId: null, botTimeouts: [] };
      if (!lt.finished) lt.intervalId = setInterval(() => {
        if (this.liveTrade === lt && !this.isTradeComposing) this._updateLiveTradeTimerOnly(Math.max(0, lt.deadline - performance.now()));
      }, 100);
      this.pendingTrades.set(lt.tradeId, lt);
    }
    this.liveTrade = (awaitingNew ? [...this.pendingTrades.values()].filter(trade => trade.proposerId === this.localPlayerId).at(-1) : null) || this.pendingTrades.get(selectedId) || this.pendingTrades.get(snap?.selectedTradeId) || [...this.pendingTrades.values()].at(-1) || null;
    this._refreshTradeWindows();
  }

  _mpHandlePeerLeave(peerId) {
    if (!this.isNetHost || !peerId) return;
    if (this._pendingSeatRequests.delete(peerId)) this._renderRecoveryRequests();
    if (this.mpView === 'lobby') {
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
        this._scheduleSeatBot(colorId);
        const idx = this.mpHumans.findIndex((h) => h.peerId === peerId);
        if (idx >= 0) this.mpHumans[idx].disconnected = true;
        this.mpPeerToColor.delete(peerId);
        this.mpColorToPeer.delete(colorId);
        this._mpBroadcastGameState();
        this.renderAll();
        if (this.state.phase === 'discard') {
          this._processDiscardQueue();
        } else {
          this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
        }
      }
    }
  }

  _mpHandleHostReceive(msg, peerId) {
    if (!this.isNetHost || !msg) return;
    if (msg.t === 'hello') {
      const token = typeof msg.resumeToken === 'string' && /^[a-f0-9-]{36}$/i.test(msg.resumeToken) ? msg.resumeToken : null;
      const reserved = token && this._resumeSeats.get(token);
      if (reserved && this.isGameActive && this.state?.players[reserved.colorId]) {
        const oldPeer = reserved.peerId;
        this.mpPeerToColor.delete(oldPeer);
        reserved.peerId = peerId; reserved.disconnected = false;
        this.mpPeerToColor.set(peerId, reserved.colorId); this.mpColorToPeer.set(reserved.colorId, peerId);
        this.state.players[reserved.colorId].isBot = false;
        clearTimeout(this._disconnectTimers.get(reserved.colorId)); this._waitingSeats.delete(reserved.colorId);
        this._cancelBot();
        this._mpBroadcastGameState(null, peerId);
        this.renderAll(); this._renderRecoveryRequests(); this._maybeRunBotTurn();
        return;
      }
      const existing = this.mpHumans.find((h) => h.peerId === peerId);
      const cleanName = sanitizePlayerName(msg.name, t('defaultPlayerName'));
      if (existing) {
        existing.name = cleanName;
        if (this.mpView === 'lobby') {
          this._renderSetupModal();
          this._mpBroadcastLobby(peerId);
        } else if (this.isGameActive) {
          this._mpBroadcastGameState(null, peerId);
        }
        return;
      }
      if (this._restoredRoom && this.isGameActive) {
        if (!this._pendingSeatRequests.has(peerId)) {
          this._recoveryPanelDismissed = false;
          this._pendingSeatRequests.set(peerId, { token, name: cleanName }); this._renderRecoveryRequests();
          this.net.broadcastState({ kind: 'seat_pending', roomCode: this.mpRoomCode }, peerId);
        }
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
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'weiss';
      const human = { peerId, name: cleanName, colorId: nextColor, isHost: false };
      this.mpHumans.push(human);
      if (token) this._resumeSeats.set(token, human);
      this._renderSetupModal();
      this._mpBroadcastLobby();
      return;
    }

    if (msg.t !== 'act' || !this.isOnline || !this.isGameActive || !this.state) return;
    const actorPid = this.mpPeerToColor.get(peerId);
    if (!actorPid) return;
    const activeId = getActivePlayerId(this.state);

    if (msg.act === 'discard') {
      const head = this.state.discardQueue?.find((entry) => entry.playerId === actorPid);
      if (this.state.phase !== 'discard' || !head) return;
      const res = performDiscard(this.state, actorPid, msg.plan);
      if (!res.ok) return;
      this._pushEventToTurnFeed({ kind: 'discard', pid: actorPid, plan: msg.plan });
      this.app.cardStage?.animateSpendToBank(actorPid, msg.plan, this.state);
      this._mpBroadcastGameState({ kind: 'discard', pid: actorPid, plan: msg.plan });
      this._processDiscardQueue();
      return;
    }

    if (msg.act === 'trade_respond') {
      const lt = this._tradeRecords().get(msg.tradeId);
      if (!lt || lt.finished || !lt.recipients.includes(actorPid) || lt.responses[actorPid] !== 'pending') return;
      if (msg.accept) this._acceptLiveTrade(actorPid, msg.tradeId);
      else this._rejectLiveTrade(actorPid, msg.tradeId);
      return;
    }
    if (msg.act === 'trade_close') {
      if (msg.all && actorPid === getTurnOwnerId(this.state)) this._closeTradeUI();
      else {
        const lt = this._tradeRecords().get(msg.tradeId);
        if (lt?.proposerId === actorPid) this._cancelPendingTrade(lt.tradeId);
      }
      return;
    }
    if (msg.act === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 160);
      if (!text) return;
      const p = this.state?.players?.[actorPid];
      const entry = {
        pid: actorPid,
        name: p?.name || t('defaultPlayerName'),
        hex: p?.hex || '#e8a838',
        text,
      };
      this._pushChatMessage(entry);
      this.net?.broadcastFx({ fx: 'chat_msg', msg: entry });
      return;
    }

    if (actorPid !== activeId) return;

    if (msg.act === 'dice_shake') {
      if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
      if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      this._triggerDiceShakeAuthoritative();
    } else if (msg.act === 'dice_roll') {
      if (this.state.phase !== 'roll' && this.state.phase !== 'determine_starter') return;
      if (this.isRollingDice || performance.now() < this._diceHoldUntil) return;
      this._executePhysicsRoll(msg.shakeDuration || 0.44);
    } else if (msg.act === 'board') {
      this._executeAuthoritativeBoardAction(actorPid, msg.tool, msg.id);
    } else if (msg.act === 'steal') {
      if (this.state.phase !== 'robber_steal') return;
      const stealRes = performStealCard(this.state, actorPid, msg.victimId);
      if (!stealRes.ok) return;
      if (stealRes.stolenResource) {
        this.app.cardStage?.animateStealCard(msg.victimId, actorPid, stealRes.stolenResource, this.state);
      }
      playToneChime([587, 784], 0.12, 0.06);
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
      if (this._startLivePlayerTradeAuthoritative(actorPid, msg.offer, msg.request, msg.recipientId || 'ALL') === false) this.net.broadcastFx({ fx: 'trade_start_rejected' }, peerId);
    } else if (msg.act === 'end_turn') {
      this._performEndTurnAuthoritative();
    }
  }

  async _mpHandleGuestState(msg) {
    if (!msg || this.isNetHost) return;
    if (msg.kind === 'seat_pending') {
      this.isOnline = true; this.isNetHost = false; this.mpView = 'pending'; this.mpRoomCode = msg.roomCode;
      this._mpSetHubStatus('Connected. Waiting for the host to assign your saved color.', false);
      return;
    }
    if (msg.kind === 'game_state' && !this.isGameActive && msg.boardConfig && msg.state) {
      await this._mpHandleGuestState({ ...msg, kind: 'match_start', modeKey: msg.state.modeKey, resume: true });
      return;
    }
    if (msg.kind === 'lobby') {
      const wasActive = this.isGameActive;
      if (wasActive) {
        this._cancelBot();
        this._stopTurnTimer();
        this._clearLiveTrade();
        this.app.cardStage?.closeInspect({ skipReturnAnim: true });
        this._hideAllModals();
        this.isGameActive = false;
        this.state = null;
        this.app.setGameModeActive(false);
        document.getElementById('phase-banner')?.classList.add('hidden');
      }
      this.isOnline = true;
      this.mpRoomCode = msg.roomCode || this.mpRoomCode;
      this.mpIsPublic = Boolean(msg.isPublic);
      this.mpCapacity = msg.capacity || 4;
      this.setupDraft.modeKey = msg.modeKey || '3-4';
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
      this._clearLiveTrade();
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
        animateIntro: !msg.resume,
        hideTokens: !this.state.tokensRevealed,
        onIntroComplete: () => {
          if (!this.isGameActive || !this.state) return;
          this.isIntroAnimating = false;
          this._syncToolForPhase();
          this.renderAll();
        },
      });

      if (msg.resume) {
        this.isIntroAnimating = false;
        for (const [edgeId, road] of this.state.roads) this.app.animatePlaceRoad(road.playerId, edgeId, false);
        for (const [vertexId, building] of this.state.settlements) {
          if (building.kind === 'city') this.app.animateUpgradeCity(building.playerId, vertexId, building.variant, false);
          else this.app.animatePlaceSettlement(building.playerId, vertexId, building.variant, false);
        }
        this.app.placeRobberAtHex(this.state.robberHexId, false);
        this.turnFeedGroups = structuredClone(this.state.publicHistory || []);
        this._mpSyncGuestPrompts();
        this._mpApplyGuestLiveTrade(msg.liveTrade);
      }
      this.app.setGameModeActive(true);
      if (this.diceEngine) this.diceEngine.resetBoard([3, 4]);
      this._syncToolForPhase();
      this.renderAll();
      if (!this.app.camMovedSinceReset) {
        this.app.resetCamera(true, this.app.camViewMode);
      }
      playToneChime([440, 554, 659], 0.14, 0.06);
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
      if (msg.boardConfig) {
        this.app.clearPlacedPieces(false);
        for (const [id, road] of this.state.roads) this.app.animatePlaceRoad(road.playerId, id, false);
        for (const [id, building] of this.state.settlements) {
          if (building.kind === 'city') this.app.animateUpgradeCity(building.playerId, id, building.variant, false);
          else this.app.animatePlaceSettlement(building.playerId, id, building.variant, false);
        }
        this.app.placeRobberAtHex(this.state.robberHexId, false);
        this.app.setTokensHidden(!this.state.tokensRevealed);
      }
      if (msg.ev) this._mpApplyRemoteEvent(msg.ev);
      if (msg.state.publicHistory) this.turnFeedGroups = structuredClone(msg.state.publicHistory);
      if (msg.liveTrade !== undefined) {
        this._mpApplyGuestLiveTrade(msg.liveTrade);
      }
      this._mpSyncGuestPrompts();
      this._syncToolForPhase();
      this.renderAll();
    }
  }

  _mpSyncGuestPrompts() {
    if (!this.isOnline || this.isNetHost || !this.state) return;
    // 1. Discard prompt
    const discardEl = document.getElementById('modal-discard');
    const needLocalDiscard =
      this.state.phase === 'discard' &&
      this.state.discardQueue?.some((entry) => entry.playerId === this.localPlayerId);
    if (needLocalDiscard) {
      if (discardEl?.classList.contains('hidden')) {
        const entry = this._localDiscardEntry();
        this.openDiscardModal(entry.playerId, entry.required);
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
      playToneChime([587, 784], 0.12, 0.06);
    } else if (ev.kind === 'discard') {
      cs?.animateSpendToBank(ev.pid, ev.plan, this.state);
    } else if (ev.kind === 'buy_dev') {
      playToneChime([523, 698], 0.14, 0.06);
      cs?.animateBuyDevCard(ev.pid, ev.card, BUILD_COSTS.devCard, this.state);
    } else if (ev.kind === 'play_dev') {
      playToneChime([494, 659], 0.14, 0.06);
      const isMe = ev.pid === this.localPlayerId;
      if (ev.devType === 'knight') {
        cs?.holdPlayedKnight(ev.pid);
      } else if (ev.devType === 'roadBuilding' || ev.devType === 'yearOfPlenty' || ev.devType === 'monopoly') {
        cs?.holdDevDeckReturn();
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
      playToneChime([523, 659], 0.12, 0.06);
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
        playToneChime([523, 659, 784], 0.14, 0.06);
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
        cs?.animateAwardTransfer('longestRoad', ev.awardRoad.prev, ev.awardRoad.next, this.state);
      }
      if (ev.awardArmy) {
        cs?.animateAwardTransfer('largestArmy', ev.awardArmy.prev, ev.awardArmy.next, this.state);
      }
    }
  }

  _mpHandleRemoteFx(fx) {
    if (!this.isOnline || this.isNetHost || !this.isGameActive || !fx) return;
    if (fx.fx === 'trade_start_rejected') {
      this._awaitingNewTrade = false; this.isTradeComposing = true; this._refreshTradeWindows(); return;
    }
    if (fx.fx === 'trade_sync') {
      this._mpApplyGuestLiveTrade(fx.liveTrade);
      return;
    }
    if (fx.fx === 'chat_msg' && fx.msg) {
      this._pushChatMessage(fx.msg);
      return;
    }
    if (fx.fx === 'dice_shake' && this.diceEngine) {
      if (fx.cupOpen) this.diceEngine.shakeCup(0.45, fx.seed);
      else this.diceEngine.loadCup([false, false], false, fx.seed);
      this._syncDiceStage();
      return;
    }
    if (fx.fx === 'dice_roll_start' && this.diceEngine) {
      this._visualTurnPid = null;
      this.isRollingDice = true;
      this._renderPhaseBanner();
      this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      this._syncDiceStage();
      this.diceEngine.quickRoll([false, false], fx.shakeDuration || 0.44, null, fx.seed);
      return;
    }
    if (fx.fx === 'dice_roll_result') {
      this.isRollingDice = false;
      const holdMs = fx.holdMs || 900;
      this._diceHoldUntil = performance.now() + holdMs;
      if (this.diceEngine && fx.snapshot) {
        this.diceEngine.applySettledSnapshot(fx.snapshot.values, fx.snapshot.held, fx.snapshot.poses);
      }
      if (fx.state) {
        this.state = deserializeGameState(fx.state);
        this.state.modeData = this.app.getModeData();
      }
      if (fx.state?.publicHistory) this.turnFeedGroups = structuredClone(fx.state.publicHistory);
      this._visualTurnPid = fx.visualTurnPid || fx.rollerId || null;
      this._starterBannerHold = fx.starterHold || null;
      if (fx.isStarter) {
        if (fx.stage === 'winner') playToneChime([523, 659, 784], 0.15, 0.07);
        else if (fx.stage === 'tiebreaker') playToneChime([440, 440], 0.12, 0.06);
        else playToneChime([523], 0.1, 0.05);
      } else {
        if (!fx.state?.publicHistory) this._pushTurnFeed(fx.rollerId, t('feedRolled', { sum: fx.sum }));
        if (fx.sum === 7) {
          playRobberThud();
        } else if (fx.hasPayouts && fx.payouts) {
          this.app.cardStage?.holdPendingPayouts(fx.payouts, this.state);
        }
      }
      this.renderAll();

      const seq = this._matchSeq;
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
            playToneChime([523, 659, 784], 0.14, 0.07);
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
      }, holdMs);
    }
  }

  _mpBroadcastPerPeerFx(buildPayloadForColorId) {
    if (!this.isOnline || !this.isNetHost || !this.net) return;
    for (const h of this.mpHumans) {
      if (h.isHost || !h.peerId || h.disconnected) continue;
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
        this.net.sendGuestAction({ t: 'act', act: 'dice_roll', shakeDuration });
        return;
      }
    }
    this._executePhysicsRoll(shakeDuration);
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
      this.net.broadcastFx({ fx: 'dice_shake', cupOpen, seed });
    }
  }

  getVisualActivePlayerId() {
    if (this._visualTurnPid && this.state?.players?.[this._visualTurnPid]) {
      return this._visualTurnPid;
    }
    return this.state ? getActivePlayerId(this.state) : null;
  }

  _executePhysicsRoll(shakeDuration = 0.44) {
    if (!this.diceEngine || this.isRollingDice) return;
    const seq = this._matchSeq;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const rollerId = getActivePlayerId(this.state);
    const isStarterStart = this.state.phase === 'determine_starter';

    this._visualTurnPid = null;
    this.isRollingDice = true;
    this._renderPhaseBanner();
    this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
    this._syncDiceStage();

    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({
        fx: 'dice_roll_start',
        seed,
        shakeDuration,
        isStarter: isStarterStart,
        rollerId,
      });
    }

    const handleSettled = (values) => {
      this.isRollingDice = false;
      if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
      const d1 = values[0] || 1;
      const d2 = values[1] || 1;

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
        this._pushTurnFeed(curRollerId, t('feedRolled', { sum: sr.sum }));
        if (sr.stage === 'winner') {
          playToneChime([523, 659, 784], 0.15, 0.07);
        } else if (sr.stage === 'tiebreaker') {
          playToneChime([440, 440], 0.12, 0.06);
        } else {
          playToneChime([523], 0.1, 0.05);
        }

        if (this.isOnline && this.isNetHost) {
          this._mpBroadcastPerPeerFx((colorId) => ({
            fx: 'dice_roll_result',
            rollerId: curRollerId,
            isStarter: true,
            stage: sr.stage,
            holdMs,
            snapshot: snap,
            visualTurnPid: curRollerId,
            starterHold: this._starterBannerHold,
            state: serializeGameStateForPlayer(this.state, colorId),
          }));
        }

        this.renderAll();
        setTimeout(() => {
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
      this._pushTurnFeed(curRollerId, t('feedRolled', { sum: res.sum }));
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
      setTimeout(() => {
        if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
        // 1. First dismiss/collapse the expanded dice panel cleanly out of the center
        this._diceHoldUntil = 0;
    this._diceEnlargeWaitUntil = 0;
    clearTimeout(this._diceEnlargeTimer);
        this._visualTurnPid = null;
        this._syncDiceStage();

        if (hasPayouts) {
          // 2. After dice panel finishes shrinking, deal cards clockwise player-by-player starting from roller!
          setTimeout(() => {
            if (!this.isGameActive || !this.state || seq !== this._matchSeq) return;
            playToneChime([523, 659, 784], 0.14, 0.07);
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

    this.diceEngine.quickRoll([false, false], shakeDuration, handleSettled, seed);
  }

  _syncDiceStage() {
    const panel = document.getElementById('dice-panel');
    const actionsEl = document.getElementById('dice-panel-actions');
    const rollBtn = document.getElementById('btn-dice-roll');
    const shakeBtn = document.getElementById('btn-dice-shake');
    const miniSumEl = document.getElementById('dice-mini-sum');
    if (!panel || !actionsEl || !rollBtn || !shakeBtn) return;

    const active = this.state ? getActivePlayer(this.state) : null;
    const isRollStage =
      this.isGameActive &&
      this.state &&
      !this.isIntroAnimating &&
      !this.isRevealingTokens &&
      (this.state.phase === 'determine_starter' || this.state.phase === 'roll');
    const holdingResult = performance.now() < this._diceHoldUntil;
    const waitingToEnlarge = performance.now() < (this._diceEnlargeWaitUntil || 0);
    const expanded = Boolean((isRollStage && !waitingToEnlarge) || this.isRollingDice || holdingResult);

    panel.classList.toggle('expanded', expanded);

    this._syncStarterStatusBar(expanded);

    if (miniSumEl) {
      const lastSum = this.state?.lastDice?.sum;
      const showMiniSum = Boolean(this.isGameActive && !expanded && lastSum != null);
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
      statusEl.classList.add('is-win');
      statusEl.innerHTML = `<span class="dss-player is-top"><i style="background:${w.hex}"></i><strong>${t('starterWinner', { name: w.name, val: hold.maxSum })}</strong></span>`;
      return;
    }

    if (entries.length === 0) {
      if (round > 1) {
        statusEl.classList.add('is-tie');
        const chips = contenders
          .map((pid) => this.state.players[pid])
          .filter(Boolean)
          .map((p) => `<span class="dss-player"><i style="background:${p.hex}"></i>${p.name}</span>`)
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
        .map(
          (l) =>
            `<span class="dss-player is-top"><i style="background:${l.player.hex}"></i><strong>${l.player.name}</strong><span class="dss-score">${l.sum}</span></span>`
        )
        .join('');
      statusEl.innerHTML = `<span class="dss-label">${t('starterTie')}</span>${leaderChips}`;
    } else {
      const top = leaders[0];
      statusEl.innerHTML = `<span class="dss-label">${t('starterHighest')}</span><span class="dss-player is-top"><i style="background:${top.player.hex}"></i><strong>${top.player.name}</strong><span class="dss-score">${top.sum}</span></span>`;
    }
  }

  // --- Abwerfen, Stehlen, 15s-Broadcast-Handel & Dev-Karten ------------------

  _localDiscardEntry() {
    return this.isOnline
      ? this.state?.discardQueue?.find((entry) => entry.playerId === this.localPlayerId)
      : this.state?.discardQueue?.[0];
  }

  _processDiscardQueue() {
    if (!this.state || !['discard', 'robber_move'].includes(this.state.phase)) return;
    if (this.isOnline && !this.isNetHost) return;
    // Online humans choose concurrently; hotseat still presents one hand at a time.
    for (const entry of [...this.state.discardQueue]) {
      const p = this.state.players[entry.playerId];
      if (!p.isBot) {
        if (!this.isOnline) break;
        continue;
      }
      const plan = chooseBotDiscard(this.state, p.id, entry.required);
      if (!performDiscard(this.state, p.id, plan).ok) continue;
      this._pushEventToTurnFeed({ kind: 'discard', pid: p.id, plan });
      this.app.cardStage?.animateSpendToBank(p.id, plan, this.state);
      if (this.isOnline) this._mpBroadcastGameState({ kind: 'discard', pid: p.id, plan });
    }
    const localEntry = this._localDiscardEntry();
    if (localEntry) {
      if (document.getElementById('modal-discard').classList.contains('hidden')) this.openDiscardModal(localEntry.playerId, localEntry.required);
    } else document.getElementById('modal-discard')?.classList.add('hidden');
    if (this.isOnline) this._mpBroadcastGameState();
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.state.phase === 'robber_move') this._maybeRunBotTurn(BOT_TIMING.ROBBER_ACTION);
  }

  _syncActionBoxCenter(backdropId, { lockKey = null, resetKey = null, minMaxH = 0 } = {}) {
    const wrap = document.getElementById(backdropId);
    const card = wrap?.querySelector('.modal-card, .tabletop-float-card');
    if (!wrap || !card || wrap.classList.contains('hidden')) return;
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

  _renderQuantityPicker(container, selection, available, onChange, keyPrefix, totalLimit = Infinity) {
    if (!container) return;
    const focusKey = document.activeElement?.dataset.quantityFocus;
    container.innerHTML = '';
    for (const resource of RESOURCES) {
      const count = selection[resource] || 0, maximum = available[resource] || 0;
      const group = document.createElement('div'); group.className = 'resource-quantity-group';
      const label = document.createElement('span'); label.textContent = tRes(resource).label;
      const counter = document.createElement('output'); counter.textContent = `${count} / ${maximum}`; counter.setAttribute('aria-live', 'polite');
      const controls = document.createElement('div'); controls.className = 'resource-quantity-controls';
      for (const [direction, sign] of [[-1, '−'], [1, '+']]) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'quantity-btn'; button.textContent = sign;
        button.dataset.quantityFocus = `${keyPrefix}-${resource}-${direction}`;
        button.setAttribute('aria-label', `${tRes(resource).label} ${sign}1`);
        const disabled = direction < 0 ? count <= 0 : count >= maximum || totalCards(selection) >= totalLimit;
        // Keep a stable focus target when reaching a quantity boundary.
        button.setAttribute('aria-disabled', String(disabled));
        button.onclick = () => {
          const current = selection[resource] || 0;
          if (direction < 0 ? current <= 0 : current >= maximum || totalCards(selection) >= totalLimit) return;
          selection[resource] = current + direction; onChange();
        };
        controls.appendChild(button);
      }
      controls.insertBefore(counter, controls.lastChild); group.append(label, controls); container.appendChild(group);
    }
    if (focusKey) container.querySelector(`[data-quantity-focus="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  _renderDiscardRows(playerId, required) {
    this.app.cardStage?.setDiscardSelection(this.discardDraft, true);
    const p = this.state.players[playerId];
    const sum = totalCards(this.discardDraft);
    const thumbs = this.app.gameThumbnails?.cards || {};

    const titleEl = document.getElementById('discard-title');
    if (titleEl) {
      titleEl.innerHTML = t('discardTitleHtml', { hex: p.hex, name: p.name, required: tCountWord(required) });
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

    this._renderQuantityPicker(document.getElementById('discard-resource-picker'), this.discardDraft, p.resources, () => this._renderDiscardRows(playerId, required), 'discard', required);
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
          <span class="swatch" style="background:${opp.hex}"></span>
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
        playToneChime([587, 784], 0.12, 0.06);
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

  openTradeModal(opts = {}) {
    if (!this.state || this.state.phase !== 'main') return;
    const tradeEl = document.getElementById('modal-trade');
    if (tradeEl && !tradeEl.classList.contains('hidden') && !opts.recipientId && !opts.getRes && !this.liveTrade) {
      this._closeTradeUI();
      return;
    }
    if (!this._isLocalHumanTurn()) return;
    this.isTradeComposing = true;
    this.tradeRecipientId = opts.recipientId || 'ALL';
    this.playerTradeOffer = emptyHand();
    this.playerTradeRequest = emptyHand();
    if (opts.getRes && RESOURCES.includes(opts.getRes)) {
      this.playerTradeRequest[opts.getRes] = 1;
    }
    this._renderTradeModal();
    tradeEl?.classList.remove('hidden');
    this._syncTradeComposeCenter();
    this.renderAll();
  }

  _syncTradeComposeCenter() {
    if (!this.state) return;
    const pid = getTurnOwnerId(this.state);
    const recCount =
      this.tradeRecipientId && this.tradeRecipientId !== 'ALL'
        ? 1
        : Math.max(1, (this.state.playerOrder || []).filter((id) => id !== pid).length);
    const scale = this._getUiScaleFactor();
    const estLiveMaxH = (225 + recCount * 48) * scale;
    this._pendingTradeComposeMaxH = estLiveMaxH;
    this._syncActionBoxCenter('modal-trade', { minMaxH: estLiveMaxH });
  }

  _tradeRecords() {
    this.pendingTrades ||= new Map();
    if (this.liveTrade && !this.liveTrade._removed) this.pendingTrades.set(this.liveTrade.tradeId, this.liveTrade);
    return this.pendingTrades;
  }

  _withLiveTrade(tradeId, action) {
    const records = this._tradeRecords(), selected = this.liveTrade;
    const trade = records.get(tradeId); if (!trade) return;
    this.liveTrade = trade;
    try { return action(trade); }
    finally {
      this.liveTrade = records.get(selected?.tradeId) || records.get(this.liveTrade?.tradeId) || [...records.values()].at(-1) || null;
      if (!this.isTradeComposing && this.liveTrade) this._renderLiveTradeView();
    }
  }

  _removeLiveTrade(tradeId) {
    const records = this._tradeRecords(), trade = records.get(tradeId);
    if (!trade) return;
    clearInterval(trade.intervalId); for (const timeout of trade.botTimeouts || []) clearTimeout(timeout);
    trade._removed = true; records.delete(tradeId);
    if (this.liveTrade === trade) this.liveTrade = [...records.values()].at(-1) || null;
  }

  _refreshTradeWindows() {
    const involved = this.liveTrade && (!this.isOnline || this.liveTrade.proposerId === this.localPlayerId || this.liveTrade.recipients.includes(this.localPlayerId));
    document.getElementById('modal-trade')?.classList.toggle('hidden', !this.isTradeComposing);
    document.getElementById('trade-proposal-popup')?.classList.toggle('hidden', this.isTradeComposing || !involved);
    if (this.isTradeComposing) this._renderTradeModal();
    else if (involved) { this.app.cardStage?.setDiscardSelection(emptyHand(), false); this._renderLiveTradeView(); }
  }

  _closeTradeComposer() {
    this.isTradeComposing = false;
    this.app.cardStage?.setDiscardSelection(emptyHand(), false);
    this._refreshTradeWindows();
  }

  _closeTradeUI() {
    this._clearLiveTrade();
    if (this.isOnline && this.isNetHost) this.net?.broadcastFx({ fx: 'trade_sync', liveTrade: null });
    this._pendingTradeComposeMaxH = 0;
    document.getElementById('modal-trade')?.classList.add('hidden');
    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    if (document.getElementById('modal-discard')?.classList.contains('hidden')) this.app.cardStage?.setDiscardSelection(emptyHand(), false);
  }

  _cancelPendingTrade(tradeId = this.liveTrade?.tradeId) {
    if (this.isOnline && !this.isNetHost) this.net?.sendGuestAction({ t: 'act', act: 'trade_close', tradeId });
    this._removeLiveTrade(tradeId);
    if (this.isOnline && this.isNetHost) this.net?.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    this._refreshTradeWindows();
  }

  _clearLiveTrade() {
    for (const trade of this._tradeRecords().values()) {
      clearInterval(trade.intervalId); for (const timeout of trade.botTimeouts || []) clearTimeout(timeout); trade._removed = true;
    }
    this.pendingTrades.clear(); this.liveTrade = null; this.isTradeComposing = false;
  }

  _rejectLiveTrade(responderId, tradeId = this.liveTrade?.tradeId) {
    this._withLiveTrade(tradeId, lt => {
      if (lt.finished || lt.responses[responderId] !== 'pending') return;
      if (this.isOnline && !this.isNetHost) { this.net.sendGuestAction({ t: 'act', act: 'trade_respond', tradeId, accept: false }); return; }
      lt.responses[responderId] = 'rejected';
      if (lt.recipients.every(id => lt.responses[id] === 'rejected')) this._finishLiveTrade(false, t('tradeAllRejectedBanner'));
      else if (this.isOnline && this.isNetHost) this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    });
  }

  _renderTradeModal() {
    const focusKey = document.activeElement?.dataset.quantityFocus;
    const pid = getTurnOwnerId(this.state);
    const player = this.state.players[pid];
    const rates = getPlayerTradeRates(this.state, pid);
    const thumbs = this.app.gameThumbnails?.cards || {};

    if (this.liveTrade && !this.isTradeComposing) {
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
    allBtn.className = `player-chip${this.tradeRecipientId === 'ALL' ? ' active' : ''}`;
    allBtn.textContent = t('tradeAllPlayers');
    allBtn.addEventListener('click', () => {
      this.tradeRecipientId = 'ALL';
      this._renderTradeModal();
    });
    partnerBox.appendChild(allBtn);

    for (const oid of this.state.playerOrder) {
      if (oid === pid) continue;
      const opp = this.state.players[oid];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `player-chip${this.tradeRecipientId === oid ? ' active' : ''}`;
      chip.innerHTML = `<span class="swatch" style="background:${opp.hex}"></span><span>${opp.name}</span>`;
      chip.addEventListener('click', () => {
        this.tradeRecipientId = oid;
        this._renderTradeModal();
      });
      partnerBox.appendChild(chip);
    }

    // Clickable 3D brick resource cards centered ("Du wünschst"); only 2:1 specialized harbor shows under its card
    const harbors = getPlayerHarbors(this.state, pid);
    const generalRate = harbors.has('3:1') ? 3 : 4;
    const offerSum = totalCards(this.playerTradeOffer);
    document.getElementById('trade-hand-hint').textContent = canAfford(player.resources, this.playerTradeOffer) ? t('tradeHandHint') : t('tradeInvalidBanner');
    this._renderQuantityPicker(document.getElementById('ite-give-picker'), this.playerTradeOffer, player.resources, () => this._renderTradeModal(), 'give');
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
      cardBtn.dataset.quantityFocus = `want-${r}-card`;
      cardBtn.title = t('tradeRequestAddTitle', { label: rLabel });
      const src = thumbs[r] || '';
      cardBtn.innerHTML = src
        ? `<img src="${src}" alt="${rLabel}" />`
        : `<span>${RESOURCE_META[r].icon}</span>`;
      cardBtn.addEventListener('click', () => {
        if ((this.playerTradeRequest[r] || 0) < 8) {
          this.playerTradeRequest[r] = (this.playerTradeRequest[r] || 0) + 1;
          this._renderTradeModal();
        }
      });
      cardStageBox.appendChild(cardBtn);
      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'want-plus-btn';
      plusBtn.dataset.quantityFocus = `want-${r}-plus`;
      plusBtn.textContent = '+';
      plusBtn.title = cardBtn.title;
      plusBtn.setAttribute('aria-label', `${cardBtn.title} (${cnt})`);
      plusBtn.disabled = cnt >= 8;
      plusBtn.addEventListener('click', () => cardBtn.click());
      cardStageBox.appendChild(plusBtn);

      if (cnt > 0) {
        const badge = document.createElement('span');
        badge.className = 'want-count-badge';
        badge.textContent = `${cnt}×`;
        cardStageBox.appendChild(badge);

        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'want-minus-btn';
        minusBtn.dataset.quantityFocus = `want-${r}-minus`;
        minusBtn.textContent = '−';
        minusBtn.title = t('tradeRequestSubTitle', { label: rLabel });
        minusBtn.setAttribute('aria-label', `${minusBtn.title} (${cnt})`);
        minusBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.playerTradeRequest[r] = Math.max(0, (this.playerTradeRequest[r] || 0) - 1);
          this._renderTradeModal();
        });
        cardStageBox.appendChild(minusBtn);
      }

      wrap.appendChild(cardStageBox);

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
    bankBtn.disabled = !canBank;
    bankBtn.textContent = t('tradeBankBtn', { rate: displayRate });

    const askBtn = document.getElementById('btn-send-player-trade');
    askBtn.disabled = !(offerSum > 0 && reqSum > 0 && canAfford(player.resources, this.playerTradeOffer));
    if (this.tradeRecipientId !== 'ALL' && this.state.players[this.tradeRecipientId]) {
      askBtn.textContent = t('tradeAskBtnOne', { name: this.state.players[this.tradeRecipientId].name });
    } else {
      askBtn.textContent = t('tradeAskBtnAll');
    }
    this._syncTradeComposeCenter();
    if (focusKey) document.querySelector(`[data-quantity-focus="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  _editRejectedTrade() {
    if (this.liveTrade) { this.playerTradeOffer = { ...this.liveTrade.offer }; this.playerTradeRequest = { ...this.liveTrade.request }; }
    this.isTradeComposing = true;
    this._cancelPendingTrade();
    document.getElementById('trade-proposal-popup')?.classList.add('hidden');
    document.getElementById('modal-trade')?.classList.remove('hidden');
    this._renderTradeModal();
    this._syncTradeComposeCenter();
    this.renderAll();
  }

  _startLivePlayerTrade() {
    const proposerId = getTurnOwnerId(this.state);
    const offer = { ...this.playerTradeOffer };
    const request = { ...this.playerTradeRequest };
    if (!canAfford(this.state.players[proposerId].resources, offer)) { this.isTradeComposing = true; this._renderTradeModal(); return; }
    if (this.isOnline && !this.isNetHost) {
      this.isTradeComposing = false; this._awaitingNewTrade = true;
      this.net.sendGuestAction({
        t: 'act',
        act: 'trade_start',
        offer,
        request,
        recipientId: this.tradeRecipientId || 'ALL',
      });
      return;
    }
    if (this._startLivePlayerTradeAuthoritative(proposerId, offer, request, this.tradeRecipientId || 'ALL') === false) { this.isTradeComposing = true; this._renderTradeModal(); }
  }

  _startLivePlayerTradeAuthoritative(proposerId, offer, request, recipientId = 'ALL') {
    const proposer = this.state?.players?.[proposerId];
    const validMap = map => map && Object.keys(map).every(key => RESOURCES.includes(key)) && RESOURCES.every(key => Number.isInteger(map[key] ?? 0) && (map[key] ?? 0) >= 0 && (map[key] ?? 0) <= 200) && totalCards(map) <= 200;
    if (!proposer || this.state.phase !== 'main' || getTurnOwnerId(this.state) !== proposerId || !validMap(offer) || !validMap(request) || !totalCards(offer) || !totalCards(request) || !canAfford(proposer.resources, offer) || (recipientId !== 'ALL' && (!this.state.players[recipientId] || recipientId === proposerId))) return false;
    const records = this._tradeRecords();
    if ([...records.values()].filter(trade => !trade.finished).length >= 8) return false;
    for (const trade of [...records.values()]) if (trade.finished) this._removeLiveTrade(trade.tradeId);
    this.isTradeComposing = false;
    const durationMs = proposer?.isBot ? 12000 : 15000;
    const recipients =
      recipientId === 'ALL'
        ? this.state.playerOrder.filter((id) => id !== proposerId)
        : [recipientId];

    const responses = {};
    for (const rid of recipients) {
      responses[rid] = 'pending';
    }

    this.liveTrade = {
      tradeId: ++this._tradeSeq,
      proposerId,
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
    this._tradeRecords().set(lt.tradeId, lt);

    lt.intervalId = setInterval(() => {
      if (!this._tradeRecords().has(lt.tradeId) || lt.finished) return;
      const rem = Math.max(0, lt.deadline - performance.now());
      if (rem <= 0) this._withLiveTrade(lt.tradeId, () => this._finishLiveTrade(false, t('tradeExpiredBanner')));
      else if (this.liveTrade === lt && !this.isTradeComposing) this._updateLiveTradeTimerOnly(rem);
    }, 100);

    const shuffledSlots = [...recipients.keys()];
    for (let i = shuffledSlots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffledSlots[i], shuffledSlots[j]] = [shuffledSlots[j], shuffledSlots[i]];
    }

    recipients.forEach((rid, idx) => {
      const opp = this.state.players[rid];
      if (!opp || !opp.isBot || lt.responses[rid] !== 'pending') return;
      const delay = 480 + shuffledSlots[idx] * 440 + Math.floor(Math.random() * 280);
      const tId = setTimeout(() => {
        if (!this._tradeRecords().has(lt.tradeId) || lt.finished) return;
        this._withLiveTrade(lt.tradeId, () => {
        const ok = evaluateBotTradeOffer(this.state, rid, lt.offer, lt.request, lt.proposerId);
        if (ok) {
          this._acceptLiveTrade(rid);
        } else {
          lt.responses[rid] = 'rejected';
          if (lt.recipients.every((id) => lt.responses[id] === 'rejected')) {
            this._finishLiveTrade(false, t('tradeAllRejectedBanner'));
          } else {
            this._renderLiveTradeView();
            if (this.isOnline && this.isNetHost) {
              this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
            }
          }
        }
        });
      }, delay);
      lt.botTimeouts.push(tId);
    });

    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    }
    this._renderTradeModal();
    return true;
  }

  _tickLiveTrade() {
    const trade = this.liveTrade; if (!trade || trade.finished) return;
    const remaining = Math.max(0, trade.deadline - performance.now());
    if (!remaining) this._finishLiveTrade(false, t('tradeExpiredBanner'));
    else this._updateLiveTradeTimerOnly(remaining);
  }

  _updateLiveTradeTimerOnly(remMs) {
    const badge = document.getElementById('ptrade-timer-badge');
    const fill = document.getElementById('ptrade-timer-fill');
    const total = this.liveTrade?.durationMs || 15000;
    if (badge) badge.textContent = `${(remMs / 1000).toFixed(1)}s`;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, (remMs / total) * 100))}%`;
  }

  _acceptLiveTrade(responderId, tradeId = this.liveTrade?.tradeId) {
    return this._withLiveTrade(tradeId, () => this._acceptSelectedLiveTrade(responderId));
  }

  _acceptSelectedLiveTrade(responderId) {
    const lt = this.liveTrade;
    if (!lt || lt.finished || !lt.recipients.includes(responderId) || lt.responses[responderId] !== 'pending') return;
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
        if (this._tradeRecords().get(lt.tradeId) === lt) {
          this._removeLiveTrade(lt.tradeId); this._refreshTradeWindows();
          this.app.cardStage?.animatePlayerTrade(lt.proposerId, responderId, lt.offer, lt.request, this.state, {
            alreadyReservedPending: Boolean(sbRes.ok),
          });
          playToneChime([523, 659, 784], 0.14, 0.06);
        }
      }, 1050);
      return;
    }
    if (this.isOnline && !this.isNetHost) {
      this.net.sendGuestAction({ t: 'act', act: 'trade_respond', tradeId: lt.tradeId, accept: true });
      return;
    }
    const res = performPlayerTrade(this.state, lt.proposerId, responderId, lt.offer, lt.request);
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

    this.app.cardStage?.holdPendingPlayerTrade(lt.proposerId, responderId, lt.offer, lt.request);
    lt.responses[responderId] = 'accepted';
    lt.acceptedBy = responderId;
    const partner = this.state.players[responderId];
    this._pushEventToTurnFeed({
      kind: 'player_trade',
      fromId: lt.proposerId,
      toId: responderId,
      offer: lt.offer,
      req: lt.request,
    });
    this._finishLiveTrade(true, t('tradeAcceptedBanner', { name: partner.name }));
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState({
        kind: 'player_trade',
        fromId: lt.proposerId,
        toId: responderId,
        offer: lt.offer,
        req: lt.request,
      });
    }
    this.renderAll();
    const seq = this._matchSeq;
    setTimeout(() => {
      if (this._tradeRecords().get(lt.tradeId) === lt && seq === this._matchSeq) {
        this._removeLiveTrade(lt.tradeId); this._refreshTradeWindows();
        if (this.isOnline && this.isNetHost) {
          this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
        }
        this.app.cardStage?.animatePlayerTrade(lt.proposerId, responderId, lt.offer, lt.request, this.state, {
          alreadyReservedPending: true,
        });
        playToneChime([523, 659, 784], 0.14, 0.06);
        this.renderAll();
        if (this.state && getActivePlayer(this.state)?.isBot) {
          this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
        }
      }
    }, 1050);
  }

  _finishLiveTrade(success, msg) {
    const lt = this.liveTrade;
    if (!lt) return;
    lt.finished = true;
    lt.succeeded = Boolean(success);
    lt.resultText = msg;
    if (lt.intervalId) clearInterval(lt.intervalId);
    for (const t of lt.botTimeouts) clearTimeout(t);
    lt.intervalId = null;
    lt.botTimeouts = [];
    this._renderLiveTradeView();
    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
    }
    if (!lt.succeeded && !lt.isSandboxPreview && this.state?.players?.[lt.proposerId]?.isBot) {
      const seq = this._matchSeq;
      setTimeout(() => {
        if (this._tradeRecords().get(lt.tradeId) === lt && seq === this._matchSeq) {
          this._removeLiveTrade(lt.tradeId); this._refreshTradeWindows();
          if (this.isOnline && this.isNetHost) {
            this.net.broadcastFx({ fx: 'trade_sync', liveTrade: this._mpSnapshotLiveTrade() });
          }
          this.renderAll();
          if (this.state && getActivePlayer(this.state)?.isBot) {
            this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
          }
        }
      }, 950);
    }
  }

  _renderTradeFan(containerEl, cardMap, thumbs) {
    containerEl.innerHTML = '';
    const keys = [];
    for (const r of RESOURCES) {
      for (let i = 0; i < (cardMap[r] || 0); i++) keys.push(r);
    }
    const n = keys.length;
    if (n === 0) return;

    const stepDeg = n <= 3 ? 11 : Math.max(5.5, 32 / n);
    const overlapPx = n > 1 ? Math.min(28, 12 + n * 2.2) : 0;

    keys.forEach((r, i) => {
      const t = n > 1 ? i - (n - 1) / 2 : 0;
      const rot = t * stepDeg;
      const arcY = t * t * 2.2;

      const card = document.createElement('div');
      card.className = 'pvs-fan-card';
      card.style.zIndex = String(i + 1);
      if (i > 0) card.style.marginLeft = `-${overlapPx.toFixed(1)}px`;
      card.style.transform = `translateY(${arcY.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
      const src = thumbs[r] || '';
      card.innerHTML = src
        ? `<img src="${src}" alt="${RESOURCE_META[r].label}" />`
        : `<span>${RESOURCE_META[r].icon}</span>`;
      containerEl.appendChild(card);
    });
  }

  _renderLiveTradeView() {
    const lt = this.liveTrade;
    if (!lt) return;
    let switcher = document.getElementById('trade-offer-switcher');
    if (!switcher) {
      switcher = document.createElement('div'); switcher.id = 'trade-offer-switcher'; switcher.className = 'trade-offer-switcher';
      document.querySelector('.ptrade-live-head').after(switcher);
    }
    switcher.innerHTML = '';
    const select = document.createElement('select'); select.setAttribute('aria-label', t('tradeOpenOffers'));
    for (const trade of this._tradeRecords().values()) {
      if (this.isOnline && trade.proposerId !== this.localPlayerId && !trade.recipients.includes(this.localPlayerId)) continue;
      const option = document.createElement('option'); option.value = trade.tradeId;
      option.textContent = `${t('tradeOfferNumber', { n: trade.tradeId })}${trade.finished ? ' ✓' : ''}`; option.selected = trade === lt; select.appendChild(option);
    }
    select.onchange = () => { this.liveTrade = this._tradeRecords().get(Number(select.value)); this._renderLiveTradeView(); };
    switcher.appendChild(select);
    if (this._isLocalHumanTurn() && this.state.phase === 'main') {
      const button = document.createElement('button'); button.type = 'button'; button.id = 'btn-new-live-trade'; button.className = 'btn btn-ghost'; button.textContent = t('tradeNewOffer');
      button.disabled = [...this._tradeRecords().values()].filter(trade => !trade.finished).length >= 8;
      button.onclick = () => this.openTradeModal(); switcher.appendChild(button);
    }
    const proposer = this.state.players[lt.proposerId];
    const thumbs = this.app.gameThumbnails?.cards || {};

    const titleEl = document.getElementById('trade-popup-title-el');
    if (titleEl) {
      titleEl.innerHTML = t('tradePopupFromHtml', { hex: proposer.hex, name: proposer.name });
    }
    document.getElementById('btn-cancel-live-trade')?.classList.add('hidden');

    const singleTarget = lt.recipients.length === 1 ? this.state.players[lt.recipients[0]] : null;
    const acceptedPartner = lt.acceptedBy ? this.state.players[lt.acceptedBy] : null;
    const firstHumanTarget = lt.recipients.map((id) => this.state.players[id]).find((p) => p && !p.isBot);

    const amProposer = !proposer.isBot && (!this.isOnline || lt.proposerId === this.localPlayerId);
    if (amProposer) {
      // Proposer's own view (all targets are bots): Left = "You give", Right = "<Target> gives"
      document.getElementById('pvs-left-label').innerHTML = t('tradeYouGive', { hex: proposer.hex });
      const partnerDisplay = acceptedPartner || singleTarget;
      document.getElementById('pvs-right-label').innerHTML = partnerDisplay
        ? t('tradeOtherGives', { hex: partnerDisplay.hex, name: partnerDisplay.name })
        : t('tradeSomeoneGives');
    } else if (proposer.isBot && !firstHumanTarget) {
      // Bot-to-bot offer observer view
      document.getElementById('pvs-left-label').innerHTML = t('tradeOtherGives', {
        hex: proposer.hex,
        name: proposer.name,
      });
      const partnerDisplay = acceptedPartner || singleTarget;
      document.getElementById('pvs-right-label').innerHTML = partnerDisplay
        ? t('tradeOtherGives', { hex: partnerDisplay.hex, name: partnerDisplay.name })
        : t('tradeSomeoneGives');
    } else {
      // Responder/hotseat view: Left = "<Proposer> gives", Right = "You give"
      const localResponder = this.isOnline && lt.recipients.includes(this.localPlayerId) ? this.state.players[this.localPlayerId] : null;
      const rightColorPlayer = acceptedPartner || localResponder || singleTarget || firstHumanTarget;
      document.getElementById('pvs-left-label').innerHTML = t('tradeOtherGives', {
        hex: proposer.hex,
        name: proposer.name,
      });
      document.getElementById('pvs-right-label').innerHTML = rightColorPlayer
        ? t('tradeYouGive', { hex: rightColorPlayer.hex })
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
    const canEditTrade = !lt.succeeded && isMyProposal;
    editBtn?.classList.toggle('hidden', !canEditTrade);
    cancelBtn?.classList.toggle('hidden', !canEditTrade);

    const remMs = lt.finished ? 0 : Math.max(0, lt.deadline - performance.now());
    this._updateLiveTradeTimerOnly(remMs);

    const list = document.getElementById('ptrade-responses');
    const tradeKey = String(lt.tradeId || lt.deadline || 'live');
    if (lt.finished) {
      list.innerHTML = '';
      delete list.dataset.tradeId;
      list.classList.add('hidden');
      this._syncActionBoxCenter('trade-proposal-popup', {
        lockKey: 'trade_live',
        resetKey: tradeKey,
        minMaxH: this._pendingTradeComposeMaxH || 0,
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

    const handleRejectClick = rid => this._rejectLiveTrade(rid, lt.tradeId);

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

      const left = `<span style="display:inline-flex;align-items:center;gap:8px;"><span class="swatch" style="background:${opp.hex}"></span><strong style="color:var(--ink)">${this._escapeHtml(opp.name)}</strong></span>`;
      const isSelfResponder = !opp.isBot && (!this.isOnline || rid === this.localPlayerId);
      if (isSelfResponder && st === 'pending' && !lt.finished) {
        const canAccept = canAfford(opp.resources, lt.request);
        if (isNewRow || !row.classList.contains('is-self-actions')) {
          row.className = 'ptrade-resp-row is-self-actions';
          row.innerHTML = `
            <div class="ptrade-resp-actions-wide">
              <button type="button" class="btn btn-primary" data-yes="${rid}" ${canAccept ? '' : 'disabled'}>${t('tradeAcceptBtn')}</button>
              <button type="button" class="btn btn-ghost" data-no="${rid}">${t('tradeRejectBtn')}</button>
            </div>
          `;
          row.querySelector(`[data-yes="${rid}"]`)?.addEventListener('click', () => this._acceptLiveTrade(rid, lt.tradeId));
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
      lockKey: 'trade_live',
      resetKey: tradeKey,
      minMaxH: this._pendingTradeComposeMaxH || 0,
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
    playToneChime([523, 698], 0.14, 0.06);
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
      const res = performPlayDevCard(this.state, pid, card.id);
      if (!res.ok) return;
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
    const res = performPlayDevCard(this.state, pid, card.id);
    if (!res.ok) return;
    if (card.type === 'knight') {
      this.app.cardStage?.holdPlayedKnight(pid);
    } else if (card.type === 'roadBuilding') {
      this.app.cardStage?.holdDevDeckReturn();
    }
    const awards = this._checkAwardChanges(prevRoad, prevArmy, { skipAnim: true });
    this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: card.type });
    playToneChime([494, 659], 0.14, 0.06);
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
      const yRes = resolveYearOfPlenty(this.state, pid, chosen);
      if (!yRes.ok) return;
      const gm = {};
      for (const g of yRes.gainedKeys || []) gm[g] = (gm[g] || 0) + 1;
      if (yRes.gainedKeys?.length) cs?.animatePayouts({ [pid]: gm }, this.state);
      ev = { kind: 'year_of_plenty', pid, gainedMap: yRes.gainedKeys?.length ? gm : null };
    } else if (mode === 'monopoly') {
      const resKey = chosen[0];
      const mRes = resolveMonopoly(this.state, pid, resKey);
      if (!mRes.ok) return;
      if (mRes.totalTaken > 0) cs?.animateMonopolyTransfer(pid, resKey, mRes.takenByVictim, this.state);
      ev = { kind: 'monopoly', pid, resKey, totalTaken: mRes.totalTaken, takenByVictim: mRes.takenByVictim };
    }
    this._pushEventToTurnFeed(ev);
    document.getElementById('modal-dev-pick')?.classList.add('hidden');
    playToneChime([587, 784], 0.15, 0.06);
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this._mpBroadcastGameState(ev);
    }
  }

  _performBankTradeAuthoritative(pid, offer, req) {
    if (!this.state) return;
    const res = performBankTradeSelection(this.state, pid, offer, req);
    if (!res.ok) return;
    this._closeTradeUI();
    this.app.cardStage?.animateSpendToBank(pid, offer, this.state);
    this.app.cardStage?.animatePayouts({ [pid]: req }, this.state);
    this._pushEventToTurnFeed({ kind: 'bank_trade', pid, offer, req });
    playToneChime([523, 659], 0.12, 0.06);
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
    this.app.cardStage?.closeInspect();
    this._closeTradeUI();
    endTurn(this.state);
    this._holdDiceEnlarge(1000);
    playToneChime([392, 494], 0.1, 0.05);
    this._syncToolForPhase();
    this._syncQuitButtonUI();
    this.renderAll();
    if (this.isOnline && this.isNetHost) {
      this.net.broadcastFx({ fx: 'trade_sync', liveTrade: null });
      this._mpBroadcastGameState();
    }
    this._maybeRunBotTurn();
  }

  _renderDevPickModal() {
    const isYoP = this.devPickMode === 'yearOfPlenty';
    const maxPick = isYoP ? 2 : 1;
    const thumbs = this.app.gameThumbnails?.cards || {};
    const actorId = this.devPickActorId || (this.state ? getTurnOwnerId(this.state) : this.app.activePlayerId || 'rot');
    const actor = this.state?.players?.[actorId];
    const locDev = tDev(this.devPickMode || 'monopoly');
    const actorBar = document.getElementById('dev-pick-actor-bar');
    if (actorBar) {
      const hex = actor?.hex || '#d11a1a';
      const isMe = !this.devPickIsOther && (!actor?.isBot || this.isSandboxScenarioPreview);
      const line = isMe
        ? t('devPickYouActivate', { card: locDev.label })
        : t('devActivatesLine', { name: actor?.name || tColor(actorId), card: locDev.label });
      actorBar.innerHTML = `<span class="tf-dot" style="background:${hex};box-shadow:0 0 8px ${hex}"></span><span>${line}</span>`;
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
          if (this.devPickChosen.length >= 2) this.devPickChosen.shift();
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

  // --- Bot-Orchestrierung ---------------------------------------------------

  _runBotPlayedDevFollowup(pid, res, awards, curTok) {
    this._botActionWaitUntil = performance.now() + 500;
    const seq = this._matchSeq;
    setTimeout(() => {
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
    if (this.isOnline && !this.isNetHost) return;
    const active = getActivePlayer(this.state);
    if (!active || !active.isBot) return;

    const token = ++this.botToken;
    const waitEnlargeMs = Math.max(0, (this._diceEnlargeWaitUntil || 0) - performance.now());
    const effectiveDelay = waitEnlargeMs > 0 ? Math.max(delayMs, waitEnlargeMs + 320) : delayMs;
    setTimeout(() => {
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
        const res = performPlayDevCard(this.state, pid, act.cardId, act.params);
        if (res.ok) {
          if (res.type === 'knight') this.app.cardStage?.holdPlayedKnight(pid);
          else if (res.type === 'roadBuilding' || res.type === 'yearOfPlenty' || res.type === 'monopoly') {
            this.app.cardStage?.holdDevDeckReturn();
          }
          const awards = this._checkAwardChanges(prevRoad, prevArmy, { skipAnim: true });
          this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: res.type });
          if (this.isOnline && this.isNetHost) {
            this._mpBroadcastGameState({ kind: 'play_dev', pid, devType: res.type, ...awards });
          }
          this.renderAll();
          const curTok = token;
          this._announceDevCardPlay(pid, res.type, {
            releaseDeckHold: res.type !== 'knight',
            onDone: () => this._runBotPlayedDevFollowup(pid, res, awards, curTok),
          });
          return;
        }
        this.renderAll();
        this._maybeRunBotTurn(BOT_TIMING.BETWEEN_ACTIONS);
        return;
      }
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
        const mvEv = { kind: 'move_robber', pid, hexId: hx, autoStolen: res.autoStolen || null };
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
          setTimeout(() => {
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
          setTimeout(() => {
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
          setTimeout(() => {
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
          setTimeout(() => {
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
        const res = performPlayDevCard(this.state, pid, act.cardId, act.params);
        if (res.ok) {
          if (res.type === 'knight') this.app.cardStage?.holdPlayedKnight(pid);
          else if (res.type === 'roadBuilding' || res.type === 'yearOfPlenty' || res.type === 'monopoly') {
            this.app.cardStage?.holdDevDeckReturn();
          }
          const awards = this._checkAwardChanges(prevRoad, prevArmy, { skipAnim: true });
          this._pushEventToTurnFeed({ kind: 'play_dev', pid, devType: res.type });
          if (this.isOnline && this.isNetHost) {
            this._mpBroadcastGameState({ kind: 'play_dev', pid, devType: res.type, ...awards });
          }
          this.renderAll();
          const curTok = token;
          this._announceDevCardPlay(pid, res.type, {
            releaseDeckHold: res.type !== 'knight',
            onDone: () => this._runBotPlayedDevFollowup(pid, res, awards, curTok),
          });
          return;
        }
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
    if (this.state && this._waitingSeats.has(getActivePlayerId(this.state)) && !getActivePlayer(this.state)?.isBot) return false;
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
    if (this.state.phase === 'discard') {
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
    if (this._waitingSeats.has(getActivePlayerId(this.state)) && !getActivePlayer(this.state).isBot) return;
    const phase = this.state.phase;
    const activeId = getActivePlayerId(this.state);
    this._turnTimerKey = '';
    this._turnTimerDeadline = 0;
    this._turnTimerSecondsLeft = 0;

    if (phase === 'determine_starter' || phase === 'roll') {
      this._executePhysicsRoll(0.28);
      return;
    }
    if (phase === 'discard' && this.state.discardQueue.length > 0) {
      const head = this.state.discardQueue[0];
      const plan = chooseBotDiscard(this.state, head.playerId, head.required);
      performDiscard(this.state, head.playerId, plan);
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      this.app.cardStage?.animateSpendToBank(head.playerId, plan, this.state);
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
        timeoutEv = { kind: 'move_robber', pid: activeId, hexId: hx, autoStolen: res.autoStolen || null };
        if (this.state.phase === 'robber_steal' && res.targets.length >= 2) {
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
    const timerEl = document.getElementById('turn-timer-box');
    const showTimer =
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
    const active = (visId && this.state.players[visId]) || getActivePlayer(this.state);
    const mustMove = this.state.phase === 'robber_move' && this._isLocalHumanTurn();
    const activeHint = this.state.phase === 'robber_move' ? (this._robberHint || this._hoverRobberHint || (mustMove ? t('phaseRobberMove') : '')) : '';
    banner.classList.toggle('robber-required', mustMove);

    if (!activeHint) {
      banner.classList.add('hidden');
      return;
    }

    banner.classList.remove('hidden');
    banner.style.setProperty('--banner-hex', active.hex || '#fbbf24');
    banner.innerHTML = `<span class="turn-timer-pill urgent">${activeHint}</span>`;
  }

  _resetTurnFeed() {
    this.turnFeedGroups = [];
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

  _pushTurnFeed(pid, text, { appendToLatestSetup = false, target = null } = {}) {
    if (!this.state || !pid || !text) return;
    const player = this.state.players?.[pid];
    if (!player) return;
    const isSetup = this.state.phase === 'founding_settlement' || this.state.phase === 'founding_road' || this.state.phase === 'determine_starter';
    const turnKey = isSetup
      ? `setup:${this.state.founding?.index ?? 0}:${this.state.starterRoll?.round ?? 1}:${pid}`
      : `t${this.state.turnNumber}:${pid}`;

    // Group only consecutive actions so interleaved players remain chronological.
    let grp = this.turnFeedGroups.at(-1);
    if (!grp || grp.pid !== pid || grp.turnKey !== turnKey) {
      grp = { turnKey, turn: this.state.turnNumber, setup: isSetup || appendToLatestSetup, pid, name: player.name, hex: player.hex, items: [] };
      this.turnFeedGroups.push(grp);
    }
    grp.items.push({ text, target });
    this.state.publicHistory = this.turnFeedGroups;
    this._renderTurnFeed();
  }

  _pushEventToTurnFeed(ev) {
    if (!ev || !this.state) return;
    if (ev.kind === 'place_road') {
      this._pushTurnFeed(ev.pid, t('feedBuiltRoad'), { appendToLatestSetup: Boolean(ev.isFounding), target: { kind: 'edge', id: ev.id } });
    } else if (ev.kind === 'place_settlement') {
      this._pushTurnFeed(ev.pid, t('feedBuiltSettle'), { target: { kind: 'vertex', id: ev.id } });
    } else if (ev.kind === 'upgrade_city') {
      this._pushTurnFeed(ev.pid, t('feedBuiltCity'), { target: { kind: 'vertex', id: ev.id } });
    } else if (ev.kind === 'buy_dev') {
      this._pushTurnFeed(ev.pid, t('feedBoughtDev'));
    } else if (ev.kind === 'play_dev' && ev.devType) {
      this._pushTurnFeed(ev.pid, t('feedPlayedDev', { card: tDev(ev.devType).label || ev.devType }));
    } else if (ev.kind === 'year_of_plenty') {
      const items = this._formatResMap(ev.gainedMap);
      this._pushTurnFeed(ev.pid, items ? t('feedYoPGained', { items }) : t('feedPlayedDev', { card: tDev('yearOfPlenty').label }));
    } else if (ev.kind === 'monopoly') {
      this._pushTurnFeed(ev.pid, t('feedMonoTaken', { res: tRes(ev.resKey).label, n: ev.totalTaken || 0 }));
    } else if (ev.kind === 'move_robber') {
      this._pushTurnFeed(ev.pid, t('feedRobberMoved'), { target: { kind: 'hex', id: ev.hexId } });
      if (ev.autoStolen?.victimId) {
        const vName = this.state.players?.[ev.autoStolen.victimId]?.name || '';
        this._pushTurnFeed(ev.pid, t('feedStoleCard', { name: vName }));
      }
    } else if (ev.kind === 'steal_card' && ev.victimId && ev.thiefId) {
      const vName = this.state.players?.[ev.victimId]?.name || '';
      this._pushTurnFeed(ev.thiefId, t('feedStoleCard', { name: vName }));
    } else if (ev.kind === 'discard' && ev.pid) {
      this._pushTurnFeed(ev.pid, t('feedDiscarded', { n: totalCards(ev.plan || {}) }));
    } else if (ev.kind === 'bank_trade') {
      this._pushTurnFeed(
        ev.pid,
        t('feedBankTrade', {
          give: this._formatResMap(ev.offer),
          get: this._formatResMap(ev.req),
        })
      );
    } else if (ev.kind === 'player_trade') {
      const pTo = this.state.players?.[ev.toId]?.name || '';
      this._pushTurnFeed(
        ev.fromId,
        t('feedPlayerTrade', {
          name: pTo,
          give: this._formatResMap(ev.offer),
          get: this._formatResMap(ev.req),
        })
      );
    }
  }

  _renderTurnFeed() {
    const panel = document.getElementById('turn-feed-panel');
    if (!panel) return;
    if (!this.isGameActive || !this.userPrefs.showTurnFeed || !this.state) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }

    const activePid = this.state.phase !== 'gameover' ? this.getVisualActivePlayerId() : null;
    const isSetup =
      this.state.phase === 'founding_settlement' ||
      this.state.phase === 'founding_road' ||
      this.state.phase === 'determine_starter';
    const currentTurnKey = activePid
      ? isSetup
        ? `setup:${this.state.founding?.index ?? 0}:${this.state.starterRoll?.round ?? 1}:${activePid}`
        : `t${this.state.turnNumber}:${activePid}`
      : null;

    let groups = visibleHistory(this.state, this.turnFeedGroups).map((g) => ({ ...g, isActiveTurn: false }));
    if (activePid && this.state.players?.[activePid]) {
      const p = this.state.players[activePid];
      const existingIdx = groups.findIndex((g) => g.pid === activePid && g.turnKey === currentTurnKey);
      if (existingIdx >= 0) {
        groups[existingIdx].isActiveTurn = true;
      } else {
        groups.push({
          turnKey: currentTurnKey,
          pid: activePid,
          name: p.name,
          hex: p.hex,
          items: [],
          isActiveTurn: true,
        });
      }
    }

    if (groups.length === 0) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }

    panel.classList.remove('hidden');
    const followLatest = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 40;
    const len = groups.length;
    panel.innerHTML = groups
      .map((grp, idx) => {
        const isPrev = activePid ? !grp.isActiveTurn : idx < len - 1;
        const itemLines = grp.items.map((item, itemIndex) => `<div tabindex="0" class="tf-item-line" data-log-group="${idx}" data-log-item="${itemIndex}"><span class="tf-bullet">·</span><span>${this._escapeHtml(typeof item === 'string' ? item : item.text)}</span></div>`);
        if (grp.isActiveTurn) {
          itemLines.push(`<div class="tf-item-line tf-thinking">${t('feedThinking')}</div>`);
        }
        return `
          <div class="tf-turn-group${isPrev ? ' is-prev' : ''}">
            <div class="tf-turn-head">
              <span class="tf-dot" style="background:${grp.hex};box-shadow:0 0 6px ${grp.hex}"></span>
              <span>${this._escapeHtml(grp.name)} · ${grp.setup ? t('historySetup') : t('historyTurn', { n: grp.turn ?? this.state.turnNumber })}</span>
            </div>
            <div class="tf-turn-items">${itemLines.join('')}</div>
          </div>
        `;
      })
      .join('');
    panel.querySelectorAll('[data-log-item]').forEach((line) => {
      const target = groups[Number(line.dataset.logGroup)]?.items[Number(line.dataset.logItem)]?.target;
      for (const type of ['mouseenter', 'focus']) line.addEventListener(type, () => this.app.highlightLogTarget(target));
      for (const type of ['mouseleave', 'blur']) line.addEventListener(type, () => this.app.highlightLogTarget(null));
    });
    if (followLatest) panel.scrollTop = panel.scrollHeight;
  }

  _escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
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

  _renderSandboxScenarios() {
    const box = document.getElementById('sandbox-scenarios');
    if (!box) return;
    const persp = this.sandboxScenarioPersp === 'you' ? 'you' : 'opp';
    const buttons =
      persp === 'you'
        ? [
            ['self_trade', 'sbScenTradeSelf'],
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
            ['opp_discard', 'sbScenOppDiscard'],
            ['knight', 'sbScenKnight'],
            ['roadBuilding', 'sbScenRoads'],
            ['monopoly', 'sbScenMonopoly'],
            ['yearOfPlenty', 'sbScenYoP'],
            ['award_road_opp', 'sbScenAwardRoad'],
            ['award_army_opp', 'sbScenAwardArmy'],
          ];
    const winScenario = persp === 'you' ? ['i_won', 'sbScenIWon'] : ['opp_won', 'sbScenOppWon'];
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
      <div class="sb-win-row">
        <button type="button" class="sb-scenario-btn is-win-btn" data-sb-scenario="${winScenario[0]}">${t(winScenario[1])}</button>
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
  }

  _ensureSandboxPreviewState() {
    if (this.isGameActive && this.state) return this.state;
    const modeKey = this.app.modeKey || '3-4';
    const colors = this.app.assets.boardSlots?.playerColors || {};
    const slotIds = modeKey === '5-6' ? ['rot', 'blau', 'gelb', 'gruen', 'schwarz', 'weiss'] : ['rot', 'blau', 'gelb', 'gruen'];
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
    this.localPlayerId = humanId;
    if (!this.app.cardStage?.active) {
      this.app.cardStage?.setLocalPlayerId(humanId);
      this.app.cardStage?.setActive(true);
    }
    this.app.cardStage?.syncState(this.state, humanId);
    return this.state;
  }

  _triggerSandboxScenario(kind) {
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
              playToneChime([587, 784], 0.12, 0.06);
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
              playToneChime([440 + idx * 80], 0.1, 0.05);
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
          playToneChime([587, 784], 0.15, 0.06);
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
          playToneChime([523, 698], 0.14, 0.06);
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
      playToneChime([523, 698], 0.14, 0.06);
      cs?.animateBuyDevCard(meId, card, BUILD_COSTS.devCard, state);
      return;
    }

    if (kind === 'award_road_you' || kind === 'award_road_opp') {
      const targetId = kind === 'award_road_you' ? meId : oppId;
      const prevId = state.longestRoadPlayerId;
      state.longestRoadPlayerId = targetId;
      state.longestRoadLength = Math.max(5, state.longestRoadLength || 5);
      state.players[targetId].roadLength = state.longestRoadLength;
      playToneChime([523, 659, 784], 0.15, 0.07);
      cs?.animateAwardTransfer('longestRoad', prevId, targetId, state);
      return;
    }

    if (kind === 'award_army_you' || kind === 'award_army_opp') {
      const targetId = kind === 'award_army_you' ? meId : oppId;
      const prevId = state.largestArmyPlayerId;
      state.largestArmyPlayerId = targetId;
      state.largestArmyCount = Math.max(3, state.largestArmyCount || 3);
      state.players[targetId].knightsPlayed = Math.max(state.players[targetId].knightsPlayed || 0, 3);
      playToneChime([523, 659, 784], 0.15, 0.07);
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
        playToneChime([587, 784], 0.12, 0.06);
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
    this._victoryShownMatchSeq = -1;
    this._showGameOverModal(true);
  }

  renderAll() {
    const roomButton = document.getElementById('btn-current-room');
    if (roomButton) {
      roomButton.classList.toggle('hidden', !this.isOnline || !this.mpRoomCode);
      roomButton.textContent = `Room ${this.mpRoomCode} · Copy`;
    }
    if (!this.isGameActive || !this.state) return;
    const state = this.state;
    if ((!this.isOnline || this.isNetHost) && !this.isSandboxScenarioPreview) {
      clearTimeout(this._autoSaveTimer);
      this._autoSaveTimer = setTimeout(() => {
        if (!this.isGameActive || !this.state) return;
        this._saveHostGameLocally();
      }, 250);
    }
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

    // 1. Sync 3D Tabletop Card Trays, Opponent Floating Stations, Bottom Hand & Colored Station Badges
    this.app.cardStage?.syncState(state, this.getVisualActivePlayerId());
    if (this.app.overviewMode) this.app._refreshOverviewPieces();

    // 2. Contextual robber hint / timer sync
    this._renderPhaseBanner();

    const displayPid =
      this.isOnline && this.localPlayerId && state.players[this.localPlayerId]
        ? this.localPlayerId
        : isHuman
        ? activeId
        : state.playerOrder.find((id) => !state.players[id].isBot) || activeId;
    const dispPlayer = state.players[displayPid];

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

    const vpPill = document.getElementById('self-vp-pill');
    if (vpPill) {
      if (dispPlayer) {
        const pubVp = getPlayerScore(state, dispPlayer.id, false);
        const totalVp = getPlayerScore(state, dispPlayer.id, true);
        const secretVp = totalVp - pubVp;
        const pColor = this.app.assets.boardSlots?.playerColors?.[dispPlayer.id]?.hex || '#f2c15a';
        vpPill.innerHTML = `<span class="vp-dot" style="background:${pColor}"></span><span class="vp-val">${secretVp > 0 ? `${pubVp} + ${secretVp} VP` : `${pubVp} VP`}</span>`;
        vpPill.title = `${totalVp} / ${state.winVp || 10} VP`;
        vpPill.classList.remove('hidden');
      } else {
        vpPill.classList.add('hidden');
      }
    }

    const tradeBtn = document.getElementById('btn-open-trade');
    tradeBtn.disabled = !isMainPhase;
    const tradeOpen = !document.getElementById('modal-trade')?.classList.contains('hidden');
    tradeBtn.classList.toggle('active', Boolean(isMainPhase && tradeOpen));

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
    const valid = ['overview', 'resources', 'dice', 'activity'].includes(tabKey) ? tabKey : 'overview';
    this._goActiveTab = valid;
    document.querySelectorAll('.go-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.goTab === valid);
    });
    ['overview', 'resources', 'dice', 'activity'].forEach((k) => {
      document.getElementById(`go-panel-${k}`)?.classList.toggle('hidden', k !== valid);
    });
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
    this._clearLiveTrade();
    this.app.cardStage?.closeInspect({ skipReturnAnim: true });
    this._hideAllModals();
    const state = this.state;
    const winner = state.players[state.winnerId];
    const isSelfWin = isSandboxPreview
      ? state.winnerId === (this.localPlayerId || 'rot')
      : !winner?.isBot && (!this.isOnline || winner?.id === this.localPlayerId);

    const sorted = state.playerOrder
      .slice()
      .sort((a, b) => {
        if (a === state.winnerId) return -1;
        if (b === state.winnerId) return 1;
        if (isSandboxPreview) return 0;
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
    if (heroTitleEl) {
      const label = isSelfWin ? t('winYouWon') : t('winOtherWon', { name: winner.name });
      heroTitleEl.innerHTML = `<span class="victory-hero-dot" style="background:${winner.hex};box-shadow:0 0 14px ${winner.hex}"></span><span>${label}</span>`;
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
      goTitleEl.innerHTML = `<span class="gameover-winner-dot" style="background:${winner.hex};box-shadow:0 0 10px ${winner.hex}"></span><span>${winLabel}</span>`;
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
        const vp = isSandboxPreview ? (pid === state.winnerId ? 10 : Math.max(4, 9 - idx)) : getPlayerScore(state, pid, true);
        const st = state.stats?.perPlayer?.[pid] || {};
        const eco = calcResEconomy(st);
        const avgSec = st.turnCount > 0 ? `${(st.totalTurnMs / st.turnCount / 1000).toFixed(1)}s` : '—';
        const isSelfRow = pid === selfPid;
        const vpSecret = (p.devCards || []).filter((c) => c.type === 'vp').length;
        const vpTags = [];
        if (vpSecret > 0) vpTags.push(`+${vpSecret}★`);
        return `
          <div class="go-stat-row is-6col${isSelfRow ? ' is-winner' : ''}">
            <span class="go-stat-player">
              <span class="swatch" style="background:${p.hex}"></span>
              <strong>${p.name}</strong>
            </span>
            <span class="go-stat-vp">${vp}${vpTags.length ? `<span class="go-vp-tags">${vpTags.join(' ')}</span>` : ''}</span>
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
                  <span class="swatch" style="background:${p.hex}"></span>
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
                <span class="swatch" style="background:${p.hex}"></span>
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
      playToneChime([523, 659, 784, 1046], 0.2, 0.08);
    } else {
      playToneChime([392, 494, 587], 0.18, 0.07);
    }

    const revealStatsModal = () => {
      introEl?.classList.add('hidden');
      document.getElementById('modal-gameover')?.classList.remove('hidden');
    };

    if (introEl) {
      introEl.classList.remove('hidden');
      const timer = setTimeout(revealStatsModal, isSelfWin ? 2200 : 1850);
      introEl.onclick = () => {
        clearTimeout(timer);
        revealStatsModal();
      };
    } else {
      revealStatsModal();
    }
  }

  _hideAllModals() {
    ['modal-discard', 'modal-steal', 'modal-trade', 'trade-proposal-popup', 'modal-dev', 'modal-dev-pick', 'modal-gameover'].forEach((id) => {
      document.getElementById(id)?.classList.add('hidden');
    });
    this.app.cardStage?.setDiscardSelection(emptyHand(), false);
  }

  // --- UI Event Bindings ----------------------------------------------------

  _bindUI() {
    document.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const modal = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')]
        .filter(element => element.getClientRects().length)
        .sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0)).at(-1);
      if (!modal) return;
      const controls = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
        .filter(element => element.getClientRects().length && !element.closest('.hidden'));
      const first = controls[0], last = controls.at(-1); if (!first) return;
      if (!modal.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    }, true);
    document.addEventListener('keydown', (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || (event.key !== 'Escape' && event.target.closest('input, textarea, select, [contenteditable="true"]'))) return;
      const click = (selector) => {
        const button = document.querySelector(selector);
        if (!button || button.disabled || button.closest('.hidden') || !button.getClientRects().length) return false;
        event.preventDefault(); button.click(); return true;
      };
      if (event.key === 'Escape') {
        if (click('#btn-close-save') || click('#btn-close-settings') || click('#btn-cancel-live-trade') || click('#btn-close-trade')) return;
      }
      if ([' ', 'Enter'].includes(event.key) && event.target.closest('button, a')) return;
      if (!this.isGameActive) return;
      if (!document.getElementById('trade-proposal-popup').classList.contains('hidden')) {
        if (event.key.toLowerCase() === 'a') click('[data-yes]');
        if (event.key.toLowerCase() === 'd') click('[data-no]');
        return;
      }
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      const keys = { ' ': '#btn-dice-roll', '1': '[data-game-tool="road"]', '2': '[data-game-tool="settlement"]', '3': '[data-game-tool="city"]', '4': '#btn-buy-dev', t: '#btn-open-trade', e: '#btn-end-turn', Enter: '#btn-discard-confirm' };
      if (['1', '2', '3'].includes(event.key)) {
        const button = document.querySelector(keys[event.key]);
        if (button && !button.disabled && !button.closest('.hidden') && this.app.activeTool === button.dataset.gameTool) {
          event.preventDefault(); this.app.focusKeyboardBoard(); return;
        }
        if (click(keys[event.key])) this.app.focusKeyboardBoard();
      } else if (keys[event.key]) click(keys[event.key]);
    });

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
    document.getElementById('btn-home-sandbox')?.addEventListener('click', () => {
      this.startSandboxMode();
    });
    document.getElementById('btn-setup-back')?.addEventListener('click', () => {
      if (this.mpView === 'lobby') return;
      if (this.mpView === 'pending') this._mpLeaveRoom();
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
    document.getElementById('btn-mp-join')?.addEventListener('click', () => this._mpJoinByCode());
    document.getElementById('input-mp-join-code')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._mpJoinByCode();
      }
    });
    document.getElementById('btn-mp-copy-code')?.addEventListener('click', async () => {
      if (!this.mpRoomCode) return;
      try {
        await navigator.clipboard?.writeText(this.mpRoomCode);
      } catch (_) {}
      const btn = document.getElementById('btn-mp-copy-code');
      if (btn) {
        btn.textContent = t('mpCopied');
        setTimeout(() => {
          btn.textContent = t('mpCopy');
        }, 1600);
      }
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
      this._mpLeaveRoom();
      this.setupPlayTab = 'online';
      this._renderSetupModal();
    });
    document.getElementById('btn-mp-start')?.addEventListener('click', () => this._mpHostStartMatch());
    document.getElementById('btn-gameover-lobby')?.addEventListener('click', () => this._mpReturnToLobby());

    document.querySelectorAll('.setup-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mpView === 'lobby' && !this.isNetHost) return;
        const nextMode = btn.dataset.setupMode === '5-6' ? '5-6' : '3-4';
        if (this.setupDraft.modeKey === nextMode) return;
        this.setupDraft.modeKey = nextMode;
        if (this.mpView === 'lobby') {
          this.mpCapacity = this._mpClampCapacity(nextMode, nextMode === '5-6' ? Math.max(5, this.mpHumans.length) : 4);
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
        this.app.shuffleIsland(true, { avoidAdjacentSameResource: this.setupDraft.balancedTerrain });
        this._renderSetupModal();
        if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
      });
    });

    document.getElementById('chk-hide-tokens').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.hideTokensInFounding = e.target.checked;
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('chk-friendly-robber').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.friendlyRobber = e.target.checked;
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('chk-hide-bank').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.hideBankCounts = e.target.checked;
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('chk-sbp').addEventListener('change', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.useSpecialBuildPhase = e.target.checked;
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    // Personal In-Game Settings Modal & Fullscreen Toggle
    document.getElementById('btn-fullscreen')?.addEventListener('click', () => this._toggleFullscreen());
    document.addEventListener('fullscreenchange', () => this._syncFullscreenBtn());
    document.addEventListener('webkitfullscreenchange', () => this._syncFullscreenBtn());
    this._syncFullscreenBtn();
    document.getElementById('btn-open-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-close-settings')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('btn-done-settings')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('modal-settings')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-settings') this.closeSettingsModal();
    });
    for (const [id, delta] of [['btn-scale-minus', -5], ['btn-scale-plus', 5]]) {
      document.getElementById(id)?.addEventListener('click', () => {
        this._updateUiScalePreview(this._previewScaleDraft + delta);
        document.getElementById('range-ui-scale').value = String(this._previewScaleDraft);
      });
    }
    document.getElementById('btn-open-scale-preview')?.addEventListener('click', () => this.openUiScalePreview());
    document.getElementById('range-ui-scale')?.addEventListener('input', (e) => {
      this._updateUiScalePreview(Number(e.target.value));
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
    document.querySelectorAll('.pref-cam-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.camMode === 'top' ? 'top' : 'angle';
        this.app.resetCamera(false, mode, 0.55);
        this._renderSettingsModal();
      });
    });
    document.querySelectorAll('.pref-barpos-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pos = btn.dataset.barPos === 'right' ? 'right' : 'bottom';
        this.userPrefs.actionBarPos = pos;
        this._saveUserPrefs();
        this.app.setActionBarPosition?.(pos, true);
        this._renderSettingsModal();
      });
    });

    document.getElementById('range-win-vp').addEventListener('input', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.winVp = Number(e.target.value);
      document.getElementById('val-win-vp').textContent = String(this.setupDraft.winVp);
      if (this.mpView === 'lobby' && this.isNetHost) this._mpBroadcastLobby();
    });

    document.getElementById('range-discard-limit').addEventListener('input', (e) => {
      if (this.mpView === 'lobby' && !this.isNetHost) return;
      this.setupDraft.discardLimit = Number(e.target.value);
      document.getElementById('val-discard-limit').textContent = String(this.setupDraft.discardLimit);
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
        if (!['easy', 'medium', 'hard', 'pro'].includes(diff)) return;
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
      const nextColor = COLOR_ORDER.find((c) => !used.has(c)) || 'weiss';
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
        if (this.mpCapacity <= 4 && this.setupDraft.modeKey === '5-6') {
          this.setupDraft.modeKey = '3-4';
          this.app.switchBoardMode('3-4', false, { animateTransition: true });
        }
        this._renderSetupModal();
        this._mpBroadcastLobby();
        return;
      }
      if (this.setupDraft.slots.length <= 3) return;
      this.setupDraft.slots.pop();
      if (this.setupDraft.slots.length <= 4 && this.setupDraft.modeKey === '5-6') {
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
        playToneChime([587, 784], 0.15, 0.06);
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
    document.getElementById('btn-close-trade').addEventListener('click', () => this._closeTradeComposer());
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
    document.getElementById('btn-cancel-live-trade').addEventListener('click', () => { this._cancelPendingTrade(); this.renderAll(); });

    // Inline Discard events (cards glide directly from center graphic slots into bank trays!)
    document.getElementById('btn-discard-auto')?.addEventListener('click', () => {
      if (!this.state || this.state.discardQueue.length === 0) return;
      const head = this._localDiscardEntry();
      if (!head) return;
      if (this.isOnline && head.playerId !== this.localPlayerId) return;
      this.discardDraft = chooseBotDiscard(this.state, head.playerId, head.required);
      this._renderDiscardRows(head.playerId, head.required);
    });
    document.getElementById('btn-discard-confirm').addEventListener('click', () => {
      if (!this.state || this.state.discardQueue.length === 0) return;
      const head = this._localDiscardEntry();
      if (!head) return;
      if (this.isOnline && head.playerId !== this.localPlayerId) return;
      const plan = { ...this.discardDraft };
      if (this.isOnline && !this.isNetHost) {
        this.app.cardStage?.setDiscardSelection(emptyHand(), false);
        this.app.cardStage?.animateSpendToBank(head.playerId, plan, this.state);
        document.getElementById('modal-discard').classList.add('hidden');
        this.net?.sendGuestAction({ t: 'act', act: 'discard', plan });
        return;
      }
      const res = performDiscard(this.state, head.playerId, plan);
      if (!res.ok) return;
      this._pushEventToTurnFeed({ kind: 'discard', pid: head.playerId, plan });
      this.app.cardStage?.setDiscardSelection(emptyHand(), false);
      this.app.cardStage?.animateSpendToBank(head.playerId, plan, this.state);
      this.app.cardStage?.syncState(this.state, this.getVisualActivePlayerId());
      document.getElementById('modal-discard').classList.add('hidden');
      if (this.isOnline && this.isNetHost) {
        this._mpBroadcastGameState({ kind: 'discard', pid: head.playerId, plan });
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
  }
}
