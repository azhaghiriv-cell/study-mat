const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

const formatProject = (p) => {
  if (!p) return p;
  const { class: cls, subject, teacher, ...rest } = p;
  return {
    ...rest,
    ...(cls !== undefined ? { classId: cls } : {}),
    ...(subject !== undefined ? { subjectId: subject } : {}),
    ...(teacher !== undefined ? { teacherId: teacher } : {}),
  };
};

const formatProjectSubmission = (sub) => {
  if (!sub) return sub;
  const { student, project, ...rest } = sub;
  return {
    ...rest,
    ...(student !== undefined ? { studentId: student } : {}),
    ...(project !== undefined ? { projectId: formatProject(project) } : {}),
  };
};

// @desc    Create new project
// @route   POST /api/projects
// @access  Private (Teacher)
const createProject = async (req, res) => {
  try {
    const { title, description, instructions, classId, subjectId, startDate, dueDate, maxMarks, attachments, status } = req.body;
    const teacherId = req.user.id;

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true } } },
    });
    if (!classData || classData.teacherId !== teacherId) {
      return res.status(403).json({ success: false, message: "Class not found or unauthorized" });
    }

    const project = await prisma.project.create({
      data: {
        title,
        description,
        instructions: instructions || null,
        classId,
        subjectId,
        teacherId,
        startDate: new Date(startDate),
        dueDate: new Date(dueDate),
        maxMarks: maxMarks !== undefined && maxMarks !== null && maxMarks !== "" ? Number(maxMarks) : null,
        attachments: attachments || [],
        status: status || "draft",
        publishedAt: status === "published" ? new Date() : null,
      },
    });

    res.status(201).json({ success: true, message: "Project created", data: project });

    if (status === "published") {
      classData.students.forEach((student) => {
        createNotification({
          recipientId: student.id,
          senderId: teacherId,
          type: "project_assigned",
          title: "New Project Assigned",
          message: `${title} has been assigned for ${classData.className}. Due: ${new Date(dueDate).toLocaleDateString()}`,
          relatedId: project.id,
          relatedModel: "Project",
        });
      });

      createNotification({
        recipientId: teacherId,
        senderId: teacherId,
        type: "project_created",
        title: "Project Published",
        message: `You successfully published project '${title}' for ${classData.className}.`,
        relatedId: project.id,
        relatedModel: "Project",
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's projects
// @route   GET /api/projects/teacher
// @access  Private (Teacher)
const getTeacherProjects = async (req, res) => {
  try {
    const projects = await prisma.project.findMany({
      where: { teacherId: req.user.id },
      include: {
        class: { select: { id: true, className: true } },
        subject: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({ success: true, data: projects.map(formatProject) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's projects
// @route   GET /api/projects/student
// @access  Private (Student)
const getStudentProjects = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) return res.json({ success: true, data: [] });

    const projects = await prisma.project.findMany({
      where: { classId: studentClass.id, status: "published" },
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { dueDate: "asc" },
    });

    // Fetch submissions to attach status
    const submissions = await prisma.projectSubmission.findMany({
      where: { studentId: req.user.id },
    });
    const formatted = projects.map((p) => {
      const sub = submissions.find((s) => s.projectId === p.id);
      return {
        ...formatProject(p),
        submissionStatus: sub ? sub.status : null,
      };
    });

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get project by ID
// @route   GET /api/projects/:id
// @access  Private
const getProjectById = async (req, res) => {
  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: {
        class: { select: { id: true, className: true, students: { select: { id: true } } } },
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
    });

    if (!project) return res.status(404).json({ success: false, message: "Project not found" });

    res.json({ success: true, data: formatProject(project) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit completion request (Student)
// @route   POST /api/projects/:id/submit
// @access  Private (Student)
const submitProject = async (req, res) => {
  try {
    const { id } = req.params;
    const { answerText } = req.body || {};
    const studentId = req.user.id;

    const project = await prisma.project.findUnique({ where: { id } });
    if (!project || project.status !== "published") {
      return res.status(404).json({ success: false, message: "Project not found" });
    }

    const attachments = [];
    if (req.file) {
      attachments.push({
        fileName: req.file.originalname,
        fileType: req.file.mimetype,
        url: req.file.path,
        publicId: req.file.filename,
      });
    }

    let submission = await prisma.projectSubmission.findFirst({
      where: { projectId: id, studentId },
    });
    if (submission) {
      if (submission.status === "pending_approval" || submission.status === "approved") {
        return res.status(400).json({ success: false, message: "Completion already requested" });
      }
      const updateData = {
        status: "pending_approval",
        submittedAt: new Date(),
      };
      if (answerText) updateData.answerText = answerText;
      if (attachments.length > 0) updateData.attachments = attachments;
      submission = await prisma.projectSubmission.update({
        where: { id: submission.id },
        data: updateData,
      });
    } else {
      submission = await prisma.projectSubmission.create({
        data: {
          projectId: id,
          studentId,
          classId: project.classId,
          submittedAt: new Date(),
          status: "pending_approval",
          answerText: answerText || "",
          attachments,
        },
      });
    }

    res.status(201).json({ success: true, message: "Completion request sent", data: submission });

    createNotification({
      recipientId: project.teacherId,
      senderId: studentId,
      type: "project_completion_request",
      title: "Project Completion Request",
      message: `A student requested approval for ${project.title}`,
      relatedId: submission.id,
      relatedModel: "ProjectSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all project approvals for a teacher
// @route   GET /api/projects/submissions/approvals
// @access  Private (Teacher)
const getTeacherApprovals = async (req, res) => {
  try {
    const submissions = await prisma.projectSubmission.findMany({
      where: { project: { teacherId: req.user.id } },
      include: {
        student: { select: { id: true, name: true } },
        project: {
          include: {
            class: { select: { id: true, className: true } },
            subject: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    res.json({ success: true, data: submissions.map(formatProjectSubmission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Review submission
// @route   PATCH /api/projects/submissions/:id/review
// @access  Private (Teacher)
const reviewSubmission = async (req, res) => {
  try {
    const { status, feedback } = req.body;
    const { id } = req.params;

    if (!["approved", "revision_required"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const submission = await prisma.projectSubmission.findUnique({
      where: { id },
      include: { project: true },
    });
    if (!submission || submission.project.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    await prisma.projectSubmission.update({
      where: { id },
      data: {
        status,
        feedback: feedback || "",
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
      },
    });

    res.json({ success: true, message: `Project marked as ${status}` });

    const title = status === "approved" ? "Project Approved" : "Project Revision Required";
    createNotification({
      recipientId: submission.studentId,
      senderId: req.user.id,
      type: "project_reviewed",
      title,
      message: `Your project '${submission.project.title}' has been reviewed: ${title}`,
      relatedId: submission.id,
      relatedModel: "ProjectSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's project submission history (for finding single submission status)
// @route   GET /api/projects/student/history
// @access  Private (Student)
const getStudentHistory = async (req, res) => {
  try {
    const submissions = await prisma.projectSubmission.findMany({
      where: { studentId: req.user.id },
    });
    res.json({ success: true, data: submissions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createProject,
  getTeacherProjects,
  getStudentProjects,
  getProjectById,
  submitProject,
  getTeacherApprovals,
  reviewSubmission,
  getStudentHistory
};
