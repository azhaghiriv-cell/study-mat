const { prisma } = require("../config/prisma");

// Helper to determine if a period is morning or afternoon for summary
const determineSessionSummary = (periodTime, periodNumber) => {
  if (!periodTime) return null;
  const hour = parseInt(periodTime.split(":")[0]);
  if (hour < 12) return "MORNING";
  return "AFTERNOON";
};

// @desc    Get classes assigned to teacher
// @route   GET /api/class-sessions/classes
// @access  Private (Teacher)
const getTeacherClasses = async (req, res) => {
  try {
    const teacherId = req.user.id;

    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId },
      include: { standard: true, section: true },
    });

    const standardSectionMap = {};
    assignments.forEach((a) => {
      if (a.standard && a.section) {
        standardSectionMap[`${a.standard.id}-${a.section.id}`] = true;
        standardSectionMap[`${a.standard.name}-${a.section.name}`] = true;
      }
    });

    const allActiveClasses = await prisma.class.findMany({ where: { status: "active" } });

    const accessibleClasses = [];
    allActiveClasses.forEach((c) => {
      const isClassTeacher = c.teacherId === teacherId;
      let isSubjectTeacher = false;
      if (c.standardId && c.sectionId) {
        isSubjectTeacher = standardSectionMap[`${c.standardId}-${c.sectionId}`] === true;
      } else {
        isSubjectTeacher = standardSectionMap[`${c.standard}-${c.section}`] === true;
      }

      if (isClassTeacher || isSubjectTeacher) {
        accessibleClasses.push(c);
      }
    });

    const uniqueClassesMap = new Map();
    accessibleClasses.forEach((c) => uniqueClassesMap.set(c.id, c));

    const allTimetables = await prisma.timetable.findMany({ include: { class: true } });
    allTimetables.forEach((t) => {
      const hasTeacher = Array.isArray(t.periods) && t.periods.some((p) => p.subjectTeacherId === teacherId);
      if (hasTeacher && t.class && t.class.status === "active") {
        uniqueClassesMap.set(t.class.id, t.class);
      }
    });

    const finalClasses = Array.from(uniqueClassesMap.values());

    res.json({ success: true, data: finalClasses });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get timetable with session statuses for a specific date
