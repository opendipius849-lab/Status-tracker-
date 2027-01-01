import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import * as db from './db.js';
import * as wa from './wa.js';
import { sse } from './bus.js';

export const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(express.static('public'));

const TTL = process.env.TOKEN_TTL || 30;

app.get('/api/state', (_req, res) => res.json({ linked: wa.isLinked() }));

app.get('/api/pair/qr', (_req, res) => sse(res, 'pair'));

app.post('/api/pair/code', async (req, res) => {
  const number = String(req.body.number ?? '').replace(/\D/g, '');
  if (number.length < 7) return res.status(400).json({ error: 'number required' });
  try { res.json({ code: await wa.requestCode(number) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/lookup', async (req, res) => {
  const number = String(req.body.number ?? '').replace(/\D/g, '');
  if (number.length < 7) return res.status(400).json({ error: 'invalid number' });

  const jid = await wa.resolve(number);
  if (!jid) return res.status(404).json({ error: 'not on whatsapp' });

  const token = crypto.randomBytes(16).toString('hex');
  await db.sessionCreate(token, number, jid, TTL);
  await wa.probe(jid);

  res.json({ token, jid, state: 'pending' });
});

const auth = async (req, res, next) => {
  const s = await db.sessionByToken(req.params.token ?? req.query.token);
  if (!s) return res.status(401).json({ error: 'token expired' });
  req.session = s;
  next();
};

app.get('/api/session/:token', auth, (req, res) =>
  res.json({ state: req.session.state, jid: req.session.jid }));

app.get('/api/events/:token', auth, (req, res) => {
  sse(res, `presence:${req.session.jid}`);
  sse(res, `msg:${req.session.jid}`);
});

app.get('/api/statuses/:token', auth, async (req, res) =>
  res.json({ statuses: await db.statusFeed(req.session.jid) }));

app.get('/api/heat/:token', auth, async (req, res) =>
  res.json({ cells: await db.presenceRoutine(req.session.jid) }));

app.post('/api/react/:token', auth, async (req, res) => {
  const s = await db.statusById(req.body.id);
  if (!s) return res.status(404).json({ error: 'gone' });
  try { await wa.react(s.key); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/media/:id', auth, async (req, res) => {
  const s = await db.statusById(req.params.id);
  if (!s?.media_path) return res.sendStatus(404);
  res.sendFile(path.resolve(s.media_path));
});

app.get('/api/chats', async (_req, res) => res.json({ chats: await db.chatList() }));

app.get('/api/messages/:jid', async (req, res) =>
  res.json({ messages: await db.msgList(req.params.jid) }));
