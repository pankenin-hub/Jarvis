#!/usr/bin/env python3
"""Microsoft-Onlinestimme (edge-tts) als mp3 ausgeben – Stück für Stück, sobald es ankommt.

Aufruf: edge-stream.py STIMME RATE PITCH TEXT [AUSGABEDATEI]
Ohne Ausgabedatei geht das mp3 auf stdout (zum direkten Abspielen mit ffplay).
"""
import asyncio
import sys

import edge_tts


async def main():
    voice, rate, pitch, text = sys.argv[1:5]
    out = open(sys.argv[5], "wb") if len(sys.argv) > 5 else sys.stdout.buffer
    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            out.write(chunk["data"])
            out.flush()
    out.close()


asyncio.run(main())
