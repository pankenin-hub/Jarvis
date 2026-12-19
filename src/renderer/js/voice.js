// Mikrofon-Pegel: lässt Kugel und Sprachwelle auf deine Stimme reagieren.
// (Die eigentliche Spracherkennung kommt im nächsten Schritt dazu.)
export function createMicMeter(onLevel) {
  let ctx = null;
  let stream = null;
  let raf = 0;

  async function start() {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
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
  }

  function stop() {
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    stream = ctx = null;
    onLevel(0, null);
  }

  return { start, stop, get active() { return !!stream; } };
}
