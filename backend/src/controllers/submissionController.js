const { prisma } = require("../config/prisma");

const formatHomeworkRef = (hw) => {
  if (!hw) return hw;
  const { class: cls, subject, ...rest } = hw;
  return {
    ...rest,
    ...(cls !== undefined ? { classId: cls } : {}),
    ...(subject !== undefined ? { subjectId: subject } : {}),
  };
};

const formatSubmission = (sub) => {
  if (!sub) return sub;
  const { student, homework, ...rest } = sub;
  return {
    ...rest,
    ...(student !== undefined ? { studentId: student } : {}),
    ...(homework !== undefined ? { homeworkId: formatHomeworkRef(homework) } : {}),
  };
};

// @desc    Submit homework
// @route   POST /api/homework/:homeworkId/submit
// @access  Private (Student only)
const submitHomework = async (req, res) => {
  try {
    const { answerText } = req.body || {};
    const { homeworkId } = req.params;
    const studentId = req.user.id;

    const homework = await prisma.homework.findUnique({ where: { id: homeworkId } });
    if (!homework || homework.status !== "published") {
      return res.status(404).json({ success: false, message: "Homework not found or not published" });
    }

    const classData = await prisma.class.findUnique({
      where: { id: homework.classId },
      include: { students: { select: { id: true } } },
    });
    if (!classData || !classData.students.some((s) => s.id === studentId)) {
      return res.status(403).json({ success: false, message: "You do not belong to this class" });
    }

    const now = new Date();

    const attachments = [];
    if (req.file) {
      attachments.push({
        fileName: req.file.originalname,
        fileType: req.file.mimetype,
        url: req.file.path,
        publicId: req.file.filename,
      });
    }

    let submission = await prisma.homeworkSubmission.findFirst({
      where: { homeworkId, studentId },
    });
    if (submission) {
      if (submission.status === "pending_approval" || submission.status === "approved") {
        return res.status(400).json({ success: false, message: "You have already submitted this completion request" });
      }

      // Update existing submission if revision was required
      const updateData = {
        status: "pending_approval",
        submittedAt: now,
      };
      if (answerText) updateData.answerText = answerText;
      if (attachments.length > 0) updateData.attachments = attachments;
      submission = await prisma.homeworkSubmission.update({
        where: { id: submission.id },
        data: updateData,
      });
    } else {
      submission = await prisma.homeworkSubmission.create({
        data: {
          homeworkId,
          studentId,
          classId: homework.classId,
          submittedAt: now,
          status: "pending_approval",
          answerText: answerText || "",
          attachments,
        },
      });
    }

    res.status(201).json({ success: true, message: "Completion request sent successfully", data: submission });

    // Notify teacher
    const { createNotification } = require("../services/notificationService");
    createNotification({
      recipientId: homework.teacherId,
      senderId: studentId,
      type: "homework_completion_request",
      title: "Homework Completion Request",
      message: `A student has requested completion approval for ${homework.title}`,
      relatedId: submission.id,
      relatedModel: "HomeworkSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get submissions for a specific homework
// @route   GET /api/homework/:homeworkId/submissions
// @access  Private (Teacher only)
const getHomeworkSubmissions = async (req, res) => {
  try {
    const { homeworkId } = req.params;

    const homework = await prisma.homework.findUnique({ where: { id: homeworkId } });
    if (!homework) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }

    if (homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const submissions = await prisma.homeworkSubmission.findMany({
      where: { homeworkId },
      include: { student: { select: { id: true, name: true, email: true } } },
    });

    res.json({ success: true, data: submissions.map(formatSubmission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Review a submission
// @route   PATCH /api/submissions/:submissionId/review
// @access  Private (Teacher only)
const reviewSubmission = async (req, res) => {
  try {
    const { status, feedback } = req.body;
    const { submissionId } = req.params;

    if (!["approved", "revision_required"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const submission = await prisma.homeworkSubmission.findUnique({
      where: { id: submissionId },
      include: { homework: true },
    });
    if (!submission) {
      return res.status(404).json({ success: false, message: "Submission not found" });
    }

    if (submission.homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updatedSubmission = await prisma.homeworkSubmission.update({
      where: { id: submissionId },
      data: {
        status,
        feedback: feedback || "",
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
      },
    });

    res.json({ success: true, message: `Submission marked as ${status}`, data: updatedSubmission });

    const { createNotification } = require("../services/notificationService");
    const title = status === "approved" ? "Homework Approved" : "Homework Revision Required";
    createNotification({
      recipientId: submission.studentId,
      senderId: req.user.id,
      type: "homework_reviewed",
      title,
      message: `Your homework '${submission.homework.title}' has been reviewed: ${title}`,
      relatedId: submission.id,
      relatedModel: "HomeworkSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student submission history
// @route   GET /api/homework/student/history
// @access  Private (Student only)
const getStudentHistory = async (req, res) => {
  try {
    const submissions = await prisma.homeworkSubmission.findMany({
      where: { studentId: req.user.id },
      include: {
        homework: {
          include: {
            subject: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { submittedAt: "desc" },
    });
    res.json({ success: true, data: submissions.map(formatSubmission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get submission by ID
// @route   GET /api/submissions/:submissionId
// @access  Private
const getSubmissionById = async (req, res) => {
  try {
    const submission = await prisma.homeworkSubmission.findUnique({
      where: { id: req.params.submissionId },
      include: {
        student: { select: { id: true, name: true, email: true } },
        homework: {
          include: {
            class: true,
          },
        },
      },
    });

    if (!submission) {
      return res.status(404).json({ success: false, message: "Submission not found" });
    }

    // Role check
    if (req.user.role === "teacher" && submission.homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }
    if (req.user.role === "student" && submission.student.id !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    res.json({ success: true, data: formatSubmission(submission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all homework approvals for a teacher
// @route   GET /api/homework/submissions/approvals
// @access  Private (Teacher only)
const getTeacherApprovals = async (req, res) => {
  try {
    const submissions = await prisma.homeworkSubmission.findMany({
      where: { homework: { teacherId: req.user.id } },
      include: {
        student: { select: { id: true, name: true } },
        homework: {
          include: {
            class: { select: { id: true, standard: true, section: true, className: true } },
            subject: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    res.json({ success: true, data: submissions.map(formatSubmission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  submitHomework,
  getHomeworkSubmissions,
  reviewSubmission,
  getStudentHistory,
  getSubmissionById,
  getTeacherApprovals,
};
