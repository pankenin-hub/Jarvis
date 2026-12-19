// 3D-Szene in der Bildschirmmitte: Renderer (WebGL auf der Grafikkarte),
// Kamera, Bloom-Leuchteffekt und die austauschbare Kugel des aktuellen Designs.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createPlasmaOrb } from './orbs/plasma.js';
import { createGlobeOrb } from './orbs/globe.js';
import { createDepthKit } from './orbs/depth.js';

const ORBS = { plasma: createPlasmaOrb, holo: createGlobeOrb };
// Farben der Glashülle je Design
const DEPTH = { plasma: { rim: '#9b7bff', tint: '#2fd4ff' }, holo: { rim: '#ffb347', tint: '#ffd27a' } };

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 9.5);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 1, 0.6, 0.1);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Oranger Schein um die Kugel, solange das Mikrofon zuhört (Leertaste)
  const listenGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: makeGlow(), color: '#ff7a00', opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  );
  listenGlow.scale.setScalar(5.2);
  listenGlow.renderOrder = -1;
  scene.add(listenGlow);
  let listen = 0;
  let listenTarget = 0;

  let orb = null;
  let depth = null; // Glashülle, Ringe, Bodenschein
  let level = 0; // geglättete Lautstärke 0–1
  let target = 0;
  const start = performance.now();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function setTheme(name) {
    if (orb) {
      orb.object.parent && orb.object.parent.remove(orb.object);
      orb.dispose();
    }
    orb = (ORBS[name] || ORBS.plasma)();
    if (depth) {
      scene.remove(depth.object);
      depth.dispose();
    }
    depth = createDepthKit(DEPTH[name] || DEPTH.plasma);
    // Kugel in die schwebende Gruppe hängen, damit beide gemeinsam schweben
    depth.object.add(orb.object);
    scene.add(depth.object);
    Object.assign(bloom, orb.bloom);
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  let pointerX = 0;
  let pointerY = 0;
  window.addEventListener('pointermove', (e) => {
    pointerX = e.clientX / window.innerWidth - 0.5;
    pointerY = e.clientY / window.innerHeight - 0.5;
  });

  function frame() {
    const speed = reduceMotion.matches ? 0.15 : 1;
    const t = ((performance.now() - start) / 1000) * speed;
    level += (target - level) * 0.15;
    if (orb) orb.update(t, level);
    if (depth) depth.update(t, level);
    listen += (listenTarget - listen) * 0.12;
    listenGlow.material.opacity = listen * (0.75 + Math.sin(t * 4) * 0.12 + level * 0.25);
    listenGlow.scale.setScalar(5.2 + listen * (0.2 + level * 0.6));
    listenGlow.visible = listen > 0.01;
    // Kamera folgt ganz leicht der Maus, das gibt Tiefe
    camera.position.x += (pointerX * 0.6 - camera.position.x) * 0.03;
    camera.position.y += (-pointerY * 0.4 - camera.position.y) * 0.03;
    camera.lookAt(0, -0.45, 0); // Kugel etwas über der Mitte, Platz für die Sprachwelle
    composer.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setTheme,
    setListening(on) {
      listenTarget = on ? 1 : 0;
    },
    setLevel(v) {
      target = Math.max(0, Math.min(1, v));
    },
    info: () => renderer.getContext().getParameter(renderer.getContext().VERSION),
  };
}

function makeGlow() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  // Ring-förmig: innen frei, damit die Kugel sichtbar bleibt, außen weich auslaufend
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.05)');
  grd.addColorStop(0.42, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  grd.addColorStop(0.8, 'rgba(255,255,255,0.08)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
