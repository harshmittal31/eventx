require("dotenv").config();

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");

const configuredDatabase = process.env.DB_NAME;
const testDatabase = process.env.TEST_DB_NAME || "eventx_test";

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
