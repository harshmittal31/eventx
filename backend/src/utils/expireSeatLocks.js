const pool = require("../config/db");
const promoteNextWaitlistEntry = require("./promoteNextWaitlistEntry");

const expireSeatLocks = async () => {
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        const [expiredLocks] = await connection.query(
            `SELECT sl.id, sl.seat_id, s.event_id
             FROM seat_locks sl
             JOIN seats s ON s.id = sl.seat_id
             WHERE sl.status = 'ACTIVE'
               AND sl.expires_at <= CURRENT_TIMESTAMP
             ORDER BY s.event_id, sl.id`
        );

        for (const lock of expiredLocks) {
            const [eventRows] = await connection.query(
                `SELECT id, status,
                        event_date > CURRENT_TIMESTAMP AS is_upcoming
                 FROM events
                 WHERE id = ?
                 FOR UPDATE`,
                [lock.event_id]
            );

            const [currentLocks] = await connection.query(
                `SELECT id, seat_id, status, expires_at <= CURRENT_TIMESTAMP AS is_expired
                 FROM seat_locks
                 WHERE id = ?
                 FOR UPDATE`,
                [lock.id]
            );
            if (
                !currentLocks.length ||
                currentLocks[0].status !== "ACTIVE" ||
                Number(currentLocks[0].is_expired) !== 1
            ) {
                continue;
            }

            await connection.query(
                `UPDATE seat_locks
                 SET status = 'EXPIRED'
                 WHERE id = ? AND status = 'ACTIVE'`,
                [lock.id]
            );

            await connection.query(
                `UPDATE waitlist
                 SET status = 'EXPIRED'
                 WHERE seat_lock_id = ? AND status = 'NOTIFIED'`,
                [lock.id]
            );

            const [releasedSeat] = await connection.query(
                `UPDATE seats
                 SET status = 'AVAILABLE'
                 WHERE id = ? AND status = 'HELD'
                   AND NOT EXISTS (
                       SELECT 1
                       FROM seat_locks
                       WHERE seat_id = ?
                         AND status = 'ACTIVE'
                         AND expires_at > CURRENT_TIMESTAMP
                   )`,
                [lock.seat_id, lock.seat_id]
            );

            if (
                releasedSeat.affectedRows === 1 &&
                eventRows.length &&
                eventRows[0].status === "PUBLISHED" &&
                Number(eventRows[0].is_upcoming) === 1
            ) {
                await promoteNextWaitlistEntry(
                    connection,
                    lock.event_id,
                    lock.seat_id
                );
            }
        }

        await connection.commit();

        if (expiredLocks.length > 0) {
            console.log(
                `[Seat Expiry] Expired ${expiredLocks.length} seat lock(s)`
            );
        }

    } catch (error) {

        try {
            await connection.rollback();
        } catch (rollbackError) {
            console.error(
                "[Seat Expiry] Rollback error:",
                rollbackError
            );
        }

        console.error(
            "[Seat Expiry] Error:",
            error
        );

    } finally {
        connection.release();
    }
};

module.exports = expireSeatLocks;