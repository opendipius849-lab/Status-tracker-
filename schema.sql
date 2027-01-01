create table if not exists watch (
  jid    text primary key,
  number text unique not null,
  name   text,
  created_at timestamptz default now()
);

create table if not exists sessions (
  token      text primary key,
  number     text not null,
  jid        text references watch(jid) on delete cascade,
  state      text not null default 'pending',
  created_at timestamptz default now(),
  expires_at timestamptz not null
);
create index if not exists se_exp on sessions (expires_at);

create table if not exists presence_events (
  id        bigserial primary key,
  jid       text not null,
  presence  text not null,
  last_seen timestamptz,
  at        timestamptz default now()
);
create index if not exists pe_jid_at on presence_events (jid, at desc);

create table if not exists statuses (
  id         text primary key,
  jid        text not null,
  author     text,
  kind       text,
  text       text,
  bg_argb    text,
  media_path text,
  media_mime text,
  key        jsonb not null,
  message    jsonb,
  posted_at  timestamptz default now(),
  expires_at timestamptz not null
);
create index if not exists st_posted on statuses (posted_at desc);
create index if not exists st_jid on statuses (jid);

create table if not exists chats (
  jid     text primary key,
  name    text,
  unread  int default 0,
  last_ts timestamptz default now()
);

create table if not exists messages (
  id         text primary key,
  chat_jid   text not null,
  from_me    boolean default false,
  sender     text,
  kind       text,
  text       text,
  media_path text,
  ts         timestamptz default now()
);
create index if not exists ms_chat_ts on messages (chat_jid, ts desc);
