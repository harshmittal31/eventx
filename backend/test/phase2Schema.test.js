const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const schema = fs.readFileSync(path.join(__dirname, "../schema.sql"), "utf8");
const migration = fs.readFileSync(
    path.join(__dirname, "../migrations/20270101_phase2_integrity.sql"),
    "utf8"
);

test("fresh schema preserves booking statuses and defines audited-record foreign keys", () => {
    assert.match(schema, /status ENUM\('CONFIRMED', 'CANCELLED'\)/);
    assert.match(schema, /fk_ticket_transfers_source_booking[\s\S]*?ON DELETE RESTRICT/);
    assert.match(schema, /fk_ticket_transfers_recipient_booking[\s\S]*?ON DELETE RESTRICT/);
    assert.match(schema, /fk_refund_requests_booking[\s\S]*?ON DELETE RESTRICT/);
    assert.match(schema, /fk_refund_requests_event[\s\S]*?ON DELETE RESTRICT/);
    assert.match(schema, /fk_event_notifications_event[\s\S]*?ON DELETE CASCADE/);
    assert.match(schema, /fk_event_notifications_booking[\s\S]*?ON DELETE CASCADE/);
});

test("additive migration checks ambiguous data before linking transfer and waitlist records", () => {
    assert.match(migration, /Phase 2 preflight failed: orphaned ticket_transfers rows exist/);
    assert.match(migration, /Phase 2 preflight failed: orphaned refund_requests rows exist/);
    assert.match(migration, /Phase 2 preflight failed: orphaned event_notifications rows exist/);
    assert.match(migration, /Phase 2 preflight failed: notified waitlist entries share an active seat lock/);
    assert.match(migration, /Phase 2 preflight failed: a notified waitlist entry has no unique active unexpired seat lock/);
    assert.match(migration, /ADD COLUMN source_booking_id/);
    assert.match(migration, /ADD COLUMN recipient_booking_id/);
    assert.doesNotMatch(migration, /DELETE\s+FROM|TRUNCATE\s+TABLE|DROP\s+TABLE/i);
});
