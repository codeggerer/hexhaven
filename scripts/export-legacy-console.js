// Paste this entire snippet into the HOST's Chrome/Edge DevTools console.
// Keep the game tab open. DevTools' queryObjects and copy helpers are required.
{
  const constructors = queryObjects(Function);
  const Controller = constructors.find(fn => fn.prototype &&
    typeof fn.prototype._mpBroadcastGameState === 'function' &&
    typeof fn.prototype._executePhysicsRoll === 'function');
  if (!Controller) throw new Error('Hexhaven controller not found. Run this in the game tab’s main console context.');
  const host = queryObjects(Controller).find(controller => controller.state &&
    controller.isGameActive && (!controller.isOnline || controller.isNetHost));
  if (!host) throw new Error('No active host game found. Run this on the host’s game tab.');
  const backup = {
    format: 'hexhaven-host-save', version: 1, savedAt: new Date().toISOString(),
    boardConfig: host.app.boardConfig, setupDraft: host.setupDraft,
    state: JSON.parse(JSON.stringify(host.state, (key, value) => {
      if (key === 'modeData' || key === 'tileByHex') return undefined;
      return value instanceof Map ? { $map: [...value] } : value;
    })),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(backup));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const save = btoa(binary);
  copy(save);
  console.log('Hexhaven host save copied to clipboard. Paste it into Settings → Save / restore game in the new version.');
  save;
}
