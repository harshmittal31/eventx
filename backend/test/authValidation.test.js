const assert = require("node:assert/strict");
const { test } = require("node:test");

process.env.JWT_SECRET = "test-jwt-secret";

const app = require("../src/app");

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

const { register } = require("../src/controllers/authController");

test("registration rejects names longer than 100 characters", async () => {
  const req = { body: { name: "N".repeat(101), email: "valid@example.test", password: "valid-password" } };
  const res = createResponse();
  await register(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test("registration rejects invalid email addresses", async () => {
  const req = { body: { name: "Valid Name", email: "not-an-email", password: "valid-password" } };
  const res = createResponse();
  await register(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test("registration endpoint rate limits excessive requests", async () => {
  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/auth/register`;
    let limitedStatus = null;

    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const response = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      if (attempt === 11) limitedStatus = response.status;
    }

    assert.equal(limitedStatus, 429);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
});
