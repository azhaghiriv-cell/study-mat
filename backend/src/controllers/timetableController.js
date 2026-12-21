const { prisma } = require("../config/prisma");

// Helper to enrich periods' subjectTeacherId with { _id, id, name }
const enrichPeriodsWithTeachers = async (periods) => {
  if (!Array.isArray(periods) || periods.length === 0) return periods;
  const teacherIds = [
    ...new Set(
      periods
        .map((p) => (typeof p.subjectTeacherId === "string" ? p.subjectTeacherId : p.subjectTeacherId?.id || p.subjectTeacherId?._id))
        .filter(Boolean)
    ),
  ];
  if (teacherIds.length === 0) return periods;
  const teachers = await prisma.user.findMany({
    where: { id: { in: teacherIds } },
    select: { id: true, name: true },
  });
  const tMap = new Map(teachers.map((t) => [t.id, { ...t, _id: t.id }]));
  return periods.map((p) => {
    const tid = typeof p.subjectTeacherId === "string" ? p.subjectTeacherId : p.subjectTeacherId?.id || p.subjectTeacherId?._id;
    return {
      ...p,
      subjectTeacherId: tid && tMap.has(tid) ? tMap.get(tid) : p.subjectTeacherId,
    };
  });
};

// @desc    Create a timetable
// @route   POST /api/timetable
// @access  Private (Teacher)
const createTimetable = async (req, res) => {
  try {
    const { classId, academicYearId, workingDays, periods } = req.body;

    if (periods && Array.isArray(periods)) {
      periods.forEach((p) => {
        if (p.subjectId === "") p.subjectId = null;
        if (p.subjectTeacherId === "") p.subjectTeacherId = null;
      });
    }

    // Verify teacher is the class teacher
    const cls = await prisma.class.findUnique({ where: { id: classId } });
    if (!cls) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    if (cls.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You are not the class teacher for this class." });
    }

    // Ensure timetable doesn't already exist
    const existing = await prisma.timetable.findUnique({
      where: { classId_academicYearId: { classId, academicYearId } },
    });
    if (existing) {
      return res.status(400).json({ success: false, message: "Timetable already exists for this class and academic year." });
    }

    const timetable = await prisma.timetable.create({
      data: {
        academicYearId,
        classId,
        classTeacherId: req.user.id,
        workingDays: workingDays || [],
        periods: periods || [],
        createdBy: req.user.id,
        updatedBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, message: "Timetable created successfully", data: timetable });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get timetables for teacher's assigned classes
// @route   GET /api/timetable/my-classes
// @access  Private (Teacher)
const getMyTimetables = async (req, res) => {
  try {
    const timetables = await prisma.timetable.findMany({
      where: { classTeacherId: req.user.id },
      include: {
        academicYear: { select: { id: true, name: true, status: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
      },
    });

    const formatted = timetables.map((t) => ({
      ...t,
      academicYearId: t.academicYear ? { ...t.academicYear, _id: t.academicYear.id } : t.academicYearId,
      classId: t.class ? { ...t.class, _id: t.class.id } : t.classId,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get timetable by class and section
// @route   GET /api/timetable/class/:classId
// @access  Private
const getClassTimetable = async (req, res) => {
  try {
    const { classId } = req.params;

    const activeYear = await prisma.academicYear.findFirst({ where: { status: "active" } });

    const where = { classId };
    if (activeYear) {
      where.academicYearId = activeYear.id;
    }

    const timetable = await prisma.timetable.findFirst({
      where,
      include: {
        academicYear: { select: { id: true, name: true, status: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
      },
    });

    if (!timetable) {
      return res.status(200).json({ success: true, data: null, message: "Timetable not found for this class." });
    }

    // Role-based access checks
    if (req.user.role === "student") {
      const cls = await prisma.class.findUnique({
        where: { id: classId },
        include: { students: { select: { id: true } } },
      });
      if (!cls || !cls.students.some((s) => s.id === req.user.id)) {
        return res.status(403).json({ success: false, message: "You can only view your own class timetable." });
      }
    } else if (req.user.role === "parent") {
      const parent = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } },
      });
      const childIds = new Set((parent?.children || []).map((c) => c.id));
      const cls = await prisma.class.findUnique({
        where: { id: classId },
        include: { students: { select: { id: true } } },
      });
      const hasChildInClass = cls && cls.students.some((s) => childIds.has(s.id));
      if (!hasChildInClass) {
        return res.status(403).json({ success: false, message: "You can only view your child's class timetable." });
      }
    }

    const enrichedPeriods = await enrichPeriodsWithTeachers(timetable.periods);
    const formatted = {
      ...timetable,
      periods: enrichedPeriods,
      academicYearId: timetable.academicYear ? { ...timetable.academicYear, _id: timetable.academicYear.id } : timetable.academicYearId,
      classId: timetable.class ? { ...timetable.class, _id: timetable.class.id } : timetable.classId,
    };

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update a timetable
// @route   PUT /api/timetable/:id
// @access  Private (Teacher)
const updateTimetable = async (req, res) => {
  try {
    const { workingDays, periods } = req.body;

    if (periods && Array.isArray(periods)) {
      periods.forEach((p) => {
        if (p.subjectId === "") p.subjectId = null;
        if (p.subjectTeacherId === "") p.subjectTeacherId = null;
      });
    }

    const timetable = await prisma.timetable.findUnique({ where: { id: req.params.id } });
    if (!timetable) {
      return res.status(404).json({ success: false, message: "Timetable not found" });
    }

    if (timetable.classTeacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You are not authorized to edit this timetable." });
    }

    const updated = await prisma.timetable.update({
      where: { id: timetable.id },
      data: {
        workingDays: workingDays || timetable.workingDays,
        periods: periods || timetable.periods,
        updatedBy: req.user.id,
      },
    });

    res.json({ success: true, message: "Timetable updated successfully", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete a timetable
// @route   DELETE /api/timetable/:id
// @access  Private (Teacher)
const deleteTimetable = async (req, res) => {
  try {
    const timetable = await prisma.timetable.findUnique({ where: { id: req.params.id } });
    if (!timetable) {
      return res.status(404).json({ success: false, message: "Timetable not found" });
    }

    if (timetable.classTeacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You are not authorized to delete this timetable." });
    }

    await prisma.timetable.delete({ where: { id: req.params.id } });

    res.json({ success: true, message: "Timetable deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get logged-in teacher's timetable
// @route   GET /api/timetable/teacher
// @access  Private (Teacher)
const getTeacherTimetable = async (req, res) => {
  try {
    const activeYear = await prisma.academicYear.findFirst({ where: { status: "active" } });
    const where = {};
    if (activeYear) {
      where.academicYearId = activeYear.id;
    }

    const allTimetables = await prisma.timetable.findMany({
      where,
      include: {
        academicYear: { select: { id: true, name: true, status: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
      },
    });

    const timetables = allTimetables.filter(
      (t) => Array.isArray(t.periods) && t.periods.some((p) => p.subjectTeacherId === req.user.id)
    );

    let teacherPeriods = [];
    let seenMap = new Set();

    timetables.forEach((timetable) => {
      const periods = Array.isArray(timetable.periods) ? timetable.periods : [];
      periods.forEach((period) => {
        const isMyPeriod = period.subjectTeacherId && period.subjectTeacherId === req.user.id;
        const isBreakOrLunch = period.type === "break" || period.type === "lunch";

        if (isMyPeriod || isBreakOrLunch) {
          const classObj = timetable.class ? { ...timetable.class, _id: timetable.class.id } : null;
          const uniqueKey = `${period.day}-${period.startTime}-${period.endTime}-${period.type}-${isMyPeriod ? timetable.class?.id : ""}`;
          if (!seenMap.has(uniqueKey)) {
            seenMap.add(uniqueKey);
            teacherPeriods.push({
              _id: period._id || period.id,
              day: period.day,
              periodNumber: period.periodNumber,
              startTime: period.startTime,
              endTime: period.endTime,
              type: period.type,
              subject: period.subject,
              subjectId: period.subjectId,
              classInfo: isMyPeriod ? classObj : null,
            });
          }
        }
      });
    });

    res.json({ success: true, data: teacherPeriods });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createTimetable,
  getMyTimetables,
  getClassTimetable,
  updateTimetable,
  deleteTimetable,
  getTeacherTimetable
};
