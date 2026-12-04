/**
 * UI feedback sounds, synthesized with the Web Audio API so no audio assets
 * are shipped. The context is created lazily and resumed on each play call —
 * Electron's default autoplay policy lets it run without a user gesture, but
 * resume() keeps us safe if the browser throttled it.
 */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
    if (typeof window === "undefined" || !("AudioContext" in window))
        return null;
    if (!ctx) ctx = new AudioContext();
    return ctx;
}

function tone(
    context: AudioContext,
    freq: number,
    start: number,
    duration: number,
    type: OscillatorType,
    peak: number,
): void {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(context.destination);
    osc.start(start);
    osc.stop(start + duration + 0.05);
}

/** Short ascending chime — the flash finished and verified successfully. */
export function playSuccess(): void {
    const context = audio();
    if (!context) return;
    void context.resume();
    const t = context.currentTime + 0.02;
    tone(context, 660, t, 0.18, "sine", 0.15);
    tone(context, 990, t + 0.12, 0.28, "sine", 0.15);
}

/** Low descending buzz — the flash failed. */
export function playError(): void {
    const context = audio();
    if (!context) return;
    void context.resume();
    const t = context.currentTime + 0.02;
    tone(context, 220, t, 0.25, "square", 0.06);
    tone(context, 147, t + 0.18, 0.35, "square", 0.06);
}
