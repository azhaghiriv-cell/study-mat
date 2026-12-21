const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");

const stripPassword = (user) => {
  if (!user) return user;
  const { password, ...rest } = user;
  return rest;
};

// @desc    Get all pending teachers
// @route   GET /api/users/pending-teachers
// @access  Private (Principal)
const getPendingTeachers = async (req, res) => {
  try {
    const teachers = await prisma.user.findMany({
      where: { role: "teacher", status: "pending" },
    });
    res.json({ success: true, data: teachers.map(stripPassword) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Approve a teacher
// @route   PATCH /api/users/:id/approve
// @access  Private (Principal)
const approveTeacher = async (req, res) => {
  try {
    const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "User not found" });

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { status: "active" },
    });

    const { createNotification } = require("../services/notificationService");
    await createNotification({
      recipientId: user.id,
      senderId: req.user.id,
      type: "account_approved",
      title: "Account Approved",
      message: "Your teacher account has been approved by the Principal.",
    });

    res.json({ success: true, message: "Teacher approved", data: user });
  } catch (error) {
    console.error("Error in approveTeacher:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reject a teacher
// @route   PATCH /api/users/:id/reject
// @access  Private (Principal)
const rejectTeacher = async (req, res) => {
  try {
    const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "User not found" });

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { status: "blocked" },
    });

    res.json({ success: true, message: "Teacher rejected", data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all active teachers
// @route   GET /api/users/active-teachers
// @access  Private (Principal)
const getActiveTeachers = async (req, res) => {
  try {
    const teachers = await prisma.user.findMany({
      where: { role: "teacher", status: "active" },
    });
    res.json({ success: true, data: teachers.map(stripPassword) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update user profile
// @route   PUT /api/users/profile
// @access  Private
const updateProfile = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    // Protect administrative & identity fields
    const protectedFields = ["role", "studentId", "grNumber", "status", "schoolId", "idCardStatus", "createdBy", "createdByRole"];
    for (const field of protectedFields) {
      if (req.body[field] !== undefined && String(req.body[field]) !== String(user[field])) {
        return res.status(403).json({ success: false, message: `Field '${field}' cannot be modified through profile update.` });
      }
    }

    const updateData = {};

    if (req.body.name) updateData.name = req.body.name;
    if (req.body.email && req.body.email !== user.email) {
      const existingUser = await prisma.user.findFirst({
        where: { email: req.body.email, id: { not: user.id } },
      });
      if (existingUser) {
        return res.status(400).json({ success: false, message: "Email is already in use by another account." });
      }
      updateData.email = req.body.email;
    }
    if (req.body.phone !== undefined) updateData.phone = req.body.phone;
    if (req.body.address !== undefined) updateData.address = req.body.address;

    // Date of Birth validation & update
    if (req.body.dateOfBirth !== undefined) {
      if (req.body.dateOfBirth === "" || req.body.dateOfBirth === null) {
        updateData.dateOfBirth = null;
      } else {
        const dob = new Date(req.body.dateOfBirth);
        if (isNaN(dob.getTime())) {
          return res.status(400).json({ success: false, message: "Invalid Date of Birth" });
        }
        if (dob > new Date()) {
          return res.status(400).json({ success: false, message: "Date of Birth cannot be in the future" });
        }
        updateData.dateOfBirth = dob;
      }
    }

    // Blood Group validation & update
    if (req.body.bloodGroup !== undefined) {
      const allowedBloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "Unknown / Not specified"];
      if (req.body.bloodGroup && !allowedBloodGroups.includes(req.body.bloodGroup)) {
        return res.status(400).json({ success: false, message: "Invalid Blood Group selection" });
      }
      updateData.bloodGroup = req.body.bloodGroup || "Unknown / Not specified";
    }

    // Password update
    if (req.body.password) {
      const salt = await bcrypt.genSalt(10);
      updateData.password = await bcrypt.hash(req.body.password, salt);
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: updateData,
    });

    res.json({
      success: true,
      message: "Profile updated successfully",
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone,
        address: updatedUser.address,
        role: updatedUser.role,
        status: updatedUser.status,
        profilePic: updatedUser.profilePic,
        dateOfBirth: updatedUser.dateOfBirth,
        bloodGroup: updatedUser.bloodGroup,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all students
// @route   GET /api/users/students
// @access  Private
const getStudents = async (req, res) => {
  try {
    let where = { role: "student" };
    if (req.user && req.user.role === "teacher") {
      const teacherClasses = await prisma.class.findMany({
        where: { teacherId: req.user.id },
        select: { students: { select: { id: true } } },
      });
      const studentIds = teacherClasses.flatMap((c) => c.students.map((s) => s.id));
      where = { role: "student", id: { in: studentIds } };
    }
    const students = await prisma.user.findMany({ where });
    res.json({ success: true, data: students.map(stripPassword) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Upload profile picture
// @route   POST /api/users/profile/upload
// @access  Private
const uploadProfilePic = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file provided" });
    }
    await prisma.user.update({
      where: { id: req.user.id },
      data: { profilePic: req.file.path }, // Cloudinary URL
    });
    res.json({ success: true, url: req.file.path });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Delete profile picture
// @route   DELETE /api/users/profile/upload
// @access  Private
const deleteProfilePic = async (req, res) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { profilePic: "" },
    });
    res.json({ success: true, message: "Profile picture removed" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Teacher resets student password
// @route   POST /api/users/students/:id/reset-password
// @access  Private (Teacher)
const resetStudentPassword = async (req, res) => {
  try {
    const studentId = req.params.id;

    // Verify teacher is actually assigned to the student's class
    const studentClass = await prisma.class.findFirst({
      where: {
        students: { some: { id: studentId } },
      },
    });
    if (!studentClass) {
      return res.status(404).json({ success: false, message: "Student is not enrolled in any class." });
    }

    let isStudentInTeacherClass = false;
    if (studentClass.teacherId && studentClass.teacherId === req.user.id) {
      isStudentInTeacherClass = true;
    } else {
      const assignments = await prisma.teacherAssignment.findMany({
        where: { teacherId: req.user.id },
        include: {
          standard: { select: { name: true } },
          section: { select: { name: true } },
        },
      });

      isStudentInTeacherClass = assignments.some(
        (a) =>
          a.standard?.name === studentClass.standard &&
          a.section?.name === studentClass.section
      );
    }

    if (!isStudentInTeacherClass) {
      return res.status(403).json({ success: false, message: "You are not authorized to reset this student's password." });
    }

    const student = await prisma.user.findUnique({ where: { id: studentId } });
    if (!student || student.role !== "student") {
      return res.status(404).json({ success: false, message: "Student not found." });
    }

    // Generate secure temp password
    const generateSecureTempPassword = require("../utils/generatePassword");
    const tempPassword = generateSecureTempPassword();

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(tempPassword, salt);

    // Update student
    await prisma.user.update({
      where: { id: student.id },
      data: {
        password: hashedPassword,
        mustChangePassword: true,
        sessionVersion: (student.sessionVersion || 1) + 1,
      },
    });

    // Log security event
    await prisma.securityEvent.create({
      data: {
        actorId: req.user.id,
        targetId: student.id,
        eventType: "password_reset",
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      },
    });

    res.json({
      success: true,
      message: "Password reset successfully.",
      tempPassword,
    });
  } catch (error) {
    console.error("Error in resetStudentPassword:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Save FCM Token
// @route   POST /api/users/fcm-token
// @access  Private
const saveFCMToken = async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ success: false, message: "Token is required" });

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const currentTokens = user.fcmTokens || [];
    if (!currentTokens.includes(token)) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          fcmTokens: [...currentTokens, token],
        },
      });
    }

    res.json({ success: true, message: "Token saved successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Test Push Notification
// @route   POST /api/users/test-notification
// @access  Private
const testNotification = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user || !user.fcmTokens || user.fcmTokens.length === 0) {
      return res.status(400).json({ success: false, message: "No FCM tokens found for user. Please allow notifications first." });
    }

    const admin = require("../config/firebaseInit");

    const payload = {
      notification: {
        title: "Test Notification 🚀",
        body: "Hello! Web Push Notifications are working perfectly!",
      },
    };

    const response = await admin.messaging().sendToDevice(user.fcmTokens, payload);

    res.json({
      success: true,
      message: "Test notification sent!",
      response: response,
    });
  } catch (error) {
    console.error("FCM Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getPendingTeachers,
  approveTeacher,
  rejectTeacher,
  getActiveTeachers,
  updateProfile,
  getStudents,
  uploadProfilePic,
  deleteProfilePic,
  resetStudentPassword,
  saveFCMToken,
  testNotification,
};
