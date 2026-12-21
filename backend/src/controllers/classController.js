const { prisma } = require("../config/prisma");

// @desc    Create a new class
// @route   POST /api/classes
// @access  Private (Teacher only)
const createClass = async (req, res) => {
  try {
    const { standard, section } = req.body;
    const teacherId = req.user.id;

    if (!standard || !section) {
      return res.status(400).json({ success: false, message: "Standard and section are required" });
    }

    const className = `${standard} - ${section}`;

    // Prevent duplicate class creation by the same teacher
    const classExists = await prisma.class.findFirst({ where: { teacherId, className } });
    if (classExists) {
      return res.status(400).json({ success: false, message: "This class already exists." });
    }

    const newClass = await prisma.class.create({
      data: {
        standard,
        section,
        className,
        teacherId,
        status: "active",
      },
    });

    res.status(201).json({ success: true, message: "Class created successfully", data: newClass });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's classes
// @route   GET /api/classes/my-classes
// @access  Private (Teacher only)
const getMyClasses = async (req, res) => {
  try {
    // Get assignments for this teacher
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId: req.user.id },
      include: {
        standard: true,
        section: true,
      },
    });

    // Build an array of class conditions to match against the Class model
    const classConditions = assignments
      .map((a) => {
        const conds = [];
        if (a.standard?.id && a.section?.id) {
          conds.push({ standardId: a.standard.id, sectionId: a.section.id });
        }
        if (a.standard?.name && a.section?.name) {
          conds.push({ standard: a.standard.name, section: a.section.name }); // legacy fallback
        }
        return conds;
      })
      .flat();

    // Query Class model: either they are the Class Teacher OR they have a subject assignment
    const where =
      classConditions.length > 0
        ? { OR: [{ teacherId: req.user.id }, ...classConditions] }
        : { teacherId: req.user.id };

    const rawClasses = await prisma.class.findMany({
      where,
      include: {
        students: { select: { id: true, role: true } },
        leader: { select: { id: true, name: true } },
      },
    });

    // Filter out invalid/deleted student IDs and format leader
    const classes = rawClasses.map(({ leader, ...cls }) => ({
      ...cls,
      classLeader: leader || cls.classLeader,
      students: cls.students.filter((s) => s && s.role === "student"),
    }));

    res.json({ success: true, data: classes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's joined class
// @route   GET /api/classes/my-class
// @access  Private (Student only)
const getStudentClass = async (req, res) => {
  try {
    let targetStudentId = req.user.id;

    if (req.user.role === "parent") {
      const parentUser = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } },
      });
      if (!parentUser || !parentUser.children || parentUser.children.length === 0) {
        return res.status(404).json({ success: false, message: "No children linked to your account." });
      }
      const childIds = parentUser.children.map((c) => c.id);
      targetStudentId = req.query.studentId || childIds[0];

      // Ensure the requested studentId is actually a child of this parent
      if (req.query.studentId && !childIds.includes(req.query.studentId)) {
        return res.status(403).json({ success: false, message: "Unauthorized access to this student's class." });
      }
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: targetStudentId } } },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        students: { select: { id: true, name: true } },
        leader: { select: { id: true, name: true } },
      },
    });
    if (!studentClass) {
      return res.status(404).json({ success: false, message: "No class joined yet." });
    }

    const { teacher, leader, ...restClass } = studentClass;
    const populatedClass = {
      ...restClass,
      teacherId: teacher || restClass.teacherId,
      classLeader: leader || restClass.classLeader,
    };

    const standardDoc = await prisma.standard.findUnique({
      where: { name: studentClass.standard },
    });

    let sectionDoc = null;
    if (standardDoc) {
      sectionDoc = await prisma.section.findFirst({
        where: { name: studentClass.section, standardId: standardDoc.id },
      });
    }

    let staff = [];
    if (standardDoc && sectionDoc) {
      const rawStaff = await prisma.teacherAssignment.findMany({
        where: {
          standardId: standardDoc.id,
          sectionId: sectionDoc.id,
        },
        include: {
          teacher: { select: { id: true, name: true } },
        },
      });
      staff = rawStaff.map(({ teacher: t, ...a }) => ({
        ...a,
        teacherId: t || a.teacherId,
      }));
    }

    res.json({ success: true, data: populatedClass, staff });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all classes
