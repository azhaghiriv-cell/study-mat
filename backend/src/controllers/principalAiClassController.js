const { prisma } = require("../config/prisma");
const openRouterService = require("../services/openRouterService");

// In-memory cache for Class AI analysis results
const aiClassAnalysisCache = new Map();

// Helper to calculate percentages
const calculatePercentage = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

// @desc    Get class analytics overview
// @route   GET /api/principal/ai/class-analytics/:classId
// @access  Private (Principal)
exports.getClassAnalytics = async (req, res) => {
  try {
    const { classId } = req.params;

    const targetClass = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        students: { select: { id: true, name: true, studentId: true, status: true } },
        subjects: { select: { id: true, name: true, code: true } }
      }
    });
    if (!targetClass) return res.status(404).json({ success: false, message: "Class not found" });

    const studentIds = targetClass.students.map(s => s.id);
    const totalEnrolled = studentIds.length;

    // Exams
    const examMarks = studentIds.length > 0
      ? await prisma.examMark.findMany({ where: { studentId: { in: studentIds } } })
      : [];
    const studentsWithExams = new Set(examMarks.map(m => m.studentId)).size;

    const validMarks = examMarks.filter(m => m.marksObtained != null && !m.isAbsent);
    const overallAvg = validMarks.length > 0
      ? validMarks.reduce((acc, curr) => acc + curr.marksObtained, 0) / validMarks.length
      : 0;

    // Attendance
    const attendanceRecs = await prisma.attendance.findMany({ where: { classId } });
    const presentCount = attendanceRecs.filter(a => a.status === "present").length;
    const avgAttendance = calculatePercentage(presentCount, attendanceRecs.length);

    // Homework
    const [homeworks, submissions] = await Promise.all([
      prisma.homework.findMany({ where: { classId } }),
      prisma.homeworkSubmission.findMany({ where: { classId } })
    ]);
    const totalExpectedSubmissions = homeworks.length * totalEnrolled;
    const submissionPercentage = calculatePercentage(submissions.length, totalExpectedSubmissions);

    res.json({
      success: true,
      data: {
        totalEnrolled,
        studentsWithExams,
        classAveragePercentage: Math.round(overallAvg * 100) / 100,
        averageAttendance: avgAttendance,
        homeworkSubmissionPercentage: submissionPercentage
      }
    });
  } catch (error) {
    console.error("Class Analytics Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch class analytics" });
  }
};

// @desc    Get subject-wise performance for class
// @route   GET /api/principal/ai/class-analytics/:classId/subjects
// @access  Private (Principal)
exports.getClassSubjects = async (req, res) => {
  try {
    const { classId } = req.params;

    const targetClass = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        students: { select: { id: true } },
        subjects: { select: { id: true, name: true } }
      }
    });
    if (!targetClass) return res.status(404).json({ success: false, message: "Class not found" });

    const studentIds = targetClass.students.map(s => s.id);
    const examMarks = studentIds.length > 0
      ? await prisma.examMark.findMany({
          where: { studentId: { in: studentIds } },
          include: { subject: { select: { id: true, name: true } } }
        })
      : [];

    const subjectData = {};
    examMarks.forEach(m => {
      if (m.subject && m.marksObtained != null && !m.isAbsent) {
        const subId = m.subject.id;
        if (!subjectData[subId]) {
          subjectData[subId] = {
            id: subId,
            name: m.subject.name,
            totalMarks: 0,
            count: 0
          };
        }
        subjectData[subId].totalMarks += m.marksObtained;
        subjectData[subId].count += 1;
      }
    });

    const result = Object.values(subjectData).map(s => ({
      id: s.id,
      name: s.name,
      average: Math.round((s.totalMarks / s.count) * 100) / 100
    }));

    res.json({ success: true, data: result });
  } catch (error) {
    console.error("Class Subjects Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch class subjects" });
  }
};

