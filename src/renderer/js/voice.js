// Mikrofon: misst den Pegel (für Kugel und Welle) und schneidet gesprochene Sätze heraus.
// Ein Satz endet, wenn du kurz still bist. Dann wird er als 16-kHz-Audio weitergereicht.
const SAMPLE_RATE = 16000;
const SILENCE_MS = 700; // so lange Stille beendet einen Satz (kürzer = schneller, aber Sprechpausen schneiden eher ab)
const MIN_SPEECH_MS = 400; // kürzere Geräusche werden ignoriert
const MAX_SPEECH_MS = 15000; // längstens 15 Sekunden am Stück
const PRE_ROLL_MS = 300; // etwas Audio vor dem Sprechbeginn mitnehmen

export function createMicMeter(onLevel, onUtterance, onSpeaking = () => {}) {
  let ctx = null;
  let stream = null;
  let raf = 0;
  let finish = () => {};
  let muted = false; // während Jarvis spricht: Mikrofon-Audio verwerfen
  let muteUntil = 0; // Nachhall-Pause nach dem Sprechen
  let drop = () => {};
  // Aufnahme-Modus: alles mitschneiden, bis takeRecording() gerufen wird (Satzende per Leertaste)
  let recording = null;

  async function start() {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
    });
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    const src = ctx.createMediaStreamSource(stream);

    // Pegel und Frequenzen für die Animation
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    const bands = new Uint8Array(analyser.frequencyBinCount);
    const loop = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / buf.length);
      analyser.getByteFrequencyData(bands);
      onLevel(Math.min(1, rms * 6), bands);
      raf = requestAnimationFrame(loop);
    };
    loop();

    // Rohdaten für die Spracherkennung
    await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
    const node = new AudioWorkletNode(ctx, 'pcm-capture');
    src.connect(node);

    let noiseFloor = 0.01;
    let speaking = false;
    let chunks = [];
    let speechMs = 0;
    let silenceMs = 0;
    let peak = 0;
    const preRoll = [];
    let preRollMs = 0;

    finish = () => {
      if (!speaking) return;
      speaking = false;
      onSpeaking(false);
      if (speechMs - silenceMs >= MIN_SPEECH_MS) {
        const total = chunks.reduce((a, c) => a + c.length, 0);
        const audio = new Float32Array(total);
        let off = 0;
        for (const c of chunks) { audio.set(c, off); off += c.length; }
        onUtterance(audio);
      }
      chunks = [];
    };

    // Alles bisher Aufgenommene verwerfen (z. B. weil Jarvis gerade selbst spricht)
    drop = () => {
      if (speaking) {
        speaking = false;
        onSpeaking(false);
      }
      chunks = [];
      preRoll.length = 0;
      preRollMs = 0;
    };

    node.port.onmessage = (e) => {
      const frame = e.data;
      if (muted || performance.now() < muteUntil) return drop();
      if (recording) {
        recording.push(frame);
        return;
      }
      const ms = (frame.length / SAMPLE_RATE) * 1000;
      let s = 0;
      for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
      const rms = Math.sqrt(s / frame.length);

      if (!speaking) {
        // Grundrauschen mitlernen (schnell nach unten, langsam nach oben)
        noiseFloor = rms < noiseFloor ? noiseFloor * 0.9 + rms * 0.1 : noiseFloor * 0.995 + rms * 0.005;
        preRoll.push(frame);
        preRollMs += ms;
        while (preRollMs > PRE_ROLL_MS && preRoll.length) preRollMs -= (preRoll.shift().length / SAMPLE_RATE) * 1000;
        if (rms > Math.max(0.02, noiseFloor * 3)) {
          speaking = true;
          chunks = preRoll.splice(0);
          preRollMs = 0;
          speechMs = 0;
          silenceMs = 0;
          peak = rms;
          onSpeaking(true);
        }
        return;
      }

      chunks.push(frame);
      speechMs += ms;
      peak = Math.max(peak, rms);
      // „Still“ heißt: deutlich leiser als beim Sprechen, auch wenn im Hintergrund etwas rauscht
      const quiet = rms < Math.max(0.012, noiseFloor * 2, peak * 0.18);
      silenceMs = quiet ? silenceMs + ms : 0;
      if (silenceMs >= SILENCE_MS || speechMs >= MAX_SPEECH_MS) finish();
    };
  }

  function stop() {
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    stream = ctx = null;
    onLevel(0, null);
  }

  // Satz sofort beenden (z. B. per Leertaste), ohne auf die Pause zu warten
  // Während Jarvis spricht, hört er nicht zu (sonst hört er sich selbst über die Lautsprecher).
  // Nach dem Sprechen noch kurz warten, bis der Nachhall im Raum verklungen ist.
  function mute(on, holdMs = 900) {
    muted = on;
    if (on) drop();
    else muteUntil = performance.now() + holdMs;
  }

  // Aufnahme starten (z. B. nach „Jarvis“) – läuft, bis takeRecording() sie beendet
  function record() {
    drop();
    recording = [];
  }
  function takeRecording() {
    const chunks = recording || [];
    recording = null;
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const audio = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { audio.set(c, off); off += c.length; }
    return audio;
  }

  return { start, stop, mute, record, takeRecording, get recording() { return !!recording; }, finishNow: () => finish(), get active() { return !!stream; } };
}
