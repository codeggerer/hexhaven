import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGameState, canBuildRoadAt, performDiscard, emptyHand, computePlayerLongestRoad } from '../src/gameEngine.js';
import { serializeGameStateForPlayer } from '../src/mpSync.js';
import { GameController } from '../src/gameController.js';
const slots = JSON.parse(fs.readFileSync(new URL('../public/data/board_slots.json', import.meta.url)));
function state() {
  const modeData = slots.modes['3-4'];
  return createGameState({ modeKey: '3-4', modeData, boardConfig: { robberHexId: 0, tiles: modeData.hexes.map(h => ({ hexId: h.id, resource: 'holz', token: 6 })) }, playerColors: slots.playerColors, setupPlayers: [{ id: 'rot', name: 'Red' }, { id: 'blau', name: 'Blue' }, { id: 'gelb', name: 'Yellow' }] });
}
{
  const s = state(); s.players.rot.resources = { ...emptyHand(), holz: 5, lehm: 5 };
  const vertex = s.modeData.vertices.find(v => v.edgeIds.length >= 2);
  const [ownedEdge, extension] = vertex.edgeIds;
  s.roads.set(ownedEdge, { playerId: 'rot' });
  s.settlements.set(vertex.id, { playerId: 'blau', kind: 'city' });
  assert.equal(canBuildRoadAt(s, 'rot', extension), true, 'An own road can extend through a foreign city');
  s.roads.set(extension, { playerId: 'rot' });
  assert.equal(computePlayerLongestRoad(s, 'rot'), 2, 'Foreign buildings no longer interrupt longest-road scoring');
}
{
  const s = state(); s.phase = 'discard';
  s.players.rot.resources = { ...emptyHand(), holz: 8 };
  s.players.blau.resources = { ...emptyHand(), holz: 8 };
  s.discardQueue = [{ playerId: 'rot', required: 4 }, { playerId: 'blau', required: 4 }];
  assert.equal(performDiscard(s, 'blau', { holz: 3.5, lehm: .5 }).ok, false);
  assert.equal(performDiscard(s, 'blau', { holz: 4 }).ok, true, 'A later player can discard before the queue head');
  assert.equal(s.phase, 'discard');
  assert.equal(performDiscard(s, 'blau', { holz: 4 }).ok, false, 'A discard cannot be submitted twice');
  assert.equal(performDiscard(s, 'rot', { holz: 4 }).ok, true);
  assert.equal(s.phase, 'robber_move');
}
{
  const s = state(); s.phase = 'main'; s.turnNumber = 1;
  const c = Object.create(GameController.prototype);
  c.state = s; c.turnFeedGroups = []; c._renderTurnFeed = () => {};
  c._pushTurnFeed('rot', 'First road'); c._pushTurnFeed('rot', 'First road');
  c._pushTurnFeed('blau', 'Discard'); c._pushTurnFeed('rot', 'Robber');
  s.turnNumber = 2; c._pushTurnFeed('rot', 'New turn');
  assert.equal(c.turnFeedGroups.length, 4);
  assert.equal(c.turnFeedGroups[0].items.length, 2, 'Repeated actions remain in history');
  s.players.blau.devCards = [{ id: 'secret', type: 'vp' }];
  const publicState = serializeGameStateForPlayer(s, 'rot');
  assert.equal(publicState.publicHistory.length, 4);
  assert.equal(publicState.players.blau.devCards[0].type, 'hidden');
}
{
  const s = state(); const c = Object.create(GameController.prototype);
  const token = 'f7aa960e-c30e-4945-9555-7068f55aef01';
  const human = { peerId: 'old', colorId: 'blau', disconnected: true };
  Object.assign(c, { state: s, isNetHost: true, isGameActive: true, _resumeSeats: new Map([[token, human]]), _disconnectTimers: new Map(), _waitingSeats: new Set(), mpPeerToColor: new Map(), mpColorToPeer: new Map() });
  for (const method of ['_cancelBot', '_mpBroadcastGameState', 'renderAll', '_maybeRunBotTurn']) c[method] = () => {};
  s.players.blau.isBot = true;
  c._mpHandleHostReceive({ t: 'hello', resumeToken: token }, 'new');
  assert.equal(c.mpPeerToColor.get('new'), 'blau'); assert.equal(s.players.blau.isBot, false);
  assert.equal(human.disconnected, false);
}
const { createBackup, encodeBackup, decodeBackup } = await import('../src/sessionBackup.js');
{
  const s = state(); s.players.rot.name = 'Jörg 🧱'; s.phase = 'main';
  s.roads.set(0, { playerId: 'rot' }); s.settlements.set(0, { playerId: 'blau', kind: 'city', variant: 0 });
  s.players.blau.devCards = [{ id: 'secret', type: 'vp' }];
  const encoded = encodeBackup(createBackup(s, s.boardConfig, {}));
  const restored = decodeBackup(encoded, slots);
  assert.equal(restored.state.players.rot.name, 'Jörg 🧱');
  assert.equal(restored.state.players.blau.devCards[0].type, 'vp');
  assert.equal(restored.state.roads.get(0).playerId, 'rot');
  assert.equal(restored.state.tileByHex.get(0).resource, 'holz');
  assert.equal(restored.state.modeData, slots.modes['3-4']);
  assert.throws(() => decodeBackup('broken', slots), /Invalid save/);
  const invalid = createBackup(s, s.boardConfig); invalid.state.players.blau.devCards[0].type = 'hidden';
  assert.throws(() => decodeBackup(encodeBackup(invalid), slots), /complete host/);
  const legacy = createBackup(s, s.boardConfig); legacy.state.roads = [...s.roads]; legacy.state.settlements = [...s.settlements];
  assert.equal(decodeBackup(encodeBackup(legacy), slots).state.settlements.get(0).kind, 'city');
}
console.log('ALL IMPROVEMENT REGRESSION TESTS PASSED');
const { roomConfig } = await import('../src/net.js');
assert.equal(roomConfig({}).relayConfig.redundancy, 3);
assert.deepEqual(roomConfig({ VITE_SIGNALING_RELAYS: '["wss://relay.example"]' }).relayConfig.urls, ['wss://relay.example']);
assert.equal(roomConfig({ VITE_WEBRTC_ICE_SERVERS: '[{"urls":"turns:turn.example"}]' }).rtcConfig.iceCandidatePoolSize, 2);
assert.throws(() => roomConfig({ VITE_SIGNALING_RELAYS: '["http://wrong.example"]' }), /wss/);
console.log('NETWORK CONFIGURATION TESTS PASSED');

