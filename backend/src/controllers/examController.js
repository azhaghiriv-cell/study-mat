const { prisma } = require('../config/prisma');

const getActiveAcademicYear = async () => {
  return await prisma.academicYear.findFirst({ where: { status: 'active' } });
};

const populateExamSchedules = async (exams) => {
  const list = Array.isArray(exams) ? exams : [exams];
  const subjectIds = new Set();
  for (const exam of list) {
    if (!exam || !Array.isArray(exam.schedule)) continue;
    for (const s of exam.schedule) {
      const sid = typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.id || s.subjectId._id : s.subjectId;
      if (sid) subjectIds.add(String(sid));
    }
  }

  let subjectMap = new Map();
  if (subjectIds.size > 0) {
    const subjects = await prisma.subject.findMany({
      where: { id: { in: Array.from(subjectIds) } },
      select: { id: true, name: true, code: true },
    });
    subjectMap = new Map(subjects.map((sub) => [sub.id, sub]));
  }

  const mapped = list.map((exam) => {
    if (!exam) return exam;
    const { academicYear, class: cls, section, ...rest } = exam;
    const schedule = Array.isArray(exam.schedule)
      ? exam.schedule.map((s) => {
          const sid = typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.id || s.subjectId._id : s.subjectId;
          const sub = sid ? subjectMap.get(String(sid)) : null;
          return {
            ...s,
            subjectId: sub || s.subjectId,
          };
        })
      : exam.schedule;

    return {
      ...rest,
      schedule,
      ...(academicYear !== undefined ? { academicYearId: academicYear } : {}),
      ...(cls !== undefined ? { classId: cls } : {}),
      ...(section !== undefined ? { sectionId: section } : {}),
    };
  });

  return Array.isArray(exams) ? mapped : mapped[0];
};

// ---------------- Principal Endpoints ---------------- //

