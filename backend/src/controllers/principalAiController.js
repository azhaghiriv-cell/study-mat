const { prisma } = require("../config/prisma");
const openRouterService = require("../services/openRouterService");

// In-memory cache for AI analysis results
const aiAnalysisCache = new Map();

// @desc    Get dashboard overview metrics
// @route   GET /api/principal/ai/overview
// @access  Private (Principal)
exports.getOverview = async (req, res) => {
  try {
    const totalStudents = await prisma.user.count({ where: { role: "student" } });

    // Students with recorded exam results
    const uniqueStudentsWithExams = await prisma.examMark.findMany({
      distinct: ["studentId"],
      select: { studentId: true }
    });
    const studentsWithExams = uniqueStudentsWithExams.length;

    // Overall exam average
    const marksAgg = await prisma.examMark.aggregate({
      where: { marksObtained: { not: null } },
      _avg: { marksObtained: true }
    });
    const overallExamAverage = marksAgg._avg.marksObtained || 0;

    // Average attendance percentage
    const [totalAtt, presentAtt] = await Promise.all([
      prisma.attendance.count(),
      prisma.attendance.count({ where: { status: "present" } })
    ]);
    const avgAttendance = totalAtt > 0 ? (presentAtt / totalAtt) * 100 : 0;

    // Students requiring attention (less than 40% in exams)
    const studentsRequiringAttention = await prisma.examMark.findMany({
      where: { marksObtained: { lt: 40 } },
      distinct: ["studentId"],
      select: { studentId: true }
    });
    const requiringAttentionCount = studentsRequiringAttention.length;

    res.json({
      success: true,
      data: {
        totalStudents,
        studentsWithExams,
        overallExamAverage: Math.round(overallExamAverage * 100) / 100,
        averageAttendance: Math.round(avgAttendance * 100) / 100,
        studentsRequiringAttention: requiringAttentionCount
      }
    });
  } catch (error) {
    console.error("AI Overview Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch AI dashboard overview" });
  }
};

// @desc    Get searchable student list
// @route   GET /api/principal/ai/students
// @access  Private (Principal)
exports.getStudents = async (req, res) => {
  try {
    const { search, classId, page = 1, limit = 10 } = req.query;

    const where = { role: "student" };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { studentId: { contains: search, mode: "insensitive" } },
        { grNumber: { contains: search, mode: "insensitive" } }
      ];
    }

    // If filtering by class, we need to find students in that class
    if (classId) {
      const cls = await prisma.class.findUnique({ where: { id: classId }, select: { id: true } });
      if (!cls) {
        return res.json({ success: true, data: [], pagination: { total: 0, pages: 0, page: 1, limit: 10 } });
      }
      where.enrolledClasses = { some: { id: classId } };
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const [total, students] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          studentId: true,
          grNumber: true,
          profilePic: true,
          role: true,
          status: true
        },
        skip,
        take: limitNum
      })
    ]);

    // Attach basic stats for each student
    const enrichedStudents = await Promise.all(students.map(async (student) => {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: student.id } } },
        select: { id: true, className: true, standard: true, section: true }
      });

      const attendanceRecs = await prisma.attendance.findMany({ where: { studentId: student.id } });
      const totalDays = attendanceRecs.length;
      const presentDays = attendanceRecs.filter(a => a.status === "present").length;
      const attPercentage = totalDays > 0 ? (presentDays / totalDays) * 100 : 0;

      const latestMark = await prisma.examMark.findFirst({
        where: { studentId: student.id },
        orderBy: { createdAt: "desc" },
        include: { subject: { select: { id: true, name: true } } }
      });

      return {
        ...student,
        classInfo: studentClass ? `${studentClass.className} ${studentClass.section}` : "N/A",
        attendancePercentage: Math.round(attPercentage),
        latestExamPerformance: latestMark ? latestMark.marksObtained : "N/A"
      };
    }));

    res.json({
      success: true,
      data: enrichedStudents,
      pagination: {
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum),
        limit: limitNum
      }
    });
  } catch (error) {
    console.error("AI Students Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch student list" });
  }
};

