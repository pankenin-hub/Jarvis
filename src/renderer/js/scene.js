// Szene in der Bildschirmmitte: Renderer (WebGL auf der Grafikkarte), Kamera, Bloom-Leuchteffekt
// und die austauschbare Kugel des aktuellen Designs. 2D-Designs (Dendrit) zeichnen ohne WebGL.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createPlasmaOrb } from './orbs/plasma.js';
import { createGlobeOrb } from './orbs/globe.js';
import { createDendrit } from './orbs/dendrit.js';

// Designs, die ganz ohne WebGL auskommen (eigene 2D-Zeichenfläche, Grafikkarte bleibt fast frei)
const FLAT = { dendrit: createDendrit };

const ORBS = { plasma: createPlasmaOrb, holo: createGlobeOrb };

// Stürzt der Grafikteil ab (z. B. „Context lost“ beim Videoabspielen im Browser), wird die
// Kugel auf einer frischen Zeichenfläche neu aufgebaut. Der Rest von Jarvis läuft einfach weiter.
export function createScene(canvas) {
  let state = { theme: 'plasma', listening: false, level: 0 };
  let inner = null;
  let rebuildTimer = null;
  const rebuild = (quiet) => {
    clearTimeout(rebuildTimer);
    rebuildTimer = null;
    inner.stop();
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh);
    canvas = fresh;
    start();
    if (!quiet) console.warn('[Jarvis] Grafik neu aufgebaut');
  };
  function start() {
    // 2D-Design: eigene Zeichenfläche (eine WebGL-Fläche kann nicht mehr auf 2D umgestellt werden)
    if (FLAT[state.theme]) {
      inner = FLAT[state.theme](canvas);
      inner.setListening(state.listening);
      inner.flat = state.theme;
      return;
    }
    inner = buildScene(canvas);
    inner.setTheme(state.theme);
    inner.setListening(state.listening);
    const own = canvas;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (own !== canvas) return; // alte Fläche, absichtlich freigegeben (Designwechsel)
      console.warn('[Jarvis] Grafik-Kontext verloren, baue neu auf …');
      if (!rebuildTimer) rebuildTimer = setTimeout(rebuild, 1500);
    });
    canvas.addEventListener('webglcontextrestored', () => { if (own === canvas && rebuildTimer) rebuild(); });
  }
  start();
  return {
    setTheme(name) {
      const wasFlat = inner.flat || null;
      state.theme = name;
      const nowFlat = FLAT[name] ? name : null;
      // Wechsel zwischen 2D und 3D (oder zwischen zwei 2D-Designs): Zeichenfläche neu aufbauen,
      // dabei gibt die 3D-Szene ihren Grafikspeicher frei
      if (wasFlat !== nowFlat) rebuild(true);
      else if (!nowFlat) inner.setTheme(name);
    },
    setListening(on) { state.listening = on; inner.setListening(on); },
    setLevel(v) { inner.setLevel(v); },
    info: () => inner.info(),
  };
}

function buildScene(canvas) {
  let alive = true;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  // Sparsam rechnen, damit der Laptop kühl bleibt: volle Pixelzahl reicht (kein 2×),
  // Leuchteffekt in halber Auflösung, höchstens 30 Bilder pro Sekunde.
  renderer.setPixelRatio(1);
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
    bloom.setSize(Math.round(w / 2), Math.round(h / 2)); // Leuchteffekt in halber Auflösung
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let pointerX = 0;
  let pointerY = 0;
  const onPointer = (e) => {
    pointerX = e.clientX / window.innerWidth - 0.5;
    pointerY = e.clientY / window.innerHeight - 0.5;
  };
  window.addEventListener('pointermove', onPointer);

  const FRAME_MS = 1000 / 30;
  let lastFrame = 0;
  function frame(now) {
    if (!alive) return;
    requestAnimationFrame(frame);
    if (now - lastFrame < FRAME_MS - 2) return; // Bild auslassen
    lastFrame = now;
    const speed = reduceMotion.matches ? 0.15 : 1;
    const t = ((performance.now() - start) / 1000) * speed;
    level += (target - level) * 0.15;
    if (orb) orb.update(t, level);
    listen += (listenTarget - listen) * 0.12;
    listenGlow.material.opacity = listen * (0.75 + Math.sin(t * 4) * 0.12 + level * 0.25);
    listenGlow.scale.setScalar(5.2 + listen * (0.2 + level * 0.6));
    listenGlow.visible = listen > 0.01;
    // Kamera folgt ganz leicht der Maus, das gibt Tiefe
    camera.position.x += (pointerX * 0.6 - camera.position.x) * 0.03;
    camera.position.y += (-pointerY * 0.4 - camera.position.y) * 0.03;
    camera.lookAt(0, -0.45, 0); // Kugel etwas über der Mitte, Platz für die Sprachwelle
    composer.render();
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
    stop() {
      alive = false;
      ro.disconnect();
      window.removeEventListener('pointermove', onPointer);
      try { orb && orb.dispose(); composer.dispose(); renderer.dispose(); renderer.forceContextLoss(); } catch {}
    },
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
