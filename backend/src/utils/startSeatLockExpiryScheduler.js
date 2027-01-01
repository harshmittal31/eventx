function startSeatLockExpiryScheduler(
    expireSeatLocks,
    { intervalMs = 1000, logger = console } = {}
) {
    let stopped = false;
    let timer;

    const run = async () => {
        try {
            await expireSeatLocks();
        } catch (error) {
            logger.error("[Seat Expiry] Scheduled run failed:", error);
        } finally {
            if (!stopped) {
                timer = setTimeout(run, intervalMs);
            }
        }
    };

    timer = setTimeout(run, intervalMs);

    return () => {
        stopped = true;
        clearTimeout(timer);
    };
}

module.exports = startSeatLockExpiryScheduler;
