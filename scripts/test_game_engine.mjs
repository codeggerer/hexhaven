import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateShuffledBoard } from '../src/boardGenerator.js';
import {
  RESOURCES,
  BUILD_COSTS,
  emptyHand,
  totalCards,
  createGameState,
  getActivePlayerId,
  getPlayerScore,
  getPlayerTradeRates,
  canBuildRoadAt,
  computePlayerLongestRoad,
  updateLongestRoadAward,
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
  canPlaceRobberAtHex,
} from '../src/gameEngine.js';
import { canPlaceRoad } from '../src/rules.js';
import {
  serializeGameStateForPlayer,
  deserializeGameState,
  serializeAuthoritativeState,
  deserializeAuthoritativeState,
  serializeBoardConfig,
  encodeSaveSnapshotBase64,
  decodeSaveSnapshotBase64,
} from '../src/mpSync.js';
import {
  IslandNet,
  NET_TRANSPORT_MODES,
  normalizeNetTransportMode,
  NOSTR_RELAYS,
  TORRENT_TRACKERS,
  TORRENT_RTC_CONFIG,
  TRYSTERO_STRATEGY_URLS,
  TRYSTERO_URLS,
  PEERJS_URLS,
  buildTrysteroRoomConfig,
  formatPeerJsHostId,
  buildPeerJsConfig,
} from '../src/net.js';
import {
  chooseBotFoundingSettlement,
  chooseBotFoundingRoad,
  chooseBotDiscard,
  chooseBotRobberHex,
  chooseBotStealVictim,
  chooseBotFreeRoadEdge,
  decideBotNextAction,
  evaluateBotTradeOffer,
} from '../src/botAI.js';

const slots = JSON.parse(fs.readFileSync(new URL('../public/data/board_slots.json', import.meta.url), 'utf8'));

function makeTestBoard(modeKey) {
  const modeData = slots.modes[modeKey];
  // Deterministic non-desert setup: hex 0 is desert, remaining hexes alternate resources & tokens
  const resCycle = ['holz', 'lehm', 'schaf', 'weizen', 'erz'];
  const tokCycle = [6, 8, 5, 9, 4, 10, 3, 11, 2, 12];
  const tiles = modeData.hexes.map((h, idx) => {
    if (idx === 0) return { hexId: h.id, resource: 'wueste', token: null, rotationY: 0 };
    return {
      hexId: h.id,
      resource: resCycle[(idx - 1) % resCycle.length],
      token: tokCycle[(idx - 1) % tokCycle.length],
      rotationY: 0,
    };
  });
  return { modeData, boardConfig: { robberHexId: 0, tiles } };
}

function deterministicRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Test 1: Start-Auswürfeln (inkl. Stechen!), Snake-Draft Gründung, verdeckte Zahlen & Startrohstoffe
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const setupPlayers = [
    { id: 'rot', name: 'Rot', isBot: false },
    { id: 'blau', name: 'Blau', isBot: false },
    { id: 'orange', name: 'Orange', isBot: false },
  ];
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers,
    hideTokensInFounding: true,
    rng: deterministicRng(7),
  });

  // Runde 1: Rot=8, Blau=8, Orange=5 -> Stechen zwischen Rot & Blau!
  assert.equal(state.phase, 'determine_starter');
  assert.equal(state.tokensRevealed, false);
  assert.equal(applyStarterRoll(state, 4, 4).stage, 'next_contender'); // Rot 8
  assert.equal(applyStarterRoll(state, 5, 3).stage, 'next_contender'); // Blau 8
  const tie = applyStarterRoll(state, 2, 3); // Orange 5
  assert.equal(tie.stage, 'tiebreaker');
  assert.deepEqual(tie.winners, ['rot', 'blau']);
  assert.equal(getActivePlayerId(state), 'rot');

  // Stechen Runde 2: Rot=6, Blau=9 -> Blau gewinnt & Reihenfolge dreht zu ['blau', 'orange', 'rot']!
  assert.equal(applyStarterRoll(state, 3, 3).stage, 'next_contender');
  const winRoll = applyStarterRoll(state, 4, 5);
  assert.equal(winRoll.stage, 'winner');
  assert.equal(winRoll.winnerId, 'blau');
  assert.deepEqual(state.playerOrder, ['blau', 'orange', 'rot']);
  assert.equal(state.phase, 'founding_settlement');

  const expectedOrder = ['blau', 'orange', 'rot', 'rot', 'orange', 'blau'];
  let lastRoadRes = null;
  for (let step = 0; step < expectedOrder.length; step++) {
    const pid = expectedOrder[step];
    assert.equal(state.phase, 'founding_settlement');
    assert.equal(getActivePlayerId(state), pid);
    const vPick = chooseBotFoundingSettlement(state, pid);
    const resS = performFoundingSettlement(state, pid, vPick);
    assert.equal(resS.ok, true);
    if (step < 3) {
      assert.equal(totalCards(state.players[pid].resources), 0, '1. Siedlung gibt keine Startrohstoffe');
    } else {
      assert.ok(resS.gained.length >= 1, '2. Siedlung gibt Startrohstoffe anangrenzender Felder');
    }

    assert.equal(state.phase, 'founding_road');
    assert.equal(getActivePlayerId(state), pid);
    const ePick = chooseBotFoundingRoad(state, pid);
    lastRoadRes = performFoundingRoad(state, pid, ePick);
    assert.equal(lastRoadRes.ok, true);
  }

  assert.equal(lastRoadRes.revealTokens, true, 'Letzte Gründungsstraße triggert Fragezeichen-Aufdecken');
  assert.equal(state.tokensRevealed, true);
  assert.equal(state.phase, 'roll');
  assert.equal(getActivePlayerId(state), 'blau');
  assert.equal(state.players.rot.availableSettlementVariants.length, 3);
  assert.equal(state.players.rot.availableRoads, 13);
}

// Test 2: Würfelertrag, Stadt-Verdopplung & Räuber-Blockade
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  // Hex 1 auf Zahl 6 mit Holz setzen
  boardConfig.tiles[1] = { hexId: 1, resource: 'holz', token: 6, rotationY: 0 };
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  // Suche einen Vertex an Hex 1, der nicht an Hex 0 (falls anderweitig belegt) kollidiert
  const vHex1 = modeData.vertices.find((v) => v.hexIds.includes(1));
  state.settlements.set(vHex1.id, { playerId: 'rot', variant: 0, kind: 'city' });
  state.phase = 'roll';
  state.robberHexId = 0;

  const r1 = applyDiceRoll(state, 2, 4); // sum = 6
  assert.equal(r1.ok, true);
  assert.equal(r1.payouts.rot.holz, 2, 'Stadt liefert 2 Holz');

  // Versetze Räuber auf Hex 1 -> blockiert Ertrag!
  state.phase = 'robber_move';
  state.robberHexId = 1;
  state.phase = 'roll';
  const r2 = applyDiceRoll(state, 3, 3);
  assert.equal(r2.payouts.rot?.holz || 0, 0, 'Räuber blockiert Holz auf Hex 1');
}

// Test 3: 7-Wurf -> Abwerfen bei > 7 Karten, Räuber versetzen & Stehlen
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.players.rot.resources = { holz: 4, lehm: 3, schaf: 2, weizen: 0, erz: 0 }; // 9 Karten -> 4 abwerfen
  state.players.blau.resources = { holz: 0, lehm: 0, schaf: 0, weizen: 4, erz: 0 }; // 4 Karten -> nichts
  const vOnHex2 = modeData.vertices.find((v) => v.hexIds.includes(2));
  state.settlements.set(vOnHex2.id, { playerId: 'blau', variant: 0, kind: 'settlement' });
  state.phase = 'roll';

  const roll7 = applyDiceRoll(state, 3, 4);
  assert.equal(roll7.sum, 7);
  assert.equal(state.phase, 'discard');
  assert.equal(state.discardQueue.length, 1);
  assert.equal(state.discardQueue[0].required, 4);

  const disc = performDiscard(state, 'rot', { holz: 2, lehm: 2, schaf: 0, weizen: 0, erz: 0 });
  assert.equal(disc.ok, true);
  assert.equal(totalCards(state.players.rot.resources), 5);
  assert.equal(state.phase, 'robber_move');

  const move = performMoveRobber(state, 'rot', 2);
  assert.equal(move.ok, true);
  assert.equal(move.autoStolen?.stolenResource, 'weizen');
  assert.equal(state.players.rot.resources.weizen, 1);
  assert.equal(state.players.blau.resources.weizen, 3);
  assert.equal(state.phase, 'main');
}

