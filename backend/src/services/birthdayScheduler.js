const { prisma } = require("../config/prisma");
const { getSchoolLocalTodayStr } = require("../utils/birthdayUtils");

/**
 * Idempotently cleans up expired birthday wishes.
 */
const cleanupExpiredWishes = async () => {
  try {
    const todayStr = getSchoolLocalTodayStr();
    const now = new Date();

    const result = await prisma.birthdayWish.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: now } },
          { celebrationDate: { lt: todayStr } },
        ],
      },
    });

    if (result.count > 0) {
      console.log(`[BirthdayScheduler] Idempotently cleaned up ${result.count} expired birthday wish(es).`);
    }
    return result.count;
  } catch (error) {
    console.error("[BirthdayScheduler] Error during cleanupExpiredWishes:", error.message);
    return 0;
  }
};

let schedulerTimer = null;

const initBirthdayScheduler = () => {
  cleanupExpiredWishes();

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
  }

  const THIRTY_MINUTES = 30 * 60 * 1000;
  schedulerTimer = setInterval(() => {
    cleanupExpiredWishes();
  }, THIRTY_MINUTES);

  console.log("[BirthdayScheduler] Birthday scheduler initialized for school local calendar.");
};

const stopBirthdayScheduler = () => {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
};

module.exports = {
  cleanupExpiredWishes,
  initBirthdayScheduler,
  stopBirthdayScheduler,
};
