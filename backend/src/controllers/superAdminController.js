const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");

// @desc    Get dashboard statistics
// @route   GET /api/super-admin/dashboard
// @access  Private/SuperAdmin
const getDashboardStats = async (req, res) => {
  try {
    const roles = ["student", "teacher", "principal", "parent"];

    const countPromises = roles.map((role) =>
      prisma.user.count({ where: { role, status: { not: "blocked" } } })
    );

    const counts = await Promise.all(countPromises);

    const stats = {
      student: counts[0],
      teacher: counts[1],
      principal: counts[2],
      parent: counts[3],
    };

    const totalRegistered = counts.reduce((a, b) => a + b, 0);

    const settings = await prisma.settings.findFirst();
    const amounts = settings?.calculatorAmounts || { student: 0, teacher: 0, principal: 0, parent: 0 };

    const totals = {
      student: stats.student * (amounts.student || 0),
      teacher: stats.teacher * (amounts.teacher || 0),
      principal: stats.principal * (amounts.principal || 0),
      parent: stats.parent * (amounts.parent || 0),
    };

    const grandTotal = totals.student + totals.teacher + totals.principal + totals.parent;

    res.json({
      success: true,
      stats,
      totalRegistered,
      grandTotal,
      lastUpdated: new Date(),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get account counts
// @route   GET /api/super-admin/account-counts
// @access  Private/SuperAdmin
const getAccountCounts = async (req, res) => {
  try {
    const roles = ["student", "teacher", "principal", "parent"];

    const countPromises = roles.map((role) =>
      prisma.user.count({ where: { role, status: { not: "blocked" } } })
    );

    const counts = await Promise.all(countPromises);

    const stats = {
      student: counts[0],
      teacher: counts[1],
      principal: counts[2],
      parent: counts[3],
    };

    res.json({
      success: true,
      counts: stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get calculator amounts
// @route   GET /api/super-admin/calculator
// @access  Private/SuperAdmin
const getCalculatorAmounts = async (req, res) => {
  try {
    let settings = await prisma.settings.findFirst();

    if (!settings) {
      settings = await prisma.settings.create({ data: {} });
    }

    // Get current counts to return calculation
    const roles = ["student", "teacher", "principal", "parent"];

    const countPromises = roles.map((role) =>
      prisma.user.count({ where: { role, status: { not: "blocked" } } })
    );

    const counts = await Promise.all(countPromises);

    const stats = {
      student: counts[0],
      teacher: counts[1],
      principal: counts[2],
      parent: counts[3],
    };

    const amounts = settings.calculatorAmounts || { student: 0, teacher: 0, principal: 0, parent: 0 };

    const totals = {
      student: stats.student * (amounts.student || 0),
      teacher: stats.teacher * (amounts.teacher || 0),
      principal: stats.principal * (amounts.principal || 0),
      parent: stats.parent * (amounts.parent || 0),
    };

    const grandTotal = totals.student + totals.teacher + totals.principal + totals.parent;

    res.json({
      success: true,
      amounts,
      counts: stats,
      totals,
      grandTotal,
      updatedBy: settings.updatedBy,
      updatedAt: settings.updatedAt,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update calculator amounts
// @route   PUT /api/super-admin/calculator
// @access  Private/SuperAdmin
const updateCalculatorAmounts = async (req, res) => {
  try {
    const { student, teacher, principal, parent } = req.body;

    // Validate inputs
    if (
      student < 0 ||
      teacher < 0 ||
      principal < 0 ||
      parent < 0 ||
      isNaN(student) ||
      isNaN(teacher) ||
      isNaN(principal) ||
      isNaN(parent) ||
      !isFinite(student) ||
      !isFinite(teacher) ||
      !isFinite(principal) ||
      !isFinite(parent)
    ) {
      return res.status(400).json({ success: false, message: "Invalid amounts" });
    }

    const calculatorAmounts = {
      student: Number(student),
      teacher: Number(teacher),
      principal: Number(principal),
      parent: Number(parent),
    };

    let settings = await prisma.settings.findFirst();

    if (!settings) {
      settings = await prisma.settings.create({
        data: {
          calculatorAmounts,
          updatedBy: req.user.id,
        },
      });
    } else {
      settings = await prisma.settings.update({
        where: { id: settings.id },
        data: {
          calculatorAmounts,
          updatedBy: req.user.id,
        },
      });
    }

    // Recalculate
    const roles = ["student", "teacher", "principal", "parent"];
    const countPromises = roles.map((role) =>
      prisma.user.count({ where: { role, status: { not: "blocked" } } })
    );
    const countsArray = await Promise.all(countPromises);

    const counts = {
      student: countsArray[0],
      teacher: countsArray[1],
      principal: countsArray[2],
      parent: countsArray[3],
    };

    const amounts = settings.calculatorAmounts;
    const totals = {
      student: counts.student * amounts.student,
      teacher: counts.teacher * amounts.teacher,
      principal: counts.principal * amounts.principal,
      parent: counts.parent * amounts.parent,
    };

    const grandTotal = totals.student + totals.teacher + totals.principal + totals.parent;

    res.json({
      success: true,
      amounts,
      counts,
      totals,
      grandTotal,
      updatedBy: settings.updatedBy,
      updatedAt: settings.updatedAt,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Create a new Principal
// @route   POST /api/super-admin/principals
// @access  Private/SuperAdmin
const createPrincipal = async (req, res) => {
  try {
    const { name, email, password, phone } = req.body;

    const userExists = email ? await prisma.user.findUnique({ where: { email } }) : null;
    if (userExists) {
      return res.status(400).json({ success: false, message: "User already exists with this email" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const principal = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        phone,
        role: "principal",
        status: "active",
        createdBy: req.user.id,
        createdByRole: "superadmin",
      },
    });

    res.status(201).json({
      success: true,
      message: "Principal account created successfully",
      data: {
        id: principal.id,
        name: principal.name,
        email: principal.email,
        status: principal.status,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all Principals
// @route   GET /api/super-admin/principals
// @access  Private/SuperAdmin
const getPrincipals = async (req, res) => {
  try {
    const principals = await prisma.user.findMany({
      where: { role: "principal" },
      include: {
        creator: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    const formatted = principals.map(({ password, creator, ...rest }) => ({
      ...rest,
      createdBy: creator || rest.createdBy,
    }));

    res.json({
      success: true,
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Activate Principal
// @route   PUT /api/super-admin/principals/:id/activate
// @access  Private/SuperAdmin
const activatePrincipal = async (req, res) => {
  try {
    const existing = await prisma.user.findFirst({
      where: { id: req.params.id, role: "principal" },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Principal not found" });
    }

    const principal = await prisma.user.update({
      where: { id: existing.id },
      data: {
        status: "active",
        sessionVersion: (existing.sessionVersion || 1) + 1, // invalidate old sessions just in case
      },
    });

    res.json({
      success: true,
      message: "Principal account activated successfully",
      data: principal,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Deactivate Principal
// @route   PUT /api/super-admin/principals/:id/deactivate
// @access  Private/SuperAdmin
const deactivatePrincipal = async (req, res) => {
  try {
    const existing = await prisma.user.findFirst({
      where: { id: req.params.id, role: "principal" },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: "Principal not found" });
    }

    const principal = await prisma.user.update({
      where: { id: existing.id },
      data: {
        status: "inactive",
        sessionVersion: (existing.sessionVersion || 1) + 1, // invalidate active sessions
      },
    });

    res.json({
      success: true,
      message: "Principal account deactivated successfully",
      data: principal,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reset Principal Password
// @route   PUT /api/super-admin/principals/:id/reset-password
// @access  Private/SuperAdmin
const resetPrincipalPassword = async (req, res) => {
  try {
    const { newPassword } = req.body;

    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ success: false, message: "Password must be at least 8 characters long." });
    }

    const principal = await prisma.user.findFirst({
      where: { id: req.params.id, role: "principal" },
    });
    if (!principal) {
      return res.status(404).json({ success: false, message: "Principal not found" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    await prisma.user.update({
      where: { id: principal.id },
      data: {
        password: hashedPassword,
        mustChangePassword: true,
        sessionVersion: (principal.sessionVersion || 1) + 1, // force logout
      },
    });

    await prisma.securityEvent.create({
      data: {
        actorId: req.user.id,
        targetId: principal.id,
        eventType: "password_reset",
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      },
    });

    res.json({
      success: true,
      message: "Principal password reset successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getDashboardStats,
  getAccountCounts,
  getCalculatorAmounts,
  updateCalculatorAmounts,
  createPrincipal,
  getPrincipals,
  activatePrincipal,
  deactivatePrincipal,
  resetPrincipalPassword,
};
