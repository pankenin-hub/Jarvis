// Design B – „Plasma“: eine fließende Energiekugel.
// Die Oberfläche wird im Shader (auf der Grafikkarte) mit 3D-Rauschen verformt
// und in Violett, Blau und Pink eingefärbt. `level` (0–1) lässt sie auf die Stimme reagieren.
import * as THREE from 'three';
import { NOISE_GLSL } from './noise.js';

export function createPlasmaOrb() {
  const group = new THREE.Group();

  const uniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uColorA: { value: new THREE.Color('#9b7bff') },
    uColorB: { value: new THREE.Color('#2fd4ff') },
    uColorC: { value: new THREE.Color('#ff4fd8') },
  };

  // Hauptkugel mit verformter Oberfläche
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1, 36), // fein genug für eine glatte Kugel, ein Siebtel der Rechenarbeit
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${NOISE_GLSL}
        uniform float uTime; uniform float uLevel;
        varying float vNoise; varying vec3 vNormal; varying vec3 vView;
        void main() {
          float t = uTime * 0.35;
          float n = snoise(normal * 1.6 + vec3(t, t * 0.7, -t * 0.5));
          float n2 = snoise(normal * 4.0 - vec3(t * 1.3));
          float amp = 0.10 + uLevel * 0.28;
          vNoise = n;
          vec3 pos = position + normal * (n * amp + n2 * 0.03 * (1.0 + uLevel * 2.0));
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA; uniform vec3 uColorB; uniform vec3 uColorC; uniform float uLevel;
        varying float vNoise; varying vec3 vNormal; varying vec3 vView;
        void main() {
          float fres = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.2);
          vec3 col = mix(uColorA, uColorB, smoothstep(-0.6, 0.6, vNoise));
          col = mix(col, uColorC, smoothstep(0.35, 0.9, vNoise));
          float a = 0.06 + fres * 0.75;
          gl_FragColor = vec4(col * (0.3 + fres * 1.1 + uLevel * 0.4), a);
        }`,
    })
  );
  group.add(core);

  // Heller Kern in der Mitte
  const glowTex = makeGlowTexture();
  const inner = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: '#d9ccff', opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  );
  inner.scale.setScalar(1.0);
  group.add(inner);

  // Weicher Halo außen
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: '#6a4dff', opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  );
  halo.scale.setScalar(4.2);
  group.add(halo);

  // Funken, die um die Kugel kreisen
  const count = 900;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = 1.35 + Math.random() * 0.9;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3);
    seed[i] = Math.random();
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  pGeo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const sparks = new THREE.Points(
    pGeo,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float seed; uniform float uTime; uniform float uLevel; varying float vA;
        void main() {
          vec3 p = position * (1.0 + uLevel * 0.25 * sin(uTime * 3.0 + seed * 20.0));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vA = 0.35 + 0.65 * abs(sin(uTime * (0.6 + seed) + seed * 40.0));
          gl_PointSize = (2.0 + seed * 3.0) * (6.0 / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorB; uniform vec3 uColorC; varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(mix(uColorB, uColorC, vA), (0.5 - d) * 2.0 * vA);
        }`,
    })
  );
  // Funken auf Erics Wunsch ausgeblendet (2026-12-19); zum Wiedereinschalten diese Zeile aktivieren:
  // group.add(sparks);

  return {
    object: group,
    bloom: { strength: 0.75, radius: 0.6, threshold: 0.15 },
    update(t, level) {
      uniforms.uTime.value = t;
      uniforms.uLevel.value = level;
      core.rotation.y = t * 0.08;
      sparks.rotation.y = t * 0.05;
      sparks.rotation.x = Math.sin(t * 0.1) * 0.2;
      const breathe = 1 + Math.sin(t * 1.6) * 0.03 + level * 0.15;
      inner.scale.setScalar(1.0 * breathe);
      halo.material.opacity = 0.25 + level * 0.3 + Math.sin(t * 0.8) * 0.04;
    },
    dispose() {
      group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      glowTex.dispose();
    },
  };
}

export function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
