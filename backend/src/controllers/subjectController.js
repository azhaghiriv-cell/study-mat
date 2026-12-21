const { prisma } = require("../config/prisma");

// @desc    Get all subjects
// @route   GET /api/subjects
// @access  Private
const getAllSubjects = async (req, res) => {
  try {
    const subjects = await prisma.subject.findMany({
      where: { status: "active" },
    });
    res.json({ success: true, data: subjects });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Assign subject to class
// @route   POST /api/classes/:classId/subjects
// @access  Private (Teacher only)
const assignSubjectToClass = async (req, res) => {
  try {
    const { classId } = req.params;
    const { subjectId } = req.body;

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { subjects: { select: { id: true } } },
    });
    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    if (!classData.teacherId || classData.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const subject = await prisma.subject.findUnique({ where: { id: subjectId } });
    if (!subject) {
      return res.status(404).json({ success: false, message: "Subject not found" });
    }

    if (classData.subjects.some((s) => s.id === subjectId)) {
      return res.status(400).json({ success: false, message: "Subject already assigned to this class" });
    }

    const updatedClass = await prisma.class.update({
      where: { id: classId },
      data: {
        subjects: {
          connect: { id: subjectId },
        },
      },
      include: { subjects: true },
    });

    res.json({ success: true, message: "Subject assigned successfully", data: updatedClass });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get subjects for a specific class
// @route   GET /api/classes/:classId/subjects
// @access  Private
const getClassSubjects = async (req, res) => {
  try {
    const { classId } = req.params;
    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { subjects: true },
    });

    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    let allowedSubjects = classData.subjects;

    if (req.user.role === "teacher") {
      const standard = await prisma.standard.findUnique({ where: { name: classData.standard } });
      const section = standard
        ? await prisma.section.findFirst({ where: { name: classData.section, standardId: standard.id } })
        : null;

      if (standard && section) {
        const assignments = await prisma.teacherAssignment.findMany({
          where: {
            teacherId: req.user.id,
            standardId: standard.id,
            sectionId: section.id,
          },
        });

        const teacherSubjects = assignments.map((a) => a.subject).filter((s) => s);

        if (teacherSubjects.length > 0) {
          allowedSubjects = classData.subjects.filter((sub) =>
            teacherSubjects.some((ts) => ts.toLowerCase() === sub.name.toLowerCase())
          );
        }
      }
    }

    res.json({ success: true, data: allowedSubjects });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getAllSubjects,
  assignSubjectToClass,
  getClassSubjects,
};
