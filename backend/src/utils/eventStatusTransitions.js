const TERMINAL_STATUSES = new Set(["CANCELLED", "COMPLETED"]);

function isEventStatusTransitionAllowed(currentStatus, nextStatus, hasBookingsOrLocks = false) {
    if (currentStatus === nextStatus) return true;
    if (TERMINAL_STATUSES.has(currentStatus)) return false;

    if (currentStatus === "DRAFT") {
        return ["PUBLISHED", "CANCELLED"].includes(nextStatus);
    }

    if (currentStatus === "PUBLISHED") {
        if (nextStatus === "DRAFT") return !hasBookingsOrLocks;
        return ["CANCELLED", "COMPLETED"].includes(nextStatus);
    }

    return false;
}

module.exports = { isEventStatusTransitionAllowed };
