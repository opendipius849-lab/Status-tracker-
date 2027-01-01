# status//ghost

Pairs a WhatsApp account and exposes live statuses, presence and mirrored chats over a neon web UI.

## Setup

    createdb ghost
    npm install
    cp .env.example .env
    npm run schema
    npm start

Open http://localhost:3000, go to **pair**, scan the QR or request a code.

## How lookup works

Enter a number with country code. The app resolves the JID, writes a 30-minute
token, and sends "Yo". Presence only starts flowing once they reply.

## Caveats

- History sync delivers only what WhatsApp chooses to push, usually recent.
- Statuses only arrive from numbers in the paired account's contact graph.
- MARK_READ=true marks everything read from the linked phone too.
- Baileys is unofficial; a WhatsApp update can break it.
