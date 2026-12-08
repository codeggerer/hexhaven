// Full host backups contain every hand and development card. Never send these to guests.
export const BACKUP_FORMAT = 'hexhaven-host-save';
export function createBackup(state, boardConfig, setupDraft = {}) {
  if (!state || !boardConfig) throw new Error('No active game to export.');
  return { format: BACKUP_FORMAT, version: 1, savedAt: new Date().toISOString(), boardConfig, setupDraft,
    state: JSON.parse(JSON.stringify(state, (key, value) => {
      if (key === 'modeData' || key === 'tileByHex') return undefined;
      return value instanceof Map ? { $map: [...value] } : value;
    })) };
}
export function encodeBackup(backup) {
  const bytes = new TextEncoder().encode(JSON.stringify(backup));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function decodeBackup(text, boardSlots) {
  const input = String(text).trim();
  if (input.length > 10_000_000) throw new Error('Save exceeds 10 MB.');
  let raw;
  try {
    const json = input.startsWith('{') ? input : new TextDecoder().decode(Uint8Array.from(atob(input.replace(/\s/g, '')), c => c.charCodeAt(0)));
    raw = JSON.parse(json, (_key, value) => value && typeof value === 'object' && Array.isArray(value.$map) ? new Map(value.$map) : value);
  } catch { throw new Error('Invalid save: paste the complete Base64 export or upload its file.'); }
  if (raw?.format !== BACKUP_FORMAT || raw.version !== 1) throw new Error('Unsupported save format or version.');
  const s = raw.state, board = raw.boardConfig, mode = boardSlots.modes[s?.modeKey];
  const phases = ['determine_starter','founding_settlement','founding_road','roll','main','discard','robber_move','robber_steal','free_roads','year_of_plenty','monopoly','special_build','gameover'];
  if (!mode || !phases.includes(s.phase) || !Array.isArray(s.playerOrder) || s.playerOrder.length < 3 || s.playerOrder.length > 6 || new Set(s.playerOrder).size !== s.playerOrder.length || !Number.isInteger(s.activePlayerIndex) || s.activePlayerIndex < 0 || s.activePlayerIndex >= s.playerOrder.length || !Number.isInteger(s.turnNumber) || s.turnNumber < 1) throw new Error('Invalid game state.');
  if (!Array.isArray(s.devDeck) || !Array.isArray(s.discardQueue) || !Array.isArray(s.founding?.order) || !s.bank || !['holz','lehm','schaf','weizen','erz'].every(r => Number.isInteger(s.bank[r]) && s.bank[r] >= 0)) throw new Error('Incomplete game state.');
  for (const id of s.playerOrder) {
    const player = s.players?.[id];
    if (!Array.isArray(player?.availableSettlementVariants) || !Array.isArray(player?.availableCityVariants) || !Number.isInteger(player?.availableRoads)) throw new Error('Invalid piece inventory.');
    if (!boardSlots.playerColors[id] || !player || player.id !== id || !Array.isArray(player.devCards) || player.devCards.some(c => c.type === 'hidden') || !['holz','lehm','schaf','weizen','erz'].every(r => Number.isInteger(player.resources?.[r]) && player.resources[r] >= 0)) throw new Error('Save must contain complete host player hands.');
  }
  if (!board || !Array.isArray(board.tiles) || board.tiles.length !== mode.hexes.length || new Set(board.tiles.map(tile => tile.hexId)).size !== mode.hexes.length || board.tiles.some(tile => !mode.hexes[tile.hexId] || !['holz','lehm','schaf','weizen','erz','wueste'].includes(tile.resource)) || !mode.hexes[s.robberHexId]) throw new Error('Invalid board in save.');
  for (const [key, slots] of [['roads',mode.edges],['settlements',mode.vertices]]) {
    if (!(s[key] instanceof Map)) { if (!Array.isArray(s[key])) throw new Error('Invalid pieces in save.'); s[key] = new Map(s[key]); }
    for (const [id, piece] of s[key]) if (!Number.isInteger(id) || !slots[id] || !s.players[piece.playerId] || (key === 'settlements' && (!['city','settlement'].includes(piece.kind) || !Number.isInteger(piece.variant) || piece.variant < 0 || piece.variant > (piece.kind === 'city' ? 3 : 4)))) throw new Error('Invalid piece location or owner.');
  }
  if (s.discardQueue.some(entry => !s.players[entry.playerId] || !Number.isInteger(entry.required) || entry.required < 1)) throw new Error('Invalid discard queue.');
  s.modeData = mode; s.boardConfig = board; s.tileByHex = new Map(board.tiles.map(tile => [tile.hexId, tile]));
  return raw;
}

// SHA-256 detects accidental export corruption. It does not authenticate the save's author.
async function backupDigest(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function encodeVerifiedBackup(backup) {
  const { integrity: _integrity, integrityVerified: _verified, ...payload } = backup;
  const value = await backupDigest(payload);
  return encodeBackup({ ...payload, integrity: { algorithm: 'SHA-256', value } });
}

export async function decodeVerifiedBackup(text, boardSlots) {
  const input = String(text).trim();
  if (input.length > 10_000_000) throw new Error('Save exceeds 10 MB.');
  let parsed;
  try {
    const json = input.startsWith('{') ? input : new TextDecoder().decode(Uint8Array.from(atob(input.replace(/\s/g, '')), c => c.charCodeAt(0)));
    parsed = JSON.parse(json);
  } catch { throw new Error('Invalid save: paste the complete Base64 export or upload its file.'); }
  let integrityVerified = false;
  if (parsed?.integrity) {
    const { integrity, ...payload } = parsed;
    if (integrity.algorithm !== 'SHA-256' || typeof integrity.value !== 'string' || integrity.value !== await backupDigest(payload)) {
      throw new Error('Save integrity check failed. Use the original downloaded file or export again; keep the old host tab open.');
    }
    integrityVerified = true;
  }
  return { ...decodeBackup(text, boardSlots), integrityVerified };
}
