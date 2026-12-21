const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

// ==============================================
// PRINCIPAL METHODS
// ==============================================

exports.createClass = async (req, res) => {
  try {
    const {
      title, category, description, imageUrl, instructorId,
      eligibleStandards, eligibleSections, startDate, endDate,
      daysOfWeek, startTime, endTime, venue, maxStudents,
      registrationDeadline, enrollmentMode, status, skills
    } = req.body;

    const newClass = await prisma.specialClass.create({
      data: {
        title,
        category,
        description,
        imageUrl,
        instructorId,
        eligibleStandards: eligibleStandards || [],
        eligibleSections: eligibleSections || [],
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        daysOfWeek: daysOfWeek || [],
        startTime,
        endTime,
        venue,
        maxStudents: maxStudents !== undefined && maxStudents !== "" ? Number(maxStudents) : null,
        registrationDeadline: registrationDeadline ? new Date(registrationDeadline) : null,
        enrollmentMode: enrollmentMode || "Approval",
        status: status || "Draft",
        skills: skills || [],
        createdBy: req.user.id
      }
    });
    res.status(201).json({ success: true, data: newClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateClass = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const allowed = [
      "title", "category", "description", "imageUrl", "instructorId",
      "eligibleStandards", "eligibleSections", "startDate", "endDate",
      "daysOfWeek", "startTime", "endTime", "venue", "maxStudents",
      "registrationDeadline", "enrollmentMode", "status", "skills"
    ];
    const data = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        if (key === "startDate" || key === "endDate") {
          data[key] = new Date(req.body[key]);
        } else if (key === "registrationDeadline") {
          data[key] = req.body[key] ? new Date(req.body[key]) : null;
        } else if (key === "maxStudents") {
          data[key] = req.body[key] !== "" && req.body[key] !== null ? Number(req.body[key]) : null;
        } else {
          data[key] = req.body[key];
        }
      }
    }

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data
    });
    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.publishClass = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data: { status: "Published", publishedAt: new Date() }
    });

    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.openRegistration = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data: { status: "Registration Open" }
    });

    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.closeRegistration = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data: { status: "Registration Closed" }
    });

    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.startClass = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data: { status: "Active" }
    });

    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.completeClass = async (req, res) => {
  try {
    const existing = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Class not found" });

    const specialClass = await prisma.specialClass.update({
      where: { id: req.params.id },
      data: { status: "Completed", completedAt: new Date() }
    });

    res.json({ success: true, data: specialClass });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getAllClasses = async (req, res) => {
  try {
    const where = {};
    if (req.user.role === "teacher" && !req.user.isTempPrincipal) {
      where.instructorId = req.user.id;
      where.status = { not: "Draft" }; // Teachers shouldn't see drafts they didn't create
    }

    const classes = await prisma.specialClass.findMany({
      where,
      include: {
        instructor: { select: { id: true, name: true, email: true, profilePic: true, designation: true } }
      },
      orderBy: { createdAt: "desc" }
    });

    // Add enrollment counts
    const classesWithCounts = await Promise.all(classes.map(async (c) => {
      const count = await prisma.specialClassEnrollment.count({ where: { specialClassId: c.id, status: "Enrolled" } });
      const pendingCount = await prisma.specialClassEnrollment.count({ where: { specialClassId: c.id, status: "Pending" } });
      return { ...c, instructorId: c.instructor, enrolledCount: count, pendingCount };
    }));

    res.json({ success: true, data: classesWithCounts });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getClassDetails = async (req, res) => {
  try {
    const specialClass = await prisma.specialClass.findUnique({
      where: { id: req.params.id },
      include: {
        instructor: { select: { id: true, name: true, email: true, profilePic: true, designation: true } },
        creator: { select: { id: true, name: true } }
      }
    });

    if (!specialClass) return res.status(404).json({ success: false, message: "Class not found" });

    const enrolledCount = await prisma.specialClassEnrollment.count({
      where: { specialClassId: specialClass.id, status: "Enrolled" }
    });

    res.json({
      success: true,
      data: {
        ...specialClass,
        instructorId: specialClass.instructor,
        createdBy: specialClass.creator,
        enrolledCount
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==============================================
// ENROLLMENT MANAGEMENT (Principal/Instructor)
// ==============================================

exports.getEnrollments = async (req, res) => {
  try {
    const specialClass = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!specialClass) return res.status(404).json({ success: false, message: "Class not found" });

    // Auth check: Must be principal or instructor
    if (req.user.role !== "principal" && !req.user.isTempPrincipal) {
      if (specialClass.instructorId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized to view enrollments for this class" });
      }
    }

    const enrollments = await prisma.specialClassEnrollment.findMany({
      where: { specialClassId: req.params.id },
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } }
      },
      orderBy: { requestedAt: "desc" }
    });

    const studentIds = enrollments.map(e => e.student?.id).filter(Boolean);
    const classes = studentIds.length > 0
      ? await prisma.class.findMany({
          where: { students: { some: { id: { in: studentIds } } } },
          include: { students: { select: { id: true } } }
        })
      : [];

    const enrichedEnrollments = enrollments.map(e => {
      const studentClass = classes.find(c => c.students.some(s => s.id === e.student?.id));
      return {
        ...e,
        studentId: e.student,
        standard: studentClass?.standard,
        section: studentClass?.section
      };
    });

    res.json({ success: true, data: enrichedEnrollments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.approveEnrollment = async (req, res) => {
  try {
    const enrollment = await prisma.specialClassEnrollment.findUnique({
      where: { id: req.params.enrollmentId },
      include: { student: { select: { id: true, name: true } } }
    });
    if (!enrollment) return res.status(404).json({ success: false, message: "Enrollment not found" });

    const specialClass = await prisma.specialClass.findUnique({ where: { id: enrollment.specialClassId } });

    // Auth check
    if (req.user.role !== "principal" && !req.user.isTempPrincipal) {
      if (specialClass.instructorId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    // Capacity check
    if (specialClass.maxStudents) {
      const enrolledCount = await prisma.specialClassEnrollment.count({
        where: { specialClassId: specialClass.id, status: "Enrolled" }
      });
      if (enrolledCount >= specialClass.maxStudents) {
        return res.status(400).json({ success: false, message: "Class is at maximum capacity" });
      }
    }

    const now = new Date();
    const updatedEnrollment = await prisma.specialClassEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: "Enrolled",
        approvedAt: now,
        approvedBy: req.user.id,
        enrolledAt: now
      }
    });

    // Create Initial Progress Record
    await prisma.specialClassProgress.create({
      data: {
        specialClassId: specialClass.id,
        studentId: enrollment.studentId,
        skillsProgress: specialClass.skills.map(skill => ({ skillName: skill, level: "Not Started" }))
      }
    });

    await createNotification({
      recipientId: enrollment.studentId,
      type: "special_class_approved",
      title: "Enrollment Approved",
      message: `Your enrollment in ${specialClass.title} has been approved.`
    });

    res.json({ success: true, data: updatedEnrollment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.rejectEnrollment = async (req, res) => {
  try {
    const enrollment = await prisma.specialClassEnrollment.findUnique({ where: { id: req.params.enrollmentId } });
    if (!enrollment) return res.status(404).json({ success: false, message: "Enrollment not found" });

    const specialClass = await prisma.specialClass.findUnique({ where: { id: enrollment.specialClassId } });
    if (req.user.role !== "principal" && !req.user.isTempPrincipal) {
      if (specialClass.instructorId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    const updatedEnrollment = await prisma.specialClassEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: "Rejected",
        rejectedAt: new Date(),
        rejectedBy: req.user.id
      }
    });

    await createNotification({
      recipientId: enrollment.studentId,
      type: "special_class_rejected",
      title: "Enrollment Rejected",
      message: `Your enrollment request for ${specialClass.title} was rejected.`
    });

    res.json({ success: true, data: updatedEnrollment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==============================================
// STUDENT METHODS
// ==============================================

exports.getAvailableClasses = async (req, res) => {
  try {
    let studentIds = [req.user.id];
    let standards = [];
    let sections = [];

    if (req.user.role === "parent") {
      const parentUser = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      if (parentUser && parentUser.children && parentUser.children.length > 0) {
        studentIds = parentUser.children.map(c => c.id);
        const childrenClasses = await prisma.class.findMany({
          where: { students: { some: { id: { in: studentIds } } } }
        });
        standards = childrenClasses.map(c => c.standard);
        sections = childrenClasses.map(c => c.section);
      }
    } else {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: req.user.id } } }
      });
      if (studentClass) {
        standards.push(studentClass.standard);
        sections.push(studentClass.section);
      }
    }

    const classes = await prisma.specialClass.findMany({
      where: {
        status: { in: ["Published", "Registration Open", "Active", "Registration Closed"] }
      },
      include: {
        instructor: { select: { id: true, name: true, profilePic: true, designation: true } }
      },
      orderBy: { createdAt: "desc" }
    });

    // Filter by standard/section logic
    const availableClasses = classes.filter(c => {
      if (c.eligibleStandards.length > 0 && !c.eligibleStandards.includes("All Students")) {
        const hasMatchingStandard = standards.some(std => c.eligibleStandards.includes(std));
        if (!hasMatchingStandard) return false;
      }
      if (c.eligibleSections.length > 0) {
        const hasMatchingSection = sections.some(sec => c.eligibleSections.includes(sec));
        if (!hasMatchingSection) return false;
      }
      return true;
    });

    // Get user's or children's existing enrollments
    const enrollments = await prisma.specialClassEnrollment.findMany({
      where: { studentId: { in: studentIds } }
    });

    // Attach enrollment status and capacity
    const enrichedClasses = await Promise.all(availableClasses.map(async (c) => {
      const myEnrollment = enrollments.find(e => e.specialClassId === c.id);
      const enrolledCount = await prisma.specialClassEnrollment.count({
        where: { specialClassId: c.id, status: "Enrolled" }
      });

      return {
        ...c,
        instructorId: c.instructor,
        myStatus: myEnrollment ? myEnrollment.status : null,
        myEnrollmentId: myEnrollment ? myEnrollment.id : null,
        enrolledCount
      };
    }));

    res.json({ success: true, data: enrichedClasses });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.submitInterest = async (req, res) => {
  try {
    const specialClass = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!specialClass) return res.status(404).json({ success: false, message: "Class not found" });

    if (specialClass.status !== "Registration Open") {
      return res.status(400).json({ success: false, message: "Registration is not open for this class" });
    }

    if (specialClass.registrationDeadline && new Date() > new Date(specialClass.registrationDeadline)) {
      return res.status(400).json({ success: false, message: "Registration deadline has passed" });
    }

    let targetStudentId = req.user.id;
    if (req.user.role === "parent") {
      const parentUser = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      if (parentUser && parentUser.children && parentUser.children.length > 0) {
        targetStudentId = parentUser.children[0].id;
      } else {
        return res.status(400).json({ success: false, message: "No linked children found" });
      }
    }

    const existingEnrollment = await prisma.specialClassEnrollment.findUnique({
      where: { specialClassId_studentId: { specialClassId: specialClass.id, studentId: targetStudentId } }
    });
    if (existingEnrollment) {
      return res.status(400).json({ success: false, message: "You have already submitted an interest or are enrolled" });
    }

    const enrolledCount = await prisma.specialClassEnrollment.count({
      where: { specialClassId: specialClass.id, status: "Enrolled" }
    });
    const isFull = specialClass.maxStudents && enrolledCount >= specialClass.maxStudents;

    let initialStatus = "Interested";
    if (specialClass.enrollmentMode === "Approval") {
      initialStatus = "Pending";
    } else if (specialClass.enrollmentMode === "Direct") {
      initialStatus = isFull ? "Waitlisted" : "Enrolled";
    }

    let waitlistPosition = null;
    if (initialStatus === "Waitlisted") {
      const waitlistedCount = await prisma.specialClassEnrollment.count({
        where: { specialClassId: specialClass.id, status: "Waitlisted" }
      });
      waitlistPosition = waitlistedCount + 1;
    }

    const enrollment = await prisma.specialClassEnrollment.create({
      data: {
        specialClassId: specialClass.id,
        studentId: targetStudentId,
        status: initialStatus,
        enrolledAt: initialStatus === "Enrolled" ? new Date() : null,
        waitlistPosition
      }
    });

    if (initialStatus === "Enrolled") {
      await prisma.specialClassProgress.create({
        data: {
          specialClassId: specialClass.id,
          studentId: targetStudentId,
          skillsProgress: specialClass.skills.map(skill => ({ skillName: skill, level: "Not Started" }))
        }
      });
    }

    res.status(201).json({ success: true, data: enrollment, message: `Successfully ${initialStatus.toLowerCase()}` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getMyClasses = async (req, res) => {
  try {
    let studentIds = [req.user.id];

    if (req.user.role === "parent") {
      const parentUser = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      if (parentUser && parentUser.children && parentUser.children.length > 0) {
        studentIds = parentUser.children.map(c => c.id);
      } else {
        studentIds = []; // No children linked
      }
    }

    const enrollments = studentIds.length > 0
      ? await prisma.specialClassEnrollment.findMany({
          where: {
            studentId: { in: studentIds },
            status: { in: ["Enrolled", "Completed"] }
          },
          include: {
            student: { select: { id: true, name: true, studentId: true } },
            specialClass: {
              include: {
                instructor: { select: { id: true, name: true } }
              }
            }
          }
        })
      : [];

    const enriched = await Promise.all(enrollments.map(async (e) => {
      const sc = {
        ...e.specialClass,
        instructorId: e.specialClass.instructor
      };

      // Get attendance stats
      const totalSessions = await prisma.specialClassAttendance.findMany({
        where: { specialClassId: sc.id },
        distinct: ["date"],
        select: { date: true }
      });
      const presentSessions = await prisma.specialClassAttendance.count({
        where: { specialClassId: sc.id, studentId: e.studentId, status: "Present" }
      });

      const attendancePercent = totalSessions.length > 0 ? Math.round((presentSessions / totalSessions.length) * 100) : 100;

      // Get progress
      const progress = await prisma.specialClassProgress.findUnique({
        where: { specialClassId_studentId: { specialClassId: sc.id, studentId: e.studentId } }
      });

      return {
        ...e,
        studentId: e.student,
        specialClassId: sc,
        specialClass: sc,
        studentName: e.student?.name, // Add student name for parent view differentiation
        attendance: {
          present: presentSessions,
          total: totalSessions.length,
          percentage: attendancePercent
        },
        progress: progress || null
      };
    }));

    res.json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ==============================================
// ATTENDANCE & PROGRESS (Teacher/Principal)
// ==============================================

exports.getAttendance = async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ success: false, message: "Date is required (YYYY-MM-DD)" });

    const attendance = await prisma.specialClassAttendance.findMany({
      where: { specialClassId: req.params.id, date }
    });
    res.json({ success: true, data: attendance });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.markAttendance = async (req, res) => {
  try {
    const { date, records } = req.body; // records: [{ studentId, status }]
    if (!date || !records || !Array.isArray(records)) {
      return res.status(400).json({ success: false, message: "Invalid payload" });
    }

    const specialClass = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (!specialClass) return res.status(404).json({ success: false, message: "Class not found" });

    // Validate Auth
    if (req.user.role !== "principal" && !req.user.isTempPrincipal) {
      if (specialClass.instructorId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    await prisma.$transaction(
      records.map(record =>
        prisma.specialClassAttendance.upsert({
          where: {
            specialClassId_studentId_date: {
              specialClassId: specialClass.id,
              studentId: record.studentId,
              date
            }
          },
          update: {
            status: record.status,
            markedBy: req.user.id
          },
          create: {
            specialClassId: specialClass.id,
            studentId: record.studentId,
            date,
            status: record.status,
            markedBy: req.user.id
          }
        })
      )
    );

    res.json({ success: true, message: "Attendance saved successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAllProgress = async (req, res) => {
  try {
    const progress = await prisma.specialClassProgress.findMany({
      where: { specialClassId: req.params.id },
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } }
      }
    });
    const formatted = progress.map(p => ({ ...p, studentId: p.student }));
    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateProgress = async (req, res) => {
  try {
    const { skillsProgress, feedback } = req.body;

    const progress = await prisma.specialClassProgress.findUnique({
      where: { specialClassId_studentId: { specialClassId: req.params.id, studentId: req.params.studentId } }
    });
    if (!progress) return res.status(404).json({ success: false, message: "Progress record not found" });

    const specialClass = await prisma.specialClass.findUnique({ where: { id: req.params.id } });
    if (req.user.role !== "principal" && !req.user.isTempPrincipal) {
      if (specialClass.instructorId !== req.user.id) {
        return res.status(403).json({ success: false, message: "Unauthorized" });
      }
    }

    const updated = await prisma.specialClassProgress.update({
      where: { id: progress.id },
      data: {
        skillsProgress,
        feedback,
        updatedBy: req.user.id
      }
    });

    res.json({ success: true, message: "Progress updated successfully", data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAnalytics = async (req, res) => {
  try {
    const [
      totalClasses,
      activeClasses,
      publishedClasses,
      completedClasses,
      totalEnrollments,
      pendingRequests
    ] = await Promise.all([
      prisma.specialClass.count(),
      prisma.specialClass.count({ where: { status: "Active" } }),
      prisma.specialClass.count({ where: { status: "Published" } }),
      prisma.specialClass.count({ where: { status: "Completed" } }),
      prisma.specialClassEnrollment.count({ where: { status: "Enrolled" } }),
      prisma.specialClassEnrollment.count({ where: { status: "Pending" } })
    ]);

    res.json({
      success: true,
      data: {
        totalClasses,
        activeClasses,
        publishedClasses,
        completedClasses,
        totalEnrollments,
        pendingRequests
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
