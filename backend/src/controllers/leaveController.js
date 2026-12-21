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

// @desc    Student creates leave request
// @route   POST /api/leave-requests
// @access  Private (Student only)
const createLeaveRequest = async (req, res) => {
  try {
    const { date, reason } = req.body;
    const studentId = req.user.id;

    if (!reason || reason.trim().length === 0) {
      return res.status(400).json({ success: false, message: "Leave reason is required." });
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
    });
    if (!studentClass) {
      return res.status(400).json({ success: false, message: "You don't belong to any class" });
    }

    const reqDate = new Date(date);
    reqDate.setHours(0, 0, 0, 0);

    if (await isHolidayDate(date)) {
      return res.status(400).json({ success: false, message: "Leave request is not required because this is a holiday." });
    }

    const newRequest = await prisma.leaveRequest.create({
      data: {
        studentId,
        classId: studentClass.id,
        date: reqDate,
        reason,
      },
    });

    res.status(201).json({ success: true, message: "Leave request submitted", data: newRequest });

    if (studentClass.teacherId) {
      createNotification({
        recipientId: studentClass.teacherId,
        senderId: studentId,
        type: "leave_requested",
        title: "New Leave Request",
        message: `${req.user.name} requested leave for ${new Date(date).toLocaleDateString()}.`,
        relatedId: newRequest.id,
        relatedModel: "LeaveRequest",
      });
    }
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(400).json({ success: false, message: "You already have a leave request for this date" });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's leave history
// @route   GET /api/leave-requests/my
// @access  Private (Student only)
const getMyLeaveRequests = async (req, res) => {
  try {
    const requests = await prisma.leaveRequest.findMany({
      where: { studentId: req.user.id },
      include: {
        reviewer: { select: { id: true, name: true } },
        class: { select: { id: true, className: true } },
      },
      orderBy: { date: "desc" },
    });

    const formatted = requests.map((r) => ({
      ...r,
      reviewedBy: r.reviewer ? { ...r.reviewer, _id: r.reviewer.id } : r.reviewedBy,
      classId: r.class ? { ...r.class, _id: r.class.id } : r.classId,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's leave requests
// @route   GET /api/leave-requests/teacher
// @access  Private (Teacher only)
const getTeacherLeaveRequests = async (req, res) => {
  try {
    const teacherClasses = await prisma.class.findMany({
      where: { teacherId: req.user.id },
      select: { id: true },
    });
    const classIds = teacherClasses.map((c) => c.id);

    const { status } = req.query;
    const where = { classId: { in: classIds } };

    if (status === "history") {
      where.status = { in: ["approved", "rejected"] };
    } else if (status === "approved" || status === "rejected") {
      where.status = status;
    } else if (status === "all") {
      // no status filter
    } else {
      where.status = "pending";
    }

    const requests = await prisma.leaveRequest.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, studentId: true, email: true, profilePic: true } },
        class: { select: { id: true, className: true } },
        reviewer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const formatted = requests.map((r) => ({
      ...r,
      studentId: r.student ? { ...r.student, _id: r.student.id } : r.studentId,
      classId: r.class ? { ...r.class, _id: r.class.id } : r.classId,
      reviewedBy: r.reviewer ? { ...r.reviewer, _id: r.reviewer.id } : r.reviewedBy,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Approve leave
// @route   PATCH /api/leave-requests/:id/approve
// @access  Private (Teacher only)
const approveLeaveRequest = async (req, res) => {
  try {
    const request = await prisma.leaveRequest.findUnique({
      where: { id: req.params.id },
      include: { class: true },
    });
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (request.class.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const comment = (req.body.comment || req.body.teacherComment || "").trim();

    const updatedRequest = await prisma.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: "approved",
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
        ...(comment ? { comment } : {}),
      },
    });

    // Upsert attendance record to Leave
    await prisma.attendance.upsert({
      where: {
        studentId_classId_date_session: {
          studentId: request.studentId,
          classId: request.class.id,
          date: request.date,
          session: "MORNING",
        },
      },
      update: {
        status: "leave",
        markedBy: req.user.id,
        leaveRequestId: request.id,
        markedAt: new Date(),
      },
      create: {
        studentId: request.studentId,
        classId: request.class.id,
        date: request.date,
        session: "MORNING",
        status: "leave",
        markedBy: req.user.id,
        leaveRequestId: request.id,
        markedAt: new Date(),
      },
    });

    res.json({ success: true, message: "Leave request approved", data: updatedRequest });

    const noteText = comment ? ` Note: "${comment}"` : "";
    createNotification({
      recipientId: request.studentId,
      senderId: req.user.id,
      type: "leave_approved",
      title: "Leave Approved",
      message: `Your leave request for ${new Date(request.date).toLocaleDateString()} has been approved.${noteText}`,
      relatedId: request.id,
      relatedModel: "LeaveRequest",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reject leave
// @route   PATCH /api/leave-requests/:id/reject
// @access  Private (Teacher only)
const rejectLeaveRequest = async (req, res) => {
  try {
    const request = await prisma.leaveRequest.findUnique({
      where: { id: req.params.id },
      include: { class: true },
    });
    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (request.class.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const comment = (req.body.comment || req.body.teacherComment || "").trim();

    const updatedRequest = await prisma.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: "rejected",
        reviewedBy: req.user.id,
        reviewedAt: new Date(),
        ...(comment ? { comment } : {}),
      },
    });

    res.json({ success: true, message: "Leave request rejected", data: updatedRequest });

    const noteText = comment ? ` Note: "${comment}"` : "";
    createNotification({
      recipientId: request.studentId,
      senderId: req.user.id,
      type: "leave_rejected",
      title: "Leave Rejected",
      message: `Your leave request for ${new Date(request.date).toLocaleDateString()} has been rejected.${noteText}`,
      relatedId: request.id,
      relatedModel: "LeaveRequest",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createLeaveRequest,
  getMyLeaveRequests,
  getTeacherLeaveRequests,
  approveLeaveRequest,
  rejectLeaveRequest,
};
