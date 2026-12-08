import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserHarness } from './browserHarness.mjs';
const harness = await browserHarness();
const errors = [];
try {
  const context = await harness.context();
  const host = await harness.page(context, errors), guest = await harness.page(context, errors);
  await host.evaluate(async () => { const a = window.__hexhaven; await a.gameController.startSandboxMode(); a.setOverviewMode(true); });
  const board = host.locator('#scene-container canvas');
  await host.mouse.move(700, 500); await host.mouse.down(); await host.mouse.move(740, 520, { steps: 4 }); await host.mouse.up();
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), false, 'Camera dragging must not show keyboard hints');
  await board.focus();
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), false, 'Programmatic or pointer focus alone must not show hints');
  await host.keyboard.press('ArrowRight');
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), true);
  assert.equal(await host.evaluate(() => window.__hexhaven.keyboardFocusGroup.children.length), 1);
  await host.mouse.move(760, 530);
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), false, 'Returning to the mouse hides the hint');
  assert.equal(await host.evaluate(() => window.__hexhaven.keyboardFocusGroup.children.length), 0);
  await host.keyboard.press('Home');
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), true, 'Keyboard navigation resumes without refocusing');
  await host.keyboard.press('Escape');
  await host.evaluate(() => [...document.querySelectorAll('button, input, select, textarea')].find(element => element.getClientRects().length && !element.disabled)?.focus());
  await host.keyboard.press('Shift+Tab');
  assert.equal(await host.evaluate(() => document.activeElement === window.__hexhaven.renderer.domElement), true);
  assert.equal(await host.locator('.board-keyboard-status').isVisible(), true, 'Tab navigation into the board shows its hint');
  await host.mouse.move(780, 540);
  console.log('Keyboard hints follow input modality: mouse/drag stays quiet; Tab and board keys show hints.');
  await board.focus();
  await host.keyboard.press('2'); await host.keyboard.press('Home'); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.boardState.settlements.size), 1);
  await host.keyboard.press('1'); await host.keyboard.press('Home'); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.boardState.roads.size), 1);
  assert.equal(await host.evaluate(() => [...window.__hexhaven.placedVertexMeshes.values()].every(mesh => !mesh.visible)), true);
  await host.keyboard.press('3'); await host.keyboard.press('Home'); await host.keyboard.press('Enter');
  await host.evaluate(() => {
    const a = window.__hexhaven, step = Object.getPrototypeOf(a).animate, render = a.renderer.render, delta = a.clock.getDelta;
    a.renderer.render = () => {}; a.clock.getDelta = () => .05;
    try { for (let frame = 0; frame < 16; frame++) step.call(a); }
    finally { a.renderer.render = render; a.clock.getDelta = delta; }
  });
  assert.equal(await host.evaluate(() => [...window.__hexhaven.placedVertexMeshes.values()].every(mesh => !mesh.visible)), true, 'Drop animations must not reveal original models in overview');

  await host.keyboard.press('Escape');
  assert.equal(await host.evaluate(() => document.activeElement === window.__hexhaven.renderer.domElement), false);
  await host.evaluate(() => { const a = window.__hexhaven; a.setOverviewMode(false); a.gameController._startMatchInternal(); a.gameController._cancelBot(); a.gameController.isIntroAnimating = false; a.gameController.state.phase = 'founding_settlement'; a.gameController._syncToolForPhase(); a.gameController.renderAll(); });
  await host.keyboard.press('2'); await host.keyboard.press('Home'); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController.state.settlements.size), 1);
  console.log('Keyboard placement validated in sandbox and the normal game; overview symbols restored correctly.');
  await host.evaluate(() => { const c = window.__hexhaven.gameController; c.state.phase = 'discard'; c.state.players.rot.resources.holz = 2; c.state.discardQueue = [{ playerId: 'rot', required: 2 }]; c.openDiscardModal('rot', 2); });
  await host.locator('[data-quantity-focus="discard-holz-1"]').focus();
  await host.keyboard.press('Enter'); await host.keyboard.press('Enter'); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController.discardDraft.holz), 2);
  assert.equal(await host.locator('[data-quantity-focus="discard-holz-1"]').getAttribute('aria-disabled'), 'true');
  await host.locator('#btn-discard-confirm').focus(); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController.state.phase), 'robber_move');
  await host.evaluate(() => window.__hexhaven.gameController.openSettingsModal());
  await host.locator('#btn-done-settings').focus(); await host.keyboard.press('Tab');
  assert.equal(await host.evaluate(() => document.activeElement.id), 'btn-close-settings');
  await host.keyboard.press('Shift+Tab'); assert.equal(await host.evaluate(() => document.activeElement.id), 'btn-done-settings');
  await host.keyboard.press('Escape');
  console.log('Keyboard resource discards respect limits; blocking dialogs retain Tab focus.');


  await host.evaluate(() => window.__hexhaven.gameController._mpCreateRoom());
  const code = await host.evaluate(() => window.__hexhaven.gameController.mpRoomCode);
  // _mpCreateRoom is normally entered from setup; return to its lobby view for this transition.
  await host.evaluate(() => { const c = window.__hexhaven.gameController; c.isGameActive = false; c.mpView = 'lobby'; });
  await guest.evaluate(code => window.__hexhaven.gameController._mpJoinByCode(code), code);
  await host.evaluate(() => window.__hexhaven.gameController._mpHostStartMatch());
  await guest.waitForFunction(() => window.__hexhaven.gameController.isGameActive, null, { timeout: 20000, polling: 200 });
  await host.evaluate(() => {
    const c = window.__hexhaven.gameController; c._cancelBot(); c.state.phase = 'main'; c.isIntroAnimating = false;
    for (const p of Object.values(c.state.players)) { p.isBot = false; p.resources = { holz: 4, lehm: 4, schaf: 4, weizen: 4, erz: 4 }; }
    c._mpBroadcastGameState(); c.renderAll(); c.openTradeModal(); c.tradeRecipientId = 'blau';
  });

  await host.locator('[data-quantity-focus="give-holz-1"]').focus(); await host.keyboard.press('Enter'); await host.keyboard.press('Enter');
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController.playerTradeOffer.holz), 2);
  assert.equal(await host.evaluate(() => document.activeElement.dataset.quantityFocus), 'give-holz-1');
  await host.locator('[data-quantity-focus="give-holz--1"]').focus(); await host.keyboard.press('Enter');
  await host.locator('[data-quantity-focus="want-lehm-plus"]').focus(); await host.keyboard.press('Enter');
  await host.click('#btn-send-player-trade');
  await guest.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 1, null, { timeout: 15000 });
  const first = await host.evaluate(() => window.__hexhaven.gameController.liveTrade.tradeId);
  await host.click('#btn-new-live-trade');
  await host.evaluate(() => { const a = window.__hexhaven, c = a.gameController; a.cardStage.onHandResourceClick('weizen', 0); c.playerTradeRequest = { erz: 1 }; c.tradeRecipientId = 'blau'; c._startLivePlayerTrade(); });
  await guest.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 2, null, { timeout: 15000 });
  const second = await host.evaluate(() => window.__hexhaven.gameController.liveTrade.tradeId);
  await guest.selectOption('#trade-offer-switcher select', String(first)); await guest.click('[data-yes="blau"]');
  await host.waitForFunction(first => window.__hexhaven.gameController.pendingTrades.get(first)?.succeeded, first, { timeout: 10000 });
  assert.equal(await host.evaluate(second => window.__hexhaven.gameController.pendingTrades.get(second).finished, second), false);
  await guest.waitForFunction(first => !window.__hexhaven.gameController.pendingTrades.has(first), first, { timeout: 10000 });
  await host.click('#btn-cancel-live-trade');
  await guest.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 0, null, { timeout: 10000 });
  console.log('Concurrent host offers, older-offer acceptance and targeted cancellation synchronized.');

  await host.evaluate(() => { const c = window.__hexhaven.gameController; c.state.activePlayerIndex = 1; c._mpBroadcastGameState(); c.renderAll(); });
  await guest.waitForFunction(() => window.__hexhaven.gameController.state.activePlayerIndex === 1);
  await guest.evaluate(() => { const c = window.__hexhaven.gameController; c.isIntroAnimating = false; c.openTradeModal(); c.playerTradeOffer = { holz: 1 }; c.playerTradeRequest = { schaf: 1 }; c.tradeRecipientId = 'rot'; c._startLivePlayerTrade(); });
  await host.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 1);
  await guest.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 1);
  await guest.click('#btn-new-live-trade');
  await guest.evaluate(() => { const c = window.__hexhaven.gameController; c.playerTradeOffer = { weizen: 1 }; c.playerTradeRequest = { erz: 1 }; c.tradeRecipientId = 'rot'; c._startLivePlayerTrade(); });
  await host.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 2);
  await guest.waitForFunction(() => window.__hexhaven.gameController.pendingTrades.size === 2);
  assert.equal(await guest.evaluate(() => window.__hexhaven.gameController.liveTrade.tradeId === Math.max(...window.__hexhaven.gameController.pendingTrades.keys())), true);
  await host.evaluate(() => window.__hexhaven.gameController._closeTradeUI());
  console.log('Guest-proposed concurrent offers also synchronize and select the new offer.');

  await host.evaluate(() => { const c = window.__hexhaven.gameController; c.state.turnNumber = 10; c.turnFeedGroups = Array.from({ length: 10 }, (_, n) => ({ turn: n + 1, turnKey: `t${n + 1}:rot`, pid: 'rot', name: 'Red', hex: '#ff0000', items: [{ text: `Turn ${n + 1}` }] })); c.state.publicHistory = c.turnFeedGroups; c._setHistoryMode(false); });
  await guest.waitForFunction(() => window.__hexhaven.gameController.state.historyMode === 'recent');
  assert.equal(await guest.evaluate(() => window.__hexhaven.gameController.state.publicHistory.every(group => group.turn >= 5)), true);
  await guest.evaluate(() => window.__hexhaven.gameController.openSettingsModal());
  assert.equal(await guest.locator('#chk-history-mode').isDisabled(), true);
  await guest.evaluate(() => window.__hexhaven.gameController.closeSettingsModal());
  console.log('Host history rule filters guest snapshots and cannot be changed by guests.');

  // Restore a verified export produced by the actual console helper, including its download.
  await host.evaluate(() => { const c = window.__hexhaven.gameController; c.state.activePlayerIndex = 0; c.state.phase = 'main'; c.state.roads.set(0, { playerId: 'rot' }); c.state.settlements.set(0, { playerId: 'rot', kind: 'city', variant: 0 }); });
  const cdp = await context.newCDPSession(host);
  let prototype = await cdp.send('Runtime.evaluate', { expression: 'Function.prototype' });
  let instances = await cdp.send('Runtime.queryObjects', { prototypeObjectId: prototype.result.objectId });
  await cdp.send('Runtime.callFunctionOn', { objectId: instances.objects.objectId, functionDeclaration: 'function(){globalThis.temp1=this}' });
  prototype = await cdp.send('Runtime.evaluate', { expression: 'temp1.find(fn=>fn.prototype && typeof fn.prototype._mpBroadcastGameState==="function" && typeof fn.prototype._executePhysicsRoll==="function").prototype' });
  instances = await cdp.send('Runtime.queryObjects', { prototypeObjectId: prototype.result.objectId });
  await cdp.send('Runtime.callFunctionOn', { objectId: instances.objects.objectId, functionDeclaration: 'function(){globalThis.temp2=this}' });
  const snippet = readFileSync(new URL('./export-legacy-console.js', import.meta.url), 'utf8').replace('  copyToClipboard(save);', '  globalThis.__testExport = save;');
  const downloadEvent = host.waitForEvent('download');
  const result = await cdp.send('Runtime.evaluate', { expression: snippet, includeCommandLineAPI: true, awaitPromise: true });
  assert.equal(result.exceptionDetails, undefined);
  const download = await downloadEvent; assert.equal(await download.failure(), null);
  const save = await host.evaluate(() => globalThis.__testExport);
  await guest.evaluate(() => window.__hexhaven.gameController._mpLeaveRoom());
  await host.evaluate(save => window.__hexhaven.gameController._restoreGameBackup(save, 'rot'), save);
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController._restoredBackupInfo.integrityVerified), true);
  assert.equal(await host.locator('#btn-recovery-wait').getAttribute('aria-pressed'), 'true');
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController._disconnectTimers.size), 0);
  await host.click('#btn-recovery-bots'); assert.equal(await host.evaluate(() => window.__hexhaven.gameController.state.players.blau.isBot), true);
  await host.click('#btn-recovery-wait'); assert.equal(await host.evaluate(() => window.__hexhaven.gameController.state.players.blau.isBot), false);
  console.log('Console file export, verified restore and indefinite wait/bot controls passed.');
  assert.deepEqual(errors, []);
  await context.close();
} finally { await harness.close(); }
