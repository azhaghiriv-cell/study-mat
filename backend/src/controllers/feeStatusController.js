const { prisma } = require("../config/prisma");

/**
 * Helper: Check if a teacher has access to a class (class teacher or assigned subject teacher)
 */
const teacherHasClassAccess = async (teacherId, classDoc) => {
  if (classDoc.teacherId && classDoc.teacherId === teacherId) {
    return true;
  }
  const assignments = await prisma.teacherAssignment.findMany({
    where: { teacherId },
    include: {
      standard: { select: { name: true } },
      section: { select: { name: true } },
    },
  });

  return assignments.some(
    (a) =>
      a.standard?.name === classDoc.standard &&
      a.section?.name === classDoc.section
  );
};

/**
 * Helper: Get current academic year or null
 */
const getCurrentAcademicYear = async () => {
  return await prisma.academicYear.findFirst({
    where: { status: "active" },
    orderBy: { createdAt: "desc" },
  });
};

// @desc    Get fee statuses for all students in a class
// @route   GET /api/fee-status/class/:classId
// @access  Private (Teacher)
const getClassFeeStatuses = async (req, res) => {
  try {
    const { classId } = req.params;
    const classDoc = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true } } },
    });
    if (!classDoc) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    const hasAccess = await teacherHasClassAccess(req.user.id, classDoc);
    if (!hasAccess) {
      return res.status(403).json({ success: false, message: "Access denied. You are not assigned to this class." });
    }

    const academicYear = await getCurrentAcademicYear();
    const where = {
      classId,
      term: "current",
    };
    if (academicYear) {
      where.academicYearId = academicYear.id;
    }

    const feeStatuses = await prisma.feeStatus.findMany({
      where,
      include: { updater: { select: { id: true, name: true } } },
    });

    const statusMap = {};
    feeStatuses.forEach((fs) => {
      statusMap[fs.studentId] = {
        feeStatus: fs.feeStatus,
        statusUpdatedAt: fs.statusUpdatedAt,
        updatedBy: fs.updater ? { ...fs.updater, _id: fs.updater.id } : fs.updatedBy,
      };
    });

    const result = {};
    (classDoc.students || []).forEach((s) => {
      result[s.id] = statusMap[s.id] || { feeStatus: "pending", statusUpdatedAt: null, updatedBy: null };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update a student's fee status
// @route   PUT /api/fee-status/student/:studentId
// @access  Private (Teacher)
const updateStudentFeeStatus = async (req, res) => {
  try {
    const { studentId } = req.params;
    const { feeStatus } = req.body;

    if (!feeStatus || !["pending", "completed"].includes(feeStatus)) {
      return res.status(400).json({
        success: false,
        message: "feeStatus must be 'pending' or 'completed'",
      });
    }

    const student = await prisma.user.findUnique({ where: { id: studentId } });
    if (!student || student.role !== "student") {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
    });
    if (!studentClass) {
      return res.status(404).json({
        success: false,
        message: "Student is not enrolled in any class",
      });
    }

    const hasAccess = await teacherHasClassAccess(req.user.id, studentClass);
    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: "Access denied. You are not assigned to this student's class.",
      });
    }

    const academicYear = await getCurrentAcademicYear();

    const where = {
      studentId,
      classId: studentClass.id,
      term: "current",
      ...(academicYear ? { academicYearId: academicYear.id } : {}),
    };

    const existing = await prisma.feeStatus.findFirst({ where });
    let record;
    if (existing) {
      record = await prisma.feeStatus.update({
        where: { id: existing.id },
        data: {
          feeStatus,
          updatedBy: req.user.id,
          statusUpdatedAt: new Date(),
        },
      });
    } else {
      record = await prisma.feeStatus.create({
        data: {
          studentId,
          classId: studentClass.id,
          term: "current",
          academicYearId: academicYear ? academicYear.id : null,
          feeStatus,
          updatedBy: req.user.id,
          statusUpdatedAt: new Date(),
        },
      });
    }

    res.json({
      success: true,
      message: `Fee status updated to '${feeStatus}'`,
      data: {
        studentId,
        feeStatus: record.feeStatus,
        statusUpdatedAt: record.statusUpdatedAt,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get fee status for the authenticated student
// @route   GET /api/fee-status/my-status
// @access  Private (Student)
const getMyFeeStatus = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) {
      return res.json({ success: true, data: { feeStatus: "pending" } });
    }

    const academicYear = await getCurrentAcademicYear();
    const where = {
      studentId: req.user.id,
      classId: studentClass.id,
      term: "current",
    };
    if (academicYear) {
      where.academicYearId = academicYear.id;
    }

    const record = await prisma.feeStatus.findFirst({ where });

    res.json({
      success: true,
      data: {
        feeStatus: record ? record.feeStatus : "pending",
        statusUpdatedAt: record ? record.statusUpdatedAt : null,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get fee status for a parent's child
// @route   GET /api/fee-status/child/:childId
// @access  Private (Parent)
const getChildFeeStatus = async (req, res) => {
  try {
    const { childId } = req.params;

    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } },
    });
    if (!parent || !parent.children.some((c) => c.id === childId)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. This student is not linked to your account.",
      });
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: childId } } },
    });
    if (!studentClass) {
      return res.json({ success: true, data: { feeStatus: "pending" } });
    }

    const academicYear = await getCurrentAcademicYear();
    const where = {
      studentId: childId,
      classId: studentClass.id,
      term: "current",
    };
    if (academicYear) {
      where.academicYearId = academicYear.id;
    }

    const record = await prisma.feeStatus.findFirst({ where });

    res.json({
      success: true,
      data: {
        feeStatus: record ? record.feeStatus : "pending",
        statusUpdatedAt: record ? record.statusUpdatedAt : null,
        childId,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get fee statuses for all children of a parent
// @route   GET /api/fee-status/my-children
// @access  Private (Parent)
const getMyChildrenFeeStatuses = async (req, res) => {
  try {
    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } },
    });
    if (!parent || !parent.children || parent.children.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const academicYear = await getCurrentAcademicYear();
    const results = [];

    for (const child of parent.children) {
      const childId = child.id;
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: childId } } },
      });
      if (!studentClass) {
        results.push({ childId, feeStatus: "pending", statusUpdatedAt: null });
        continue;
      }

      const where = {
        studentId: childId,
        classId: studentClass.id,
        term: "current",
      };
      if (academicYear) {
        where.academicYearId = academicYear.id;
      }

      const record = await prisma.feeStatus.findFirst({ where });
      results.push({
        childId,
        feeStatus: record ? record.feeStatus : "pending",
        statusUpdatedAt: record ? record.statusUpdatedAt : null,
      });
    }

    res.json({ success: true, data: results });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getClassFeeStatuses,
  updateStudentFeeStatus,
  getMyFeeStatus,
  getChildFeeStatus,
  getMyChildrenFeeStatuses,
};
