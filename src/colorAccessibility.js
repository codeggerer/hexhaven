// WCAG color-accessibility palettes, luminance contrast helpers, and non-color player cues.

export const COLOR_MODES = ['default', 'rg_blind', 'by_blind', 'high_contrast'];

export const WCAG_PALETTES = {
  rg_blind: {
    rot: '#D64218',
    blau: '#2575EB',
    weiss: '#F8FAFC',
    orange: '#F5CC27',
    gruen: '#52DFC7',
    lila: '#C44586',
  },
  by_blind: {
    rot: '#E03131',
    blau: '#1C78B0',
    weiss: '#F8FAFC',
    orange: '#FF9A2E',
    gruen: '#5CE092',
    lila: '#A447CE',
  },
  high_contrast: {
    rot: '#FF3B30',
    blau: '#3B82F6',
    weiss: '#FFFFFF',
    orange: '#FFD60A',
    gruen: '#30E8A0',
    lila: '#E84CA8',
  },
};

export const PLAYER_SYMBOLS = {
  rot: '●',
  blau: '▲',
  weiss: '■',
  orange: '◆',
  gruen: '✚',
  lila: '★',
  gelb: '▼',
  schwarz: '⬢',
  braun: '⬟',
};

export const PLAYER_LINE_DASHES = {
  rot: '',
  blau: '8 4',
  weiss: '2 4',
  orange: '10 4 2 4',
  gruen: '5 3',
  lila: '14 4',
};

let currentColorMode = 'default';

export function normalizeColorMode(mode) {
  return COLOR_MODES.includes(mode) ? mode : 'default';
}

export function getColorMode() {
  return currentColorMode;
}

export function isWcagColorMode(mode = currentColorMode) {
  return normalizeColorMode(mode) !== 'default';
}

export function setColorModeState(mode) {
  currentColorMode = normalizeColorMode(mode);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.colorMode = currentColorMode;
    document.documentElement.dataset.wcagColors = isWcagColorMode(currentColorMode) ? '1' : '0';
  }
  return currentColorMode;
}

export function getPlayerDisplayHex(colorId, fallbackHex = '#94a3b8', mode = currentColorMode) {
  const m = normalizeColorMode(mode);
  if (m !== 'default') {
    const override = WCAG_PALETTES[m]?.[colorId];
    if (override) return override;
  }
  return fallbackHex || '#94a3b8';
}

export function getPlayerSymbol(colorId) {
  return PLAYER_SYMBOLS[colorId] || '';
}

export function getPlayerLineDash(colorId, mode = currentColorMode) {
  if (!isWcagColorMode(mode)) return '';
  return PLAYER_LINE_DASHES[colorId] || '';
}

