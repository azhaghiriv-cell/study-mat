const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");

const seedPrincipal = async () => {
  try {
    const email = process.env.PRINCIPAL_EMAIL;
    const password = process.env.PRINCIPAL_PASSWORD;

    if (!email || !password) {
      console.warn("PRINCIPAL_EMAIL or PRINCIPAL_PASSWORD not set in environment.");
      return;
    }

    const principalExists = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const anyPrincipalExists = await prisma.user.findFirst({ where: { role: "principal" } });

    if (!principalExists && !anyPrincipalExists) {
      const hashedPassword = await bcrypt.hash(password, 10);
      const principal = await prisma.user.create({
        data: {
          name: "School Principal",
          email: email.toLowerCase(),
          password: hashedPassword,
          role: "principal",
          status: "active",
        },
      });
      console.log(`Principal user created: ${principal.email}`);
    } else {
      console.log("Principal account already exists.");
    }
  } catch (error) {
    console.error("Error seeding principal:", error.message);
  }
};

const seedSuperAdmin = async () => {
  try {
    const email = process.env.SUPER_ADMIN_EMAIL;
    const password = process.env.SUPER_ADMIN_PASSWORD;

    if (!email || !password) {
      console.warn("SUPER_ADMIN_EMAIL or SUPER_ADMIN_PASSWORD not set in environment.");
      return;
    }

    const superAdminExists = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const anySuperAdminExists = await prisma.user.findFirst({ where: { role: "superadmin" } });

    if (!superAdminExists && !anySuperAdminExists) {
      const hashedPassword = await bcrypt.hash(password, 10);
      const superAdmin = await prisma.user.create({
        data: {
          name: "Super Admin",
          email: email.toLowerCase(),
          password: hashedPassword,
          role: "superadmin",
          status: "active",
        },
      });
      console.log(`Super Admin user created: ${superAdmin.email}`);
    } else {
      console.log("Super Admin account already exists.");
    }
  } catch (error) {
    console.error("Error seeding Super Admin:", error.message);
  }
};

module.exports = { seedPrincipal, seedSuperAdmin };
