# FinexERP

Multi-company cloud accounting (QuickBooks Online style) with a Bangladesh
localisation pack. Rules and scope: see `CLAUDE.md`.

## Run it locally

Needs Node 20+ and a local PostgreSQL 16 server.

```bash
npm install            # also generates the Prisma client
npm run db:setup       # creates the finexerp_app role, dev + test databases and .env
npx prisma migrate deploy
npm run db:seed        # account types, detail types, statement line items
npm run dev            # http://localhost:3000
```

## Tests

```bash
npm test               # Vitest: services + database rules, against finexerp_test
npm run test:e2e       # Playwright: browser flows, own server on port 3100
npm run typecheck
npm run lint
```

## Layout

- `prisma/` — schema, migrations (including hand-written triggers and Row-Level Security), seed
- `src/ledger/` — the ledger engine: `postTransaction()` (the only writer of journal entries), reversal, closing date, integrity checks
- `src/reports/` — Trial Balance, General Ledger, AR ageing, customer balances and statements (all derived from the ledger)
- `src/modules/` — one folder per domain (service + tests)
- `src/localisation/` — country packs (Chart of Accounts templates, optional tax features)
- `src/lib/` — database access (`withCompany`), permissions, sessions, formatting
- `src/app/` — screens and server actions only; no accounting logic
