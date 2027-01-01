const chans = new Map();

export function sub(ch, fn) {
  if (!chans.has(ch)) chans.set(ch, new Set());
  chans.get(ch).add(fn);
  return () => chans.get(ch)?.delete(fn);
}

export function pub(ch, data) {
  for (const fn of chans.get(ch) ?? []) {
    try { fn(data); } catch {}
  }
}

export function sse(res, ch) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': open\n\n');

  const off = sub(ch, d => res.write(`data: ${JSON.stringify(d)}\n\n`));
  const beat = setInterval(() => res.write(': ping\n\n'), 20000);

  res.on('close', () => { off(); clearInterval(beat); });
}
