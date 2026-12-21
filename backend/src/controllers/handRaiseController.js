const { prisma } = require("../config/prisma");
const { getIo } = require("../utils/socket");

const formatHandRaise = (hr) => {
  if (!hr) return hr;
  const { raiser, target, studentRef, responder, scheduler, ...rest } = hr;
  return {
    ...rest,
    ...(raiser !== undefined ? { raisedBy: raiser } : {}),
    ...(target !== undefined ? { targetUser: target } : {}),
    ...(studentRef !== undefined ? { student: studentRef } : {}),
    ...(responder !== undefined ? { responseBy: responder } : {}),
    ...(scheduler !== undefined ? { scheduledBy: scheduler } : {}),
  };
};

// Helper to send notification
const sendNotification = async (recipientId, title, message, relatedId, relatedModel = "HandRaise") => {
  try {
    const notification = await prisma.notification.create({
      data: {
        recipientId,
        type: "HandRaise",
        title,
        message,
        relatedId,
        relatedModel,
      },
    });

    try {
      const io = getIo();
      io.to(`user:${recipientId}`).emit("new_notification", notification);
    } catch (socketErr) {
      console.log("Socket emit failed, user might be offline");
    }
  } catch (err) {
    console.error("Failed to create notification:", err);
  }
};

// @desc    Create a Hand Raise Request
// @route   POST /api/hand-raises
// @access  Private
const createHandRaise = async (req, res) => {
  try {
    const { targetUserId, studentId, topic, category, message, priority } = req.body;

    if (!targetUserId || !topic || !category || !message) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!targetUser) {
      return res.status(404).json({ success: false, message: "Target user not found" });
    }

    let validStudentId = null;
    if (studentId) {
      const student = await prisma.user.findUnique({ where: { id: studentId } });
      if (student) {
        validStudentId = student.id;
      }
    }

    const handRaise = await prisma.handRaise.create({
      data: {
        raisedBy: req.user.id,
        raisedByRole: req.user.role,
        targetUser: targetUser.id,
        targetRole: targetUser.role,
        student: validStudentId,
        topic,
        category,
        message,
        priority: priority || "Normal",
        status: "PENDING",
      },
    });

    const populatedHR = await prisma.handRaise.findUnique({
      where: { id: handRaise.id },
      include: {
        raiser: { select: { id: true, name: true, role: true } },
        studentRef: { select: { id: true, name: true } },
      },
    });

    const studentText = populatedHR?.studentRef ? ` regarding ${populatedHR.studentRef.name}` : "";
    await sendNotification(
      targetUser.id,
      "🙋 New Hand Raise Request",
      `New request from ${populatedHR.raiser.name}${studentText}. Topic: ${topic}`,
      handRaise.id
    );

    res.status(201).json({ success: true, data: handRaise });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get My Hand Raises
// @route   GET /api/hand-raises/my
// @access  Private
const getMyHandRaises = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const where = { raisedBy: req.user.id };

    if (req.query.status) {
      where.status = req.query.status;
    }

    const [handRaises, total] = await Promise.all([
      prisma.handRaise.findMany({
        where,
        include: {
          target: { select: { id: true, name: true, role: true, profilePic: true } },
          studentRef: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.handRaise.count({ where }),
    ]);

    res.json({
      success: true,
      data: handRaises.map(formatHandRaise),
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Received Hand Raises
// @route   GET /api/hand-raises/received
// @access  Private
const getReceivedHandRaises = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const where = { targetUser: req.user.id };

    if (req.query.status) {
      where.status = req.query.status;
    }

    const [handRaises, total] = await Promise.all([
      prisma.handRaise.findMany({
        where,
        include: {
          raiser: { select: { id: true, name: true, role: true, profilePic: true } },
          studentRef: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.handRaise.count({ where }),
    ]);

    res.json({
      success: true,
      data: handRaises.map(formatHandRaise),
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Hand Raise By ID
// @route   GET /api/hand-raises/:id
// @access  Private
const getHandRaiseById = async (req, res) => {
  try {
    const handRaise = await prisma.handRaise.findUnique({
      where: { id: req.params.id },
      include: {
        raiser: { select: { id: true, name: true, role: true, profilePic: true } },
        target: { select: { id: true, name: true, role: true, profilePic: true } },
        studentRef: { select: { id: true, name: true } },
        responder: { select: { id: true, name: true, role: true } },
        scheduler: { select: { id: true, name: true, role: true } },
      },
    });

    if (!handRaise) {
      return res.status(404).json({ success: false, message: "Hand raise not found" });
    }

    // Verify access
    if (
      handRaise.raisedBy !== req.user.id &&
      handRaise.targetUser !== req.user.id &&
      req.user.role !== "superadmin"
    ) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    res.json({ success: true, data: formatHandRaise(handRaise) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark as Viewed
// @route   PUT /api/hand-raises/:id/view
// @access  Private
const markAsViewed = async (req, res) => {
  try {
    let handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) {
      return res.status(404).json({ success: false, message: "Not found" });
    }

    if (handRaise.targetUser !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (handRaise.status === "PENDING") {
      handRaise = await prisma.handRaise.update({
        where: { id: handRaise.id },
        data: {
          status: "VIEWED",
          viewedAt: new Date(),
        },
      });

      await sendNotification(
        handRaise.raisedBy,
        "👀 Hand Raise Viewed",
        `Your request regarding '${handRaise.topic}' has been viewed.`,
        handRaise.id
      );
    }

    res.json({ success: true, data: handRaise });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Add Response
// @route   PUT /api/hand-raises/:id/respond
// @access  Private
const addResponse = async (req, res) => {
  try {
    const { responseMessage } = req.body;
    if (!responseMessage) {
      return res.status(400).json({ success: false, message: "Response message is required" });
    }

    const handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) {
      return res.status(404).json({ success: false, message: "Not found" });
    }

    if (handRaise.targetUser !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updateData = {
      responseMessage,
      responseBy: req.user.id,
    };
    if (handRaise.status === "PENDING") {
      updateData.status = "VIEWED";
      updateData.viewedAt = new Date();
    }

    const updated = await prisma.handRaise.update({
      where: { id: handRaise.id },
      data: updateData,
    });

    await sendNotification(
      handRaise.raisedBy,
      "💬 New Response",
      `You received a response for '${handRaise.topic}'.`,
      handRaise.id
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Schedule Meeting
// @route   PUT /api/hand-raises/:id/schedule
// @access  Private
const scheduleMeeting = async (req, res) => {
  try {
    const { scheduledDate, scheduledTime, duration, meetingType, location, meetingLink, message } = req.body;

    if (!scheduledDate || !scheduledTime || !duration || !meetingType) {
      return res.status(400).json({ success: false, message: "Missing schedule details" });
    }

    const handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) return res.status(404).json({ success: false, message: "Not found" });

    if (handRaise.targetUser !== req.user.id && handRaise.raisedBy !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updateData = {
      status: "SCHEDULED",
      scheduledBy: req.user.id,
      scheduledDate: new Date(scheduledDate),
      scheduledTime,
      duration: Number(duration),
      meetingType,
      location: location || "",
      meetingLink: meetingLink || "",
    };
    if (message) {
      updateData.responseMessage = message;
      updateData.responseBy = req.user.id;
    }

    const updated = await prisma.handRaise.update({
      where: { id: handRaise.id },
      data: updateData,
    });

    const notifyUserId = handRaise.targetUser === req.user.id ? handRaise.raisedBy : handRaise.targetUser;

    await sendNotification(
      notifyUserId,
      "📅 Meeting Scheduled",
      `A meeting has been scheduled for '${handRaise.topic}' on ${new Date(scheduledDate).toLocaleDateString()} at ${scheduledTime}.`,
      handRaise.id
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reschedule Meeting
// @route   PUT /api/hand-raises/:id/reschedule
// @access  Private
const rescheduleMeeting = async (req, res) => {
  try {
    const { scheduledDate, scheduledTime, duration, meetingType, location, meetingLink } = req.body;
    const handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) return res.status(404).json({ success: false, message: "Not found" });

    const updated = await prisma.handRaise.update({
      where: { id: handRaise.id },
      data: {
        scheduledDate: scheduledDate ? new Date(scheduledDate) : handRaise.scheduledDate,
        scheduledTime: scheduledTime || handRaise.scheduledTime,
        duration: duration ? Number(duration) : handRaise.duration,
        meetingType: meetingType || handRaise.meetingType,
        location: location !== undefined ? location : handRaise.location,
        meetingLink: meetingLink !== undefined ? meetingLink : handRaise.meetingLink,
        scheduledBy: req.user.id,
      },
    });

    const notifyUserId = handRaise.targetUser === req.user.id ? handRaise.raisedBy : handRaise.targetUser;
    await sendNotification(
      notifyUserId,
      "📅 Meeting Rescheduled",
      `The meeting for '${handRaise.topic}' has been rescheduled to ${new Date(updated.scheduledDate).toLocaleDateString()} at ${updated.scheduledTime}.`,
      handRaise.id
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Cancel Request / Meeting
// @route   PUT /api/hand-raises/:id/cancel
// @access  Private
const cancelMeeting = async (req, res) => {
  try {
    const { reason } = req.body;
    const handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) return res.status(404).json({ success: false, message: "Not found" });

    if (handRaise.targetUser !== req.user.id && handRaise.raisedBy !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updated = await prisma.handRaise.update({
      where: { id: handRaise.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancellationReason: reason || "No reason provided",
      },
    });

    const notifyUserId = handRaise.targetUser === req.user.id ? handRaise.raisedBy : handRaise.targetUser;
    await sendNotification(
      notifyUserId,
      "❌ Meeting/Request Cancelled",
      `The request '${handRaise.topic}' has been cancelled.`,
      handRaise.id
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Complete Request
// @route   PUT /api/hand-raises/:id/complete
// @access  Private
const completeHandRaise = async (req, res) => {
  try {
    const handRaise = await prisma.handRaise.findUnique({ where: { id: req.params.id } });
    if (!handRaise) return res.status(404).json({ success: false, message: "Not found" });

    if (handRaise.targetUser !== req.user.id && handRaise.raisedBy !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updated = await prisma.handRaise.update({
      where: { id: handRaise.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
      },
    });

    const notifyUserId = handRaise.targetUser === req.user.id ? handRaise.raisedBy : handRaise.targetUser;
    await sendNotification(
      notifyUserId,
      "✅ Request Completed",
      `The request '${handRaise.topic}' has been marked as completed.`,
      handRaise.id
    );

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Stats for Dashboards
// @route   GET /api/hand-raises/stats
// @access  Private
const getStats = async (req, res) => {
  try {
    const role = req.user.role;
    const where = {};
    if (role === "student" || role === "parent") {
      where.raisedBy = req.user.id;
    } else {
      where.targetUser = req.user.id;
    }

    const stats = await prisma.handRaise.groupBy({
      by: ["status"],
      where,
      _count: { status: true },
    });

    const result = {
      PENDING: 0,
      VIEWED: 0,
      SCHEDULED: 0,
      COMPLETED: 0,
      CANCELLED: 0,
      total: 0,
    };

    stats.forEach((stat) => {
      result[stat.status] = stat._count.status;
      result.total += stat._count.status;
    });

    const urgentCount = await prisma.handRaise.count({
      where: {
        ...where,
        priority: { in: ["High", "Urgent"] },
        status: { in: ["PENDING", "VIEWED"] },
      },
    });
    result.urgent = urgentCount;
    result.newRequests = result.PENDING;

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Target Users for Hand Raise
// @route   GET /api/hand-raises/targets
// @access  Private
const getTargetUsers = async (req, res) => {
  try {
    const role = req.user.role;
    let targets = [];

    if (role === "student" || role === "parent") {
      const teachers = await prisma.user.findMany({
        where: { role: "teacher", status: "active" },
        select: { id: true, name: true, role: true, profilePic: true },
      });
      const principal = await prisma.user.findFirst({
        where: { role: "principal", status: "active" },
        select: { id: true, name: true, role: true, profilePic: true },
      });
      targets = [...teachers];
      if (principal) targets.push(principal);
    } else if (role === "teacher") {
      const principal = await prisma.user.findFirst({
        where: { role: "principal", status: "active" },
        select: { id: true, name: true, role: true, profilePic: true },
      });
      if (principal) targets.push(principal);
    } else if (role === "principal") {
      const teachers = await prisma.user.findMany({
        where: { role: "teacher", status: "active" },
        select: { id: true, name: true, role: true, profilePic: true },
      });
      targets = [...teachers];
    }

    res.json({ success: true, data: targets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createHandRaise,
  getMyHandRaises,
  getReceivedHandRaises,
  getHandRaiseById,
  markAsViewed,
  addResponse,
  scheduleMeeting,
  rescheduleMeeting,
  cancelMeeting,
  completeHandRaise,
  getStats,
  getTargetUsers
};
