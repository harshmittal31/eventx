const assert = require("node:assert/strict");
const { test } = require("node:test");

const validateEnv = require("../src/config/validateEnv");
const { createCorsOptions, getFrontendOrigins } = require("../src/config/frontendOrigins");

function productionEnv(overrides = {}) {
    return {
        NODE_ENV: "production",
        DB_HOST: "db.example.test",
        DB_USER: "eventx",
        DB_PASSWORD: "database-password",
        DB_NAME: "eventx",
        JWT_SECRET: "j".repeat(32),
        TICKET_HMAC_SECRET: "h".repeat(32),
        FRONTEND_URL: "https://eventx.example.test",
        ...overrides
    };
}

test("production configuration requires secure frontend origins and independent strong secrets", () => {
    assert.doesNotThrow(() => validateEnv(productionEnv()));
    assert.throws(
        () => validateEnv(productionEnv({ FRONTEND_URL: "" })),
        /FRONTEND_URL is required/
    );
    assert.throws(
        () => validateEnv(productionEnv({ FRONTEND_URL: "http://eventx.example.test" })),
        /must use HTTPS/
    );
    assert.throws(
        () => validateEnv(productionEnv({ JWT_SECRET: "short" })),
        /JWT_SECRET/
    );
    assert.throws(
        () => validateEnv(productionEnv({ TICKET_HMAC_SECRET: "replace-with-a-long-random-secret" })),
        /TICKET_HMAC_SECRET/
    );
    assert.throws(
        () => validateEnv(productionEnv({ TICKET_HMAC_SECRET: "j".repeat(32) })),
        /must be different/
    );
});

test("frontend origin parsing supports exact multiple origins and rejects malformed origins", () => {
    assert.deepEqual(
        getFrontendOrigins(productionEnv({
            FRONTEND_URL: "https://eventx.example.test, https://staff.example.test/"
        })),
        ["https://eventx.example.test", "https://staff.example.test"]
    );
    assert.throws(
        () => getFrontendOrigins(productionEnv({ FRONTEND_URL: "https://eventx.example.test/path" })),
        /valid HTTP\(S\) origins/
    );
});

test("CORS allows configured origins only and permits non-browser requests", async () => {
    const { origin } = createCorsOptions(productionEnv());
    const isAllowed = value => new Promise((resolve, reject) => {
        origin(value, (error, allowed) => error ? reject(error) : resolve(allowed));
    });

    assert.equal(await isAllowed("https://eventx.example.test"), true);
    assert.equal(await isAllowed("https://unapproved.example.test"), false);
    assert.equal(await isAllowed(undefined), true);
});
