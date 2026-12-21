const { prisma } = require("../config/prisma");

// Helper to get announcement where clause for a user
const getAnnouncementWhere = async (user) => {
  if (user.role === "student") {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: user.id } } },
    });
    if (!studentClass) return null;
    return {
      targetAudience: { has: "student" },
      OR: [{ role: "principal" }, { role: "teacher", classId: studentClass.id }],
    };
  } else if (user.role === "teacher") {
    return { targetAudience: { has: "teacher" }, role: "principal" };
  } else if (user.role === "parent") {
    return { targetAudience: { has: "parent" }, role: "principal" };
  }
  return null;
};

// @desc    Get user notifications
// @route   GET /api/notifications
// @access  Private
const getNotifications = async (req, res) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { recipientId: req.user.id },
    });

    // Fetch announcements for this user
    const annWhere = await getAnnouncementWhere(req.user);
    const announcements = annWhere ? await prisma.announcement.findMany({ where: annWhere }) : [];

    // Map announcements to notification format
    const mappedAnnouncements = announcements.map((ann) => ({
      id: ann.id,
      _id: ann.id,
      type: "announcement",
      title: ann.title,
      message: ann.message,
      createdAt: ann.createdAt,
      isRead: ann.readBy.includes(req.user.id),
      isImportant: ann.isImportant,
    }));

    // Combine and sort
    const combined = [...notifications, ...mappedAnnouncements].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );

    res.json({ success: true, data: combined });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get unread count
// @route   GET /api/notifications/unread-count
// @access  Private
const getUnreadCount = async (req, res) => {
  try {
    const notifCount = await prisma.notification.count({
      where: { recipientId: req.user.id, isRead: false },
    });

    const annWhere = await getAnnouncementWhere(req.user);
    const annCount = annWhere
      ? await prisma.announcement.count({
          where: {
            ...annWhere,
            NOT: { readBy: { has: req.user.id } },
          },
        })
      : 0;

    res.json({ success: true, count: notifCount + annCount });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark notification as read
// @route   PATCH /api/notifications/:id/read
// @access  Private
const markAsRead = async (req, res) => {
  try {
    // First try notification
    const existingNotif = await prisma.notification.findFirst({
      where: { id: req.params.id, recipientId: req.user.id },
    });

    let item = null;
    if (existingNotif) {
      item = await prisma.notification.update({
        where: { id: existingNotif.id },
        data: { isRead: true },
      });
    } else {
      // If not found, try announcement
      const ann = await prisma.announcement.findUnique({ where: { id: req.params.id } });
      if (ann) {
        if (!ann.readBy.includes(req.user.id)) {
          item = await prisma.announcement.update({
            where: { id: ann.id },
            data: { readBy: { push: req.user.id } },
          });
        } else {
          item = ann;
        }
      }
    }

    if (!item) {
      return res.status(404).json({ success: false, message: "Notification or Announcement not found" });
    }
    res.json({ success: true, data: item });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark all as read
// @route   PATCH /api/notifications/read-all
// @access  Private
const markAllAsRead = async (req, res) => {
  try {
    await prisma.notification.updateMany({
      where: { recipientId: req.user.id, isRead: false },
      data: { isRead: true },
    });

    // Mark all announcements as read
    const annWhere = await getAnnouncementWhere(req.user);
    if (annWhere) {
      const unreadAnns = await prisma.announcement.findMany({
        where: {
          ...annWhere,
          NOT: { readBy: { has: req.user.id } },
        },
      });
      await Promise.all(
        unreadAnns.map((ann) =>
          prisma.announcement.update({
            where: { id: ann.id },
            data: { readBy: { push: req.user.id } },
          })
        )
      );
    }

    res.json({ success: true, message: "All notifications and announcements marked as read" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead
};