// Test 4: Hafen-Handelskurse (3:1 & 2:1) & Bankhandel
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  assert.equal(getPlayerTradeRates(state, 'rot').erz, 4);
  const erzHarborV = modeData.vertices.find((v) => v.harbor === 'erz');
  const genHarborV = modeData.vertices.find((v) => v.harbor === '3:1');
  state.settlements.set(genHarborV.id, { playerId: 'rot', variant: 0, kind: 'settlement' });
  assert.equal(getPlayerTradeRates(state, 'rot').holz, 3);
  state.settlements.set(erzHarborV.id, { playerId: 'rot', variant: 1, kind: 'settlement' });
  assert.equal(getPlayerTradeRates(state, 'rot').erz, 2);

  state.players.rot.resources.erz = 2;
  const bt = performBankTrade(state, 'rot', 'erz', 'weizen', 1);
  assert.equal(bt.ok, true);
  assert.equal(state.players.rot.resources.erz, 0);
  assert.equal(state.players.rot.resources.weizen, 1);

  // Test 4b: Inline Bank/Harbor multi-selection check (3:1 Holz + 2:1 Erz -> 2 Wunschrohstoffe)
  state.players.rot.resources = { holz: 3, lehm: 0, schaf: 0, weizen: 0, erz: 2 };
  assert.equal(
    canExecuteBankTradeSelection(state, 'rot', { holz: 3, erz: 2 }, { lehm: 1, schaf: 1 }),
    true
  );
  assert.equal(
    canExecuteBankTradeSelection(state, 'rot', { holz: 2, erz: 2 }, { lehm: 1, schaf: 1 }),
    false
  );
  const bts = performBankTradeSelection(state, 'rot', { holz: 3, erz: 2 }, { lehm: 1, schaf: 1 });
  assert.equal(bts.ok, true);
  assert.deepEqual(state.players.rot.resources, { holz: 0, lehm: 1, schaf: 1, weizen: 0, erz: 0 });
}

// Test 5: Längste Handelsstraße & Unterbrechung durch Gegner-Siedlung
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  // Finde eine Kette von 5 Kanten auf dem Brett
  const chain = [];
  let curV = 10;
  const visitedV = new Set([curV]);
  for (let k = 0; k < 5; k++) {
    const vObj = modeData.vertices[curV];
    const eid = vObj.edgeIds.find((id) => {
      const e = modeData.edges[id];
      const other = e.u === curV ? e.v : e.u;
      return !visitedV.has(other);
    });
    const edge = modeData.edges[eid];
    chain.push({ edgeId: eid, u: curV, v: edge.u === curV ? edge.v : edge.u });
    curV = chain[chain.length - 1].v;
    visitedV.add(curV);
  }

  for (const step of chain) state.roads.set(step.edgeId, { playerId: 'rot' });
  assert.equal(computePlayerLongestRoad(state, 'rot'), 5);

  // Setze gegnerische Siedlung auf den mittleren Vertex (nach 2 Kanten) -> max Weg = max(2, 3) = 3!
  const midVid = chain[1].v;
  state.settlements.set(midVid, { playerId: 'blau', variant: 0, kind: 'settlement' });
  assert.equal(computePlayerLongestRoad(state, 'rot'), 3, 'Gegner-Siedlung teilt Handelsstraße auf 2 und 3');
}

// Test 6: Entwicklungskarten, Cooldown, Stadt-Upgrade gibt Siedlungsdesign zurück, & 10-Siegpunkt-Sieg
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  state.devDeck = ['monopoly', 'knight', 'knight', 'knight']; // LIFO pop
  state.players.rot.resources = { holz: 0, lehm: 0, schaf: 1, weizen: 3, erz: 4 };
  const buy1 = performBuyDevCard(state, 'rot');
  assert.equal(buy1.ok, true);
  assert.equal(buy1.card.type, 'knight');

  // Darf im selben Zug nicht gespielt werden
  const playSameTurn = performPlayDevCard(state, 'rot', buy1.card.id);
  assert.equal(playSameTurn.ok, false);

  // Nächster Zug: Stadt-Upgrade testet Design-Pool Rückgabe & Rittermacht
  state.turnNumber += 1;
  state.playedDevThisTurn = false;
  const v0 = 0;
  state.settlements.set(v0, { playerId: 'rot', variant: 2, kind: 'settlement' });
  state.players.rot.availableSettlementVariants = [0, 1, 3, 4];
  const up = performUpgradeCity(state, 'rot', v0);
  assert.equal(up.ok, true);
  assert.deepEqual(state.players.rot.availableSettlementVariants, [0, 1, 2, 3, 4], 'Siedlungsdesign 2 zurück im Pool');

  // Monopol & VP Sieg prüfen
  state.players.blau.resources.holz = 3;
  state.players.rot.devCards.push({ id: 999, type: 'monopoly', boughtTurn: 1 });
  const mono = performPlayDevCard(state, 'rot', 999, { resource: 'holz' });
  assert.equal(mono.totalTaken, 3);
  assert.equal(state.players.rot.resources.holz, 3);
  assert.equal(state.players.blau.resources.holz, 0);

  // 8 weitere VP Karten geben -> Stadt (2) + 8 VP = 10 -> Sieg im eigenen Zug!
  for (let i = 0; i < 8; i++) state.players.rot.devCards.push({ id: 1000 + i, type: 'vp', boughtTurn: 1 });
  const endRes = endTurn(state);
  assert.equal(endRes.gameover, true);
  assert.equal(state.winnerId, 'rot');
  assert.equal(getPlayerScore(state, 'rot', true), 10);
}

