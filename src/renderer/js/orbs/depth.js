// Räumlichkeit für beide Kugeln: gläserne Hülle mit Lichtkante und Glanzpunkt,
// zwei schräge Umlaufringe (vorne/hinten sichtbar) und ein Lichtschein „auf dem Boden“.
// Zusammen mit der leicht mitgehenden Kamera wirkt die Kugel wie ein Objekt im Raum.
import * as THREE from 'three';
import { makeGlowTexture } from './plasma.js';

export function createDepthKit({ rim = '#9b7bff', tint = '#2fd4ff', radius = 1.38 } = {}) {
  const group = new THREE.Group();
  const uniforms = {
    uRim: { value: new THREE.Color(rim) },
    uTint: { value: new THREE.Color(tint) },
    uLevel: { value: 0 },
    uLight: { value: new THREE.Vector3(-0.55, 0.7, 0.6).normalize() },
  };

  const shellVert = /* glsl */ `
    varying vec3 vN; varying vec3 vV;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vN = normalize(normalMatrix * normal);
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`;

  // Vorderseite: Fresnel-Lichtkante + Glanzpunkt oben links + zarte Tönung
  const front = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 96, 64),
    new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false,
      vertexShader: shellVert,
      fragmentShader: /* glsl */ `
        uniform vec3 uRim; uniform vec3 uTint; uniform float uLevel; uniform vec3 uLight;
        varying vec3 vN; varying vec3 vV;
        void main() {
          float ndv = max(dot(vN, vV), 0.0);
          float fres = pow(1.0 - ndv, 3.0);
          vec3 h = normalize(uLight + vV);
          float spec = pow(max(dot(vN, h), 0.0), 220.0);
          float spec2 = pow(max(dot(vN, h), 0.0), 16.0) * 0.05; // weicher Glanz
          vec3 col = mix(uTint, uRim, fres) * (0.55 + uLevel * 0.5) * fres * 1.4 + vec3(1.0) * (spec * 0.55 + spec2);
          float a = clamp(fres * 0.5 + spec * 0.6 + spec2 + 0.01, 0.0, 1.0);
          gl_FragColor = vec4(col, a);
        }`,
    })
  );
  front.renderOrder = 2;
  group.add(front);

  // Rückseite: schwache Innenspiegelung, gibt dem Glas Dicke
  const back = new THREE.Mesh(
    front.geometry,
    new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
      vertexShader: shellVert,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint; varying vec3 vN; varying vec3 vV;
        void main() {
          float fres = pow(1.0 - abs(dot(vN, vV)), 2.0);
          gl_FragColor = vec4(uTint * fres * 0.18, 1.0);
        }`,
    })
  );
  back.renderOrder = -2;
  group.add(back);

  // Zwei schräge Ringe, die um die Kugel laufen (vorne heller als hinten → Tiefe)
  const ringMat = (color, opacity) =>
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.32, 0.006, 8, 220), ringMat(rim, 0.55));
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.55, 0.004, 8, 220), ringMat(tint, 0.35));
  ring1.rotation.set(1.25, 0.35, 0);
  ring2.rotation.set(1.05, -0.55, 0.2);
  // Kleine Lichtpunkte auf den Ringen
  const glowTex = makeGlowTexture();
  const bead = (color, scale) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.scale.setScalar(scale);
    return s;
  };
  const b1 = bead(rim, 0.22);
  const b2 = bead(tint, 0.16);
  ring1.add(b1);
  ring2.add(b2);
  group.add(ring1, ring2);

  // Lichtschein unter der Kugel, als würde sie über einer Fläche schweben
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: glowTex, color: rim, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -radius - 0.75;
  floor.scale.set(4.2, 4.2, 1);
  group.add(floor);

  return {
    object: group,
    update(t, level) {
      uniforms.uLevel.value = level;
      const a1 = t * 0.45;
      const a2 = -t * 0.3 + 2.0;
      b1.position.set(Math.cos(a1) * radius * 1.32, Math.sin(a1) * radius * 1.32, 0);
      b2.position.set(Math.cos(a2) * radius * 1.55, Math.sin(a2) * radius * 1.55, 0);
      ring1.rotation.z = t * 0.05;
      ring2.rotation.z = -t * 0.035;
      // leichtes Schweben der ganzen Kugel, der Bodenschein antwortet darauf
      const hover = Math.sin(t * 0.9) * 0.06;
      group.position.y = hover;
      floor.position.y = -radius - 0.75 - hover;
      floor.material.opacity = 0.3 + level * 0.25 - hover * 0.8;
      const s = 4.2 * (1 - hover * 0.6);
      floor.scale.set(s, s, 1);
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
