const { prisma } = require("../config/prisma");
const crypto = require("crypto");

const generateVerificationId = () => crypto.randomBytes(8).toString("hex");

const getIDCardData = async (user) => {
  if (!user.verificationId) {
    const newVerificationId = generateVerificationId();
    user = await prisma.user.update({
      where: { id: user.id },
      data: { verificationId: newVerificationId },
    });
  }

  const settings = await prisma.settings.findFirst();
  const schoolName = settings?.schoolName || "StudyMate School";

  let parentName = user.contactDetails?.parentName;
  let parentPhone = user.contactDetails?.parentPhone;
  let address = user.address || user.contactDetails?.address;

  if (user.role === "student" && (!parentName || !parentPhone)) {
    const parent = await prisma.user.findFirst({
      where: {
        children: { some: { id: user.id } },
        role: { in: ["parent", "parents"] },
      },
    });
    if (parent) {
      if (!parentName) parentName = parent.name;
      if (!parentPhone) parentPhone = parent.phone;
      if (!address && parent.address) address = parent.address;
    }
  }

  const baseData = {
    _id: user.id,
    id: user.id,
    name: user.name,
    role: user.role,
    email: user.email,
    profilePic: user.profilePic,
    schoolName,
    idCardStatus: user.idCardStatus || "active",
    verificationId: user.verificationId,
    dateOfBirth: user.dateOfBirth,
    bloodGroup: user.bloodGroup && user.bloodGroup !== "Unknown / Not specified" ? user.bloodGroup : undefined,
    phone: user.phone,
    address,
    parentName,
    parentPhone,
  };

  if (user.role === "student") {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: user.id } } },
    });
    const activeYear = await prisma.academicYear.findFirst({ where: { status: "active" } });

    return {
      ...baseData,
      studentId: user.studentId,
      grNumber: user.grNumber,
      className: studentClass ? `${studentClass.standard} - ${studentClass.section}` : "N/A",
      academicYear: activeYear ? activeYear.name : "N/A",
    };
  }

  if (user.role === "teacher") {
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId: user.id },
      include: { standard: true, section: true },
    });

    const classes = new Set();
    assignments.forEach((a) => {
      if (a.standard?.name && a.section?.name) {
        classes.add(`${a.standard.name} - ${a.section.name}`);
      }
    });

    return {
      ...baseData,
      employeeId: user.employeeId,
      designation: user.designation || "Teacher",
      joiningDate: user.joiningDate,
      assignedClasses: classes.size > 0 ? Array.from(classes).join(", ") : "N/A",
    };
  }

  if (user.role === "principal") {
    return {
      ...baseData,
      employeeId: user.employeeId,
      designation: user.designation || "Principal",
      joiningDate: user.joiningDate,
    };
  }

  return baseData;
};