const { encodeVerifiedBackup, decodeVerifiedBackup } = await import('../src/sessionBackup.js');
const oldSave = JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-host-save.json', import.meta.url)));
// This fixture was produced with the unmodified upstream game engine during discard.
// Compare the entire persisted state, not just a few visible fields.
const oldRestored = await decodeVerifiedBackup(encodeBackup(oldSave), slots);
assert.equal(oldRestored.integrityVerified, false);
assert.deepEqual(createBackup(oldRestored.state, oldRestored.boardConfig, oldRestored.setupDraft).state, oldSave.state);
assert.deepEqual(oldRestored.boardConfig, oldSave.boardConfig);
assert.equal(oldRestored.state.players.blau.devCards[0].type, 'vp');
assert.equal(oldRestored.state.phase, 'discard');
const checkedExport = await encodeVerifiedBackup(oldSave);
const checkedImport = await decodeVerifiedBackup(checkedExport, slots);
assert.equal(checkedImport.integrityVerified, true);
assert.deepEqual(createBackup(checkedImport.state, checkedImport.boardConfig, checkedImport.setupDraft).state, oldSave.state);
const damaged = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(checkedExport), char => char.charCodeAt(0))));
damaged.state.players.rot.resources.holz += 1;
await assert.rejects(() => decodeVerifiedBackup(encodeBackup(damaged), slots), /integrity check failed/);
await assert.rejects(() => decodeVerifiedBackup(checkedExport.slice(0, -20), slots), /Invalid save/);
console.log('UPSTREAM LEGACY SAVE AND SHA-256 INTEGRITY TESTS PASSED');

{
  const s = state();
  const c = Object.create(GameController.prototype);
  Object.assign(c, { state: s, isNetHost: true, _restoredRoom: true, _restoredGuestMode: 'wait',
    _waitingSeats: new Set(), _disconnectTimers: new Map(), mpColorToPeer: new Map([['rot', 'host']]) });
  for (const method of ['_cancelBot', '_mpBroadcastGameState', '_syncToolForPhase', 'renderAll', '_renderRecoveryRequests', '_processDiscardQueue', '_maybeRunBotTurn']) c[method] = () => {};
  s.players.blau.isBot = false; s.players.gelb.isBot = true;
  c._scheduleSeatBot('blau');
  assert.equal(c._disconnectTimers.size, 0, 'Restored waiting seats have no 60-second takeover timer');
  assert.equal(s.players.blau.isBot, false);
  c._setRestoredGuestMode('bots');
  assert.equal(s.players.blau.isBot, true);
  c._setRestoredGuestMode('wait');
  assert.equal(s.players.blau.isBot, false, 'Host can pause a replacement bot and resume waiting');
  assert.equal(s.players.gelb.isBot, true, 'Original bots remain bots');
  c.mpColorToPeer.set('blau', 'guest');
  c._setRestoredGuestMode('bots');
  assert.equal(s.players.blau.isBot, false, 'Connected guests are never changed into bots');
  c.isNetHost = false;
  c._setRestoredGuestMode('wait');
  assert.equal(c._restoredGuestMode, 'bots', 'Only the host can change recovery policy');
}
console.log('RESTORED ROOM WAIT/BOT POLICY TESTS PASSED');

