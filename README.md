# Ashor: live event ticketing

Customers pick exact seats on a live map, hold them for 8 minutes, pay, and get one ticket per seat. Organizers follow sales on a dashboard.

**Stack:** Express 5, Prisma 7, PostgreSQL 17, Redis, BullMQ and `ws` on the server; Next.js 16, shadcn/ui, Tailwind 4 and TanStack Query in the browser. TypeScript strict everywhere.

## Run it

```bash
docker compose up
```

Then open http://localhost:3000. Migrations and seed data load by themselves. The web app uses port 3000. The API listens on http://localhost:8000 and the live seat map connects to ws://localhost:8000/ws.

| Role | Email | Password |
| --- | --- | --- |
| Customer | `customer@example.com` | `password123` |
| Organizer | `organizer@example.com` | `password123` |

No `.env` is needed locally. `.env.example` lists what to set for a real deployment.

## Test it

```bash
docker compose run --rm --build test
```

This runs TC-01 through TC-20, the server side of TC-21 and the query count check for TC-22 against PostgreSQL with parallel connections.

For the full suite, including the 30-second offline browser test and the 200,000-booking report benchmark, run this from the repository root with Docker Compose, Node.js 22+ and Chrome installed. It starts the local stack and adds a load-test event to the demo database.

```bash
docker compose up -d --build --wait && \
  docker compose run --rm --build test && \
  (cd apps/web && npm ci && npm run test:e2e) && \
  docker compose exec -T api node dist/bulk-bookings.js && \
  docker compose run --rm test npm run perf
```

| Also useful | Command |
| --- | --- |
| Browser tests, including TC-21 in two real browsers (stack running, Chrome installed) | `cd apps/web && npm ci && npm run test:e2e` |
| Load a different venue | `docker compose exec api node dist/load-venue.js venues/chattogram-jazz-night.json` |
| Create 200,000 paid bookings (about 90 s) | `docker compose exec api node dist/bulk-bookings.js` |
| Print the values in ANSWERS.md | `docker compose run --rm test npm run answers` |

## Develop with Docker

From the project root, run both Compose files in this order.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

Open http://localhost:3000. Next.js refreshes the page when you save changes in `apps/web/src`. The API and worker restart when their imported files in `apps/api/src` change. Rerun the command after changing dependencies or Prisma migrations.

Both modes share PostgreSQL and Redis. Switch back to the production build with `docker compose up -d --build`. To stop development without deleting data, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml down`.

## Develop locally without Docker

Use Node.js 22 or later. Start PostgreSQL and Redis, then copy `apps/api/.env.example` to `apps/api/.env` and set the connection details.

From the repository root, install dependencies and prepare the database.

```bash
(cd apps/api && npm ci && npm run db:deploy && npm run db:seed)
(cd apps/web && npm ci)
```

Run each process in a separate terminal from the repository root.

| Process | Command |
| --- | --- |
| API | `cd apps/api && npm run dev` |
| Background worker | `cd apps/api && npm run dev:worker` |
| Web app | `cd apps/web && npm run dev` |

Run `npm run answers` and `npm run perf` from `apps/api`.

To review with your own venue, copy a file in `apps/api/venues`, change it and load it. Sections, rows, prices, limits, fees, refund tiers and promotions all come from that file through the database.

## Architecture

```mermaid
flowchart LR
  Browser -->|REST through the same origin| Web[Next.js]
  Web -->|/api proxy| API[Express API]
  Browser <-->|WebSocket, seat changes| API
  API --> PG[(PostgreSQL)]
  API <-->|pub/sub| Redis[(Redis)]
  Worker[Worker] --> PG
  Worker <-->|BullMQ queues| Redis
  Worker -->|signed webhook from the fake gateway| API
