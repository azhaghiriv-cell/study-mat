const { prisma } = require("../config/prisma");
const { createNotification } = require("../services/notificationService");

const formatTest = (t) => {
  if (!t) return t;
  const { class: cls, subject, teacher, ...rest } = t;
  return {
    ...rest,
    ...(cls !== undefined ? { classId: cls } : {}),
    ...(subject !== undefined ? { subjectId: subject } : {}),
    ...(teacher !== undefined ? { teacherId: teacher } : {}),
  };
};

const formatTestSubmission = (sub) => {
  if (!sub) return sub;
  const { student, test, ...rest } = sub;
  return {
    ...rest,
    ...(student !== undefined ? { studentId: student } : {}),
    ...(test !== undefined ? { testId: formatTest(test) } : {}),
  };
};

// @desc    Create new test
// @route   POST /api/tests
// @access  Private (Teacher)
const createTest = async (req, res) => {
  try {
    const { title, description, classId, subjectId, testDate, durationMinutes, maxMarks, status } = req.body;
    const teacherId = req.user.id;

    const classData = await prisma.class.findUnique({
      where: { id: classId },
      include: { students: { select: { id: true } } },
    });
    if (!classData || classData.teacherId !== teacherId) {
      return res.status(403).json({ success: false, message: "Class not found or unauthorized" });
    }

    const test = await prisma.test.create({
      data: {
        title,
        description: description || null,
        classId,
        subjectId,
        teacherId,
        testDate: new Date(testDate),
        durationMinutes: durationMinutes !== undefined && durationMinutes !== null && durationMinutes !== "" ? Number(durationMinutes) : null,
        maxMarks: maxMarks !== undefined && maxMarks !== null && maxMarks !== "" ? Number(maxMarks) : null,
        status: status || "draft",
        publishedAt: status === "published" ? new Date() : null,
      },
    });

    res.status(201).json({ success: true, message: "Test created", data: test });

    if (status === "published") {
      classData.students.forEach((student) => {
        createNotification({
          recipientId: student.id,
          senderId: teacherId,
          type: "test_assigned",
          title: "New Test Assigned",
          message: `${title} has been scheduled for ${classData.className} on ${new Date(testDate).toLocaleDateString()}`,
          relatedId: test.id,
          relatedModel: "Test",
        });
      });

      createNotification({
        recipientId: teacherId,
        senderId: teacherId,
        type: "test_created",
        title: "Test Published",
        message: `You successfully published test '${title}' for ${classData.className}.`,
        relatedId: test.id,
        relatedModel: "Test",
      });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get teacher's tests
// @route   GET /api/tests/teacher
// @access  Private (Teacher)
const getTeacherTests = async (req, res) => {
  try {
    const tests = await prisma.test.findMany({
      where: { teacherId: req.user.id },
      include: {
        class: { select: { id: true, className: true } },
        subject: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({ success: true, data: tests.map(formatTest) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's tests
// @route   GET /api/tests/student
// @access  Private (Student)
const getStudentTests = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) return res.json({ success: true, data: [] });

    const tests = await prisma.test.findMany({
      where: { classId: studentClass.id, status: "published" },
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { testDate: "asc" },
    });

    // Fetch submissions to attach status
    const submissions = await prisma.testSubmission.findMany({
      where: { studentId: req.user.id },
    });
    const formatted = tests.map((t) => {
      const sub = submissions.find((s) => s.testId === t.id);
      return {
        ...formatTest(t),
        submissionStatus: sub ? sub.status : null,
      };
    });

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get test by ID
// @route   GET /api/tests/:id
// @access  Private
const getTestById = async (req, res) => {
  try {
    const test = await prisma.test.findUnique({
      where: { id: req.params.id },
      include: {
        class: { select: { id: true, className: true, students: { select: { id: true } } } },
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
    });

    if (!test) return res.status(404).json({ success: false, message: "Test not found" });

    res.json({ success: true, data: formatTest(test) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit completion request (Student)
// @route   POST /api/tests/:id/submit
// @access  Private (Student)
const submitTest = async (req, res) => {
  try {
    const { id } = req.params;
    const studentId = req.user.id;

    const test = await prisma.test.findUnique({ where: { id } });
    if (!test || test.status !== "published") {
      return res.status(404).json({ success: false, message: "Test not found" });
    }

    let submission = await prisma.testSubmission.findFirst({
      where: { testId: id, studentId },
    });
    if (submission) {
      if (submission.status === "submitted" || submission.status === "graded") {
        return res.status(400).json({ success: false, message: "Already submitted" });
      }
      submission = await prisma.testSubmission.update({
        where: { id: submission.id },
        data: {
          status: "submitted",
          submittedAt: new Date(),
        },
      });
    } else {
      submission = await prisma.testSubmission.create({
        data: {
          testId: id,
          studentId,
          classId: test.classId,
          submittedAt: new Date(),
          status: "submitted",
        },
      });
    }

    res.status(201).json({ success: true, message: "Completion request sent", data: submission });

    createNotification({
      recipientId: test.teacherId,
      senderId: studentId,
      type: "test_submission",
      title: "Student Ready for Test",
      message: `A student is ready for ${test.title}`,
      relatedId: submission.id,
      relatedModel: "TestSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all test approvals for a teacher
// @route   GET /api/tests/submissions/approvals
// @access  Private (Teacher)
const getTeacherApprovals = async (req, res) => {
  try {
    const submissions = await prisma.testSubmission.findMany({
      where: { test: { teacherId: req.user.id } },
      include: {
        student: { select: { id: true, name: true } },
        test: {
          include: {
            class: { select: { id: true, className: true } },
            subject: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { submittedAt: "desc" },
    });

    res.json({ success: true, data: submissions.map(formatTestSubmission) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Grade submission
// @route   PATCH /api/tests/submissions/:id/review
// @access  Private (Teacher)
const reviewSubmission = async (req, res) => {
  try {
    const { marks, feedback } = req.body;
    const { id } = req.params;

    const submission = await prisma.testSubmission.findUnique({
      where: { id },
      include: { test: true },
    });
    if (!submission || submission.test.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    await prisma.testSubmission.update({
      where: { id },
      data: {
        status: "graded",
        marks: marks !== undefined && marks !== null && marks !== "" ? Number(marks) : submission.marks,
        feedback: feedback || "",
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
      },
    });

    res.json({ success: true, message: "Test graded successfully" });

    createNotification({
      recipientId: submission.studentId,
      senderId: req.user.id,
      type: "test_graded",
      title: "Test Graded",
      message: `Your test '${submission.test.title}' has been graded. Marks: ${marks}`,
      relatedId: submission.id,
      relatedModel: "TestSubmission",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get student's test history
// @route   GET /api/tests/student/history
// @access  Private (Student)
const getStudentHistory = async (req, res) => {
  try {
    const submissions = await prisma.testSubmission.findMany({
      where: { studentId: req.user.id },
    });
    res.json({ success: true, data: submissions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update test
// @route   PUT /api/tests/:id
// @access  Private (Teacher)
const updateTest = async (req, res) => {
  try {
    const { id } = req.params;
    const test = await prisma.test.findUnique({ where: { id } });

    if (!test || test.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Unauthorized or test not found" });
    }

    const { title, description, classId, subjectId, testDate, durationMinutes, maxMarks, status } = req.body;

    const updateData = {
      title: title || test.title,
      description: description !== undefined ? description : test.description,
      classId: classId || test.classId,
      subjectId: subjectId || test.subjectId,
      testDate: testDate ? new Date(testDate) : test.testDate,
      durationMinutes: durationMinutes !== undefined && durationMinutes !== null && durationMinutes !== "" ? Number(durationMinutes) : test.durationMinutes,
      maxMarks: maxMarks !== undefined && maxMarks !== null && maxMarks !== "" ? Number(maxMarks) : test.maxMarks,
      status: status || test.status,
    };

    if (status === "published" && !test.publishedAt) {
      updateData.publishedAt = new Date();
    }

    const updatedTest = await prisma.test.update({
      where: { id },
      data: updateData,
    });

    if (status === "published" && !test.publishedAt) {
      const classData = await prisma.class.findUnique({
        where: { id: updatedTest.classId },
        include: { students: { select: { id: true } } },
      });
      if (classData) {
        classData.students.forEach((student) => {
          createNotification({
            recipientId: student.id,
            senderId: req.user.id,
            type: "test_assigned",
            title: "New Test Assigned",
            message: `${updatedTest.title} has been scheduled for ${classData.className} on ${new Date(updatedTest.testDate).toLocaleDateString()}`,
            relatedId: updatedTest.id,
            relatedModel: "Test",
          });
        });

        createNotification({
          recipientId: req.user.id,
          senderId: req.user.id,
          type: "test_created",
          title: "Test Published",
          message: `You successfully published test '${updatedTest.title}' for ${classData.className}.`,
          relatedId: updatedTest.id,
          relatedModel: "Test",
        });
      }
    }

    res.json({ success: true, message: "Test updated successfully", data: updatedTest });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete test
// @route   DELETE /api/tests/:id
// @access  Private (Teacher)
const deleteTest = async (req, res) => {
  try {
    const { id } = req.params;
    const test = await prisma.test.findUnique({ where: { id } });

    if (!test || test.teacherId !== req.user.id) {
      return res.status(403).json({ success: false, message: "Unauthorized or test not found" });
    }

    await prisma.test.delete({ where: { id } });

    res.json({ success: true, message: "Test deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createTest,
  getTeacherTests,
  getStudentTests,
  getTestById,
  submitTest,
  getTeacherApprovals,
  reviewSubmission,
  getStudentHistory,
  updateTest,
  deleteTest
};
