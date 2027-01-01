require("dotenv").config();

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");

const configuredDatabase = process.env.DB_NAME;
const testDatabase = process.env.TEST_DB_NAME;

if (
    !testDatabase
) {
    throw new Error(
        "Set TEST_DB_NAME to an explicitly provisioned dedicated integration-test database."
    );
}

if (
    configuredDatabase &&
    configuredDatabase.toLowerCase() === testDatabase.toLowerCase()
) {
    throw new Error(
        "TEST_DB_NAME must be different from DB_NAME in backend/.env."
    );
}

process.env.DB_NAME = testDatabase;

const app = require("../src/app");
const pool = require("../src/config/db");
const validateEnv = require("../src/config/validateEnv");
const { getFrontendOrigins } = require("../src/config/frontendOrigins");

let server;
let apiUrl;

async function createTestUser(role = "CUSTOMER") {
    const email = `phase2-${crypto.randomUUID()}@example.test`;
    const password = "phase2-test-password";
    const passwordHash = await bcrypt.hash(password, 12);
    const [userResult] = await pool.execute(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
        ["Phase 2 Test User", email, passwordHash, role]
    );
    const response = await fetch(`${apiUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return { id: userResult.insertId, email, token: (await response.json()).token };
}

async function createTestEvent({ status = "PUBLISHED", daysFromNow = 2, seatCount = 1 } = {}) {
    const eventDate = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 19)
        .replace("T", " ");
    const [result] = await pool.execute(
        `INSERT INTO events
         (name, description, venue_name, event_date, total_seats, venue_layout_json, status)
         VALUES (?, NULL, 'Phase 2 Test Hall', ?, ?, ?, ?)`,
        [
            `Phase 2 Event ${crypto.randomUUID()}`,
            eventDate,
            seatCount,
            JSON.stringify({
                rows: 1,
                seatsPerRow: 1,
                sections: [{ name: "BALCONY EAST", rows: ["A"], price: 0 }]
            }),
            status
        ]
    );
    return result.insertId;
}

async function createTestSeat(eventId, status = "AVAILABLE") {
    const seatNumber = `A${crypto.randomInt(1, 1000000)}`;
    const [result] = await pool.execute(
        `INSERT INTO seats
         (event_id, seat_number, section, row_label, seat_label, price, status)
         VALUES (?, ?, 'BALCONY EAST', 'A', ?, 0.00, ?)`,
        [eventId, seatNumber, seatNumber.slice(1), status]
    );
    return { id: result.insertId, seatNumber };
}

async function createTestBooking(userId, eventId, seat, ticketStatus = "VALID") {
    const reference = `EVT-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const [bookingResult] = await pool.execute(
        `INSERT INTO bookings
         (user_id, event_id, booking_reference, total_amount, status)
         VALUES (?, ?, ?, 0.00, 'CONFIRMED')`,
        [userId, eventId, reference]
    );
    const [bookingSeatResult] = await pool.execute(
        "INSERT INTO booking_seats (booking_id, seat_id, price) VALUES (?, ?, 0.00)",
        [bookingResult.insertId, seat.id]
    );
    const unique = crypto.randomUUID();
    await pool.execute(
        `INSERT INTO tickets (booking_seat_id, ticket_code, qr_nonce, status)
         VALUES (?, ?, ?, ?)`,
        [bookingSeatResult.insertId, `EVX-${unique}`, unique, ticketStatus]
    );
    return {
        id: bookingResult.insertId,
        bookingSeatId: bookingSeatResult.insertId
    };
}

async function createWaitlistOffer(eventId, userId, seatId, expiresAt) {
    const lockId = crypto.randomUUID();
    await pool.execute(
        `INSERT INTO seat_locks (id, seat_id, user_id, expires_at, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [lockId, seatId, userId, expiresAt]
    );
    const [result] = await pool.execute(
        `INSERT INTO waitlist
         (event_id, user_id, status, position, notified_at, seat_lock_id)
         VALUES (?, ?, 'NOTIFIED', 1, CURRENT_TIMESTAMP, ?)`,
        [eventId, userId, lockId]
    );
    return { id: result.insertId, lockId };
}

async function requestWithToken(path, token, method = "GET", body) {
    return fetch(`${apiUrl}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}

before(async () => {
    validateEnv();

    const [rows] = await pool.query("SELECT DATABASE() AS database_name");
    assert.equal(rows[0].database_name, testDatabase);

    server = app.listen(0);
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    apiUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
    await pool.end();
});

test("required environment validation names missing keys", () => {
    assert.throws(
        () => validateEnv({}),
        error => {
            assert.match(error.message, /DB_HOST/);
            assert.match(error.message, /TICKET_HMAC_SECRET/);
            return true;
        }
    );
});

test("server startup fails clearly when required variables are absent", () => {
    const result = spawnSync(
        process.execPath,
        [path.resolve(__dirname, "../src/server.js")],
        {
            cwd: os.tmpdir(),
            env: { PATH: process.env.PATH || "" },
            encoding: "utf8",
            timeout: 5000
        }
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing required environment variables/);
    assert.match(result.stderr, /DB_HOST/);
    assert.match(result.stderr, /TICKET_HMAC_SECRET/);
});

test("health endpoint responds", async () => {
    const response = await fetch(`${apiUrl}/health`);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        success: true,
        message: "EventX API is running"
    });
});

