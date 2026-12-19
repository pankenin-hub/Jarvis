// 3D-Szene in der Bildschirmmitte: Renderer (WebGL auf der Grafikkarte),
// Kamera, Bloom-Leuchteffekt und die austauschbare Kugel des aktuellen Designs.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createPlasmaOrb } from './orbs/plasma.js';
import { createGlobeOrb } from './orbs/globe.js';

const ORBS = { plasma: createPlasmaOrb, holo: createGlobeOrb };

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

  let orb = null;
  let level = 0; // geglättete Lautstärke 0–1
  let target = 0;
  const start = performance.now();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function setTheme(name) {
    if (orb) {
      scene.remove(orb.object);
      orb.dispose();
    }
    orb = (ORBS[name] || ORBS.plasma)();
    scene.add(orb.object);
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
    setLevel(v) {
      target = Math.max(0, Math.min(1, v));
    },
    info: () => renderer.getContext().getParameter(renderer.getContext().VERSION),
  };
}
