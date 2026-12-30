require("dotenv").config();

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");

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
    const allowedOrigin = process.env.FRONTEND_URL || "http://localhost:5173";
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
    assert.equal(
        deniedResponse.headers.get("access-control-allow-origin"),
        allowedOrigin
    );
});

test("events endpoint reads the initialized test database", async () => {
    const response = await fetch(`${apiUrl}/events`);

    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
});
