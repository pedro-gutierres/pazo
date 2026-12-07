// Aviso sonoro leve para pedido novo usando Web Audio (sem arquivos externos).

type AudioContextCtor = typeof AudioContext;

export function playNewOrderAlert(): void {
  if (typeof window === 'undefined') return;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return;
  try {
    const ctx = new Ctor();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(784, now, 0.18);
    playTone(1046.5, now + 0.16, 0.28);
    window.setTimeout(() => void ctx.close().catch(() => {}), 700);
  } catch {
    // Navegador sem permissão de áudio ainda — falha silenciosa.
  }
}