// Test 7: Vollständige 5-6 Bot-Simulation inkl. Sonderbauphase
{
  const { modeData, boardConfig } = makeTestBoard('5-6');
  const rng = deterministicRng(2026);
  const setupPlayers = [
    { id: 'rot', name: 'Bot 1', isBot: true },
    { id: 'blau', name: 'Bot 2', isBot: true },
    { id: 'orange', name: 'Bot 3', isBot: true },
    { id: 'gruen', name: 'Bot 4', isBot: true },
    { id: 'weiss', name: 'Bot 5', isBot: true },
  ];
  const state = createGameState({
    modeKey: '5-6',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers,
    useSpecialBuildPhase: true,
    rng,
  });

  let guard = 0;
  while (state.phase !== 'gameover' && guard++ < 4000) {
    const pid = getActivePlayerId(state);
    if (state.phase === 'determine_starter') {
      const d1 = 1 + Math.floor(rng() * 6);
      const d2 = 1 + Math.floor(rng() * 6);
      assert.equal(applyStarterRoll(state, d1, d2).ok, true);
    } else if (state.phase === 'founding_settlement') {
      assert.equal(performFoundingSettlement(state, pid, chooseBotFoundingSettlement(state, pid)).ok, true);
    } else if (state.phase === 'founding_road') {
      assert.equal(performFoundingRoad(state, pid, chooseBotFoundingRoad(state, pid)).ok, true);
    } else if (state.phase === 'roll') {
      const act = decideBotNextAction(state, pid);
      if (act.type === 'playDev') {
        assert.equal(performPlayDevCard(state, pid, act.cardId, act.params).ok, true);
      } else {
        const d1 = 1 + Math.floor(rng() * 6);
        const d2 = 1 + Math.floor(rng() * 6);
        assert.equal(applyDiceRoll(state, d1, d2).ok, true);
      }
    } else if (state.phase === 'discard') {
      const req = state.discardQueue[0];
      assert.equal(performDiscard(state, req.playerId, chooseBotDiscard(state, req.playerId, req.required)).ok, true);
    } else if (state.phase === 'robber_move') {
      const hx = chooseBotRobberHex(state, pid);
      assert.equal(performMoveRobber(state, pid, hx, rng).ok, true);
    } else if (state.phase === 'robber_steal') {
      const victim = chooseBotStealVictim(state, pid, state._stealTargets || []);
      assert.equal(performStealCard(state, pid, victim || state._stealTargets[0], rng).ok, true);
    } else if (state.phase === 'free_roads') {
      const eid = chooseBotFreeRoadEdge(state, pid);
      if (eid != null && performBuildRoad(state, pid, eid, { isFree: true }).ok) {
        // ok
      } else {
        state.phase = 'main';
      }
    } else if (state.phase === 'main' || state.phase === 'special_build') {
      const act = decideBotNextAction(state, pid);
      if (act.type === 'buildCity') performUpgradeCity(state, pid, act.vertexId);
      else if (act.type === 'buildSettlement') performBuildSettlement(state, pid, act.vertexId);
      else if (act.type === 'buildRoad') performBuildRoad(state, pid, act.edgeId);
      else if (act.type === 'buyDevCard') performBuyDevCard(state, pid);
      else if (act.type === 'bankTrade') performBankTrade(state, pid, act.giveRes, act.getRes, 1);
      else if (act.type === 'playDev') performPlayDevCard(state, pid, act.cardId, act.params);
      else if (act.type === 'proposeTrade') {
        state.botTradeAttemptsThisTurn = (state.botTradeAttemptsThisTurn || 0) + 1;
        const targets = act.recipientId === 'ALL' ? state.playerOrder.filter((id) => id !== pid) : [act.recipientId];
        for (const tid of targets) {
          if (evaluateBotTradeOffer(state, tid, act.offer, act.request, pid)) {
            performPlayerTrade(state, pid, tid, act.offer, act.request);
            break;
          }
        }
      } else endTurn(state);
    } else {
      throw new Error(`Unerwartete Phase: ${state.phase}`);
    }
  }
  assert.ok(guard > 50, 'Bot-Simulation lief plausibel');
  console.log(`5-6 Bot-Simulation nach ${guard} Schritten in Phase "${state.phase}" (Zug ${state.turnNumber}, Sieger: ${state.winnerId || 'noch keiner'})`);

  // 7b. Verifizieren, dass Sonderbauphase ausschließlich den gegenüberliegenden Spieler einreiht
  const sbTest = createGameState({
    modeKey: '5-6',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: true },
      { id: 'orange', name: 'Orange', isBot: true },
      { id: 'gruen', name: 'Grün', isBot: true },
      { id: 'lila', name: 'Lila', isBot: true },
      { id: 'weiss', name: 'Weiß', isBot: true },
    ],
    useSpecialBuildPhase: true,
    rng: deterministicRng(99),
  });
  sbTest.phase = 'main';
  sbTest.activePlayerIndex = 0; // Rot
  for (const pid of sbTest.playerOrder) {
    sbTest.players[pid].resources = { holz: 0, lehm: 0, schaf: 1, weizen: 1, erz: 1 };
  }
  const sbEnd = endTurn(sbTest);
  assert.equal(sbEnd.phase, 'special_build');
  assert.deepEqual(sbTest.specialBuildQueue, ['blau', 'orange', 'gruen', 'lila', 'weiss']); // Alle anderen im Uhrzeigersinn
  for (let k = 0; k < 4; k++) {
    const step = endTurn(sbTest);
    assert.equal(step.phase, 'special_build');
  }
  const afterSbp = endTurn(sbTest);
  assert.equal(afterSbp.phase, 'roll');
  assert.equal(sbTest.playerOrder[sbTest.activePlayerIndex], 'blau'); // Spieler links von Rot würfelt als nächstes
}

// Test 8: Colonist Regeln (Freundlicher Räuber, Ausgewogener Würfel-Bag, Abwurflimit & Custom Siegpunkte)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const rng = deterministicRng(777);
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
    friendlyRobber: true,
    hideBankCounts: true,
    discardLimit: 5,
    winVp: 5,
    rng,
  });

  // 8b. Kartenabwurflimit = 5 statt 7
  state.phase = 'roll';
  state.players.rot.resources = { holz: 5, lehm: 0, schaf: 0, weizen: 0, erz: 0 }; // == 5 -> kein Abwurf
  state.players.blau.resources = { holz: 6, lehm: 0, schaf: 0, weizen: 0, erz: 0 }; // > 5 -> Abwurf 3
  applyDiceRoll(state, 3, 4);
  assert.equal(state.phase, 'discard');
  assert.equal(state.discardQueue.length, 1);
  assert.equal(state.discardQueue[0].playerId, 'blau');
  assert.equal(state.discardQueue[0].required, 3);

  // 8c. Freundlicher Räuber: Orange hat 3 öffentliche SP (angreifbar), Blau hat 2 SP (geschützt)
  const hUnprotected = modeData.hexes.find((h) => h.id !== state.robberHexId && h.id !== 1);
  const vBlue = modeData.vertices.find((v) => v.hexIds.includes(1) && !v.hexIds.includes(hUnprotected.id));
  const vYellowA = modeData.vertices.find((v) => v.hexIds.includes(hUnprotected.id) && !v.hexIds.includes(1));
  // Zwei weitere isolierte Siedlungen für Orange -> 3 SP
  const vYellowB = modeData.vertices.find((v) => !v.hexIds.includes(1) && v.id !== vYellowA.id);
  const vYellowC = modeData.vertices.find((v) => !v.hexIds.includes(1) && v.id !== vYellowA.id && v.id !== vYellowB.id);

  state.settlements.set(vBlue.id, { playerId: 'blau', variant: 0, kind: 'settlement' });
  state.settlements.set(vYellowA.id, { playerId: 'orange', variant: 0, kind: 'settlement' });
  state.settlements.set(vYellowB.id, { playerId: 'orange', variant: 1, kind: 'settlement' });
  state.settlements.set(vYellowC.id, { playerId: 'orange', variant: 2, kind: 'settlement' });

  state.discardQueue = [];
  state.phase = 'robber_move';
  assert.equal(canPlaceRobberAtHex(state, 'rot', 1), false, 'Hex mit Spieler < 3 SP geschützt');
  assert.equal(canPlaceRobberAtHex(state, 'rot', hUnprotected.id), true, 'Hex nur mit Orange (3 SP) erlaubt');
  const blockedRes = performMoveRobber(state, 'rot', 1, rng);
  assert.equal(blockedRes.ok, false);
  const okRob = performMoveRobber(state, 'rot', hUnprotected.id, rng);
  assert.equal(okRob.ok, true);

  // 8d. Sieg bei custom winVp = 5
  for (let i = 0; i < 5; i++) state.players.rot.devCards.push({ id: 5000 + i, type: 'vp', boughtTurn: 1 });
  const endRes = endTurn(state);
  assert.equal(endRes.gameover, true);
  assert.equal(state.winnerId, 'rot');

  // 8e. Mindestens 3 Spieler erforderlich
  assert.throws(() =>
    createGameState({
      modeKey: '3-4',
      modeData,
      boardConfig,
      playerColors: slots.playerColors,
      setupPlayers: [
        { id: 'rot', name: 'Rot', isBot: false },
        { id: 'blau', name: 'Blau', isBot: false },
      ],
    })
  );
}