// @desc    Get ID Card School Name
// @route   GET /api/id-card/school-name
// @access  Public
const getSchoolName = async (req, res) => {
  try {
    const settings = await prisma.settings.findFirst();
    res.json({
      success: true,
      schoolName: settings?.schoolName || "StudyMate School",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update ID Card School Name
// @route   PUT /api/id-card/school-name
// @access  Private (Principal)
const updateSchoolName = async (req, res) => {
  try {
    const { schoolName } = req.body;
    if (!schoolName || typeof schoolName !== "string" || !schoolName.trim()) {
      return res.status(400).json({ success: false, message: "School name cannot be empty." });
    }

    let settings = await prisma.settings.findFirst();
    if (!settings) {
      settings = await prisma.settings.create({
        data: {
          schoolName: schoolName.trim(),
          updatedBy: req.user.id,
        },
      });
    } else {
      settings = await prisma.settings.update({
        where: { id: settings.id },
        data: {
          schoolName: schoolName.trim(),
          updatedBy: req.user.id,
        },
      });
    }

    res.json({
      success: true,
      message: "ID Card School Name updated successfully",
      schoolName: settings.schoolName,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get my ID card
// @route   GET /api/id-card/mine
// @access  Private
const getMyIDCard = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const cardData = await getIDCardData(user);
    res.json({ success: true, data: cardData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get user ID card by ID
// @route   GET /api/id-card/:id
// @access  Private (Principal)
const getUserIDCard = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const cardData = await getIDCardData(user);
    res.json({ success: true, data: cardData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update ID card profile fields
// @route   PUT /api/id-card/:id
// @access  Private (Principal)
const updateIDCard = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const {
      employeeId,
      designation,
      joiningDate,
      idCardStatus,
      studentId,
      grNumber,
      name,
      dateOfBirth,
      bloodGroup,
      parentName,
      parentPhone,
      address,
      phone,
    } = req.body;

    const updateData = {
      verificationId: generateVerificationId(),
    };

    if (name) updateData.name = name;
    if (idCardStatus) updateData.idCardStatus = idCardStatus;
    if (dateOfBirth !== undefined) updateData.dateOfBirth = dateOfBirth ? new Date(dateOfBirth) : null;
    if (bloodGroup !== undefined) updateData.bloodGroup = bloodGroup;
    if (phone !== undefined) updateData.phone = phone;
    if (address !== undefined) updateData.address = address;

    if (parentName !== undefined || parentPhone !== undefined || address !== undefined) {
      const existingContact = (user.contactDetails && typeof user.contactDetails === "object") ? { ...user.contactDetails } : {};
      if (parentName !== undefined) existingContact.parentName = parentName;
      if (parentPhone !== undefined) existingContact.parentPhone = parentPhone;
      if (address !== undefined) existingContact.address = address;
      updateData.contactDetails = existingContact;
    }

    if (user.role === "teacher" || user.role === "principal") {
      if (employeeId !== undefined) updateData.employeeId = employeeId;
      if (designation !== undefined) updateData.designation = designation;
      if (joiningDate !== undefined) updateData.joiningDate = joiningDate ? new Date(joiningDate) : null;
    } else if (user.role === "student") {
      if (studentId !== undefined) updateData.studentId = studentId;
      if (grNumber !== undefined) updateData.grNumber = grNumber;
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: updateData,
    });

    const cardData = await getIDCardData(updatedUser);
    res.json({ success: true, message: "ID Card updated successfully", data: cardData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Verify ID card via QR Code
// @route   GET /api/id-card/verify/:verificationId
// @access  Public
const verifyIDCard = async (req, res) => {
  try {
    const { verificationId } = req.params;
    const user = await prisma.user.findUnique({ where: { verificationId } });

    if (!user) {
      return res.status(404).json({ success: false, message: "Invalid ID Card" });
    }

    if (user.idCardStatus === "revoked") {
      return res.status(403).json({ success: false, message: "ID Card has been revoked" });
    }

    const settings = await prisma.settings.findFirst();
    const schoolName = settings?.schoolName || "StudyMate School";

    const publicData = {
      name: user.name,
      role: user.role,
      schoolName,
      profilePic: user.profilePic,
      status: user.idCardStatus,
      verificationId: user.verificationId,
    };

    if (user.role === "student") {
      publicData.studentId = user.studentId;
    } else {
      publicData.employeeId = user.employeeId;
      publicData.designation = user.designation;
    }

    res.json({ success: true, data: publicData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all users for ID Card management
// @route   GET /api/id-card/users
// @access  Private (Principal)
const getAllUsersForIDCard = async (req, res) => {
  try {
    const { role, search } = req.query;
    const where = {};

    if (role && role !== "all") {
      where.role = role;
    } else {
      where.role = { in: ["student", "teacher", "principal"] };
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { studentId: { contains: search, mode: "insensitive" } },
        { employeeId: { contains: search, mode: "insensitive" } },
        { grNumber: { contains: search, mode: "insensitive" } },
      ];
    }

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        role: true,
        studentId: true,
        employeeId: true,
        profilePic: true,
        idCardStatus: true,
        grNumber: true,
        designation: true,
      },
    });
    res.json({ success: true, data: users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getMyIDCard,
  getUserIDCard,
  updateIDCard,
  verifyIDCard,
  getAllUsersForIDCard,
  getSchoolName,
  updateSchoolName,
};
