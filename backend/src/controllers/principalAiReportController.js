const { prisma } = require("../config/prisma");
const openRouterService = require("../services/openRouterService");

// Get students list for reports
exports.getReportStudents = async (req, res) => {
  try {
    const students = await prisma.user.findMany({
      where: { role: "student" },
      select: { id: true, name: true, studentId: true, profilePic: true }
    });
    res.json({ success: true, data: students });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch students" });
  }
};

// Get raw student data for report
exports.getStudentReportData = async (req, res) => {
  try {
    const { studentId } = req.params;
    const student = await prisma.user.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, studentId: true, profilePic: true }
    });
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });

    const [examMarks, attendance, submissions, homeworks] = await Promise.all([
      prisma.examMark.findMany({
        where: { studentId },
        include: { subject: { select: { id: true, name: true } } }
      }),
      prisma.attendance.findMany({ where: { studentId } }),
      prisma.homeworkSubmission.findMany({ where: { studentId } }),
      prisma.homework.findMany()
    ]);

    const validMarks = examMarks.filter(m => m.marksObtained != null && !m.isAbsent);
    const subjectMarks = validMarks.map(m => ({
      subject: m.subject ? m.subject.name : "Unknown",
      marks: m.marksObtained,
      maxMarks: 100
    }));

    const totalMarks = subjectMarks.reduce((acc, curr) => acc + curr.marks, 0);
    const maxMarks = subjectMarks.reduce((acc, curr) => acc + curr.maxMarks, 0);
    const overallPercentage = maxMarks > 0 ? Math.round((totalMarks / maxMarks) * 100) : 0;

    const present = attendance.filter(a => a.status === "present").length;
    const totalDays = attendance.length;
    const attendancePercentage = totalDays > 0 ? Math.round((present / totalDays) * 100) : 0;

    res.json({
      success: true,
      data: {
        profile: {
          ...student,
          profilePhoto: student.profilePic
        },
        academic: {
          subjectMarks,
          overallPercentage,
          totalMarks,
          maxMarks
        },
        attendance: {
          present,
          totalDays,
          percentage: attendancePercentage
        },
        homework: {
          submitted: submissions.length,
          assigned: homeworks.length
        }
      }
    });
  } catch (error) {
    console.error("Student Report Data Error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch student report data" });
  }
};

// Generate AI Report Summary
exports.generateReportSummary = async (req, res) => {
  try {
    const { reportData } = req.body;

    if (!reportData) return res.status(400).json({ success: false, message: "Report data is required" });

    const prompt = `Generate a comprehensive academic summary for this student based ONLY on the provided data. \n\nData:\n${JSON.stringify(reportData, null, 2)}`;

    const summary = await openRouterService.generateChatAnswer(
      prompt,
      reportData,
      [{ role: "system", content: "You are an AI generating an Academic Student Report summary. Be professional, highlight strengths, note areas for improvement, and do not invent data." }]
    );

    res.json({ success: true, data: summary });
  } catch (error) {
    console.error("AI Report Summary Error:", error);
    res.status(500).json({ success: false, message: "Failed to generate report summary" });
  }
};

// Generate AI Improvement Plan
exports.generateImprovementPlan = async (req, res) => {
  try {
    const { reportData } = req.body;

    if (!reportData) return res.status(400).json({ success: false, message: "Report data is required" });

    const prompt = `Generate a 2-week personalized improvement plan for this student based ONLY on their academic weaknesses in the provided data. Provide practical, measurable learning objectives.\n\nData:\n${JSON.stringify(reportData, null, 2)}`;

    const plan = await openRouterService.generateChatAnswer(
      prompt,
      reportData,
      [{ role: "system", content: "You are an AI generating an actionable Personalized Improvement Plan for a student. Be practical, structured (Week 1, Week 2), and strictly follow the student's actual performance data." }]
    );

    res.json({ success: true, data: plan });
  } catch (error) {
    console.error("AI Improvement Plan Error:", error);
    res.status(500).json({ success: false, message: "Failed to generate improvement plan" });
  }
};

// Save and Approve Report
exports.approveReport = async (req, res) => {
  try {
    const { studentId, reportType, academicPeriod, verifiedMetrics, aiInsights } = req.body;

    const report = await prisma.aiReport.create({
      data: {
        principalId: req.user.id,
        studentId,
        reportType: reportType || "Individual Academic",
        academicPeriod: academicPeriod || "Current Term",
        verifiedMetrics,
        aiInsights,
        approved: true,
        approvedAt: new Date()
      }
    });

    res.json({ success: true, data: report });
  } catch (error) {
    console.error("Approve Report Error:", error);
    res.status(500).json({ success: false, message: "Failed to save approved report" });
  }
};

// Get Report History
exports.getReport = async (req, res) => {
  try {
    const report = await prisma.aiReport.findFirst({
      where: { id: req.params.reportId, principalId: req.user.id },
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } }
      }
    });
    if (!report) return res.status(404).json({ success: false, message: "Report not found" });

    res.json({
      success: true,
      data: {
        ...report,
        studentId: report.student
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch report" });
  }
};