// Test 9: Bot-Schwierigkeitsstufen (Kartenzählen, Zielschutz beim Abwurf & Profi-Simulation)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const rng = deterministicRng(4242);
  const proState = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Bot Pro 1', isBot: true },
      { id: 'blau', name: 'Bot Pro 2', isBot: true },
      { id: 'orange', name: 'Bot Pro 3', isBot: true },
      { id: 'gruen', name: 'Bot Pro 4', isBot: true },
    ],
    botDifficulty: 'pro',
    rng,
  });
  assert.equal(proState.botDifficulty, 'pro');

  // 9a. Kartenzählen beim Räuber-Steal: Blau hat 3 von 5 Karten, die Rot für seine Stadt braucht
  const vRot = modeData.vertices.find((v) => v.hexIds.length === 3);
  proState.settlements.set(vRot.id, { playerId: 'rot', variant: 0, kind: 'settlement' });
  proState.players.rot.resources = { holz: 0, lehm: 0, schaf: 0, weizen: 2, erz: 1 }; // braucht noch 2 Erz für Stadt!
  proState.players.blau.resources = { holz: 1, lehm: 1, schaf: 0, weizen: 0, erz: 3 };
  proState.players.orange.resources = { holz: 3, lehm: 2, schaf: 0, weizen: 0, erz: 0 };
  proState.memory.hands.blau = { holz: 1, lehm: 1, schaf: 0, weizen: 0, erz: 3 };
  proState.memory.hands.orange = { holz: 3, lehm: 2, schaf: 0, weizen: 0, erz: 0 };
  proState.phase = 'robber_steal';
  const pickedVictim = chooseBotStealVictim(proState, 'rot', ['orange', 'blau']);
  assert.equal(pickedVictim, 'blau', 'Profi-Bot wählt per Kartenzählen das Opfer mit dem benötigten Erz');

  // 9b. Smartes Abwerfen behält Stadt-Ressourcen statt alles gleichmäßig wegzuwerfen
  proState.players.rot.resources = { holz: 3, lehm: 1, schaf: 1, weizen: 2, erz: 3 }; // 10 Karten -> abwerfen 5
  const discPlan = chooseBotDiscard(proState, 'rot', 5);
  assert.equal(discPlan.erz, 0, 'Profi-Bot behält Erz für die Stadt beim Abwerfen');
  assert.equal(discPlan.weizen, 0, 'Profi-Bot behält Weizen für die Stadt beim Abwerfen');

  // 9c. Vollständige 4er Profi-Bot Simulation
  const simState = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'P1', isBot: true },
      { id: 'blau', name: 'P2', isBot: true },
      { id: 'orange', name: 'P3', isBot: true },
      { id: 'gruen', name: 'P4', isBot: true },
    ],
    botDifficulty: 'pro',
    rng,
  });
  let g = 0;
  let tradeSeen = 0;
  while (simState.phase !== 'gameover' && g++ < 3500) {
    const pid = getActivePlayerId(simState);
    if (simState.phase === 'determine_starter') {
      applyStarterRoll(simState, 1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6));
    } else if (simState.phase === 'founding_settlement') {
      performFoundingSettlement(simState, pid, chooseBotFoundingSettlement(simState, pid));
    } else if (simState.phase === 'founding_road') {
      performFoundingRoad(simState, pid, chooseBotFoundingRoad(simState, pid));
    } else if (simState.phase === 'roll') {
      const act = decideBotNextAction(simState, pid);
      if (act.type === 'playDev') performPlayDevCard(simState, pid, act.cardId, act.params);
      else applyDiceRoll(simState, 1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6));
    } else if (simState.phase === 'discard') {
      const req = simState.discardQueue[0];
      performDiscard(simState, req.playerId, chooseBotDiscard(simState, req.playerId, req.required));
    } else if (simState.phase === 'robber_move') {
      performMoveRobber(simState, pid, chooseBotRobberHex(simState, pid), rng);
    } else if (simState.phase === 'robber_steal') {
      const vic = chooseBotStealVictim(simState, pid, simState._stealTargets || []);
      performStealCard(simState, pid, vic || simState._stealTargets[0], rng);
    } else if (simState.phase === 'free_roads') {
      const eid = chooseBotFreeRoadEdge(simState, pid);
      if (eid == null || !performBuildRoad(simState, pid, eid, { isFree: true }).ok) simState.phase = 'main';
    } else if (simState.phase === 'main' || simState.phase === 'special_build') {
      const act = decideBotNextAction(simState, pid);
      if (act.type === 'buildCity') performUpgradeCity(simState, pid, act.vertexId);
      else if (act.type === 'buildSettlement') performBuildSettlement(simState, pid, act.vertexId);
      else if (act.type === 'buildRoad') performBuildRoad(simState, pid, act.edgeId);
      else if (act.type === 'buyDevCard') performBuyDevCard(simState, pid);
      else if (act.type === 'bankTrade') performBankTrade(simState, pid, act.giveRes, act.getRes, 1);
      else if (act.type === 'playDev') performPlayDevCard(simState, pid, act.cardId, act.params);
      else if (act.type === 'proposeTrade') {
        simState.botTradeAttemptsThisTurn = (simState.botTradeAttemptsThisTurn || 0) + 1;
        tradeSeen += 1;
        const targets = act.recipientId === 'ALL' ? simState.playerOrder.filter((id) => id !== pid) : [act.recipientId];
        for (const tid of targets) {
          if (evaluateBotTradeOffer(simState, tid, act.offer, act.request, pid)) {
            performPlayerTrade(simState, pid, tid, act.offer, act.request);
            break;
          }
        }
      } else endTurn(simState);
    }
  }
  assert.equal(simState.phase, 'gameover', '4er Profi-Simulation erreicht reguläres Spielende');
  console.log(`4er Profi-Simulation nach ${g} Schritten in Phase "${simState.phase}" (Zug ${simState.turnNumber}, Handelsangebote: ${tradeSeen}, Sieger: ${simState.winnerId})`);
}

// Test 10: Gleichzeitiges Abwerfen bei 7 & Zug-Sperre bis alle fertig sind
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
      { id: 'gruen', name: 'Grün', isBot: false },
    ],
  });
  state.players.rot.resources = { holz: 4, lehm: 2, schaf: 2, weizen: 0, erz: 0 }; // 8 -> 4 abwerfen
  state.players.blau.resources = { holz: 2, lehm: 3, schaf: 3, weizen: 2, erz: 0 }; // 10 -> 5 abwerfen
  state.players.orange.resources = { holz: 3, lehm: 3, schaf: 0, weizen: 2, erz: 1 }; // 9 -> 4 abwerfen
  state.players.gruen.resources = { holz: 2, lehm: 2, schaf: 0, weizen: 0, erz: 0 }; // 4 -> kein Abwurf
  state.phase = 'roll';

  const roll7 = applyDiceRoll(state, 4, 3);
  assert.equal(roll7.sum, 7);
  assert.equal(state.phase, 'discard');
  assert.deepEqual(
    state.discardQueue.map((d) => d.playerId),
    ['rot', 'blau', 'orange']
  );

  // Zug bleibt gesperrt während noch Spieler abwerfen müssen
  const targetHex = modeData.hexes.find((h) => h.id !== state.robberHexId).id;
  assert.equal(performMoveRobber(state, 'rot', targetHex).ok, false, 'Räuber vor Abwurfende blockiert');
  assert.equal(endTurn(state).ok, false, 'Zugende vor Abwurfende blockiert');
  assert.equal(performDiscard(state, 'gruen', { holz: 0, lehm: 0, schaf: 0, weizen: 0, erz: 0 }).ok, false);

  // Letzter in der Queue (orange) darf parallel zuerst abwerfen
  const dOrange = performDiscard(state, 'orange', { holz: 2, lehm: 2, schaf: 0, weizen: 0, erz: 0 });
  assert.equal(dOrange.ok, true);
  assert.equal(totalCards(state.players.orange.resources), 5);
  assert.equal(state.phase, 'discard', 'Phase bleibt discard bis rot & blau fertig sind');
  assert.equal(performDiscard(state, 'orange', { holz: 1, lehm: 0, schaf: 0, weizen: 0, erz: 0 }).ok, false, 'Doppeltes Abwerfen blockiert');
  assert.equal(performMoveRobber(state, 'rot', targetHex).ok, false, 'Räuber weiterhin blockiert');

  // rot wirft als Zweiter ab -> blau fehlt noch -> weiterhin gesperrt
  const dRot = performDiscard(state, 'rot', { holz: 2, lehm: 2, schaf: 0, weizen: 0, erz: 0 });
  assert.equal(dRot.ok, true);
  assert.equal(totalCards(state.players.rot.resources), 4);
  assert.equal(state.discardQueue.length, 1);
  assert.equal(state.phase, 'discard', 'Phase bleibt discard solange blau noch fehlt');
  assert.equal(performMoveRobber(state, 'rot', targetHex).ok, false, 'Räuber blockiert bis blau abwirft');
  assert.equal(endTurn(state).ok, false, 'Zugende blockiert bis blau abwirft');

  // Erst wenn blau (letzter Betroffener) abwirft, geht es weiter auf robber_move
  const dBlau = performDiscard(state, 'blau', { holz: 1, lehm: 2, schaf: 2, weizen: 0, erz: 0 });
  assert.equal(dBlau.ok, true);
  assert.equal(totalCards(state.players.blau.resources), 5);
  assert.equal(state.discardQueue.length, 0);
  assert.equal(state.phase, 'robber_move', 'Phase wechselt erst nach letztem Abwurf auf robber_move');
  assert.equal(performMoveRobber(state, 'rot', targetHex).ok, true, 'Räuber nach letztem Abwurf erlaubt');
}

