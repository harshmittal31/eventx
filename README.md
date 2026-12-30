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

Booking confirmation consumes active seat locks in a database transaction and creates booking seats and tickets as one operation. Cancellation releases seats and reserves released seats for the earliest waitlisted users within its transaction.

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

   `PORT` defaults to `5000`; `FRONTEND_URL` defaults to `http://localhost:5173`. The API exits with a list of missing required variables if its configuration is incomplete.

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

The API health check is `GET /api/health`.

### Backend tests

The backend integration tests use a separate MySQL database; they refuse to run when `TEST_DB_NAME` matches `DB_NAME`. Create and initialize a dedicated test database before running the full suite. If `eventx_test` already exists, choose a new empty name and set `TEST_DB_NAME` to that name:

```powershell
mysql -h localhost -u your_db_user -p -e "CREATE DATABASE eventx_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
Get-Content .\schema.sql | mysql -h localhost -u your_db_user -p eventx_test
$env:TEST_DB_NAME = "eventx_test"
npm test
```

Run these commands from `backend`. The integration tests use the connection credentials in `backend/.env`, select `TEST_DB_NAME` (default `eventx_test`), and only read from that database. Authentication middleware unit tests can run without MySQL with `node --test test/authMiddleware.test.js`.

### Schema verification

`backend/schema.sql` matches the table definitions in `Eventx_complete_schema.sql` and the ticket-transfer migration, with an additional `users.token_version` column used to revoke stale sessions. It is a fresh-database script: dump-specific `AUTO_INCREMENT` counters and any existing data are omitted; the column types and constraints are taken from those sources rather than guessed.

One existing code/schema mismatch remains: `customerFeatureController` searches for bookings with status `COMPLETED`, while the supplied schema permits only `CONFIRMED` and `CANCELLED`. The current backend does not write `COMPLETED`; decide whether to add that status or remove the query branch before implementing booking completion. The `users.name` column is limited to 100 characters; profile updates enforce this, but registration does not.

## API overview

All paths below are relative to the API origin. Authenticated requests must include the JWT in the `Authorization` header using the `Bearer` scheme.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Register a customer |
| `POST` | `/api/auth/login` | Sign in and receive a JWT |
| `GET` | `/api/events` | List published events |
| `POST` | `/api/events` | Create an event and its seats (staff/admin) |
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

Apply [20261122_ticket_transfers.sql](backend/migrations/20261122_ticket_transfers.sql) before deploying the new endpoints. It creates `ticket_transfers` and widens `tickets.status` to support `PENDING_TRANSFER`.

For an existing database, also apply [20261230_user_token_version.sql](backend/migrations/20261230_user_token_version.sql) once before deploying this version. Existing JWTs do not contain a token version and will be rejected after deployment, so users must sign in again. Password changes and admin role changes revoke that user's existing sessions.

## Verification results

| Check | Result |
|---|---|
| Authentication middleware unit tests | PASS — 4/4 via `node --test test/authMiddleware.test.js` |
| Full backend integration suite | Not run in this security-fix session; requires `backend/.env` and an initialized isolated MySQL test database |
| Backend dependency audit | PASS — `npm audit` reports 0 vulnerabilities |
| Frontend production build | PASS — Vite reports a minified chunk over 500 kB |
| Frontend lint | PASS — `npm run lint` |
