import * as THREE from 'three';

/**
 * Drop frameless PNG icons named holz.png, lehm.png, schaf.png, weizen.png, erz.png, wueste.png
 * into src/assets/overview-icons/ to override the built-in vector icons automatically.
 */
const CUSTOM_ICON_URLS = import.meta.glob('./assets/overview-icons/*.png', {
  eager: true,
  import: 'default',
});

const ICON_PALETTE = {
  holz: { fill: '#2e8b57', accent: '#6bd498' },
  lehm: { fill: '#c85a32', accent: '#f08b65' },
  schaf: { fill: '#88c946', accent: '#f5f9ef' },
  weizen: { fill: '#e8b923', accent: '#ffe57f' },
  erz: { fill: '#8b9bb0', accent: '#d2dde8' },
  wueste: { fill: '#d8ad5e', accent: '#f6dfa8' },
  goldfluss: { fill: '#eab308', accent: '#fef08a' },
  meer: { fill: '#1d6fd6', accent: '#7dd3fc' },
  nebel: { fill: '#64748b', accent: '#cbd5e1' },
};

function drawDefaultResourceGlyph(ctx, resKey, s) {
  const pal = ICON_PALETTE[resKey] || ICON_PALETTE.erz;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = s * 0.08;
  ctx.shadowOffsetY = s * 0.03;

  if (resKey === 'holz') {
    // Clean frameless pine tree
    ctx.fillStyle = '#5c3c22';
    ctx.fillRect(s * 0.44, s * 0.68, s * 0.12, s * 0.2);

    ctx.fillStyle = pal.fill;
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.12);
    ctx.lineTo(s * 0.78, s * 0.48);
    ctx.lineTo(s * 0.64, s * 0.48);
    ctx.lineTo(s * 0.84, s * 0.72);
    ctx.lineTo(s * 0.16, s * 0.72);
    ctx.lineTo(s * 0.36, s * 0.48);
    ctx.lineTo(s * 0.22, s * 0.48);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = s * 0.03;
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else if (resKey === 'lehm') {
    // Clean frameless staggered bricks
    const drawBrick = (x, y, w, h) => {
      ctx.fillStyle = pal.fill;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, s * 0.035);
      ctx.fill();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = s * 0.025;
      ctx.stroke();
    };
    drawBrick(s * 0.16, s * 0.24, s * 0.32, s * 0.17);
    drawBrick(s * 0.52, s * 0.24, s * 0.32, s * 0.17);
    drawBrick(s * 0.34, s * 0.44, s * 0.32, s * 0.17);
    drawBrick(s * 0.16, s * 0.64, s * 0.32, s * 0.17);
    drawBrick(s * 0.52, s * 0.64, s * 0.32, s * 0.17);
  } else if (resKey === 'schaf') {
    // Clean frameless wool cloud / sheep
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(s * 0.34, s * 0.54, s * 0.17, 0, Math.PI * 2);
    ctx.arc(s * 0.5, s * 0.42, s * 0.19, 0, Math.PI * 2);
    ctx.arc(s * 0.66, s * 0.54, s * 0.17, 0, Math.PI * 2);
    ctx.arc(s * 0.5, s * 0.61, s * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.fill;
    ctx.lineWidth = s * 0.032;
    ctx.stroke();

    // Small head accent
    ctx.fillStyle = '#2d3748';
    ctx.beginPath();
    ctx.ellipse(s * 0.72, s * 0.53, s * 0.095, s * 0.075, 0.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (resKey === 'weizen') {
    // Clean frameless wheat stalk
    ctx.strokeStyle = pal.fill;
    ctx.lineWidth = s * 0.055;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.86);
    ctx.lineTo(s * 0.5, s * 0.18);
    ctx.stroke();

    const drawGrain = (cx, cy, rot) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.065, s * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.fill;
      ctx.lineWidth = s * 0.022;
      ctx.stroke();
      ctx.restore();
    };
    drawGrain(s * 0.35, s * 0.33, -0.55);
    drawGrain(s * 0.65, s * 0.33, 0.55);
    drawGrain(s * 0.34, s * 0.51, -0.55);
    drawGrain(s * 0.66, s * 0.51, 0.55);
    drawGrain(s * 0.36, s * 0.69, -0.55);
    drawGrain(s * 0.64, s * 0.69, 0.55);
    drawGrain(s * 0.5, s * 0.19, 0);
  } else if (resKey === 'erz') {
    // Clean frameless mountain peak
    ctx.fillStyle = pal.fill;
    ctx.beginPath();
    ctx.moveTo(s * 0.12, s * 0.78);
    ctx.lineTo(s * 0.42, s * 0.22);
    ctx.lineTo(s * 0.59, s * 0.52);
    ctx.lineTo(s * 0.71, s * 0.34);
    ctx.lineTo(s * 0.88, s * 0.78);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.moveTo(s * 0.42, s * 0.22);
    ctx.lineTo(s * 0.51, s * 0.4);
    ctx.lineTo(s * 0.43, s * 0.37);
    ctx.lineTo(s * 0.34, s * 0.41);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = s * 0.028;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.12, s * 0.78);
    ctx.lineTo(s * 0.42, s * 0.22);
    ctx.lineTo(s * 0.59, s * 0.52);
    ctx.lineTo(s * 0.71, s * 0.34);
    ctx.lineTo(s * 0.88, s * 0.78);
    ctx.closePath();
    ctx.stroke();
  } else if (resKey === 'goldfluss') {
    // Gold river: winding blue stream + gleaming gold nuggets
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = s * 0.14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.16, s * 0.78);
    ctx.bezierCurveTo(s * 0.34, s * 0.56, s * 0.66, s * 0.44, s * 0.84, s * 0.22);
    ctx.stroke();

    for (const [cx, cy, r] of [[0.3, 0.34, 0.09], [0.68, 0.66, 0.1], [0.76, 0.48, 0.065]]) {
      ctx.fillStyle = pal.fill;
      ctx.beginPath();
      ctx.arc(s * cx, s * cy, s * r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = s * 0.024;
      ctx.stroke();
    }
  } else if (resKey === 'meer') {
    // Open sea: crisp wave lines
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = s * 0.07;
    ctx.lineCap = 'round';
    for (const y of [0.36, 0.54, 0.72]) {
      ctx.beginPath();
      ctx.moveTo(s * 0.18, s * y);
      ctx.quadraticCurveTo(s * 0.34, s * (y - 0.08), s * 0.5, s * y);
      ctx.quadraticCurveTo(s * 0.66, s * (y + 0.08), s * 0.82, s * y);
      ctx.stroke();
    }
  } else if (resKey === 'nebel') {
    // Unknown fog hex: centered question mark glyph
    ctx.fillStyle = pal.accent;
    ctx.font = `900 ${Math.round(s * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', s * 0.5, s * 0.54);
  } else {
    // Desert: frameless sun / dune silhouette
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.42, s * 0.16, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.fill;
    ctx.beginPath();
    ctx.moveTo(s * 0.14, s * 0.78);
    ctx.quadraticCurveTo(s * 0.36, s * 0.54, s * 0.58, s * 0.68);
    ctx.quadraticCurveTo(s * 0.74, s * 0.6, s * 0.86, s * 0.78);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

export function createOverviewIconTextures() {
  const textures = new Map();
  const texLoader = new THREE.TextureLoader();

  for (const resKey of ['holz', 'lehm', 'schaf', 'weizen', 'erz', 'wueste', 'goldfluss', 'meer', 'nebel']) {
    const customPath = `./assets/overview-icons/${resKey}.png`;
    const customUrl = CUSTOM_ICON_URLS[customPath];
    if (customUrl) {
      const tex = texLoader.load(customUrl);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      textures.set(resKey, tex);
      continue;
    }

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    drawDefaultResourceGlyph(ctx, resKey, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.set(resKey, tex);
  }

  return textures;
}
