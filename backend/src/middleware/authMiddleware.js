const jwt = require("jsonwebtoken");
const pool = require("../config/db");

const respondUnauthorized = res => res.status(401).json({
    success: false,
    message: "Invalid or expired token"
});

const authenticate = async (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "Authentication required"
        });
    }

    let decoded;
    try {
        decoded = jwt.verify(authHeader.slice("Bearer ".length), process.env.JWT_SECRET);
    } catch {
        return respondUnauthorized(res);
    }

    const userId = Number(decoded && decoded.userId);
    const tokenVersion = decoded && decoded.tokenVersion;
    if (
        !Number.isSafeInteger(userId) ||
        userId < 1 ||
        !Number.isSafeInteger(tokenVersion) ||
        tokenVersion < 0
    ) {
        return respondUnauthorized(res);
    }

    let users;
    try {
        [users] = await pool.execute(
            "SELECT id, role, token_version FROM users WHERE id = ? LIMIT 1",
            [userId]
        );
    } catch (error) {
        console.error("Authentication account lookup error:", error);
        return res.status(500).json({
            success: false,
            message: "Authentication could not be verified"
        });
    }

    if (
        users.length === 0 ||
        Number(users[0].token_version) !== tokenVersion
    ) {
        return respondUnauthorized(res);
    }

    req.user = {
        userId: Number(users[0].id),
        role: users[0].role
    };
    return next();
};

module.exports = authenticate;