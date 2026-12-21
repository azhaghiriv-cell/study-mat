const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { Pool } = require("pg");

const connectionString =
  process.env.DATABASE_URL ||
  "postgresql://postgres:postgres@localhost:5432/studymate";

const pool = new Pool({
  connectionString,
  max: 20,
  ssl:
    connectionString.includes("neon.tech") ||
    connectionString.includes("sslmode=require")
      ? { rejectUnauthorized: false }
      : undefined,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

module.exports = { prisma, pool };