test("CORS advertises only the configured frontend origin", async () => {
    const [allowedOrigin] = getFrontendOrigins();
    const allowedResponse = await fetch(`${apiUrl}/health`, {
        headers: { Origin: allowedOrigin }
    });
    const deniedResponse = await fetch(`${apiUrl}/health`, {
        headers: { Origin: "http://unapproved.example" }
    });

    assert.equal(
        allowedResponse.headers.get("access-control-allow-origin"),
        allowedOrigin
    );
    assert.equal(deniedResponse.headers.get("access-control-allow-origin"), null);
});

test("events endpoint reads the initialized test database", async () => {
    const response = await fetch(`${apiUrl}/events`);

    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
});

test("test database enforces the Phase 2 transfer, refund, notification, and waitlist foreign keys", async () => {
    const [constraints] = await pool.execute(
        `SELECT table_name AS table_name,
                constraint_name AS constraint_name,
                delete_rule AS delete_rule
         FROM information_schema.referential_constraints
         WHERE constraint_schema = DATABASE()
           AND constraint_name IN (
               'fk_ticket_transfers_ticket',
               'fk_ticket_transfers_sender',
               'fk_ticket_transfers_recipient',
               'fk_ticket_transfers_source_booking',
               'fk_ticket_transfers_recipient_booking',
               'fk_refund_requests_booking',
               'fk_refund_requests_user',
               'fk_refund_requests_event',
               'fk_event_notifications_user',
               'fk_event_notifications_event',
               'fk_event_notifications_booking',
               'fk_waitlist_seat_lock'
           )`
    );
    const deleteRules = new Map(
        constraints.map(row => [row.constraint_name, row.delete_rule])
    );

    for (const name of [
        "fk_ticket_transfers_ticket",
        "fk_ticket_transfers_sender",
        "fk_ticket_transfers_recipient",
        "fk_ticket_transfers_source_booking",
        "fk_ticket_transfers_recipient_booking",
        "fk_refund_requests_booking",
        "fk_refund_requests_user",
        "fk_refund_requests_event"
    ]) {
        assert.equal(deleteRules.get(name), "RESTRICT", `${name} should preserve audit history`);
    }
    for (const name of [
        "fk_event_notifications_user",
        "fk_event_notifications_event",
        "fk_event_notifications_booking"
    ]) {
        assert.equal(deleteRules.get(name), "CASCADE", `${name} should remove dependent notifications`);
    }
    assert.equal(deleteRules.get("fk_waitlist_seat_lock"), "SET NULL");

    const passwordHash = await bcrypt.hash("phase2-fk-test-password", 12);
    const [sender] = await pool.execute(
        "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
        ["FK Sender", `fk-sender-${crypto.randomUUID()}@example.test`, passwordHash]
    );
    const [recipient] = await pool.execute(
        "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
        ["FK Recipient", `fk-recipient-${crypto.randomUUID()}@example.test`, passwordHash]
    );
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "BOOKED");
    const booking = await createTestBooking(sender.insertId, eventId, seat);
    const [tickets] = await pool.execute(
        "SELECT id FROM tickets WHERE booking_seat_id = ?",
        [booking.bookingSeatId]
    );
    const [transfer] = await pool.execute(
        `INSERT INTO ticket_transfers
         (ticket_id, sender_user_id, recipient_user_id, status)
         VALUES (?, ?, ?, 'PENDING')`,
        [tickets[0].id, sender.insertId, recipient.insertId]
    );
    const missingId = 9000000000000000;

    await assert.rejects(
        pool.execute(
            "UPDATE ticket_transfers SET source_booking_id = ? WHERE id = ?",
            [missingId, transfer.insertId]
        ),
        error => error.code === "ER_NO_REFERENCED_ROW_2"
    );
    await assert.rejects(
        pool.execute(
            `INSERT INTO refund_requests (booking_id, user_id, event_id, amount)
             VALUES (?, ?, ?, 0.00)`,
            [missingId, sender.insertId, eventId]
        ),
        error => error.code === "ER_NO_REFERENCED_ROW_2"
    );
    await assert.rejects(
        pool.execute(
            `INSERT INTO event_notifications
             (user_id, event_id, booking_id, type, title, message)
             VALUES (?, ?, ?, 'TEST', 'Test', 'Test')`,
            [sender.insertId, eventId, missingId]
        ),
        error => error.code === "ER_NO_REFERENCED_ROW_2"
    );
    await assert.rejects(
        pool.execute(
            `INSERT INTO waitlist
             (event_id, user_id, status, position, seat_lock_id)
             VALUES (?, ?, 'WAITING', 1, ?)`,
            [eventId, recipient.insertId, crypto.randomUUID()]
        ),
        error => error.code === "ER_NO_REFERENCED_ROW_2"
    );
});