// @route   GET /api/classes
// @access  Private (Principal only)
const getAllClasses = async (req, res) => {
  try {
    const rawClasses = await prisma.class.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        leader: { select: { id: true, name: true } },
      },
    });
    const classes = rawClasses.map(({ teacher, leader, ...cls }) => ({
      ...cls,
      teacherId: teacher || cls.teacherId,
      classLeader: leader || cls.classLeader,
    }));
    res.json({ success: true, data: classes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get available classes for student to join
// @route   GET /api/classes/available
// @access  Private (Student only)
const getAvailableClasses = async (req, res) => {
  try {
    const rawClasses = await prisma.class.findMany({
      where: { status: "active" },
      include: {
        teacher: { select: { id: true, name: true } },
      },
    });
    const classes = rawClasses.map(({ teacher, ...cls }) => ({
      ...cls,
      teacherId: teacher || cls.teacherId,
    }));
    res.json({ success: true, data: classes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get class details by ID
// @route   GET /api/classes/:id
// @access  Private
const getClassById = async (req, res) => {
  try {
    const classId = req.params.id;
    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        students: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            address: true,
            studentId: true,
            grNumber: true,
            profilePic: true,
            gender: true,
            dateOfBirth: true,
            contactDetails: true,
          },
        },
        leader: { select: { id: true, name: true } },
      },
    });

    if (!classData) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    // Role-based access control
    if (req.user.role === "teacher") {
      let hasAccess = false;
      // Check if they are the primary class teacher
      if (classData.teacher && classData.teacher.id === req.user.id) {
        hasAccess = true;
      } else {
        // Check if they are assigned as a subject teacher
        const assignments = await prisma.teacherAssignment.findMany({
          where: { teacherId: req.user.id },
          include: {
            standard: { select: { id: true, name: true } },
            section: { select: { id: true, name: true } },
          },
        });

        hasAccess = assignments.some(
          (a) =>
            (a.standard?.id === classData.standardId && a.section?.id === classData.sectionId) ||
            (a.standard?.name === classData.standard && a.section?.name === classData.section)
        );
      }

      if (!hasAccess) {
        return res.status(403).json({ success: false, message: "Access denied" });
      }
    }

    if (req.user.role === "student" && !classData.students.some((s) => s.id === req.user.id)) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    // Add parent info & summary scores to students
    const studentsWithParents = await Promise.all(
      classData.students.map(async (student) => {
        const parent = await prisma.user.findFirst({
          where: { role: "parent", children: { some: { id: student.id } } },
        });

        // Compute quick attendance %
        const attRecords = await prisma.attendance.findMany({ where: { studentId: student.id } });
        const totalAtt = attRecords.length;
        const presentAtt = attRecords.filter((a) => a.status === "present").length;
        const attendancePercentage = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 100) : 100;

        // Compute quick academic % (Avg of exam marks & homework submissions)
        const examMarks = await prisma.examMark.findMany({ where: { studentId: student.id } });
        const hwSubs = await prisma.homeworkSubmission.findMany({
          where: { studentId: student.id, marks: { not: null } },
        });

        let totalPctSum = 0;
        let count = 0;

        examMarks.forEach((em) => {
          if (!em.isAbsent && em.marksObtained !== undefined && em.marksObtained !== null) {
            totalPctSum += em.marksObtained; // assuming 100 max
            count++;
          }
        });

        hwSubs.forEach((hw) => {
          if (hw.marks !== undefined && hw.marks !== null && hw.maxMarks > 0) {
            totalPctSum += Math.round((hw.marks / hw.maxMarks) * 100);
            count++;
          }
        });

        const academicScore = count > 0 ? Math.round(totalPctSum / count) : 100;

        return {
          ...student,
          parentName: parent ? parent.name : student.contactDetails?.parentName || null,
          parentPhone: parent ? parent.phone : student.contactDetails?.parentPhone || null,
          address: student.address || (parent ? parent.address : null),
          attendancePercentage,
          academicScore,
        };
      })
    );

    const { teacher, leader, ...restClass } = classData;
    const enhancedClassData = {
      ...restClass,
      teacherId: teacher || restClass.teacherId,
      classLeader: leader || restClass.classLeader,
      students: studentsWithParents,
    };

    res.json({ success: true, data: enhancedClassData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Student leaves their class
// @route   DELETE /api/classes/my-class
// @access  Private (Student only)
const leaveClass = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });

    if (!studentClass) {
      return res.status(400).json({ success: false, message: "You are not a member of any class" });
    }

    await prisma.class.update({
      where: { id: studentClass.id },
      data: {
        students: {
          disconnect: { id: req.user.id },
        },
      },
    });

    // We should also remove the approved request
    await prisma.classJoinRequest.deleteMany({
      where: { studentId: req.user.id, classId: studentClass.id },
    });

    res.json({ success: true, message: "Left class successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete a class
// @route   DELETE /api/classes/:id
// @access  Private (Principal only)
const deleteClass = async (req, res) => {
  try {
    const classId = req.params.id;
    const classToDelete = await prisma.class.findUnique({ where: { id: classId } });

    if (!classToDelete) {
      return res.status(404).json({ success: false, message: "Class not found" });
    }

    await prisma.class.delete({ where: { id: classId } });

    res.json({ success: true, message: "Class deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createClass,
  getMyClasses,
  getStudentClass,
  getAllClasses,
  getAvailableClasses,
  getClassById,
  leaveClass,
  deleteClass,
};
