# EventX Event Management

EventX is an event booking application with a React/Vite frontend and an Express API backed by MySQL. The backend manages event and venue creation, seat locking, booking confirmation and cancellation, ticket validation, waitlists, and ticket transfers.

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the four-layer system architecture, end-to-end workflows, step-by-step authentication and authorization, data relationships, the [architecture diagram](docs/eventx-architecture.svg), and the [authentication flow diagram](docs/eventx-auth-flow.svg).

- `frontend/`: React application built with Vite.
- `backend/src/app.js`: Express API and route registration.
- `backend/src/controllers/`: event, booking, seat-lock, ticket, waitlist, and account workflows.
- `backend/src/config/venueConfig.json`: default venue layout and tier prices.
- `backend/src/config/venues/`: sample layouts suitable for event-specific `venueLayout` input.
- MySQL: persistent events, seats, seat locks, bookings, booking seats, tickets, users, and waitlist entries.

Booking confirmation consumes active seat locks in a database transaction and creates booking seats and tickets as one operation. An upcoming booking can be cancelled only before its event starts and only when none of its tickets has been used. Cancellation releases eligible seats and offers them to waitlisted customers within the same transaction.

## Setup

Requirements: Node.js, npm, and MySQL 8.0 or later.

1. Create an empty database and initialize its tables from `backend/schema.sql`:

   ```powershell
   cd backend
   mysql -h localhost -u your_db_user -p -e "CREATE DATABASE your_eventx_database CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
   Get-Content .\schema.sql | mysql -h localhost -u your_db_user -p your_eventx_database
   ```

2. Copy `backend/.env.example` to `backend/.env` and set `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET`, and `TICKET_HMAC_SECRET`:

   ```powershell
   Copy-Item .env.example .env
   ```

   `PORT` defaults to `5000`; `FRONTEND_URL` defaults to `http://localhost:5173` in development and accepts comma-separated exact origins. Production requires HTTPS frontend origins and distinct, non-placeholder signing secrets of at least 32 bytes. The API exits with a list of missing required variables if its configuration is incomplete.

3. Install backend dependencies and start the API:

   ```powershell
   npm install
   npm run dev
   ```

4. In another terminal, copy `frontend/.env.example` to `frontend/.env`, then install and start the frontend:

   ```powershell
   cd frontend
   Copy-Item .env.example .env
   npm install
   npm run dev
   ```

`GET /api/health` is a process liveness check. `GET /api/ready` checks database connectivity and returns HTTP 503 when the database is unavailable.
Unexpected booking, ticket, and waitlist failures keep their existing response fields but return a generic `error` value instead of exposing internal exception text. Booking-cancellation waitlist promotion objects omit the promoted customer's user ID and internal seat-lock ID.

### Production hosting configuration

- **Vercel frontend:** set `VITE_API_URL` to the deployed backend HTTPS URL ending in `/api`; production builds fail if it is missing or points to HTTP/localhost.
- **Render backend:** use the `backend` root directory, `npm install` as the build command, and `npm start` as the start command. Set `NODE_ENV=production`, `FRONTEND_URL` to the exact Vercel HTTPS origin (comma-separated if more than one), the database connection variables, and independent `JWT_SECRET` and `TICKET_HMAC_SECRET` values. Generate both secrets as random values of at least 32 bytes; do not use the example placeholders.
- Configure the Render health check with `/api/ready` when it should require MySQL availability, or `/api/health` when checking only that the API process is alive.
- **Railway MySQL:** allow connections from the Render service, provide its host, user, password, and database name to the backend, and import `backend/schema.sql` into a fresh database before starting the API. For an existing database, apply the migrations required by the deployed code before release.

EventX's booking confirmation is a free reservation demo; its test-mode simulation does not charge money.

### Backend tests

The backend integration tests require an explicitly configured, dedicated MySQL test database and refuse to run when `TEST_DB_NAME` is missing or matches `DB_NAME`. Create and initialize that test database before running the full suite. Integration tests insert generated fixture rows and do not clear or recreate tables. If `eventx_test` already exists, choose a different initialized test database and set `TEST_DB_NAME` to that name:

```powershell
mysql -h localhost -u your_db_user -p -e "CREATE DATABASE eventx_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
Get-Content .\schema.sql | mysql -h localhost -u your_db_user -p eventx_test
$env:TEST_DB_NAME = "eventx_test"
npm test
```

Run these commands from `backend`. The integration tests use the connection credentials in `backend/.env` and connect only to the explicitly named `TEST_DB_NAME`. They insert generated fixtures into that database but do not migrate, clear, or recreate its tables. Authentication middleware unit tests can run without MySQL with `node --test test/authMiddleware.test.js`.

### Schema verification

`backend/schema.sql` defines the current fresh-database structure, including ticket-transfer booking references, waitlist offer linkage, and the required foreign keys. It also includes `users.token_version`, which revokes stale sessions. It is a fresh-database script: dump-specific `AUTO_INCREMENT` counters and any existing data are omitted.

Bookings use `CONFIRMED` and `CANCELLED`; `COMPLETED` is an event status, not a booking status. Event transitions are enforced by the backend: drafts may be published or cancelled; published events may be cancelled or completed, and may return to draft only before bookings or active locks exist. Cancelled and completed events are terminal. An event cannot be marked completed before its start time.

## API overview

