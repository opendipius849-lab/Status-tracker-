import 'dotenv/config';
import { app } from './server.js';
import * as db from './db.js';
import * as wa from './wa.js';
import fs from 'node:fs/promises';
import path from 'node:path';

await db.q('select 1');
await wa.start();

setInterval(async () => {
  db.statusPrune().catch(() => {});
  db.sessionPrune().catch(() => {});

  const cutoff = Date.now() - 2 * 864e5;
  for (const f of await fs.readdir('media').catch(() => [])) {
    const p = path.join('media', f);
    const st = await fs.stat(p).catch(() => null);
    if (st && st.mtimeMs < cutoff) fs.unlink(p).catch(() => {});
  }
}, 300000);

app.listen(process.env.PORT || 3000, () =>
  console.log(`ghost on http://localhost:${process.env.PORT || 3000}`));