// Test 11: Optionale Straßen-Hausregeln (Durch fremde Orte bauen & Längste Straße nicht spalten)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');

  // Finde eine Kette aus 5 aufeinanderfolgenden Kanten ohne Verzweigung/Rückkehr auf denselben Knoten
  let chainVertices = null;
  let chainEdges = null;
  const searchChain = (vPath, ePath) => {
    if (ePath.length === 5) {
      chainVertices = vPath;
      chainEdges = ePath;
      return true;
    }
    const curV = modeData.vertices[vPath[vPath.length - 1]];
    for (const eid of curV.edgeIds) {
      const edge = modeData.edges[eid];
      const nextV = edge.u === curV.id ? edge.v : edge.u;
      if (vPath.includes(nextV)) continue;
      if (searchChain([...vPath, nextV], [...ePath, eid])) return true;
    }
    return false;
  };
  for (const v of modeData.vertices) {
    if (searchChain([v.id], [])) break;
  }
  assert.ok(chainEdges && chainEdges.length === 5, '5er Straßenkette gefunden');

  // 11a: Standard-Regeln (beide false -> offizielle Regeln)
  const stdState = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  assert.equal(stdState.allowRoadThroughSettlements, false, 'Default: Straßen durch fremde Orte AUS');
  assert.equal(stdState.noSplitLongestRoad, false, 'Default: Längste Straße wird gespalten (Hausregel AUS)');

  stdState.phase = 'main';
  stdState.activePlayerIndex = 0;
  stdState.players.rot.resources = { holz: 5, lehm: 5, schaf: 0, weizen: 0, erz: 0 };
  stdState.roads.set(chainEdges[0], { playerId: 'rot' });
  stdState.roads.set(chainEdges[1], { playerId: 'rot' });
  stdState.settlements.set(chainVertices[2], { playerId: 'blau', variant: 0, kind: 'settlement' });

  // Mit Standardregel darf Rot nicht durch Blaus Siedlung an chainVertices[2] auf chainEdges[2] weiterbauen
  assert.equal(canBuildRoadAt(stdState, 'rot', chainEdges[2]), false);
  assert.equal(performBuildRoad(stdState, 'rot', chainEdges[2]).ok, false);
  assert.equal(canPlaceRoad(stdState, modeData, 'rot', chainEdges[2], true).ok, false);

  // Wenn alle 5 Straßen bereits existieren, spaltet Blaus Siedlung an chainVertices[2] die 5er-Kette in 2 + 3
  stdState.roads.set(chainEdges[2], { playerId: 'rot' });
  stdState.roads.set(chainEdges[3], { playerId: 'rot' });
  stdState.roads.set(chainEdges[4], { playerId: 'rot' });
  assert.equal(computePlayerLongestRoad(stdState, 'rot'), 3);
  updateLongestRoadAward(stdState);
  assert.equal(stdState.longestRoadPlayerId, null);

  // 11b: Hausregeln aktiv (beide true)
  const hrState = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
    allowRoadThroughSettlements: true,
    noSplitLongestRoad: true,
  });
  assert.equal(hrState.allowRoadThroughSettlements, true);
  assert.equal(hrState.noSplitLongestRoad, true);

  hrState.phase = 'main';
  hrState.activePlayerIndex = 0;
  hrState.players.rot.resources = { holz: 5, lehm: 5, schaf: 0, weizen: 0, erz: 0 };
  hrState.roads.set(chainEdges[0], { playerId: 'rot' });
  hrState.roads.set(chainEdges[1], { playerId: 'rot' });
  hrState.settlements.set(chainVertices[2], { playerId: 'blau', variant: 0, kind: 'settlement' });

  // Hausregel 1: Durch Blaus Siedlung weiterbauen erlaubt
  assert.equal(canBuildRoadAt(hrState, 'rot', chainEdges[2]), true);
  assert.equal(canPlaceRoad(hrState, modeData, 'rot', chainEdges[2], true).ok, true);
  assert.equal(performBuildRoad(hrState, 'rot', chainEdges[2]).ok, true);
  assert.equal(performBuildRoad(hrState, 'rot', chainEdges[3]).ok, true);
  assert.equal(performBuildRoad(hrState, 'rot', chainEdges[4]).ok, true);

  // Hausregel 2: Blaus Siedlung spaltet Längste Handelsstraße nicht -> volle Länge 5 & Sonderkarte vergeben
  assert.equal(computePlayerLongestRoad(hrState, 'rot'), 5);
  assert.equal(hrState.longestRoadPlayerId, 'rot');
  assert.equal(hrState.longestRoadLength, 5);
}

// Test 12: Endstatistik – versteckte VP-Karten direkt mitzählen & bei Gameover an alle synchronisieren
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  state.activePlayerIndex = 0;
  // Blau hat 6 sichtbare Punkte (3 Städte) + 1 versteckte Siegpunkt-Karte = 7 gesamt
  state.settlements.set(0, { playerId: 'blau', variant: 0, kind: 'city' });
  state.settlements.set(5, { playerId: 'blau', variant: 1, kind: 'city' });
  state.settlements.set(10, { playerId: 'blau', variant: 2, kind: 'city' });
  state.players.blau.devCards.push({ id: 501, type: 'vp', boughtTurn: 2 });

  assert.equal(getPlayerScore(state, 'blau', false), 6);
  assert.equal(getPlayerScore(state, 'blau', true), 7);

  // Während des Spiels bleiben fremde VP-Karten für Mitspieler (rot) verdeckt
  const midGuestState = deserializeGameState(serializeGameStateForPlayer(state, 'rot'));
  assert.equal(midGuestState.players.blau.devCards[0].type, 'hidden');
  assert.equal(getPlayerScore(midGuestState, 'blau', true), 6);

  // Bei Spielende werden alle geheimen VP-Karten mitgesendet, sodass Gäste direkt 7 zählen
  state.settlements.set(15, { playerId: 'rot', variant: 0, kind: 'city' });
  state.settlements.set(20, { playerId: 'rot', variant: 1, kind: 'city' });
  state.settlements.set(25, { playerId: 'rot', variant: 2, kind: 'city' });
  state.settlements.set(30, { playerId: 'rot', variant: 3, kind: 'city' });
  state.players.rot.devCards.push({ id: 502, type: 'vp', boughtTurn: 3 });
  state.players.rot.devCards.push({ id: 503, type: 'vp', boughtTurn: 4 });
  const endRes = endTurn(state);
  assert.equal(endRes.gameover, true);
  assert.equal(state.phase, 'gameover');

  const endGuestState = deserializeGameState(serializeGameStateForPlayer(state, 'orange'));
  assert.equal(endGuestState.players.blau.devCards[0].type, 'vp');
  assert.equal(getPlayerScore(endGuestState, 'blau', true), 7);
  assert.equal(getPlayerScore(endGuestState, 'rot', true), 10);
}

