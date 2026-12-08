const maxShots = Number(process.env.MAX_SHOTS ?? 14);
export default async function (api) {
  const st = () => api.game('const s = window.__battle.state(); ({ phase: s.phase, framing: s.framing, awaiting: s.awaiting, played: s.played })');
  let n = 0;
  let last = '';
  let episode = 0;
  const t0 = Date.now();
  while (n < maxShots && Date.now() - t0 < 150000) {
    const s = await st();
    const key = `${s.phase}:${s.framing}`;
    if (key !== last) {
      episode++;
      last = key;
      if (s.framing === 'hero' || s.framing === 'pair' || s.phase === 'victory') {
        await api.wait(650);
        await api.shot(`h${String(n++).padStart(2, '0')}_${s.framing}_${s.phase}`);
        api.log(n, episode, JSON.stringify(s));
        if (s.framing === 'hero' || s.phase === 'victory') {
          await api.wait(900);
          await api.shot(`h${String(n++).padStart(2, '0')}_${s.framing}_${s.phase}_b`);
        }
      }
    }
    if (s.phase === 'victory' || s.phase === 'defeat' || s.phase === 'done') {
      await api.wait(1500);
      await api.shot(`h${String(n++).padStart(2, '0')}_end`);
      break;
    }
    await api.wait(120);
  }
}
