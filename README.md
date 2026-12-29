# mcp-guru

MCP server for the [Digital Manager Guru](https://digitalmanager.guru) API — the payment
platform used by Médico na Prática.

Built for **querying during sessions** (revenue, subscriptions, traffic cost). It is not the
dashboard's ingestion pipeline — that will be webhooks + API in the backend.

## Setup

```bash
npm install
npm run build
cp .env.example .env    # then fill in GURU_API_TOKEN
```

Get the token at **Guru Admin → Meu Perfil → Tokens API → Adicionar**. It is shown only once.

> The **Account Token** (Admin → Minha Conta → API) is a different thing: it identifies the
> account inside incoming webhooks and does **not** authenticate the API. Do not use it here.

Register with Claude Code (project scope, after `npm run build`):

```bash
claude mcp add guru -s project -- \
  /Users/alisson/.local/share/fnm/aliases/default/bin/node \
  "/Users/alisson/Projeto MPN/mcp-guru/dist/index.js"
```

The `command` points at fnm's `default` alias, which is a stable symlink that fnm repoints on
upgrades — unlike a pinned `v24.x` path, it survives a Node update. `npx` is deliberately not
used: it stalls on boot and blows the client's 30s timeout.

## Mutation safety

Mutation tools (refund, chargeback, cancel subscription, anonymize contact, subscription
coupon) are **registered but disabled at boot** — they do not appear in `tools/list` at all.

To use one:

1. `guru_unlock_mutations` — **asks the user to approve**, then reveals the tools for N
   minutes (default 15) and auto-relocks. The unlock lives only in process memory: restarting
   the server, or closing Claude Code, returns to the locked state.
2. Call the mutation with `confirm: false` (the default) — nothing is sent; you get the exact
   HTTP payload plus the resolved amount, currency and buyer.
3. Re-call with `confirm: true` to execute. Refund, chargeback and anonymize additionally
   require typing the id back (elicitation), and refuse to run if the client cannot elicit.

Requires **Claude Code ≥ 2.1.199** — below that, `_meta['anthropic/requiresUserInteraction']`
is ignored and there is no gate.

`guru_request` is a read-only escape hatch for GET endpoints without a dedicated tool. It has
no `method` parameter — not "validated as GET", the concept does not exist — so it cannot be
routed around the mutation gates.

## API quirks this server handles

| Quirk | Handling |
|---|---|
| Search windows capped at **180 days** (365 for activities) | Validated before the call, with a message pointing at the `contact_id` escape hatch |
| `contact_id`/`invoice_id`/`subscription_id` lift the date requirement | The only way past 180 days — `guru_contact_360` uses it |
| Booleans returned as **0/1** | **Preserved as-is.** The API also *accepts* 0/1 on input; converting one side only would invite bugs |
| Dates as **unix timestamps** | ISO twin added alongside (`confirmed_at_iso`), original untouched |
| **Multi-currency** (`currency` vs `presentment_currency`) | Totals are grouped per currency. There is no scalar total — cross-currency sums are unrepresentable, not merely discouraged. No FX conversion |
| `total_rows` only on page 1 | Captured from page 1 and carried forward |
| Rate limit 360/min **per account** | Throttled to 300/min: the dashboard and webhooks share the same budget |
| `markteplaces` (sic) on `GET /products` | Typo replicated on purpose — "fixing" it silently disables the filter |
| DELETE with a body | Supported; covered by a test against a real HTTP server |
| Filter enums not published | `transaction_status`, `payment_types`, `marketplaces` are free-form strings. An invalid value may be **silently ignored** rather than rejected — verify results |

## Commands

```bash
npm run build        # required before Claude Code can start the server
npm run dev          # tsx watch
npm test             # vitest
npm test -- test/domain/money.test.ts             # single file
npm test -- -t "rejects 181 days"                 # single test
npm run typecheck
npm run lint
npm run inspect      # MCP Inspector — lists tools without a valid token
npm run spec:drift   # diff the committed specs against upstream
npm run codegen      # regenerate response types from spec/
```

## Notes

- All logging goes to **stderr**. stdout is the JSON-RPC transport; writing to it corrupts
  the protocol and kills the server.
- `.env` is gitignored. Never paste the token into chat.
- A missing token does not stop the boot — the server still lists its tools, and calls return
  a configuration error. This keeps `claude mcp list` honest.
