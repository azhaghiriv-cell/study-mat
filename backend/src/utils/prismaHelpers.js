const { prisma } = require("../config/prisma");

/**
 * Atomically increments and returns the next sequence number for a Counter ID.
 */
async function nextSequence(counterId) {
  const counter = await prisma.counter.upsert({
    where: { id: counterId },
    update: { seq: { increment: 1 } },
    create: { id: counterId, seq: 1 },
  });
  return counter.seq;
}

/**
 * Generates a unique reportId like REP26120001
 */
async function generateReportId() {
  const date = new Date();
  const prefix = `REP${date.getFullYear().toString().slice(-2)}${String(date.getMonth() + 1).padStart(2, "0")}`;
  try {
    const seq = await nextSequence(`report_${prefix}`);
    return `${prefix}${String(seq).padStart(4, "0")}`;
  } catch {
    return `${prefix}${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`;
  }
}

module.exports = { nextSequence, generateReportId };
