import * as THREE from 'three';

function createSunGlowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 254, 242, 1.0)');
  g.addColorStop(0.11, 'rgba(255, 247, 205, 0.98)');
  g.addColorStop(0.24, 'rgba(255, 224, 145, 0.62)');
  g.addColorStop(0.55, 'rgba(255, 210, 120, 0.18)');
  g.addColorStop(1.0, 'rgba(255, 210, 120, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createIslandEnvironment(scene, sunPosition, onAssetLoad = null) {
  const envGroup = new THREE.Group();
  const texLoader = new THREE.TextureLoader();

  // Far atmospheric fog well beyond the playable sea so zoomed-out ocean never washes out white
  scene.background = new THREE.Color('#9bc9e4');
  scene.fog = new THREE.Fog('#73a8c9', 235, 345);

  const sunDir = sunPosition.clone().normalize();

  // 1. Upper Hemisphere Sky Dome (pure painterly island sky & clouds, seamless 360°)
  const skyTex = texLoader.load('./assets/env/sky_dome.jpg', () => onAssetLoad?.());
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.wrapT = THREE.ClampToEdgeWrapping;

  const domeGeo = new THREE.SphereGeometry(245, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.515);
  const domeMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.rotation.y = Math.PI * 0.28;
  envGroup.add(dome);

  // 2. Distinct glowing Sun placed along exact light source vector
  const sunSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createSunGlowTexture(),
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.NormalBlending,
    })
  );
  sunSprite.position.copy(sunDir).multiplyScalar(232);
  sunSprite.scale.set(44, 44, 1);
  envGroup.add(sunSprite);

  // 3. Non-repeating Stochastic Ocean Floor (calm sea texture, immediate deep ocean fallback color)
  const oceanGeo = new THREE.CircleGeometry(245, 72);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.MeshStandardMaterial({
    color: '#124669',
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.08,
  });
  texLoader.load('./assets/env/ocean_water.jpg', (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    oceanMat.color.set('#ffffff');
    oceanMat.map = tex;
    oceanMat.needsUpdate = true;
    onAssetLoad?.();
  });

  const oceanUniforms = {
    uOceanSimple: { value: 0.0 },
  };

  oceanMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOceanSimple = oceanUniforms.uOceanSimple;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vOceanWorldPos;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vOceanWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uOceanSimple;
         varying vec3 vOceanWorldPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
           vec2 wp = vOceanWorldPos.xz;
           vec3 seaCol;
           if (uOceanSimple > 0.5) {
             seaCol = texture2D(map, wp * 0.032).rgb;
           } else {
             vec2 uvA = wp * 0.042;
             vec2 uvB = mat2(0.7986, -0.6018, 0.6018, 0.7986) * (wp * 0.029) + vec2(17.3, 9.1);
             vec2 uvC = mat2(0.6018, 0.7986, -0.7986, 0.6018) * (wp * 0.019) + vec2(4.7, 31.4);
             float n1 = 0.5 + 0.5 * sin(wp.x * 0.045 + cos(wp.y * 0.038) * 1.6);
             float n2 = 0.5 + 0.5 * cos(wp.y * 0.033 - sin(wp.x * 0.041) * 1.4);
             vec3 cA = texture2D(map, uvA).rgb;
             vec3 cB = texture2D(map, uvB).rgb;
             vec3 cC = texture2D(map, uvC).rgb;
             seaCol = mix(mix(cA, cB, n1), cC, n2 * 0.42);
           }
           // Keep rich deep ocean texture intact across visible water; soften only right at dome boundary
           float distR = length(wp);
           float mistF = smoothstep(195.0, 244.0, distR);
           vec3 horizonCol = vec3(0.08, 0.22, 0.34);
           diffuseColor.rgb *= mix(seaCol, horizonCol, mistF * 0.48);
         #endif`
      );
  };

  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.position.y = 0.08;
  ocean.receiveShadow = true;
  envGroup.add(ocean);

  // 4. Distant, small-scale horizon islands placed gently around the 360° sea
  const islandTextures = [0, 1, 2].map((i) => {
    const t = texLoader.load(`./assets/env/island_${i}.png`, () => onAssetLoad?.());
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });

  const islandPlacements = [
    { texIdx: 0, angleDeg: -128, dist: 224, arcDeg: 17, height: 6.4, flip: false },
    { texIdx: 1, angleDeg: -72,  dist: 228, arcDeg: 15, height: 7.4, flip: false },
    { texIdx: 2, angleDeg: -18,  dist: 222, arcDeg: 16, height: 6.2, flip: false },
    { texIdx: 0, angleDeg: 52,   dist: 226, arcDeg: 15, height: 5.8, flip: true },
    { texIdx: 1, angleDeg: 122,  dist: 224, arcDeg: 14, height: 6.8, flip: true },
    { texIdx: 2, angleDeg: 184,  dist: 227, arcDeg: 15, height: 5.9, flip: true },
  ];

  for (const cfg of islandPlacements) {
    const arcRad = THREE.MathUtils.degToRad(cfg.arcDeg);
    const geo = new THREE.CylinderGeometry(
      cfg.dist,
      cfg.dist,
      cfg.height,
      16,
      1,
      true,
      -arcRad / 2,
      arcRad
    );
    const baseTex = islandTextures[cfg.texIdx];
    const tex = cfg.flip ? baseTex.clone() : baseTex;
    if (cfg.flip) {
      tex.needsUpdate = true;
      tex.repeat.x = -1;
      tex.offset.x = 1;
    }
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      side: THREE.BackSide,
      color: '#e8f2f8',
      opacity: 0.9,
      fog: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = cfg.height * 0.44;
    mesh.rotation.y = THREE.MathUtils.degToRad(cfg.angleDeg);
    mesh.renderOrder = 1;
    envGroup.add(mesh);
  }

  scene.add(envGroup);

  return {
    update() {
      // Static calm water as requested
    },
    setOceanSimple(simple) {
      oceanUniforms.uOceanSimple.value = simple ? 1.0 : 0.0;
    },
  };
}
