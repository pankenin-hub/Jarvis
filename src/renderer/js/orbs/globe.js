// Design C – „Holo-Globus“: ein rotierender Drahtgitter-Globus in Gold/Orange
// mit Datenpunkten, Abtastring und leuchtendem Kern. `level` (0–1) = Stimme.
import * as THREE from 'three';
import { makeGlowTexture } from './plasma.js';

const AMBER = new THREE.Color('#ffb347');
const GOLD = new THREE.Color('#ffd27a');

function circle(radius, segments = 128) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

export function createGlobeOrb() {
  const group = new THREE.Group();
  const globe = new THREE.Group();
  group.add(globe);
  group.rotation.x = 0.32;

  const lineMat = new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
  const faintMat = lineMat.clone();
  faintMat.opacity = 0.18;

  // Längengrade
  for (let i = 0; i < 12; i++) {
    const m = new THREE.LineLoop(circle(1), lineMat);
    m.rotation.z = Math.PI / 2;
    m.rotation.y = (i / 12) * Math.PI;
    globe.add(m);
  }
  // Breitengrade
  for (let i = 1; i < 8; i++) {
    const lat = (i / 8) * Math.PI - Math.PI / 2;
    const ring = new THREE.LineLoop(circle(Math.cos(lat)), faintMat);
    ring.position.y = Math.sin(lat);
    globe.add(ring);
  }

  // Datenpunkte gleichmäßig auf der Kugel (Fibonacci-Verteilung)
  const n = 700;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = i * 2.399963;
    pos.set([Math.cos(th) * r * 1.005, y * 1.005, Math.sin(th) * r * 1.005], i * 3);
    seed[i] = Math.random();
  }
  const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 }, uScan: { value: 0 } };
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dGeo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dots = new THREE.Points(
    dGeo,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float seed; uniform float uTime; uniform float uScan; uniform float uLevel; varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float scan = smoothstep(0.12, 0.0, abs(position.y - uScan));
          float tw = step(0.92, fract(seed * 13.0 + uTime * 0.15));
          vA = 0.25 + scan * 1.2 + tw * 0.8 + uLevel * 0.5;
          gl_PointSize = (2.0 + scan * 3.0 + tw * 2.0) * (6.0 / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vec3(1.0, 0.78, 0.45) * vA, (0.5 - d) * 2.0 * min(vA, 1.0));
        }`,
    })
  );
  globe.add(dots);

  // Abtastring, der auf und ab wandert
  const scanRing = new THREE.LineLoop(circle(1), new THREE.LineBasicMaterial({ color: GOLD, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending }));
  group.add(scanRing);

  // Äußere Ringe (drehen gegenläufig, nicht mitgeneigt)
  const outer = new THREE.Group();
  const ringA = new THREE.LineLoop(circle(1.45, 256), new THREE.LineDashedMaterial({ color: AMBER, dashSize: 0.03, gapSize: 0.05, transparent: true, opacity: 0.6 }));
  ringA.computeLineDistances();
  ringA.rotation.x = Math.PI / 2;
  const ringB = new THREE.LineLoop(circle(1.6, 256), new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.18 }));
  ringB.rotation.x = Math.PI / 2;
  // Bogenstück, das um die Kugel läuft
  const arcPts = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 0.6;
    arcPts.push(new THREE.Vector3(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0));
  }
  const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arcPts), new THREE.LineBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending }));
  outer.add(ringA, ringB, arc);
  const root = new THREE.Group();
  root.add(group, outer);

  // Kern
  const glowTex = makeGlowTexture();
  const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffc46b', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  core.scale.setScalar(0.6);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ff8a1f', opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.setScalar(3.2);
  root.add(core, halo);

  return {
    object: root,
    bloom: { strength: 0.65, radius: 0.45, threshold: 0.1 },
    update(t, level) {
      uniforms.uTime.value = t;
      uniforms.uLevel.value = level;
      globe.rotation.y = t * (0.22 + level * 0.6);
      const scanY = Math.sin(t * 0.7);
      uniforms.uScan.value = scanY;
      scanRing.position.y = scanY;
      scanRing.scale.setScalar(Math.sqrt(Math.max(0.0001, 1 - scanY * scanY)) * 1.01);
      ringA.rotation.z = -t * 0.15;
      arc.rotation.z = t * 0.9;
      const pulse = 0.6 + Math.sin(t * 3.2) * 0.05 + level * 0.4;
      core.scale.setScalar(pulse);
      halo.material.opacity = 0.14 + level * 0.25;
    },
    dispose() {
      root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      glowTex.dispose();
    },
  };
}
