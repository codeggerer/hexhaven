import { planScaffoldAssembly } from './scaffoldBorderPlanner.js';

export const SEAFARERS_CHAINS = {
  sf35: ['A4', '45', '56', '67', '76', '65', '54', '4E'],
  sf42: ['A5', '56', '67', '78', '87', '76', '65', '5E'],
  sf49: ['A6', '67', '78', '89', '98', '87', '76', '6E'],
};

const RESOURCE_CODES = {
  M: 'meer',
  W: 'wueste',
  G: 'goldfluss',
  L: 'lehm',
  H: 'holz',
  S: 'schaf',
  A: 'weizen',
  E: 'erz',
};

const HEX_STEP = 6 * Math.sqrt(3);
const EDGE_MID_DIST = 3 * Math.sqrt(3);

// Screen compass direction -> local boardGroup (x, z) unit vector
// Note: boardGroup.rotation.y = +PI/2 maps local +X -> screen UP, local +Z -> screen RIGHT
export const SCREEN_DIR_LOCAL = {
  E: { dx: 0, dz: 1 },
  NE: { dx: Math.sqrt(3) / 2, dz: 0.5 },
  NW: { dx: Math.sqrt(3) / 2, dz: -0.5 },
  W: { dx: 0, dz: -1 },
  SW: { dx: -Math.sqrt(3) / 2, dz: -0.5 },
  SE: { dx: -Math.sqrt(3) / 2, dz: 0.5 },
};

export const OPPOSITE_DIR = {
  E: 'W',
  NE: 'SW',
  NW: 'SE',
  W: 'E',
  SW: 'NE',
  SE: 'NW',
};

// Local (x, z) offset of each of the 6 hex vertices relative to hex center,
// indexed by screen compass corner ('N', 'NE', 'SE', 'S', 'SW', 'NW')
export const SCREEN_CORNER_LOCAL = {
  N: { dx: 6.0, dz: 0.0 },
  NE: { dx: 3.0, dz: 3 * Math.sqrt(3) },
  SE: { dx: -3.0, dz: 3 * Math.sqrt(3) },
  S: { dx: -6.0, dz: 0.0 },
  SW: { dx: -3.0, dz: -3 * Math.sqrt(3) },
  NW: { dx: 3.0, dz: -3 * Math.sqrt(3) },
};

function parseRow(specStr) {
  return specStr
    .trim()
    .split(/\s+/)
    .map((tok) => {
      if (tok === '_') return { empty: true, resource: null, token: null };
      const code = tok[0];
      const resource = RESOURCE_CODES[code];
      if (!resource) throw new Error(`Unknown terrain token "${tok}"`);
      const numStr = tok.slice(1);
      const token = numStr ? Number(numStr) : null;
      return { empty: false, resource, token };
    });
}

function makePool(specCount, threeToOneCount) {
  const specs = ['holz', 'lehm', 'schaf', 'weizen', 'erz'];
  const pool = [...specs.slice(0, specCount)];
  for (let i = 0; i < threeToOneCount; i++) pool.push('3:1');
  return pool;
}

