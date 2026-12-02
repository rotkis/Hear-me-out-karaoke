"use client";

import { useEffect, useState } from "react";

/** Indica se há voz no stream (nível de áudio acima de um limiar). */
export function useSpeaking(stream?: MediaStream, enabled = true): boolean {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!stream || !enabled || stream.getAudioTracks().length === 0) {
      setSpeaking(false);
      return;
    }
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let raf = 0;
    let last = false;
    let quietSince = 0;

    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / data.length);
      const now = performance.now();
      let next = last;
      if (rms > 0.03) {
        next = true;
        quietSince = now;
      } else if (now - quietSince > 300) {
        next = false;
      }
      if (next !== last) {
        last = next;
        setSpeaking(next);
      }
      raf = requestAnimationFrame(tick);
    };
    void ctx.resume().catch(() => {});
    tick();

    return () => {
      cancelAnimationFrame(raf);
      source.disconnect();
      void ctx.close();
    };
  }, [stream, enabled]);

  return speaking;
}
