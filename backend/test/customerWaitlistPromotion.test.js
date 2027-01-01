const assert = require("node:assert/strict");
const { test } = require("node:test");

const customerWaitlistPromotion = require("../src/utils/customerWaitlistPromotion");

test("customer cancellation promotion response omits promoted user and lock IDs", () => {
    const response = customerWaitlistPromotion({
        id: 12,
        userId: 34,
        eventId: 56,
        position: 1,
        status: "NOTIFIED",
        seatId: 78,
        lockId: "private-lock-id",
        expiresAt: "2030-01-01T00:00:00.000Z"
    });

    assert.deepEqual(response, {
        id: 12,
        eventId: 56,
        position: 1,
        status: "NOTIFIED",
        seatId: 78,
        expiresAt: "2030-01-01T00:00:00.000Z"
    });
});
