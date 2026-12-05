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

// ---------------------------------------------------------------------------
// Melody engine — parses a compact "BPM:200 NOTE:dur ..." string into notes
// and schedules them on the shared AudioContext.
// ---------------------------------------------------------------------------

const NOTE_OFFSETS: Record<string, number> = {
    C: 0,
    "C#": 1,
    Db: 1,
    D: 2,
    "D#": 3,
    Eb: 3,
    E: 4,
    F: 5,
    "F#": 6,
    Gb: 6,
    G: 7,
    "G#": 8,
    Ab: 8,
    A: 9,
    "A#": 10,
    Bb: 10,
    B: 11,
};

function noteToFreq(note: string): number {
    const m = /^([A-G][#b]?)(-?\d+)$/.exec(note);
    if (!m) return 0; // REST or anything unparseable → silence
    const midi = (Number(m[2]) + 1) * 12 + NOTE_OFFSETS[m[1]];
    return 440 * 2 ** ((midi - 69) / 12);
}

function rhythmToSeconds(rhythm: string, bpm: number): number {
    const m = /^(\d+)([nt])(\.?)$/.exec(rhythm);
    if (!m) return 60 / bpm; // fallback: quarter note
    let sec = 240 / bpm / Number(m[1]);
    if (m[2] === "t") sec *= 2 / 3; // triplet
    if (m[3] === ".") sec *= 1.5; // dotted
    return sec;
}

function playMelody(melody: string): void {
    const context = audio();
    if (!context) return;
    void context.resume();

    const tokens = melody.trim().split(/\s+/);
    const bpm = Number(/^BPM:(\d+)$/i.exec(tokens[0])?.[1] ?? 120);
    if (/^BPM:/i.test(tokens[0])) tokens.shift();

    let t = context.currentTime + 0.02;
    for (const token of tokens) {
        const [note, rhythm = "4n"] = token.split(":");
        const sec = rhythmToSeconds(rhythm, bpm);
        const freq = noteToFreq(note);
        if (freq > 0) {
            const osc = context.createOscillator();
            const gain = context.createGain();
            osc.type = "sine";
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.3, t);
            gain.gain.exponentialRampToValueAtTime(0.001, t + sec * 0.9);
            osc.connect(gain).connect(context.destination);
            osc.start(t);
            osc.stop(t + sec);
        }
        t += sec;
    }
}

// Super Mario Bros — main theme phrase (first run).
const MARIO_MELODY = `
    BPM:200
    E5:8n E5:8n REST:8n E5:8n REST:8n C5:8n E5:4n
    G5:4n REST:4n G4:4n REST:4n
`;

const ERROR_MELODY = `
    BPM:140
    G3:8n Gb3:8n F3:8n E3:2n
`;

/** The flash finished and verified successfully — the Mario phrase. */
export const playSuccess = (): void => playMelody(MARIO_MELODY);

/** The flash failed — a low descending phrase. */
export const playError = (): void => playMelody(ERROR_MELODY);
