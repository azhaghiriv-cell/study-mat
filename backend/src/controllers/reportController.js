const { prisma } = require("../config/prisma");
const { generateReportId } = require("../utils/prismaHelpers");

const formatReport = (report) => {
  if (!report) return report;
  const { reporter, assignee, relatedStudent, class: cls, ...rest } = report;
  return {
    ...rest,
    ...(reporter !== undefined ? { reporterId: reporter } : {}),
    ...(assignee !== undefined ? { assignedTo: assignee } : {}),
    ...(relatedStudent !== undefined ? { relatedStudentId: relatedStudent } : {}),
    ...(cls !== undefined ? { classId: cls } : {}),
  };
};

// Create Report
exports.createReport = async (req, res) => {
  try {
    const { title, category, description, priority, relatedStudentId, classId, sectionId } = req.body;
    const reporterId = req.user.id;
    const reporterRole = req.user.role;
    const schoolId = req.user.schoolId;

    let assignedTo = null;
    let assignedRole = "principal";

    // Logic to determine assignedTo
    if (reporterRole === "student" || reporterRole === "parent") {
      let activeClassId = classId;

      // If student/parent didn't pass classId, try to find it via Enrollment
      if (!activeClassId) {
        const studentIdToUse = reporterRole === "student" ? reporterId : relatedStudentId;
        if (studentIdToUse) {
          const enrollment = await prisma.enrollment.findFirst({
            where: { studentId: studentIdToUse, status: { in: ["Active", "active"] } },
            orderBy: { createdAt: "desc" },
          });
          if (enrollment) {
            activeClassId = enrollment.classId;
          }
        }
      }

      if (category === "Teacher-Related Complaint") {
        // Route to principal directly
        const principal = await prisma.user.findFirst({ where: { role: "principal", schoolId } });
        if (principal) assignedTo = principal.id;
      } else if (activeClassId) {
        // Find Class Teacher
        const classDoc = await prisma.class.findUnique({ where: { id: activeClassId } });
        if (classDoc && classDoc.teacherId) {
          assignedTo = classDoc.teacherId;
          assignedRole = "teacher";
        } else {
          // fallback to principal
          const principal = await prisma.user.findFirst({ where: { role: "principal", schoolId } });
          if (principal) assignedTo = principal.id;
        }
      } else {
        const principal = await prisma.user.findFirst({ where: { role: "principal", schoolId } });
        if (principal) assignedTo = principal.id;
      }
    } else if (reporterRole === "teacher") {
      // Teachers report to principal
      const principal = await prisma.user.findFirst({ where: { role: "principal", schoolId } });
      if (principal) assignedTo = principal.id;
    }

    const reportId = await generateReportId();

    const report = await prisma.report.create({
      data: {
        reportId,
        title,
        category,
        description,
        priority: priority || "Normal",
        reporterId,
        reporterRole,
        relatedStudentId: relatedStudentId || null,
        classId: classId || null,
        sectionId: sectionId || null,
        assignedTo,
        assignedRole,
        schoolId: schoolId || null,
        history: [{ oldStatus: null, newStatus: "SUBMITTED", changedBy: reporterId, reason: "Report Created" }],
      },
    });

    // Send notification
    if (assignedTo) {
      await prisma.notification.create({
        data: {
          recipientId: assignedTo,
          title: "New Report Submitted",
          message: `A new ${priority || "Normal"} priority report has been assigned to you.`,
          type: "Report",
          relatedId: report.id,
          relatedModel: "Report",
        },
      });
    }

    res.status(201).json({ success: true, data: report });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get Reports based on user role
exports.getReports = async (req, res) => {
  try {
    const userId = req.user.id;
    const role = req.user.role;

    const where = {};
    if (role === "student" || role === "parent") {
      where.reporterId = userId;
    } else if (role === "teacher") {
      // Teachers can see reports assigned to them OR reports they created
      where.OR = [{ assignedTo: userId }, { reporterId: userId }];
    } else if (role === "principal") {
      where.schoolId = req.user.schoolId;
    }

    // Filters
    if (req.query.status) where.status = req.query.status;
    if (req.query.priority) where.priority = req.query.priority;
    if (req.query.category) where.category = req.query.category;

    const reports = await prisma.report.findMany({
      where,
      include: {
        reporter: { select: { id: true, name: true, email: true } },
        assignee: { select: { id: true, name: true, email: true, role: true } },
        relatedStudent: { select: { id: true, name: true } },
        class: { select: { id: true, className: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    res.status(200).json({ success: true, data: reports.map(formatReport) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get Single Report
exports.getReportDetails = async (req, res) => {
  try {
    const report = await prisma.report.findUnique({
      where: { id: req.params.id },
      include: {
        reporter: { select: { id: true, name: true, email: true, role: true, profilePic: true } },
        assignee: { select: { id: true, name: true, email: true, role: true } },
        relatedStudent: { select: { id: true, name: true } },
        class: { select: { id: true, className: true } },
      },
    });

    if (!report) return res.status(404).json({ success: false, message: "Report not found" });

    // Authorization check
    if (req.user.role === "student" || req.user.role === "parent") {
      if (report.reporter.id !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    } else if (req.user.role === "teacher") {
      if (report.assignee?.id !== req.user.id && report.reporter.id !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    // Populate history.changedBy
    const rawHistory = Array.isArray(report.history) ? report.history : [];
    const changedByIds = [...new Set(rawHistory.map((h) => h.changedBy).filter((id) => typeof id === "string"))];
    let userMap = new Map();
    if (changedByIds.length > 0) {
      const users = await prisma.user.findMany({
        where: { id: { in: changedByIds } },
        select: { id: true, name: true, role: true },
      });
      userMap = new Map(users.map((u) => [u.id, u]));
    }
    const populatedHistory = rawHistory.map((h) => ({
      ...h,
      changedBy: typeof h.changedBy === "string" ? userMap.get(h.changedBy) || h.changedBy : h.changedBy,
    }));

    const formattedReport = {
      ...formatReport(report),
      history: populatedHistory,
    };

    const messagesWhere = { reportId: report.id };
    if (req.user.role === "student" || req.user.role === "parent") {
      messagesWhere.isInternalNote = false;
    }

    const messages = await prisma.reportMessage.findMany({
      where: messagesWhere,
      include: { sender: { select: { id: true, name: true, role: true, profilePic: true } } },
      orderBy: { createdAt: "asc" },
    });

    const formattedMessages = messages.map(({ sender, ...rest }) => ({
      ...rest,
      senderId: sender,
    }));

    res.status(200).json({ success: true, data: { report: formattedReport, messages: formattedMessages } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update Report Status/Assignment
exports.updateReport = async (req, res) => {
  try {
    const { status, assignedTo, priority } = req.body;
    const report = await prisma.report.findUnique({ where: { id: req.params.id } });
    if (!report) return res.status(404).json({ success: false, message: "Report not found" });

    // Only Teacher assigned or Principal can update
    if (req.user.role === "student" || req.user.role === "parent") {
      if (status !== "CLOSED") return res.status(403).json({ success: false, message: "Unauthorized to change this status" });
    }

    const oldStatus = report.status;
    let changed = false;
    let reason = "Status updated";

    const updateData = {};
    if (status && status !== report.status) {
      updateData.status = status;
      changed = true;
    }
    if (priority && priority !== report.priority) {
      updateData.priority = priority;
    }
    if (assignedTo && assignedTo !== report.assignedTo && req.user.role === "principal") {
      updateData.assignedTo = assignedTo;
      const newUser = await prisma.user.findUnique({ where: { id: assignedTo } });
      updateData.assignedRole = newUser?.role || "teacher";
      reason = "Report Reassigned";
      changed = true;
    }

    if (changed) {
      const historyArr = Array.isArray(report.history) ? [...report.history] : [];
      historyArr.push({
        oldStatus,
        newStatus: updateData.status || report.status,
        changedBy: req.user.id,
        reason,
      });
      updateData.history = historyArr;
    }

    const updatedReport = await prisma.report.update({
      where: { id: report.id },
      data: updateData,
    });

    if (changed) {
      // Notify reporter
      await prisma.notification.create({
        data: {
          recipientId: report.reporterId,
          title: "Report Status Updated",
          message: `Your report ${report.reportId} status is now ${updatedReport.status}`,
          type: "Report",
          relatedId: report.id,
          relatedModel: "Report",
        },
      });
    }

    res.status(200).json({ success: true, data: updatedReport });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Add Message
exports.addMessage = async (req, res) => {
  try {
    const { message, isInternalNote } = req.body;
    const report = await prisma.report.findUnique({ where: { id: req.params.id } });
    if (!report) return res.status(404).json({ success: false, message: "Report not found" });

    // Auth check similar to get
    if (req.user.role === "student" || req.user.role === "parent") {
      if (report.reporterId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    const internalFlag =
      req.user.role === "student" || req.user.role === "parent" ? false : Boolean(isInternalNote);

    const reportMessage = await prisma.reportMessage.create({
      data: {
        reportId: report.id,
        senderId: req.user.id,
        senderRole: req.user.role,
        message,
        isInternalNote: internalFlag,
      },
    });

    // Auto update status if a staff replies
    if (req.user.role !== "student" && req.user.role !== "parent" && report.status === "SUBMITTED") {
      const historyArr = Array.isArray(report.history) ? [...report.history] : [];
      historyArr.push({
        oldStatus: "SUBMITTED",
        newStatus: "IN_PROGRESS",
        changedBy: req.user.id,
        reason: "Staff replied to report",
      });
      await prisma.report.update({
        where: { id: report.id },
        data: {
          status: "IN_PROGRESS",
          history: historyArr,
        },
      });
    }

    // Notify counterpart
    const notifyUserId = req.user.id === report.reporterId ? report.assignedTo : report.reporterId;
    if (notifyUserId && !reportMessage.isInternalNote) {
      await prisma.notification.create({
        data: {
          recipientId: notifyUserId,
          title: "New Message on Report",
          message: `New reply on report ${report.reportId}`,
          type: "Report",
          relatedId: report.id,
          relatedModel: "Report",
        },
      });
    }

    res.status(201).json({ success: true, data: reportMessage });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
