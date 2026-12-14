import * as THREE from 'three';

function cropCanvasToAlpha(glCanvas, pad = 4) {
  const w = glCanvas.width;
  const h = glCanvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(glCanvas, 0, 0);
  const img = tctx.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (img[(y * w + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return glCanvas.toDataURL('image/png');

  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  out.getContext('2d').drawImage(tmp, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL('image/png');
}

/**
 * Generates crisp transparent PNG thumbnails once at startup from the actual
 * 3D brick GLB models (player-colored horizontal top-down Road, Settlement, City + cards).
 */
export function generateGameThumbnails(assets, { piecesOnly = false, existing = null } = {}) {
  const result = {
    pieces: {}, // playerId -> { road, settlement, city }
    cards: existing?.cards ? { ...existing.cards } : {}, // holz, lehm, schaf, weizen, erz, ereigniskarte
    devCard: existing?.devCard || '',
  };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
  } catch {
    return result;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.38;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight('#ffffff', '#4e6f8c', 1.65);
  scene.add(hemi);
  const key = new THREE.DirectionalLight('#fff8eb', 1.9);
  key.position.set(8, 18, 12);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#d8eeff', 0.85);
  rim.position.set(-10, 10, -8);
  scene.add(rim);

  const holder = new THREE.Group();
  scene.add(holder);

  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  function snapPiece(mesh, { yaw = 0.62, dirVec = [0.75, 0.72, 1.05], cw = 160, ch = 160 } = {}) {
    holder.clear();
    mesh.rotation.set(0, yaw, 0);
    holder.add(mesh);
    mesh.updateMatrixWorld(true);
    box.setFromObject(mesh);
    box.getSize(size);
    box.getCenter(center);

    renderer.setSize(cw, ch, false);
    const cam = new THREE.PerspectiveCamera(28, cw / ch, 0.1, 100);
    const maxDim = Math.max(size.x, size.y, size.z, 0.5);
    const dist = (maxDim * 0.92) / Math.tan(THREE.MathUtils.degToRad(14));
    const dir = new THREE.Vector3(...dirVec).normalize();
    cam.position.copy(center).addScaledVector(dir, dist);
    cam.lookAt(center);
    renderer.render(scene, cam);
    return cropCanvasToAlpha(renderer.domElement, 4);
  }

  function snapCard(tmpl) {
    holder.clear();
    const m = assets.cloneCard(tmpl, false);
    holder.add(m);
    m.updateMatrixWorld(true);

    renderer.setSize(120, 160, false);
    const cam = new THREE.PerspectiveCamera(28, 3 / 4, 0.1, 100);
    const halfH = 4.25;
    const dist = halfH / Math.tan(THREE.MathUtils.degToRad(14));
    cam.position.set(0, dist + 0.2, 0.001);
    cam.lookAt(0, 0.2, 0);
    renderer.render(scene, cam);
    return cropCanvasToAlpha(renderer.domElement, 0);
  }

  try {
    const colorIds = Object.keys(assets.boardSlots?.playerColors || {});
    for (const pid of colorIds) {
      result.pieces[pid] = {
        // Horizontal-angled 1x3 plate seen 3/4 from above & front-side so studs and brick side show crisply in 3D
        road: assets.road
          ? snapPiece(assets.clonePlayerPiece(assets.road, pid, true), {
              yaw: Math.PI / 2 - 0.36,
              dirVec: [0.35, 1.38, 1.05],
              cw: 192,
              ch: 140,
            })
          : '',
        settlement: assets.settlements[0]
          ? snapPiece(assets.clonePlayerPiece(assets.settlements[0], pid, true), {
              yaw: -Math.PI / 2,
              dirVec: [0.68, 0.56, 1.18],
              cw: 176,
              ch: 176,
            })
          : '',
        city: assets.cities[0]
          ? snapPiece(assets.clonePlayerPiece(assets.cities[0], pid, true), {
              yaw: -Math.PI / 2,
              dirVec: [0.56, 0.50, 1.22],
              cw: 176,
              ch: 176,
            })
          : '',
      };
    }

    if (!piecesOnly) {
      // Match bottom hand cards lighting (_setupHandLights + main.js exposure) for natural bright brick colors
      renderer.toneMappingExposure = 0.95;
      hemi.color.set('#fffdf8');
      hemi.groundColor.set('#527d9e');
      hemi.intensity = 1.32;
      key.color.set('#fff6e5');
      key.intensity = 1.55;
      key.position.set(14, 24, 22);
      rim.color.set('#cce6ff');
      rim.intensity = 0.5;
      rim.position.set(-18, 12, -10);

      for (const keyName of ['holz', 'lehm', 'schaf', 'weizen', 'erz', 'ereigniskarte']) {
        const tmpl = assets.getResourceCardTemplate(keyName, false);
        if (tmpl) {
          result.cards[keyName] = snapCard(tmpl);
        }
      }
      result.devCard = result.cards.ereigniskarte || '';
    }
  } finally {
    holder.clear();
    renderer.dispose();
    const gl = renderer.getContext();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  return result;
}
