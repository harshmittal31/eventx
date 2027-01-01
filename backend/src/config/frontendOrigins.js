const DEFAULT_DEVELOPMENT_ORIGIN = "http://localhost:5173";

function getFrontendOrigins(env = process.env) {
    const configuredOrigins = typeof env.FRONTEND_URL === "string"
        ? env.FRONTEND_URL.trim()
        : "";

    if (!configuredOrigins) {
        if (env.NODE_ENV === "production") {
            throw new Error("FRONTEND_URL is required in production.");
        }
        return [DEFAULT_DEVELOPMENT_ORIGIN];
    }

    const origins = configuredOrigins.split(",").map(value => value.trim());
    if (origins.some(origin => !origin)) {
        throw new Error("FRONTEND_URL must contain one or more comma-separated origins.");
    }

    return origins.map(origin => {
        let parsed;
        try {
            parsed = new URL(origin);
        } catch {
            throw new Error("FRONTEND_URL must contain valid HTTP(S) origins only.");
        }

        if (
            !["http:", "https:"].includes(parsed.protocol) ||
            parsed.username ||
            parsed.password ||
            parsed.pathname !== "/" ||
            parsed.search ||
            parsed.hash
        ) {
            throw new Error("FRONTEND_URL must contain valid HTTP(S) origins only.");
        }

        if (env.NODE_ENV === "production" && parsed.protocol !== "https:") {
            throw new Error("Production FRONTEND_URL origins must use HTTPS.");
        }

        return parsed.origin;
    });
}

function createCorsOptions(env = process.env) {
    const allowedOrigins = getFrontendOrigins(env);
    return {
        origin(origin, callback) {
            callback(null, !origin || allowedOrigins.includes(origin));
        }
    };
}

module.exports = { getFrontendOrigins, createCorsOptions };
