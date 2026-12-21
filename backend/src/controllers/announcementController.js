const { prisma } = require('../config/prisma');

exports.createAnnouncement = async (req, res) => {
  try {
    const { title, message, targetAudience, classId, isImportant } = req.body;

    if (req.user.role === 'teacher') {
      if (!classId) {
        return res.status(400).json({ success: false, message: 'Class is required for teacher announcements.' });
      }

      const cls = await prisma.class.findUnique({ where: { id: classId } });
      if (!cls || cls.teacherId !== req.user.id) {
        return res.status(403).json({ success: false, message: 'Only class teachers can create announcements for their class.' });
      }
    }

    const audienceArray = Array.isArray(targetAudience)
      ? targetAudience
      : targetAudience
        ? [targetAudience]
        : [];

    const announcement = await prisma.announcement.create({
      data: {
        title,
        message,
        createdBy: req.user.id,
        role: req.user.role,
        targetAudience: audienceArray,
        classId: req.user.role === 'teacher' ? classId : (classId || null),
        isImportant: Boolean(isImportant),
      },
    });

    // -- FCM Bulk Push Notification Logic --
    try {
      const admin = require('../config/firebaseInit');

      const userWhere = {
        status: 'active',
        fcmTokens: { isEmpty: false },
      };

      const isSingleStudent = targetAudience === 'student' || (audienceArray.length === 1 && audienceArray[0] === 'student');
      const isSingleTeacher = targetAudience === 'teacher' || (audienceArray.length === 1 && audienceArray[0] === 'teacher');
      const isSingleParent = targetAudience === 'parent' || (audienceArray.length === 1 && audienceArray[0] === 'parent');

      if (isSingleStudent) {
        userWhere.role = 'student';
        if (announcement.classId) {
          const cls = await prisma.class.findUnique({
            where: { id: announcement.classId },
            include: { students: { select: { id: true } } },
          });
          if (cls) userWhere.id = { in: cls.students.map((s) => s.id) };
        }
      } else if (isSingleTeacher) {
        userWhere.role = 'teacher';
      } else if (isSingleParent) {
        userWhere.role = 'parent';
        if (announcement.classId) {
          const cls = await prisma.class.findUnique({
            where: { id: announcement.classId },
            include: { students: { select: { id: true } } },
          });
          if (cls) userWhere.children = { some: { id: { in: cls.students.map((s) => s.id) } } };
        }
      } else {
        userWhere.role = { in: ['student', 'teacher', 'parent'] };
      }

      const usersToNotify = await prisma.user.findMany({
        where: userWhere,
        select: { fcmTokens: true },
      });
      const allTokens = [];
      usersToNotify.forEach((u) => {
        if (u.fcmTokens) {
          allTokens.push(...u.fcmTokens);
        }
      });

      if (allTokens.length > 0) {
        const payload = {
          notification: {
            title: `📣 ${title}`,
            body: message,
          },
          data: {
            type: 'announcement',
            url: '/',
          },
        };

        // FCM supports max 1000 tokens per request, so chunk it
        const chunkSize = 1000;
        for (let i = 0; i < allTokens.length; i += chunkSize) {
          const chunk = allTokens.slice(i, i + chunkSize);
          await admin.messaging().sendToDevice(chunk, payload);
        }
      }
    } catch (pushErr) {
      console.error('Announcement Push Error:', pushErr);
    }
    // -- End Push Notification Logic --

    res.status(201).json({ success: true, data: announcement });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getUnreadAnnouncements = async (req, res) => {
  try {
    const where = {
      NOT: { readBy: { has: req.user.id } },
    };

    if (req.user.role === 'student') {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: req.user.id } } },
      });
      if (!studentClass) {
        return res.status(200).json({ success: true, data: [] });
      }
      where.targetAudience = { has: 'student' };
      where.OR = [
        { role: 'principal' },
        { role: 'teacher', classId: studentClass.id },
      ];
    } else if (req.user.role === 'teacher') {
      where.targetAudience = { has: 'teacher' };
      where.role = 'principal';
    } else if (req.user.role === 'parent') {
      where.targetAudience = { has: 'parent' };
      where.role = 'principal';
    } else if (req.user.role === 'principal') {
      return res.status(200).json({ success: true, data: [] });
    }

    const announcements = await prisma.announcement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    res.status(200).json({ success: true, data: announcements });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const ann = await prisma.announcement.findUnique({ where: { id } });
    if (ann && !ann.readBy.includes(req.user.id)) {
      await prisma.announcement.update({
        where: { id },
        data: { readBy: { push: req.user.id } },
      });
    }
    res.status(200).json({ success: true, message: 'Marked as read' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getMyAnnouncements = async (req, res) => {
  try {
    const announcements = await prisma.announcement.findMany({
      where: { createdBy: req.user.id },
      include: { class: { select: { id: true, className: true, standard: true, section: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const formatted = announcements.map(({ class: cls, ...rest }) => ({
      ...rest,
      classId: cls,
    }));
    res.status(200).json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteAnnouncement = async (req, res) => {
  try {
    const announcement = await prisma.announcement.findFirst({
      where: { id: req.params.id, createdBy: req.user.id },
    });
    if (!announcement) {
      return res.status(404).json({ success: false, message: 'Announcement not found or unauthorized' });
    }
    await prisma.announcement.delete({ where: { id: req.params.id } });
    res.status(200).json({ success: true, message: 'Announcement deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
