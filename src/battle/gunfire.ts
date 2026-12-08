export const SHOT_ONSETS = {
  trooper_burst: [0.01, 0.11, 0.215],
  trooper_aimed: [0.02],
  drone_shot: [0],
} as const;

export type GunSound = keyof typeof SHOT_ONSETS;

export const VOLT_CRACK = 0.4;

export const ROUND_FLIGHT = 0.06;

export const AIM_IN = 0.4;

export function roundMarkNames(clip: string, rounds: number): string[] {
  return Array.from({ length: rounds }, (_, r) => (r ? `${clip}_${r + 1}` : clip));
}

export interface GunMove {
  clip: 'shoot' | 'aim_fire';
  sound: GunSound;
  size: number;
  cases: number;
  D: number;
}

export const GUN_MOVES = {
  burst: { clip: 'shoot', sound: 'trooper_burst', size: 1, cases: 3, D: 0.66 },
  aimed_shot: { clip: 'aim_fire', sound: 'trooper_aimed', size: 1.6, cases: 1, D: 0.85 },
  shot: { clip: 'shoot', sound: 'drone_shot', size: 0.85, cases: 0, D: 0.58 },
} as const satisfies Record<string, GunMove>;

export type GunMoveId = keyof typeof GUN_MOVES;

export function isGunMove(id: string | null | undefined): id is GunMoveId {
  return !!id && id in GUN_MOVES;
}
