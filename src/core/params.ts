export interface Params {
  debug: boolean;
  nointro: boolean;
  stage: string | null;
  battle: string | null;
  seed: number | null;
  mute: boolean;
  half: boolean;
  tiles: boolean;
  warp: boolean;
}

export function readParams(search = location.search): Params {
  const q = new URLSearchParams(search);
  const flag = (k: string): boolean => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
  const seed = q.get('seed');
  return {
    debug: flag('debug'),
    nointro: flag('nointro'),
    stage: q.get('stage') || null,
    battle: q.get('battle') || null,
    seed: seed !== null && seed !== '' && Number.isFinite(Number(seed)) ? Number(seed) : null,
    mute: flag('mute'),
    half: flag('half'),
    tiles: !flag('notiles'),
    warp: !flag('nowarp'),
  };
}
