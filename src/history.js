export function historyStartTurn(state) {
  if (state.historyMode !== 'recent' || ['determine_starter', 'founding_settlement', 'founding_road'].includes(state.phase)) return 0;
  const players = Math.max(1, state.playerOrder.length);
  return Math.max(1, (Math.floor((state.turnNumber - 1) / players) - 1) * players + 1);
}
export function visibleHistory(state, groups = state.publicHistory || []) {
  const start = historyStartTurn(state);
  return start ? groups.filter(group => !group.setup && (group.turn ?? Number(String(group.turnKey).match(/^t(\d+)/)?.[1])) >= start) : groups;
}
export function visibleEngineLogs(state) {
  const start = historyStartTurn(state);
  return start ? (state.logs || []).filter(entry => entry.turn >= start) : state.logs || [];
}
