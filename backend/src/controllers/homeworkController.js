const { prisma } = require("../config/prisma");

const formatHomework = (hw) => {
  if (!hw) return hw;
  const { class: cls, subject, teacher, ...rest } = hw;
  return {
    ...rest,
    ...(cls !== undefined ? { classId: cls } : {}),
    ...(subject !== undefined ? { subjectId: subject } : {}),
    ...(teacher !== undefined ? { teacherId: teacher } : {}),
  };
};

// @desc    Create new homework
// @route   POST /api/homework
// @access  Private (Teacher only)
const createHomework = async (req, res) => {
  try {
    const { title, description, classId, subjectId, dueDate, priority, attachments, status } = req.body;
    const teacherId = req.user.id;

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        students: { select: { id: true } },
        subjects: { select: { id: true } },
      },
    });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    let hasAccess = false;
    if (classData.teacherId && classData.teacherId === teacherId) {
      hasAccess = true;
    } else {
      const assignments = await prisma.teacherAssignment.findMany({
        where: { teacherId },
        include: {
          standard: { select: { name: true } },
          section: { select: { name: true } },
        },
      });

      hasAccess = assignments.some(
        (a) => a.standard?.name === classData.standard && a.section?.name === classData.section
      );
    }

    if (!hasAccess) {
      return res.status(403).json({ success: false, message: "You are not authorized to create homework for this class" });
    }

    const subjectAssigned = classData.subjects.some((s) => s.id === subjectId);
    if (!subjectAssigned) {
      return res.status(400).json({ success: false, message: "Subject is not assigned to this class" });
    }

    const homework = await prisma.homework.create({
      data: {
        title,
        description,
        classId,
        subjectId,
        teacherId,
        dueDate: new Date(dueDate),
        priority: priority || "normal",
        attachments: attachments || [],
        status: status || "draft",
        publishedAt: status === "published" ? new Date() : null,
      },
    });

    res.status(201).json({ success: true, message: "Homework created successfully", data: homework });

    if (status === "published") {
      const { createNotification } = require("../services/notificationService");
      classData.students.forEach((student) => {
        createNotification({
          recipientId: student.id,
          senderId: teacherId,
          type: "homework_assigned",
          title: "New Homework",
          message: `${title} has been assigned for ${classData.className}. Due: ${new Date(dueDate).toLocaleDateString()}`,
          relatedId: homework.id,
          relatedModel: "Homework",
        });
      });

      // Notify the teacher as well
      createNotification({
        recipientId: teacherId,
        senderId: teacherId,
        type: "homework_created",
        title: "Homework Published",
        message: `You successfully published homework '${title}' for ${classData.className}.`,
        relatedId: homework.id,
        relatedModel: "Homework",
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's homework
// @route   GET /api/homework/teacher
// @access  Private (Teacher only)
const getTeacherHomework = async (req, res) => {
  try {
    const homework = await prisma.homework.findMany({
      where: { teacherId: req.user.id },
      include: {
        class: { select: { id: true, className: true } },
        subject: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({ success: true, data: homework.map(formatHomework) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's homework
// @route   GET /api/homework/student
// @access  Private (Student only)
const getStudentHomework = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) {
      return res.json({ success: true, data: [] });
    }

    const homework = await prisma.homework.findMany({
      where: { classId: studentClass.id, status: "published" },
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { dueDate: "asc" },
    });
    const submissions = await prisma.homeworkSubmission.findMany({
      where: { studentId: req.user.id },
    });

    const formattedHomework = homework.map((hw) => {
      const sub = submissions.find((s) => s.homeworkId === hw.id);
      return {
        ...formatHomework(hw),
        submissionStatus: sub ? sub.status : null,
      };
    });

    res.json({ success: true, data: formattedHomework });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get homework by ID
// @route   GET /api/homework/:id
// @access  Private
const getHomeworkById = async (req, res) => {
  try {
    const homework = await prisma.homework.findUnique({
      where: { id: req.params.id },
      include: {
        class: { select: { id: true, className: true, students: { select: { id: true } } } },
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
    });

    if (!homework) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }

    if (req.user.role === "teacher" && homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (req.user.role === "student") {
      if (!homework.class?.students?.some((s) => s.id === req.user.id)) {
        return res.status(403).json({ success: false, message: "Access denied" });
      }
    }

    res.json({ success: true, data: formatHomework(homework) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all homework (Admin overview)
// @route   GET /api/homework/admin-overview
// @access  Private (Principal only)
const getAdminOverview = async (req, res) => {
  try {
    const { classId, date } = req.query;

    const where = {};
    if (classId) {
      where.classId = classId;
    }

    if (date) {
      const startDate = new Date(date);
      startDate.setHours(0, 0, 0, 0);
      const endDate = new Date(date);
      endDate.setHours(23, 59, 59, 999);

      where.createdAt = {
        gte: startDate,
        lte: endDate,
      };
    }

    const homework = await prisma.homework.findMany({
      where,
      include: {
        class: { select: { id: true, className: true, standard: true, section: true } },
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ success: true, data: homework.map(formatHomework) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update homework
// @route   PUT /api/homework/:id
// @access  Private (Teacher only)
const updateHomework = async (req, res) => {
  try {
    const { title, description, dueDate, priority, status } = req.body;
    const homework = await prisma.homework.findUnique({ where: { id: req.params.id } });

    if (!homework) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }

    if (homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const updateData = {
      title: title || homework.title,
      description: description || homework.description,
    };
    if (dueDate) updateData.dueDate = new Date(dueDate);
    if (priority) updateData.priority = priority;
    if (status) {
      updateData.status = status;
      if (status === "published" && homework.status !== "published") {
        updateData.publishedAt = new Date();
      }
    }

    const updatedHomework = await prisma.homework.update({
      where: { id: req.params.id },
      data: updateData,
    });

    if (status === "published" && homework.status !== "published") {
      const { createNotification } = require("../services/notificationService");
      const classData = await prisma.class.findUnique({
        where: { id: updatedHomework.classId },
        include: { students: { select: { id: true } } },
      });
      if (classData) {
        classData.students.forEach((student) => {
          createNotification({
            recipientId: student.id,
            senderId: req.user.id,
            type: "homework_assigned",
            title: "New Homework",
            message: `${updatedHomework.title} has been assigned for ${classData.className}. Due: ${new Date(updatedHomework.dueDate).toLocaleDateString()}`,
            relatedId: updatedHomework.id,
            relatedModel: "Homework",
          });
        });

        createNotification({
          recipientId: req.user.id,
          senderId: req.user.id,
          type: "homework_created",
          title: "Homework Published",
          message: `You successfully published homework '${updatedHomework.title}' for ${classData.className}.`,
          relatedId: updatedHomework.id,
          relatedModel: "Homework",
        });
      }
    }

    res.json({ success: true, message: "Homework updated", data: updatedHomework });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete homework
// @route   DELETE /api/homework/:id
// @access  Private (Teacher only)
const deleteHomework = async (req, res) => {
  try {
    const homework = await prisma.homework.findUnique({ where: { id: req.params.id } });
    if (!homework) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }

    if (req.user.role !== "principal" && homework.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    await prisma.homework.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Homework deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createHomework,
  getTeacherHomework,
  getStudentHomework,
  getHomeworkById,
  getAdminOverview,
  updateHomework,
  deleteHomework,
};
