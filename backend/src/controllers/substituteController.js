const { prisma } = require("../config/prisma");

// Helper to get day name
const getDayName = (dateString) => {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return days[new Date(dateString).getDay()];
};

// @desc    Get uncovered periods for a specific date
// @route   GET /api/substitutes/uncovered?date=YYYY-MM-DD
// @access  Private (Principal)
const getUncoveredPeriods = async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) {
      return res.status(400).json({ success: false, message: "Date is required" });
    }

    const targetDate = new Date(date);
    targetDate.setHours(0, 0, 0, 0);
    const dayName = getDayName(date);

    // 1. Find teachers on leave for this date
    const teachersOnLeave = await prisma.teacherAttendance.findMany({
      where: {
        date: targetDate,
        status: { in: ["leave", "absent"] },
      },
      select: { teacherId: true },
    });

    const leaveTeacherIds = teachersOnLeave.map((t) => t.teacherId);

    if (leaveTeacherIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const leaveTeacherSet = new Set(leaveTeacherIds);

    // 2. Find timetable periods for these teachers on this day of the week
    const allTimetables = await prisma.timetable.findMany({
      include: {
        class: { select: { id: true, className: true, standard: true, section: true, sectionId: true } },
      },
    });

    const timetables = allTimetables.filter(
      (tt) =>
        Array.isArray(tt.periods) &&
        tt.periods.some((p) => p.day === dayName && p.subjectTeacherId && leaveTeacherSet.has(p.subjectTeacherId))
    );

    const leaveTeachers = await prisma.user.findMany({
      where: { id: { in: leaveTeacherIds } },
      select: { id: true, name: true, profilePic: true },
    });
    const teacherMap = new Map(leaveTeachers.map((t) => [t.id, { ...t, _id: t.id }]));

    // 3. Find existing substitute assignments for this date
    const existingAssignments = await prisma.substituteAssignment.findMany({
      where: { date },
      include: {
        substituteTeacher: { select: { id: true, name: true, profilePic: true } },
      },
    });

    const assignmentsMap = {};
    existingAssignments.forEach((assign) => {
      const formattedAssign = {
        ...assign,
        substituteTeacherId: assign.substituteTeacher
          ? { ...assign.substituteTeacher, _id: assign.substituteTeacher.id }
          : assign.substituteTeacherId,
      };
      assignmentsMap[`${assign.timetableId}-${assign.periodNumber}`] = formattedAssign;
    });

    // 4. Combine into result array
    const uncoveredPeriods = [];

    timetables.forEach((tt) => {
      const periods = Array.isArray(tt.periods) ? tt.periods : [];
      const classObj = tt.class ? { ...tt.class, _id: tt.class.id } : null;
      periods.forEach((p) => {
        if (p.day === dayName && p.subjectTeacherId && leaveTeacherSet.has(p.subjectTeacherId)) {
          const assignmentKey = `${tt.id}-${p.periodNumber}`;
          const assignment = assignmentsMap[assignmentKey];

          uncoveredPeriods.push({
            timetableId: tt.id,
            originalTeacher: teacherMap.get(p.subjectTeacherId) || p.subjectTeacherId,
            class: classObj,
            section: classObj ? classObj.sectionId : null,
            subject: p.subjectId,
            periodNumber: p.periodNumber,
            startTime: p.startTime,
            endTime: p.endTime,
            date,
            status: assignment ? (assignment.status === "COMPLETED" ? "COMPLETED" : "ASSIGNED") : "REQUIRED",
            substituteAssignment: assignment || null,
          });
        }
      });
    });

    res.json({ success: true, data: uncoveredPeriods });
  } catch (error) {
    console.error("Error in getUncoveredPeriods:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Assign a substitute
// @route   POST /api/substitutes
// @access  Private (Principal)
const assignSubstitute = async (req, res) => {
  try {
    const {
      originalTeacherId,
      substituteTeacherId,
      classId,
      sectionId,
      subjectId,
      timetableId,
      date,
      periodNumber,
      reason,
    } = req.body;

    if (!substituteTeacherId || !timetableId || !date) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    // Validation 1: Prevent double booking
    const dayName = getDayName(date);
    const allTimetables = await prisma.timetable.findMany({ select: { id: true, periods: true } });
    const existingTimetable = allTimetables.find(
      (tt) =>
        Array.isArray(tt.periods) &&
        tt.periods.some(
          (p) =>
            p.subjectTeacherId === substituteTeacherId &&
            p.day === dayName &&
            p.periodNumber === periodNumber
        )
    );

    if (existingTimetable) {
      return res.status(400).json({
        success: false,
        message: "Substitute teacher is already assigned to a regular class during this period.",
      });
    }

    const existingSub = await prisma.substituteAssignment.findFirst({
      where: {
        substituteTeacherId,
        date,
        periodNumber,
        status: "ASSIGNED",
      },
    });

    if (existingSub) {
      return res.status(400).json({
        success: false,
        message: "Substitute teacher is already assigned as a substitute during this period.",
      });
    }

    // Validation 2: Check if this period already has a substitute
    const existingAssignment = await prisma.substituteAssignment.findFirst({
      where: {
        timetableId,
        date,
        status: { in: ["ASSIGNED", "COMPLETED"] },
      },
    });

    if (existingAssignment) {
      return res.status(400).json({
        success: false,
        message: "A substitute is already assigned for this period.",
        data: existingAssignment,
      });
    }

    const assignment = await prisma.substituteAssignment.create({
      data: {
        originalTeacherId,
        substituteTeacherId,
        classId,
        sectionId: sectionId || null,
        subjectId,
        timetableId,
        date,
        periodNumber,
        reason: reason || "STAFF_LEAVE",
        status: "ASSIGNED",
        createdBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, message: "Substitute assigned successfully", data: assignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reassign or Cancel substitute
// @route   PUT /api/substitutes/:id
// @access  Private (Principal)
const updateSubstitute = async (req, res) => {
  try {
    const { substituteTeacherId, status } = req.body;
    const assignment = await prisma.substituteAssignment.findUnique({ where: { id: req.params.id } });

    if (!assignment) {
      return res.status(404).json({ success: false, message: "Substitute assignment not found" });
    }

    if (assignment.status === "COMPLETED") {
      return res.status(400).json({ success: false, message: "Cannot modify a completed substitute session." });
    }

    const updateData = {};

    if (status === "CANCELLED") {
      updateData.status = "CANCELLED";
    } else if (substituteTeacherId) {
      const dayName = getDayName(assignment.date);
      const allTimetables = await prisma.timetable.findMany({ select: { id: true, periods: true } });
      const existingTimetable = allTimetables.find(
        (tt) =>
          Array.isArray(tt.periods) &&
          tt.periods.some(
            (p) =>
              p.subjectTeacherId === substituteTeacherId &&
              p.day === dayName &&
              p.periodNumber === assignment.periodNumber
          )
      );

      if (existingTimetable) {
        return res.status(400).json({
          success: false,
          message: "New substitute teacher is already assigned to a regular class during this period.",
        });
      }

      const existingSub = await prisma.substituteAssignment.findFirst({
        where: {
          substituteTeacherId,
          date: assignment.date,
          periodNumber: assignment.periodNumber,
          status: "ASSIGNED",
        },
      });

      if (existingSub && existingSub.id !== assignment.id) {
        return res.status(400).json({
          success: false,
          message: "New substitute teacher is already assigned as a substitute during this period.",
        });
      }

      updateData.substituteTeacherId = substituteTeacherId;
    }

    const updated = await prisma.substituteAssignment.update({
      where: { id: assignment.id },
      data: updateData,
    });

    res.json({ success: true, message: "Substitute assignment updated", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getUncoveredPeriods,
  assignSubstitute,
  updateSubstitute,
};