```

- **PostgreSQL is the only source of truth.** Redis carries messages and jobs. If Redis stops, nobody can buy a seat twice and no payment is lost; the maps fall back to reloading.
- **`apps/api/src/domain`** holds the rules as pure functions: pricing, refunds, lonely seats. No database and no clock.
- **`apps/api/src/modules`** holds the transactions around them.
- **`apps/api/src/lib/clock.ts`** is the one place that knows the time. Tests replace it.
- **The worker** issues tickets, tidies up expired holds and delivers the gateway's webhooks. An expired hold is free whether or not the worker runs.

### How a hold works

1. Lock the seat **rows** (A, B, C...) of the selection, always in the same order.
2. Read who owns the seats now. A hold past its time counts as free.
3. Check every rule and return all violations together.
4. Price the booking, write it, raise the event's `seat_version` by one, commit.
5. Publish the change to every open map.

### Booking states

```mermaid
stateDiagram-v2
  [*] --> HELD
  HELD --> PAID: payment succeeded
  HELD --> EXPIRED: 8 minutes passed
  HELD --> RELEASED: customer gave up
  EXPIRED --> PAID: late payment, all seats still free
  EXPIRED --> REFUND_DUE: late payment, a seat was sold
  RELEASED --> REFUND_DUE: payment arrived anyway
  PAID --> CANCELLED: every seat cancelled
```

A trigger in PostgreSQL refuses every other change.

## Database

| Table | Holds |
| --- | --- |
| `events`, `sections`, `seat_rows`, `seats`, `promotions` | The venue and all its rules |
| `bookings` | Status, hold times and the fixed price breakdown |
| `booking_seats` | Seats of a booking with their net price. `active` means "owns the seat now" |
| `payments`, `refunds`, `webhook_deliveries` | Money, and every authentic webhook received |
| `tickets`, `outbox_jobs` | One ticket per seat, and jobs waiting to be queued |
| `users`, `refresh_tokens` | Accounts and sessions |

### Constraints and indexes

| Rule | What enforces it |
| --- | --- |
| One owner per seat | Unique index on `booking_seats (seat_id) WHERE active` |
| One hold per idempotency key | Unique `(user_id, idempotency_key)` |
| One ticket per seat | Unique `tickets (booking_seat_id)` |
| One full refund per payment | Unique `refunds (payment_id)` |
| Legal state changes only | Trigger `bookings_transition` |
| Webhook history is never changed | Trigger `webhook_deliveries_append_only` |
| Amounts add up, payable is whole BDT | `CHECK` constraints |

Report indexes and their effect are in [PERFORMANCE.md](PERFORMANCE.md). Partial indexes, checks and triggers are written in SQL migrations because Prisma's schema language cannot express them.

## Sign-in

JWT in cookies. The access token lasts 15 minutes. The refresh token lasts 7 days, works once, and is stored only as a hash.

- **Why JWT:** the API and the WebSocket server can check a request without a database read, which matters when many people open one map.
- **Where the browser keeps it:** in `HttpOnly`, `SameSite=Lax` cookies, so page scripts cannot read it. State-changing requests from another origin are refused.
- **The cost:** a stolen access token stays valid until it expires, up to 15 minutes.

## Trade-offs

- Locking whole rows makes two buyers in the same row wait for each other for a few milliseconds. In return, the lonely-seat rule is always correct.
- Every seat change updates the event row to number the messages, so changes to one event commit one after another. This is the first limit under very heavy load (see D7).
- The coupon can change until payment starts. The price still uses the moment of the hold.
- "Seats sold" in a report means sold in the chosen dates and not cancelled since. Revenue is what customers paid; refunds are shown beside it.
- Halls above 20,000 seats are not drawn as one map.
- `API_URL` and `NEXT_PUBLIC_WS_URL` are fixed when the web image is built. The WebSocket must be on the same site as the web app, because it uses the session cookie.

## Scope and unfinished work

- The assessment uses a simulated gateway. Refunds are calculated and recorded for the organizer. No real money moves.
- The optional waiting list and hosted demo are still outstanding.
- Password resets and email delivery are outside the current scope.

## Hours spent

Estimated effort across December 26–27 was about 23 hours. I did not track the exact time.