// @route   GET /api/class-sessions/:classId/timetable?date=YYYY-MM-DD
// @access  Private (Teacher)
const getTimetableForSession = async (req, res) => {
  try {
    const { classId } = req.params;
    const { date } = req.query;

    if (!date) {
      return res.status(400).json({ success: false, message: "Date is required" });
    }

    const dayOfWeek = new Date(date).toLocaleDateString("en-US", { weekday: "long" });

    const timetable = await prisma.timetable.findFirst({ where: { classId } });

    if (!timetable) {
      return res.json({ success: true, data: [], message: "No timetable found" });
    }

    const rawPeriods = Array.isArray(timetable.periods) ? timetable.periods : [];
    const dayPeriodsRaw = rawPeriods.filter((p) => p.day === dayOfWeek && p.type === "regular");

    // Enrich subjectTeacherId with { _id, id, name }
    const teacherIds = [...new Set(dayPeriodsRaw.map((p) => p.subjectTeacherId).filter(Boolean))];
    const teachers = teacherIds.length
      ? await prisma.user.findMany({ where: { id: { in: teacherIds } }, select: { id: true, name: true } })
      : [];
    const teacherMap = new Map(teachers.map((t) => [t.id, { ...t, _id: t.id }]));
    const dayPeriods = dayPeriodsRaw.map((p) => ({
      ...p,
      subjectTeacherId: p.subjectTeacherId && teacherMap.has(p.subjectTeacherId) ? teacherMap.get(p.subjectTeacherId) : p.subjectTeacherId,
    }));

    const sessions = await prisma.classSession.findMany({ where: { classId, date } });
    const sessionMap = {};
    sessions.forEach((s) => {
      sessionMap[s.periodNumber] = s;
    });

    const teacherId = req.user.id;
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId },
      include: { standard: true, section: true },
    });
    const classDoc = await prisma.class.findUnique({ where: { id: classId } });

    const subAssignments = await prisma.substituteAssignment.findMany({
      where: {
        timetableId: timetable.id,
        date,
        status: { in: ["ASSIGNED", "COMPLETED"] },
      },
    });
    const subMap = {};
    subAssignments.forEach((s) => {
      subMap[s.periodNumber] = s;
    });

    const todayStr = new Date(date);
    todayStr.setHours(0, 0, 0, 0);
    const myLeave = await prisma.teacherAttendance.findFirst({
      where: {
        teacherId,
        date: todayStr,
        status: { in: ["leave", "absent"] },
      },
    });
    const iAmOnLeave = !!myLeave;

    const result = dayPeriods.map((p) => {
      const session = sessionMap[p.periodNumber];
      const subAssignment = subMap[p.periodNumber];

      let isMyPeriod = false;
      let isOnLeave = false;
      let isSubstitute = false;

      if (p.subjectTeacherId && p.subjectTeacherId.id && p.subjectTeacherId.id === teacherId) {
        isMyPeriod = true;
      }

      if (!isMyPeriod && classDoc) {
        for (const a of assignments) {
          if (a.standard && a.section) {
            const aClassName = `${a.standard.name} - ${a.section.name}`;
            if (aClassName === classDoc.className) {
              if (
                (a.subjectId && p.subjectId && a.subjectId === p.subjectId) ||
                (a.subject && p.subject && a.subject.toLowerCase() === p.subject.toLowerCase()) ||
                a.isClassTeacher
              ) {
                isMyPeriod = true;
                break;
              }
            }
          }
        }
      }

      if (subAssignment) {
        if (subAssignment.originalTeacherId === teacherId) {
          isOnLeave = true;
          isMyPeriod = false;
        } else if (subAssignment.substituteTeacherId === teacherId) {
          isMyPeriod = true;
          isSubstitute = true;
        } else {
          isMyPeriod = false;
        }
      } else if (isMyPeriod && iAmOnLeave) {
        isOnLeave = true;
        isMyPeriod = false;
      }

      return {
        timetableId: timetable.id,
        period: p,
        sessionStatus: session ? session.sessionStatus : "NOT_STARTED",
        sessionId: session ? session.id : null,
        isMyPeriod,
        isOnLeave,
        isSubstitute,
        substituteAssignment: subAssignment || null,
        actualTeacherId: session ? session.actualTeacherId : null,
      };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Initialize or get existing class session
// @route   POST /api/class-sessions/initialize
// @access  Private (Teacher)
const initializeSession = async (req, res) => {
  try {
    const { classId, timetableId, periodNumber, date } = req.body;
    const teacherId = req.user.id;

    const timetable = await prisma.timetable.findUnique({ where: { id: timetableId } });
    if (!timetable) return res.status(404).json({ success: false, message: "Timetable not found" });

    const periods = Array.isArray(timetable.periods) ? timetable.periods : [];
    const period = periods.find((p) => p.periodNumber === periodNumber && p.type === "regular");
    if (!period) return res.status(404).json({ success: false, message: "Period not found" });

    let isAuthorized = false;
    if (period.subjectTeacherId && period.subjectTeacherId === teacherId) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      const assignments = await prisma.teacherAssignment.findMany({
        where: { teacherId },
        include: { standard: true, section: true },
      });
      const classDoc = await prisma.class.findUnique({ where: { id: classId } });
      if (classDoc) {
        for (const a of assignments) {
          if (a.standard && a.section) {
            const aClassName = `${a.standard.name} - ${a.section.name}`;
            if (aClassName === classDoc.className) {
              if (
                (a.subjectId && period.subjectId && a.subjectId === period.subjectId) ||
                (a.subject && period.subject && a.subject.toLowerCase() === period.subject.toLowerCase()) ||
                a.isClassTeacher
              ) {
                isAuthorized = true;
                break;
              }
            }
          }
        }
      }
    }

    let isSubstitute = false;
    const actualTeacherId = req.user.id;
    let originalTeacherId = period.subjectTeacherId || teacherId;

    const subAssignment = await prisma.substituteAssignment.findFirst({
      where: {
        timetableId,
        date,
        periodNumber,
        status: { in: ["ASSIGNED", "COMPLETED"] },
      },
    });

    if (subAssignment) {
      if (subAssignment.substituteTeacherId === teacherId) {
        isAuthorized = true;
        isSubstitute = true;
        originalTeacherId = subAssignment.originalTeacherId;
      } else if (subAssignment.originalTeacherId === teacherId) {
        isAuthorized = false;
      }
    } else if (isAuthorized) {
      const todayStr = new Date(date);
      todayStr.setHours(0, 0, 0, 0);
      const myLeave = await prisma.teacherAttendance.findFirst({
        where: {
          teacherId,
          date: todayStr,
          status: { in: ["leave", "absent"] },
        },
      });
      if (myLeave) {
        return res.status(403).json({ success: false, message: "You are on approved leave for this date and cannot start a session." });
      }
    }

    if (!isAuthorized) {
      return res.status(403).json({ success: false, message: "You are not authorized to start a session for this period" });
    }

    let session = await prisma.classSession.findUnique({
      where: {
        date_classId_periodNumber_teacherId: {
          date,
          classId,
          periodNumber,
          teacherId: originalTeacherId,
        },
      },
    });

    if (!session) {
      session = await prisma.classSession.create({
        data: {
          date,
          classId,
          timetableId,
          periodNumber,
          subject: period.subject || "",
          teacherId: originalTeacherId,
          actualTeacherId,
          isSubstitute,
          substituteAssignmentId: isSubstitute ? subAssignment.id : null,
          sessionStatus: "NOT_STARTED",
        },
      });
    }

    res.json({ success: true, data: session });
  } catch (error) {
    if (error.code === "P2002") {
      const session = await prisma.classSession.findFirst({
        where: { classId: req.body.classId, date: req.body.date, periodNumber: req.body.periodNumber },
      });
      return res.json({ success: true, data: session });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get session details by ID
// @route   GET /api/class-sessions/session/:sessionId
// @access  Private
const getSessionById = async (req, res) => {
  try {
    const session = await prisma.classSession.findUnique({
      where: { id: req.params.sessionId },
      include: {
        class: { select: { id: true, className: true, standard: true, section: true } },
        teacher: { select: { id: true, name: true, email: true, profilePic: true } },
        homework: true,
      },
    });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    let enrichedAttendance = session.attendance;
    if (Array.isArray(session.attendance) && session.attendance.length > 0) {
      const studentIds = session.attendance
        .map((a) => (typeof a.studentId === "string" ? a.studentId : a.studentId?.id || a.studentId?._id))
        .filter(Boolean);
      const students = studentIds.length
        ? await prisma.user.findMany({
            where: { id: { in: studentIds } },
            select: { id: true, name: true, email: true, profilePic: true, studentId: true },
          })
        : [];
      const sMap = new Map(students.map((s) => [s.id, { ...s, _id: s.id }]));
      enrichedAttendance = session.attendance.map((a) => {
        const sid = typeof a.studentId === "string" ? a.studentId : a.studentId?.id || a.studentId?._id;
        return {
          ...a,
          studentId: sMap.get(sid) || a.studentId,
        };
      });
    }

    const formatted = {
      ...session,
      attendance: enrichedAttendance,
      classId: session.class ? { ...session.class, _id: session.class.id } : session.classId,
      teacherId: session.teacher ? { ...session.teacher, _id: session.teacher.id } : session.teacherId,
      homeworkId: session.homework ? { ...session.homework, _id: session.homework.id } : session.homeworkId,
    };

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit attendance for session
// @route   PUT /api/class-sessions/:sessionId/attendance
// @access  Private (Teacher)
const saveSessionAttendance = async (req, res) => {
  try {
    const { attendance } = req.body;
    const session = await prisma.classSession.findUnique({
      where: { id: req.params.sessionId },
      include: { timetable: true },
    });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });
    const isAuthorized =
      session.teacherId === req.user.id ||
      (session.isSubstitute && session.actualTeacherId === req.user.id);
    if (!isAuthorized) return res.status(403).json({ success: false, message: "Unauthorized" });

    const newStatus = session.sessionStatus === "NOT_STARTED" ? "ATTENDANCE_COMPLETED" : session.sessionStatus;

    const updatedSession = await prisma.classSession.update({
      where: { id: session.id },
      data: {
        attendance,
        sessionStatus: newStatus,
      },
    });

    const periods = Array.isArray(session.timetable?.periods) ? session.timetable.periods : [];
    const period = periods.find((p) => p.periodNumber === session.periodNumber);
    const timeSession = determineSessionSummary(period?.startTime, session.periodNumber);

    if (timeSession) {
      const existingSummary = await prisma.attendanceSession.findUnique({
        where: {
          classId_attendanceDate_session: {
            classId: session.classId,
            attendanceDate: session.date,
            session: timeSession,
          },
        },
      });

      if (!existingSummary) {
        await prisma.attendanceSession.create({
          data: {
            classId: session.classId,
            attendanceDate: session.date,
            session: timeSession,
            submittedBy: req.user.id,
            records: attendance.map((a) => ({ studentId: a.studentId, status: a.status })),
          },
        });

        const attDate = new Date(session.date);
        attDate.setHours(0, 0, 0, 0);
        const now = new Date();

        if (attendance.length > 0) {
          await Promise.all(
            attendance.map((item) =>
              prisma.attendance.upsert({
                where: {
                  studentId_classId_date_session: {
                    studentId: item.studentId,
                    classId: session.classId,
                    date: attDate,
                    session: timeSession,
                  },
                },
                update: {
                  status: item.status,
                  markedBy: req.user.id,
                  markedAt: now,
                },
                create: {
                  studentId: item.studentId,
                  classId: session.classId,
                  date: attDate,
                  session: timeSession,
                  status: item.status,
                  markedBy: req.user.id,
                  markedAt: now,
                },
              })
            )
          );
        }
      }
    }

    res.json({ success: true, message: "Attendance saved", data: updatedSession });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit class record for session
// @route   PUT /api/class-sessions/:sessionId/class-record
// @access  Private (Teacher)
const saveClassRecord = async (req, res) => {
  try {
    const { chapterId, chapter, topic, classRecord, lessonStatus } = req.body;
    const session = await prisma.classSession.findUnique({ where: { id: req.params.sessionId } });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });
    const isAuthorized =
      session.teacherId === req.user.id ||
      (session.isSubstitute && session.actualTeacherId === req.user.id);
    if (!isAuthorized) return res.status(403).json({ success: false, message: "Unauthorized" });

    const newStatus =
      session.sessionStatus === "ATTENDANCE_COMPLETED" ? "CLASS_RECORD_COMPLETED" : session.sessionStatus;

    const updated = await prisma.classSession.update({
      where: { id: session.id },
      data: {
        chapterId: chapterId || session.chapterId,
        chapter: chapter !== undefined ? chapter : session.chapter,
        topic: topic !== undefined ? topic : session.topic,
        classRecord: classRecord !== undefined ? classRecord : session.classRecord,
        lessonStatus: lessonStatus || session.lessonStatus,
        sessionStatus: newStatus,
      },
    });

    res.json({ success: true, message: "Class record saved", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit lesson log for session
// @route   PUT /api/class-sessions/:sessionId/lesson-log
// @access  Private (Teacher)
const saveLessonLog = async (req, res) => {
  try {
    const { lessonLog, pagesCovered, teachingMethod, teacherNotes } = req.body;
    const session = await prisma.classSession.findUnique({ where: { id: req.params.sessionId } });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });
    const isAuthorized =
      session.teacherId === req.user.id ||
      (session.isSubstitute && session.actualTeacherId === req.user.id);
    if (!isAuthorized) return res.status(403).json({ success: false, message: "Unauthorized" });

    const newStatus =
      session.sessionStatus === "CLASS_RECORD_COMPLETED" || session.sessionStatus === "ATTENDANCE_COMPLETED"
        ? "LESSON_LOG_COMPLETED"
        : session.sessionStatus;

    const updated = await prisma.classSession.update({
      where: { id: session.id },
      data: {
        lessonLog: lessonLog !== undefined ? lessonLog : session.lessonLog,
        pagesCovered: pagesCovered !== undefined ? pagesCovered : session.pagesCovered,
        teachingMethod: teachingMethod || session.teachingMethod,
        teacherNotes: teacherNotes !== undefined ? teacherNotes : session.teacherNotes,
        sessionStatus: newStatus,
      },
    });

    res.json({ success: true, message: "Lesson log saved", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit homework for session
// @route   POST /api/class-sessions/:sessionId/homework
// @access  Private (Teacher)
const saveHomework = async (req, res) => {
  try {
    const { title, description, dueDate, priority, attachments } = req.body;
    const session = await prisma.classSession.findUnique({ where: { id: req.params.sessionId } });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    const isAuthorized =
      session.teacherId === req.user.id ||
      (session.isSubstitute && session.actualTeacherId === req.user.id);
    if (!isAuthorized) return res.status(403).json({ success: false, message: "Unauthorized" });

    let subjectDoc = await prisma.subject.findUnique({ where: { name: session.subject } });
    if (!subjectDoc) {
      const code = session.subject.substring(0, 3).toUpperCase();
      subjectDoc = await prisma.subject.create({
        data: { name: session.subject, code },
      });
    }

    const homework = await prisma.homework.create({
      data: {
        title: title || `Homework for ${session.subject}`,
        description,
        classId: session.classId,
        subjectId: subjectDoc.id,
        teacherId: req.user.id,
        dueDate: new Date(dueDate),
        priority: priority || "normal",
        attachments: attachments || [],
        status: "published",
        publishedAt: new Date(),
      },
    });

    const newStatus =
      session.sessionStatus === "LESSON_LOG_COMPLETED" || session.sessionStatus === "CLASS_RECORD_COMPLETED"
        ? "HOMEWORK_COMPLETED"
        : session.sessionStatus;

    const updated = await prisma.classSession.update({
      where: { id: session.id },
      data: {
        homeworkId: homework.id,
        sessionStatus: newStatus,
      },
    });

    res.json({ success: true, message: "Homework assigned", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Complete the session
// @route   PUT /api/class-sessions/:sessionId/complete
// @access  Private (Teacher)
const completeSession = async (req, res) => {
  try {
    const session = await prisma.classSession.findUnique({ where: { id: req.params.sessionId } });

    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    const isAuthorized =
      session.teacherId === req.user.id ||
      (session.isSubstitute && session.actualTeacherId === req.user.id);
    if (!isAuthorized) return res.status(403).json({ success: false, message: "Unauthorized" });

    const updated = await prisma.classSession.update({
      where: { id: session.id },
      data: {
        sessionStatus: "COMPLETED",
        completedAt: new Date(),
      },
    });

    if (session.isSubstitute && session.substituteAssignmentId) {
      await prisma.substituteAssignment.update({
        where: { id: session.substituteAssignmentId },
        data: { status: "COMPLETED" },
      });
    }

    res.json({ success: true, message: "Session completed", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get session details for Principal monitoring
// @route   GET /api/class-sessions/monitoring
// @access  Private (Principal)
const getMonitoringData = async (req, res) => {
  try {
    const { date, classId } = req.query;

    const where = {};
    if (date) where.date = date;
    if (classId) where.classId = classId;

    const sessions = await prisma.classSession.findMany({
      where,
      include: {
        class: { select: { id: true, className: true, standard: true, section: true } },
        teacher: { select: { id: true, name: true, email: true } },
        actualTeacher: { select: { id: true, name: true, email: true } },
        substituteAssignment: true,
      },
      orderBy: { periodNumber: "asc" },
    });

    const formatted = sessions.map((s) => ({
      ...s,
      classId: s.class ? { ...s.class, _id: s.class.id } : s.classId,
      teacherId: s.teacher ? { ...s.teacher, _id: s.teacher.id } : s.teacherId,
      actualTeacherId: s.actualTeacher ? { ...s.actualTeacher, _id: s.actualTeacher.id } : s.actualTeacherId,
      substituteAssignmentId: s.substituteAssignment
        ? { ...s.substituteAssignment, _id: s.substituteAssignment.id }
        : s.substituteAssignmentId,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get class sessions for a specific child
// @route   GET /api/class-sessions/parent/children/:childId
// @access  Private (Parent)
const getParentChildClassSessions = async (req, res) => {
  try {
    const { childId } = req.params;
    const { date } = req.query;

    if (!date) {
      return res.status(400).json({ success: false, message: "Date is required" });
    }

    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } },
    });
    if (!parent || !parent.children.some((c) => c.id === childId)) {
      return res.status(403).json({ success: false, message: "Unauthorized to access this child's data" });
    }

    const child = await prisma.user.findUnique({ where: { id: childId } });
    if (!child) {
      return res.status(404).json({ success: false, message: "Child not found" });
    }

    const childClass = await prisma.class.findFirst({
      where: { students: { some: { id: childId } } },
    });
    if (!childClass) {
      return res.status(404).json({ success: false, message: "Child class not found" });
    }

    const sessions = await prisma.classSession.findMany({
      where: { classId: childClass.id, date },
      include: {
        teacher: { select: { id: true, name: true, profilePic: true } },
        subjectRef: { select: { id: true, name: true } },
        homework: { select: { id: true, title: true } },
      },
      orderBy: { periodNumber: "asc" },
    });

    const result = sessions.map((session) => {
      let studentStatus = "Not Taken";
      const attList = Array.isArray(session.attendance) ? session.attendance : [];
      if (attList.length > 0) {
        const studentRecord = attList.find((a) => a.studentId === childId);
        if (studentRecord) {
          studentStatus = studentRecord.status;
        } else {
          studentStatus = "absent";
        }
      }

      return {
        _id: session.id,
        id: session.id,
        periodNumber: session.periodNumber,
        subject: session.subject,
        teacher: session.teacher ? session.teacher.name : "Unknown",
        sessionStatus: session.sessionStatus,
        chapter: session.chapter,
        topic: session.topic,
        lessonLog: session.lessonLog,
        homeworkAssigned: !!session.homework,
        homeworkTitle: session.homework ? session.homework.title : null,
        studentStatus,
      };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getTeacherClasses,
  getTimetableForSession,
  initializeSession,
  getSessionById,
  saveSessionAttendance,
  saveClassRecord,
  saveLessonLog,
  saveHomework,
  completeSession,
  getMonitoringData,
  getParentChildClassSessions
};
