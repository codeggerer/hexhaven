// Screen-space navigation follows the camera orientation rather than world axes.
export function nextBoardTarget(targets, currentId, key) {
  if (!targets.length) return null;
  const ordered = [...targets].sort((a, b) => a.y - b.y || a.x - b.x || a.id - b.id);
  if (key === 'Home') return ordered[0];
  if (key === 'End') return ordered.at(-1);
  const current = targets.find(target => target.id === currentId);
  if (!current) return ordered[0];
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (!direction) return current;
  let best = null, bestScore = Infinity;
  for (const target of targets) {
    const dx = target.x - current.x, dy = target.y - current.y;
    const forward = dx * direction[0] + dy * direction[1];
    if (forward <= 1e-6) continue;
    const sideways = Math.abs(dx * direction[1] - dy * direction[0]);
    const score = Math.hypot(dx, dy) + sideways * 2;
    if (score < bestScore) { best = target; bestScore = score; }
  }
  return best || current;
}