export const SEAFARERS_SCENARIOS = [
  {
    id: 'sf1_3p',
    num: 1,
    players: '3',
    label: '1 · Zu neuen Ufern (3P)',
    sizeKey: 'sf35',
    chain: SEAFARERS_CHAINS.sf35,
    rows: [
      'L12 G5 M M',
      'M M M S4 E9',
      'M A4 H6 M A3 M',
      'S2 E5 H10 M G4',
      'L8 S10 S9 H8 M M',
      'A11 E3 L11 M E8',
      'A6 H5 M L10',
    ].map(parseRow),
    robber: { r: 0, c: 0 },
    pirateFrame: 'E',
    harborPool: makePool(5, 3),
    harbors: [
      { r: 2, c: 1, dir: 'W', type: 'weizen' },
      { r: 2, c: 2, dir: 'E', type: '3:1' },
      { r: 4, c: 3, dir: 'NE', type: 'schaf' },
      { r: 4, c: 0, dir: 'NW', type: 'holz' },
      { r: 4, c: 0, dir: 'SW', type: '3:1' },
      { r: 6, c: 0, dir: 'W', type: '3:1' },
      { r: 6, c: 1, dir: 'SW', type: 'lehm' },
    ],
  },
  {
    id: 'sf1_4p',
    num: 1,
    players: '4',
    label: '1 · Zu neuen Ufern (4P)',
    sizeKey: 'sf42',
    chain: SEAFARERS_CHAINS.sf42,
    rows: [
      'E8 S11 M G4 M',
      'M M M M L5 E2',
      'M S5 H6 E4 M H9 M',
      'A12 L11 A3 S9 M G10',
      'L6 H10 W A11 H5 M M',
      'E3 S4 L9 S8 M L3',
      'A8 H2 E10 M A6',
    ].map(parseRow),
    robber: { r: 4, c: 2 },
    pirateFrame: 'E',
    harborPool: makePool(5, 4),
    harbors: [
      { r: 2, c: 1, dir: 'W', type: '3:1' },
      { r: 2, c: 3, dir: 'NW', type: 'holz' },
      { r: 3, c: 3, dir: 'NE', type: '3:1' },
      { r: 4, c: 4, dir: 'SE', type: 'weizen' },
      { r: 6, c: 1, dir: 'SW', type: '3:1' },
      { r: 5, c: 0, dir: 'W', type: 'lehm' },
      { r: 4, c: 0, dir: 'NW', type: 'schaf' },
    ],
  },
  {
    id: 'sf2_3p',
    num: 2,
    players: '3',
    label: '2 · Die vier Inseln (3P)',
    sizeKey: 'sf35',
    chain: SEAFARERS_CHAINS.sf35,
    rows: [
      'M M A4 S3',
      'E4 H9 M A9 L5',
      'S6 E10 M H8 L11 M',
      'M M M M M',
      'A11 E8 H3 M L10 L6',
      'H5 S9 M E2 A5',
      'S12 M M M',
    ].map(parseRow),
    robber: { r: 6, c: 0 },
    pirateHex: { r: 6, c: 2 },
    harborPool: makePool(5, 4),
    harbors: [
      { r: 2, c: 0, dir: 'NW', type: '3:1' },
      { r: 2, c: 1, dir: 'SE', type: 'erz' },
      { r: 1, c: 4, dir: 'NE', type: '3:1' },
      { r: 2, c: 4, dir: 'SW', type: 'lehm' },
      { r: 4, c: 0, dir: 'NE', type: 'holz' },
      { r: 4, c: 0, dir: 'SW', type: '3:1' },
      { r: 5, c: 1, dir: 'SE', type: 'schaf' },
      { r: 5, c: 3, dir: 'NW', type: '3:1' },
      { r: 5, c: 4, dir: 'SE', type: 'weizen' },
    ],
  },
  {
    id: 'sf2_4p',
    num: 2,
    players: '4',
    label: '2 · Die vier Inseln (4P)',
    sizeKey: 'sf35',
    chain: SEAFARERS_CHAINS.sf35,
    rows: [
      'S8 M H9 H11',
      'L10 M E3 A12 S5',
      'A5 H3 M L5 E10 M',
      'M M H6 M M',
      'L4 S9 M M H9 S11',
      'A6 E4 L2 M E8',
      'S10 A11 M A4',
    ].map(parseRow),
    robber: { r: 1, c: 3 },
    pirateHex: { r: 6, c: 2 },
    harborPool: makePool(5, 4),
    harbors: [
      { r: 1, c: 0, dir: 'W', type: 'weizen' },
      { r: 2, c: 0, dir: 'SE', type: '3:1' },
      { r: 1, c: 4, dir: 'SE', type: 'holz' },
      { r: 3, c: 2, dir: 'NW', type: '3:1' },
      { r: 4, c: 0, dir: 'SW', type: 'lehm' },
      { r: 5, c: 2, dir: 'NW', type: 'schaf' },
      { r: 6, c: 0, dir: 'W', type: '3:1' },
      { r: 4, c: 4, dir: 'NW', type: 'erz' },
      { r: 5, c: 4, dir: 'SE', type: '3:1' },
    ],
  },
  {
    id: 'sf3_3p',
    num: 3,
    players: '3',
    label: '3 · Ozeanien (3P)',
    sizeKey: 'sf42',
    chain: SEAFARERS_CHAINS.sf42,
    rows: [
      '_ _ M L6 H11',
      '_ _ _ M H5 A3',
      'M M M _ M S8 S9',
      'H6 S5 M _ M E4',
      'M L11 H9 M _ M M',
      'M E8 A10 _ _ M',
      'M S12 M _ _',
    ].map(parseRow),
    robber: null,
    pirateFrame: 'SE',
    fogTotals: {
      resources: { meer: 18, goldfluss: 2, lehm: 4, holz: 5, schaf: 5, weizen: 4, erz: 4 },
      tokens: { 3: 3, 4: 2, 5: 3, 6: 3, 8: 3, 9: 3, 10: 2, 11: 3, 12: 2 },
    },
    harborPool: makePool(5, 3),
    harbors: [
      { r: 0, c: 3, dir: 'NW', type: '3:1' },
      { r: 0, c: 4, dir: 'E', type: 'holz' },
      { r: 2, c: 6, dir: 'NE', type: 'weizen' },
      { r: 3, c: 5, dir: 'E', type: '3:1' },
      { r: 3, c: 0, dir: 'SW', type: 'erz' },
      { r: 4, c: 1, dir: 'SW', type: 'schaf' },
      { r: 5, c: 2, dir: 'SE', type: 'lehm' },
      { r: 6, c: 1, dir: 'W', type: '3:1' },
    ],
  },
  {
    id: 'sf3_4p',
    num: 3,
    players: '4',
    label: '3 · Ozeanien (4P)',
    sizeKey: 'sf42',
    chain: SEAFARERS_CHAINS.sf42,
    rows: [
      '_ M L4 A10 E3',
      '_ _ M S9 H6 L12',
      'M M _ M M S10 E8',
      'E3 M _ _ M A11',
      'A6 H4 M _ _ M H5',
      'L9 S8 M _ _ M',
      'S2 H5 M _ _',
    ].map(parseRow),
    robber: null,
    pirateFrame: 'S',
    fogTotals: {
      resources: { meer: 15, goldfluss: 2, lehm: 5, holz: 5, schaf: 5, weizen: 5, erz: 5 },
      tokens: { 2: 1, 3: 3, 4: 3, 5: 3, 6: 3, 8: 3, 9: 3, 10: 3, 11: 3, 12: 2 },
    },
    harborPool: makePool(5, 4),
    harbors: [
      { r: 0, c: 2, dir: 'NW', type: 'schaf' },
      { r: 0, c: 3, dir: 'NE', type: 'weizen' },
      { r: 0, c: 4, dir: 'E', type: '3:1' },
      { r: 2, c: 6, dir: 'NE', type: 'lehm' },
      { r: 4, c: 6, dir: 'NE', type: '3:1' },
      { r: 3, c: 0, dir: 'W', type: 'holz' },
      { r: 4, c: 0, dir: 'SW', type: '3:1' },
      { r: 5, c: 0, dir: 'SW', type: '3:1' },
      { r: 6, c: 0, dir: 'SE', type: 'erz' },
    ],
  },
  {
    id: 'sf4_3p',
    num: 4,
    players: '3',
    label: '4 · Durch die Wüste (3P)',
    sizeKey: 'sf35',
    chain: SEAFARERS_CHAINS.sf35,
    rows: [
      'G4 W M E8',
      'H3 W H4 M S12',
      'A6 W L5 S6 M M',
      'M E3 H10 M G5',
      'H11 L6 A2 L9 M M',
      'E10 A9 H8 M A9',
      'S8 S4 M E5',
    ].map(parseRow),
    robber: { r: 0, c: 1 },
    pirateFrame: 'N',
    harborPool: makePool(5, 3),
    harbors: [
      { r: 1, c: 2, dir: 'NE', type: 'holz' },
      { r: 3, c: 2, dir: 'E', type: '3:1' },
      { r: 4, c: 3, dir: 'E', type: '3:1' },
      { r: 4, c: 1, dir: 'NW', type: 'weizen' },
      { r: 4, c: 0, dir: 'SW', type: '3:1' },
      { r: 6, c: 0, dir: 'W', type: 'schaf' },
      { r: 6, c: 0, dir: 'SE', type: 'lehm' },
    ],
  },
  {
    id: 'sf4_4p',
    num: 4,
    players: '4',
    label: '4 · Durch die Wüste (4P)',
    sizeKey: 'sf42',
    chain: SEAFARERS_CHAINS.sf42,
    rows: [
      'G10 W H5 M E9',
      'E11 W L3 S6 M A4',
      'A8 W E8 A10 H4 M L2',
      'M H10 L11 S9 M M',
      'L12 L6 A5 H8 M G5 S3',
      'S3 S11 E4 M M M',
      'M H9 M E6 A12',
    ].map(parseRow),
    robber: { r: 0, c: 1 },
    pirateFrame: 'N',
    harborPool: makePool(5, 4),
    harbors: [
      { r: 1, c: 3, dir: 'NE', type: 'lehm' },
      { r: 2, c: 4, dir: 'NE', type: '3:1' },
      { r: 3, c: 3, dir: 'E', type: '3:1' },
      { r: 4, c: 3, dir: 'SE', type: '3:1' },
      { r: 3, c: 1, dir: 'W', type: 'schaf' },
      { r: 5, c: 0, dir: 'W', type: 'weizen' },
      { r: 5, c: 0, dir: 'SW', type: 'erz' },
      { r: 6, c: 1, dir: 'SW', type: '3:1' },
    ],
  },
  {
    id: 'sf5_34',
    num: 5,
    players: '3–4',
    label: '5 · Der vergessene Stamm',
    sizeKey: 'sf49',
    chain: SEAFARERS_CHAINS.sf49,
    rows: [
      'G E M W E A',
      'M M M M M M S',
      'A6 H9 E11 L5 H6 E4 M M',
      'S10 L8 S4 A12 H5 S2 M',
      'H11 A9 E3 S8 L10 A3 M H',
      'M M M M M M M',
      'W L M L W G',
    ].map(parseRow),
    robber: { r: 0, c: 3 },
    pirateHex: { r: 0, c: 2 },
    harborPool: makePool(5, 1),
    harbors: [
      { r: 0, c: 0, dir: 'NW', type: '3:1' },
      { r: 0, c: 3, dir: 'NW', type: 'holz' },
      { r: 1, c: 6, dir: 'NE', type: 'schaf' },
      { r: 4, c: 7, dir: 'SE', type: 'weizen' },
      { r: 6, c: 0, dir: 'SE', type: 'lehm' },
      { r: 6, c: 3, dir: 'SE', type: 'erz' },
    ],
    vpChips: [
      { r: 0, c: 0, corner: 'NE' },
      { r: 0, c: 3, corner: 'NE' },
      { r: 1, c: 6, corner: 'SE' },
      { r: 4, c: 7, corner: 'NE' },
      { r: 6, c: 5, corner: 'SE' },
      { r: 6, c: 4, corner: 'SW' },
      { r: 6, c: 1, corner: 'SE' },
      { r: 6, c: 0, corner: 'SW' },
    ],
  },
  {
    id: 'sf6_34',
    num: 6,
    players: '3–4',
    label: '6 · Stoffe für Hexhaven',
    sizeKey: 'sf42',
    chain: SEAFARERS_CHAINS.sf42,
    rows: [
      'H4 S6 L5 S11 A8',
      'A3 H12 M M H3 E9',
      'A12 M M G M M M',
      'M W M M W M',
      'M M M G M M E2',
      'L9 A2 M M S11 E4',
      'S10 H6 E5 A10 L8',
    ].map(parseRow),
    robber: { r: 2, c: 0 },
    pirateFrame: 'E',
    harborPool: makePool(5, 4),
    harbors: [
      { r: 0, c: 1, dir: 'NW', type: '3:1' },
      { r: 0, c: 3, dir: 'NE', type: 'holz' },
      { r: 1, c: 0, dir: 'W', type: 'lehm' },
      { r: 1, c: 5, dir: 'E', type: 'schaf' },
      { r: 4, c: 6, dir: 'E', type: '3:1' },
      { r: 5, c: 5, dir: 'E', type: 'erz' },
      { r: 6, c: 1, dir: 'SW', type: 'weizen' },
      { r: 6, c: 3, dir: 'SE', type: '3:1' },
      { r: 5, c: 0, dir: 'W', type: '3:1' },
    ],
    villageTokens: [
      { r: 3, c: 1, corner: 'N', token: 10 },
      { r: 3, c: 1, corner: 'S', token: 9 },
      { r: 2, c: 3, corner: 'N', token: 11 },
      { r: 2, c: 3, corner: 'S', token: 8 },
      { r: 4, c: 3, corner: 'N', token: 6 },
      { r: 4, c: 3, corner: 'S', token: 3 },
      { r: 3, c: 4, corner: 'N', token: 4 },
      { r: 3, c: 4, corner: 'S', token: 5 },
    ],
  },
  {
    id: 'sf7_34',
    num: 7,
    players: '3–4',
    label: '7 · Die Pirateninseln',
    sizeKey: 'sf49',
    chain: SEAFARERS_CHAINS.sf49,
    rows: [
      'G11 E6 M M A4 L5',
      'L M M W M E9 H10',
      'A4 M M W M H3 S8 H5',
      'M E8 M M A6 L9 S12',
      'A10 M M W M S11 H8 S9',
      'L M M S M E5 H2',
      'G3 E6 M M A10 L4',
    ].map(parseRow),
    robber: null,
    pirateHex: { r: 6, c: 3 },
    harborPool: makePool(5, 3),
    harbors: [
      { r: 0, c: 4, dir: 'NW', type: '3:1' },
      { r: 0, c: 5, dir: 'NW', type: 'holz' },
      { r: 1, c: 6, dir: 'NE', type: 'lehm' },
      { r: 2, c: 7, dir: 'E', type: 'schaf' },
      { r: 4, c: 7, dir: 'SE', type: 'weizen' },
      { r: 5, c: 6, dir: 'SE', type: '3:1' },
      { r: 6, c: 4, dir: 'SW', type: 'erz' },
      { r: 3, c: 4, dir: 'W', type: '3:1' },
    ],
    prePlacedPieces: [
      // Pirate forts on western islands (3 player-colored chips + PirateChip)
      { r: 0, c: 0, corner: 'N', playerId: 'rot', kind: 'pirateFortress' },
      { r: 2, c: 0, corner: 'NE', playerId: 'weiss', kind: 'pirateFortress' },
      { r: 4, c: 0, corner: 'NE', playerId: 'blau', kind: 'pirateFortress' },
      { r: 6, c: 0, corner: 'S', playerId: 'orange', kind: 'pirateFortress' },
      // East main island coastal starting settlements
      { r: 0, c: 4, corner: 'SW', playerId: 'rot', kind: 'settlement' },
      { r: 3, c: 4, corner: 'N', playerId: 'weiss', kind: 'settlement' },
      { r: 3, c: 4, corner: 'SW', playerId: 'blau', kind: 'settlement' },
      { r: 6, c: 4, corner: 'NW', playerId: 'orange', kind: 'settlement' },
    ],
    prePlacedShips: [
      { r: 0, c: 4, edgeDir: 'SW', playerId: 'rot' },
      { r: 3, c: 4, edgeDir: 'NW', playerId: 'weiss' },
      { r: 3, c: 4, edgeDir: 'SW', playerId: 'blau' },
      { r: 6, c: 4, edgeDir: 'NW', playerId: 'orange' },
    ],
  },
  {
    id: 'sf8_34',
    num: 8,
    players: '3–4',
    label: '8 · Die Wunder von Hexhaven',
    sizeKey: 'sf49',
    chain: SEAFARERS_CHAINS.sf49,
    rows: [
      'G8 L2 M E10 M M',
      'M M M H11 M W M',
      'E12 A6 L11 A10 S3 H9 W M',
      'E3 A4 E6 S5 L4 W M',
      'L8 S9 M M L10 M M G6',
      'M H3 M H8 A9 M H4',
      'E5 M S11 S2 M A5',
    ].map(parseRow),
    robber: { r: 1, c: 5 },
    pirateHex: null,
    harborPool: makePool(5, 4),
    harbors: [
      { r: 2, c: 1, dir: 'NW', type: '3:1' },
      { r: 2, c: 3, dir: 'NW', type: 'holz' },
      { r: 2, c: 4, dir: 'NE', type: 'weizen' },
      { r: 3, c: 0, dir: 'W', type: 'lehm' },
      { r: 3, c: 1, dir: 'SE', type: '3:1' },
      { r: 4, c: 4, dir: 'E', type: 'schaf' },
      { r: 5, c: 4, dir: 'E', type: '3:1' },
      { r: 6, c: 2, dir: 'SE', type: '3:1' },
      { r: 5, c: 1, dir: 'SE', type: 'erz' },
    ],
  },
];

