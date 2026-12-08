const n = Number(process.env.SHOTS ?? 36);
const every = Number(process.env.EVERY ?? 300);
export default async function (api) {
  await api.wait(1500);
  for (let i = 0; i < n; i++) {
    await api.shot(`b${String(i).padStart(2, '0')}`);
    const st = await api.game('const s = window.__battle.state(); ({ phase: s.phase, awaiting: s.awaiting, played: s.played })');
    api.log(i, JSON.stringify(st));
    await api.wait(every);
  }
}
