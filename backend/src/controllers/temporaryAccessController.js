const { prisma } = require("../config/prisma");

const computeCurrentStatus = (record) => {
  if (record.status === "Revoked") return "Revoked";
  const now = new Date();
  if (now > new Date(record.expiresAt)) return "Expired";
  if (now >= new Date(record.startAt) && now <= new Date(record.expiresAt)) return "Active";
  return "Scheduled";
};

// @desc    Grant temporary principal access to a teacher
// @route   POST /api/temporary-principal-access
// @access  Private (Main Principal)
const grantAccess = async (req, res) => {
  try {
    const { teacherId, startAt, expiresAt, reason } = req.body;

    // Validate teacher exists and is a teacher
    const teacher = await prisma.user.findUnique({ where: { id: teacherId } });
    if (!teacher || teacher.role !== "teacher") {
      return res.status(400).json({ success: false, message: "Invalid teacher selected" });
    }

    // Check for existing overlapping active/scheduled access
    const overlappingAccess = await prisma.temporaryPrincipalAccess.findFirst({
      where: {
        teacherId,
        status: { notIn: ["Revoked", "Expired"] },
        startAt: { lt: new Date(expiresAt) },
        expiresAt: { gt: new Date(startAt) },
      },
    });

    if (overlappingAccess) {
      return res.status(400).json({ success: false, message: "Teacher already has active or scheduled access during this period" });
    }

    // Set initial status
    const now = new Date();
    let initialStatus = "Scheduled";
    if (new Date(startAt) <= now && new Date(expiresAt) >= now) {
      initialStatus = "Active";
    }

    const accessRecord = await prisma.temporaryPrincipalAccess.create({
      data: {
        teacherId,
        grantedBy: req.user.id,
        originalRole: teacher.role,
        startAt: new Date(startAt),
        expiresAt: new Date(expiresAt),
        reason,
        status: initialStatus,
      },
    });

    res.status(201).json({ success: true, data: accessRecord });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all temporary access records
// @route   GET /api/temporary-principal-access
// @access  Private (Main Principal)
const getAllAccessRecords = async (req, res) => {
  try {
    const records = await prisma.temporaryPrincipalAccess.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        granter: { select: { id: true, name: true } },
        revoker: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    // Update statuses dynamically
    const updatedRecords = await Promise.all(
      records.map(async ({ teacher, granter, revoker, ...record }) => {
        const currentStatus = computeCurrentStatus(record);
        if (record.status !== currentStatus) {
          await prisma.temporaryPrincipalAccess.update({
            where: { id: record.id },
            data: { status: currentStatus },
          });
          record.status = currentStatus;
        }
        return {
          ...record,
          teacherId: teacher || record.teacherId,
          grantedBy: granter || record.grantedBy,
          revokedBy: revoker || record.revokedBy,
        };
      })
    );

    res.json({ success: true, data: updatedRecords });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get current user's active temporary access
// @route   GET /api/temporary-principal-access/my-access
// @access  Private (Teacher)
const getMyAccess = async (req, res) => {
  try {
    const now = new Date();

    // Auto-update all records for this user first
    const records = await prisma.temporaryPrincipalAccess.findMany({
      where: {
        teacherId: req.user.id,
        status: { notIn: ["Revoked", "Expired"] },
      },
    });
    for (const record of records) {
      const currentStatus = computeCurrentStatus(record);
      if (record.status !== currentStatus) {
        await prisma.temporaryPrincipalAccess.update({
          where: { id: record.id },
          data: { status: currentStatus },
        });
      }
    }

    const activeAccess = await prisma.temporaryPrincipalAccess.findFirst({
      where: {
        teacherId: req.user.id,
        status: "Active",
        startAt: { lte: now },
        expiresAt: { gt: now },
      },
    });

    res.json({ success: true, data: activeAccess });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get specific access record
// @route   GET /api/temporary-principal-access/:id
// @access  Private (Main Principal)
const getAccessRecord = async (req, res) => {
  try {
    const record = await prisma.temporaryPrincipalAccess.findUnique({
      where: { id: req.params.id },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        granter: { select: { id: true, name: true } },
        revoker: { select: { id: true, name: true } },
      },
    });

    if (!record) return res.status(404).json({ success: false, message: "Record not found" });

    const { teacher, granter, revoker, ...rest } = record;
    res.json({
      success: true,
      data: {
        ...rest,
        teacherId: teacher || rest.teacherId,
        grantedBy: granter || rest.grantedBy,
        revokedBy: revoker || rest.revokedBy,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Revoke temporary access
// @route   PATCH /api/temporary-principal-access/:id/revoke
// @access  Private (Main Principal)
const revokeAccess = async (req, res) => {
  try {
    const record = await prisma.temporaryPrincipalAccess.findUnique({
      where: { id: req.params.id },
    });

    if (!record) return res.status(404).json({ success: false, message: "Record not found" });
    if (record.status === "Revoked" || record.status === "Expired") {
      return res.status(400).json({ success: false, message: "Record is already revoked or expired" });
    }

    const updatedRecord = await prisma.temporaryPrincipalAccess.update({
      where: { id: record.id },
      data: {
        status: "Revoked",
        revokedAt: new Date(),
        revokedBy: req.user.id,
      },
    });

    res.json({ success: true, data: updatedRecord });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  grantAccess,
  getAllAccessRecords,
  getMyAccess,
  getAccessRecord,
  revokeAccess,
};