export function getRelativeLuminance(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 0.2;
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const r = toLin(parseInt(clean.slice(0, 2), 16) / 255);
  const g = toLin(parseInt(clean.slice(2, 4), 16) / 255);
  const b = toLin(parseInt(clean.slice(4, 6), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastInk(hex) {
  return getRelativeLuminance(hex) > 0.34 ? '#0b1220' : '#ffffff';
}

export function wcagDotStyle(colorId, hex, extraStyle = '') {
  const ink = getContrastInk(hex);
  const sym = getPlayerSymbol(colorId);
  const styleVal = `background:${hex};--wcag-ink:${ink};${extraStyle}`;
  return { sym, ink, styleVal };
}

export const WCAG_TERRAIN_PALETTES = {
  rg_blind: {
    badges: {
      holz: '#16786A',
      lehm: '#E06424',
      schaf: '#5CD6B8',
      weizen: '#F5CC27',
      erz: '#8C96A4',
      wueste: '#E8D5AA',
    },
    mats: {
      holz: { ldraw_2_Green: '#16786A', ldraw_288_Dark_Green: '#0E4D44', ldraw_378_Sand_Green: '#5AA897' },
      lehm: { ldraw_320_Dark_Red: '#D95B1E', ldraw_484_Dark_Orange: '#F07C28', ldraw_70_Reddish_Brown: '#B85A24' },
      schaf: {
        ldraw_27_Lime: '#5CD6B8',
        ldraw_10_Bright_Green: '#2EAD8E',
        ldraw_2_Green: '#1A856D',
        ldraw_288_Dark_Green: '#0F5C4B',
      },
      weizen: { ldraw_14_Yellow: '#F5CC27', ldraw_191_Bright_Light_Orange: '#F7B731' },
      erz: { ldraw_2_Green: '#16786A', ldraw_288_Dark_Green: '#0E4D44', ldraw_71_Light_Bluish_Gray: '#A8B2BD' },
    },
  },
  by_blind: {
    badges: {
      holz: '#186A3B',
      lehm: '#D63B2F',
      schaf: '#4CE08A',
      weizen: '#FF9F2E',
      erz: '#7E8B9B',
      wueste: '#E5D3B3',
    },
    mats: {
      holz: { ldraw_2_Green: '#186A3B', ldraw_288_Dark_Green: '#0F4626' },
      lehm: { ldraw_320_Dark_Red: '#C92A2A', ldraw_484_Dark_Orange: '#E03E36', ldraw_70_Reddish_Brown: '#9C2B23' },
      schaf: { ldraw_27_Lime: '#4CE08A', ldraw_10_Bright_Green: '#28B865', ldraw_2_Green: '#1C8C4D' },
      weizen: { ldraw_14_Yellow: '#FF9F2E', ldraw_191_Bright_Light_Orange: '#FF851B' },
    },
  },
  high_contrast: {
    badges: {
      holz: '#146652',
      lehm: '#EA580C',
      schaf: '#6EE7B7',
      weizen: '#FACC15',
      erz: '#94A3B8',
      wueste: '#F5E8C7',
    },
    mats: {
      holz: { ldraw_2_Green: '#146652', ldraw_288_Dark_Green: '#0B4235', ldraw_378_Sand_Green: '#52A890' },
      lehm: { ldraw_320_Dark_Red: '#DC4C18', ldraw_484_Dark_Orange: '#F97316', ldraw_70_Reddish_Brown: '#B44314' },
      schaf: {
        ldraw_27_Lime: '#6EE7B7',
        ldraw_10_Bright_Green: '#34D399',
        ldraw_2_Green: '#109E75',
        ldraw_288_Dark_Green: '#0B6B50',
      },
      weizen: { ldraw_14_Yellow: '#FACC15', ldraw_191_Bright_Light_Orange: '#F59E0B' },
      erz: {
        ldraw_71_Light_Bluish_Gray: '#CBD5E1',
        ldraw_72_Dark_Bluish_Gray: '#64748B',
        ldraw_2_Green: '#146652',
        ldraw_288_Dark_Green: '#0B4235',
      },
      wueste: { ldraw_19_Tan: '#F5E8C7', ldraw_297_Pearl_Gold: '#D9B66C' },
    },
  },
};

export function getResourceDisplayHex(resource, fallbackHex = '#64748b', mode = currentColorMode) {
  const m = normalizeColorMode(mode);
  if (m !== 'default') {
    const override = WCAG_TERRAIN_PALETTES[m]?.badges?.[resource];
    if (override) return override;
  }
  return fallbackHex || '#64748b';
}

export function getTerrainMaterialOverride(resource, matName, mode = currentColorMode) {
  const m = normalizeColorMode(mode);
  if (m === 'default' || !matName) return null;
  return WCAG_TERRAIN_PALETTES[m]?.mats?.[resource]?.[matName] || null;
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(hDeg, s, l) {
  const h = ((hDeg % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

export function createRemappedCardCanvas(img, resource, mode = currentColorMode) {
  const m = normalizeColorMode(mode);
  if (m === 'default' || !img || !img.width || !img.height) return null;
  if (!['holz', 'lehm', 'schaf', 'weizen'].includes(resource)) return null;
  if (resource === 'weizen' && m !== 'by_blind') return null;

  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);

  const x0 = Math.floor(w * 0.168);
  const x1 = Math.ceil(w * 0.832);
  const y0 = Math.floor(h * 0.126);
  const y1 = Math.ceil(h * 0.874);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * w + x) * 4;
      const r = d[idx] / 255;
      const g = d[idx + 1] / 255;
      const b = d[idx + 2] / 255;
      let [hue, sat, lum] = rgbToHsl(r, g, b);

      if (sat < 0.14 || lum < 0.04 || lum > 0.88) continue;

      let changed = false;
      if (resource === 'holz' && hue >= 90 && hue <= 175) {
        if (m === 'rg_blind' || m === 'high_contrast') {
          hue = 168;
          sat = Math.min(0.82, sat * 1.15);
          changed = true;
        } else if (m === 'by_blind') {
          hue = 142;
          lum = Math.max(0.12, lum * 0.92);
          changed = true;
        }
      } else if (resource === 'lehm' && (hue <= 48 || hue >= 325) && lum < 0.68) {
        if (m === 'rg_blind' || m === 'high_contrast') {
          hue = 22;
          sat = Math.min(0.88, sat * 1.48);
          lum = Math.min(0.74, lum * 1.32);
          changed = true;
        } else if (m === 'by_blind') {
          hue = 2;
          sat = Math.min(0.85, sat * 1.35);
          changed = true;
        }
      } else if (resource === 'schaf' && hue >= 48 && hue <= 155 && sat > 0.18) {
        if (m === 'rg_blind' || m === 'high_contrast') {
          hue = 165;
          sat = Math.min(0.76, sat * 0.88);
          lum = Math.min(0.76, lum * 1.04);
          changed = true;
        } else if (m === 'by_blind') {
          hue = 145;
          sat = Math.min(0.8, sat * 0.96);
          changed = true;
        }
      } else if (resource === 'weizen' && m === 'by_blind' && hue >= 30 && hue <= 68 && sat > 0.28 && lum < 0.72) {
        hue = 28;
        sat = Math.min(0.92, sat * 1.1);
        changed = true;
      }

      if (changed) {
        const [nr, ng, nb] = hslToRgb(hue, sat, lum);
        d[idx] = nr;
        d[idx + 1] = ng;
        d[idx + 2] = nb;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

export function wcagSwatchHtml(colorId, hex, cls = 'swatch', extraStyle = '') {
  const { sym, styleVal } = wcagDotStyle(colorId, hex, extraStyle);
  const symAttr = sym ? ` data-wcag-sym="${sym}"` : '';
  return `<span class="${cls}"${symAttr} style="${styleVal}"></span>`;
}