// Test 13: Mario-Party-Siegpunktverlauf (vpHistory inkl. Awards, VP-Karten & Sync-Schutz)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Rot', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';
  state.activePlayerIndex = 0;

  // Zug 1: Rot & Blau gleichauf bei 2 VP
  state.settlements.set(0, { playerId: 'rot', variant: 0, kind: 'city' });
  state.settlements.set(5, { playerId: 'blau', variant: 0, kind: 'city' });
  endTurn(state); // Zug 1 -> 2
  assert.equal(state.stats.vpHistory.length, 1);
  assert.deepEqual(state.stats.vpHistory[0], { turn: 1, scores: { rot: 2, blau: 2, orange: 0 } });

  // Zug 2: Blau holt Längste Handelsstraße (5 Straßen) + 1 versteckte VP-Karte => 5 VP!
  state.phase = 'main';
  let curV = 10;
  const seenV = new Set([curV]);
  for (let k = 0; k < 5; k++) {
    const eId = modeData.vertices[curV].edgeIds.find((id) => {
      const e = modeData.edges[id];
      const other = e.u === curV ? e.v : e.u;
      return !seenV.has(other) && !state.settlements.has(other);
    });
    const edge = modeData.edges[eId];
    state.roads.set(eId, { playerId: 'blau' });
    curV = edge.u === curV ? edge.v : edge.u;
    seenV.add(curV);
  }
  updateLongestRoadAward(state);
  assert.equal(state.longestRoadPlayerId, 'blau');
  state.players.blau.devCards.push({ id: 701, type: 'vp', boughtTurn: 2 });
  endTurn(state); // Zug 2 -> 3
  assert.equal(state.stats.vpHistory.length, 2);
  assert.deepEqual(state.stats.vpHistory[1], { turn: 2, scores: { rot: 2, blau: 5, orange: 0 } });

  // Während laufender Partie bleibt vpHistory für Gast-Clients leer (kein Leak geheimer VP-Karten!)
  const midGuest = deserializeGameState(serializeGameStateForPlayer(state, 'rot'));
  assert.deepEqual(midGuest.stats.vpHistory, []);

  // Zug 3: Orange baut auf 10 VP -> checkVictory speichert finalen Punkt
  state.activePlayerIndex = 2; // Orange
  state.phase = 'main';
  state.settlements.set(20, { playerId: 'orange', variant: 0, kind: 'city' });
  state.settlements.set(25, { playerId: 'orange', variant: 1, kind: 'city' });
  state.settlements.set(30, { playerId: 'orange', variant: 2, kind: 'city' });
  state.settlements.set(35, { playerId: 'orange', variant: 3, kind: 'city' });
  state.players.orange.devCards.push({ id: 702, type: 'vp', boughtTurn: 3 });
  state.players.orange.devCards.push({ id: 703, type: 'vp', boughtTurn: 3 });
  const winRes = endTurn(state);
  assert.equal(winRes.gameover, true);
  assert.equal(state.stats.vpHistory.length, 3);
  assert.deepEqual(state.stats.vpHistory[2], { turn: 3, scores: { rot: 2, blau: 5, orange: 10 } });

  const endGuest = deserializeGameState(serializeGameStateForPlayer(state, 'rot'));
  assert.equal(endGuest.stats.vpHistory.length, 3);
  assert.equal(endGuest.stats.vpHistory[2].scores.orange, 10);
}

// Test 14: Authoritative Persistenz-Serialisierung (Offline-Save & Host-Recovery)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Host', isBot: false },
      { id: 'blau', name: 'Gast', isBot: false },
      { id: 'orange', name: 'Bot', isBot: true },
    ],
  });
  state.phase = 'main';
  state.turnNumber = 9;
  state.robberHexId = 4;
  state.roads.set(2, { playerId: 'rot' });
  state.settlements.set(6, { playerId: 'blau', variant: 1, kind: 'city' });
  state.players.blau.devCards.push({ id: 88, type: 'vp', boughtTurn: 5 });

  const serializedBoard = serializeBoardConfig(boardConfig);
  const serializedState = JSON.parse(JSON.stringify(serializeAuthoritativeState(state)));
  assert.equal(serializedState.modeData, undefined);
  assert.equal(serializedState.tileByHex, undefined);

  const restored = deserializeAuthoritativeState(serializedState, serializedBoard, modeData);
  assert.equal(restored.turnNumber, 9);
  assert.equal(restored.robberHexId, 4);
  assert.equal(restored.roads instanceof Map, true);
  assert.equal(restored.roads.get(2).playerId, 'rot');
  assert.equal(restored.settlements instanceof Map, true);
  assert.equal(restored.settlements.get(6).kind, 'city');
  assert.equal(restored.tileByHex instanceof Map, true);
  assert.equal(restored.tileByHex.get(4).hexId, 4);
  assert.equal(restored.players.blau.devCards[0].type, 'vp');
}

// Test 15: Base64 Export & Import (inkl. UTF-8 Namen & Legacy-Format)
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'rot', name: 'Jürgen', isBot: false },
      { id: 'blau', name: 'Céline', isBot: false },
      { id: 'orange', name: 'Bot 3', isBot: true },
    ],
  });
  state.phase = 'main';
  state.turnNumber = 14;
  state.roads.set(4, { playerId: 'rot' });
  state.settlements.set(8, { playerId: 'blau', variant: 0, kind: 'settlement' });

  const b64 = encodeSaveSnapshotBase64({
    modeKey: '3-4',
    boardConfig: serializeBoardConfig(boardConfig),
    state: serializeAuthoritativeState(state),
    localPlayerId: 'rot',
  });
  const decoded = decodeSaveSnapshotBase64(b64);
  assert.equal(decoded.modeKey, '3-4');
  assert.equal(decoded.localPlayerId, 'rot');
  assert.equal(decoded.state.players.rot.name, 'Jürgen');
  assert.equal(decoded.state.players.blau.name, 'Céline');

  const rebuilt = deserializeAuthoritativeState(decoded.state, decoded.boardConfig, modeData);
  assert.equal(rebuilt.turnNumber, 14);
  assert.equal(rebuilt.roads.get(4).playerId, 'rot');

  // Legacy-Snippet ohne hexhavenSave-Header
  const legacyB64 = Buffer.from(
    JSON.stringify({ state: serializeAuthoritativeState(state), boardConfig: serializeBoardConfig(boardConfig) }),
    'utf8'
  ).toString('base64');
  const legacyDecoded = decodeSaveSnapshotBase64(legacyB64);
  assert.equal(legacyDecoded.modeKey, '3-4');
  assert.equal(legacyDecoded.state.turnNumber, 14);

  assert.throws(() => decodeSaveSnapshotBase64('not_valid_base64!!'));
}

