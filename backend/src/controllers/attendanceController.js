const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

// Helper to check if a date is Sunday or a holiday
const isHolidayDate = async (dateString) => {
  const reqDate = new Date(dateString);
  // Sunday check
  if (reqDate.getDay() === 0) return true;

  // Check SchoolCalendar
  const dateObj = new Date(Date.UTC(reqDate.getFullYear(), reqDate.getMonth(), reqDate.getDate()));
  const holiday = await prisma.schoolCalendar.findFirst({ where: { date: dateObj, isHoliday: true } });
  return !!holiday;
};

// Helper to get total number of holidays between two dates (inclusive)
const getHolidayCount = async (startDate, endDate) => {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  let holidayCount = 0;

  // Count Sundays
  const current = new Date(start);
  while (current <= end) {
    if (current.getDay() === 0) holidayCount++;
    current.setDate(current.getDate() + 1);
  }

  // Count holidays in SchoolCalendar (excluding Sundays to avoid double counting)
  const startUTC = new Date(Date.UTC(start.getFullYear(), start.getMonth(), start.getDate()));
  const endUTC = new Date(Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()));

  const holidays = await prisma.schoolCalendar.findMany({
    where: {
      date: { gte: startUTC, lte: endUTC },
      isHoliday: true,
    },
  });

  holidays.forEach((h) => {
    if (new Date(h.date).getDay() !== 0) {
      holidayCount++;
    }
  });

  return holidayCount;
};

// Helper to notify parents if child is absent
const notifyParentsIfAbsent = async (studentId, date, session = null, teacherId) => {
  try {
    const student = await prisma.user.findUnique({ where: { id: studentId } });
    if (!student) return;

    const parents = await prisma.user.findMany({
      where: { role: "parent", children: { some: { id: studentId } } },
    });
    if (parents.length === 0) return;

    const dateStr = new Date(date).toLocaleDateString();
    const sessionText = session ? ` for the ${session.toLowerCase()} session` : "";

    for (const parent of parents) {
      await createNotification({
        recipientId: parent.id,
        senderId: teacherId,
        type: "attendance",
        title: "Absentee Alert",
        message: `${student.name} has been marked ABSENT on ${dateStr}${sessionText}.`,
        relatedId: student.id,
        relatedModel: "User",
      });
    }
  } catch (err) {
    console.error("Error notifying parents:", err);
  }
};

// Helper to validate date (no unreasonable future date)
const isValidAttendanceDate = (dateString) => {
  const reqDate = new Date(dateString);
  // Allow today and past dates, do not allow future dates (more than 1 day in future to handle timezones)
  reqDate.setHours(0, 0, 0, 0);
  const maxAllowedDate = new Date();
  maxAllowedDate.setDate(maxAllowedDate.getDate() + 1);
  maxAllowedDate.setHours(0, 0, 0, 0);
  return reqDate <= maxAllowedDate;
};