// @desc    Get early warning system flags
// @route   GET /api/principal/ai/class-analytics/:classId/early-warnings
// @access  Private (Principal)
exports.getEarlyWarnings = async (req, res) => {
  try {
    const { classId } = req.params;
    const { markThreshold = 40, attendanceThreshold = 75, homeworkThreshold = 50 } = req.query;

    const targetClass = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true, name: true, studentId: true } } }
    });
    if (!targetClass) return res.status(404).json({ success: false, message: "Class not found" });

    const studentIds = targetClass.students.map(s => s.id);

    // Fetch data concurrently
    const [examMarks, attendanceRecs, homeworks, submissions] = await Promise.all([
      studentIds.length > 0 ? prisma.examMark.findMany({ where: { studentId: { in: studentIds } } }) : [],
      studentIds.length > 0 ? prisma.attendance.findMany({ where: { classId, studentId: { in: studentIds } } }) : [],
      prisma.homework.findMany({ where: { classId } }),
      prisma.homeworkSubmission.findMany({ where: { classId } })
    ]);

    const warnings = [];

    targetClass.students.forEach(student => {
      const sId = student.id;
      const flags = [];

      // Academic check
      const sMarks = examMarks.filter(m => m.studentId === sId && m.marksObtained != null && !m.isAbsent);
      if (sMarks.length > 0) {
        const avg = sMarks.reduce((acc, curr) => acc + curr.marksObtained, 0) / sMarks.length;
        if (avg < markThreshold) {
          flags.push({
            type: "Academic",
            description: `Average marks (${Math.round(avg)}%) below threshold (${markThreshold}%)`,
            recommendation: "Academic support recommended"
          });
        }
      }

      // Attendance check
      const sAtt = attendanceRecs.filter(a => a.studentId === sId);
      if (sAtt.length > 0) {
        const present = sAtt.filter(a => a.status === "present").length;
        const attPct = calculatePercentage(present, sAtt.length);
        if (attPct < attendanceThreshold) {
          flags.push({
            type: "Attendance",
            description: `Attendance (${attPct}%) below threshold (${attendanceThreshold}%)`,
            recommendation: "Attendance follow-up suggested"
          });
        }
      }

      // Homework check
      if (homeworks.length > 0) {
        const sSubs = submissions.filter(s => s.studentId === sId).length;
        const hwPct = calculatePercentage(sSubs, homeworks.length);
        if (hwPct < homeworkThreshold) {
          flags.push({
            type: "Homework",
            description: `Homework completion (${hwPct}%) below threshold (${homeworkThreshold}%)`,
            recommendation: "Homework follow-up suggested"
          });
        }
      }

      if (flags.length > 0) {
        warnings.push({
          student: {
            id: student.id,
            name: student.name,
            identifier: student.studentId
          },
          flags
        });
      }
    });

    res.json({ success: true, data: warnings });
  } catch (error) {
    console.error("Early Warnings Error:", error);
    res.status(500).json({ success: false, message: "Failed to calculate early warnings" });
  }
};

// @desc    Generate AI Class Summary
// @route   POST /api/principal/ai/class-analytics/:classId/summary
// @access  Private (Principal)
exports.generateClassSummary = async (req, res) => {
  try {
    const { classId } = req.params;

    const targetClass = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        students: { select: { id: true, name: true } },
        subjects: { select: { id: true, name: true } }
      }
    });
    if (!targetClass) return res.status(404).json({ success: false, message: "Class not found" });

    // Cache check
    const cacheKey = `ai_class_summary_${classId}`;
    if (aiClassAnalysisCache.has(cacheKey)) {
      const cachedData = aiClassAnalysisCache.get(cacheKey);
      if (Date.now() - cachedData.timestamp < 3600000) {
        return res.json({ success: true, data: cachedData.result, cached: true });
      }
      aiClassAnalysisCache.delete(cacheKey);
    }

    const studentIds = targetClass.students.map(s => s.id);

    // Aggregate minimal stats
    const [examMarks, attendanceRecs, homeworks, submissions] = await Promise.all([
      studentIds.length > 0
        ? prisma.examMark.findMany({
            where: { studentId: { in: studentIds } },
            include: { subject: { select: { id: true, name: true } } }
          })
        : [],
      prisma.attendance.findMany({ where: { classId } }),
      prisma.homework.findMany({ where: { classId } }),
      prisma.homeworkSubmission.findMany({ where: { classId } })
    ]);

    const validMarks = examMarks.filter(m => m.marksObtained != null && !m.isAbsent);
    const overallAvg = validMarks.length > 0 ? validMarks.reduce((a, b) => a + b.marksObtained, 0) / validMarks.length : 0;

    const presentCount = attendanceRecs.filter(a => a.status === "present").length;
    const avgAttendance = calculatePercentage(presentCount, attendanceRecs.length);

    const totalExpectedSubmissions = homeworks.length * studentIds.length;
    const submissionPercentage = calculatePercentage(submissions.length, totalExpectedSubmissions);

    const subjectAverages = {};
    validMarks.forEach(m => {
      if (m.subject) {
        const subName = m.subject.name;
        if (!subjectAverages[subName]) subjectAverages[subName] = { total: 0, count: 0 };
        subjectAverages[subName].total += m.marksObtained;
        subjectAverages[subName].count++;
      }
    });

    const formattedSubjects = Object.keys(subjectAverages).map(sub => ({
      subject: sub,
      average: Math.round((subjectAverages[sub].total / subjectAverages[sub].count) * 100) / 100
    }));

    const aiPayload = {
      className: `${targetClass.standard} ${targetClass.section}`,
      totalStudents: studentIds.length,
      overallAverage: Math.round(overallAvg),
      attendancePercentage: avgAttendance,
      homeworkCompletionPercentage: submissionPercentage,
      subjectPerformance: formattedSubjects,
      generatedAt: new Date().toISOString()
    };

    const aiAnalysis = await openRouterService.analyzeClass(aiPayload);

    aiClassAnalysisCache.set(cacheKey, { timestamp: Date.now(), result: aiAnalysis });
    res.json({ success: true, data: aiAnalysis });
  } catch (error) {
    console.error("AI Class Summary Error:", error);
    if (error.message && error.message.includes("OpenRouter API key")) {
      return res.status(503).json({ success: false, message: "AI Summary is unavailable." });
    }
    if (error.message && error.message.includes("rate limit")) {
      return res.status(429).json({ success: false, message: "AI Summary is busy. Try again." });
    }
    res.status(500).json({ success: false, message: "Failed to generate AI Class Summary" });
  }
};

