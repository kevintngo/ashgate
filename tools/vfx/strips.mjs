const BOSS = new Set(['blazeWarden', 'vent', 'ram', 'grasp', 'chargeIn', 'blast', 'wake', 'shutters', 'machineDeathBig', 'vapourCore', 'overload', 'debrisCore', 'arcWarden']);

export default async (api) => {
  const names = (process.env.VFX_FX ?? 'blaze').split(',').filter(Boolean);
  const base = new URL(api.page.url());
  let loaded = '';
  for (const name of names) {
    const stage = BOSS.has(name) ? 'arena_core' : 'arena_deck';
    const castOk = stage === loaded && (await api.game(`window.__vfx.castOf(${JSON.stringify(name)}) === window.__vfx.cast`));
    if (stage !== loaded || !castOk) {
      const u = new URL(base);
      u.searchParams.set('stage', stage);
      u.searchParams.set('fx', name);
      await api.page.goto(u.toString(), { waitUntil: 'load' });
      await api.until('window.__vfx && (window.__vfx.ready || window.__vfx.error)', 60000);
      const err = await api.game('window.__vfx.error');
      if (err) throw new Error(err);
      loaded = stage;
    }
    await api.game(`void window.__vfx.play(${JSON.stringify(name)})`);
    const frames = await api.game(`window.__vfx.frames(${JSON.stringify(name)})`);
    let t = 0;
    for (let i = 0; i < frames.length; i++) {
      await api.game(`window.__vfx.step(${Math.max(0, frames[i] - t)})`);
      t = frames[i];
      await api.wait(60);
      await api.shot(`${name}_${i}`);
    }
    api.log(`${name}: ${frames.join(', ')}`);
  }
};
