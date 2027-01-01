const crypto = require("crypto");

const OFFER_DURATION_MS = 5 * 60 * 1000;

async function promoteNextWaitlistEntry(connection, eventId, seatId = null) {
    const [eventRows] = await connection.query(
        `SELECT id, status, event_date > CURRENT_TIMESTAMP AS is_upcoming
         FROM events
         WHERE id = ?
         FOR UPDATE`,
        [eventId]
    );

    if (
        !eventRows.length ||
        eventRows[0].status !== "PUBLISHED" ||
        Number(eventRows[0].is_upcoming) !== 1
    ) {
        return { ok: false, reason: "event_unavailable" };
    }

    const [waitlistRows] = await connection.query(
        `SELECT id, event_id, user_id, position
         FROM waitlist
         WHERE event_id = ? AND status = 'WAITING'
         ORDER BY position ASC, id ASC
         LIMIT 1
         FOR UPDATE`,
        [eventId]
    );

    if (!waitlistRows.length) {
        return { ok: false, reason: "no_waiters" };
    }

    const seatQuery = seatId === null
        ? `SELECT id, seat_number, section, price
           FROM seats
           WHERE event_id = ? AND status = 'AVAILABLE'
           ORDER BY id ASC
           LIMIT 1
           FOR UPDATE`
        : `SELECT id, seat_number, section, price
           FROM seats
           WHERE event_id = ? AND id = ? AND status = 'AVAILABLE'
           FOR UPDATE`;
    const seatParameters = seatId === null ? [eventId] : [eventId, seatId];
    const [seatRows] = await connection.query(seatQuery, seatParameters);

    if (!seatRows.length) {
        return { ok: false, reason: "no_available_seat" };
    }

    const waitlistEntry = waitlistRows[0];
    const seat = seatRows[0];
    const lockId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + OFFER_DURATION_MS);

    const [seatUpdate] = await connection.query(
        `UPDATE seats
         SET status = 'HELD'
         WHERE id = ? AND event_id = ? AND status = 'AVAILABLE'`,
        [seat.id, eventId]
    );
    if (seatUpdate.affectedRows !== 1) {
        return { ok: false, reason: "no_available_seat" };
    }

    await connection.query(
        `INSERT INTO seat_locks (id, seat_id, user_id, expires_at, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [lockId, seat.id, waitlistEntry.user_id, expiresAt]
    );

    const [waitlistUpdate] = await connection.query(
        `UPDATE waitlist
         SET status = 'NOTIFIED',
             notified_at = CURRENT_TIMESTAMP,
             seat_lock_id = ?
         WHERE id = ? AND status = 'WAITING'`,
        [lockId, waitlistEntry.id]
    );
    if (waitlistUpdate.affectedRows !== 1) {
        throw new Error("Waitlist entry changed while creating an offer");
    }

    return {
        ok: true,
        promotion: {
            waitlistId: waitlistEntry.id,
            userId: waitlistEntry.user_id,
            eventId: waitlistEntry.event_id,
            position: waitlistEntry.position,
            status: "NOTIFIED",
            seat: {
                id: seat.id,
                seatNumber: seat.seat_number,
                section: seat.section,
                price: seat.price
            },
            lock: {
                id: lockId,
                status: "ACTIVE",
                expiresAt
            }
        }
    };
}

module.exports = promoteNextWaitlistEntry;
