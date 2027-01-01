require("dotenv").config();
const validateEnv = require("./config/validateEnv");

validateEnv();

const app = require("./app");
const expireSeatLocks = require("./utils/expireSeatLocks");
const startSeatLockExpiryScheduler = require("./utils/startSeatLockExpiryScheduler");

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`EventX server running on http://localhost:${PORT}`);
});

startSeatLockExpiryScheduler(expireSeatLocks);