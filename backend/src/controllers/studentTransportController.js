const { prisma } = require("../config/prisma");

exports.assignTransport = async (req, res) => {
  try {
    const studentId = req.body.studentId || req.body.student;
    const busId = req.body.busId || req.body.bus;
    const routeId = req.body.routeId || req.body.route;
    const pickupStopId = req.body.pickupStopId || req.body.pickupStop;
    const dropStopId = req.body.dropStopId || req.body.dropStop;

    // Check if active assignment exists
    const existing = await prisma.studentTransport.findFirst({
      where: { studentId, status: "ACTIVE" }
    });

    if (existing) {
      const updated = await prisma.studentTransport.update({
        where: { id: existing.id },
        data: { busId, routeId, pickupStopId, dropStopId },
        include: {
          bus: true,
          route: true,
          pickupStop: true,
          dropStop: true
        }
      });
      return res.status(200).json({ success: true, assignment: updated, message: "Transport updated" });
    }

    const assignment = await prisma.studentTransport.create({
      data: {
        studentId,
        busId,
        routeId,
        pickupStopId,
        dropStopId,
        status: "ACTIVE"
      },
      include: {
        bus: true,
        route: true,
        pickupStop: true,
        dropStop: true
      }
    });

    res.status(201).json({ success: true, assignment });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getStudentTransport = async (req, res) => {
  try {
    const assignment = await prisma.studentTransport.findFirst({
      where: { studentId: req.params.studentId, status: "ACTIVE" },
      include: {
        bus: { include: { driver: true } },
        route: true,
        pickupStop: true,
        dropStop: true
      }
    });

    if (!assignment) {
      return res.status(404).json({ success: false, message: "No active transport assigned" });
    }
    res.json({ success: true, assignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAllAssignments = async (req, res) => {
  try {
    const assignments = await prisma.studentTransport.findMany({
      where: { status: "ACTIVE" },
      include: {
        student: { select: { id: true, name: true, studentId: true } },
        bus: { select: { id: true, busNumber: true } },
        route: { select: { id: true, routeNumber: true } }
      }
    });
    res.json({ success: true, assignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateStudentTransport = async (req, res) => {
  try {
    const existing = await prisma.studentTransport.findFirst({
      where: { studentId: req.params.studentId, status: "ACTIVE" }
    });
    if (!existing) return res.status(404).json({ success: false, message: "Assignment not found" });

    const data = {};
    if (req.body.busId || req.body.bus) data.busId = req.body.busId || req.body.bus;
    if (req.body.routeId || req.body.route) data.routeId = req.body.routeId || req.body.route;
    if (req.body.pickupStopId || req.body.pickupStop) data.pickupStopId = req.body.pickupStopId || req.body.pickupStop;
    if (req.body.dropStopId || req.body.dropStop) data.dropStopId = req.body.dropStopId || req.body.dropStop;
    if (req.body.status) data.status = req.body.status;

    const assignment = await prisma.studentTransport.update({
      where: { id: existing.id },
      data,
      include: {
        bus: true,
        route: true,
        pickupStop: true,
        dropStop: true
      }
    });

    res.json({ success: true, assignment });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.removeStudentTransport = async (req, res) => {
  try {
    const existing = await prisma.studentTransport.findFirst({
      where: { studentId: req.params.studentId, status: "ACTIVE" }
    });
    if (!existing) return res.status(404).json({ success: false, message: "Assignment not found" });

    await prisma.studentTransport.update({
      where: { id: existing.id },
      data: { status: "INACTIVE" }
    });
    res.json({ success: true, message: "Transport assignment removed" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getMyTransport = async (req, res) => {
  try {
    const assignment = await prisma.studentTransport.findFirst({
      where: { studentId: req.user.id, status: "ACTIVE" },
      include: {
        bus: { include: { driver: true } },
        route: true,
        pickupStop: true,
        dropStop: true
      }
    });

    if (!assignment) {
      return res.status(404).json({ success: false, message: "No active transport assigned" });
    }
    res.json({ success: true, assignment });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getParentChildrenTransport = async (req, res) => {
  try {
    const parentId = req.user.id;
    const parent = await prisma.user.findUnique({
      where: { id: parentId },
      include: { children: { select: { id: true } } }
    });
    if (!parent) return res.status(404).json({ success: false, message: "Parent not found" });

    const childrenIds = parent.children.map(c => c.id);
    const assignments = await prisma.studentTransport.findMany({
      where: { studentId: { in: childrenIds }, status: "ACTIVE" },
      include: {
        student: {
          select: {
            id: true, name: true, email: true, mobileNumber: true, role: true,
            profilePic: true, status: true, studentId: true, grNumber: true
          }
        },
        bus: { include: { driver: true } },
        route: true,
        pickupStop: true,
        dropStop: true
      }
    });

    res.json({ success: true, assignments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getTransportSummary = async (req, res) => {
  try {
    const totalStudents = await prisma.user.count({ where: { role: "student", status: "active" } });
    const assignedStudents = await prisma.studentTransport.count({ where: { status: "ACTIVE" } });
    res.json({
      success: true,
      summary: {
        totalStudents,
        assignedStudents,
        notAssigned: totalStudents - assignedStudents
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
