const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");

process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");

const jwt = require("jsonwebtoken");
const pool = require("../src/config/db");
const authenticate = require("../src/middleware/authMiddleware");

function createResponse() {
    return {
        statusCode: 200,
        body: null,
        status(statusCode) {
            this.statusCode = statusCode;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

async function authenticateClaims(claims, account, databaseError) {
    const token = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: "1h" });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createResponse();
    let nextCalled = false;
    const originalExecute = pool.execute;

    pool.execute = async () => {
        if (databaseError) {
            throw databaseError;
        }
        return [[account], []];
    };

    try {
        await authenticate(req, res, () => {
            nextCalled = true;
        });
    } finally {
        pool.execute = originalExecute;
    }

    return { req, res, nextCalled };
}

test("rejects tokens invalidated by password or role changes", async () => {
    const result = await authenticateClaims(
        { userId: 7, role: "ADMIN", tokenVersion: 2 },
        { id: 7, role: "CUSTOMER", token_version: 3 }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.nextCalled, false);
});

test("uses the current database role instead of the token role", async () => {
    const result = await authenticateClaims(
        { userId: 7, role: "ADMIN", tokenVersion: 3 },
        { id: 7, role: "CUSTOMER", token_version: 3 }
    );

    assert.equal(result.nextCalled, true);
    assert.deepEqual(result.req.user, { userId: 7, role: "CUSTOMER" });
});

test("rejects tokens without a token version", async () => {
    const result = await authenticateClaims(
        { userId: 7, role: "ADMIN" },
        { id: 7, role: "ADMIN", token_version: 0 }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.nextCalled, false);
});

test("reports an account lookup failure instead of accepting a token", async () => {
    const result = await authenticateClaims(
        { userId: 7, role: "CUSTOMER", tokenVersion: 0 },
        null,
        new Error("database unavailable")
    );

    assert.equal(result.res.statusCode, 500);
    assert.deepEqual(result.res.body, {
        success: false,
        message: "Authentication could not be verified"
    });
    assert.equal(result.nextCalled, false);
});
