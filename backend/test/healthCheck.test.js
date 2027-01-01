const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");

const app = require("../src/app");
const pool = require("../src/config/db");
const { getFrontendOrigins } = require("../src/config/frontendOrigins");

let server;
let baseUrl;

before(async () => {
    server = app.listen(0);
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
});

test("health is a liveness check and readiness reports database availability", async () => {
    const originalExecute = pool.execute;
    pool.execute = async () => [[{ ready: 1 }], []];

    try {
        const healthResponse = await fetch(`${baseUrl}/health`);
        assert.equal(healthResponse.status, 200);
        assert.deepEqual(await healthResponse.json(), {
            success: true,
            message: "EventX API is running"
        });

        const readyResponse = await fetch(`${baseUrl}/ready`);
        assert.equal(readyResponse.status, 200);
        assert.deepEqual(await readyResponse.json(), {
            success: true,
            message: "EventX API and database are ready"
        });
    } finally {
        pool.execute = originalExecute;
    }
});

test("HTTP CORS middleware allows configured origins and omits denied origins", async () => {
    const [allowedOrigin] = getFrontendOrigins();
    const allowedResponse = await fetch(`${baseUrl}/health`, {
        headers: { Origin: allowedOrigin }
    });
    const deniedResponse = await fetch(`${baseUrl}/health`, {
        headers: { Origin: "https://unapproved.example.test" }
    });

    assert.equal(allowedResponse.headers.get("access-control-allow-origin"), allowedOrigin);
    assert.equal(deniedResponse.headers.get("access-control-allow-origin"), null);
});

test("readiness returns a generic 503 when the database check fails", async () => {
    const originalExecute = pool.execute;
    pool.execute = async () => {
        throw new Error("private database diagnostic");
    };

    try {
        const response = await fetch(`${baseUrl}/ready`);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), {
            success: false,
            message: "Database is unavailable"
        });
    } finally {
        pool.execute = originalExecute;
    }
});
