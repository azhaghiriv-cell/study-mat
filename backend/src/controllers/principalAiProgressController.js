const { prisma } = require("../config/prisma");
const openRouterService = require("../services/openRouterService");

// Helper to fetch latest metrics
const fetchLatestMetrics = async (studentId) => {
  const [examMarks, attendance] = await Promise.all([
    prisma.examMark.findMany({
      where: { studentId },
      include: { subject: { select: { id: true, name: true } } }
    }),
    prisma.attendance.findMany({ where: { studentId } })
  ]);

  const validMarks = examMarks.filter(m => m.marksObtained != null && !m.isAbsent);
  const subjectMarks = {};
  validMarks.forEach(m => {
    if (m.subject) {
      if (!subjectMarks[m.subject.name]) subjectMarks[m.subject.name] = { total: 0, count: 0 };
      subjectMarks[m.subject.name].total += m.marksObtained;
      subjectMarks[m.subject.name].count += 1;
    }
  });

  const formattedSubjects = {};
  for (const [key, val] of Object.entries(subjectMarks)) {
    formattedSubjects[key] = Math.round(val.total / val.count);
  }

  const overallAvg = validMarks.length > 0 ? validMarks.reduce((a, b) => a + b.marksObtained, 0) / validMarks.length : 0;
  const attPct = attendance.length > 0 ? Math.round((attendance.filter(a => a.status === "present").length / attendance.length) * 100) : 0;

  return {
    subjectMarks: formattedSubjects,
    overallAverage: Math.round(overallAvg),
    attendancePercentage: attPct
  };
};

exports.getDashboard = async (req, res) => {
  try {
    const interventions = await prisma.aiIntervention.findMany({
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } }
      }
    });

    const total = interventions.length;
    let improving = 0;
    let declining = 0;
    let noChange = 0;
    let requiresFollowUp = 0;

    const now = new Date();

    const enriched = interventions.map(inv => {
      const reviews = Array.isArray(inv.reviews) ? inv.reviews : [];
      let trend = "stable";
      if (reviews.length > 0 && inv.baselineMetrics) {
        const baseAvg = inv.baselineMetrics.overallAverage || 0;
        const latestAvg = reviews[reviews.length - 1]?.snapshotMetrics?.overallAverage || 0;
        if (latestAvg > baseAvg + 2) { trend = "improving"; improving++; }
        else if (latestAvg < baseAvg - 2) { trend = "declining"; declining++; }
        else { trend = "stable"; noChange++; }
      } else {
        noChange++;
      }

      if (inv.reviewDate && new Date(inv.reviewDate) < now && inv.status !== "Completed") {
        requiresFollowUp++;
      }

      return {
        _id: inv.id,
        id: inv.id,
        student: inv.student,
        subjects: inv.subjects,
        status: inv.status,
        reviewDate: inv.reviewDate,
        trend,
        baseline: inv.baselineMetrics?.overallAverage || 0
      };
    });

    res.json({
      success: true,
      data: {
        stats: { total, improving, declining, noChange, requiresFollowUp },
        interventions: enriched
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to load progress dashboard" });
  }
};

exports.createIntervention = async (req, res) => {
  try {
    const { studentId, concern, improvementTarget, actionItems, reviewDate, subjects } = req.body;

    const baselineMetrics = await fetchLatestMetrics(studentId);

    const formattedActions = Array.isArray(actionItems)
      ? actionItems.map(item => ({ item, completed: false }))
      : [];

    const inv = await prisma.aiIntervention.create({
      data: {
        studentId,
        principalId: req.user.id,
        concern,
        improvementTarget,
        subjects: subjects || [],
        actionItems: formattedActions,
        reviewDate: reviewDate ? new Date(reviewDate) : null,
        baselineMetrics,
        status: "Planned"
      }
    });

    res.json({ success: true, data: inv });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to create intervention" });
  }
};

exports.getIntervention = async (req, res) => {
  try {
    const inv = await prisma.aiIntervention.findUnique({
      where: { id: req.params.id },
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } }
      }
    });
    if (!inv) return res.status(404).json({ success: false, message: "Not found" });

    const latestMetrics = await fetchLatestMetrics(inv.studentId);
    const formatted = {
      ...inv,
      studentId: inv.student
    };

    res.json({ success: true, data: { intervention: formatted, currentMetrics: latestMetrics } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch intervention" });
  }
};

exports.updateIntervention = async (req, res) => {
  try {
    const { status, actionItems, reviewDate } = req.body;
    const existing = await prisma.aiIntervention.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Not found" });

    const data = {};
    if (status) data.status = status;
    if (reviewDate) data.reviewDate = new Date(reviewDate);
    if (actionItems) data.actionItems = actionItems;

    const inv = await prisma.aiIntervention.update({
      where: { id: existing.id },
      data
    });
    res.json({ success: true, data: inv });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to update intervention" });
  }
};

exports.generateReview = async (req, res) => {
  try {
    const { principalNotes } = req.body;
    const inv = await prisma.aiIntervention.findUnique({
      where: { id: req.params.id },
      include: { student: { select: { id: true, name: true } } }
    });
    if (!inv) return res.status(404).json({ success: false, message: "Not found" });

    const currentMetrics = await fetchLatestMetrics(inv.studentId);
    const actionItems = Array.isArray(inv.actionItems) ? inv.actionItems : [];

    const aiPayload = {
      baseline: inv.baselineMetrics,
      current: currentMetrics,
      target: inv.improvementTarget,
      concern: inv.concern,
      actionItemsCompleted: actionItems.filter(a => a.completed).length,
      actionItemsTotal: actionItems.length
    };

    const prompt = `Review the student's progress based strictly on the provided JSON data comparing baseline metrics to current metrics. 
Data: ${JSON.stringify(aiPayload, null, 2)}`;

    const aiSummary = await openRouterService.generateChatAnswer(
      prompt,
      aiPayload,
      [{ role: "system", content: "You are an AI tracking academic interventions. Summarize progress strictly comparing baseline vs current metrics. Format nicely in markdown with sections: Progress Summary, Target Achievement Status, Areas Still Requiring Attention, Suggested Next Steps." }]
    );

    const reviews = Array.isArray(inv.reviews) ? [...inv.reviews] : [];
    reviews.push({
      aiSummary,
      principalNotes,
      snapshotMetrics: currentMetrics,
      date: new Date().toISOString()
    });

    const updated = await prisma.aiIntervention.update({
      where: { id: inv.id },
      data: {
        reviews,
        status: inv.status === "Planned" ? "In Progress" : inv.status
      }
    });

    // Send Notification to Principal
    await prisma.notification.create({
      data: {
        recipientId: req.user.id,
        type: "INTERVENTION_REVIEW",
        title: "Intervention Review Recorded",
        message: `A progress review for ${inv.student.name} has been securely logged.`,
        relatedId: inv.id,
        relatedModel: "AiIntervention"
      }
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    console.error("AI Review Error:", error);
    res.status(500).json({ success: false, message: "Failed to generate AI review" });
  }
};
