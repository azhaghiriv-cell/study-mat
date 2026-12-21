const { prisma } = require("../config/prisma");
const bcrypt = require("bcryptjs");

// @desc    Get all teachers
// @route   GET /api/principal/teachers
// @access  Private (Principal)
const getTeachers = async (req, res) => {
  try {
    const where = { role: "teacher" };
    if (req.user.schoolId) where.schoolId = req.user.schoolId;

    const teachers = await prisma.user.findMany({
      where,
      omit: { password: true },
      orderBy: { createdAt: "desc" },
    });

    // Fetch assignments for these teachers
    const teacherIds = teachers.map((t) => t.id);
    const assignments = teacherIds.length
      ? await prisma.teacherAssignment.findMany({
          where: { teacherId: { in: teacherIds } },
          include: {
            standard: { select: { name: true } },
            section: { select: { name: true } },
          },
        })
      : [];

    const teachersWithAssignments = teachers.map((t) => {
      const assigned = assignments.filter((a) => a.teacherId === t.id);
      return {
        ...t,
        classesAssigned: assigned.map((a) => `${a.standard?.name} - ${a.section?.name}`),
        subjectsAssigned: assigned.map((a) => a.subject).filter(Boolean),
      };
    });

    res.json({ success: true, data: teachersWithAssignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Create a new teacher
// @route   POST /api/principal/teachers
// @access  Private (Principal)
const createTeacher = async (req, res) => {
  try {
    const { name, email, mobileNumber, phone, password } = req.body;
    const mobile = (mobileNumber || phone || "").trim();
    const cleanEmail = email ? email.trim().toLowerCase() : null;

    if (!name || !mobile || !password) {
      return res.status(400).json({ success: false, message: "Name, mobile number, and password are required" });
    }

    const orConditions = [{ mobileNumber: mobile }, { phone: mobile }];
    if (cleanEmail) orConditions.push({ email: cleanEmail });

    const userExists = await prisma.user.findFirst({ where: { OR: orConditions } });
    if (userExists) {
      return res.status(400).json({ success: false, message: "User with this mobile number or email already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newTeacher = await prisma.user.create({
      data: {
        name,
        email: cleanEmail,
        mobileNumber: mobile,
        phone: mobile,
        password: hashedPassword,
        role: "teacher",
        status: "active",
        schoolId: req.user.schoolId || null,
      },
      omit: { password: true },
    });

    res.status(201).json({ success: true, message: "Teacher created successfully", data: newTeacher });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get single teacher
// @route   GET /api/principal/teachers/:id
// @access  Private (Principal)
const getTeacherById = async (req, res) => {
  try {
    const teacher = await prisma.user.findUnique({
      where: { id: req.params.id },
      omit: { password: true },
    });
    if (!teacher || teacher.role !== "teacher") {
      return res.status(404).json({ success: false, message: "Teacher not found" });
    }

    if (req.user.schoolId && teacher.schoolId?.toString() !== req.user.schoolId.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized to access this teacher" });
    }

    const classes = await prisma.class.findMany({ where: { teacherId: teacher.id } });

    res.json({ success: true, data: { ...teacher, assignments: classes } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update teacher details
// @route   PUT /api/principal/teachers/:id
// @access  Private (Principal)
const updateTeacher = async (req, res) => {
  try {
    const { name, email, mobileNumber, phone, password } = req.body;
    const mobile = (mobileNumber || phone || "").trim();
    const cleanEmail = email ? email.trim().toLowerCase() : undefined;

    const teacher = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!teacher || teacher.role !== "teacher") {
      return res.status(404).json({ success: false, message: "Teacher not found" });
    }

    if (req.user.schoolId && teacher.schoolId?.toString() !== req.user.schoolId.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized to access this teacher" });
    }

    const updateData = {};

    if (cleanEmail && cleanEmail !== teacher.email) {
      const emailExists = await prisma.user.findFirst({
        where: { email: cleanEmail, id: { not: teacher.id } },
      });
      if (emailExists) {
        return res.status(400).json({ success: false, message: "Email already in use" });
      }
      updateData.email = cleanEmail;
    } else if (email === "") {
      updateData.email = null;
    }

    if (mobile && mobile !== teacher.mobileNumber && mobile !== teacher.phone) {
      const mobileExists = await prisma.user.findFirst({
        where: {
          OR: [{ mobileNumber: mobile }, { phone: mobile }],
          id: { not: teacher.id },
        },
      });
      if (mobileExists) {
        return res.status(400).json({ success: false, message: "Mobile number already in use" });
      }
      updateData.mobileNumber = mobile;
      updateData.phone = mobile;
    }

    if (name) updateData.name = name;
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
    }

    const updatedTeacher = await prisma.user.update({
      where: { id: teacher.id },
      data: updateData,
      omit: { password: true },
    });

    res.json({ success: true, message: "Teacher updated successfully", data: updatedTeacher });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Activate/Deactivate teacher
// @route   PATCH /api/principal/teachers/:id/status
// @access  Private (Principal)
const updateTeacherStatus = async (req, res) => {
  try {
    const { status } = req.body; // active, blocked

    if (!["active", "blocked", "inactive"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }

    const teacher = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!teacher || teacher.role !== "teacher") {
      return res.status(404).json({ success: false, message: "Teacher not found" });
    }

    if (req.user.schoolId && teacher.schoolId?.toString() !== req.user.schoolId.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized to access this teacher" });
    }

    const updated = await prisma.user.update({
      where: { id: teacher.id },
      data: { status },
    });

    res.json({ success: true, message: "Teacher status updated", data: updated.status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete a teacher account
// @route   DELETE /api/principal/teachers/:id
// @access  Private (Principal)
const deleteTeacher = async (req, res) => {
  try {
    const teacher = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!teacher || teacher.role !== "teacher") {
      return res.status(404).json({ success: false, message: "Teacher not found" });
    }

    if (req.user.schoolId && teacher.schoolId?.toString() !== req.user.schoolId.toString()) {
      return res.status(403).json({ success: false, message: "Not authorized to access this teacher" });
    }

    // Remove them from teacher assignments
    await prisma.teacherAssignment.deleteMany({ where: { teacherId: req.params.id } });
    await prisma.user.delete({ where: { id: req.params.id } });

    res.json({ success: true, message: "Teacher deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getTeachers,
  createTeacher,
  getTeacherById,
  updateTeacher,
  updateTeacherStatus,
  deleteTeacher
};
