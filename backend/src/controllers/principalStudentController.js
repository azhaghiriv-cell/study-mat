const { prisma } = require("../config/prisma");

// Helper to compute grade from percentage
const getGrade = (percentage) => {
  if (percentage >= 90) return "A+";
  if (percentage >= 80) return "A";
  if (percentage >= 70) return "B+";
  if (percentage >= 60) return "B";
  if (percentage >= 50) return "C";
  if (percentage >= 40) return "D";
  return "F";
};

// @desc    Get complete student intelligence / details for Principal
// @route   GET /api/principal/students/details/:studentId
// @access  Private (Principal only)
exports.getStudentDetailsForPrincipal = async (req, res) => {
  try {
    const { studentId } = req.params;

    // 1. Fetch Student User Record
    const student = await prisma.user.findUnique({
      where: { id: studentId },
    });
    if (!student || student.role !== "student") {
      return res.status(404).json({
        success: false,
        message: "Student record not found.",
      });
    }

    // Principal Authorization Check: schoolId if specified
    if (req.user.schoolId && student.schoolId && req.user.schoolId.toString() !== student.schoolId.toString()) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to student from another institution.",
      });
    }

    // 2. Fetch Class where Student is enrolled
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: studentId } } },
      include: { teacher: { select: { id: true, name: true, email: true, phone: true } } },
    });

    let standardDoc = null;
    let sectionDoc = null;
    if (studentClass) {
      standardDoc = await prisma.standard.findUnique({ where: { name: studentClass.standard } });
      if (standardDoc) {
        sectionDoc = await prisma.section.findFirst({
          where: { name: studentClass.section, standardId: standardDoc.id },
        });
      }
    }

    // Parallel fetch for all modules
    const [
      attendanceRecords,
      allHomework,
      homeworkSubmissions,
      allTests,
      testSubmissions,
      examMarks,
      allProjects,
      projectSubmissions,
      quizSubmissions,
      assignedQuizzes
    ] = await Promise.all([
      prisma.attendance.findMany({ where: { studentId }, orderBy: { date: "desc" } }),
      studentClass
        ? prisma.homework.findMany({
            where: { classId: studentClass.id },
            include: { subject: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
          })
        : [],
      prisma.homeworkSubmission.findMany({
        where: { studentId },
        include: { homework: { include: { subject: { select: { name: true } } } } },
      }),
      studentClass
        ? prisma.test.findMany({
            where: { classId: studentClass.id },
            include: { subject: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
          })
        : [],
      prisma.testSubmission.findMany({
        where: { studentId },
        include: { test: true },
      }),
      prisma.examMark.findMany({
        where: { studentId },
        include: {
          exam: true,
          subject: { select: { name: true } },
          teacher: { select: { name: true } },
        },
      }),
      studentClass
        ? prisma.project.findMany({
            where: { classId: studentClass.id },
            include: { subject: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
          })
        : [],
      prisma.projectSubmission.findMany({
        where: { studentId },
        include: { project: { include: { subject: { select: { name: true } } } } },
      }),
      prisma.quizSubmission.findMany({
        where: { studentId },
        include: {
          quiz: {
            include: {
              standard: { select: { name: true } },
              section: { select: { name: true } },
            },
          },
        },
        orderBy: { submittedAt: "desc" },
      }),
      (standardDoc && sectionDoc)
        ? prisma.quiz.findMany({
            where: { standardId: standardDoc.id, sectionId: sectionDoc.id },
            orderBy: { createdAt: "desc" },
          })
        : []
    ]);

    // ----------------------------------------------------
    // A. ATTENDANCE CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    const totalAttendanceSessions = attendanceRecords.length;
    const presentCount = attendanceRecords.filter((a) => a.status === "present").length;
    const absentCount = attendanceRecords.filter((a) => a.status === "absent").length;
    const leaveCount = attendanceRecords.filter((a) => a.status === "leave").length;

    const morningCount = attendanceRecords.filter((a) => a.session === "MORNING").length;
    const afternoonCount = attendanceRecords.filter((a) => a.session === "AFTERNOON").length;
    const morningPresent = attendanceRecords.filter((a) => a.session === "MORNING" && a.status === "present").length;
    const afternoonPresent = attendanceRecords.filter((a) => a.session === "AFTERNOON" && a.status === "present").length;

    const attendancePercentage = totalAttendanceSessions > 0
      ? Math.round((presentCount / totalAttendanceSessions) * 100)
      : 100;

    // Monthly attendance aggregation
    const monthlyAttendanceMap = {};
    attendanceRecords.forEach((rec) => {
      const monthYear = new Date(rec.date).toLocaleString("en-US", { month: "short", year: "numeric" });
      if (!monthlyAttendanceMap[monthYear]) {
        monthlyAttendanceMap[monthYear] = { month: monthYear, total: 0, present: 0, absent: 0, leave: 0 };
      }
      monthlyAttendanceMap[monthYear].total++;
      if (rec.status === "present") monthlyAttendanceMap[monthYear].present++;
      else if (rec.status === "absent") monthlyAttendanceMap[monthYear].absent++;
      else if (rec.status === "leave") monthlyAttendanceMap[monthYear].leave++;
    });

    const monthlyAttendance = Object.values(monthlyAttendanceMap).map((m) => ({
      ...m,
      percentage: Math.round((m.present / m.total) * 100),
    }));

    // ----------------------------------------------------
    // B. HOMEWORK CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    const hwSubmissionMap = {};
    homeworkSubmissions.forEach((sub) => {
      if (sub.homework) {
        hwSubmissionMap[sub.homework.id] = sub;
      }
    });

    const homeworkList = allHomework.map((hw) => {
      const sub = hwSubmissionMap[hw.id];
      let submissionStatus = "pending";
      let submittedAt = null;
      let marksObtained = null;
      let maxMarks = hw.maxMarks || 100;
      let feedback = "";

      if (sub) {
        submissionStatus = sub.status === "approved" ? "completed" : sub.status;
        submittedAt = sub.submittedAt;
        marksObtained = sub.marks !== undefined && sub.marks !== null ? sub.marks : null;
        feedback = sub.feedback || "";
      } else if (new Date() > new Date(hw.dueDate)) {
        submissionStatus = "late_unsubmitted";
      }

      return {
        homeworkId: hw.id,
        title: hw.title,
        subject: hw.subject?.name || "General",
        assignedDate: hw.createdAt,
        dueDate: hw.dueDate,
        status: submissionStatus,
        submittedAt,
        marksObtained,
        maxMarks,
        feedback,
      };
    });

    const completedHwCount = homeworkList.filter((h) => h.status === "completed" || h.status === "approved").length;
    const pendingHwCount = homeworkList.filter((h) => h.status === "pending").length;
    const lateHwCount = homeworkList.filter((h) => h.status === "late_unsubmitted").length;
    const homeworkCompletionRate = allHomework.length > 0
      ? Math.round((completedHwCount / allHomework.length) * 100)
      : 100;

    // ----------------------------------------------------
    // C. TESTS CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    const testSubMap = {};
    testSubmissions.forEach((sub) => {
      if (sub.test) {
        testSubMap[sub.test.id] = sub;
      }
    });

    let totalTestPctSum = 0;
    let gradedTestCount = 0;

    const testList = allTests.map((test) => {
      const sub = testSubMap[test.id];
      const marksObtained = sub ? sub.marks : null;
      const maxMarks = test.maxMarks || 100;
      const percentage = (marksObtained !== null && maxMarks > 0)
        ? Math.round((marksObtained / maxMarks) * 100)
        : null;

      if (percentage !== null) {
        totalTestPctSum += percentage;
        gradedTestCount++;
      }

      return {
        testId: test.id,
        title: test.title,
        subject: test.subject?.name || "General",
        date: test.testDate || test.createdAt,
        marksObtained,
        maxMarks,
        percentage,
        feedback: sub ? sub.feedback || "" : "",
        status: sub ? sub.status : "unsubmitted",
      };
    });

    const testAverage = gradedTestCount > 0 ? Math.round(totalTestPctSum / gradedTestCount) : 0;

    // ----------------------------------------------------
    // D. EXAMS CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    let totalExamPctSum = 0;
    let gradedExamCount = 0;

    const examList = examMarks.map((em) => {
      const maxMarks = em.exam?.maxMarks || 100;
      const marksObtained = em.isAbsent ? 0 : em.marksObtained;
      const percentage = maxMarks > 0 ? Math.round((marksObtained / maxMarks) * 100) : 0;

      if (!em.isAbsent) {
        totalExamPctSum += percentage;
        gradedExamCount++;
      }

      return {
        examMarkId: em.id,
        examName: em.exam?.examName || em.exam?.name || "Term Exam",
        subject: em.subject?.name || "General",
        teacherName: em.teacher?.name || "Class Teacher",
        marksObtained,
        maxMarks,
        isAbsent: em.isAbsent,
        percentage,
        grade: getGrade(percentage),
        remarks: em.remarks || "",
        status: em.status,
      };
    });

    const examAverage = gradedExamCount > 0 ? Math.round(totalExamPctSum / gradedExamCount) : 0;

    // ----------------------------------------------------
    // E. PROJECTS CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    const projSubMap = {};
    projectSubmissions.forEach((sub) => {
      if (sub.project) {
        projSubMap[sub.project.id] = sub;
      }
    });

    let totalProjPctSum = 0;
    let gradedProjCount = 0;

    const projectList = allProjects.map((proj) => {
      const sub = projSubMap[proj.id];
      const marksObtained = sub ? sub.marks : null;
      const maxMarks = proj.maxMarks || 100;
      const percentage = (marksObtained !== null && maxMarks > 0)
        ? Math.round((marksObtained / maxMarks) * 100)
        : null;

      if (percentage !== null) {
        totalProjPctSum += percentage;
        gradedProjCount++;
      }

      return {
        projectId: proj.id,
        title: proj.title,
        subject: proj.subject?.name || "General",
        assignedDate: proj.createdAt,
        dueDate: proj.dueDate,
        submittedAt: sub ? sub.submittedAt : null,
        status: sub ? sub.status : "pending",
        marksObtained,
        maxMarks,
        percentage,
        feedback: sub ? sub.feedback || "" : "",
      };
    });

    const projectAverage = gradedProjCount > 0 ? Math.round(totalProjPctSum / gradedProjCount) : 0;

    // ----------------------------------------------------
    // F. FUN ACTIVITIES CALCULATIONS & SUMMARY
    // ----------------------------------------------------
    const categoryCounts = {
      quiz: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      maths_challenge: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      word_scramble: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      image_challenge: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      puzzle: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      true_false: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      fill_blank: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
      match_pair: { assigned: 0, completed: 0, totalScore: 0, totalMarks: 0 },
    };

    assignedQuizzes.forEach((q) => {
      const type = q.activityType || "quiz";
      if (categoryCounts[type]) {
        categoryCounts[type].assigned++;
      }
    });

    let totalQuizPctSum = 0;
    const recentActivityAttempts = quizSubmissions.map((sub) => {
      const quiz = sub.quiz;
      const type = quiz ? (quiz.activityType || "quiz") : "quiz";

      if (categoryCounts[type]) {
        categoryCounts[type].completed++;
        categoryCounts[type].totalScore += sub.score;
        categoryCounts[type].totalMarks += sub.totalMarks;
      }

      totalQuizPctSum += sub.percentage;

      return {
        submissionId: sub.id,
        title: quiz ? quiz.title : "Fun Activity",
        activityType: type,
        subject: quiz ? quiz.subject : "General",
        score: sub.score,
        totalMarks: sub.totalMarks,
        percentage: sub.percentage,
        submittedAt: sub.submittedAt,
        timeTaken: sub.timeTaken,
      };
    });

    const totalActivitiesAssigned = assignedQuizzes.length;
    const totalActivitiesCompleted = quizSubmissions.length;
    const pendingActivitiesCount = Math.max(0, totalActivitiesAssigned - totalActivitiesCompleted);
    const activityAverage = totalActivitiesCompleted > 0
      ? Math.round(totalQuizPctSum / totalActivitiesCompleted)
      : 0;

    const categoryPerformance = Object.entries(categoryCounts).map(([catKey, val]) => {
      const avgPct = val.totalMarks > 0 ? Math.round((val.totalScore / val.totalMarks) * 100) : 0;
      return {
        category: catKey,
        assigned: val.assigned,
        completed: val.completed,
        averagePercentage: avgPct,
      };
    });

    // ----------------------------------------------------
    // G. OVERALL ACADEMIC SCORE & PERFORMANCE ANALYTICS
    // ----------------------------------------------------
    const academicComponents = [];
    if (gradedExamCount > 0) academicComponents.push(examAverage);
    if (gradedTestCount > 0) academicComponents.push(testAverage);
    if (gradedProjCount > 0) academicComponents.push(projectAverage);
    if (allHomework.length > 0) academicComponents.push(homeworkCompletionRate);

    const overallAcademicScore = academicComponents.length > 0
      ? Math.round(academicComponents.reduce((a, b) => a + b, 0) / academicComponents.length)
      : 100;

    // ----------------------------------------------------
    // H. RECENT ACTIVITY TIMELINE (Chronological 10 Latest Events)
    // ----------------------------------------------------
    const timelineEvents = [];

    // Homework events
    homeworkSubmissions.forEach((sub) => {
      if (sub.submittedAt && sub.homework) {
        timelineEvents.push({
          id: `hw-${sub.id}`,
          type: "homework",
          title: `Submitted Homework: ${sub.homework.title}`,
          subtitle: `Subject: ${sub.homework.subject?.name || "General"}`,
          date: sub.submittedAt,
          badgeText: sub.status === "approved" ? "Approved" : "Submitted",
          badgeColor: "bg-blue-100 text-blue-700",
        });
      }
    });

    // Test events
    testSubmissions.forEach((sub) => {
      if (sub.submittedAt && sub.test) {
        timelineEvents.push({
          id: `test-${sub.id}`,
          type: "test",
          title: `Completed Test: ${sub.test.title}`,
          subtitle: `Score: ${sub.marks !== undefined && sub.marks !== null ? sub.marks : "-"} Marks`,
          date: sub.submittedAt,
          badgeText: "Test Graded",
          badgeColor: "bg-purple-100 text-purple-700",
        });
      }
    });

    // Exam events
    examMarks.forEach((em) => {
      if (em.updatedAt && em.exam) {
        timelineEvents.push({
          id: `exam-${em.id}`,
          type: "exam",
          title: `Exam Score: ${em.exam.examName || em.exam.name || "Exam"}`,
          subtitle: `${em.subject?.name || "General"}: ${em.isAbsent ? "Absent" : `${em.marksObtained} Marks`}`,
          date: em.updatedAt,
          badgeText: `Grade ${getGrade(em.marksObtained)}`,
          badgeColor: "bg-emerald-100 text-emerald-700",
        });
      }
    });

    // Project events
    projectSubmissions.forEach((sub) => {
      if (sub.submittedAt && sub.project) {
        timelineEvents.push({
          id: `proj-${sub.id}`,
          type: "project",
          title: `Project Submission: ${sub.project.title}`,
          subtitle: `Subject: ${sub.project.subject?.name || "General"}`,
          date: sub.submittedAt,
          badgeText: sub.status,
          badgeColor: "bg-amber-100 text-amber-700",
        });
      }
    });

    // Quiz / Fun Activity events
    quizSubmissions.forEach((sub) => {
      if (sub.submittedAt && sub.quiz) {
        timelineEvents.push({
          id: `quiz-${sub.id}`,
          type: "fun_activity",
          title: `Completed Activity: ${sub.quiz.title}`,
          subtitle: `Score: ${sub.score}/${sub.totalMarks} (${sub.percentage}%)`,
          date: sub.submittedAt,
          badgeText: `${sub.percentage}% Score`,
          badgeColor: "bg-rose-100 text-rose-700",
        });
      }
    });

    // Attendance events (latest 5)
    attendanceRecords.slice(0, 5).forEach((att) => {
      timelineEvents.push({
        id: `att-${att.id}`,
        type: "attendance",
        title: `Attendance Marked: ${att.status.toUpperCase()}`,
        subtitle: `Session: ${att.session || "MORNING"} • Date: ${new Date(att.date).toLocaleDateString()}`,
        date: att.markedAt || att.date,
        badgeText: att.status.toUpperCase(),
        badgeColor: att.status === "present" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700",
      });
    });

    // Sort timeline descending by date and slice top 12 events
    timelineEvents.sort((a, b) => new Date(b.date) - new Date(a.date));
    const recentActivityTimeline = timelineEvents.slice(0, 12);

    // Fetch linked parent account if exists
    const linkedParent = await prisma.user.findFirst({
      where: { role: "parent", children: { some: { id: student.id } } },
    });
    const rawParentName = linkedParent ? linkedParent.name : (student.contactDetails?.parentName || student.parentName);
    const rawParentPhone = linkedParent ? (linkedParent.mobileNumber || linkedParent.phone) : (student.contactDetails?.parentPhone || student.parentPhone);
    const rawEmergencyContact = student.contactDetails?.parentPhone || (linkedParent ? (linkedParent.mobileNumber || linkedParent.phone) : null) || student.phone;
    const rawAddress = student.address || student.contactDetails?.address;

    const resolvedParentName = rawParentName && String(rawParentName).trim() ? String(rawParentName).trim() : "N/A";
    const resolvedParentPhone = rawParentPhone && String(rawParentPhone).trim() ? String(rawParentPhone).trim() : "N/A";
    const resolvedEmergencyContact = rawEmergencyContact && String(rawEmergencyContact).trim() ? String(rawEmergencyContact).trim() : "N/A";
    const resolvedAddress = rawAddress && String(rawAddress).trim() ? String(rawAddress).trim() : "N/A";

    // ----------------------------------------------------
    // FINAL RESPONSE PAYLOAD
    // ----------------------------------------------------
    res.json({
      success: true,
      data: {
        student: {
          id: student.id,
          name: student.name,
          email: student.email,
          profilePic: student.profilePic || "",
          studentId: student.studentId || "N/A",
          grNumber: student.grNumber || "N/A",
          gender: student.gender || "Not specified",
          dateOfBirth: student.dateOfBirth ? student.dateOfBirth : null,
          bloodGroup: student.bloodGroup || "Not specified",
          phone: student.phone || "N/A",
          address: resolvedAddress,
          parentName: resolvedParentName,
          parentPhone: resolvedParentPhone,
          emergencyContact: resolvedEmergencyContact,
          status: student.status,
          createdAt: student.createdAt,
        },
        class: studentClass
          ? {
              id: studentClass.id,
              className: studentClass.className,
              standard: studentClass.standard,
              section: studentClass.section,
              teacherName: studentClass.teacher?.name || "Not assigned",
              teacherEmail: studentClass.teacher?.email || "",
            }
          : null,
        metrics: {
          attendancePercentage,
          overallAcademicScore,
          activityAverage,
          homeworkCompletionRate,
          testAverage,
          examAverage,
          projectAverage,
        },
        personalFamilyDetails: {
          name: student.name,
          dateOfBirth: student.dateOfBirth,
          gender: student.gender,
          admissionNumber: student.studentId || student.grNumber || "N/A",
          grNumber: student.grNumber || "N/A",
          rollNumber: student.studentId || "N/A",
          bloodGroup: student.bloodGroup || "Not specified",
          classSection: studentClass ? studentClass.className : "Unassigned",
          phone: student.phone || "N/A",
          address: resolvedAddress,
          parentName: resolvedParentName,
          parentPhone: resolvedParentPhone,
          emergencyContact: resolvedEmergencyContact,
        },
        attendance: {
          overallPercentage: attendancePercentage,
          totalSessions: totalAttendanceSessions,
          presentCount,
          absentCount,
          leaveCount,
          morningCount,
          afternoonCount,
          morningPresent,
          afternoonPresent,
          monthlyAttendance,
          recentRecords: attendanceRecords.slice(0, 20),
        },
        homework: {
          completionRate: homeworkCompletionRate,
          totalAssigned: allHomework.length,
          completedCount: completedHwCount,
          pendingCount: pendingHwCount,
          lateCount: lateHwCount,
          homeworkList,
        },
        tests: {
          testAverage,
          totalTests: allTests.length,
          gradedTestsCount: gradedTestCount,
          testList,
        },
        exams: {
          examAverage,
          totalExams: examMarks.length,
          overallGrade: getGrade(examAverage),
          examList,
        },
        projects: {
          projectAverage,
          totalProjects: allProjects.length,
          completedProjects: projectSubmissions.length,
          projectList,
        },
        funActivities: {
          activityAverage,
          totalAssigned: totalActivitiesAssigned,
          totalCompleted: totalActivitiesCompleted,
          pendingCount: pendingActivitiesCount,
          categoryPerformance,
          recentAttempts: recentActivityAttempts,
        },
        performanceAnalytics: {
          academicTrend: [
            { component: "Homework", score: homeworkCompletionRate },
            { component: "Tests", score: testAverage },
            { component: "Exams", score: examAverage },
            { component: "Projects", score: projectAverage },
            { component: "Activities", score: activityAverage },
          ],
          attendanceRate: attendancePercentage,
          overallAcademicScore,
        },
        recentActivityTimeline,
      },
    });
  } catch (error) {
    console.error("Error in getStudentDetailsForPrincipal:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};
