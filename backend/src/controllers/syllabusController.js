const { prisma } = require('../config/prisma');
const { getIo } = require('../utils/socket');

// Helper to get active academic year
const getActiveAcademicYear = async () => {
  return await prisma.academicYear.findFirst({ where: { status: 'active' } });
};

exports.getTeacherSyllabus = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const assignments = await prisma.teacherAssignment.findMany({
      where: { teacherId: req.user.id },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } }
      }
    });

    const activeYear = await getActiveAcademicYear();
    const result = [];

    for (const assignment of assignments) {
      if (!assignment.standard || !assignment.section) continue;

      const className = `${assignment.standard.name} - ${assignment.section.name}`;
      let classDoc = await prisma.class.findFirst({ where: { className } });
      if (!classDoc) {
        classDoc = await prisma.class.findFirst({
          where: { standard: assignment.standard.name, section: assignment.section.name }
        });
      }
      if (!classDoc) continue;

      const subj = assignment.subject || (assignment.isClassTeacher ? "Class Teacher" : null);
      if (!subj) continue;

      const where = {
        classId: classDoc.id,
        subject: subj
      };
      if (activeYear) {
        where.academicYearId = activeYear.id;
      }

      const chapters = await prisma.syllabusChapter.findMany({ where });
      const total = chapters.length;
      const completed = chapters.filter(c => c.status === 'Completed').length;

      result.push({
        assignmentId: assignment.id,
        classId: classDoc.id,
        className: classDoc.className,
        subject: subj,
        progress: {
          total,
          completed,
          pending: total - completed,
          percentage: total > 0 ? Math.round((completed / total) * 100) : 0
        }
      });
    }

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getSyllabusChapters = async (req, res) => {
  try {
    const { classId, subjectId: subject } = req.params;
    const activeYear = await getActiveAcademicYear();

    if (req.user.role === 'teacher') {
      const classDoc = await prisma.class.findUnique({ where: { id: classId } });
      if (!classDoc) return res.status(404).json({ success: false, message: 'Class not found' });

      const teacherAssignments = await prisma.teacherAssignment.findMany({
        where: { teacherId: req.user.id },
        include: {
          standard: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } }
        }
      });

      const isAssigned = teacherAssignments.some(a => {
        if (!a.standard || !a.section) return false;
        const matchClass = (a.standard.name === classDoc.standard && a.section.name === classDoc.section) ||
                           (`${a.standard.name} - ${a.section.name}` === classDoc.className);
        if (!matchClass) return false;
        if (a.isClassTeacher) return true;
        if (a.subject === subject) return true;
        if (!a.subject && subject === 'Class Teacher') return true;
        return false;
      });

      if (!isAssigned) {
        return res.status(403).json({ success: false, message: 'You are not assigned to this class and subject.' });
      }
    }

    const where = {
      classId,
      subject
    };
    if (activeYear) {
      where.academicYearId = activeYear.id;
    }

    const chapters = await prisma.syllabusChapter.findMany({
      where,
      orderBy: { chapterNumber: 'asc' },
      include: { completer: { select: { id: true, name: true } } }
    });

    const formatted = chapters.map(c => ({
      ...c,
      completedBy: c.completer ? { ...c.completer, _id: c.completer.id } : c.completedBy
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createChapter = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });

    const { classId, subject, chapterNumber, chapterTitle, description, learningObjectives, estimatedCompletionDate, referenceMaterials } = req.body;
    const activeYear = await getActiveAcademicYear();

    const classDoc = await prisma.class.findUnique({ where: { id: classId } });
    if (!classDoc) return res.status(404).json({ success: false, message: 'Class not found' });

    const teacherAssignments = await prisma.teacherAssignment.findMany({
      where: { teacherId: req.user.id },
      include: {
        standard: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } }
      }
    });

    const isAssigned = teacherAssignments.some(a => {
      if (!a.standard || !a.section) return false;
      const matchClass = (a.standard.name === classDoc.standard && a.section.name === classDoc.section) ||
                         (`${a.standard.name} - ${a.section.name}` === classDoc.className);
      if (!matchClass) return false;
      if (a.isClassTeacher) return true;
      if (a.subject === subject) return true;
      if (!a.subject && subject === 'Class Teacher') return true;
      return false;
    });

    if (!isAssigned) return res.status(403).json({ success: false, message: 'Unauthorized for this class and subject.' });

    const newChapter = await prisma.syllabusChapter.create({
      data: {
        schoolId: req.user.schoolId,
        classId,
        subject,
        academicYearId: activeYear?.id,
        chapterNumber: Number(chapterNumber),
        chapterTitle,
        description,
        learningObjectives,
        estimatedCompletionDate: estimatedCompletionDate ? new Date(estimatedCompletionDate) : null,
        referenceMaterials,
        createdBy: req.user.id
      }
    });

    res.status(201).json({ success: true, data: newChapter });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(400).json({ success: false, message: 'Chapter number already exists for this subject.' });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateChapter = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const chapter = await prisma.syllabusChapter.findUnique({ where: { id: req.params.chapterId } });
    if (!chapter) return res.status(404).json({ success: false, message: 'Not found' });

    const { chapterNumber, chapterTitle, description, learningObjectives, estimatedCompletionDate, referenceMaterials, status } = req.body;
    const updateData = {};
    if (chapterNumber !== undefined) updateData.chapterNumber = Number(chapterNumber);
    if (chapterTitle !== undefined) updateData.chapterTitle = chapterTitle;
    if (description !== undefined) updateData.description = description;
    if (learningObjectives !== undefined) updateData.learningObjectives = learningObjectives;
    if (estimatedCompletionDate !== undefined) updateData.estimatedCompletionDate = estimatedCompletionDate ? new Date(estimatedCompletionDate) : null;
    if (referenceMaterials !== undefined) updateData.referenceMaterials = referenceMaterials;
    if (status !== undefined) updateData.status = status;

    const updated = await prisma.syllabusChapter.update({
      where: { id: chapter.id },
      data: updateData
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateChapterStatus = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });
    const chapter = await prisma.syllabusChapter.findUnique({ where: { id: req.params.chapterId } });
    if (!chapter) return res.status(404).json({ success: false, message: 'Not found' });

    const updateData = { status: req.body.status };
    if (req.body.status === 'Completed') {
      updateData.completedAt = new Date();
      updateData.completedBy = req.user.id;
    } else {
      updateData.completedAt = null;
      updateData.completedBy = null;
    }

    const updated = await prisma.syllabusChapter.update({
      where: { id: chapter.id },
      data: updateData
    });

    const io = getIo();
    if (io) {
      io.emit('syllabus_updated', { classId: updated.classId, subject: updated.subject });
    }

    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteChapter = async (req, res) => {
  try {
    if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Unauthorized' });
    await prisma.syllabusChapter.delete({ where: { id: req.params.chapterId } });
    res.json({ success: true, message: 'Deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getStudentSyllabusProgress = async (req, res) => {
  try {
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.status(404).json({ success: false, message: 'No active academic year' });

    const enrollment = await prisma.enrollment.findUnique({
      where: {
        studentId_academicYearId: {
          studentId: req.user.id,
          academicYearId: activeYear.id
        }
      }
    });
    if (!enrollment) return res.status(404).json({ success: false, message: 'Not enrolled in current year' });

    const chapters = await prisma.syllabusChapter.findMany({
      where: { classId: enrollment.classId, academicYearId: activeYear.id }
    });

    const totalChaptersOverall = chapters.length;
    let completedOverall = 0;

    const subjectMap = {};
    for (const c of chapters) {
      if (!subjectMap[c.subject]) {
        subjectMap[c.subject] = { subject: c.subject, total: 0, completed: 0, pending: 0, percentage: 0 };
      }
      subjectMap[c.subject].total++;
      if (c.status === 'Completed') {
        subjectMap[c.subject].completed++;
        completedOverall++;
      }
    }

    const subjects = Object.values(subjectMap).map(s => {
      s.pending = s.total - s.completed;
      s.percentage = s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0;
      return s;
    });

    res.json({
      success: true,
      data: {
        subjects,
        overall: {
          total: totalChaptersOverall,
          completed: completedOverall,
          pending: totalChaptersOverall - completedOverall,
          percentage: totalChaptersOverall > 0 ? Math.round((completedOverall / totalChaptersOverall) * 100) : 0
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getSubjectSyllabus = async (req, res) => {
  try {
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.status(404).json({ success: false, message: 'No active academic year' });

    const enrollment = await prisma.enrollment.findUnique({
      where: {
        studentId_academicYearId: {
          studentId: req.user.id,
          academicYearId: activeYear.id
        }
      }
    });
    if (!enrollment) return res.status(404).json({ success: false, message: 'Not enrolled' });

    const chapters = await prisma.syllabusChapter.findMany({
      where: {
        classId: enrollment.classId,
        subject: req.params.subjectId,
        academicYearId: activeYear.id
      },
      orderBy: { chapterNumber: 'asc' }
    });

    res.json({ success: true, data: chapters });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getParentSyllabusProgress = async (req, res) => {
  try {
    const studentId = req.params.studentId;

    const parent = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { children: { select: { id: true } } }
    });
    if (!parent || parent.role !== 'parent') return res.status(403).json({ success: false, message: 'Unauthorized' });
    if (!parent.children.some(c => c.id === studentId)) {
      return res.status(403).json({ success: false, message: 'Not your child' });
    }

    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return res.status(404).json({ success: false, message: 'No active academic year' });

    const enrollment = await prisma.enrollment.findUnique({
      where: {
        studentId_academicYearId: {
          studentId,
          academicYearId: activeYear.id
        }
      }
    });
    if (!enrollment) return res.status(404).json({ success: false, message: 'Child not enrolled in current year' });

    const chapters = await prisma.syllabusChapter.findMany({
      where: { classId: enrollment.classId, academicYearId: activeYear.id },
      orderBy: { chapterNumber: 'asc' }
    });

    const totalChaptersOverall = chapters.length;
    let completedOverall = 0;

    const subjectMap = {};
    for (const c of chapters) {
      if (!subjectMap[c.subject]) {
        subjectMap[c.subject] = { subject: c.subject, total: 0, completed: 0, pending: 0, percentage: 0, chapters: [] };
      }
      subjectMap[c.subject].total++;
      if (c.status === 'Completed') {
        subjectMap[c.subject].completed++;
        completedOverall++;
      }
      subjectMap[c.subject].chapters.push(c);
    }

    const subjects = Object.values(subjectMap).map(s => {
      s.pending = s.total - s.completed;
      s.percentage = s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0;
      return s;
    });

    res.json({
      success: true,
      data: {
        subjects,
        overall: {
          total: totalChaptersOverall,
          completed: completedOverall,
          pending: totalChaptersOverall - completedOverall,
          percentage: totalChaptersOverall > 0 ? Math.round((completedOverall / totalChaptersOverall) * 100) : 0
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
