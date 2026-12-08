const STOPS = [
  ['spawn_start', 'spawn_start'],
  ['cache_1', 'cache_1'],
  ['enc_1', 'enc_1'],
  ['behind_elbow', [7.9, 3.6, -14.75]],
  ['sign_2', 'sign_2'],
  ['behind_column_a', [2.9, 6.0, -20.4]],
  ['behind_column_b', [12.2, 6.0, -20.4]],
  ['cache_3', 'cache_3'],
  ['font', 'font'],
  ['sign_3', 'sign_3'],
  ['boss_stand', 'boss_stand'],
  ['lever', 'lever'],
];

export default async function (api) {
  await api.until('window.__game.state().mode === "field" && window.__game.state().field', 60000);
  await api.wait(800);
  await api.game('window.__game.roamer(false)');
  api.log('foes', JSON.stringify(await api.game('window.__game.state().field.roamers')));
  for (const [name, where] of STOPS) {
    const ok = await api.game(`window.__game.teleport(${JSON.stringify(where)})`);
    await api.wait(1600);
    const st = await api.game(
      'const s = window.__game.state(); ({ mode: s.mode, hero: s.field && s.field.hero.p, crop: s.crop, tiles: s.tiles, fps: s.fps })',
    );
    api.log(name, ok ? 'ok' : 'TELEPORT FAILED', JSON.stringify(st));
    await api.game('window.__game.wires(false)');
    await api.wait(150);
    await api.shot(`${name}`);
    await api.game('window.__game.wires(true)');
    await api.wait(150);
    await api.shot(`${name}_wires`);
  }
}