All paths below are relative to the API origin. Authenticated requests must include the JWT in the `Authorization` header using the `Bearer` scheme.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Register a customer |
| `POST` | `/api/auth/login` | Sign in and receive a JWT |
| `GET` | `/api/events` | List published events |
| `POST` | `/api/events` | Create an event and its seats (staff/admin) |
| `PATCH` | `/api/events/:eventId` | Update event details or a permitted lifecycle status (staff/admin) |
| `GET` | `/api/events/:eventId/seats` | Read event seats |
| `POST` | `/api/events/:eventId/seats/:seatId/lock` | Temporarily lock an available seat |
| `POST` | `/api/bookings/confirm` | Confirm a seat lock; supports `lockId` or `lockIds` |
| `GET` | `/api/bookings/my-bookings` | Read the authenticated customer's bookings |
| `PATCH` | `/api/bookings/:bookingId/cancel` | Cancel a confirmed booking |
| `POST` | `/api/tickets` | Create a ticket for a confirmed booking seat |
| `GET` | `/api/tickets/my` | Read the authenticated customer's tickets |
| `POST` | `/api/tickets/verify` | Verify a ticket (staff/admin) |
| `POST` | `/api/tickets/transfer` | Initiate a ticket transfer |
| `POST` | `/api/tickets/transfer/:transferId/accept` | Accept a pending transfer (recipient only) |
| `POST` | `/api/tickets/transfer/:transferId/reject` | Reject/cancel a pending transfer (either party) |
| `POST` | `/api/waitlist/:eventId` | Join a sold-out event's waitlist |
| `GET` | `/api/waitlist/my` | Read the authenticated customer's waitlist entries |
| `POST` | `/api/waitlist/:waitlistId/accept` | Accept the authenticated customer's own active offer; creates a free confirmed reservation |
| `POST` | `/api/waitlist/:eventId/promote` | Promote the next waiter (staff/admin) |

## Venue layouts and pricing

When `venueLayout` is omitted from `POST /api/events`, the backend uses `backend/src/config/venueConfig.json`. Its default tiers are VIP (rows A-B, ₹1000), PREMIUM (rows C-E, ₹750), and REGULAR (rows F-J, ₹500).

An event can instead provide a complete layout in its request body:

```json
{
  "name": "Community Conference",
  "venueName": "Conference Hall",
  "eventDate": "2035-06-15T20:00:00",
  "venueLayout": {
    "rows": 3,
    "seatsPerRow": 8,
    "sections": [
      { "name": "FRONT", "rows": ["A"], "price": 1000 },
      { "name": "MIDDLE", "rows": ["B"], "price": 650 },
      { "name": "BACK", "rows": ["C"], "price": 350 }
    ]
  }
}
```

Rows must be between 1 and 26 and seats per row between 1 and 50. Sections must cover each generated row exactly once, and each section needs a non-empty name and a positive numeric price. Sample definitions are in [amphitheater.json](backend/src/config/venues/amphitheater.json) and [conference_hall.json](backend/src/config/venues/conference_hall.json); send their JSON contents as `venueLayout` when creating an event.

## Ticket transfers

Transfers use two authenticated steps:

1. The current ticket owner posts `{ "ticketId": 123, "recipientEmail": "recipient@example.test" }` to `/api/tickets/transfer`. The recipient must already have an account. In one transaction, the ticket changes from `VALID` to `PENDING_TRANSFER` and a `PENDING` transfer row is created.
2. The intended recipient accepts via `/api/tickets/transfer/:transferId/accept`. A single transaction creates the recipient's confirmed booking, reassigns the booking-seat row, restores the ticket to `VALID`, and completes the transfer. No intermediate committed state assigns the ticket to both users or neither.

Either party can reject a pending transfer using `/api/tickets/transfer/:transferId/reject`; the sender retains the ticket and it returns to `VALID`. Accept/reject races serialize on the transfer row, so only one transition can succeed.

Cancelling the owning booking or event also cancels the pending ticket and marks its transfer `REJECTED` in the same transaction.

Transfer records retain their source booking and, after acceptance, recipient booking references. The sender's original booking total remains historical reservation data; the transfer does not process a payment.

Customers can accept only their own active waitlist offer through `/api/waitlist/:waitlistId/accept`. Offers last five minutes. Acceptance immediately confirms a free reservation; expiry releases the seat and offers it to the next waiter when the event is still published and upcoming. The offer response does not expose internal seat-lock IDs.

Event cancellation marks waiting and notified waitlist entries as cancelled, expires active locks, and cancels confirmed reservations. It creates no refund request: the free reservation demo does not charge customers.

For an existing database, apply [20261122_ticket_transfers.sql](backend/migrations/20261122_ticket_transfers.sql), [20261230_user_token_version.sql](backend/migrations/20261230_user_token_version.sql), and then [20270101_phase2_integrity.sql](backend/migrations/20270101_phase2_integrity.sql) before deploying this version. Back up the database and review the Phase 2 migration preflight checks first; it stops on orphaned records and ambiguous notified offers, does not delete data, and backfills source-booking references only for pending transfers whose current ownership is unambiguous. Legacy completed transfers cannot have their original booking reconstructed safely and therefore retain a `NULL` source-booking reference. Existing JWTs without a token version will be rejected after deployment, so users must sign in again.

## Verification results

| Check | Result |
|---|---|
| Backend unit and safe HTTP tests | PASS — 18/18; excludes MySQL integration tests |
| MySQL-backed Phase 2 integration tests | Not run — no explicit `TEST_DB_NAME` is configured; schema was not migrated or modified |
| Frontend tests | PASS — 5/5 |
| Frontend lint | PASS — `npm run lint` |
| Frontend production build | PASS with configured placeholder API base URL; Vite warns that a minified chunk exceeds 500 kB |
