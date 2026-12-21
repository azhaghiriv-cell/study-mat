const { prisma } = require("../config/prisma");

// @desc    Get chat history for a room
// @route   GET /api/chat/:roomId
// @access  Private
const getChatHistory = async (req, res) => {
  try {
    const { roomId } = req.params;

    // Check authorization for class chats
    if (roomId.startsWith("class_")) {
      const classId = roomId.split("_")[1];
      const classDoc = await prisma.class.findUnique({
        where: { id: classId },
        include: { students: { select: { id: true } } },
      });
      if (!classDoc) return res.status(404).json({ success: false, message: "Class not found" });

      if (req.user.role === "student") {
        if (!classDoc.students.some((s) => s.id === req.user.id)) {
          return res.status(403).json({ success: false, message: "Not in this class" });
        }
      } else if (req.user.role === "teacher") {
        if (classDoc.teacherId && classDoc.teacherId === req.user.id) {
          // class teacher, authorized
        } else {
          // Check if assigned subject teacher
          const standard = await prisma.standard.findUnique({ where: { name: classDoc.standard } });
          const section = standard
            ? await prisma.section.findFirst({ where: { name: classDoc.section, standardId: standard.id } })
            : null;

          if (!standard || !section) {
            return res.status(403).json({ success: false, message: "Not authorized for this class" });
          }

          const assignment = await prisma.teacherAssignment.findFirst({
            where: {
              teacherId: req.user.id,
              standardId: standard.id,
              sectionId: section.id,
            },
          });

          if (!assignment) {
            return res.status(403).json({ success: false, message: "Not assigned to this class" });
          }
        }
      }
    }

    const messages = await prisma.message.findMany({
      where: { roomId },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    res.json({ success: true, data: messages });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getChatHistory
};
