// After locating the controller array, paste this snippet into the HOST's Chrome/Edge DevTools console.
// Keep the game tab open. DevTools' queryObjects and copy helpers are required.
{
  // First follow the two queryObjects / Store as global variable steps in docs/RECOVERY.md.
  const controllers = globalThis.hexhavenControllers || (typeof temp2 !== 'undefined' ? temp2 : null);
  if (!Array.isArray(controllers)) throw new Error('First store the controller array as temp2 (see docs/RECOVERY.md).');
  const host = controllers.find(controller => controller.state &&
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