test("InnoDB rolls back earlier writes when a later foreign-key operation fails", async () => {
    const email = `phase2-rollback-${crypto.randomUUID()}@example.test`;
    const connection = await pool.getConnection();
    let transactionStarted = false;

    try {
        await connection.beginTransaction();
        transactionStarted = true;
        await connection.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
            ["Rollback Test", email, "test-only-hash"]
        );
        await assert.rejects(
            connection.execute(
                `INSERT INTO event_notifications
                 (user_id, event_id, booking_id, type, title, message)
                 VALUES (LAST_INSERT_ID(), 9000000000000000, 9000000000000000, 'ROLLBACK', 'Test', 'Test')`
            ),
            error => error.code === "ER_NO_REFERENCED_ROW_2"
        );
        await connection.rollback();
        transactionStarted = false;

        const [users] = await pool.execute(
            "SELECT id FROM users WHERE email = ?",
            [email]
        );
        assert.equal(users.length, 0);
    } finally {
        if (transactionStarted) {
            await connection.rollback();
        }
        connection.release();
    }
});

test("registration validates names and profile password changes revoke old tokens", async () => {
    const longNameResponse = await fetch(`${apiUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name: "N".repeat(101),
            email: "long-name@example.test",
            password: "valid-password"
        })
    });
    assert.equal(longNameResponse.status, 400);

    const email = `customer-${crypto.randomUUID()}@example.test`;
    const password = "initial-password";
    const registerResponse = await fetch(`${apiUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Integration Customer", email, password })
    });
    assert.equal(registerResponse.status, 201);

    const loginResponse = await fetch(`${apiUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
    });
    assert.equal(loginResponse.status, 200);
    const login = await loginResponse.json();

    const profileResponse = await fetch(`${apiUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${login.token}` }
    });
    assert.equal(profileResponse.status, 200);

    const passwordResponse = await fetch(`${apiUrl}/auth/change-password`, {
        method: "PATCH",
        headers: {
            Authorization: `Bearer ${login.token}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            currentPassword: password,
            newPassword: "changed-password"
        })
    });
    assert.equal(passwordResponse.status, 200);

    const oldTokenResponse = await fetch(`${apiUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${login.token}` }
    });
    assert.equal(oldTokenResponse.status, 401);
});

