const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

// @desc    Create a join request
// @route   POST /api/class-requests
// @access  Private (Student only)
const createRequest = async (req, res) => {
  try {
    const { classId } = req.body;
    const studentId = req.user.id;

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true } } },
    });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    if (classData.status !== "active") {
      return res.status(400).json({ success: false, message: "Class is not active" });
    }

    if (classData.students.some((s) => s.id === studentId)) {
      return res.status(400).json({ success: false, message: "You are already a member of this class" });
    }

    const existingRequest = await prisma.classJoinRequest.findFirst({
      where: { studentId, classId },
    });
    if (existingRequest) {
      if (existingRequest.status === "pending") {
        return res.status(400).json({ success: false, message: "You already have a pending request for this class" });
      }
      if (existingRequest.status === "approved") {
        return res.status(400).json({ success: false, message: "You are already approved for this class" });
      }
    }

    // Optional: Prevent requesting if they are already in another class or have a pending request
    const anyPending = await prisma.classJoinRequest.findFirst({
      where: { studentId, status: "pending" },
    });
    if (anyPending) {
      return res.status(400).json({ success: false, message: "You already have a pending request for a class" });
    }
    const anyApproved = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
    });
    if (anyApproved) {
      return res.status(400).json({ success: false, message: "You are already a member of a class" });
    }

    const newRequest = await prisma.classJoinRequest.create({
      data: {
        studentId,
        classId,
        status: "pending",
      },
    });

    res.status(201).json({ success: true, message: "Join request sent", data: newRequest });

    createNotification({
      recipientId: classData.teacherId,
      senderId: studentId,
      type: "class_join_request",
      title: "New Join Request",
      message: `${req.user.name} wants to join ${classData.className}.`,
      relatedId: newRequest.id,
      relatedModel: "ClassJoinRequest",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's class join requests
// @route   GET /api/class-requests/my-classes
// @access  Private (Teacher only)
const getMyClassRequests = async (req, res) => {
  try {
    const teacherClasses = await prisma.class.findMany({
      where: { teacherId: req.user.id },
      select: { id: true },
    });
    const classIds = teacherClasses.map((c) => c.id);

    const rawRequests = await prisma.classJoinRequest.findMany({
      where: { classId: { in: classIds }, status: "pending" },
      include: {
        student: { select: { id: true, name: true, email: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
      },
    });

    const requests = rawRequests.map(({ student, class: cls, ...r }) => ({
      ...r,
      studentId: student || r.studentId,
      classId: cls || r.classId,
    }));

    res.json({ success: true, data: requests });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Approve join request
// @route   PATCH /api/class-requests/:requestId/approve
// @access  Private (Teacher only)
const approveRequest = async (req, res) => {
  try {
    const request = await prisma.classJoinRequest.findUnique({
      where: { id: req.params.requestId },
      include: {
        class: {
          include: { students: { select: { id: true } } },
        },
      },
    });

    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (!request.class.teacherId || request.class.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (request.status !== "pending") {
      return res.status(400).json({ success: false, message: "Request is already processed" });
    }

    const updatedRequest = await prisma.classJoinRequest.update({
      where: { id: request.id },
      data: {
        status: "approved",
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
      },
    });

    if (!request.class.students.some((s) => s.id === request.studentId)) {
      await prisma.class.update({
        where: { id: request.classId },
        data: {
          students: {
            connect: { id: request.studentId },
          },
        },
      });
    }

    res.json({ success: true, message: "Request approved", data: updatedRequest });

    createNotification({
      recipientId: request.studentId,
      senderId: req.user.id,
      type: "class_join_approved",
      title: "Class Request Approved",
      message: `You have been added to ${request.class.className}.`,
      relatedId: request.classId,
      relatedModel: "Class",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reject join request
// @route   PATCH /api/class-requests/:requestId/reject
// @access  Private (Teacher only)
const rejectRequest = async (req, res) => {
  try {
    const request = await prisma.classJoinRequest.findUnique({
      where: { id: req.params.requestId },
      include: { class: true },
    });

    if (!request) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (!request.class.teacherId || request.class.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (request.status !== "pending") {
      return res.status(400).json({ success: false, message: "Request is already processed" });
    }

    const updatedRequest = await prisma.classJoinRequest.update({
      where: { id: request.id },
      data: {
        status: "rejected",
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
      },
    });

    res.json({ success: true, message: "Request rejected", data: updatedRequest });

    createNotification({
      recipientId: request.studentId,
      senderId: req.user.id,
      type: "class_join_rejected",
      title: "Class Request Rejected",
      message: "Your request to join the class was rejected.",
      relatedId: request.classId,
      relatedModel: "Class",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's own requests
// @route   GET /api/class-requests/my-requests
// @access  Private (Student only)
const getMyRequests = async (req, res) => {
  try {
    const rawRequests = await prisma.classJoinRequest.findMany({
      where: { studentId: req.user.id },
      include: {
        class: { select: { id: true, className: true, teacherId: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const requests = rawRequests.map(({ class: cls, ...r }) => ({
      ...r,
      classId: cls || r.classId,
    }));

    res.json({ success: true, data: requests });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createRequest,
  getMyClassRequests,
  approveRequest,
  rejectRequest,
  getMyRequests,
};
