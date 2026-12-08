export default async function (api) {
  await api.until('window.__game.state().mode === "field" && window.__game.state().field', 60000);
  await api.wait(800);
  await api.game('window.__game.roamer(false)');
  await api.game('window.__game.teleport("enc_1")');
  await api.wait(1800);
  await api.shot('field_idle');
  api.log('move', await api.game('window.__game.moveTo("cache_1")'));
  await api.wait(600);
  await api.shot('field_move_a');
  await api.wait(450);
  await api.shot('field_move_b');
  api.log('use', await api.game('window.__game.use("cache_1")'));
  await api.until('!window.__game.state().field.hero.moving', 15000).catch(() => {});
  await api.wait(400);
  await api.shot('crate_opening');
  await api.wait(1400);
  await api.shot('crate_open');
  await api.game('window.__game.teleport("boss_stand")');
  await api.wait(1800);
  await api.shot('boss_stand');
  api.log('hero', JSON.stringify(await api.game('window.__game.state().field.hero')));
}