test("concurrent seat locks allow exactly one customer to hold a seat", async () => {
    const email = `lock-${crypto.randomUUID()}@example.test`;
    const passwordHash = await bcrypt.hash("lock-password", 12);
    const [userResult] = await pool.execute(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'CUSTOMER')",
        ["Lock Customer", email, passwordHash]
    );
    const customerId = userResult.insertId;

    const [eventResult] = await pool.execute(
        `INSERT INTO events
         (name, description, venue_name, event_date, total_seats, venue_layout_json, status)
         VALUES (?, NULL, 'Test Hall', DATE_ADD(NOW(), INTERVAL 1 DAY), 1, ?, 'PUBLISHED')`,
        ["Concurrent Lock Event", JSON.stringify({ rows: 1, seatsPerRow: 1, sections: [{ name: "REGULAR", rows: ["A"], price: 100 }] })]
    );
    const eventId = eventResult.insertId;

    const [seatResult] = await pool.execute(
        `INSERT INTO seats
         (event_id, seat_number, section, row_label, seat_label, price, status)
         VALUES (?, 'A1', 'REGULAR', 'A', '1', 100.00, 'AVAILABLE')`,
        [eventId]
    );
    const seatId = seatResult.insertId;

    const loginResponse = await fetch(`${apiUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "lock-password" })
    });
    assert.equal(loginResponse.status, 200);
    const login = await loginResponse.json();

    const secondCustomerEmail = `lock-second-${crypto.randomUUID()}@example.test`;
    const secondPasswordHash = await bcrypt.hash("lock-password", 12);
    await pool.execute(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'CUSTOMER')",
        ["Second Lock Customer", secondCustomerEmail, secondPasswordHash]
    );
    const secondLoginResponse = await fetch(`${apiUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: secondCustomerEmail, password: "lock-password" })
    });
    const secondLogin = await secondLoginResponse.json();

    const lockRequests = [login.token, secondLogin.token].map(token => fetch(
        `${apiUrl}/events/${eventId}/seats/${seatId}/lock`,
        { method: "POST", headers: { Authorization: `Bearer ${token}` } }
    ));
    const lockResponses = await Promise.all(lockRequests);
    assert.equal(lockResponses.filter(response => response.status === 201).length, 1);
    assert.equal(lockResponses.filter(response => response.status === 409).length, 1);

    assert.ok(customerId > 0);
});

