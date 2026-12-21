const { prisma } = require("../config/prisma");
const { getIo } = require("../utils/socket");

// Start tracking session
exports.startTrip = async (req, res) => {
  try {
    const { busId, routeId } = req.body;

    const bus = await prisma.bus.findUnique({ where: { id: busId } });
    if (!bus) return res.status(404).json({ success: false, message: "Bus not found" });

    // Check if an active session already exists for this bus
    let session = await prisma.busTrackingSession.findFirst({
      where: { busId, status: "ACTIVE" }
    });
    if (session) {
      return res.status(400).json({ success: false, message: "Tracking session is already active for this bus", sessionId: session.id });
    }

    session = await prisma.busTrackingSession.create({
      data: {
        busId,
        driverId: req.user.id,
        routeId: routeId || bus.routeId,
        status: "ACTIVE"
      }
    });

    res.json({ success: true, sessionId: session.id, session });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Stop tracking session
exports.stopTrip = async (req, res) => {
  try {
    const { sessionId } = req.body;

    const session = await prisma.busTrackingSession.findUnique({ where: { id: sessionId } });
    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    if (session.status !== "ACTIVE") {
      return res.status(400).json({ success: false, message: "Session is not active" });
    }

    // Authorization: only the driver who started it or principal
    if (session.driverId !== req.user.id && req.user.role !== "principal") {
      return res.status(403).json({ success: false, message: "Unauthorized to stop this session" });
    }

    const updatedSession = await prisma.busTrackingSession.update({
      where: { id: session.id },
      data: {
        status: "COMPLETED",
        endedAt: new Date()
      }
    });

    // Broadcast stop event
    const io = getIo();
    if (io) {
      io.to("role:principal").to(`bus:${updatedSession.busId}`).emit("transport:tracking:stop", {
        busId: updatedSession.busId,
        sessionId: updatedSession.id
      });
    }

    res.json({ success: true, session: updatedSession });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Update location
exports.updateLocation = async (req, res) => {
  try {
    const { sessionId, latitude, longitude, speed, heading, accuracy } = req.body;

    // Validate coordinates
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      return res.status(400).json({ success: false, message: "Invalid coordinates" });
    }

    const session = await prisma.busTrackingSession.findFirst({
      where: { id: sessionId, status: "ACTIVE" },
      include: { bus: true, route: true }
    });
    if (!session) {
      return res.status(404).json({ success: false, message: "Active tracking session not found" });
    }

    const updated = await prisma.busTrackingSession.update({
      where: { id: session.id },
      data: {
        lastLatitude: latitude,
        lastLongitude: longitude,
        lastSpeed: speed || 0,
        lastHeading: heading || 0,
        lastUpdatedAt: new Date()
      }
    });

    // Broadcast location to socket rooms
    const io = getIo();
    if (io) {
      const payload = {
        sessionId,
        busId: session.bus.id,
        busNumber: session.bus.busNumber,
        routeId: session.route?.id,
        routeNumber: session.route?.routeNumber,
        latitude,
        longitude,
        speed: updated.lastSpeed,
        heading: updated.lastHeading,
        accuracy,
        timestamp: updated.lastUpdatedAt
      };

      // Broadcast to principals and parents/students listening to this bus
      io.to("role:principal").to(`bus:${session.bus.id}`).emit("transport:bus:location", payload);
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get all active sessions for Principal
exports.getActiveSessions = async (req, res) => {
  try {
    const sessions = await prisma.busTrackingSession.findMany({
      where: { status: "ACTIVE" },
      include: {
        bus: true,
        driver: { select: { id: true, name: true, phone: true } },
        route: true
      }
    });

    res.json({ success: true, sessions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get session for a specific bus (Parent view)
exports.getSessionForBus = async (req, res) => {
  try {
    const { busId } = req.params;

    // Authorization check for parent/student
    if (req.user.role === "parent" || req.user.role === "parents") {
      const parent = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { children: { select: { id: true } } }
      });
      const childrenIds = parent ? parent.children.map(c => c.id) : [];
      const assignments = await prisma.studentTransport.findMany({
        where: {
          studentId: { in: childrenIds },
          busId,
          status: "ACTIVE"
        }
      });
      if (assignments.length === 0) {
        return res.status(403).json({ success: false, message: "Forbidden: Child not assigned to this bus" });
      }
    } else if (req.user.role === "student") {
      const assignment = await prisma.studentTransport.findFirst({
        where: {
          studentId: req.user.id,
          busId,
          status: "ACTIVE"
        }
      });
      if (!assignment) {
        return res.status(403).json({ success: false, message: "Forbidden: Not assigned to this bus" });
      }
    }

    const session = await prisma.busTrackingSession.findFirst({
      where: { busId, status: "ACTIVE" },
      include: {
        bus: { select: { id: true, busNumber: true, registrationNumber: true } },
        driver: { select: { id: true, name: true, phone: true } },
        route: { select: { id: true, routeNumber: true, name: true, busStops: true } }
      }
    });

    res.json({ success: true, session });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
