import assert from 'node:assert/strict';
import { browserHarness } from './browserHarness.mjs';
const harness = await browserHarness(5180);
const errors = [];
try {
  // The explicit local test transport connects tabs in one browser profile.
  const hostContext = await harness.context(), guestContext = hostContext;
  let host = await harness.page(hostContext, errors), guest = await harness.page(guestContext, errors);
  await host.evaluate(() => {
    const c = window.__hexhaven.gameController;
    c._startMatchInternal(); c._cancelBot(); c.isIntroAnimating = false;
    c.state.players.rot.resources.holz = 17; c._saveHostGameLocally();
  });
  await host.close(); host = await harness.page(hostContext, errors);
  await host.click('#btn-resume-solo');
  assert.deepEqual(await host.evaluate(() => {
    const c = window.__hexhaven.gameController;
    return [c.isGameActive, c.isOnline, c.net === null, c.state.players.rot.resources.holz];
  }), [true, false, true, 17]);
  console.log('Offline resume restores the save without initializing networking.');
  await host.evaluate(async () => {
    const c = window.__hexhaven.gameController;
    c._cancelBot(); c.isGameActive = false; await c._mpCreateRoom();
    c.mpIsPublic = true; c._mpSyncDirectory();
  });
  const code = await host.evaluate(() => window.__hexhaven.gameController.mpRoomCode);
  // Discovery uses the identical persisted credential path as joining by code.
  await guest.evaluate(code => window.__hexhaven.gameController._mpJoinByCode(code), code);
  await host.evaluate(() => window.__hexhaven.gameController._mpHostStartMatch());
  await guest.waitForFunction(() => window.__hexhaven.gameController.isGameActive);
  const color = await guest.evaluate(() => window.__hexhaven.gameController.localPlayerId);
  assert.match(await guest.locator('#btn-current-room').textContent(), new RegExp(code));
  await host.evaluate(() => {
    const c = window.__hexhaven.gameController;
    c._cancelBot(); c.isIntroAnimating = false;
    c.state.players.rot.resources.holz = 19; c._saveHostGameLocally();
  });
  // Both tabs can close; the host retains the room and guest seat reservations.
  await guest.close(); await host.close();
  host = await harness.page(hostContext, errors);
  assert.equal(await host.locator('#btn-resume-solo').isVisible(), true);
  await host.click('#btn-resume-host');
  assert.deepEqual(await host.evaluate(() => {
    const c = window.__hexhaven.gameController;
    return [c.isNetHost, c.state.players.rot.resources.holz, c._resumeSeats.size, c._disconnectTimers.size];
  }), [true, 19, 1, 0]);
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController.mpRoomCode), code);
  guest = await harness.page(guestContext, errors);
  await guest.click('#btn-resume-guest');
  await guest.waitForFunction(() => window.__hexhaven.gameController.isGameActive);
  assert.equal(await guest.evaluate(() => window.__hexhaven.gameController.localPlayerId), color);
  assert.equal(await host.evaluate(() => window.__hexhaven.gameController._pendingSeatRequests.size), 0);
  assert.equal(await host.evaluate(color => window.__hexhaven.gameController._waitingSeats.has(color), color), false);
  assert.match(await guest.locator('#btn-current-room').textContent(), new RegExp(code));
  console.log('Host reload reopens the same room; guest home button reclaims the original seat automatically.');
  assert.deepEqual(errors, []);
  await hostContext.close();
} finally { await harness.close(); }