// Test 16: Bereinigte Nostr-Relays & WebRTC-Standardkonfiguration
{
  const cfg = buildTrysteroRoomConfig();
  assert.ok(Array.isArray(NOSTR_RELAYS) && NOSTR_RELAYS.length >= 3);
  assert.ok(NOSTR_RELAYS.every((u) => u.startsWith('wss://')));
  for (const blocked of ['relay.damus.io', 'nos.lol', 'nostr.mom', 'nostr.wine']) {
    assert.ok(!NOSTR_RELAYS.some((u) => u.includes(blocked)), `Unexpected relay: ${blocked}`);
  }
  assert.deepEqual(cfg.relayUrls, NOSTR_RELAYS);
  assert.ok(cfg.relayRedundancy >= 2);
  assert.deepEqual(cfg.relayConfig?.urls, NOSTR_RELAYS);
  assert.ok(cfg.relayConfig?.redundancy >= 2);
  assert.ok(Array.isArray(cfg.rtcConfig?.iceServers) && cfg.rtcConfig.iceServers.length >= 1);
  assert.ok(cfg.rtcConfig.iceServers.some((s) => String(s.urls).startsWith('turn:')));
  assert.ok(TRYSTERO_URLS.some((u) => u.includes('@trystero-p2p/nostr@0.27.0')));
  assert.ok(TRYSTERO_URLS.some((u) => u.includes('@trystero-p2p/mqtt@0.27.0')));
  assert.ok(TRYSTERO_STRATEGY_URLS.torrent.some((u) => u.includes('@trystero-p2p/torrent@0.27.0')));
  assert.ok(PEERJS_URLS.some((u) => u.includes('peerjs@1.5.4')));
  assert.equal(formatPeerJsHostId('123456'), 'hexhaven-room-123456');
  assert.deepEqual(buildPeerJsConfig().config, cfg.rtcConfig);
  assert.equal(normalizeNetTransportMode('peerjs'), 'peerjs');
  assert.equal(normalizeNetTransportMode('trystero_torrent'), 'trystero_torrent');
  assert.equal(normalizeNetTransportMode('invalid_mode'), 'auto');
  assert.ok(NET_TRANSPORT_MODES.includes('trystero_mqtt') && NET_TRANSPORT_MODES.includes('trystero_torrent'));
  const mqttCfg = buildTrysteroRoomConfig('mqtt');
  assert.equal(mqttCfg.relayUrls, undefined);
  assert.equal(mqttCfg.relayConfig?.urls, undefined);
  const torrentCfg = buildTrysteroRoomConfig('torrent');
  assert.deepEqual(torrentCfg.relayUrls, TORRENT_TRACKERS);
  assert.deepEqual(torrentCfg.relayConfig?.urls, TORRENT_TRACKERS);
  assert.deepEqual(torrentCfg.rtcConfig, TORRENT_RTC_CONFIG);
  assert.ok(!torrentCfg.rtcConfig.iceServers.some((s) => String(s.urls).startsWith('turn:')));
}

// Test 17: Längste Handelsstraße über Eck-Sechsecke, Gleichstandserhalt & Siedlungs-Unterbrechung
{
  const { modeData, boardConfig } = makeTestBoard('3-4');
  const state = createGameState({
    modeKey: '3-4',
    modeData,
    boardConfig,
    playerColors: slots.playerColors,
    setupPlayers: [
      { id: 'weiss', name: 'Weiss', isBot: false },
      { id: 'blau', name: 'Blau', isBot: false },
      { id: 'orange', name: 'Orange', isBot: false },
    ],
  });
  state.phase = 'main';

  // Kompletten Außenrand über alle 6 Eck-Sechsecke ablaufen (30 Kanten)
  const rimStart = modeData.vertices.find((v) => v.edgeIds.length === 2);
  let curV = rimStart.id;
  const used = new Set();
  const rimEdges = [];
  for (let i = 0; i < 30; i++) {
    const v = modeData.vertices[curV];
    const nextEid = v.edgeIds
      .filter((eid) => !used.has(eid))
      .sort((a, b) => {
        const ea = modeData.edges[a];
        const eb = modeData.edges[b];
        const oa = ea.u === curV ? ea.v : ea.u;
        const ob = eb.u === curV ? eb.v : eb.u;
        return modeData.vertices[oa].edgeIds.length - modeData.vertices[ob].edgeIds.length;
      })[0];
    assert.ok(nextEid !== undefined);
    used.add(nextEid);
    rimEdges.push(nextEid);
    const e = modeData.edges[nextEid];
    curV = e.u === curV ? e.v : e.u;
  }
  assert.equal(rimEdges.length, 30);

  // Weiss baut 11 zusammenhängende Randstraßen -> erhält Handelsroute (11)
  for (const eid of rimEdges.slice(0, 11)) state.roads.set(eid, { playerId: 'weiss' });
  updateLongestRoadAward(state);
  assert.equal(state.players.weiss.roadLength, 11);
  assert.equal(state.longestRoadPlayerId, 'weiss');
  assert.equal(state.longestRoadLength, 11);

  // Blau baut ebenfalls 11 zusammenhängende Randstraßen -> Gleichstand: Weiss behält Karte!
  for (const eid of rimEdges.slice(15, 26)) state.roads.set(eid, { playerId: 'blau' });
  updateLongestRoadAward(state);
  assert.equal(state.players.blau.roadLength, 11);
  assert.equal(state.longestRoadPlayerId, 'weiss');
  assert.equal(state.longestRoadLength, 11);

  // Blau baut eine 12. Straße am gleichen Pfad -> Blau übernimmt Karte!
  state.roads.set(rimEdges[26], { playerId: 'blau' });
  updateLongestRoadAward(state);
  assert.equal(state.players.blau.roadLength, 12);
  assert.equal(state.longestRoadPlayerId, 'blau');
  assert.equal(state.longestRoadLength, 12);

  // Orange unterbricht Blau nach Kante 8 (auf Knoten zwischen rimEdges[22] und rimEdges[23]):
  const eA = modeData.edges[rimEdges[22]];
  const eB = modeData.edges[rimEdges[23]];
  const splitVid = [eA.u, eA.v].find((vid) => vid === eB.u || vid === eB.v);
  assert.ok(splitVid !== undefined);
  state.settlements.set(splitVid, { playerId: 'orange', variant: 0, kind: 'settlement' });
  updateLongestRoadAward(state);
  assert.equal(state.players.blau.roadLength, 8);
  assert.equal(state.longestRoadPlayerId, 'weiss');
  assert.equal(state.longestRoadLength, 11);
}

