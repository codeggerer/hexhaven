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
  assert.equal(computePlayerLongestRoad(s, 'rot'), 1, 'Foreign buildings still interrupt longest-road scoring');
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
  Object.assign(c, { state: s, isNetHost: true, isGameActive: true, _resumeSeats: new Map([[token, human]]), mpPeerToColor: new Map(), mpColorToPeer: new Map() });
  for (const method of ['_cancelBot', '_mpBroadcastGameState', 'renderAll', '_maybeRunBotTurn']) c[method] = () => {};
  s.players.blau.isBot = true;
  c._mpHandleHostReceive({ t: 'hello', resumeToken: token }, 'new');
  assert.equal(c.mpPeerToColor.get('new'), 'blau'); assert.equal(s.players.blau.isBot, false);
  assert.equal(human.disconnected, false);
}
console.log('ALL IMPROVEMENT REGRESSION TESTS PASSED');
