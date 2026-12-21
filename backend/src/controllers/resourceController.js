const { prisma } = require('../config/prisma');

exports.getStudentResources = async (req, res) => {
  try {
    const studentClass = await prisma.class.findFirst({
      where: { students: { some: { id: req.user.id } } },
    });
    if (!studentClass) return res.json({ success: true, data: [] });

    const resources = await prisma.resource.findMany({
      where: { classId: studentClass.id },
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = resources.map(({ subject, teacher, ...rest }) => ({
      ...rest,
      subjectId: subject,
      teacherId: teacher,
    }));

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
