const REQUIRED_ENV_VARS = [
    "DB_HOST",
    "DB_USER",
    "DB_PASSWORD",
    "DB_NAME",
    "JWT_SECRET",
    "TICKET_HMAC_SECRET"
];

const PRODUCTION_SECRET_VARS = ["JWT_SECRET", "TICKET_HMAC_SECRET"];

const isPlaceholderSecret = value =>
    /(?:replace[-_ ]?with|your[-_ ]|change[-_ ]?me|placeholder|example[-_ ]?secret|dummy[-_ ]?secret)/i
        .test(value);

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

    const { getFrontendOrigins } = require("./frontendOrigins");
    getFrontendOrigins(env);

    if (env.NODE_ENV === "production") {
        const weakSecrets = PRODUCTION_SECRET_VARS.filter(name =>
            Buffer.byteLength(env[name], "utf8") < 32 ||
            isPlaceholderSecret(env[name])
        );

        if (weakSecrets.length > 0) {
            throw new Error(
                `Production secrets must be at least 32 bytes and must not be placeholders: ${weakSecrets.join(", ")}.`
            );
        }

        if (env.JWT_SECRET === env.TICKET_HMAC_SECRET) {
            throw new Error("JWT_SECRET and TICKET_HMAC_SECRET must be different in production.");
        }
    }
}

module.exports = validateEnv;
