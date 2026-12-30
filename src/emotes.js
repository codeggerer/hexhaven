import { getLang } from './i18n.js';

export const EMOTE_CATALOG = [
  // Row 1: Handel & Diplomatie
  {
    id: 'deal-handshake',
    file: '11-deal-handshake.svg',
    labels: { en: 'Deal!', de: 'Deal-Handschlag', es: '¡Trato hecho!', fr: 'Marché conclu !', pt: 'Fechado!', it: 'Affare fatto!' },
  },
  {
    id: 'nope',
    file: '10-nope.svg',
    labels: { en: 'NOPE!', de: 'NOPE!', es: '¡NOPE!', fr: 'NON !', pt: 'NÃO!', it: 'NOPE!' },
  },
  {
    id: 'confused-sheep',
    file: '09-confused-sheep.svg',
    labels: { en: 'Confused Sheep', de: 'Verwirrtes Schaf', es: 'Oveja confundida', fr: 'Mouton confus', pt: 'Ovelha confusa', it: 'Pecora confusa' },
  },
  {
    id: 'side-eye',
    file: '18-side-eye.svg',
    labels: { en: 'Suspicious Side-Eye', de: 'Seitenblick', es: 'Mirada sospechosa', fr: 'Regard suspect', pt: 'Olhar desconfiado', it: 'Occhiata sospetta' },
  },
  {
    id: 'innocent-angel',
    file: '12-innocent-angel.svg',
    labels: { en: 'Innocent Angel', de: 'Unschulds-Engel', es: 'Ángel inocente', fr: 'Ange innocent', pt: 'Anjinho inocente', it: 'Angelo innocente' },
  },
  // Row 2: Emotionen & Reaktionen
  {
    id: 'laughing-settler',
    file: '05-laughing-settler.svg',
    labels: { en: 'Hehehe', de: 'Hehehe-Siedler', es: 'Jejeje', fr: 'Héhéhé', pt: 'Hehehe', it: 'Eheheh' },
  },
  {
    id: 'angry-settler',
    file: '04-angry-settler.svg',
    labels: { en: 'Steaming Mad', de: 'Kochender Siedler', es: 'Furioso', fr: 'Furieux', pt: 'Furioso', it: 'Furioso' },
  },
  {
    id: 'crying-sheep',
    file: '03-crying-sheep.svg',
    labels: { en: 'Crying Sheep', de: 'Weinendes Schaf', es: 'Oveja llorando', fr: 'Mouton en pleurs', pt: 'Ovelha chorando', it: 'Pecora che piange' },
  },
  {
    id: 'facepalm',
    file: '17-facepalm.svg',
    labels: { en: 'Facepalm', de: 'Facepalm', es: 'Facepalm', fr: 'Facepalm', pt: 'Facepalm', it: 'Facepalm' },
  },
  {
    id: 'snoring-sheep',
    file: '08-snoring-sheep.svg',
    labels: { en: 'Snoring Sheep', de: 'Schnarch-Schaf', es: 'Oveja roncando', fr: 'Mouton qui ronfle', pt: 'Ovelha roncando', it: 'Pecora che russa' },
  },
  // Row 3: Würfel, Glück & Pech
  {
    id: 'seven-bomb',
    file: '02-seven-bomb.svg',
    labels: { en: 'The 7 Bomb', de: 'Die 7-Bombe', es: 'La bomba del 7', fr: 'La bombe du 7', pt: 'A bomba do 7', it: 'La bomba del 7' },
  },
  {
    id: 'robber',
    file: '01-robber.svg',
    labels: { en: 'Robber', de: 'Räuber', es: 'Ladrón', fr: 'Voleur', pt: 'Ladrão', it: 'Brigante' },
  },
  {
    id: 'nervous-sweat',
    file: '19-nervous-sweat.svg',
    labels: { en: 'Fingers Crossed', de: 'Daumen drücken', es: 'Dedos cruzados', fr: 'Doigts croisés', pt: 'Dedos cruzados', it: 'Dita incrociate' },
  },
  {
    id: 'twelve-miracle',
    file: '15-twelve-miracle.svg',
    labels: { en: '2/12 Miracle', de: '2/12-Wunder', es: 'Milagro 2/12', fr: 'Miracle 2/12', pt: 'Milagre 2/12', it: 'Miracolo 2/12' },
  },
  {
    id: 'desert-drought',
    file: '20-desert-drought.svg',
    labels: { en: 'Desert Drought', de: 'Dürre / Wüste', es: 'Sequía en el desierto', fr: 'Sécheresse', pt: 'Seca no deserto', it: 'Siccità nel deserto' },
  },
  // Row 4: Power, Insider & Spielende (GG ganz unten rechts!)
  {
    id: 'sheep-avalanche',
    file: '13-sheep-avalanche.svg',
    labels: { en: 'Sheep Avalanche', de: 'Schaf-Lawine', es: 'Avalancha de ovejas', fr: 'Avalanche de moutons', pt: 'Avalanche de ovelhas', it: 'Valanga di pecore' },
  },
  {
    id: 'monopoly-magnet',
    file: '14-monopoly-magnet.svg',
    labels: { en: 'Monopoly Magnet', de: 'Monopol-Magnet', es: 'Imán de monopolio', fr: 'Aimant monopole', pt: 'Ímã de monopólio', it: 'Magnete monopolio' },
  },
  {
    id: 'longest-road',
    file: '06-longest-road.svg',
    labels: { en: 'Longest Road', de: 'Längste Straße', es: 'Ruta más larga', fr: 'Route la plus longue', pt: 'Maior estrada', it: 'Strada più lunga' },
  },
  {
    id: 'knight-flex',
    file: '07-knight-flex.svg',
    labels: { en: 'Largest Army', de: 'Ritter-Flex', es: 'Mayor ejército', fr: 'Plus grande armée', pt: 'Maior exército', it: 'Esercito più grande' },
  },
  {
    id: 'gg-trophy',
    file: '16-gg-trophy.svg',
    labels: { en: 'GG Trophy', de: 'GG-Pokal', es: 'Trofeo GG', fr: 'Trophée GG', pt: 'Troféu GG', it: 'Trofeo GG' },
  },
];

