/**
 * Sonidos del chat, generados con Web Audio (no hay archivos de audio que descargar).
 * El navegador solo deja sonar después de que la persona interactuó con la página.
 */

let ctx: AudioContext | null = null;
const audio = () => {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
};

function tone(freq: number, start: number, duration: number, opts: { type?: OscillatorType; gain?: number; slideTo?: number } = {}) {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + start;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, t + duration);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.18, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

/** Mensaje nuevo: dos notas cortas que suben */
export function playMessage() {
  tone(740, 0, 0.12);
  tone(988, 0.09, 0.18);
}

/** Zumbido: vibración grave. `strong` = el que se recibe (más largo y fuerte, con un golpe final) */
export function playBuzz(strong = false) {
  const pulses = strong ? 14 : 6;
  for (let i = 0; i < pulses; i++) tone(i % 2 ? 95 : 150, i * 0.08, 0.09, { type: "square", gain: strong ? 0.22 : 0.12 });
  if (strong) {
    tone(220, pulses * 0.08, 0.35, { type: "sawtooth", gain: 0.2, slideTo: 70 });
    tone(880, 0, 0.12, { type: "triangle", gain: 0.12 });
  }
}

/** Alguien se conectó */
export function playOnline() {
  tone(523, 0, 0.1, { gain: 0.1 });
  tone(784, 0.08, 0.16, { gain: 0.1 });
}

/** Timbre de llamada (entrante) o tono de espera (saliente), en bucle hasta detenerlo */
export function startRinging(kind: "incoming" | "outgoing") {
  const ring = () => {
    if (kind === "incoming") {
      tone(880, 0, 0.18, { gain: 0.15 });
      tone(660, 0.2, 0.18, { gain: 0.15 });
      tone(880, 0.4, 0.18, { gain: 0.15 });
      tone(660, 0.6, 0.18, { gain: 0.15 });
    } else {
      tone(440, 0, 1, { gain: 0.06 });
    }
  };
  ring();
  const id = window.setInterval(ring, kind === "incoming" ? 2000 : 3000);
  return () => window.clearInterval(id);
}

/** Desbloquea el audio con el primer clic (política de reproducción automática de los navegadores) */
export function unlockAudioOnce() {
  const unlock = () => {
    audio();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}
