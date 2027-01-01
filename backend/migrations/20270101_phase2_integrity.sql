-- EventX Phase 2 additive integrity migration.
-- Run this only after backing up the target database and reviewing the
-- preflight queries below. It intentionally does not delete or rewrite orphaned
-- records. Any failed preflight requires manual reconciliation before retrying.
--
-- This migration is for a database that already has the schema used by this
-- application, including ticket_transfers, refund_requests, event_notifications,
-- waitlist and seat_locks.

DELIMITER //
CREATE PROCEDURE eventx_phase2_integrity_preflight()
BEGIN
    IF EXISTS (
        SELECT 1
        FROM ticket_transfers tt
        LEFT JOIN tickets t ON t.id = tt.ticket_id
        LEFT JOIN users su ON su.id = tt.sender_user_id
        LEFT JOIN users ru ON ru.id = tt.recipient_user_id
        WHERE t.id IS NULL OR su.id IS NULL OR ru.id IS NULL
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: orphaned ticket_transfers rows exist.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM ticket_transfers tt
        JOIN tickets t ON t.id = tt.ticket_id
        JOIN booking_seats bs ON bs.id = t.booking_seat_id
        JOIN bookings b ON b.id = bs.booking_id
        WHERE tt.status = 'PENDING'
          AND b.user_id <> tt.sender_user_id
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: a pending transfer ticket is no longer owned by its sender.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM refund_requests rr
        LEFT JOIN bookings b ON b.id = rr.booking_id
        LEFT JOIN users u ON u.id = rr.user_id
        LEFT JOIN events e ON e.id = rr.event_id
        WHERE b.id IS NULL OR u.id IS NULL OR e.id IS NULL
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: orphaned refund_requests rows exist.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM event_notifications n
        LEFT JOIN users u ON u.id = n.user_id
        LEFT JOIN events e ON e.id = n.event_id
        LEFT JOIN bookings b ON b.id = n.booking_id
        WHERE u.id IS NULL OR e.id IS NULL OR b.id IS NULL
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: orphaned event_notifications rows exist.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM waitlist w
        JOIN seat_locks sl
            ON sl.user_id = w.user_id
           AND sl.status = 'ACTIVE'
           AND sl.expires_at > CURRENT_TIMESTAMP
        JOIN seats s
            ON s.id = sl.seat_id
           AND s.event_id = w.event_id
        WHERE w.status = 'NOTIFIED'
        GROUP BY sl.id
        HAVING COUNT(*) > 1
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: notified waitlist entries share an active seat lock.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM waitlist w
        WHERE w.status = 'NOTIFIED'
          AND (
              SELECT COUNT(*)
              FROM seat_locks sl
              JOIN seats s ON s.id = sl.seat_id
              WHERE sl.user_id = w.user_id
                AND s.event_id = w.event_id
                AND sl.status = 'ACTIVE'
                AND sl.expires_at > CURRENT_TIMESTAMP
          ) <> 1
    ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Phase 2 preflight failed: a notified waitlist entry has no unique active unexpired seat lock.';
    END IF;
END//
DELIMITER ;

CALL eventx_phase2_integrity_preflight();
DROP PROCEDURE eventx_phase2_integrity_preflight;

ALTER TABLE ticket_transfers
    ADD COLUMN source_booking_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER recipient_user_id,
    ADD COLUMN recipient_booking_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER source_booking_id,
    ADD KEY idx_ticket_transfers_sender_booking (source_booking_id),
    ADD KEY idx_ticket_transfers_recipient_booking (recipient_booking_id),
    ADD CONSTRAINT fk_ticket_transfers_ticket
        FOREIGN KEY (ticket_id) REFERENCES tickets (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_ticket_transfers_sender
        FOREIGN KEY (sender_user_id) REFERENCES users (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_ticket_transfers_recipient
        FOREIGN KEY (recipient_user_id) REFERENCES users (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_ticket_transfers_source_booking
        FOREIGN KEY (source_booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_ticket_transfers_recipient_booking
        FOREIGN KEY (recipient_booking_id) REFERENCES bookings (id) ON DELETE RESTRICT;

-- Pending transfers still point at the sender's current booking, so that source
-- reference is unambiguous. Completed legacy transfers remain NULL because the
-- old booking-seat relationship was moved and cannot be reconstructed safely.
UPDATE ticket_transfers tt
JOIN tickets t ON t.id = tt.ticket_id
JOIN booking_seats bs ON bs.id = t.booking_seat_id
JOIN bookings b ON b.id = bs.booking_id
SET tt.source_booking_id = b.id
WHERE tt.status = 'PENDING'
  AND tt.source_booking_id IS NULL
  AND b.user_id = tt.sender_user_id;

ALTER TABLE refund_requests
    ADD KEY idx_refund_requests_event (event_id),
    ADD CONSTRAINT fk_refund_requests_booking
        FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_refund_requests_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_refund_requests_event
        FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE RESTRICT;

ALTER TABLE event_notifications
    ADD KEY idx_event_notifications_booking (booking_id),
    ADD CONSTRAINT fk_event_notifications_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_event_notifications_event
        FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_event_notifications_booking
        FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE;

ALTER TABLE waitlist
    ADD COLUMN seat_lock_id CHAR(36) NULL DEFAULT NULL AFTER notified_at,
    ADD UNIQUE KEY uq_waitlist_seat_lock (seat_lock_id);

UPDATE waitlist w
JOIN (
    SELECT w0.id AS waitlist_id, MIN(sl.id) AS seat_lock_id
    FROM waitlist w0
    JOIN seat_locks sl
        ON sl.user_id = w0.user_id
       AND sl.status = 'ACTIVE'
       AND sl.expires_at > CURRENT_TIMESTAMP
    JOIN seats s
        ON s.id = sl.seat_id
       AND s.event_id = w0.event_id
    WHERE w0.status = 'NOTIFIED'
    GROUP BY w0.id
    HAVING COUNT(*) = 1
) offer_lock ON offer_lock.waitlist_id = w.id
SET w.seat_lock_id = offer_lock.seat_lock_id;

ALTER TABLE waitlist
    ADD CONSTRAINT fk_waitlist_seat_lock
        FOREIGN KEY (seat_lock_id) REFERENCES seat_locks (id) ON DELETE SET NULL;