export const EMOTE_BY_ID = new Map(EMOTE_CATALOG.map((e) => [e.id, e]));

export function getEmoteLabel(emoteId, langOverride = null) {
  const entry = EMOTE_BY_ID.get(emoteId);
  if (!entry) return '';
  const lang = langOverride || getLang() || 'en';
  return entry.labels?.[lang] || entry.labels?.en || emoteId;
}

const svgTextCache = new Map();
let uidSeq = 0;

export function getEmoteAssetUrl(emoteId) {
  const entry = EMOTE_BY_ID.get(emoteId);
  if (!entry) return null;
  return `./assets/emotes/${entry.file}`;
}

export async function preloadEmoteSvg(emoteId) {
  const entry = EMOTE_BY_ID.get(emoteId);
  if (!entry) return null;
  if (svgTextCache.has(emoteId)) return svgTextCache.get(emoteId);
  try {
    const res = await fetch(`./assets/emotes/${entry.file}`);
    if (!res.ok) return null;
    const text = await res.text();
    svgTextCache.set(emoteId, text);
    return text;
  } catch {
    return null;
  }
}

/**
 * Builds an isolated inline <svg> element for a triggered emote popup so
 * animations play cleanly once (with sunburst spinning) and IDs/CSS never collide.
 */
export async function createEmotePopupNode(emoteId) {
  const entry = EMOTE_BY_ID.get(emoteId);
  if (!entry) return null;
  uidSeq += 1;
  const uid = uidSeq;

  const raw = await preloadEmoteSvg(emoteId);
  if (!raw) {
    const img = document.createElement('img');
    img.src = `./assets/emotes/${entry.file}?r=${uid}`;
    img.alt = getEmoteLabel(emoteId);
    img.className = 'emote-popup-img';
    img.draggable = false;
    return img;
  }

  let html = raw.trim();
  // Namespace all SVG IDs (clipPaths, gradients) to prevent cross-instance collisions
  const ids = [];
  html = html.replace(/\bid="([^"]+)"/g, (_, id) => {
    ids.push(id);
    return `id="${id}-em${uid}"`;
  });
  for (const id of ids) {
    html = html.replaceAll(`url(#${id})`, `url(#${id}-em${uid})`);
  }

  // Namespace @keyframes & CSS selectors inside the SVG <style> block
  const scopeClass = `em-u-${uid}`;
  html = html.replace(/<style>([\s\S]*?)<\/style>/, (_, cssText) => {
    let scoped = cssText.replace(/@keyframes\s+([a-zA-Z0-9_-]+)/g, `@keyframes $1-u${uid}`);
    scoped = scoped.replace(/animation:\s*([a-zA-Z0-9_-]+)/g, `animation: $1-u${uid}`);
    // Convert infinite animations to fill ~2.4s (except sunburst spin & idle float)
    // so short looping sub-animations (sobbing, trembling, tears, sparks) don't finish
    // before the 0.62s pop-in completes.
    scoped = scoped.replace(/([^\n{};]*animation:[^\n{};]*)infinite/g, (full, prefix) => {
      if (prefix.includes('cr-sunburst') || prefix.includes('cr-idle-float')) return full;
      const durMatch = prefix.match(/([\d.]+)s/);
      const dur = durMatch ? parseFloat(durMatch[1]) : 0;
      const iterations = dur > 0 ? Math.max(1, Math.round(2.4 / dur)) : 1;
      return `${prefix}${iterations} both`;
    });
    // Scope every (possibly comma-separated) class selector to this exact SVG instance
    scoped = scoped.replace(/(^|\n)(\s*)(\.[a-zA-Z0-9_-][^{]*)\{/g, (m, nl, sp, sel) => {
      const scopedParts = sel
        .split(',')
        .map((part) => {
          const trimmed = part.trim();
          if (!trimmed) return '';
          if (trimmed.startsWith('.hexhaven-emote-svg')) {
            return trimmed.replace(/\.hexhaven-emote-svg/g, `.${scopeClass}`);
          }
          return `.${scopeClass} ${trimmed}`;
        })
        .filter(Boolean);
      return `${nl}${sp}${scopedParts.join(', ')} {`;
    });
    return `<style>${scoped}</style>`;
  });

  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  const svg = wrap.firstElementChild;
  if (!svg) return null;
  svg.classList.add(scopeClass, 'emote-popup-svg');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}
