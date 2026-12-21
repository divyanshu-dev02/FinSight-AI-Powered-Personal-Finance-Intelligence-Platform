// Temporary demo on loopback only. Columns show median, p95 and maximum in milliseconds.
(async () => {
  const base = 'http://127.0.0.1:18088/api/v1/';
  const session = await fetch(base + 'auth/demo', { method: 'POST' });
  const token = (await session.json()).data?.accessToken;
  if (!token) throw Error('Demo sign-in ' + session.status);
  const endpoints = [
    'accounts',
    'dashboard/summary',
    'dashboard/recent-transactions',
    'dashboard/cash-flow?start=2026-07-01&end=2026-12-31&currency=INR',
  ];
  let times = endpoints.map(() => []);
  for (let i = 0; i < 26; i++)
    await Promise.all(
      endpoints.map(async (s, j) => {
        const t = performance.now();
        const r = await fetch(base + s, {
          headers: { Authorization: 'Bearer ' + token },
        });
        await r.text();
        if (!r.ok) throw Error('status ' + r.status + ' ' + s);
        if (i) times[j].push(performance.now() - t);
      }),
    );
  times.forEach((a, j) =>
    console.log(
      endpoints[j],
      ...a
        .sort((a, b) => a - b)
        .filter((_, i) => [12, 23, 24].includes(i))
        .map(Math.round),
    ),
  );
})();
