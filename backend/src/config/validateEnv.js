const REQUIRED_ENV_VARS = [
    "DB_HOST",
    "DB_USER",
    "DB_PASSWORD",
    "DB_NAME",
    "JWT_SECRET",
    "TICKET_HMAC_SECRET"
];

function validateEnv(env = process.env) {
    const missing = REQUIRED_ENV_VARS.filter(
        name => typeof env[name] !== "string" || env[name].trim() === ""
    );

    if (missing.length > 0) {
        throw new Error(
            `Missing required environment variables: ${missing.join(", ")}. ` +
            "Set them in backend/.env before starting the server."
        );
    }
}

module.exports = validateEnv;