test("waitlist offers are private and concurrent acceptance creates one booking", async () => {
    const offerOwner = await createTestUser();
    const otherCustomer = await createTestUser();
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "HELD");
    const { id: offerId, lockId } = await createWaitlistOffer(
        eventId,
        offerOwner.id,
        seat.id,
        new Date(Date.now() + 5 * 60 * 1000)
    );

    const privateAttempt = await requestWithToken(
        `/waitlist/${offerId}/accept`,
        otherCustomer.token,
        "POST"
    );
    assert.equal(privateAttempt.status, 404);

    const responses = await Promise.all([
        requestWithToken(`/waitlist/${offerId}/accept`, offerOwner.token, "POST"),
        requestWithToken(`/waitlist/${offerId}/accept`, offerOwner.token, "POST")
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    const successResponse = responses.find(response => response.status === 201);
    const successBody = await successResponse.json();
    assert.equal(successBody.success, true);
    assert.equal(JSON.stringify(successBody).includes(lockId), false);

    const [waitlistRows] = await pool.execute(
        "SELECT status FROM waitlist WHERE id = ?",
        [offerId]
    );
    const [bookingRows] = await pool.execute(
        "SELECT id FROM bookings WHERE user_id = ? AND event_id = ?",
        [offerOwner.id, eventId]
    );
    assert.equal(waitlistRows[0].status, "FULFILLED");
    assert.equal(bookingRows.length, 1);
});

test("expired waitlist acceptance releases its seat and promotes the next customer", async () => {
    const expiredOwner = await createTestUser();
    const nextCustomer = await createTestUser();
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "HELD");
    const { id: expiredOfferId } = await createWaitlistOffer(
        eventId,
        expiredOwner.id,
        seat.id,
        new Date(Date.now() - 60 * 1000)
    );
    await pool.execute(
        `INSERT INTO waitlist (event_id, user_id, status, position)
         VALUES (?, ?, 'WAITING', 2)`,
        [eventId, nextCustomer.id]
    );

    const response = await requestWithToken(
        `/waitlist/${expiredOfferId}/accept`,
        expiredOwner.token,
        "POST"
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /expired/i);

    const [entries] = await pool.execute(
        "SELECT user_id, status, seat_lock_id FROM waitlist WHERE event_id = ? ORDER BY position",
        [eventId]
    );
    const [seats] = await pool.execute(
        "SELECT status FROM seats WHERE id = ?",
        [seat.id]
    );
    assert.equal(entries[0].status, "EXPIRED");
    assert.equal(entries[1].user_id, nextCustomer.id);
    assert.equal(entries[1].status, "NOTIFIED");
    assert.ok(entries[1].seat_lock_id);
    assert.equal(seats[0].status, "HELD");

    for (const status of ["CANCELLED", "COMPLETED"]) {
        const closedEventId = await createTestEvent({
            status,
            daysFromNow: status === "COMPLETED" ? -1 : 2
        });
        const admin = await createTestUser("ADMIN");
        const promotionResponse = await requestWithToken(
            `/waitlist/${closedEventId}/promote`,
            admin.token,
            "POST"
        );
        assert.equal(promotionResponse.status, 409);
    }
});

test("backend enforces event transitions and cancellation ends waitlist without refunds", async () => {
    const admin = await createTestUser("ADMIN");
    const customer = await createTestUser();
    const eventId = await createTestEvent({ status: "DRAFT", seatCount: 2 });

    const completeDraftResponse = await requestWithToken(
        `/events/${eventId}`,
        admin.token,
        "PATCH",
        { status: "COMPLETED" }
    );
    assert.equal(completeDraftResponse.status, 409);

    const publishResponse = await requestWithToken(
        `/events/${eventId}`,
        admin.token,
        "PATCH",
        { status: "PUBLISHED" }
    );
    assert.equal(publishResponse.status, 200);

    const prematureCompletionResponse = await requestWithToken(
        `/events/${eventId}`,
        admin.token,
        "PATCH",
        { status: "COMPLETED" }
    );
    assert.equal(prematureCompletionResponse.status, 409);

    const seat = await createTestSeat(eventId, "BOOKED");
    const booking = await createTestBooking(customer.id, eventId, seat);
    await pool.execute(
        `INSERT INTO waitlist (event_id, user_id, status, position)
         VALUES (?, ?, 'WAITING', 1)`,
        [eventId, customer.id]
    );
    const notifiedWaiter = await createTestUser();
    const heldSeat = await createTestSeat(eventId, "HELD");
    const { lockId } = await createWaitlistOffer(
        eventId,
        notifiedWaiter.id,
        heldSeat.id,
        new Date(Date.now() + 5 * 60 * 1000)
    );

    const unpublishResponse = await requestWithToken(
        `/events/${eventId}`,
        admin.token,
        "PATCH",
        { status: "DRAFT" }
    );
    assert.equal(unpublishResponse.status, 409);

    const cancelResponse = await requestWithToken(
        `/events/${eventId}`,
        admin.token,
        "PATCH",
        { status: "CANCELLED" }
    );
    assert.equal(cancelResponse.status, 200);
    const cancellation = (await cancelResponse.json()).cancellation;
    assert.equal(cancellation.waitlistEntriesCancelled, 2);
    assert.equal(cancellation.refundRequestsCreated, 0);
    assert.equal(cancellation.refundStatus, "NOT_APPLICABLE");

    const promotionAfterCancellation = await requestWithToken(
        `/waitlist/${eventId}/promote`,
        admin.token,
        "POST"
    );
    assert.equal(promotionAfterCancellation.status, 409);

    const [waitlistRows] = await pool.execute(
        "SELECT status FROM waitlist WHERE event_id = ? ORDER BY position",
        [eventId]
    );
    const [lockRows] = await pool.execute(
        "SELECT status FROM seat_locks WHERE id = ?",
        [lockId]
    );
    const [refundRows] = await pool.execute(
        "SELECT id FROM refund_requests WHERE booking_id = ?",
        [booking.id]
    );
    assert.deepEqual(waitlistRows.map(row => row.status), ["CANCELLED", "CANCELLED"]);
    assert.equal(lockRows[0].status, "EXPIRED");
    assert.equal(refundRows.length, 0);
});

