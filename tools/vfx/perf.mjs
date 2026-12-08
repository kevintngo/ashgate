const CASES = [
  ['arena_deck', 'blaze', 0.75],
  ['arena_deck', 'blaze', 1.2],
  ['arena_deck', 'machineDeath', 0.9],
  ['arena_deck', 'gale', 0.6],
  ['arena_deck', 'gale', 0.95],
  ['arena_core', 'blast', 0.3],
  ['arena_core', 'blast', 0.8],
  ['arena_core', 'machineDeathBig', 0.95],
  ['arena_core', 'blazeWarden', 1.0],
  ['arena_core', 'chargeIn', 1.3],
  ['arena_core', 'wake', 0.5],
  ['arena_core', 'vent', 0.7],
  ['arena_core', 'overload', 2.0],
  ['arena_deck', 'arc', 0.452],
  ['arena_deck', 'arcSwarm', 0.452],
  ['arena_deck', 'arcSwarm', 0.56],
  ['arena_core', 'arcWarden', 0.452],
];

export default async (api) => {
  const base = new URL(api.page.url());
  let loaded = '';
  const only = (process.env.VFX_FX ?? '').split(',').filter(Boolean);
  for (const [stage, name, t] of CASES) {
    if (only.length && !only.includes(name)) continue;
    const castOk = stage === loaded && (await api.game(`window.__vfx.castOf(${JSON.stringify(name)}) === window.__vfx.cast`));
    if (stage !== loaded || !castOk) {
      const u = new URL(base);
      u.searchParams.set('stage', stage);
      u.searchParams.set('fx', name);
      await api.page.goto(u.toString(), { waitUntil: 'load' });
      await api.until('window.__vfx && (window.__vfx.ready || window.__vfx.error)', 60000);
      loaded = stage;
      api.log(JSON.stringify({ stage, loadMs: await api.game('window.__vfx.loadMs') }));
      await api.game(`window.__vfx.perfAt(${JSON.stringify(name)}, ${t}, 10)`);
    }
    const r = await api.game(`window.__vfx.perfAt(${JSON.stringify(name)}, ${t}, 60)`);
    api.log(JSON.stringify({ stage, name, t, ...r }));
  }
};
