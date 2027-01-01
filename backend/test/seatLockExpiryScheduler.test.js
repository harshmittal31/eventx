const assert = require("node:assert/strict");
const { test } = require("node:test");

const startSeatLockExpiryScheduler = require("../src/utils/startSeatLockExpiryScheduler");

test("scheduler logs rejected runs and waits for each run before scheduling the next", async () => {
    let calls = 0;
    let activeRuns = 0;
    let maximumActiveRuns = 0;
    const loggedErrors = [];
    let finishSecondRun;
    const secondRunFinished = new Promise(resolve => {
        finishSecondRun = resolve;
    });

    const stop = startSeatLockExpiryScheduler(async () => {
        calls += 1;
        activeRuns += 1;
        maximumActiveRuns = Math.max(maximumActiveRuns, activeRuns);

        try {
            if (calls === 1) {
                throw new Error("simulated database connection failure");
            }
            await new Promise(resolve => setTimeout(resolve, 20));
            if (calls === 2) finishSecondRun();
        } finally {
            activeRuns -= 1;
        }
    }, {
        intervalMs: 5,
        logger: { error: (...args) => loggedErrors.push(args) }
    });

    let timeoutId;
    const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("scheduler test timed out")), 1000);
    });

    try {
        await Promise.race([secondRunFinished, timeout]);
    } finally {
        stop();
        clearTimeout(timeoutId);
    }

    assert.equal(calls, 2);
    assert.equal(maximumActiveRuns, 1);
    assert.equal(loggedErrors.length, 1);
    assert.match(loggedErrors[0][0], /Scheduled run failed/);
});