// Test 18: PeerJS Fallback (Host + Guest Join, Broadcast, Actions & Cleanup)
{
  const registry = new Map();
  let nextMockId = 1;
  class MockConn {
    constructor(peerId) {
      this.peer = peerId;
      this.open = false;
      this._handlers = new Map();
      this._remote = null;
    }
    on(ev, cb) {
      if (!this._handlers.has(ev)) this._handlers.set(ev, []);
      this._handlers.get(ev).push(cb);
    }
    _emit(ev, ...args) {
      for (const cb of this._handlers.get(ev) || []) cb(...args);
    }
    send(data) {
      if (!this.open || !this._remote || !this._remote.open) return;
      queueMicrotask(() => this._remote._emit('data', data));
    }
    close() {
      if (!this.open) return;
      this.open = false;
      this._emit('close');
      if (this._remote && this._remote.open) {
        this._remote.open = false;
        this._remote._emit('close');
      }
    }
  }
  class MockPeer {
    constructor(id) {
      this.id = id || `mock-guest-${nextMockId++}`;
      this.destroyed = false;
      this._handlers = new Map();
      registry.set(this.id, this);
      queueMicrotask(() => {
        if (!this.destroyed) this._emit('open', this.id);
      });
    }
    on(ev, cb) {
      if (!this._handlers.has(ev)) this._handlers.set(ev, []);
      this._handlers.get(ev).push(cb);
    }
    _emit(ev, ...args) {
      for (const cb of this._handlers.get(ev) || []) cb(...args);
    }
    connect(targetId) {
      const guestConn = new MockConn(targetId);
      const hostPeer = registry.get(targetId);
      if (hostPeer && !hostPeer.destroyed) {
        const hostConn = new MockConn(this.id);
        guestConn._remote = hostConn;
        hostConn._remote = guestConn;
        queueMicrotask(() => {
          hostPeer._emit('connection', hostConn);
          guestConn.open = true;
          hostConn.open = true;
          hostConn._emit('open');
          guestConn._emit('open');
        });
      }
      return guestConn;
    }
    destroy() {
      this.destroyed = true;
      registry.delete(this.id);
    }
  }

  const failingOnlineProvider = async () => ({
    kind: 'online',
    selfId: 'trystero-self',
    joinRoom() {
      throw new Error('Cannot create so many PeerConnections');
    },
  });

  const hostReceived = [];
  const guestFx = [];
  let hostNet;
  hostNet = new IslandNet(
    {
      onHostReceive(msg, peerId) {
        hostReceived.push({ msg, peerId });
        if (msg.t === 'hello') {
          hostNet.broadcastState({ kind: 'lobby', roomCode: '654321' }, peerId);
        }
      },
    },
    {
      providerLoader: failingOnlineProvider,
      peerJsLoader: async () => MockPeer,
    }
  );

  const guestNet = new IslandNet(
    {
      onRemoteFx(fx) {
        guestFx.push(fx);
      },
    },
    {
      providerLoader: failingOnlineProvider,
      peerJsLoader: async () => MockPeer,
    }
  );

  const hostKind = await hostNet.hostRoom('654321', { open: false });
  assert.equal(hostKind, 'online');

  const joined = await guestNet.joinRoomByCode('654321', 'Tester', 4000);
  assert.equal(joined.kind, 'online');
  assert.equal(joined.transport, 'peerjs');
  assert.equal(joined.state.roomCode, '654321');
  assert.equal(hostReceived.length, 1);
  assert.equal(hostReceived[0].msg.t, 'hello');
  assert.ok(hostReceived[0].peerId.startsWith('pjs:'));

  guestNet.sendGuestAction({ t: 'act', act: 'end_turn' });
  hostNet.broadcastFx({ fx: 'dice_shake' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hostReceived.length, 2);
  assert.equal(hostReceived[1].msg.act, 'end_turn');
  assert.equal(guestFx.length, 1);
  assert.equal(guestFx[0].fx, 'dice_shake');

  const hostDbg = hostNet.getDebugInfo();
  assert.equal(hostDbg.activeTransport, 'peerjs');
  assert.equal(hostDbg.role, 'host');
  assert.equal(hostDbg.roomCode, '654321');
  assert.equal(hostDbg.peerJsPeers, 1);

  const guestDbg = guestNet.getDebugInfo();
  assert.equal(guestDbg.activeTransport, 'peerjs');
  assert.equal(guestDbg.role, 'guest');
  assert.equal(guestDbg.peerJsPeers, 1);

  guestNet.leaveAll();
  hostNet.leaveAll();
  assert.equal(hostNet.getDebugInfo().activeTransport, 'idle');

  // Forced peerjs mode: must never invoke Trystero joinRoom
  let trysteroCalled = false;
  const forcedHost = new IslandNet(
    {},
    {
      transportMode: 'peerjs',
      providerLoader: async (mode) => {
        assert.equal(mode, 'peerjs');
        return {
          kind: 'online',
          transport: 'peerjs',
          peerJsOnly: true,
          selfId: 'pjs-host-self',
          joinRoom() {
            trysteroCalled = true;
            throw new Error('should_not_call_trystero');
          },
        };
      },
      peerJsLoader: async () => MockPeer,
    }
  );
  await forcedHost.hostRoom('777888', { open: false });
  assert.equal(trysteroCalled, false);
  assert.equal(forcedHost.getDebugInfo().requestedMode, 'peerjs');
  assert.equal(forcedHost.getDebugInfo().activeTransport, 'peerjs');
  forcedHost.leaveAll();

  // Auto host (Nostr + passive MQTT) accepts forced-MQTT guest & Auto guest cascading Nostr -> MQTT
  const mqttRooms = new Map();
  function createMockMqttProvider(selfId) {
    return {
      kind: 'online',
      transport: 'trystero-mqtt',
      selfId,
      joinRoom(_cfg, roomId) {
        if (!mqttRooms.has(roomId)) mqttRooms.set(roomId, new Map());
        const members = mqttRooms.get(roomId);
        const entry = { selfId, joinCbs: [], leaveCbs: [], actions: new Map() };
        members.set(selfId, entry);
        for (const [otherId, other] of members.entries()) {
          if (otherId === selfId) continue;
          queueMicrotask(() => {
            other.joinCbs.forEach((cb) => cb(selfId));
            entry.joinCbs.forEach((cb) => cb(otherId));
          });
        }
        return {
          onPeerJoin(cb) {
            entry.joinCbs.push(cb);
          },
          onPeerLeave(cb) {
            entry.leaveCbs.push(cb);
          },
          getPeers() {
            const out = {};
            for (const otherId of members.keys()) {
              if (otherId !== selfId) out[otherId] = true;
            }
            return out;
          },
          makeAction(ns) {
            if (!entry.actions.has(ns)) entry.actions.set(ns, []);
            return [
              (payload, target) => {
                for (const [otherId, other] of members.entries()) {
                  if (otherId === selfId) continue;
                  if (target && target !== otherId) continue;
                  const cbs = other.actions.get(ns) || [];
                  queueMicrotask(() => cbs.forEach((fn) => fn(payload, selfId)));
                }
              },
              (cb) => entry.actions.get(ns).push(cb),
            ];
          },
          leave() {
            members.delete(selfId);
            for (const other of members.values()) {
              other.leaveCbs.forEach((cb) => cb(selfId));
            }
          },
        };
      },
    };
  }

  const autoHostMsgs = [];
  let autoHost;
  autoHost = new IslandNet(
    {
      onHostReceive(msg, peerId) {
        autoHostMsgs.push({ msg, peerId });
        if (msg.t === 'hello') {
          autoHost.broadcastState({ kind: 'lobby', roomCode: '246810' }, peerId);
        }
      },
    },
    {
      transportMode: 'auto',
      providerLoader: async () => ({
        kind: 'online',
        transport: 'trystero-nostr',
        selfId: 'nostr-host-1',
        joinRoom() {
          return {
            onPeerJoin() {},
            onPeerLeave() {},
            getPeers() {
              return {};
            },
            makeAction() {
              return [() => {}, () => {}];
            },
            leave() {},
          };
        },
      }),
      mqttLoader: async () => createMockMqttProvider('mqtt-host-1'),
      peerJsLoader: async () => null,
    }
  );

  await autoHost.hostRoom('246810', { open: false });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(autoHost.getDebugInfo().mqttStandby, true);

  // Forced-MQTT guest joins Auto host
  const forcedMqttGuest = new IslandNet(
    {},
    {
      transportMode: 'trystero_mqtt',
      providerLoader: async (mode) => {
        assert.equal(mode, 'trystero_mqtt');
        return createMockMqttProvider('mqtt-guest-1');
      },
      peerJsLoader: async () => null,
    }
  );
  const mqttJoined = await forcedMqttGuest.joinRoomByCode('246810', 'MqttPlayer', 3000);
  assert.equal(mqttJoined.transport, 'trystero-mqtt');
  assert.equal(mqttJoined.state.roomCode, '246810');
  assert.ok(autoHostMsgs.some((m) => m.peerId === 'mqtt:mqtt-guest-1' && m.msg.t === 'hello'));
  assert.equal(autoHost.getDebugInfo().mqttPeers, 1);

  // Auto guest whose Nostr fails cascades to MQTT and joins the Auto host
  const cascadeGuest = new IslandNet(
    {},
    {
      transportMode: 'auto',
      providerLoader: failingOnlineProvider,
      mqttLoader: async () => createMockMqttProvider('mqtt-guest-2'),
      peerJsLoader: async () => null,
    }
  );
  const cascadeJoined = await cascadeGuest.joinRoomByCode('246810', 'CascadePlayer', 4000);
  assert.equal(cascadeJoined.transport, 'trystero-mqtt');
  assert.equal(cascadeJoined.state.roomCode, '246810');
  assert.equal(autoHost.getDebugInfo().mqttPeers, 2);

  forcedMqttGuest.leaveAll();
  cascadeGuest.leaveAll();
  autoHost.leaveAll();
}

console.log('ALL GAME ENGINE TESTS PASSED!');
