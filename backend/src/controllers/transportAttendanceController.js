const { prisma } = require("../config/prisma");

// Mark transport attendance for a specific student, bus, route, and date
exports.markAttendance = async (req, res) => {
  try {
    const { studentId, busId, routeId, date, event, status } = req.body;

    // Validate assignment
    const assignment = await prisma.studentTransport.findFirst({
      where: { studentId, status: "ACTIVE" }
    });
    if (!assignment) {
      return res.status(400).json({ success: false, message: "Student is not assigned to any transport" });
    }

    if (assignment.busId !== busId) {
      return res.status(400).json({ success: false, message: "Student is not assigned to this bus" });
    }

    // Find or prepare attendance record for this date
    let attendance = await prisma.transportAttendance.findUnique({
      where: { studentId_date: { studentId, date } }
    });

    const now = new Date();
    const updateData = { markedBy: req.user.id };

    switch (event) {
      case "MORNING_BOARDING":
        if (attendance && attendance.morningBoarding !== "NOT_MARKED" && attendance.morningBoarding === status) {
          return res.status(409).json({ success: false, message: `Already marked as ${status}` });
        }
        updateData.morningBoarding = status;
        updateData.morningBoardingTime = now;
        break;
      case "SCHOOL_ARRIVAL":
        if (attendance && attendance.schoolArrival !== "NOT_MARKED" && attendance.schoolArrival === status) {
          return res.status(409).json({ success: false, message: `Already marked as ${status}` });
        }
        updateData.schoolArrival = status;
        updateData.schoolArrivalTime = now;
        break;
      case "EVENING_BOARDING":
        if (attendance && attendance.eveningBoarding !== "NOT_MARKED" && attendance.eveningBoarding === status) {
          return res.status(409).json({ success: false, message: `Already marked as ${status}` });
        }
        updateData.eveningBoarding = status;
        updateData.eveningBoardingTime = now;
        break;
      case "HOME_DROP":
        if (attendance && attendance.homeDrop !== "NOT_MARKED" && attendance.homeDrop === status) {
          return res.status(409).json({ success: false, message: `Already marked as ${status}` });
        }
        updateData.homeDrop = status;
        updateData.homeDropTime = now;
        break;
      default:
        return res.status(400).json({ success: false, message: "Invalid event" });
    }

    if (attendance) {
      attendance = await prisma.transportAttendance.update({
        where: { id: attendance.id },
        data: updateData
      });
    } else {
      attendance = await prisma.transportAttendance.create({
        data: {
          studentId,
          busId,
          routeId: routeId || assignment.routeId,
          date,
          ...updateData
        }
      });
    }

    res.json({ success: true, attendance });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get attendance for a bus on a specific date
exports.getBusAttendance = async (req, res) => {
  try {
    const { busId, date } = req.query;
    if (!busId || !date) {
      return res.status(400).json({ success: false, message: "Bus ID and date are required" });
    }

    // Get all assigned students to this bus
    const assignments = await prisma.studentTransport.findMany({
      where: { busId, status: "ACTIVE" },
      include: {
        student: { select: { id: true, name: true, studentId: true, profilePic: true } },
        pickupStop: { select: { id: true, name: true } },
        dropStop: { select: { id: true, name: true } }
      }
    });

    const attendances = await prisma.transportAttendance.findMany({
      where: { busId, date }
    });

    const result = assignments.map(assignment => {
      const att = attendances.find(a => a.studentId === assignment.studentId);
      return {
        assignment,
        attendance: att || null
      };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get a specific student's transport attendance history
exports.getStudentHistory = async (req, res) => {
  try {
    const { studentId } = req.params;

    // Authorization check
    if (req.user.role === "student" && req.user.id !== studentId) {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }

    if (req.user.role === "parent") {
      const parent = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      if (!parent || !parent.children.some(c => c.id === studentId)) {
        return res.status(403).json({ success: false, message: "Forbidden: Not your child" });
      }
    }

    const limit = parseInt(req.query.limit) || 30;
    const history = await prisma.transportAttendance.findMany({
      where: { studentId },
      orderBy: { date: "desc" },
      take: limit,
      include: {
        bus: { select: { id: true, busNumber: true } },
        route: { select: { id: true, routeNumber: true } }
      }
    });

    res.json({ success: true, history });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get today's attendance for a specific student (or logged in student)
exports.getTodayStudentAttendance = async (req, res) => {
  try {
    const studentId = req.params.studentId || req.user.id;

    // Authorization check
    if (req.user.role === "student" && req.user.id !== String(studentId)) {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }

    if (req.user.role === "parent" || req.user.role === "parents") {
      const parent = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      if (!parent || !parent.children.some(c => c.id === String(studentId))) {
        return res.status(403).json({ success: false, message: "Forbidden: Not your child" });
      }
    }

    const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD local logic

    const attendance = await prisma.transportAttendance.findUnique({
      where: { studentId_date: { studentId, date: today } },
      include: {
        bus: { select: { id: true, busNumber: true } },
        route: { select: { id: true, routeNumber: true } }
      }
    });

    res.json({ success: true, attendance });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get transport attendance summary for Principal
exports.getSummary = async (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().split("T")[0];

    const activeAssignmentsCount = await prisma.studentTransport.count({ where: { status: "ACTIVE" } });
    const attendances = await prisma.transportAttendance.findMany({ where: { date } });

    let morningBoarded = 0;
    let morningNotBoarded = 0;
    let eveningBoarded = 0;
    let eveningNotBoarded = 0;

    attendances.forEach(att => {
      if (att.morningBoarding === "BOARDED") morningBoarded++;
      else if (att.morningBoarding === "NOT_BOARDED") morningNotBoarded++;

      if (att.eveningBoarding === "BOARDED") eveningBoarded++;
      else if (att.eveningBoarding === "NOT_BOARDED") eveningNotBoarded++;
    });

    const summary = {
      date,
      totalAssigned: activeAssignmentsCount,
      morningBoarded,
      morningNotBoarded,
      morningNotMarked: activeAssignmentsCount - (morningBoarded + morningNotBoarded),
      eveningBoarded,
      eveningNotBoarded,
      eveningNotMarked: activeAssignmentsCount - (eveningBoarded + eveningNotBoarded),
    };

    res.json({ success: true, summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get bus-wise summary for Principal
exports.getBusWiseSummary = async (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().split("T")[0];

    const activeAssignments = await prisma.studentTransport.findMany({
      where: { status: "ACTIVE" },
      include: { bus: { select: { id: true, busNumber: true } } }
    });
    const attendances = await prisma.transportAttendance.findMany({
      where: { date },
      include: { bus: { select: { id: true, busNumber: true } } }
    });

    const busStats = {};

    activeAssignments.forEach(a => {
      if (!a.bus) return;
      const busId = a.bus.id;
      if (!busStats[busId]) {
        busStats[busId] = {
          busId,
          busNumber: a.bus.busNumber,
          totalStudents: 0,
          morningBoarded: 0,
          eveningBoarded: 0
        };
      }
      busStats[busId].totalStudents++;
    });

    attendances.forEach(att => {
      if (!att.bus) return;
      const busId = att.bus.id;
      if (busStats[busId]) {
        if (att.morningBoarding === "BOARDED") busStats[busId].morningBoarded++;
        if (att.eveningBoarding === "BOARDED") busStats[busId].eveningBoarded++;
      }
    });

    res.json({ success: true, busSummary: Object.values(busStats) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
