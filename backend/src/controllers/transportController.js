const bcrypt = require("bcryptjs");
const { prisma } = require("../config/prisma");

// --- DRIVER ---
exports.createDriver = async (req, res) => {
  try {
    const { name, phone, password, licenseNumber, licenseExpiry, experience, emergencyContact, status } = req.body;

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password || "driver123", salt);

    // Create User for driver
    const user = await prisma.user.create({
      data: {
        name,
        mobileNumber: phone,
        password: hashedPassword,
        role: "driver"
      }
    });

    const driver = await prisma.driver.create({
      data: {
        name,
        phone,
        licenseNumber,
        licenseExpiry: new Date(licenseExpiry),
        experience: experience !== undefined && experience !== "" ? Number(experience) : null,
        emergencyContact,
        status: status || "ACTIVE",
        userId: user.id
      }
    });
    res.status(201).json({ success: true, driver });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "License number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getDrivers = async (req, res) => {
  try {
    const drivers = await prisma.driver.findMany({ orderBy: { createdAt: "desc" } });
    res.json({ success: true, drivers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getDriver = async (req, res) => {
  try {
    const driver = await prisma.driver.findUnique({ where: { id: req.params.id } });
    if (!driver) return res.status(404).json({ success: false, message: "Driver not found" });
    res.json({ success: true, driver });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateDriver = async (req, res) => {
  try {
    const existing = await prisma.driver.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Driver not found" });

    const { name, phone, licenseNumber, licenseExpiry, experience, emergencyContact, status } = req.body;
    const data = {};
    if (name !== undefined) data.name = name;
    if (phone !== undefined) data.phone = phone;
    if (licenseNumber !== undefined) data.licenseNumber = licenseNumber;
    if (licenseExpiry !== undefined) data.licenseExpiry = new Date(licenseExpiry);
    if (experience !== undefined) data.experience = experience !== "" && experience !== null ? Number(experience) : null;
    if (emergencyContact !== undefined) data.emergencyContact = emergencyContact;
    if (status !== undefined) data.status = status;

    const driver = await prisma.driver.update({
      where: { id: req.params.id },
      data
    });
    res.json({ success: true, driver });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "License number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteDriver = async (req, res) => {
  try {
    const driver = await prisma.driver.findUnique({ where: { id: req.params.id } });
    if (!driver) return res.status(404).json({ success: false, message: "Driver not found" });

    await prisma.driver.delete({ where: { id: req.params.id } });
    if (driver.userId) {
      await prisma.user.delete({ where: { id: driver.userId } }).catch(() => {});
    }
    res.json({ success: true, message: "Driver deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- ATTENDANT ---
exports.createAttendant = async (req, res) => {
  try {
    const { name, phone, password, status } = req.body;

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password || "attendant123", salt);

    const user = await prisma.user.create({
      data: {
        name,
        mobileNumber: phone,
        password: hashedPassword,
        role: "attendant"
      }
    });

    const attendant = await prisma.attendant.create({
      data: {
        name,
        phone,
        status: status || "ACTIVE",
        userId: user.id
      }
    });
    res.status(201).json({ success: true, attendant });
  } catch (error) {
    if (error.code === "P2002") {
      console.error("Duplicate key error:", error.meta);
      return res.status(409).json({ success: false, message: "Phone number already exists or duplicate data" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getAttendants = async (req, res) => {
  try {
    const attendants = await prisma.attendant.findMany({ orderBy: { createdAt: "desc" } });
    res.json({ success: true, attendants });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteAttendant = async (req, res) => {
  try {
    const attendant = await prisma.attendant.findUnique({ where: { id: req.params.id } });
    if (!attendant) return res.status(404).json({ success: false, message: "Attendant not found" });

    await prisma.attendant.delete({ where: { id: req.params.id } });
    if (attendant.userId) {
      await prisma.user.delete({ where: { id: attendant.userId } }).catch(() => {});
    }
    res.json({ success: true, message: "Attendant deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- BUS ---
exports.createBus = async (req, res) => {
  try {
    const {
      busNumber,
      registrationNumber,
      capacity,
      driverId,
      driver,
      attendantId,
      attendant,
      routeId,
      route,
      attenderName,
      attenderPhone,
      status
    } = req.body;

    const bus = await prisma.bus.create({
      data: {
        busNumber,
        registrationNumber,
        capacity: Number(capacity),
        driverId: (driverId ?? driver) || null,
        attendantId: (attendantId ?? attendant) || null,
        routeId: (routeId ?? route) || null,
        attenderName,
        attenderPhone,
        status: status || "ACTIVE"
      },
      include: { driver: true, attendant: true }
    });
    res.status(201).json({ success: true, bus });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "Bus number or registration number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getBuses = async (req, res) => {
  try {
    const buses = await prisma.bus.findMany({
      include: { driver: true, attendant: true },
      orderBy: { createdAt: "desc" }
    });
    res.json({ success: true, buses });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getBus = async (req, res) => {
  try {
    const bus = await prisma.bus.findUnique({
      where: { id: req.params.id },
      include: { driver: true, attendant: true }
    });
    if (!bus) return res.status(404).json({ success: false, message: "Bus not found" });
    res.json({ success: true, bus });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateBus = async (req, res) => {
  try {
    const existing = await prisma.bus.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Bus not found" });

    const {
      busNumber,
      registrationNumber,
      capacity,
      driverId,
      driver,
      attendantId,
      attendant,
      routeId,
      route,
      attenderName,
      attenderPhone,
      status
    } = req.body;

    const data = {};
    if (busNumber !== undefined) data.busNumber = busNumber;
    if (registrationNumber !== undefined) data.registrationNumber = registrationNumber;
    if (capacity !== undefined) data.capacity = Number(capacity);
    if (driverId !== undefined || driver !== undefined) data.driverId = (driverId ?? driver) || null;
    if (attendantId !== undefined || attendant !== undefined) data.attendantId = (attendantId ?? attendant) || null;
    if (routeId !== undefined || route !== undefined) data.routeId = (routeId ?? route) || null;
    if (attenderName !== undefined) data.attenderName = attenderName;
    if (attenderPhone !== undefined) data.attenderPhone = attenderPhone;
    if (status !== undefined) data.status = status;

    const bus = await prisma.bus.update({
      where: { id: req.params.id },
      data,
      include: { driver: true, attendant: true }
    });
    res.json({ success: true, bus });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "Bus number or registration number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteBus = async (req, res) => {
  try {
    const existing = await prisma.bus.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Bus not found" });

    await prisma.bus.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Bus deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getMyAssignedBus = async (req, res) => {
  try {
    const user = req.user;
    let where = {};
    if (user.role === "driver") {
      const driver = await prisma.driver.findFirst({ where: { userId: user.id } });
      if (!driver) return res.status(404).json({ success: false, message: "Driver profile not found" });
      where = { driverId: driver.id };
    } else if (user.role === "attendant") {
      const attendant = await prisma.attendant.findFirst({ where: { userId: user.id } });
      if (!attendant) return res.status(404).json({ success: false, message: "Attendant profile not found" });
      where = { attendantId: attendant.id };
    } else {
      return res.status(403).json({ success: false, message: "Only driver or attendant can fetch assigned bus" });
    }

    const bus = await prisma.bus.findFirst({
      where,
      include: { driver: true, attendant: true }
    });
    if (!bus) return res.status(404).json({ success: false, message: "No bus assigned to you" });

    res.json({ success: true, bus });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- ROUTE ---
exports.createRoute = async (req, res) => {
  try {
    const { name, routeNumber, description, status } = req.body;
    const route = await prisma.route.create({
      data: {
        name,
        routeNumber,
        description,
        status: status || "ACTIVE"
      }
    });
    res.status(201).json({ success: true, route });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "Route number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getRoutes = async (req, res) => {
  try {
    const routes = await prisma.route.findMany({
      include: { _count: { select: { busStops: true } } },
      orderBy: { createdAt: "desc" }
    });
    const formatted = routes.map(({ _count, ...r }) => ({
      ...r,
      stopsCount: _count.busStops
    }));
    res.json({ success: true, routes: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getRoute = async (req, res) => {
  try {
    const route = await prisma.route.findUnique({ where: { id: req.params.id } });
    if (!route) return res.status(404).json({ success: false, message: "Route not found" });
    const stops = await prisma.busStop.findMany({
      where: { routeId: route.id },
      orderBy: { sequence: "asc" }
    });
    res.json({ success: true, route, stops });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateRoute = async (req, res) => {
  try {
    const existing = await prisma.route.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Route not found" });

    const { name, routeNumber, description, status } = req.body;
    const data = {};
    if (name !== undefined) data.name = name;
    if (routeNumber !== undefined) data.routeNumber = routeNumber;
    if (description !== undefined) data.description = description;
    if (status !== undefined) data.status = status;

    const route = await prisma.route.update({
      where: { id: req.params.id },
      data
    });
    res.json({ success: true, route });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, message: "Route number already exists" });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteRoute = async (req, res) => {
  try {
    const existing = await prisma.route.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Route not found" });

    await prisma.route.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Route deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- BUS STOP ---
exports.createBusStop = async (req, res) => {
  try {
    const { name, location, pickupTime, dropTime, sequence, routeId, route, latitude, longitude, status } = req.body;
    const stop = await prisma.busStop.create({
      data: {
        name,
        location,
        pickupTime,
        dropTime,
        sequence: Number(sequence),
        routeId: routeId ?? route,
        latitude: latitude !== undefined && latitude !== "" ? Number(latitude) : null,
        longitude: longitude !== undefined && longitude !== "" ? Number(longitude) : null,
        status: status || "ACTIVE"
      },
      include: { route: true }
    });
    res.status(201).json({ success: true, stop });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getBusStops = async (req, res) => {
  try {
    const stops = await prisma.busStop.findMany({
      include: { route: true },
      orderBy: [{ routeId: "asc" }, { sequence: "asc" }]
    });
    res.json({ success: true, stops });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getBusStop = async (req, res) => {
  try {
    const stop = await prisma.busStop.findUnique({
      where: { id: req.params.id },
      include: { route: true }
    });
    if (!stop) return res.status(404).json({ success: false, message: "Bus stop not found" });
    res.json({ success: true, stop });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateBusStop = async (req, res) => {
  try {
    const existing = await prisma.busStop.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Bus stop not found" });

    const { name, location, pickupTime, dropTime, sequence, routeId, route, latitude, longitude, status } = req.body;
    const data = {};
    if (name !== undefined) data.name = name;
    if (location !== undefined) data.location = location;
    if (pickupTime !== undefined) data.pickupTime = pickupTime;
    if (dropTime !== undefined) data.dropTime = dropTime;
    if (sequence !== undefined) data.sequence = Number(sequence);
    if (routeId !== undefined || route !== undefined) data.routeId = routeId ?? route;
    if (latitude !== undefined) data.latitude = latitude !== "" && latitude !== null ? Number(latitude) : null;
    if (longitude !== undefined) data.longitude = longitude !== "" && longitude !== null ? Number(longitude) : null;
    if (status !== undefined) data.status = status;

    const stop = await prisma.busStop.update({
      where: { id: req.params.id },
      data,
      include: { route: true }
    });
    res.json({ success: true, stop });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteBusStop = async (req, res) => {
  try {
    const existing = await prisma.busStop.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ success: false, message: "Bus stop not found" });

    await prisma.busStop.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Bus stop deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
