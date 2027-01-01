import makeWASocket, {
  useMultiFileAuthState, DisconnectReason, downloadMediaMessage, Browsers
} from 'baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as db from './db.js';
import { pub } from './bus.js';

const MEDIA = process.env.MEDIA_DIR || 'media';
let sock = null;
let linked = false;

export const isLinked = () => linked;

const kindOf = m => {
  if (!m) return 'empty';
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.conversation || m.extendedTextMessage) return 'text';
  return 'other';
};

const textOf = m =>
  m?.conversation ?? m?.extendedTextMessage?.text ??
  m?.imageMessage?.caption ?? m?.videoMessage?.caption ?? null;

async function saveMedia(msg, id, kind) {
  const stream = await downloadMediaMessage(msg, 'stream', {});
  await fs.mkdir(MEDIA, { recursive: true });
  const file = path.join(MEDIA, `${id}.${kind === 'video' ? 'mp4' : 'jpg'}`);
  await fs.writeFile(file, stream);
  return file;
}

export async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(process.env.AUTH_DIR || 'auth');

  sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: Browsers.ubuntu('Ghost'),
    markOnlineOnConnect: false,
    syncFullHistory: true,
    getMessage: async key => (await db.statusById(key.id))?.message ?? undefined
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      const dataUrl = await QRCode.toDataURL(qr, {
        margin: 1, width: 420, color: { dark: '#00f0ff', light: '#04070c' }
      });
      pub('pair', { qr: dataUrl });
    }
    if (connection === 'open') {
      linked = true;
      pub('pair', { linked: true });
      for (const w of (await db.q(`select jid from watch`)).rows) {
        try { await sock.presenceSubscribe(w.jid); } catch {}
      }
    }
    if (connection === 'close') {
      linked = false;
      const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
      pub('pair', { linked: false, reason: code });
      if (code !== DisconnectReason.loggedOut) setTimeout(start, 2500);
    }
  });

  sock.ev.on('messaging-history.set', async ({ chats, messages }) => {
    for (const c of chats ?? []) {
      if (c.id) await db.chatUpsert(c.id, c.name, c.unreadCount);
    }
    for (const m of messages ?? []) {
      const jid = m.key?.remoteJid;
      if (!jid || jid === 'status@broadcast') continue;
      await db.msgAdd({
        id: m.key.id,
        chat_jid: jid,
        from_me: !!m.key.fromMe,
        sender: m.key.participant ?? null,
        kind: kindOf(m.message),
        text: textOf(m.message),
        media_path: null,
        ts: new Date((Number(m.messageTimestamp) || 0) * 1000)
      });
    }
    pub('chats', { refreshed: true });
  });

  sock.ev.on('presence.update', async ({ id, presences }) => {
    const p = presences?.[id];
    if (!p) return;
    await db.presenceAdd(id, p.lastKnownPresence,
      p.lastSeen ? new Date(p.lastSeen * 1000) : null);
    pub(`presence:${id}`, { presence: p.lastKnownPresence, at: Date.now() });
    if (p.lastKnownPresence !== 'unavailable') {
      try { await sock.presenceSubscribe(id); } catch {}
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      const jid = msg.key?.remoteJid;
      if (!jid) continue;

      if (jid === 'status@broadcast') {
        const content = msg.message;
        if (!content) continue;
        const kind = kindOf(content);
        let mediaPath = null, mime = null;
        if (kind === 'image' || kind === 'video') {
          try { mediaPath = await saveMedia(msg, msg.key.id, kind); } catch {}
          mime = content.imageMessage?.mimetype ?? content.videoMessage?.mimetype ?? null;
        }
        await db.statusUpsert({
          id: msg.key.id,
          jid: msg.key.participant ?? jid,
          author: msg.pushName ?? null,
          kind,
          text: textOf(content),
          bg_argb: content.imageMessage?.backgroundArgb
            ? String(content.imageMessage.backgroundArgb) : null,
          media_path: mediaPath,
          media_mime: mime,
          key: msg.key,
          message: content,
          posted_at: new Date()
        });
        pub('status', { id: msg.key.id, jid: msg.key.participant ?? jid });
        continue;
      }

      if (type !== 'notify') continue;

      const kind = kindOf(msg.message);
      let mediaPath = null;
      if (kind === 'image' || kind === 'video') {
        try { mediaPath = await saveMedia(msg, msg.key.id, kind); } catch {}
      }

      await db.msgAdd({
        id: msg.key.id, chat_jid: jid, from_me: !!msg.key.fromMe,
        sender: msg.key.participant ?? null, kind, text: textOf(msg.message),
        media_path: mediaPath, ts: new Date()
      });
      await db.chatUpsert(jid, msg.pushName, msg.key.fromMe ? 0 : 1);
      pub('chat', { jid, text: textOf(msg.message) });
      pub(`msg:${jid}`, { kind, text: textOf(msg.message), at: Date.now() });

      await db.sessionsUnlock(jid);

      if (process.env.MARK_READ === 'true' && !msg.key.fromMe) {
        try { await sock.readMessages([msg.key]); } catch {}
      }
    }
  });
}

export async function requestCode(number) {
  if (!sock) await start();
  const clean = number.replace(/\D/g, '');
  const code = await sock.requestPairingCode(clean);
  pub('pair', { code });
  return code;
}

export async function resolve(number) {
  if (!sock || !linked) return null;
  const clean = number.replace(/\D/g, '');
  const [r] = (await sock.onWhatsApp(clean)) ?? [];
  if (!r?.exists) return null;
  await db.watchUpsert(clean, r.jid);
  try { await sock.presenceSubscribe(r.jid); } catch {}
  return r.jid;
}

export async function probe(jid) {
  try { await sock?.sendMessage(jid, { text: 'Yo' }); } catch {}
}

export async function react(key, emoji = '❤️') {
  await sock.sendMessage(key.remoteJid, { react: { text: emoji, key } });
}
