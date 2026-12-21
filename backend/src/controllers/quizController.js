const crypto = require("crypto");
const { prisma } = require("../config/prisma");

const formatQuiz = (q) => {
  if (!q) return q;
  const { standard, section, creator, ...rest } = q;
  return {
    ...rest,
    ...(standard !== undefined ? { standardId: standard } : {}),
    ...(section !== undefined ? { sectionId: section } : {}),
    ...(creator !== undefined ? { createdBy: creator } : {}),
  };
};

// Helper to scramble a word for Word Scramble activity
const scrambleWord = (word) => {
  if (!word) return "";
  const arr = word.toUpperCase().split("");
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  const scrambled = arr.join(" ");
  // Avoid returning identical string if word length > 2
  if (scrambled.replace(/ /g, "") === word.toUpperCase() && word.length > 2) {
    return scrambleWord(word);
  }
  return scrambled;
};

// Helper to check if an activity start date is on a future day
// If the start date falls on today's calendar date or earlier, it is considered ACTIVE today.
const isActivityComingSoon = (startDate, now = new Date()) => {
  if (!startDate) return false;
  const start = new Date(startDate);
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const todayDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return startDay > todayDay;
};

// @desc    Get teacher's assigned standards, sections, and subjects for activity creation
// @route   GET /api/fun-activities/teacher-assignments
// @access  Private (Teacher)
exports.getTeacherAssignments = async (req, res) => {
  try {
    const teacherId = req.user.id;

    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
    });

    const standardsMap = {};

    assignments.forEach((asg) => {
      if (!asg.standard || !asg.section) return;

      const stdId = asg.standard.id;
      const stdName = asg.standard.name;
      const secId = asg.section.id;
      const secName = asg.section.name;
      const subject = asg.subject;

      if (!standardsMap[stdId]) {
        standardsMap[stdId] = {
          standardId: stdId,
          standardName: stdName,
          sectionsMap: {},
        };
      }

      if (!standardsMap[stdId].sectionsMap[secId]) {
        standardsMap[stdId].sectionsMap[secId] = {
          sectionId: secId,
          sectionName: secName,
          subjects: new Set(),
        };
      }

      if (subject) {
        standardsMap[stdId].sectionsMap[secId].subjects.add(subject);
      }
    });

    const formattedAssignments = Object.values(standardsMap).map((std) => ({
      standardId: std.standardId,
      standardName: std.standardName,
      sections: Object.values(std.sectionsMap).map((sec) => ({
        sectionId: sec.sectionId,
        sectionName: sec.sectionName,
        subjects: Array.from(sec.subjects),
      })),
    }));

    res.json({ success: true, data: formattedAssignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Create a new Activity (Quiz, Maths, Word Scramble, Image, Puzzle, True/False, Fill Blank, Match Pair)
// @route   POST /api/fun-activities/quizzes
// @access  Private (Teacher)
exports.createQuiz = async (req, res) => {
  try {
    const {
      activityType = "quiz",
      title,
      description,
      standardId,
      sectionId,
      subject,
      startDate,
      endDate,
      timeLimit,
      questions,
    } = req.body;

    const teacherId = req.user.id;

    const validTypes = [
      "quiz",
      "maths_challenge",
      "word_scramble",
      "image_challenge",
      "puzzle",
      "true_false",
      "fill_blank",
      "match_pair",
    ];

    const type = validTypes.includes(activityType) ? activityType : "quiz";

    if (!title || !standardId || !sectionId || !subject || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields (title, standard, section, subject, start date, end date).",
      });
    }

    if (!questions || !Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Activity must have at least one question or item.",
      });
    }

    // STRICT BACKEND AUTHORIZATION: Verify teacher assignment in TeacherAssignment table
    const teacherAssignments = await prisma.teacherAssignment.findMany({
      where: {
        teacherId,
        standardId,
        sectionId,
      },
    });

    if (!teacherAssignments || teacherAssignments.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to create an activity for this class/subject.",
      });
    }

    const hasSubjectAccess = teacherAssignments.some((asg) => {
      if (asg.isClassTeacher) return true;
      if (asg.subject && asg.subject.toLowerCase() === subject.trim().toLowerCase()) return true;
      return false;
    });

    if (!hasSubjectAccess) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to create an activity for this class/subject.",
      });
    }

    // Validate Items according to activityType
    let calculatedTotalMarks = 0;
    const validatedItems = [];

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const qMarks = Number(q.marks) > 0 ? Number(q.marks) : 1;
      const itemId = q._id || q.id || crypto.randomUUID();

      if (type === "quiz" || type === "maths_challenge" || type === "puzzle" || type === "image_challenge") {
        if (!q.question || !q.question.trim()) {
          return res.status(400).json({ success: false, message: `Item ${i + 1} question text is required.` });
        }
        if (!q.options || !Array.isArray(q.options) || q.options.length !== 4) {
          return res.status(400).json({ success: false, message: `Item ${i + 1} must have 4 options (A, B, C, D).` });
        }
        if (!q.correctAnswer) {
          return res.status(400).json({ success: false, message: `Item ${i + 1} correct answer is required.` });
        }
        validatedItems.push({
          _id: itemId,
          id: itemId,
          question: q.question.trim(),
          options: q.options.map((o) => ({ key: o.key, text: o.text ? o.text.trim() : "" })),
          correctAnswer: q.correctAnswer,
          imageUrl: q.imageUrl ? q.imageUrl.trim() : "",
          marks: qMarks,
        });
      } else if (type === "word_scramble") {
        if (!q.word || !q.word.trim()) {
          return res.status(400).json({ success: false, message: `Word ${i + 1} is required.` });
        }
        validatedItems.push({
          _id: itemId,
          id: itemId,
          word: q.word.trim().toUpperCase(),
          hint: q.hint ? q.hint.trim() : "",
          marks: qMarks,
        });
      } else if (type === "true_false") {
        if (!q.statement || !q.statement.trim()) {
          return res.status(400).json({ success: false, message: `Statement ${i + 1} is required.` });
        }
        const isTrueVal = String(q.correctAnswer || q.isTrue).toLowerCase() === "true";
        validatedItems.push({
          _id: itemId,
          id: itemId,
          statement: q.statement.trim(),
          isTrue: isTrueVal,
          correctAnswer: isTrueVal ? "true" : "false",
          marks: qMarks,
        });
      } else if (type === "fill_blank") {
        if (!q.blankQuestion || !q.blankQuestion.trim()) {
          return res.status(400).json({ success: false, message: `Question ${i + 1} text is required.` });
        }
        if (!q.blankAnswer || !q.blankAnswer.trim()) {
          return res.status(400).json({ success: false, message: `Answer for blank ${i + 1} is required.` });
        }
        validatedItems.push({
          _id: itemId,
          id: itemId,
          blankQuestion: q.blankQuestion.trim(),
          blankAnswer: q.blankAnswer.trim(),
          marks: qMarks,
        });
      } else if (type === "match_pair") {
        if (!q.leftItem || !q.leftItem.trim() || !q.rightItem || !q.rightItem.trim()) {
          return res.status(400).json({ success: false, message: `Match Pair ${i + 1} requires both Left and Right items.` });
        }
        validatedItems.push({
          _id: itemId,
          id: itemId,
          leftItem: q.leftItem.trim(),
          rightItem: q.rightItem.trim(),
          marks: qMarks,
        });
      }

      calculatedTotalMarks += qMarks;
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({ success: false, message: "Invalid start or end date format." });
    }

    if (end <= start) {
      return res.status(400).json({ success: false, message: "End date must be after start date." });
    }

    const newActivity = await prisma.quiz.create({
      data: {
        activityType: type,
        title: title.trim(),
        description: description ? description.trim() : "",
        standardId,
        sectionId,
        subject: subject.trim(),
        createdBy: teacherId,
        questions: validatedItems,
        totalMarks: calculatedTotalMarks,
        startDate: start,
        endDate: end,
        timeLimit: Number(timeLimit) > 0 ? Number(timeLimit) : 0,
        status: "active",
      },
    });

    res.status(201).json({
      success: true,
      message: "Activity created and assigned successfully!",
      data: newActivity,
    });
  } catch (error) {
    console.error("Error in createQuiz:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get activities created by logged-in teacher
// @route   GET /api/fun-activities/quizzes/teacher
// @access  Private (Teacher)
exports.getTeacherQuizzes = async (req, res) => {
  try {
    const teacherId = req.user.id;
    const { activityType } = req.query;

    const where = { createdBy: teacherId };
    if (activityType) where.activityType = activityType;

    const quizzes = await prisma.quiz.findMany({
      where,
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const enhancedQuizzes = await Promise.all(
      quizzes.map(async (quiz) => {
        const quizObj = formatQuiz(quiz);
        const submissionsCount = await prisma.quizSubmission.count({ where: { quizId: quiz.id } });

        const stdName = quiz.standard?.name;
        const secName = quiz.section?.name;
        let totalEnrolled = 0;
        if (stdName && secName) {
          const studentClass = await prisma.class.findFirst({
            where: { standard: stdName, section: secName },
            include: { students: { select: { id: true } } },
          });
          if (studentClass && studentClass.students) {
            totalEnrolled = studentClass.students.length;
          }
        }

        let averageScore = 0;
        if (submissionsCount > 0) {
          const aggregate = await prisma.quizSubmission.aggregate({
            where: { quizId: quiz.id },
            _avg: { percentage: true },
          });
          if (aggregate._avg.percentage !== null) {
            averageScore = Math.round(aggregate._avg.percentage);
          }
        }

        const now = new Date();
        let displayStatus = "active";
        if (now > quiz.endDate) displayStatus = "closed";
        else if (isActivityComingSoon(quiz.startDate, now)) displayStatus = "coming_soon";

        return {
          ...quizObj,
          displayStatus,
          totalSubmissions: submissionsCount,
          totalEnrolled,
          averageScore,
        };
      })
    );

    res.json({ success: true, data: enhancedQuizzes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get activities assigned to student's standard + section
// @route   GET /api/fun-activities/quizzes/student
// @access  Private (Student)
exports.getStudentQuizzes = async (req, res) => {
  try {
    let studentId = req.user.id;
    const { activityType } = req.query;

    if (req.user.role === "parent") {
      const parentUser = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } },
      });
      if (!parentUser || !parentUser.children || parentUser.children.length === 0) {
        return res.status(404).json({ success: false, message: "No children linked to account." });
      }
      studentId = req.query.studentId || parentUser.children[0].id;
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
    });
    if (!studentClass) {
      return res.json({ success: true, data: [] });
    }

    const standardDoc = await prisma.standard.findUnique({ where: { name: studentClass.standard } });
    if (!standardDoc) return res.json({ success: true, data: [] });

    const sectionDoc = await prisma.section.findFirst({
      where: {
        name: studentClass.section,
        standardId: standardDoc.id,
      },
    });
    if (!sectionDoc) return res.json({ success: true, data: [] });

    const where = {
      standardId: standardDoc.id,
      sectionId: sectionDoc.id,
    };

    if (activityType) where.activityType = activityType;

    const quizzes = await prisma.quiz.findMany({
      where,
      include: {
        creator: { select: { id: true, name: true } },
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();
    const studentQuizzes = await Promise.all(
      quizzes.map(async (quiz) => {
        const quizObj = formatQuiz(quiz);
        const questionsArr = Array.isArray(quiz.questions) ? quiz.questions : [];

        const submission = await prisma.quizSubmission.findFirst({
          where: {
            quizId: quiz.id,
            studentId,
          },
        });

        let status = "active";
        if (submission) {
          status = "completed";
        } else if (now > quiz.endDate) {
          status = "closed";
        } else if (isActivityComingSoon(quiz.startDate, now)) {
          status = "coming_soon";
        }

        // Hide items details from list payload
        delete quizObj.questions;

        return {
          ...quizObj,
          questionCount: questionsArr.length,
          studentStatus: status,
          submission: submission
            ? {
                score: submission.score,
                totalMarks: submission.totalMarks,
                percentage: submission.percentage,
                submittedAt: submission.submittedAt,
                timeTaken: submission.timeTaken,
              }
            : null,
        };
      })
    );

    res.json({ success: true, data: studentQuizzes });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get single Activity by ID (sanitized for unsubmitted student view)
// @route   GET /api/fun-activities/quizzes/:id
// @access  Private
exports.getQuizById = async (req, res) => {
  try {
    const quizId = req.params.id;
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        creator: { select: { id: true, name: true, email: true } },
      },
    });

    if (!quiz) {
      return res.status(404).json({ success: false, message: "Activity not found." });
    }

    const quizObj = formatQuiz(quiz);
    const questionsArr = Array.isArray(quizObj.questions) ? quizObj.questions : [];

    if (req.user.role === "student") {
      const studentId = req.user.id;

      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: studentId } } },
      });
      if (
        !studentClass ||
        studentClass.standard !== quiz.standard?.name ||
        studentClass.section !== quiz.section?.name
      ) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to view this activity.",
        });
      }

      const submission = await prisma.quizSubmission.findFirst({
        where: { quizId: quiz.id, studentId },
      });
      quizObj.submission = submission;

      // If NOT submitted yet, sanitize answers based on activityType
      if (!submission) {
        const type = quizObj.activityType || "quiz";
        quizObj.questions = questionsArr.map((q) => {
          const sanitized = { ...q };

          if (type === "quiz" || type === "maths_challenge" || type === "puzzle" || type === "image_challenge") {
            delete sanitized.correctAnswer;
          } else if (type === "word_scramble") {
            sanitized.scrambledWord = scrambleWord(q.word);
            delete sanitized.word;
          } else if (type === "true_false") {
            delete sanitized.isTrue;
            delete sanitized.correctAnswer;
          } else if (type === "fill_blank") {
            delete sanitized.blankAnswer;
          } else if (type === "match_pair") {
            delete sanitized.rightItem;
          }

          return sanitized;
        });

        // For Match the Pair: provide a shuffled array of all right items so student can pair them
        if (type === "match_pair") {
          const rightItems = questionsArr.map((q) => q.rightItem).filter(Boolean);
          for (let i = rightItems.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [rightItems[i], rightItems[j]] = [rightItems[j], rightItems[i]];
          }
          quizObj.shuffledRightItems = rightItems;
        }
      }
    }

    res.json({ success: true, data: quizObj });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit Activity answers by Student (Server-side score calculation)
