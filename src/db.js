import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const rev = (k, v) =>
  v && v.type === 'Buffer' && Array.isArray(v.data) ? Buffer.from(v.data) : v;
const revive = obj => (obj ? JSON.parse(JSON.stringify(obj), rev) : obj);

export const q = (sql, args) => pool.query(sql, args);

export const watchUpsert = (number, jid) =>
  q(`insert into watch (jid, number) values ($1,$2) on conflict (jid) do nothing`, [jid, number]);

export const watchByNumber = async n =>
  (await q(`select * from watch where number = $1`, [n])).rows[0] ?? null;

export const sessionCreate = (token, number, jid, ttl) =>
  q(`insert into sessions (token, number, jid, expires_at)
     values ($1,$2,$3, now() + ($4::text || ' minutes')::interval)`, [token, number, jid, ttl]);

export const sessionByToken = async t =>
  (await q(`select * from sessions where token = $1 and expires_at > now()`, [t])).rows[0] ?? null;

export const sessionsUnlock = jid =>
  q(`update sessions set state = 'unlocked' where jid = $1 and state = 'pending'`, [jid]);

export const sessionPrune = () =>
  q(`delete from sessions where expires_at < now() - interval '1 day'`);

export const presenceAdd = (jid, presence, lastSeen) =>
  q(`insert into presence_events (jid, presence, last_seen) values ($1,$2,$3)`,
    [jid, presence, lastSeen]);

export const presenceRoutine = async jid =>
  (await q(`select extract(dow from at)::int dow, extract(hour from at)::int hr, count(*) n
            from presence_events
            where jid = $1 and presence = 'available' and at > now() - interval '7 days'
            group by 1,2`, [jid])).rows;

export const statusUpsert = s =>
  q(`insert into statuses
       (id, jid, author, kind, text, bg_argb, media_path, media_mime, key, message, posted_at, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     on conflict (id) do update set media_path = coalesce(excluded.media_path, statuses.media_path)`,
    [s.id, s.jid, s.author, s.kind, s.text, s.bg_argb, s.media_path, s.media_mime,
     s.key, s.message ? JSON.stringify(s.message) : null, s.posted_at,
     new Date(Date.now() + 864e5)]);

export const statusById = async id => {
  const r = (await q(`select * from statuses where id = $1`, [id])).rows[0];
  if (!r) return null;
  r.key = revive(r.key);
  r.message = revive(r.message);
  return r;
};

export const statusFeed = async jid =>
  (await q(`select id, jid, author, kind, text, bg_argb, media_path, media_mime, posted_at, expires_at
            from statuses
            where ($1::text is null or jid = $1) and expires_at > now()
            order by posted_at desc limit 60`, [jid ?? null])).rows;

export const statusPrune = () => q(`delete from statuses where expires_at < now()`);

export const chatUpsert = (jid, name, unread) =>
  q(`insert into chats (jid, name, unread, last_ts) values ($1,$2,$3, now())
     on conflict (jid) do update set name = coalesce(excluded.name, chats.name),
       unread = coalesce(excluded.unread, chats.unread), last_ts = now()`,
    [jid, name ?? null, unread ?? 0]);

export const chatList = async () =>
  (await q(`select c.*,
              (select text from messages m where m.chat_jid = c.jid order by ts desc limit 1) last
            from chats c order by last_ts desc limit 60`)).rows;

export const msgAdd = m =>
  q(`insert into messages (id, chat_jid, from_me, sender, kind, text, media_path, ts)
     values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (id) do nothing`,
    [m.id, m.chat_jid, m.from_me, m.sender, m.kind, m.text, m.media_path, m.ts]);

export const msgList = async jid =>
  (await q(`select * from messages where chat_jid = $1 order by ts asc limit 200`, [jid])).rows;