// @desc    Save attendance
// @route   POST /api/attendance
// @access  Private (Teacher only)
const saveAttendance = async (req, res) => {
  try {
    const { classId, date, attendance } = req.body;
    const teacherId = req.user.id;

    if (!isValidAttendanceDate(date)) {
      return res.status(400).json({ success: false, message: "Cannot mark attendance for a future date" });
    }

    if (await isHolidayDate(date)) {
      return res.status(400).json({ success: false, message: "Attendance cannot be marked on a holiday." });
    }

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true } } },
    });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    if (classData.teacherId !== teacherId) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const classStudentIds = new Set(classData.students.map((s) => s.id));
    const attDate = new Date(date);
    attDate.setHours(0, 0, 0, 0);
    const now = new Date();

    for (const item of attendance) {
      if (!classStudentIds.has(item.studentId)) {
        throw new Error(`Student ${item.studentId} does not belong to this class`);
      }
      if (item.status === "absent") {
        notifyParentsIfAbsent(item.studentId, date, null, teacherId);
      }
    }

    if (attendance.length > 0) {
      await Promise.all(
        attendance.map((item) =>
          prisma.attendance.upsert({
            where: {
              studentId_classId_date_session: {
                studentId: item.studentId,
                classId,
                date: attDate,
                session: "MORNING",
              },
            },
            update: {
              status: item.status,
              markedBy: teacherId,
              markedAt: now,
            },
            create: {
              studentId: item.studentId,
              classId,
              date: attDate,
              session: "MORNING",
              status: item.status,
              markedBy: teacherId,
              markedAt: now,
            },
          })
        )
      );
    }

    res.status(200).json({ success: true, message: "Attendance saved successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Save session-wise attendance
// @route   POST /api/attendance/session
// @access  Private (Teacher only)
const saveSessionAttendance = async (req, res) => {
  try {
    const { classId, date, session, attendance } = req.body;
    const teacherId = req.user.id;

    if (!isValidAttendanceDate(date)) {
      return res.status(400).json({ success: false, message: "Cannot mark attendance for a future date" });
    }

    if (await isHolidayDate(date)) {
      return res.status(400).json({ success: false, message: "Attendance cannot be marked on a holiday." });
    }

    if (!["MORNING", "AFTERNOON"].includes(session)) {
      return res.status(400).json({ success: false, message: "Invalid session" });
    }

    const classData = await prisma.class.findUnique({ where: { id: classId } });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    const isClassTeacher = classData.teacherId && classData.teacherId === teacherId;

    // Check if they are a subject teacher for this class's standard/section
    const standardDoc = await prisma.standard.findUnique({ where: { name: classData.standard } });
    const sectionDoc = standardDoc
      ? await prisma.section.findFirst({ where: { name: classData.section, standardId: standardDoc.id } })
      : await prisma.section.findFirst({ where: { name: classData.section } });

    let isSubjectTeacher = false;
    if (standardDoc && sectionDoc) {
      const assignment = await prisma.teacherAssignment.findFirst({
        where: {
          teacherId,
          standardId: standardDoc.id,
          sectionId: sectionDoc.id,
        },
      });
      if (assignment) isSubjectTeacher = true;
    }

    if (!isClassTeacher && !isSubjectTeacher) {
      return res.status(403).json({ success: false, message: "You are not authorized to mark attendance for this class" });
    }

    // Try to create the session record (Duplicate key error handled in catch)
    const newSession = await prisma.attendanceSession.create({
      data: {
        classId,
        attendanceDate: date,
        session,
        submittedBy: teacherId,
        records: attendance,
      },
    });

    const attDate = new Date(date);
    attDate.setHours(0, 0, 0, 0);
    const now = new Date();

    if (attendance.length > 0) {
      await Promise.all(
        attendance.map((item) => {
          if (item.status === "absent") {
            notifyParentsIfAbsent(item.studentId, date, session, teacherId);
          }
          return prisma.attendance.upsert({
            where: {
              studentId_classId_date_session: {
                studentId: item.studentId,
                classId,
                date: attDate,
                session,
              },
            },
            update: {
              status: item.status,
              markedBy: teacherId,
              markedAt: now,
            },
            create: {
              studentId: item.studentId,
              classId,
              date: attDate,
              session,
              status: item.status,
              markedBy: teacherId,
              markedAt: now,
            },
          });
        })
      );
    }

    res.status(201).json({ success: true, message: "Attendance saved successfully", data: newSession });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "Attendance has already been submitted for this class and session." });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get session-wise attendance
// @route   GET /api/attendance/session/:classId
// @access  Private
const getSessionAttendance = async (req, res) => {
  try {
    const { classId } = req.params;
    const { date, session } = req.query;

    if (!date || !session) {
      return res.status(400).json({ success: false, message: "Date and session are required" });
    }

    const sessionRecord = await prisma.attendanceSession.findUnique({
      where: {
        classId_attendanceDate_session: {
          classId,
          attendanceDate: date,
          session,
        },
      },
      include: {
        submitter: { select: { id: true, name: true, email: true } },
      },
    });

    if (sessionRecord) {
      let enrichedRecords = sessionRecord.records;
      if (Array.isArray(sessionRecord.records) && sessionRecord.records.length > 0) {
        const studentIds = sessionRecord.records
          .map((r) => (typeof r.studentId === "string" ? r.studentId : r.studentId?.id || r.studentId?._id))
          .filter(Boolean);
        const students = studentIds.length
          ? await prisma.user.findMany({
              where: { id: { in: studentIds } },
              select: { id: true, name: true, email: true },
            })
          : [];
        const studentMap = new Map(students.map((s) => [s.id, { ...s, _id: s.id }]));
        enrichedRecords = sessionRecord.records.map((r) => {
          const sid = typeof r.studentId === "string" ? r.studentId : r.studentId?.id || r.studentId?._id;
          return {
            ...r,
            studentId: studentMap.get(sid) || r.studentId,
          };
        });
      }
      sessionRecord.records = enrichedRecords;
      sessionRecord.submittedBy = sessionRecord.submitter
        ? { ...sessionRecord.submitter, _id: sessionRecord.submitter.id }
        : sessionRecord.submittedBy;
    }

    res.json({ success: true, data: sessionRecord });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get class attendance for a specific date
// @route   GET /api/attendance/class/:classId
// @access  Private
const getClassAttendance = async (req, res) => {
  try {
    const { classId } = req.params;
    const dateStr = req.query.date;

    const classData = await prisma.class.findUnique({ where: { id: classId } });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    if (req.user.role === "teacher" && classData.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const where = { classId };
    if (dateStr) {
      const searchDate = new Date(dateStr);
      searchDate.setHours(0, 0, 0, 0);
      where.date = searchDate;
    }

    const records = await prisma.attendance.findMany({
      where,
      include: { student: { select: { id: true, name: true, email: true } } },
      orderBy: { date: "desc" },
    });

    const formatted = records.map((r) => ({
      ...r,
      studentId: r.student ? { ...r.student, _id: r.student.id } : r.studentId,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's own attendance
// @route   GET /api/attendance/my
// @access  Private (Student only)
const getStudentAttendance = async (req, res) => {
  try {
    const records = await prisma.attendance.findMany({
      where: { studentId: req.user.id },
      include: { class: { select: { id: true, className: true } } },
      orderBy: { date: "desc" },
    });

    let present = 0;
    let absent = 0;
    let leave = 0;

    const formatted = records.map((r) => {
      if (r.status === "present") present++;
      if (r.status === "absent") absent++;
      if (r.status === "leave") leave++;
      return {
        ...r,
        classId: r.class ? { ...r.class, _id: r.class.id } : r.classId,
      };
    });

    const totalCalculated = present + absent;
    const percentage = totalCalculated === 0 ? 0 : Math.round((present / totalCalculated) * 100);

    res.json({
      success: true,
      data: {
        records: formatted,
        stats: {
          present,
          absent,
          leave,
          percentage,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update single attendance record
// @route   PATCH /api/attendance/:attendanceId
// @access  Private (Teacher only)
const updateAttendance = async (req, res) => {
  try {
    const { status } = req.body;
    const record = await prisma.attendance.findUnique({
      where: { id: req.params.attendanceId },
      include: { class: true },
    });

    if (!record) {
      return res.status(404).json({ success: false, message: "Attendance record not found" });
    }

    if (record.class.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updated = await prisma.attendance.update({
      where: { id: record.id },
      data: {
        status,
        markedBy: req.user.id,
        markedAt: new Date(),
      },
    });

    if (status === "absent") {
      notifyParentsIfAbsent(record.studentId, record.date, null, req.user.id);
    }

    res.json({ success: true, message: "Attendance updated", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Principal Overview
// @route   GET /api/attendance/overview
// @access  Private (Principal only)
const getOverview = async (req, res) => {
  try {
    let searchDate = req.query.date;
    if (!searchDate) {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const dd = String(today.getDate()).padStart(2, "0");
      searchDate = `${yyyy}-${mm}-${dd}`;
    }

    const sessionRecords = await prisma.attendanceSession.findMany({
      where: { attendanceDate: searchDate },
      include: {
        class: true,
        submitter: { select: { id: true, name: true } },
      },
    });

    let present = 0,
      absent = 0,
      leave = 0;

    const classSessionStatus = {};
    const targetSession = req.query.session || "MORNING";

    sessionRecords.forEach((record) => {
      if (!record.class) return;
      if (!classSessionStatus[record.class.id]) {
        classSessionStatus[record.class.id] = { classId: record.class, morning: null, afternoon: null };
      }

      let pCount = 0,
        aCount = 0,
        lCount = 0;
      const recList = Array.isArray(record.records) ? record.records : [];
      recList.forEach((r) => {
        if (record.session === targetSession) {
          if (r.status === "present") present++;
          if (r.status === "absent") absent++;
          if (r.status === "leave") leave++;
        }

        if (r.status === "present") pCount++;
        if (r.status === "absent") aCount++;
        if (r.status === "leave") lCount++;
      });

      const sessionData = {
        submittedBy: record.submitter?.name || "Unknown",
        submittedAt: record.submittedAt,
        present: pCount,
        absent: aCount,
        leave: lCount,
        status: "Completed",
      };

      if (record.session === "MORNING") classSessionStatus[record.class.id].morning = sessionData;
      if (record.session === "AFTERNOON") classSessionStatus[record.class.id].afternoon = sessionData;
    });

    const totalStudents = await prisma.user.count({ where: { role: "student", status: "active" } });

    const eligibleStudentsForRate = Math.max(0, totalStudents - leave);
    const percentage =
      eligibleStudentsForRate === 0 && present === 0
        ? 0
        : eligibleStudentsForRate === 0 && present > 0
        ? 100
        : Math.round((present / eligibleStudentsForRate) * 100);

    res.json({
      success: true,
      data: {
        totalStudents,
        present,
        absent,
        leave,
        percentage,
        classSessions: Object.values(classSessionStatus),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get total attendance report (for charts)
// @route   GET /api/attendance/report/total
// @access  Private (Principal only)
const getTotalAttendanceReport = async (req, res) => {
  try {
    const { startDate, endDate, classId } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, message: "startDate and endDate are required" });
    }

    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    const studentsInSchool = await prisma.user.findMany({
      where: { role: "student", schoolId: req.user.schoolId },
      select: { id: true },
    });
    const studentIds = studentsInSchool.map((s) => s.id);

    const targetSession = req.query.session || "MORNING";

    const where = {
      date: { gte: start, lte: end },
      studentId: { in: studentIds },
      session: targetSession,
    };
    if (classId) where.classId = classId;

    const rawRecords = await prisma.attendance.findMany({
      where,
      select: { date: true, status: true },
      orderBy: { date: "asc" },
    });

    const grouped = {};
    for (const r of rawRecords) {
      const dStr = new Date(r.date).toISOString().split("T")[0];
      if (!grouped[dStr]) {
        grouped[dStr] = { date: dStr, presentCount: 0, absentCount: 0, leaveCount: 0, totalStudents: 0 };
      }
      grouped[dStr].totalStudents++;
      if (r.status === "present") grouped[dStr].presentCount++;
      else if (r.status === "absent") grouped[dStr].absentCount++;
      else if (r.status === "leave") grouped[dStr].leaveCount++;
    }

    const formattedData = Object.values(grouped)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => ({
        ...r,
        attendancePercentage: r.totalStudents === 0 ? 0 : Number(((r.presentCount / r.totalStudents) * 100).toFixed(2)),
      }));

    res.json({ success: true, data: formattedData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark teacher own attendance (Present)
// @route   POST /api/attendance/teacher/mark
// @access  Private (Teacher)
const markTeacherAttendance = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (await isHolidayDate(today)) {
      return res.status(400).json({ success: false, message: "Attendance cannot be marked on a holiday." });
    }

    const existing = await prisma.teacherAttendance.findUnique({
      where: {
        teacherId_date: {
          teacherId: req.user.id,
          date: today,
        },
      },
    });
    if (existing) {
      return res.status(400).json({ success: false, message: "Attendance already marked for today" });
    }

    const record = await prisma.teacherAttendance.create({
      data: {
        teacherId: req.user.id,
        date: today,
        status: "present",
      },
    });

    res.json({ success: true, data: record });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's today attendance status
// @route   GET /api/attendance/teacher/today
// @access  Private (Teacher)
const getTeacherTodayAttendance = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const record = await prisma.teacherAttendance.findUnique({
      where: {
        teacherId_date: {
          teacherId: req.user.id,
          date: today,
        },
      },
    });
    res.json({ success: true, data: record });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all teachers' attendance for a specific date
// @route   GET /api/attendance/teacher/all
// @access  Private (Principal)
const getAllTeachersTodayAttendance = async (req, res) => {
  try {
    const dateStr = req.query.date;
    const searchDate = dateStr ? new Date(dateStr) : new Date();
    searchDate.setHours(0, 0, 0, 0);

    const allTeachers = await prisma.user.findMany({
      where: { role: "teacher", status: "active" },
      select: { id: true, name: true, email: true, profilePic: true },
    });

    const markedAttendances = await prisma.teacherAttendance.findMany({
      where: { date: searchDate },
    });

    const result = allTeachers.map((teacher) => {
      const attendance = markedAttendances.find((a) => a.teacherId === teacher.id);
      return {
        _id: teacher.id,
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        profilePic: teacher.profilePic,
        status: attendance ? attendance.status : "absent",
      };
    });

    res.json({ success: true, data: result, date: searchDate });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's attendance history
// @route   GET /api/attendance/teacher/:id/history
// @access  Private (Principal)
const getTeacherAttendanceHistory = async (req, res) => {
  try {
    const { id } = req.params;
    const { month, year } = req.query;

    const where = { teacherId: id };

    if (month && year) {
      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0, 23, 59, 59, 999);
      where.date = { gte: startDate, lte: endDate };
    }

    const records = await prisma.teacherAttendance.findMany({
      where,
      orderBy: { date: "asc" },
    });
    res.json({ success: true, data: records });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  saveAttendance,
  saveSessionAttendance,
  getSessionAttendance,
  getClassAttendance,
  getStudentAttendance,
  updateAttendance,
  getOverview,
  getTotalAttendanceReport,
  markTeacherAttendance,
  getTeacherTodayAttendance,
  getAllTeachersTodayAttendance,
  getTeacherAttendanceHistory,
};