export function getSeafarersScenario(id) {
  return SEAFARERS_SCENARIOS.find((s) => s.id === id) || null;
}

function buildStripHexRows(resolvedKeys, meta) {
  const stripsMeta = meta?.strips || {};
  const rawSlots = [];
  let curX = 0;
  let curZ = 0;
  for (const key of resolvedKeys) {
    const info = stripsMeta[key];
    if (!info) continue;
    for (const hs of info.hexSlots || []) {
      rawSlots.push({ idx: rawSlots.length, x: curX + hs.x, z: curZ + hs.z });
    }
    curX += info.nextOffset[0];
    curZ += info.nextOffset[2];
  }

  // Group into 7 screen rows top->bottom (max X = row 0 .. min X = row 6), sorted left->right (+Z)
  const rowXs = [];
  for (const sl of rawSlots) {
    if (!rowXs.some((rx) => Math.abs(rx - sl.x) < 1.0)) rowXs.push(sl.x);
  }
  rowXs.sort((a, b) => b - a);
  return rowXs.map((rx) =>
    rawSlots.filter((sl) => Math.abs(sl.x - rx) < 1.0).sort((a, b) => a.z - b.z)
  );
}

/**
 * Resolve a Seafarers scenario onto the 7-row scaffolding strip chain, splitting harbors
 * automatically into interior water-hex cutout harbors vs outer border frame notches.
 */
