const B1 = 60 / 152;
const B2 = 60 / 140;
const BATTLE_PHASE = 0.423;
const BOSS_PHASE = 0.456;
const BOSS_PHRASE = 8 * B2;

const FULL = [0, 0, 1];
const clips = [];
let t = 0;
const add = (take, from, len, rect, note, extra = {}) => {
  clips.push({ take, in: from, len, rect, note, ...extra });
  t += len;
  return t;
};
const hit = (take, at, before, after, unit, rect, note, extra) => add(take, at - before * unit, (before + after) * unit, rect, note, extra);

add('e', 0.8, 16 * B1, FULL, 'she runs the dock and climbs to the coolant deck');
add('e', 7.3, 10 * B1, FULL, 'past the pools and up the stairs');
add('b2', 0.6, 10 * B1, [0.1, 0.1, 0.8], 'the condenser row');
add('b2', 8.28, 4 * B1, [0.15, 0.15, 0.7], 'crate: Frost Core');
add('b2', 10.1, 3 * B1, [0.1, 0.12, 0.8], 'on to the patrol');
hit('b2', 20.37, 3, 2, B1, [0, 0, 0.833], 'Drone burner, parried');
hit('b2', 29.44, 6, 4, B1, FULL, 'Arts, Arc: lightning takes the first Drone', { tail: 0.3 });
hit('b2', 38.07, 3, 4, B1, [0.167, 0, 0.833], 'Arc again: the last Drone', { tail: 0.4 });
hit('b2', 49.85, 3, 3, B1, [0.285, 0.12, 0.715], 'Shatter on the Crawler', { tail: 0.4 });

add('c', 2.23 - 4 * B1, 4 * B1 + 1.47, [0.05, 0.15, 0.85], 'the gate: something is kneeling in front of the core door', { tail: 0.1 });
const musicOut = t - 1.47;

const T0 = t;
add('c', 4.945, 7 * B2, [0.15, 0.2, 0.77], 'the Warden wakes', { tail: 0.1 });
add('c', 8.45, 4 * B2, FULL, 'the core door');
add('c', 15.43, 2 * B2, [0.285, 0.12, 0.715], 'Strike, Perfect', { tail: 0.35 });
add('c', 28.415 - 6 * B2, 3 * B2, FULL, 'Arts, Arc, the Warden', { tail: 0.05 });
add('c', 28.415 - 3 * B2, 6 * B2, [0.167, 0, 0.833], 'Arc: Perfect, Break', { lead: 0.02, tail: 0.4 });
add('c', 46.95, 5 * B2, FULL, 'second phase: Overclocked', { tail: 0.3 });
add('c', 58.417, 8 * B2, [0.167, 0, 0.833], 'Arc forks to the Drones, then the Warden charges its Overload', { lead: 0.02, tail: 0.2 });
hit('c', 62.49, 1, 1, B2, FULL, 'Drone fire, parried', { tail: 0.25 });
add('c', 67.445 - 6 * B2, 6 * B2, FULL, 'Steel Storm, first cut', { tail: 0.05 });
add('c', 67.445, 5 * B2, [0.22, 0.12, 0.715], 'Break: Overload stopped', { lead: 0.02, tail: 0.3 });
const lastCut = 71.433;
const finaleAt = t + 3 * B2;
add('c', lastCut - 3 * B2, 74.52 + 0.4 - (lastCut - 3 * B2), [0.2, 0, 0.833], 'the last cut: the Warden comes apart', { fadeOut: 0.6, fadeHold: 0.4, tail: 0.05, aOut: 0.9 });
const end = t;

export const EDL = {
  clips,
  sfxGain: 1,
  loudness: -14,
  endFade: 0.35,
  duck: { threshold: 0.06, ratio: 2.6, release: 220 },
  music: [
    { file: 'battle_t10.mp3', from: BATTLE_PHASE + 20 * B1 - 0.012, at: 0, end: musicOut + 0.85, gain: 0.85, fadeIn: 0.006, fadeOut: 0.9 },
    { file: 'boss_t10.mp3', from: BOSS_PHASE - 0.06, at: T0 - 0.06, end: finaleAt - 0.05, gain: 0.6, fadeIn: 0.03, fadeOut: 0.25 },
    { file: 'boss_t10.mp3', from: BOSS_PHASE + 3 * B2 + 41 * BOSS_PHRASE - 0.06, at: finaleAt - 0.06, end, gain: 0.6, fadeIn: 0.03, fadeOut: 0.3 },
  ],
  marks: { T0, musicOut, finaleAt, end },
};
