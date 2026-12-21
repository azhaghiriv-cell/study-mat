const { prisma } = require("../config/prisma");

// @desc    Get Principal Dashboard Data
// @route   GET /api/dashboard/principal
// @access  Private (Principal)
const getPrincipalDashboard = async (req, res) => {
  try {
    const totalStudents = await prisma.user.count({ where: { role: "student" } });
    const totalTeachers = await prisma.user.count({ where: { role: "teacher" } });
    const totalClasses = await prisma.class.count();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, "0");
    const dd = String(today.getDate()).padStart(2, "0");
    const todayStr = `${yyyy}-${mm}-${dd}`;

    const targetSession = req.query.session || "MORNING";
    const sessionRecords = await prisma.attendanceSession.findMany({
      where: { attendanceDate: todayStr, session: targetSession },
    });

    let present = 0,
      absent = 0,
      leave = 0;
    sessionRecords.forEach((record) => {
      const recList = Array.isArray(record.records) ? record.records : [];
      recList.forEach((r) => {
        if (r.status === "present") present++;
        else if (r.status === "absent") absent++;
        else if (r.status === "leave") leave++;
      });
    });

    const pendingApprovals = await prisma.user.count({ where: { role: "teacher", status: "pending" } });

    const presentTeachers = await prisma.teacherAttendance.count({
      where: { date: today, status: "present" },
    });

    const eligibleStudentsForRate = Math.max(0, totalStudents - leave);
    const overallStudentAttendancePercentage =
      eligibleStudentsForRate === 0 && present === 0
        ? 0
        : eligibleStudentsForRate === 0 && present > 0
        ? 100
        : Math.round((present / eligibleStudentsForRate) * 100);

    const recentActivity = [{ text: "System running smoothly", date: new Date() }];
    const monthlyAttendance = [];
    const homeworkCompletion = [];

    res.json({
      success: true,
      data: {
        totalStudents,
        totalTeachers,
        totalClasses,
        todayAttendance: { present, absent, leave },
        presentTeachers,
        overallStudentAttendancePercentage,
        pendingApprovals,
        recentActivity,
        monthlyAttendance,
        homeworkCompletion,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Teacher Dashboard Data
// @route   GET /api/dashboard/teacher
// @access  Private (Teacher)
const getTeacherDashboard = async (req, res) => {
  try {
    const classes = await prisma.class.findMany({
      where: { teacherId: req.user.id },
      include: { students: { select: { id: true } } },
    });
    const classIds = classes.map((c) => c.id);

    const uniqueStudentIds = [...new Set(classes.flatMap((c) => c.students.map((s) => s.id)))];

    const totalStudents = uniqueStudentIds.length
      ? await prisma.user.count({
          where: {
            id: { in: uniqueStudentIds },
            role: "student",
          },
        })
      : 0;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const attStats = classIds.length
      ? await prisma.attendance.groupBy({
          by: ["status"],
          where: { classId: { in: classIds }, date: today },
          _count: { id: true },
        })
      : [];

    let present = 0,
      absent = 0,
      leave = 0;
    attStats.forEach((stat) => {
      if (stat.status === "present") present = stat._count.id;
      else if (stat.status === "absent") absent = stat._count.id;
      else if (stat.status === "leave") leave = stat._count.id;
    });

    const pendingJoinRequests = classIds.length
      ? await prisma.classJoinRequest.count({ where: { classId: { in: classIds }, status: "pending" } })
      : 0;
    const pendingLeaveRequests = classIds.length
      ? await prisma.leaveRequest.count({ where: { classId: { in: classIds }, status: "pending" } })
      : 0;

    const endOfToday = new Date(today);
    endOfToday.setDate(endOfToday.getDate() + 1);

    const teacherHomeworks = await prisma.homework.findMany({ where: { teacherId: req.user.id } });
    const homeworkAssignedCount = teacherHomeworks.length;

    const hwIds = teacherHomeworks.map((h) => h.id);
    const pendingSubmissionsCount = hwIds.length
      ? await prisma.homeworkSubmission.count({
          where: {
            homeworkId: { in: hwIds },
            status: "pending_approval",
          },
        })
      : 0;

    const homeworkDueToday = teacherHomeworks
      .filter((h) => {
        const hDate = new Date(h.dueDate);
        return hDate >= today && hDate < endOfToday;
      })
      .map((h) => ({ _id: h.id, id: h.id, title: h.title, subjectId: h.subjectId }));

    const myAttRecord = await prisma.teacherAttendance.findUnique({
      where: { teacherId_date: { teacherId: req.user.id, date: today } },
    });
    const myAttendance = myAttRecord ? myAttRecord.status === "present" : false;

    res.json({
      success: true,
      data: {
        myClassesCount: classes.length,
        totalStudents,
        todayAttendance: { present, absent, leave },
        pendingRequests: {
          join: pendingJoinRequests,
          leave: pendingLeaveRequests,
        },
        homeworkDueToday,
        homeworkAssignedCount,
        pendingSubmissionsCount,
        myAttendance,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Student Dashboard Data
// @route   GET /api/dashboard/student
// @access  Private (Student)
const getStudentDashboard = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
      include: { subjects: true },
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let todayAttendanceStatus = "Not marked";
    const hwStats = {
      total: 0,
      pending: 0,
      approvalPending: 0,
      completed: 0,
      revisionRequired: 0,
    };
    let attendancePercentage = 0;
    let streak = 0;
    let rank = "N/A";

    const todaysHomework = [];
    let upcomingDeadlines = [];
    let recentSubmissions = [];
    let subjectsOverview = [];
    let announcements = [];

    if (studentClass) {
      const att = await prisma.attendance.findFirst({
        where: { studentId: req.user.id, classId: studentClass.id, date: today },
      });
      if (att) todayAttendanceStatus = att.status;

      const publishedHomeworks = await prisma.homework.findMany({
        where: { classId: studentClass.id, status: "published" },
        include: { subject: { select: { id: true, name: true, code: true } } },
      });
      const hwIds = publishedHomeworks.map((h) => h.id);

      const submissions = hwIds.length
        ? await prisma.homeworkSubmission.findMany({
            where: { studentId: req.user.id, homeworkId: { in: hwIds } },
            include: {
              homework: {
                include: { subject: { select: { id: true, name: true, code: true } } },
              },
            },
            orderBy: { submittedAt: "desc" },
            take: 5,
          })
        : [];

      hwStats.total = publishedHomeworks.length;

      const endOfToday = new Date(today);
      endOfToday.setDate(endOfToday.getDate() + 1);

      publishedHomeworks.forEach((hw) => {
        const sub = submissions.find((s) => s.homework?.id === hw.id);
        if (!sub) {
          hwStats.pending++;
        } else if (sub.status === "pending_approval") {
          hwStats.approvalPending++;
        } else if (sub.status === "approved") {
          hwStats.completed++;
        } else if (sub.status === "revision_required") {
          hwStats.revisionRequired++;
        }

        const dueDate = new Date(hw.dueDate);
        if (dueDate >= today && dueDate < endOfToday) {
          todaysHomework.push({
            _id: hw.id,
            id: hw.id,
            title: hw.subject?.name || "Subject",
            desc: hw.title,
            due: "Due Today",
          });
        } else if (dueDate >= endOfToday) {
          upcomingDeadlines.push({
            _id: hw.id,
            id: hw.id,
            title: hw.subject?.name || "Subject",
            desc: hw.title,
            dueDate: hw.dueDate,
          });
        }
      });

      upcomingDeadlines.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
      upcomingDeadlines = upcomingDeadlines.slice(0, 5);

      const attStats = await prisma.attendance.groupBy({
        by: ["status"],
        where: { studentId: req.user.id, classId: studentClass.id },
        _count: { id: true },
      });

      let p = 0,
        a = 0;
      attStats.forEach((stat) => {
        if (stat.status === "present") p = stat._count.id;
        if (stat.status === "absent") a = stat._count.id;
      });
      const calcTotal = p + a;
      attendancePercentage = calcTotal > 0 ? Math.round((p / calcTotal) * 100) : 0;

      const lastAbsent = await prisma.attendance.findFirst({
        where: {
          studentId: req.user.id,
          classId: studentClass.id,
          status: "absent",
        },
        orderBy: { date: "desc" },
        select: { date: true },
      });

      const streakWhere = {
        studentId: req.user.id,
        classId: studentClass.id,
        status: "present",
      };
      if (lastAbsent) {
        streakWhere.date = { gt: lastAbsent.date };
      }
      streak = await prisma.attendance.count({ where: streakWhere });

      rank = "Top 50%";
      if (attendancePercentage >= 95) rank = "Top 5%";
      else if (attendancePercentage >= 90) rank = "Top 10%";
      else if (attendancePercentage >= 80) rank = "Top 25%";

      recentSubmissions = submissions.map((sub) => ({
        _id: sub.id,
        id: sub.id,
        title: sub.homework ? `${sub.homework.subject?.name} - ${sub.homework.title}` : "Unknown Assignment",
        date: sub.submittedAt || sub.createdAt,
        status: sub.status === "approved" ? "Graded" : sub.status === "revision_required" ? "Revision" : "Pending",
        score: sub.status === "approved" && sub.marks != null ? `${sub.marks}/${sub.maxMarks || 10}` : "-",
      }));

      subjectsOverview = (studentClass.subjects || []).map((sub) => ({
        _id: sub.id,
        id: sub.id,
        name: sub.name,
        topics: 0,
        progress: 0,
      }));

      announcements = await prisma.notification.findMany({
        where: { recipientId: req.user.id },
        orderBy: { createdAt: "desc" },
        take: 5,
      });
    }

    res.json({
      success: true,
      data: {
        className: studentClass ? studentClass.className : "No Class Assigned",
        isClassLeader: Boolean(studentClass && studentClass.classLeader && studentClass.classLeader === req.user.id),
        todayAttendance: todayAttendanceStatus,
        hwStats,
        attendancePercentage,
        streak,
        rank,
        todaysHomework,
        upcomingDeadlines,
        recentSubmissions,
        subjectsOverview,
        announcements,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Parent Dashboard Data
// @route   GET /api/dashboard/parent
// @access  Private (Parent)
const getParentDashboard = async (req, res) => {
  try {
    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: true },
    });

    if (!parent || !parent.children) {
      return res.json({ success: true, data: { children: [] } });
    }

    const childrenData = await Promise.all(
      parent.children.map(async (child) => {
        const childClass = await prisma.class.findFirst({
          where: { students: { some: { id: child.id } } },
        });

        let attendance = [];
        let homework = [];
        let tests = [];
        let projects = [];
        let todos = [];
        let funActivities = [];

        if (childClass) {
          attendance = await prisma.attendance.findMany({
            where: { studentId: child.id, classId: childClass.id },
            orderBy: { date: "desc" },
          });

          const rawHomework = await prisma.homework.findMany({
            where: { classId: childClass.id, status: "published" },
            include: { subject: { select: { id: true, name: true } } },
            orderBy: { dueDate: "asc" },
          });
          const hwSubs = await prisma.homeworkSubmission.findMany({ where: { studentId: child.id } });
          homework = rawHomework.map((hw) => {
            const sub = hwSubs.find((s) => s.homeworkId === hw.id);
            let subStatus = "Pending";
            if (sub) {
              if (sub.status === "approved") subStatus = "Completed";
              else if (sub.status === "pending_approval") subStatus = "Submitted";
              else if (sub.status === "revision_required") subStatus = "Revision Needed";
            }
            return {
              ...hw,
              subjectId: hw.subject ? { ...hw.subject, _id: hw.subject.id } : hw.subjectId,
              studentStatus: subStatus,
            };
          });

          const rawTests = await prisma.test.findMany({
            where: { classId: childClass.id, status: "published" },
            include: { subject: { select: { id: true, name: true } } },
            orderBy: { testDate: "asc" },
          });
          const testSubs = await prisma.testSubmission.findMany({ where: { studentId: child.id } });
          tests = rawTests.map((test) => {
            const sub = testSubs.find((s) => s.testId === test.id);
            let subStatus = "Pending";
            if (sub) {
              if (sub.status === "graded") subStatus = "Completed";
              else if (sub.status === "submitted") subStatus = "Submitted";
            }
            return {
              ...test,
              subjectId: test.subject ? { ...test.subject, _id: test.subject.id } : test.subjectId,
              studentStatus: subStatus,
            };
          });

          const rawProjects = await prisma.project.findMany({
            where: { classId: childClass.id, status: "published" },
            include: { subject: { select: { id: true, name: true } } },
            orderBy: { dueDate: "asc" },
          });
          const projSubs = await prisma.projectSubmission.findMany({ where: { studentId: child.id } }).catch(() => []);
          projects = rawProjects.map((proj) => {
            const sub = projSubs.find((s) => s.projectId === proj.id);
            let subStatus = "Pending";
            if (sub) {
              if (sub.status === "approved") subStatus = "Completed";
              else if (sub.status === "pending_approval" || sub.status === "submitted") subStatus = "Submitted";
            }
            return {
              ...proj,
              subjectId: proj.subject ? { ...proj.subject, _id: proj.subject.id } : proj.subjectId,
              studentStatus: subStatus,
            };
          });

          const allTodos = await prisma.todo.findMany({ orderBy: { dueDate: "asc" } });
          const rawTodos = allTodos.filter(
            (t) =>
              t.classId === childClass.id ||
              (Array.isArray(t.assignments) && t.assignments.some((a) => a.assignee === child.id))
          );

          todos = rawTodos.map((todo) => {
            let subStatus = "Pending";
            const assignments = Array.isArray(todo.assignments) ? todo.assignments : [];
            const myAssignment = assignments.find((a) => a.assignee === child.id);
            if (myAssignment) {
              subStatus = myAssignment.status;
            } else if (todo.status) {
              subStatus = todo.status;
            }
            return { ...todo, studentStatus: subStatus };
          });

          const standardDoc = await prisma.standard.findUnique({ where: { name: childClass.standard } });
          const sectionDoc = standardDoc
            ? await prisma.section.findFirst({ where: { name: childClass.section, standardId: standardDoc.id } })
            : null;

          if (standardDoc && sectionDoc) {
            const rawQuizzes = await prisma.quiz.findMany({
              where: { standardId: standardDoc.id, sectionId: sectionDoc.id },
              include: { creator: { select: { id: true, name: true } } },
              orderBy: { createdAt: "desc" },
            });

            const qSubs = await prisma.quizSubmission.findMany({ where: { studentId: child.id } });

            funActivities = rawQuizzes.map((quiz) => {
              const sub = qSubs.find((s) => s.quizId === quiz.id);
              let subStatus = "Pending";
              const now = new Date();
              if (sub) {
                subStatus = "Completed";
              } else if (now > quiz.endDate) {
                subStatus = "Closed";
              }
              return {
                ...quiz,
                createdBy: quiz.creator ? { ...quiz.creator, _id: quiz.creator.id } : quiz.createdBy,
                studentStatus: subStatus,
                submission: sub
                  ? {
                      score: sub.score,
                      totalMarks: sub.totalMarks,
                      percentage: sub.percentage,
                      submittedAt: sub.submittedAt,
                    }
                  : null,
              };
            });
          }
        }

        return {
          _id: child.id,
          id: child.id,
          name: child.name,
          className: childClass ? childClass.className : "No Class Assigned",
          attendance,
          homework,
          tests,
          projects,
          todos,
          funActivities: funActivities || [],
        };
      })
    );

    res.json({
      success: true,
      data: {
        children: childrenData,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get Student Analytics Data
// @route   GET /api/dashboard/student/analytics
// @access  Private (Student)
const getStudentAnalytics = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) {
      return res.json({
        success: true,
        data: {
          hasData: false,
          overallAverage: 0,
          bestSubject: "N/A",
          trend: 0,
          performanceOverTime: [],
          subjectAverages: [],
          skillDistribution: [],
          totalGraded: 0,
        },
      });
    }

    const studentId = req.user.id;

    // 1. Fetch Exam Marks
    const examMarks = await prisma.examMark.findMany({
      where: {
        studentId,
        marksObtained: { not: null },
      },
      include: {
        subject: { select: { id: true, name: true } },
        exam: true,
      },
    });

    // 2. Fetch Test Submissions
    const testSubmissions = await prisma.testSubmission.findMany({
      where: {
        studentId,
        status: "graded",
        marks: { not: null },
      },
      include: {
        test: {
          include: { subject: { select: { id: true, name: true } } },
        },
      },
    });

    // 3. Fetch Homework Submissions
    const homeworkSubmissions = await prisma.homeworkSubmission.findMany({
      where: {
        studentId,
        status: "approved",
        marks: { not: null },
      },
      include: {
        homework: {
          include: { subject: { select: { id: true, name: true } } },
        },
      },
    });

    const allGradedItems = [];

    // Process ExamMarks
    examMarks.forEach((em) => {
      if (!em.subject?.name) return;
      const exam = em.exam;
      let maxMarks = 100;
      if (exam && exam.schedule && Array.isArray(exam.schedule)) {
        const sched = exam.schedule.find((s) => s.subjectId === em.subject?.id);
        if (sched && sched.maxMarks) maxMarks = sched.maxMarks;
      }
      const scorePct = Math.min(100, Math.max(0, (Number(em.marksObtained) / maxMarks) * 100));
      const date = em.updatedAt || em.createdAt || new Date();
      allGradedItems.push({
        subject: em.subject.name,
        obtained: Number(em.marksObtained),
        max: maxMarks,
        pct: scorePct,
        date: new Date(date),
      });
    });

    // Process TestSubmissions
    testSubmissions.forEach((ts) => {
      const subjectName = ts.test?.subject?.name;
      if (!subjectName) return;
      const maxMarks = Number(ts.test?.maxMarks || 100);
      const scorePct = Math.min(100, Math.max(0, (Number(ts.marks) / maxMarks) * 100));
      const date = ts.reviewedAt || ts.updatedAt || ts.createdAt || new Date();
      allGradedItems.push({
        subject: subjectName,
        obtained: Number(ts.marks),
        max: maxMarks,
        pct: scorePct,
        date: new Date(date),
      });
    });

    // Process HomeworkSubmissions
    homeworkSubmissions.forEach((hs) => {
      const subjectName = hs.homework?.subject?.name;
      if (!subjectName) return;
      const maxMarks = Number(hs.maxMarks || 10);
      const scorePct = Math.min(100, Math.max(0, (Number(hs.marks) / maxMarks) * 100));
      const date = hs.reviewedAt || hs.updatedAt || hs.createdAt || new Date();
      allGradedItems.push({
        subject: subjectName,
        obtained: Number(hs.marks),
        max: maxMarks,
        pct: scorePct,
        date: new Date(date),
      });
    });

    if (allGradedItems.length === 0) {
      return res.json({
        success: true,
        data: {
          hasData: false,
          overallAverage: 0,
          bestSubject: "N/A",
          trend: 0,
          performanceOverTime: [],
          subjectAverages: [],
          skillDistribution: [],
          totalGraded: 0,
        },
      });
    }

    // 4. Subject Averages
    const subjectMap = {};
    let totalObtainedSum = 0;
    let totalMaxSum = 0;

    allGradedItems.forEach((item) => {
      if (!subjectMap[item.subject]) {
        subjectMap[item.subject] = { sumPct: 0, count: 0, sumObtained: 0, sumMax: 0 };
      }
      subjectMap[item.subject].sumPct += item.pct;
      subjectMap[item.subject].count += 1;
      subjectMap[item.subject].sumObtained += item.obtained;
      subjectMap[item.subject].sumMax += item.max;

      totalObtainedSum += item.obtained;
      totalMaxSum += item.max;
    });

    const subjectAverages = Object.keys(subjectMap).map((sub) => {
      const avgGrade = Math.round(subjectMap[sub].sumPct / subjectMap[sub].count);
      return {
        subject: sub,
        grade: avgGrade,
        max: 100,
      };
    });

    const overallAverage =
      totalMaxSum > 0
        ? Math.round((totalObtainedSum / totalMaxSum) * 100)
        : Math.round(subjectAverages.reduce((acc, s) => acc + s.grade, 0) / subjectAverages.length);

    let bestSubName = "N/A";
    let bestSubGrade = -1;
    subjectAverages.forEach((s) => {
      if (s.grade > bestSubGrade) {
        bestSubGrade = s.grade;
        bestSubName = s.subject;
      }
    });

    // 5. Performance Over Time (Grouped by Month)
    allGradedItems.sort((a, b) => a.date - b.date);
    const monthMap = {};
    const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short" });

    allGradedItems.forEach((item) => {
      const monthName = monthFormatter.format(item.date);
      if (!monthMap[monthName]) {
        monthMap[monthName] = { sumPct: 0, count: 0 };
      }
      monthMap[monthName].sumPct += item.pct;
      monthMap[monthName].count += 1;
    });

    const performanceOverTime = Object.keys(monthMap).map((month) => ({
      month,
      score: Math.round(monthMap[month].sumPct / monthMap[month].count),
    }));

    // 6. Trend calculation
    let trend = 0;
    if (performanceOverTime.length >= 2) {
      const latest = performanceOverTime[performanceOverTime.length - 1].score;
      const prev = performanceOverTime[performanceOverTime.length - 2].score;
      trend = Math.round(latest - prev);
    }

    // 7. Skill / Subject Distribution for Radar Chart
    const skillDistribution = subjectAverages.map((s) => ({
      subject: s.subject,
      A: s.grade,
      fullMark: 100,
    }));

    res.json({
      success: true,
      data: {
        hasData: true,
        overallAverage,
        bestSubject: bestSubName,
        trend,
        performanceOverTime,
        subjectAverages,
        skillDistribution,
        totalGraded: allGradedItems.length,
      },
    });
  } catch (error) {
    console.error("Error in getStudentAnalytics:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getPrincipalDashboard,
  getTeacherDashboard,
  getStudentDashboard,
  getParentDashboard,
  getStudentAnalytics
};