// @route   POST /api/fun-activities/quizzes/:id/submit
// @access  Private (Student)
exports.submitQuiz = async (req, res) => {
  try {
    const quizId = req.params.id;
    const { answers, timeTaken } = req.body; // answers: [{ questionId, selectedAnswer }]
    const studentId = req.user.id;

    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: { standard: true, section: true },
    });
    if (!quiz) {
      return res.status(404).json({ success: false, message: "Activity not found." });
    }

    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
    });
    if (
      !studentClass ||
      studentClass.standard !== quiz.standard?.name ||
      studentClass.section !== quiz.section?.name
    ) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to participate in this activity.",
      });
    }

    const now = new Date();

    if (isActivityComingSoon(quiz.startDate, now)) {
      return res.status(400).json({ success: false, message: "This activity has not started yet." });
    }

    if (now > quiz.endDate) {
      return res.status(400).json({ success: false, message: "This activity is closed." });
    }

    // STRICT BACKEND CHECK: Prevent duplicate submissions
    const existingSubmission = await prisma.quizSubmission.findFirst({
      where: { quizId: quiz.id, studentId },
    });
    if (existingSubmission) {
      return res.status(400).json({
        success: false,
        message: "You have already submitted this activity.",
      });
    }

    if (!answers || !Array.isArray(answers)) {
      return res.status(400).json({ success: false, message: "Invalid answers submitted." });
    }

    // SERVER-SIDE SCORE CALCULATION PER ACTIVITY TYPE
    let totalScore = 0;
    let correctCount = 0;
    let wrongCount = 0;
    const processedAnswers = [];
    const type = quiz.activityType || "quiz";
    const questionsArr = Array.isArray(quiz.questions) ? quiz.questions : [];

    questionsArr.forEach((q) => {
      const qId = q._id || q.id;
      const studentAns = answers.find(
        (a) => a.questionId && qId && a.questionId.toString() === qId.toString()
      );

      const submittedVal = studentAns ? String(studentAns.selectedAnswer || "").trim() : "";
      let isCorrect = false;

      if (type === "quiz" || type === "maths_challenge" || type === "puzzle" || type === "image_challenge") {
        isCorrect = submittedVal.toUpperCase() === String(q.correctAnswer || "").toUpperCase();
      } else if (type === "word_scramble") {
        isCorrect = submittedVal.toLowerCase() === String(q.word || "").toLowerCase();
      } else if (type === "true_false") {
        const expectedBool = q.isTrue !== undefined ? q.isTrue : String(q.correctAnswer).toLowerCase() === "true";
        isCorrect = submittedVal.toLowerCase() === String(expectedBool).toLowerCase();
      } else if (type === "fill_blank") {
        isCorrect = submittedVal.toLowerCase() === String(q.blankAnswer || "").trim().toLowerCase();
      } else if (type === "match_pair") {
        isCorrect = submittedVal.toLowerCase() === String(q.rightItem || "").trim().toLowerCase();
      }

      const marksObtained = isCorrect ? q.marks : 0;

      if (isCorrect) {
        totalScore += marksObtained;
        correctCount++;
      } else {
        wrongCount++;
      }

      processedAnswers.push({
        questionId: qId,
        selectedAnswer: submittedVal || "N/A",
        isCorrect,
        marksObtained,
      });
    });

    const totalMarks = quiz.totalMarks || 1;
    const percentage = Math.round((totalScore / totalMarks) * 100);

    const submission = await prisma.quizSubmission.create({
      data: {
        quizId: quiz.id,
        studentId,
        answers: processedAnswers,
        score: totalScore,
        totalMarks,
        percentage,
        startedAt: new Date(),
        submittedAt: new Date(),
        timeTaken: Number(timeTaken) || 0,
      },
    });

    res.status(201).json({
      success: true,
      message: "Activity submitted successfully 🎉",
      data: {
        submissionId: submission.id,
        score: totalScore,
        totalMarks,
        percentage,
        correctCount,
        wrongCount,
        timeTaken: submission.timeTaken,
      },
    });
  } catch (error) {
    console.error("Error in submitQuiz:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Detailed Activity Results for Teacher / Principal
// @route   GET /api/fun-activities/quizzes/:id/results
// @access  Private (Teacher / Principal)
exports.getQuizResults = async (req, res) => {
  try {
    const quizId = req.params.id;
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        creator: { select: { id: true, name: true, email: true } },
      },
    });

    if (!quiz) {
      return res.status(404).json({ success: false, message: "Activity not found." });
    }

    if (req.user.role === "teacher" && quiz.createdBy !== req.user.id) {
      const teacherAssignments = await prisma.teacherAssignment.findMany({
        where: {
          teacherId: req.user.id,
          standardId: quiz.standardId,
          sectionId: quiz.sectionId,
        },
      });
      if (!teacherAssignments || teacherAssignments.length === 0) {
        return res.status(403).json({ success: false, message: "Unauthorized access to results." });
      }
    }

    const stdName = quiz.standard?.name;
    const secName = quiz.section?.name;
    const studentClass = await prisma.class.findFirst({
      where: { standard: stdName, section: secName },
      include: {
        students: {
          select: { id: true, name: true, email: true, studentId: true, grNumber: true, profilePic: true },
        },
      },
    });

    const submissions = await prisma.quizSubmission.findMany({
      where: { quizId: quiz.id },
      include: {
        student: {
          select: { id: true, name: true, email: true, studentId: true, grNumber: true, profilePic: true },
        },
      },
    });

    const submissionMap = {};
    submissions.forEach((sub) => {
      if (sub.student) {
        submissionMap[sub.student.id] = sub;
      }
    });

    const studentsList = studentClass && studentClass.students ? studentClass.students : [];

    const studentResults = studentsList.map((st) => {
      const sub = submissionMap[st.id];
      if (sub) {
        return {
          studentId: st.id,
          name: st.name,
          email: st.email,
          grNumber: st.grNumber || st.studentId || "-",
          status: "Completed",
          score: sub.score,
          totalMarks: sub.totalMarks,
          percentage: sub.percentage,
          submittedAt: sub.submittedAt,
          timeTaken: sub.timeTaken,
        };
      } else {
        return {
          studentId: st.id,
          name: st.name,
          email: st.email,
          grNumber: st.grNumber || st.studentId || "-",
          status: "Not Attempted",
          score: 0,
          totalMarks: quiz.totalMarks,
          percentage: 0,
          submittedAt: null,
          timeTaken: 0,
        };
      }
    });

    const participatedCount = submissions.length;
    const totalEnrolled = studentsList.length;
    const notParticipatedCount = Math.max(0, totalEnrolled - participatedCount);

    let averageScorePercentage = 0;
    if (participatedCount > 0) {
      const sumPercentage = submissions.reduce((acc, curr) => acc + curr.percentage, 0);
      averageScorePercentage = Math.round(sumPercentage / participatedCount);
    }

    const questionsArr = Array.isArray(quiz.questions) ? quiz.questions : [];

    res.json({
      success: true,
      data: {
        quiz: {
          id: quiz.id,
          activityType: quiz.activityType,
          title: quiz.title,
          description: quiz.description,
          standard: stdName,
          section: secName,
          subject: quiz.subject,
          totalMarks: quiz.totalMarks,
          itemCount: questionsArr.length,
          startDate: quiz.startDate,
          endDate: quiz.endDate,
          timeLimit: quiz.timeLimit,
          creatorName: quiz.creator?.name,
        },
        stats: {
          totalStudents: totalEnrolled,
          participated: participatedCount,
          notParticipated: notParticipatedCount,
          averageScore: averageScorePercentage,
        },
        studentResults,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Principal Fun Activities Overview & Category Analytics
// @route   GET /api/fun-activities/principal/overview
// @access  Private (Principal)
exports.getPrincipalOverview = async (req, res) => {
  try {
    const { teacherId, standardId, sectionId, subject, activityType } = req.query;

    const where = {};
    if (teacherId) where.createdBy = teacherId;
    if (standardId) where.standardId = standardId;
    if (sectionId) where.sectionId = sectionId;
    if (subject) where.subject = { equals: subject, mode: "insensitive" };
    if (activityType) where.activityType = activityType;

    const quizzes = await prisma.quiz.findMany({
      where,
      include: {
        creator: { select: { id: true, name: true, email: true } },
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();

    const categoryCounts = {
      quiz: 0,
      maths_challenge: 0,
      word_scramble: 0,
      image_challenge: 0,
      puzzle: 0,
      true_false: 0,
      fill_blank: 0,
      match_pair: 0,
    };

    const totalActivities = quizzes.length;
    let activeQuizzes = 0;
    let completedQuizzes = 0;

    const formattedQuizzes = await Promise.all(
      quizzes.map(async (quiz) => {
        const type = quiz.activityType || "quiz";
        if (categoryCounts[type] !== undefined) {
          categoryCounts[type]++;
        }

        const isClosed = now > quiz.endDate;
        const isComingSoon = isActivityComingSoon(quiz.startDate, now);

        if (isClosed) completedQuizzes++;
        else if (!isComingSoon) activeQuizzes++;

        const submissions = await prisma.quizSubmission.findMany({ where: { quizId: quiz.id } });
        const stdName = quiz.standard?.name;
        const secName = quiz.section?.name;

        let totalEnrolled = 0;
        if (stdName && secName) {
          const studentClass = await prisma.class.findFirst({
            where: { standard: stdName, section: secName },
            include: { students: { select: { id: true } } },
          });
          if (studentClass && studentClass.students) {
            totalEnrolled = studentClass.students.length;
          }
        }

        let avgScore = 0;
        if (submissions.length > 0) {
          const sumPerc = submissions.reduce((acc, s) => acc + s.percentage, 0);
          avgScore = Math.round(sumPerc / submissions.length);
        }

        return {
          id: quiz.id,
          activityType: type,
          title: quiz.title,
          teacherName: quiz.creator?.name || "Teacher",
          standard: stdName || "-",
          section: secName || "-",
          subject: quiz.subject,
          startDate: quiz.startDate,
          endDate: quiz.endDate,
          timeLimit: quiz.timeLimit,
          status: isClosed ? "closed" : isComingSoon ? "coming_soon" : "active",
          participatedCount: submissions.length,
          totalEnrolled,
          averageScore: avgScore,
        };
      })
    );

    const totalParticipation = await prisma.quizSubmission.count();

    res.json({
      success: true,
      data: {
        metrics: {
          totalActivities,
          activeQuizzes,
          completedQuizzes,
          totalParticipation,
          categoryCounts,
        },
        quizzes: formattedQuizzes,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete Activity
// @route   DELETE /api/fun-activities/quizzes/:id
// @access  Private (Teacher creator / Principal)
exports.deleteQuiz = async (req, res) => {
  try {
    const quizId = req.params.id;
    const quiz = await prisma.quiz.findUnique({ where: { id: quizId } });
    if (!quiz) {
      return res.status(404).json({ success: false, message: "Activity not found." });
    }

    if (req.user.role === "teacher" && quiz.createdBy !== req.user.id) {
      return res.status(403).json({ success: false, message: "Unauthorized to delete this activity." });
    }

    await prisma.quiz.delete({ where: { id: quizId } });

    res.json({ success: true, message: "Activity deleted successfully." });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
