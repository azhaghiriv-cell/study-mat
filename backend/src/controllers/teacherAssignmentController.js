const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

exports.assignTeacher = async (req, res) => {
  try {
    const { teacherId, standardId, sectionId, subjectId, isClassTeacher } = req.body;

    if (!teacherId || !standardId || !sectionId) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    const teacher = await prisma.user.findUnique({ where: { id: teacherId } });
    if (!teacher || teacher.role !== "teacher" || teacher.status !== "active") {
      return res.status(400).json({ success: false, message: "Invalid or unapproved teacher" });
    }

    const standard = await prisma.standard.findUnique({ where: { id: standardId } });
    const section = await prisma.section.findFirst({ where: { id: sectionId, standardId } });

    if (!standard || !section) {
      return res.status(400).json({ success: false, message: "Invalid standard or section" });
    }

    if (isClassTeacher) {
      const existingClassTeacher = await prisma.teacherAssignment.findFirst({
        where: { standardId, sectionId, isClassTeacher: true },
      });
      if (existingClassTeacher && existingClassTeacher.teacherId !== teacherId) {
        return res.status(400).json({
          success: false,
          message: `${standard.name} - ${section.name} already has a Class Teacher. Please remove or reassign the existing Class Teacher first.`,
        });
      }
    }

    // Check if assignment already exists
    const exists = await prisma.teacherAssignment.findFirst({
      where: { teacherId, standardId, sectionId },
    });
    if (exists) {
      return res.status(400).json({ success: false, message: "Teacher is already assigned to this standard and section" });
    }

    let subjectName = "";
    if (subjectId) {
      const subjectDoc = await prisma.subject.findUnique({ where: { id: subjectId } });
      if (subjectDoc) {
        subjectName = subjectDoc.name;
      }
    }

    const assignment = await prisma.teacherAssignment.create({
      data: {
        teacherId,
        standardId,
        sectionId,
        subject: subjectName,
        subjectId: subjectId || null,
        isClassTeacher: Boolean(isClassTeacher),
        assignedBy: req.user.id,
      },
    });

    // Sync with existing Class model for backwards compatibility
    const className = `${standard.name} - ${section.name}`;
    let existingClass = await prisma.class.findFirst({
      where: { standardId, sectionId },
      include: { subjects: { select: { id: true } } },
    });
    if (!existingClass) {
      existingClass = await prisma.class.findFirst({
        where: { className },
        include: { subjects: { select: { id: true } } },
      });
    }

    if (!existingClass) {
      await prisma.class.create({
        data: {
          standard: standard.name,
          standardId,
          section: section.name,
          sectionId,
          className,
          teacherId,
          status: "active",
          ...(subjectId ? { subjects: { connect: { id: subjectId } } } : {}),
        },
      });
    } else {
      const shouldConnectSubject = subjectId && !existingClass.subjects.some((s) => s.id === subjectId);
      await prisma.class.update({
        where: { id: existingClass.id },
        data: {
          standardId,
          sectionId,
          ...(isClassTeacher ? { teacherId } : {}),
          ...(shouldConnectSubject ? { subjects: { connect: { id: subjectId } } } : {}),
        },
      });
    }

    await createNotification({
      recipientId: teacherId,
      senderId: req.user.id,
      type: "class_assigned",
      title: "Class Assigned",
      message: `You have been assigned to ${className} for subject: ${subjectName || "General"}`,
    });

    res.status(201).json({ success: true, message: "Teacher assigned successfully", data: assignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAssignments = async (req, res) => {
  try {
    const rawAssignments = await prisma.teacherAssignment.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        subjectRef: { select: { id: true, name: true } },
        assigner: { select: { id: true, name: true } },
      },
    });

    const assignments = rawAssignments.map(({ teacher, standard, section, subjectRef, assigner, ...a }) => ({
      ...a,
      teacherId: teacher || a.teacherId,
      standardId: standard || a.standardId,
      sectionId: section || a.sectionId,
      subjectId: subjectRef || a.subjectId,
      assignedBy: assigner || a.assignedBy,
    }));

    res.json({ success: true, data: assignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getTeacherAssignments = async (req, res) => {
  try {
    const teacherId = req.params.teacherId;
    const rawAssignments = await prisma.teacherAssignment.findMany({
      where: { teacherId },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        subjectRef: { select: { id: true, name: true } },
      },
    });

    const assignments = rawAssignments.map(({ standard, section, subjectRef, ...a }) => ({
      ...a,
      standardId: standard || a.standardId,
      sectionId: section || a.sectionId,
      subjectId: subjectRef || a.subjectId,
    }));

    res.json({ success: true, data: assignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.removeAssignment = async (req, res) => {
  try {
    const assignment = await prisma.teacherAssignment.findUnique({
      where: { id: req.params.id },
      include: { standard: true, section: true },
    });

    if (!assignment) return res.status(404).json({ success: false, message: "Assignment not found" });

    const className = `${assignment.standard.name} - ${assignment.section.name}`;

    if (assignment.isClassTeacher) {
      await prisma.class.updateMany({
        where: { className, teacherId: assignment.teacherId },
        data: { teacherId: null },
      });
    }

    await prisma.teacherAssignment.delete({ where: { id: req.params.id } });

    await createNotification({
      recipientId: assignment.teacherId,
      senderId: req.user.id,
      type: "class_removed",
      title: "Class Removed",
      message: `You have been removed from ${className}`,
    });

    res.json({ success: true, message: "Assignment removed" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAssignment = async (req, res) => {
  try {
    const { teacherId, standardId, sectionId, subjectId, isClassTeacher } = req.body;
    const assignmentId = req.params.id;

    if (!teacherId || !standardId || !sectionId) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    const assignment = await prisma.teacherAssignment.findUnique({
      where: { id: assignmentId },
      include: { standard: true, section: true },
    });
    if (!assignment) {
      return res.status(404).json({ success: false, message: "Assignment not found" });
    }

    const standard = await prisma.standard.findUnique({ where: { id: standardId } });
    const section = await prisma.section.findFirst({ where: { id: sectionId, standardId } });
    if (!standard || !section) {
      return res.status(400).json({ success: false, message: "Invalid standard or section" });
    }

    if (isClassTeacher) {
      const existingClassTeacher = await prisma.teacherAssignment.findFirst({
        where: {
          standardId,
          sectionId,
          isClassTeacher: true,
          id: { not: assignmentId },
        },
      });
      if (existingClassTeacher && existingClassTeacher.teacherId !== teacherId) {
        return res.status(400).json({
          success: false,
          message: `${standard.name} - ${section.name} already has a Class Teacher.`,
        });
      }
    }

    const exists = await prisma.teacherAssignment.findFirst({
      where: {
        teacherId,
        standardId,
        sectionId,
        id: { not: assignmentId },
      },
    });
    if (exists) {
      return res.status(400).json({ success: false, message: "Teacher is already assigned to this class." });
    }

    // Cleanup old class logic if standard/section changed
    const oldClassName = `${assignment.standard.name} - ${assignment.section.name}`;
    if (assignment.isClassTeacher) {
      await prisma.class.updateMany({
        where: { className: oldClassName, teacherId: assignment.teacherId },
        data: { teacherId: null },
      });
    }

    let subjectName = "";
    if (subjectId) {
      const subjectDoc = await prisma.subject.findUnique({ where: { id: subjectId } });
      if (subjectDoc) {
        subjectName = subjectDoc.name;
      }
    }

    // Update assignment
    const updatedAssignment = await prisma.teacherAssignment.update({
      where: { id: assignmentId },
      data: {
        teacherId,
        standardId,
        sectionId,
        subject: subjectName,
        subjectId: subjectId || null,
        isClassTeacher: Boolean(isClassTeacher),
      },
    });

    // Sync with existing Class model for backwards compatibility
    const className = `${standard.name} - ${section.name}`;
    let existingClass = await prisma.class.findFirst({
      where: { standardId, sectionId },
      include: { subjects: { select: { id: true } } },
    });
    if (!existingClass) {
      existingClass = await prisma.class.findFirst({
        where: { className },
        include: { subjects: { select: { id: true } } },
      });
    }

    if (!existingClass) {
      await prisma.class.create({
        data: {
          standard: standard.name,
          standardId,
          section: section.name,
          sectionId,
          className,
          teacherId,
          status: "active",
          ...(subjectId ? { subjects: { connect: { id: subjectId } } } : {}),
        },
      });
    } else {
      const shouldConnectSubject = subjectId && !existingClass.subjects.some((s) => s.id === subjectId);
      await prisma.class.update({
        where: { id: existingClass.id },
        data: {
          standardId,
          sectionId,
          ...(isClassTeacher ? { teacherId } : {}),
          ...(shouldConnectSubject ? { subjects: { connect: { id: subjectId } } } : {}),
        },
      });
    }

    res.json({ success: true, message: "Assignment updated successfully", data: updatedAssignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
