const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");

// @desc    Create a Parent account
// @route   POST /api/parents
// @access  Private (Principal)
const createParent = async (req, res) => {
  try {
    const { name, email, mobileNumber, phone, password, childrenIds } = req.body;
    const mobile = (mobileNumber || phone || "").trim();
    const cleanEmail = email ? email.trim().toLowerCase() : undefined;

    if (!name || !mobile || !password) {
      return res.status(400).json({ success: false, message: "Name, mobile number, and password are required" });
    }

    if (!childrenIds || childrenIds.length === 0) {
      return res.status(400).json({ success: false, message: "At least one linked student is required" });
    }

    const query = [{ mobileNumber: mobile }, { phone: mobile }];
    if (cleanEmail) {
      query.push({ email: cleanEmail });
    }

    const userExists = await prisma.user.findFirst({
      where: { OR: query },
      include: { children: { select: { id: true } } },
    });

    if (userExists) {
      if (userExists.role !== "parent") {
        return res.status(400).json({ success: false, message: "Mobile number or email is already registered to a non-parent account" });
      }

      if (req.user.role === "teacher") {
        const teacherClasses = await prisma.class.findMany({
          where: { teacherId: req.user.id },
          select: { students: { select: { id: true } } },
        });
        const studentIds = teacherClasses.flatMap((c) => c.students.map((s) => s.id));
        if (childrenIds && childrenIds.length > 0) {
          const hasUnauthorizedChild = childrenIds.some((id) => !studentIds.includes(id.toString()));
          if (hasUnauthorizedChild) {
            return res.status(403).json({ success: false, message: "You can only link students from your assigned classes" });
          }
        }
      }

      if (childrenIds && childrenIds.length > 0) {
        const existingIds = userExists.children.map((c) => c.id);
        const newIds = childrenIds.filter((id) => !existingIds.includes(id.toString()));
        if (newIds.length === 0) {
          return res.status(400).json({ success: false, message: "Students are already linked to this parent" });
        }
        const updatedParent = await prisma.user.update({
          where: { id: userExists.id },
          data: {
            children: {
              connect: newIds.map((id) => ({ id })),
            },
          },
          include: { children: { select: { id: true } } },
        });
        return res.status(200).json({ success: true, message: "Parent exists. New students linked successfully.", data: updatedParent });
      } else {
        return res.status(400).json({ success: false, message: "Parent already exists. Please select students to link." });
      }
    }

    if (req.user.role === "teacher") {
      const teacherClasses = await prisma.class.findMany({
        where: { teacherId: req.user.id },
        select: { students: { select: { id: true } } },
      });
      const studentIds = teacherClasses.flatMap((c) => c.students.map((s) => s.id));

      if (childrenIds && childrenIds.length > 0) {
        const hasUnauthorizedChild = childrenIds.some((id) => !studentIds.includes(id.toString()));
        if (hasUnauthorizedChild) {
          return res.status(403).json({ success: false, message: "You can only link students from your assigned classes" });
        }
      } else {
        return res.status(403).json({ success: false, message: "Teachers must select at least one student from their class" });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const parent = await prisma.user.create({
      data: {
        name,
        email: cleanEmail || null,
        mobileNumber: mobile,
        phone: mobile,
        password: hashedPassword,
        role: "parent",
        status: "active",
        children: {
          connect: (childrenIds || []).map((id) => ({ id })),
        },
      },
      include: { children: { select: { id: true } } },
    });

    res.status(201).json({ success: true, data: parent });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all Parents
// @route   GET /api/parents
// @access  Private (Principal)
const getParents = async (req, res) => {
  try {
    let parents = await prisma.user.findMany({
      where: { role: "parent" },
      include: {
        children: {
          select: {
            id: true,
            name: true,
            studentId: true,
            grNumber: true,
            email: true,
            phone: true,
            mobileNumber: true,
          },
        },
      },
    });

    if (req.user.role === "teacher") {
      const teacherClasses = await prisma.class.findMany({
        where: { teacherId: req.user.id },
        select: { students: { select: { id: true } } },
      });
      const studentIds = teacherClasses.flatMap((c) => c.students.map((s) => s.id));

      parents = parents.filter((parent) =>
        parent.children.some((child) => studentIds.includes(child.id))
      );
    }

    res.json({ success: true, data: parents });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update Parent
// @route   PUT /api/parents/:id
// @access  Private (Principal, Teacher)
const updateParent = async (req, res) => {
  try {
    const parent = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!parent || parent.role !== "parent") {
      return res.status(404).json({ success: false, message: "Parent not found" });
    }

    const { name, email, mobileNumber, phone, password, childrenIds } = req.body;
    const mobile = (mobileNumber || phone || "").trim();
    const cleanEmail = email ? email.trim().toLowerCase() : undefined;

    const updateData = {};

    if (cleanEmail && cleanEmail !== parent.email) {
      const emailExists = await prisma.user.findFirst({
        where: { email: cleanEmail, id: { not: parent.id } },
      });
      if (emailExists) return res.status(400).json({ success: false, message: "Email already taken" });
      updateData.email = cleanEmail;
    } else if (email === "") {
      updateData.email = null;
    }

    if (mobile && mobile !== parent.mobileNumber && mobile !== parent.phone) {
      const mobileExists = await prisma.user.findFirst({
        where: {
          OR: [{ mobileNumber: mobile }, { phone: mobile }],
          id: { not: parent.id },
        },
      });
      if (mobileExists) return res.status(400).json({ success: false, message: "Mobile number already taken" });
      updateData.mobileNumber = mobile;
      updateData.phone = mobile;
    }

    if (name) updateData.name = name;
    if (password) {
      const salt = await bcrypt.genSalt(10);
      updateData.password = await bcrypt.hash(password, salt);
    }

    if (childrenIds) {
      updateData.children = {
        set: childrenIds.map((id) => ({ id })),
      };
    }

    const updatedParent = await prisma.user.update({
      where: { id: parent.id },
      data: updateData,
      include: { children: { select: { id: true } } },
    });

    res.json({ success: true, data: updatedParent });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete Parent
// @route   DELETE /api/parents/:id
// @access  Private (Principal, Teacher)
const deleteParent = async (req, res) => {
  try {
    const parent = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!parent || parent.role !== "parent") {
      return res.status(404).json({ success: false, message: "Parent not found" });
    }

    await prisma.user.delete({ where: { id: parent.id } });
    res.json({ success: true, message: "Parent deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createParent,
  getParents,
  updateParent,
  deleteParent,
};
