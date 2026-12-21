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

// @desc    Create a new staff leave request
// @route   POST /api/staff-leave
// @access  Private (Teacher)
const createLeaveRequest = async (req, res) => {
  try {
    const { startDate, endDate, leaveType, reason } = req.body;
    const teacherId = req.user.id;

    if (!startDate || !endDate || !reason) {
      return res.status(400).json({ success: false, message: "Please provide startDate, endDate, and reason" });
    }

    if (new Date(startDate).getTime() === new Date(endDate).getTime()) {
      if (await isHolidayDate(startDate)) {
        return res.status(400).json({ success: false, message: "Leave request is not required because this is a holiday." });
      }
    }

    const leaveRequest = await prisma.staffLeave.create({
      data: {
        teacherId,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        leaveType: leaveType || "Casual",
        reason,
        status: "Pending",
      },
    });

    const principals = await prisma.user.findMany({ where: { role: "principal" } });
    principals.forEach((p) => {
      createNotification({
        recipientId: p.id,
        senderId: teacherId,
        type: "leave_request",
        title: "New Staff Leave Request",
        message: `${req.user.name} has requested leave from ${new Date(startDate).toLocaleDateString()} to ${new Date(endDate).toLocaleDateString()}.`,
        relatedModel: "StaffLeave",
        relatedId: leaveRequest.id,
      });
    });

    res.status(201).json({ success: true, data: leaveRequest });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get current teacher's leave requests
// @route   GET /api/staff-leave/my
// @access  Private (Teacher)
const getMyLeaveRequests = async (req, res) => {
  try {
    const leaves = await prisma.staffLeave.findMany({
      where: { teacherId: req.user.id },
      orderBy: { createdAt: "desc" },
    });
    res.json({ success: true, data: leaves });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all staff leave requests
// @route   GET /api/staff-leave
// @access  Private (Principal)
const getAllLeaveRequests = async (req, res) => {
  try {
    const leaves = await prisma.staffLeave.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true, profilePic: true } },
        approver: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const formatted = leaves.map((l) => ({
      ...l,
      teacherId: l.teacher ? { ...l.teacher, _id: l.teacher.id } : l.teacherId,
      approvedBy: l.approver ? { ...l.approver, _id: l.approver.id } : l.approvedBy,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update staff leave status (Approve/Reject)
// @route   PUT /api/staff-leave/:id/status
// @access  Private (Principal)
const updateLeaveStatus = async (req, res) => {
  try {
    const { status, rejectionReason } = req.body;
    const leaveId = req.params.id;

    if (!["Approved", "Rejected"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const leave = await prisma.staffLeave.findUnique({ where: { id: leaveId } });
    if (!leave) {
      return res.status(404).json({ success: false, message: "Leave request not found" });
    }

    if (leave.status !== "Pending") {
      return res.status(400).json({ success: false, message: `Leave is already ${leave.status}` });
    }

    const updatedLeave = await prisma.staffLeave.update({
      where: { id: leaveId },
      data: {
        status,
        approvedBy: req.user.id,
        ...(status === "Rejected" ? { rejectionReason } : {}),
      },
    });

    // If approved, create TeacherAttendance records for the date range
    if (status === "Approved") {
      const start = new Date(leave.startDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(leave.endDate);
      end.setHours(23, 59, 59, 999);

      const dates = [];
      let current = new Date(start);
      while (current <= end) {
        if (!(await isHolidayDate(current))) {
          dates.push(new Date(current));
        }
        current.setDate(current.getDate() + 1);
      }

      for (const d of dates) {
        d.setHours(0, 0, 0, 0);
        await prisma.teacherAttendance.upsert({
          where: {
            teacherId_date: {
              teacherId: leave.teacherId,
              date: d,
            },
          },
          update: {
            status: "leave",
          },
          create: {
            teacherId: leave.teacherId,
            date: d,
            status: "leave",
          },
        });
      }
    }

    // Notify the teacher
    createNotification({
      recipientId: leave.teacherId,
      senderId: req.user.id,
      type: "leave_status_update",
      title: `Leave Request ${status}`,
      message: `Your leave request from ${new Date(leave.startDate).toLocaleDateString()} to ${new Date(leave.endDate).toLocaleDateString()} has been ${status}.`,
      relatedModel: "StaffLeave",
      relatedId: updatedLeave.id,
    });

    res.json({ success: true, message: `Leave ${status} successfully`, data: updatedLeave });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createLeaveRequest,
  getMyLeaveRequests,
  getAllLeaveRequests,
  updateLeaveStatus
};
