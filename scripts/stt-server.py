#!/usr/bin/env python3
"""Spracherkennung für Jarvis mit faster-whisper (auf der Grafikkarte, sonst Prozessor).

Läuft dauerhaft im Hintergrund, von src/main/stt.js gestartet.
Eingabe (stdin), je Anfrage: 4 Byte Länge (little endian) + JSON-Kopf, dann 4 Byte Länge + Audio
  (Float32, Mono, 16 kHz). JSON-Kopf: {"prompt": "...", "hotwords": "..."} (beides optional).
Ausgabe (stdout), je Zeile JSON: zuerst {"ready": true, ...}, dann je Anfrage {"text": "...", "ms": 123}.
"""
import json
import os
import struct
import sys
import time


def cuda_lib_dirs():
    dirs = []
    try:
        import nvidia.cublas.lib, nvidia.cudnn.lib  # pip-Pakete nvidia-cublas-cu12 / nvidia-cudnn-cu12
        for mod in (nvidia.cublas.lib, nvidia.cudnn.lib):
            # Namespace-Pakete: kein __file__, aber __path__
            paths = list(getattr(mod, "__path__", []) or [])
            if paths:
                dirs.append(paths[0])
            elif getattr(mod, "__file__", None):
                dirs.append(os.path.dirname(mod.__file__))
    except Exception:
        pass
    return dirs


# Die CUDA-Bibliotheken aus der venv müssen beim Programmstart bekannt sein: einmal mit gesetztem
# LD_LIBRARY_PATH neu starten.
if not os.environ.get("JARVIS_STT_LD"):
    dirs = cuda_lib_dirs()
    if dirs:
        env = dict(os.environ, JARVIS_STT_LD="1",
                   LD_LIBRARY_PATH=":".join(dirs + [os.environ.get("LD_LIBRARY_PATH", "")]).strip(":"))
        os.execve(sys.executable, [sys.executable] + sys.argv, env)

import numpy as np  # noqa: E402
from faster_whisper import WhisperModel  # noqa: E402

out = sys.stdout
log = sys.stderr


def say(obj):
    out.write(json.dumps(obj, ensure_ascii=False) + "\n")
    out.flush()


def read_exact(n):
    buf = b""
    while len(buf) < n:
        chunk = sys.stdin.buffer.read(n - len(buf))
        if not chunk:
            raise EOFError
        buf += chunk
    return buf


def read_frame():
    (n,) = struct.unpack("<I", read_exact(4))
    return read_exact(n)


def load(model_name, device, compute):
    t = time.time()
    m = WhisperModel(model_name, device=device, compute_type=compute,
                     download_root=os.environ.get("JARVIS_STT_MODELS") or None)
    # Aufwärmen, damit die erste echte Erkennung nicht langsam ist
    list(m.transcribe(np.zeros(16000, dtype=np.float32), language="de", beam_size=1)[0])
    return m, round((time.time() - t) * 1000)


def collapse_repeats(text):
    """Wiederholungen wie „Aho, Aho, Aho“ oder „Wärmeleitung, …, Wärmeleitung“ auf einmal kürzen."""
    words = text.split()
    out = []
    for w in words:
        key = w.strip(",.!?;:").lower()
        if len(out) >= 1 and out[-1].strip(",.!?;:").lower() == key:
            continue
        out.append(w)
    # Ganze Phrasen (bis 4 Wörter), die sich direkt wiederholen, nur einmal behalten
    for n in (4, 3, 2):
        i = 0
        while i + 2 * n <= len(out):
            a = [x.strip(",.!?;:").lower() for x in out[i:i + n]]
            b = [x.strip(",.!?;:").lower() for x in out[i + n:i + 2 * n]]
            if a == b:
                del out[i + n:i + 2 * n]
            else:
                i += 1
    return " ".join(out)


def main():
    model_name = os.environ.get("JARVIS_STT_MODEL", "large-v3-turbo")
    want = os.environ.get("JARVIS_STT_DEVICE", "auto")
    language = os.environ.get("JARVIS_STT_LANG", "de")
    model = None
    tried = []
    # GTX 1070 (Pascal) kann kein float16, aber int8 → auf der Grafikkarte int8
    # Auf der CPU ist das große Modell viel zu langsam (7–9 s pro Satz): ohne Grafikkarte lieber
    # ready:false melden, dann nimmt Jarvis das kleine eingebaute Modell. CPU nur, wenn ausdrücklich gewünscht.
    plans = [("cuda", "int8")] if want == "auto" else [(want, "int8")]
    for device, compute in plans:
        try:
            model, ms = load(model_name, device, compute)
            say({"ready": True, "device": device, "compute": compute, "model": model_name, "load_ms": ms})
            break
        except Exception as e:  # z. B. keine passende CUDA-Bibliothek
            tried.append(f"{device}: {e}")
            print(f"[stt-server] {device} geht nicht: {e}", file=log, flush=True)
    if model is None:
        say({"ready": False, "error": " | ".join(tried)[:500]})
        return

    while True:
        try:
            head = json.loads(read_frame() or b"{}")
            audio = np.frombuffer(read_frame(), dtype=np.float32)
        except EOFError:
            return
        t = time.time()
        try:
            segments, _ = model.transcribe(
                audio,
                language=language,
                beam_size=int(head.get("beam", 5)),
                vad_filter=True,
                condition_on_previous_text=False,
                initial_prompt=head.get("prompt") or None,
                hotwords=head.get("hotwords") or None,
                temperature=[0.0, 0.2, 0.4],
                compression_ratio_threshold=2.4,
                log_prob_threshold=-1.0,
                no_speech_threshold=0.6,
            )
            # Unsichere Stücke (eher Geräusch als Sprache) verwerfen
            kept = [s.text.strip() for s in segments if not (s.no_speech_prob > 0.6 and s.avg_logprob < -1.0)]
            text = collapse_repeats(" ".join(kept).strip())
            say({"text": text, "ms": round((time.time() - t) * 1000)})
        except Exception as e:
            say({"error": str(e)[:300]})


if __name__ == "__main__":
    main()
