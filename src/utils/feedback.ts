let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain: number,
  type: OscillatorType = 'sine'
): void {
  const start = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  osc.connect(gain);
  gain.connect(ctx.destination);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playSuccessPreviewChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    playTone(ctx, 880, 0, 0.14, 0.12, 'sine');
    playTone(ctx, 1318.51, 0.08, 0.22, 0.14, 'sine');
  } catch {
    // Ignore Web Audio autoplay restrictions
  }
}

export function triggerScanFeedback(
  status: 'success' | 'duplicate' | 'unknown',
  options: { soundEnabled: boolean; vibrationEnabled: boolean }
): void {
  if (options.vibrationEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      if (status === 'success') {
        navigator.vibrate([45, 35, 65]);
      } else if (status === 'duplicate') {
        navigator.vibrate([35, 45, 35]);
      } else {
        navigator.vibrate(120);
      }
    } catch {
      // Ignore vibration errors on unsupported browsers
    }
  }

  if (options.soundEnabled) {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;

      if (status === 'success') {
        // Crisp two-note ascending confirmation chime (A5 -> E6)
        playTone(ctx, 880, 0, 0.14, 0.13, 'sine');
        playTone(ctx, 1318.51, 0.075, 0.26, 0.15, 'sine');
      } else if (status === 'duplicate') {
        playTone(ctx, 523.25, 0, 0.1, 0.1, 'triangle');
        playTone(ctx, 440, 0.085, 0.14, 0.1, 'triangle');
      } else {
        playTone(ctx, 240, 0, 0.19, 0.09, 'sawtooth');
      }
    } catch {
      // Ignore Web Audio autoplay restrictions
    }
  }
}
