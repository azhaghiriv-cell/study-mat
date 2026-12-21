const { prisma } = require("../config/prisma");

// --- STANDARDS ---

exports.createStandard = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ success: false, message: "Standard name is required" });

    const standardExists = await prisma.standard.findUnique({ where: { name } });
    if (standardExists) return res.status(400).json({ success: false, message: "Standard already exists" });

    const standard = await prisma.standard.create({
      data: { name, createdBy: req.user.id },
    });
    res.status(201).json({ success: true, message: "Standard created successfully", data: standard });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getStandards = async (req, res) => {
  try {
    const standards = await prisma.standard.findMany({
      include: {
        creator: { select: { id: true, name: true } },
        sections: true,
      },
    });
    const standardsWithSections = standards.map(({ creator, ...std }) => ({
      ...std,
      createdBy: creator || std.createdBy,
    }));
    res.json({ success: true, data: standardsWithSections });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateStandard = async (req, res) => {
  try {
    const { name } = req.body;
    const existing = await prisma.standard.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Standard not found" });

    const standard = await prisma.standard.update({
      where: { id: req.params.id },
      data: { name },
    });
    res.json({ success: true, message: "Standard updated", data: standard });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteStandard = async (req, res) => {
  try {
    const standard = await prisma.standard.findUnique({
      where: { id: req.params.id },
      include: { sections: true },
    });
    if (!standard) return res.status(404).json({ success: false, message: "Standard not found" });

    // Delete corresponding Class documents and Teacher Assignments
    for (const sec of standard.sections) {
      await prisma.class.deleteMany({
        where: { standard: standard.name, section: sec.name },
      });
      await prisma.teacherAssignment.deleteMany({
        where: { sectionId: sec.id },
      });
    }

    // Delete all sections
    await prisma.section.deleteMany({ where: { standardId: standard.id } });

    // Delete the standard itself
    await prisma.standard.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Standard and its sections deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- SECTIONS ---

exports.createSection = async (req, res) => {
  try {
    const { name, standardId } = req.body;
    if (!name || !standardId) return res.status(400).json({ success: false, message: "Name and Standard ID are required" });

    const standardExists = await prisma.standard.findUnique({ where: { id: standardId } });
    if (!standardExists) return res.status(404).json({ success: false, message: "Standard not found" });

    const sectionExists = await prisma.section.findFirst({ where: { name, standardId } });
    if (sectionExists) return res.status(400).json({ success: false, message: "Section already exists in this standard" });

    const section = await prisma.section.create({
      data: { name, standardId, createdBy: req.user.id },
    });

    // Also create the Class representation so students can register for it
    await prisma.class.create({
      data: {
        standard: standardExists.name,
        standardId: standardExists.id,
        section: name,
        sectionId: section.id,
        className: `${standardExists.name} - ${name}`,
        status: "active",
      },
    });

    res.status(201).json({ success: true, message: "Section created successfully", data: section });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateSection = async (req, res) => {
  try {
    const { name } = req.body;
    const existing = await prisma.section.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Section not found" });

    const section = await prisma.section.update({
      where: { id: req.params.id },
      data: { name },
    });
    res.json({ success: true, message: "Section updated", data: section });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteSection = async (req, res) => {
  try {
    const section = await prisma.section.findUnique({
      where: { id: req.params.id },
      include: { standard: true },
    });
    if (!section) return res.status(404).json({ success: false, message: "Section not found" });

    // Also delete the corresponding Class document and Teacher Assignment
    if (section.standard) {
      await prisma.class.deleteMany({
        where: {
          standard: section.standard.name,
          section: section.name,
        },
      });
    }

    await prisma.teacherAssignment.deleteMany({ where: { sectionId: section.id } });

    await prisma.section.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Section deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