// @desc    Compare multiple classes
// @route   GET /api/principal/ai/class-analytics/compare
// @access  Private (Principal)
exports.compareClasses = async (req, res) => {
  try {
    const { classIds } = req.query; // Expecting comma-separated IDs
    if (!classIds) return res.status(400).json({ success: false, message: "classIds parameter is required" });

    const ids = classIds.split(",");
    const classes = await prisma.class.findMany({
      where: { id: { in: ids } },
      include: { students: { select: { id: true } } }
    });

    const comparisonData = await Promise.all(classes.map(async (cls) => {
      const studentIds = cls.students.map(s => s.id);

      const examMarks = studentIds.length > 0
        ? await prisma.examMark.findMany({
            where: { studentId: { in: studentIds } },
            include: { subject: { select: { id: true, name: true } } }
          })
        : [];
      const validMarks = examMarks.filter(m => m.marksObtained != null && !m.isAbsent);
      const overallAvg = validMarks.length > 0 ? validMarks.reduce((a, b) => a + b.marksObtained, 0) / validMarks.length : 0;

      const subjectAverages = {};
      validMarks.forEach(m => {
        if (m.subject) {
          const subName = m.subject.name;
          if (!subjectAverages[subName]) subjectAverages[subName] = { total: 0, count: 0 };
          subjectAverages[subName].total += m.marksObtained;
          subjectAverages[subName].count++;
        }
      });
      const formattedSubjects = Object.keys(subjectAverages).map(sub => ({
        subject: sub,
        average: Math.round((subjectAverages[sub].total / subjectAverages[sub].count) * 100) / 100
      }));

      const attendanceRecs = await prisma.attendance.findMany({ where: { classId: cls.id } });
      const avgAttendance = calculatePercentage(attendanceRecs.filter(a => a.status === "present").length, attendanceRecs.length);

      const [homeworks, submissions] = await Promise.all([
        prisma.homework.findMany({ where: { classId: cls.id } }),
        prisma.homeworkSubmission.findMany({ where: { classId: cls.id } })
      ]);
      const totalExpectedSubmissions = homeworks.length * studentIds.length;
      const submissionPercentage = calculatePercentage(submissions.length, totalExpectedSubmissions);

      return {
        id: cls.id,
        name: `${cls.standard} ${cls.section}`,
        enrolled: studentIds.length,
        averageMarks: Math.round(overallAvg * 100) / 100,
        averageAttendance: avgAttendance,
        homeworkSubmission: submissionPercentage,
        subjects: formattedSubjects
      };
    }));

    res.json({ success: true, data: comparisonData });
  } catch (error) {
    console.error("Class Comparison Error:", error);
    res.status(500).json({ success: false, message: "Failed to compare classes" });
  }
};
