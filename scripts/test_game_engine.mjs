import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RESOURCES,
  BUILD_COSTS,
  emptyHand,
  totalCards,
  createGameState,
  getActivePlayerId,
  getPlayerScore,
  getPlayerTradeRates,
  computePlayerLongestRoad,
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
    { id: 'gelb', name: 'Gelb', isBot: false },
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

  // Runde 1: Rot=8, Blau=8, Gelb=5 -> Stechen zwischen Rot & Blau!
  assert.equal(state.phase, 'determine_starter');
  assert.equal(state.tokensRevealed, false);
  assert.equal(applyStarterRoll(state, 4, 4).stage, 'next_contender'); // Rot 8
  assert.equal(applyStarterRoll(state, 5, 3).stage, 'next_contender'); // Blau 8
  const tie = applyStarterRoll(state, 2, 3); // Gelb 5
  assert.equal(tie.stage, 'tiebreaker');
  assert.deepEqual(tie.winners, ['rot', 'blau']);
  assert.equal(getActivePlayerId(state), 'rot');

  // Stechen Runde 2: Rot=6, Blau=9 -> Blau gewinnt & Reihenfolge dreht zu ['blau', 'gelb', 'rot']!
  assert.equal(applyStarterRoll(state, 3, 3).stage, 'next_contender');
  const winRoll = applyStarterRoll(state, 4, 5);
  assert.equal(winRoll.stage, 'winner');
  assert.equal(winRoll.winnerId, 'blau');
  assert.deepEqual(state.playerOrder, ['blau', 'gelb', 'rot']);
  assert.equal(state.phase, 'founding_settlement');

  const expectedOrder = ['blau', 'gelb', 'rot', 'rot', 'gelb', 'blau'];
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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

  // Gegnerische Siedlung auf dem mittleren Vertex unterbricht die Handelsstraße nicht -> weiterhin 5!
  const midVid = chain[1].v;
  state.settlements.set(midVid, { playerId: 'blau', variant: 0, kind: 'settlement' });
  assert.equal(computePlayerLongestRoad(state, 'rot'), 5, 'Gegner-Siedlung unterbricht Handelsstraße nicht');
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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
    { id: 'gelb', name: 'Bot 3', isBot: true },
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
      { id: 'gelb', name: 'Gelb', isBot: true },
      { id: 'gruen', name: 'Grün', isBot: true },
      { id: 'schwarz', name: 'Schwarz', isBot: true },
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
  assert.equal(sbTest.specialBuildQueue.length, 1);
  assert.equal(sbTest.specialBuildQueue[0], 'gruen'); // 3 Plätze weiter (gegenüber von Rot)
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
      { id: 'gelb', name: 'Gelb', isBot: false },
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

  // 8c. Freundlicher Räuber: Gelb hat 3 öffentliche SP (angreifbar), Blau hat 2 SP (geschützt)
  const hUnprotected = modeData.hexes.find((h) => h.id !== state.robberHexId && h.id !== 1);
  const vBlue = modeData.vertices.find((v) => v.hexIds.includes(1) && !v.hexIds.includes(hUnprotected.id));
  const vYellowA = modeData.vertices.find((v) => v.hexIds.includes(hUnprotected.id) && !v.hexIds.includes(1));
  // Zwei weitere isolierte Siedlungen für Gelb -> 3 SP
  const vYellowB = modeData.vertices.find((v) => !v.hexIds.includes(1) && v.id !== vYellowA.id);
  const vYellowC = modeData.vertices.find((v) => !v.hexIds.includes(1) && v.id !== vYellowA.id && v.id !== vYellowB.id);

  state.settlements.set(vBlue.id, { playerId: 'blau', variant: 0, kind: 'settlement' });
  state.settlements.set(vYellowA.id, { playerId: 'gelb', variant: 0, kind: 'settlement' });
  state.settlements.set(vYellowB.id, { playerId: 'gelb', variant: 1, kind: 'settlement' });
  state.settlements.set(vYellowC.id, { playerId: 'gelb', variant: 2, kind: 'settlement' });

  state.discardQueue = [];
  state.phase = 'robber_move';
  assert.equal(canPlaceRobberAtHex(state, 'rot', 1), false, 'Hex mit Spieler < 3 SP geschützt');
  assert.equal(canPlaceRobberAtHex(state, 'rot', hUnprotected.id), true, 'Hex nur mit Gelb (3 SP) erlaubt');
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
      { id: 'gelb', name: 'Bot Pro 3', isBot: true },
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
  proState.players.gelb.resources = { holz: 3, lehm: 2, schaf: 0, weizen: 0, erz: 0 };
  proState.memory.hands.blau = { holz: 1, lehm: 1, schaf: 0, weizen: 0, erz: 3 };
  proState.memory.hands.gelb = { holz: 3, lehm: 2, schaf: 0, weizen: 0, erz: 0 };
  proState.phase = 'robber_steal';
  const pickedVictim = chooseBotStealVictim(proState, 'rot', ['gelb', 'blau']);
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
      { id: 'gelb', name: 'P3', isBot: true },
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

console.log('ALL GAME ENGINE TESTS PASSED!');