// @desc    Get detailed student data for AI dashboard
// @route   GET /api/principal/ai/student/:studentId
// @access  Private (Principal)
exports.getStudentDetails = async (req, res) => {
  try {
    const { studentId } = req.params;

    const student = await prisma.user.findFirst({
      where: { id: studentId, role: "student" }
    });

    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
      select: { id: true, className: true, standard: true, section: true }
    });

    // Academic Performance
    const rawExamMarks = await prisma.examMark.findMany({
      where: { studentId },
      include: {
        subject: { select: { id: true, name: true, code: true } },
        exam: { select: { id: true, examName: true, examType: true, createdAt: true } }
      },
      orderBy: { createdAt: "desc" }
    });

    const examMarks = rawExamMarks.map(m => ({
      ...m,
      subjectId: m.subject,
      examId: m.exam ? { ...m.exam, title: m.exam.examName, type: m.exam.examType } : null
    }));

    // Subject wise strengths mapping
    const subjectMarks = {};
    rawExamMarks.forEach(m => {
      if (m.subject && m.marksObtained != null) {
        const subName = m.subject.name;
        if (!subjectMarks[subName]) subjectMarks[subName] = [];
        subjectMarks[subName].push(m.marksObtained);
      }
    });

    // Attendance
    const attendanceRecs = await prisma.attendance.findMany({ where: { studentId } });
    const totalWorkingDays = attendanceRecs.length;
    const daysPresent = attendanceRecs.filter(a => a.status === "present").length;
    const daysAbsent = attendanceRecs.filter(a => a.status === "absent").length;
    const attendancePercentage = totalWorkingDays > 0 ? (daysPresent / totalWorkingDays) * 100 : 0;

    // Homework
    const submissions = await prisma.homeworkSubmission.findMany({ where: { studentId } });
    const assignedHomeworkCount = studentClass
      ? await prisma.homework.count({ where: { classId: studentClass.id } })
      : 0;
    const submittedHomeworkCount = submissions.length;
    const submissionPercentage = assignedHomeworkCount > 0 ? (submittedHomeworkCount / assignedHomeworkCount) * 100 : 0;

    res.json({
      success: true,
      data: {
        profile: {
          id: student.id,
          name: student.name,
          admissionNumber: student.grNumber || student.studentId,
          profilePhoto: student.profilePic,
          classSection: studentClass ? `${studentClass.className} ${studentClass.section}` : "N/A"
        },
        academic: {
          marks: examMarks,
          subjectAverages: Object.keys(subjectMarks).map(sub => {
            const avg = subjectMarks[sub].reduce((a, b) => a + b, 0) / subjectMarks[sub].length;
            return { subject: sub, average: Math.round(avg * 100) / 100 };
          })
        },
        attendance: {
          totalWorkingDays,
          daysPresent,
          daysAbsent,
          percentage: Math.round(attendancePercentage * 100) / 100
        },
        homework: {
          assigned: assignedHomeworkCount,
          submitted: submittedHomeworkCount,
          pending: Math.max(0, assignedHomeworkCount - submittedHomeworkCount),
          percentage: Math.round(submissionPercentage * 100) / 100
        }
      }
    });
  } catch (error) {
    console.error("AI Student Details Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch student details" });
  }
};

// @desc    Generate AI analysis for a student
// @route   POST /api/principal/ai/student/:studentId/analyze
// @access  Private (Principal)
exports.analyzeStudent = async (req, res) => {
  try {
    const { studentId } = req.params;

    // 1. Verify access & existence
    const student = await prisma.user.findFirst({
      where: { id: studentId, role: "student" },
      select: { id: true, name: true }
    });
    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    // 2. Cache check
    const cacheKey = `ai_analysis_${studentId}`;
    if (aiAnalysisCache.has(cacheKey)) {
      const cachedData = aiAnalysisCache.get(cacheKey);
      if (Date.now() - cachedData.timestamp < 3600000) {
        return res.json({ success: true, data: cachedData.result, cached: true });
      }
      aiAnalysisCache.delete(cacheKey);
    }

    // 3. Gather sanitized data for AI
    const examMarks = await prisma.examMark.findMany({
      where: { studentId },
      include: {
        subject: { select: { id: true, name: true } },
        exam: { select: { id: true, examName: true } }
      }
    });

    const simplifiedMarks = examMarks.map(m => ({
      exam: m.exam ? m.exam.examName : "Unknown",
      subject: m.subject ? m.subject.name : "Unknown",
      marksObtained: m.marksObtained
    }));

    const attendanceRecs = await prisma.attendance.findMany({ where: { studentId } });
    const totalWorkingDays = attendanceRecs.length;
    const daysPresent = attendanceRecs.filter(a => a.status === "present").length;
    const attendancePercentage = totalWorkingDays > 0 ? (daysPresent / totalWorkingDays) * 100 : 0;

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } }
    });
    const submissions = await prisma.homeworkSubmission.findMany({ where: { studentId } });
    const assignedHomeworkCount = studentClass
      ? await prisma.homework.count({ where: { classId: studentClass.id } })
      : 0;

    const aiPayload = {
      studentName: student.name,
      academicPerformance: simplifiedMarks,
      attendance: {
        totalDays: totalWorkingDays,
        daysPresent,
        percentage: Math.round(attendancePercentage)
      },
      homework: {
        assigned: assignedHomeworkCount,
        submitted: submissions.length
      }
    };

    // 4. Call OpenRouter Service
    const aiAnalysis = await openRouterService.analyzeStudent(aiPayload);

    // 5. Store in cache
    aiAnalysisCache.set(cacheKey, { timestamp: Date.now(), result: aiAnalysis });

    res.json({ success: true, data: aiAnalysis });
  } catch (error) {
    console.error("AI Analysis Error:", error);

    const errorMessage = error?.message || String(error) || "";

    if (errorMessage.includes("OpenRouter API key")) {
      return res.status(503).json({ success: false, message: "AI Analysis is currently unavailable due to configuration issues." });
    }
    if (errorMessage.includes("credits exhausted") || errorMessage.includes("402")) {
      return res.status(402).json({ success: false, message: "OpenRouter AI credits are exhausted. Please check your OpenRouter account balance." });
    }
    if (errorMessage.includes("rate limit") || errorMessage.includes("429")) {
      return res.status(429).json({ success: false, message: "AI Analysis is currently busy. Please try again later." });
    }
    if (errorMessage.includes("timed out") || errorMessage.includes("AbortError")) {
      return res.status(504).json({ success: false, message: "AI Analysis took too long to respond. Please try again." });
    }

    res.status(500).json({ success: false, message: "Failed to generate AI analysis. Please check network connection." });
  }
};
