// After locating the controller array, paste this snippet into the HOST's Chrome/Edge DevTools console.
// Keep the game tab open. DevTools' queryObjects and copy helpers are required.
(async () => {
  const copyToClipboard = copy;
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
  const payload = JSON.stringify(backup);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  backup.integrity = { algorithm: 'SHA-256', value: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
  const bytes = new TextEncoder().encode(JSON.stringify(backup));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const save = btoa(binary);
  const roundTrip = new TextDecoder().decode(Uint8Array.from(atob(save), char => char.charCodeAt(0)));
  if (roundTrip !== JSON.stringify(backup)) throw new Error('Export round-trip failed. Keep the host tab open.');
  const url = URL.createObjectURL(new Blob([save], { type: 'text/plain' }));
  const link = document.createElement('a'); link.href = url;
  link.download = `hexhaven-legacy-turn-${host.state.turnNumber}.txt`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  copyToClipboard(save);
  console.log('Export generated, SHA-256 checksum added, and Base64 round-trip verified. Download requested and Base64 copied. Check that the file exists, then import and compare the restored game before closing this host tab.');
  return save;
})()