test("booking cancellation rejects used tickets and events that have started", async () => {
    const customer = await createTestUser();
    const usedEventId = await createTestEvent();
    const usedSeat = await createTestSeat(usedEventId, "BOOKED");
    const usedBooking = await createTestBooking(customer.id, usedEventId, usedSeat, "USED");

    const usedResponse = await requestWithToken(
        `/bookings/${usedBooking.id}/cancel`,
        customer.token,
        "PATCH"
    );
    assert.equal(usedResponse.status, 409);

    const pastEventId = await createTestEvent({ daysFromNow: -1 });
    const pastSeat = await createTestSeat(pastEventId, "BOOKED");
    const pastBooking = await createTestBooking(customer.id, pastEventId, pastSeat);
    const pastResponse = await requestWithToken(
        `/bookings/${pastBooking.id}/cancel`,
        customer.token,
        "PATCH"
    );
    assert.equal(pastResponse.status, 409);

    const [bookings] = await pool.execute(
        "SELECT status FROM bookings WHERE id IN (?, ?) ORDER BY id",
        [usedBooking.id, pastBooking.id]
    );
    assert.deepEqual(bookings.map(booking => booking.status), ["CONFIRMED", "CONFIRMED"]);
});

test("cancelling an upcoming free reservation releases seats and promotes a waiter", async () => {
    const owner = await createTestUser();
    const waiter = await createTestUser();
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "BOOKED");
    const booking = await createTestBooking(owner.id, eventId, seat);
    await pool.execute(
        `INSERT INTO waitlist (event_id, user_id, status, position)
         VALUES (?, ?, 'WAITING', 1)`,
        [eventId, waiter.id]
    );

    const response = await requestWithToken(
        `/bookings/${booking.id}/cancel`,
        owner.token,
        "PATCH"
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.waitlistPromotion.status, "NOTIFIED");
    assert.equal(Object.prototype.hasOwnProperty.call(body.waitlistPromotion, "userId"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(body.waitlistPromotion, "lockId"), false);

    const [seatRows] = await pool.execute(
        "SELECT status FROM seats WHERE id = ?",
        [seat.id]
    );
    const [waitlistRows] = await pool.execute(
        "SELECT status, seat_lock_id FROM waitlist WHERE event_id = ?",
        [eventId]
    );
    assert.equal(seatRows[0].status, "HELD");
    assert.equal(waitlistRows[0].status, "NOTIFIED");
    assert.ok(waitlistRows[0].seat_lock_id);
});