const { nextBoardTarget } = await import('../src/boardNavigation.js');
{
  const targets = [{ id: 1, x: 0, y: 0 }, { id: 2, x: 1, y: 0 }, { id: 3, x: 0, y: 1 }, { id: 4, x: -1, y: 0 }];
  assert.equal(nextBoardTarget(targets, 1, 'ArrowRight').id, 2);
  assert.equal(nextBoardTarget(targets, 1, 'ArrowLeft').id, 4);
  assert.equal(nextBoardTarget(targets, 1, 'ArrowDown').id, 3);
  assert.equal(nextBoardTarget(targets, 3, 'ArrowUp').id, 1);
  assert.equal(nextBoardTarget(targets, 2, 'ArrowRight').id, 2);
  assert.equal(nextBoardTarget(targets, null, 'Home').id, 4);
  assert.equal(nextBoardTarget([], 1, 'ArrowLeft'), null);
}
console.log('SPATIAL BOARD KEYBOARD NAVIGATION TESTS PASSED');

{
  const s = state(); s.phase = 'main'; s.activePlayerIndex = 0;
  for (const p of Object.values(s.players)) { p.isBot = false; p.resources = { ...emptyHand(), holz: 0, lehm: 1, erz: 1 }; }
  s.players.rot.resources = { ...emptyHand(), holz: 1 };
  const c = Object.create(GameController.prototype);
  Object.assign(c, { state: s, isOnline: false, pendingTrades: new Map(), liveTrade: null, _tradeSeq: 0, _matchSeq: 1, app: { cardStage: { holdPendingPlayerTrade() {} } } });
  for (const name of ['_renderTradeModal','_renderLiveTradeView','_refreshTradeWindows','renderAll','_pushEventToTurnFeed']) c[name] = () => {};
  c._startLivePlayerTradeAuthoritative('rot', { holz: 1 }, { lehm: 1 }, 'blau');
  const first = c.liveTrade.tradeId;
  c._startLivePlayerTradeAuthoritative('rot', { holz: 1 }, { erz: 1 }, 'gelb');
  const second = c.liveTrade.tradeId;
  assert.equal(c.pendingTrades.size, 2, 'Starting a new offer preserves the first pending offer');
  c._acceptLiveTrade('blau', first);
  assert.equal(c.liveTrade.tradeId, second, 'Responding to another offer preserves selected offer');
  assert.equal(c.pendingTrades.get(first).succeeded, true);
  assert.equal(c.pendingTrades.get(second).finished, false);
  assert.equal(s.players.rot.resources.holz, 0);
  c._acceptLiveTrade('gelb', second);
  assert.equal(c.pendingTrades.get(second).succeeded, false, 'Overlapping offers cannot spend the same resources twice');
  assert.equal(s.players.gelb.resources.erz, 1);
  assert.equal(c._mpSnapshotLiveTrade().offers.length, 2);
  c._cancelPendingTrade(first);
  assert.equal(c.pendingTrades.has(second), true, 'Cancelling one offer leaves the other offer intact');
  c._clearLiveTrade();
  assert.equal(c.pendingTrades.size, 0);
  s.players.rot.resources.holz = 9;
  assert.equal(c._startLivePlayerTradeAuthoritative('rot', { holz: 9 }, { lehm: 1 }, 'blau'), true, 'Offers can include more than eight owned cards');
  assert.equal(c._startLivePlayerTradeAuthoritative('rot', { holz: 10 }, { lehm: 1 }, 'blau'), false, 'Stale or unaffordable offers are rejected');
  c._clearLiveTrade();
}
console.log('CONCURRENT TRADE ROUTING AND DOUBLE-SPEND TESTS PASSED');

const { historyStartTurn, visibleHistory } = await import('../src/history.js');
{
  const s = state(); s.phase = 'main'; s.historyMode = 'recent'; s.turnNumber = 10;
  s.publicHistory = [{ setup: true, turn: 1, items: [] }, ...Array.from({ length: 10 }, (_, index) => ({ turn: index + 1, items: [{ text: 'Public action' }] }))];
  s.logs = Array.from({ length: 10 }, (_, index) => ({ turn: index + 1, text: 'Public action' }));
  assert.equal(historyStartTurn(s), 7);
  assert.deepEqual(visibleHistory(s).map(group => group.turn), [7, 8, 9, 10]);
  const guest = serializeGameStateForPlayer(s, 'blau');
  assert.deepEqual(guest.publicHistory.map(group => group.turn), [7, 8, 9, 10]);
  assert.deepEqual(guest.logs.map(entry => entry.turn), [7, 8, 9, 10]);
  s.historyMode = 'full';
  assert.equal(serializeGameStateForPlayer(s, 'blau').publicHistory.length, 11);
  s.historyMode = 'recent'; s.phase = 'founding_settlement';
  assert.equal(visibleHistory(s).length, 11, 'Founding history remains available during setup');
}
console.log('HOST HISTORY RULE AND SNAPSHOT FILTERING TESTS PASSED');