exports.createExam = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const { academicYearId, classId, sectionId, examName, examType, instructions, schedule } = req.body;

    // Check overlapping or duplicate subjects in schedule
    const subjectIds = schedule.map((s) => s.subjectId.toString());
    if (new Set(subjectIds).size !== subjectIds.length) {
      return res.status(400).json({ success: false, message: 'Duplicate subjects are not allowed in the same exam.' });
    }

    const newExam = await prisma.exam.create({
      data: {
        schoolId: req.user.schoolId || req.user.id,
        academicYearId,
        classId,
        sectionId,
        examName,
        examType,
        instructions: instructions || null,
        status: 'draft',
        schedule,
        createdBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, data: newExam });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getExams = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const exams = await prisma.exam.findMany({
      where: { schoolId: req.user.schoolId || req.user.id },
      include: {
        academicYear: { select: { id: true, name: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
        section: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const populated = await populateExamSchedules(exams);
    res.json({ success: true, data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getExamById = async (req, res) => {
  try {
    const exam = await prisma.exam.findUnique({
      where: { id: req.params.examId },
      include: {
        academicYear: { select: { id: true, name: true } },
        class: { select: { id: true, className: true, standard: true, section: true } },
        section: { select: { id: true, name: true } },
      },
    });

    if (!exam) return res.status(404).json({ success: false, message: 'Exam not found' });

    // Quick auth check for school
    if (exam.schoolId && exam.schoolId !== (req.user.schoolId || req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const populated = await populateExamSchedules(exam);
    res.json({ success: true, data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateExam = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const { examName, examType, instructions, schedule } = req.body;

    const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
    if (!exam) return res.status(404).json({ success: false, message: 'Exam not found' });
    if (exam.status === 'cancelled') return res.status(400).json({ success: false, message: 'Cannot edit cancelled exam' });

    const updateData = {
      examName: examName || exam.examName,
      examType: examType || exam.examType,
      instructions: instructions !== undefined ? instructions : exam.instructions,
    };
    if (schedule) {
      const subjectIds = schedule.map((s) => s.subjectId.toString());
      if (new Set(subjectIds).size !== subjectIds.length) {
        return res.status(400).json({ success: false, message: 'Duplicate subjects are not allowed.' });
      }
      updateData.schedule = schedule;
    }

    const updated = await prisma.exam.update({
      where: { id: req.params.examId },
      data: updateData,
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.publishExam = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
    if (!exam) return res.status(404).json({ success: false, message: 'Exam not found' });

    const updated = await prisma.exam.update({
      where: { id: req.params.examId },
      data: {
        status: 'published',
        publishedAt: new Date(),
      },
    });

    // Trigger Notification ideally...
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.cancelExam = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
    if (!exam) return res.status(404).json({ success: false, message: 'Exam not found' });

    const updated = await prisma.exam.update({
      where: { id: req.params.examId },
      data: { status: 'cancelled' },
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteExam = async (req, res) => {
  try {
    if (req.user.role !== 'principal') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
    if (!exam) return res.status(404).json({ success: false, message: 'Exam not found' });

    if (exam.status !== 'draft') {
      return res.status(400).json({ success: false, message: 'Only draft exams can be deleted' });
    }

    await prisma.exam.delete({ where: { id: req.params.examId } });
    res.json({ success: true, message: 'Exam deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ---------------- Teacher Endpoints ---------------- //

exports.getTeacherExams = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.json({ success: true, data: [] });

    // Find teacher's assigned classes/sections
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId: req.user.id },
      include: { standard: true, section: true },
    });

    const classIds = [];
    for (const a of assignments) {
      if (a.standard && a.section) {
        const c = await prisma.class.findFirst({
          where: { className: `${a.standard.name} - ${a.section.name}` },
        });
        if (c && !classIds.includes(c.id)) {
          classIds.push(c.id);
        }
      }
    }

    if (classIds.length === 0) return res.json({ success: true, data: [] });

    const exams = await prisma.exam.findMany({
      where: {
        academicYearId: activeYear.id,
        classId: { in: classIds },
        status: { not: 'draft' },
      },
      include: { class: { select: { id: true, className: true } } },
    });

    const populated = await populateExamSchedules(exams);
    res.json({ success: true, data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ---------------- Student Endpoints ---------------- //

exports.getStudentExams = async (req, res) => {
  try {
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.json({ success: true, data: [] });

    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId: req.user.id, academicYearId: activeYear.id },
    });
    if (!enrollment) return res.json({ success: true, data: [] });

    const exams = await prisma.exam.findMany({
      where: {
        classId: enrollment.classId,
        status: { not: 'draft' },
      },
    });

    const populated = await populateExamSchedules(exams);
    res.json({ success: true, data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ---------------- Parent Endpoints ---------------- //

exports.getParentChildExams = async (req, res) => {
  try {
    const { studentId } = req.params;
    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } },
    });
    if (!parent || parent.role !== 'parent' || !parent.children.some((c) => c.id === studentId)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.json({ success: true, data: [] });

    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId, academicYearId: activeYear.id },
    });
    if (!enrollment) return res.json({ success: true, data: [] });

    const exams = await prisma.exam.findMany({
      where: {
        classId: enrollment.classId,
        status: { not: 'draft' },
      },
    });

    const populated = await populateExamSchedules(exams);
    res.json({ success: true, data: populated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.enterMarks = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const { subjectId, marks, status } = req.body;

    const exam = await prisma.exam.findUnique({ where: { id: req.params.examId } });
    if (!exam || exam.status === 'cancelled' || exam.status === 'draft') {
      return res.status(404).json({ success: false, message: 'Exam not found or unavailable' });
    }

    const classDoc = await prisma.class.findUnique({ where: { id: exam.classId } });
    const [standardName, sectionName] = classDoc.className.split(' - ');
    const std = await prisma.standard.findUnique({ where: { name: standardName } });
    let sec = null;
    if (std) sec = await prisma.section.findFirst({ where: { name: sectionName, standardId: std.id } });
    const subject = await prisma.subject.findUnique({ where: { id: subjectId } });

    const isAssigned = std && sec && subject
      ? await prisma.teacherAssignment.findFirst({
          where: {
            teacherId: req.user.id,
            standardId: std.id,
            sectionId: sec.id,
            subject: subject.name,
          },
        })
      : null;

    const isClassTeacher = std && sec
      ? await prisma.teacherAssignment.findFirst({
          where: {
            teacherId: req.user.id,
            standardId: std.id,
            sectionId: sec.id,
            isClassTeacher: true,
          },
        })
      : null;

    if (!isAssigned && !isClassTeacher) {
      return res.status(403).json({ success: false, message: 'Unauthorized for this subject' });
    }

    if (Array.isArray(marks) && marks.length > 0) {
      await prisma.$transaction(
        marks.map((m) =>
          prisma.examMark.upsert({
            where: {
              examId_subjectId_studentId: {
                examId: exam.id,
                subjectId,
                studentId: m.studentId,
              },
            },
            update: {
              teacherId: req.user.id,
              marksObtained: m.marksObtained !== undefined && m.marksObtained !== null && m.marksObtained !== '' ? Number(m.marksObtained) : null,
              isAbsent: Boolean(m.isAbsent),
              remarks: m.remarks || null,
              status: status || 'draft',
            },
            create: {
              examId: exam.id,
              subjectId,
              studentId: m.studentId,
              teacherId: req.user.id,
              marksObtained: m.marksObtained !== undefined && m.marksObtained !== null && m.marksObtained !== '' ? Number(m.marksObtained) : null,
              isAbsent: Boolean(m.isAbsent),
              remarks: m.remarks || null,
              status: status || 'draft',
            },
          })
        )
      );
    }

    res.json({ success: true, message: 'Marks saved successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getExamMarks = async (req, res) => {
  try {
    const { subjectId } = req.query;
    if (!subjectId) return res.status(400).json({ success: false, message: 'Subject ID is required' });

    const marks = await prisma.examMark.findMany({
      where: { examId: req.params.examId, subjectId },
      include: { student: { select: { id: true, name: true, studentId: true } } },
    });
    const formatted = marks.map(({ student, ...rest }) => ({
      ...rest,
      studentId: student,
    }));
    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getStudentReportCard = async (req, res) => {
  try {
    const studentId = req.user.id;
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.json({ success: true, data: [] });

    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId, academicYearId: activeYear.id },
    });
    if (!enrollment) return res.json({ success: true, data: [] });

    const rawExams = await prisma.exam.findMany({
      where: {
        classId: enrollment.classId,
        status: 'published',
      },
    });
    const exams = await populateExamSchedules(rawExams);
    const marks = await prisma.examMark.findMany({
      where: { studentId, status: 'submitted' },
    });

    const reportCard = exams.map((exam) => {
      const examMarks = marks.filter((m) => m.examId === exam.id);
      const subjects = (exam.schedule || []).map((s) => {
        const sid = typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.id : s.subjectId;
        const mark = examMarks.find((m) => m.subjectId === sid);
        return {
          subjectId: sid,
          subject: typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.name : '',
          maxMarks: s.maxMarks,
          passingMarks: s.passingMarks,
          marksObtained: mark ? mark.marksObtained : null,
          isAbsent: mark ? mark.isAbsent : false,
          remarks: mark ? mark.remarks : '',
        };
      });
      return { _id: exam.id, id: exam.id, examName: exam.examName, examType: exam.examType, subjects };
    });

    res.json({ success: true, data: reportCard });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getParentChildReportCard = async (req, res) => {
  try {
    const { studentId } = req.params;
    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } },
    });
    if (!parent || parent.role !== 'parent' || !parent.children.some((c) => c.id === studentId)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.json({ success: true, data: [] });

    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId, academicYearId: activeYear.id },
    });
    if (!enrollment) return res.json({ success: true, data: [] });

    const rawExams = await prisma.exam.findMany({
      where: {
        classId: enrollment.classId,
        status: 'published',
      },
    });
    const exams = await populateExamSchedules(rawExams);
    const marks = await prisma.examMark.findMany({
      where: { studentId, status: 'submitted' },
    });

    const reportCard = exams.map((exam) => {
      const examMarks = marks.filter((m) => m.examId === exam.id);
      const subjects = (exam.schedule || []).map((s) => {
        const sid = typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.id : s.subjectId;
        const mark = examMarks.find((m) => m.subjectId === sid);
        return {
          subjectId: sid,
          subject: typeof s.subjectId === 'object' && s.subjectId !== null ? s.subjectId.name : '',
          maxMarks: s.maxMarks,
          passingMarks: s.passingMarks,
          marksObtained: mark ? mark.marksObtained : null,
          isAbsent: mark ? mark.isAbsent : false,
          remarks: mark ? mark.remarks : '',
        };
      });
      return { _id: exam.id, id: exam.id, examName: exam.examName, examType: exam.examType, subjects };
    });

    res.json({ success: true, data: reportCard });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