test("ticket transfer acceptance preserves source and recipient booking history", async () => {
    const sender = await createTestUser();
    const recipient = await createTestUser();
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "BOOKED");
    const booking = await createTestBooking(sender.id, eventId, seat);
    const [ticketRows] = await pool.execute(
        "SELECT id FROM tickets WHERE booking_seat_id = ?",
        [booking.bookingSeatId]
    );
    const transferResponse = await requestWithToken(
        "/tickets/transfer",
        sender.token,
        "POST",
        { ticketId: ticketRows[0].id, recipientEmail: recipient.email }
    );
    assert.equal(transferResponse.status, 201);
    const transferId = (await transferResponse.json()).transfer.id;

    const duplicateResponse = await requestWithToken(
        "/tickets/transfer",
        sender.token,
        "POST",
        { ticketId: ticketRows[0].id, recipientEmail: recipient.email }
    );
    assert.equal(duplicateResponse.status, 409);

    const acceptResponses = await Promise.all([
        requestWithToken(`/tickets/transfer/${transferId}/accept`, recipient.token, "POST"),
        requestWithToken(`/tickets/transfer/${transferId}/accept`, recipient.token, "POST")
    ]);
    assert.deepEqual(acceptResponses.map(response => response.status).sort(), [200, 409]);
    const acceptResponse = acceptResponses.find(response => response.status === 200);
    assert.equal(acceptResponse.status, 200);
    const accepted = (await acceptResponse.json()).transfer;
    const [historyRows] = await pool.execute(
        `SELECT source_booking_id, recipient_booking_id, status
         FROM ticket_transfers WHERE id = ?`,
        [transferId]
    );
    const [seatOwnerRows] = await pool.execute(
        `SELECT b.id, b.user_id
         FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
         WHERE bs.id = ?`,
        [booking.bookingSeatId]
    );
    assert.equal(historyRows[0].source_booking_id, booking.id);
    assert.equal(historyRows[0].recipient_booking_id, accepted.bookingId);
    assert.equal(historyRows[0].status, "COMPLETED");
    assert.equal(Number(seatOwnerRows[0].user_id), recipient.id);

    const senderHistoryResponse = await requestWithToken(
        "/tickets/transfer/my",
        sender.token
    );
    const senderHistory = await senderHistoryResponse.json();
    assert.equal(senderHistory.transfers.length, 1);
    assert.equal(senderHistory.transfers[0].sourceBookingId, booking.id);
    assert.equal(senderHistory.transfers[0].recipientBookingId, accepted.bookingId);

    const recipientTicketsResponse = await requestWithToken(
        "/tickets/my",
        recipient.token
    );
    assert.equal(recipientTicketsResponse.status, 200);
    const recipientTickets = (await recipientTicketsResponse.json()).tickets;
    const transferredTicket = recipientTickets.find(ticket => ticket.id === ticketRows[0].id);
    assert.ok(transferredTicket);
    assert.equal(transferredTicket.booking_id, accepted.bookingId);

    const staff = await createTestUser("STAFF");
    const verificationResponse = await requestWithToken(
        "/tickets/verify",
        staff.token,
        "POST",
        { qrData: transferredTicket.qr_data }
    );
    assert.equal(verificationResponse.status, 200);
    assert.equal((await verificationResponse.json()).success, true);
});

test("rejecting a ticket transfer restores its sender-owned ticket", async () => {
    const sender = await createTestUser();
    const recipient = await createTestUser();
    const eventId = await createTestEvent();
    const seat = await createTestSeat(eventId, "BOOKED");
    const booking = await createTestBooking(sender.id, eventId, seat);
    const [ticketRows] = await pool.execute(
        "SELECT id FROM tickets WHERE booking_seat_id = ?",
        [booking.bookingSeatId]
    );
    const response = await requestWithToken(
        "/tickets/transfer",
        sender.token,
        "POST",
        { ticketId: ticketRows[0].id, recipientEmail: recipient.email }
    );
    const transferId = (await response.json()).transfer.id;
    const rejectResponse = await requestWithToken(
        `/tickets/transfer/${transferId}/reject`,
        recipient.token,
        "POST"
    );
    assert.equal(rejectResponse.status, 200);

    const [historyRows] = await pool.execute(
        "SELECT source_booking_id, recipient_booking_id, status FROM ticket_transfers WHERE id = ?",
        [transferId]
    );
    const [ticketRowsAfter] = await pool.execute(
        `SELECT t.status, b.user_id
         FROM tickets t
         JOIN booking_seats bs ON bs.id = t.booking_seat_id
         JOIN bookings b ON b.id = bs.booking_id
         WHERE t.id = ?`,
        [ticketRows[0].id]
    );
    assert.equal(historyRows[0].source_booking_id, booking.id);
    assert.equal(historyRows[0].recipient_booking_id, null);
    assert.equal(historyRows[0].status, "REJECTED");
    assert.equal(ticketRowsAfter[0].status, "VALID");
    assert.equal(Number(ticketRowsAfter[0].user_id), sender.id);
});