export function resolveSeafarersScenario(scenario, meta, options = {}) {
  const { shuffleHarbors = false, rng = Math.random } = options;
  const rows = buildStripHexRows(scenario.chain, meta);

  // Build map (r, stripCol) -> rawSlot, noting row 3 has outer-frame water ends at stripCol=0 and stripCol=last
  const slotByScenarioRC = new Map();
  const assignments = new Map(); // slotIdx -> assignment object

  rows.forEach((rowSlots, r) => {
    const scenarioRow = scenario.rows[r] || [];
    const colOffset = r === 3 ? 1 : 0;
    if (r === 3 && rowSlots.length >= 2) {
      assignments.set(rowSlots[0].idx, { empty: false, resource: 'meer', token: null, isFrameSea: true });
      assignments.set(rowSlots[rowSlots.length - 1].idx, {
        empty: false,
        resource: 'meer',
        token: null,
        isFrameSea: true,
        isPirateFrame: scenario.pirateFrame === 'E',
      });
    }
    scenarioRow.forEach((cell, c) => {
      const slot = rowSlots[c + colOffset];
      if (!slot) return;
      slotByScenarioRC.set(`${r},${c}`, slot);
      if (cell.empty) {
        assignments.set(slot.idx, { empty: false, resource: 'nebel', token: null, isFog: true });
      } else {
        assignments.set(slot.idx, {
          empty: false,
          resource: cell.resource,
          token: cell.token ?? null,
          isRobber: Boolean(scenario.robber && scenario.robber.r === r && scenario.robber.c === c),
          isPirate: Boolean(scenario.pirateHex && scenario.pirateHex.r === r && scenario.pirateHex.c === c),
        });
      }
    });
  });

  // Assign harbor types (fixed per screenshot or shuffled from official pool)
  let harborTypes = scenario.harbors.map((h) => h.type);
  if (shuffleHarbors) {
    const pool = [...(scenario.harborPool || harborTypes)];
    while (pool.length < scenario.harbors.length) pool.push('3:1');
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    harborTypes = pool.slice(0, scenario.harbors.length);
  }

  const allRawSlots = rows.flat();
  const outerHarborTargets = [];

  scenario.harbors.forEach((h, i) => {
    const type = harborTypes[i];
    const landSlot = slotByScenarioRC.get(`${h.r},${h.c}`);
    const vec = SCREEN_DIR_LOCAL[h.dir];
    if (!landSlot || !vec) return;
    const nx = landSlot.x + vec.dx * HEX_STEP;
    const nz = landSlot.z + vec.dz * HEX_STEP;
    const nbrSlot = allRawSlots.find((s) => Math.hypot(s.x - nx, s.z - nz) < 1.8);
    if (nbrSlot) {
      const nbrAssign = assignments.get(nbrSlot.idx);
      if (nbrAssign && !nbrAssign.empty && nbrAssign.resource === 'meer') {
        nbrAssign.resource = 'meer_cutout';
        nbrAssign.waterHarbor = { type, edgeDir: OPPOSITE_DIR[h.dir] };
        return;
      }
    }
    outerHarborTargets.push({
      hexSlotIndex: landSlot.idx,
      edgeDx: vec.dx * EDGE_MID_DIST,
      edgeDz: vec.dz * EDGE_MID_DIST,
      type,
    });
  });

  const assembly = planScaffoldAssembly(scenario.chain, meta, {
    presetId: scenario.id,
    noOuterHarbors: true,
    outerHarborTargets,
    rng,
  });

  // Resolve vertex markers (Scenario 5 VP chips, Scenario 6 village tokens & FabricChip, Scenario 7 forts/settlements/ships)
  const vertexOverlays = [];
  for (const vc of scenario.vpChips || []) {
    const sl = slotByScenarioRC.get(`${vc.r},${vc.c}`);
    const off = SCREEN_CORNER_LOCAL[vc.corner];
    if (!sl || !off) continue;
    vertexOverlays.push({
      kind: 'vpChip',
      rawX: sl.x + off.dx,
      rawZ: sl.z + off.dz,
    });
  }
  for (const vt of scenario.villageTokens || []) {
    const sl = slotByScenarioRC.get(`${vt.r},${vt.c}`);
    const off = SCREEN_CORNER_LOCAL[vt.corner];
    if (!sl || !off) continue;
    vertexOverlays.push({
      kind: 'villageToken',
      rawX: sl.x + off.dx,
      rawZ: sl.z + off.dz,
      token: vt.token,
    });
  }
  for (const pp of scenario.prePlacedPieces || []) {
    const sl = slotByScenarioRC.get(`${pp.r},${pp.c}`);
    const off = SCREEN_CORNER_LOCAL[pp.corner];
    if (!sl || !off) continue;
    vertexOverlays.push({
      kind: pp.kind === 'pirateFortress' ? 'pirateFortress' : 'piece',
      rawX: sl.x + off.dx,
      rawZ: sl.z + off.dz,
      playerId: pp.playerId,
      pieceKind: pp.kind,
    });
  }
  for (const ps of scenario.prePlacedShips || []) {
    const sl = slotByScenarioRC.get(`${ps.r},${ps.c}`);
    const dirVec = SCREEN_DIR_LOCAL[ps.edgeDir];
    if (!sl || !dirVec) continue;
    vertexOverlays.push({
      kind: 'shipEdge',
      rawX: sl.x + dirVec.dx * EDGE_MID_DIST,
      rawZ: sl.z + dirVec.dz * EDGE_MID_DIST,
      playerId: ps.playerId,
    });
  }

  // Center vertex overlays with the exact offset applied by planScaffoldAssembly (slot idx === 0)
  const raw0 = allRawSlots.find((s) => s.idx === 0) || allRawSlots[0];
  const cen0 = assembly.hexSlots[0];
  const shiftX = cen0 && raw0 ? cen0.x - raw0.x : 0;
  const shiftZ = cen0 && raw0 ? cen0.z - raw0.z : 0;

  const centeredOverlays = vertexOverlays.map((ov) => ({
    ...ov,
    x: ov.rawX + shiftX,
    z: ov.rawZ + shiftZ,
  }));

  // Pre-assign secret hidden terrain & number tokens to any fog hexes (e.g. Ozeanien)
  if (scenario.fogTotals) {
    const remRes = { ...scenario.fogTotals.resources };
    const remTok = { ...scenario.fogTotals.tokens };
    const fogEntries = [];
    for (const asgn of assignments.values()) {
      if (asgn.isFrameSea) continue;
      if (asgn.isFog) {
        fogEntries.push(asgn);
      } else {
        const resKey = asgn.resource === 'meer_cutout' ? 'meer' : asgn.resource;
        if (resKey && remRes[resKey] > 0) remRes[resKey] -= 1;
        if (asgn.token != null && remTok[asgn.token] > 0) remTok[asgn.token] -= 1;
      }
    }
    const resBag = [];
    for (const [rKey, cnt] of Object.entries(remRes)) {
      for (let i = 0; i < cnt; i++) resBag.push(rKey);
    }
    const tokBag = [];
    for (const [tNum, cnt] of Object.entries(remTok)) {
      for (let i = 0; i < cnt; i++) tokBag.push(Number(tNum));
    }
    const shuffleWithRng = (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    };
    shuffleWithRng(resBag);
    shuffleWithRng(tokBag);
    const defaultTokens = [4, 5, 6, 8, 9, 10, 3, 11, 2, 12];
    const defaultLand = ['goldfluss', 'holz', 'lehm', 'schaf', 'weizen', 'erz'];
    fogEntries.forEach((asgn, i) => {
      const resource = resBag.length > 0 ? resBag.pop() : defaultLand[i % defaultLand.length];
      let token = null;
      if (resource !== 'meer' && resource !== 'wueste') {
        token = tokBag.length > 0 ? tokBag.pop() : defaultTokens[i % defaultTokens.length];
      }
      asgn.hiddenReveal = { resource, token };
    });
  }

  const slotList = assembly.hexSlots.map((hs, idx) => ({
    hexId: idx,
    x: hs.x,
    y: hs.y,
    z: hs.z,
    ...(assignments.get(idx) || { empty: false, resource: 'meer', token: null }),
  }));

  return {
    scenario,
    assembly,
    slotList,
    overlays: centeredOverlays,
  };
}
