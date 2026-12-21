const { prisma } = require("../config/prisma");
const { cloudinary } = require("../middleware/uploadMiddleware");

// ═══════════════════════════════════════════
// PRINCIPAL ENDPOINTS
// ═══════════════════════════════════════════

// @desc    Create a new school event
// @route   POST /api/events
// @access  Private (Principal)
const createEvent = async (req, res) => {
  try {
    const { title, category, topic, subtopic, description, posterUrl, eventDate, startTime, endTime, venue, registrationDeadline, eligibleClasses, participantLimit } = req.body;

    if (!title || !category || !topic || !eventDate || !venue || !registrationDeadline) {
      return res.status(400).json({ success: false, message: "Title, category, topic, event date, venue, and registration deadline are required" });
    }

    const event = await prisma.schoolEvent.create({
      data: {
        title,
        category,
        topic,
        subtopic: subtopic ?? "",
        description: description ?? "",
        posterUrl: posterUrl ?? "",
        eventDate: new Date(eventDate),
        startTime,
        endTime,
        venue,
        registrationDeadline: new Date(registrationDeadline),
        eligibleClasses: eligibleClasses || [],
        participantLimit: participantLimit || 0,
        status: "draft",
        createdBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, message: "Event created as draft", data: event });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update an event
// @route   PUT /api/events/:id
// @access  Private (Principal)
const updateEvent = async (req, res) => {
  try {
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });
    if (event.status === "cancelled") return res.status(400).json({ success: false, message: "Cannot edit a cancelled event" });
    if (event.status === "completed") return res.status(400).json({ success: false, message: "Cannot edit a completed event" });

    const allowedFields = ["title", "category", "topic", "subtopic", "description", "posterUrl", "eventDate", "startTime", "endTime", "venue", "registrationDeadline", "eligibleClasses", "participantLimit"];
    const updateData = { updatedBy: req.user.id };
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        if (field === "eventDate" || field === "registrationDeadline") {
          updateData[field] = new Date(req.body[field]);
        } else {
          updateData[field] = req.body[field];
        }
      }
    });

    const updatedEvent = await prisma.schoolEvent.update({
      where: { id: event.id },
      data: updateData,
    });

    // Emit socket event if published
    if (updatedEvent.status === "published") {
      try {
        const { getIo } = require("../utils/socket");
        getIo().to("role:teacher").to("role:student").emit("event:updated", { eventId: updatedEvent.id });
      } catch (e) { /* socket not available in test */ }
    }

    res.json({ success: true, message: "Event updated", data: updatedEvent });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Publish/unpublish an event
// @route   PUT /api/events/:id/status
// @access  Private (Principal)
const updateEventStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });

    const validTransitions = {
      draft: ["published", "cancelled"],
      published: ["draft", "completed", "cancelled"],
      completed: [],
      cancelled: [],
    };

    if (!validTransitions[event.status]?.includes(status)) {
      return res.status(400).json({ success: false, message: `Cannot change status from '${event.status}' to '${status}'` });
    }

    const updateData = {
      status,
      updatedBy: req.user.id,
    };
    if (status === "published") updateData.publishedAt = new Date();
    if (status === "completed") updateData.completedAt = new Date();
    if (status === "cancelled") updateData.cancelledAt = new Date();

    const updatedEvent = await prisma.schoolEvent.update({
      where: { id: event.id },
      data: updateData,
    });

    // Emit socket event
    try {
      const { getIo } = require("../utils/socket");
      if (status === "published") {
        getIo().to("role:teacher").to("role:student").emit("event:published", { eventId: updatedEvent.id, title: updatedEvent.title });
      } else if (status === "cancelled") {
        getIo().to("role:teacher").to("role:student").emit("event:cancelled", { eventId: updatedEvent.id, title: updatedEvent.title });
      } else if (status === "completed") {
        getIo().to("role:teacher").to("role:student").emit("event:completed", { eventId: updatedEvent.id, title: updatedEvent.title });
      }
    } catch (e) { /* socket not available in test */ }

    res.json({ success: true, message: `Event status changed to '${status}'`, data: updatedEvent });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all events (principal view — includes drafts)
// @route   GET /api/events/all
// @access  Private (Principal)
const getAllEvents = async (req, res) => {
  try {
    const { status, category, search } = req.query;
    const where = {};
    if (status) where.status = status;
    if (category) where.category = category;
    if (search) where.title = { contains: search, mode: "insensitive" };

    const events = await prisma.schoolEvent.findMany({
      where,
      orderBy: { eventDate: "desc" },
    });

    // Attach participant counts
    const eventIds = events.map((e) => e.id);
    const countMap = {};
    if (eventIds.length > 0) {
      const counts = await prisma.eventRegistration.groupBy({
        by: ["eventId"],
        where: { eventId: { in: eventIds } },
        _count: { _all: true },
      });
      counts.forEach((c) => { countMap[c.eventId] = c._count._all; });
    }

    const enriched = events.map((e) => ({ ...e, participantCount: countMap[e.id] || 0 }));

    res.json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get event by ID
// @route   GET /api/events/:id
// @access  Private
const getEventById = async (req, res) => {
  try {
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });

    // Non-principal users can only see published/completed events
    if (req.user.role !== "principal" && !["published", "completed"].includes(event.status)) {
      return res.status(404).json({ success: false, message: "Event not found" });
    }

    const participantCount = await prisma.eventRegistration.count({ where: { eventId: event.id } });
    event.participantCount = participantCount;

    // Check if the requesting student has registered
    if (req.user.role === "student") {
      const reg = await prisma.eventRegistration.findUnique({
        where: { eventId_studentId: { eventId: event.id, studentId: req.user.id } },
      });
      event.isRegistered = !!reg;
    }

    // Include published results
    const result = await prisma.eventResult.findFirst({
      where: { eventId: event.id, resultStatus: "published" },
      include: {
        firstUser: { select: { id: true, name: true, studentId: true } },
        secondUser: { select: { id: true, name: true, studentId: true } },
        thirdUser: { select: { id: true, name: true, studentId: true } },
      },
    });
    event.publishedResult = result
      ? {
          ...result,
          firstPlace: result.firstUser || null,
          secondPlace: result.secondUser || null,
          thirdPlace: result.thirdUser || null,
        }
      : null;

    res.json({ success: true, data: event });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ═══════════════════════════════════════════
// PUBLISHED EVENTS (Teacher + Student)
// ═══════════════════════════════════════════

// @desc    Get published events
// @route   GET /api/events
// @access  Private (Teacher, Student)
const getPublishedEvents = async (req, res) => {
  try {
    const { category, search } = req.query;
    const where = { status: { in: ["published", "completed"] } };
    if (category) where.category = category;
    if (search) where.title = { contains: search, mode: "insensitive" };

    const events = await prisma.schoolEvent.findMany({
      where,
      orderBy: { eventDate: "desc" },
    });

    // Filter by student eligibility
    let filteredEvents = events;
    if (req.user.role === "student") {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: req.user.id } } },
      });
      if (studentClass) {
        filteredEvents = events.filter((e) =>
          !e.eligibleClasses || e.eligibleClasses.length === 0 || e.eligibleClasses.includes(studentClass.className)
        );
      } else {
        filteredEvents = events.filter((e) => !e.eligibleClasses || e.eligibleClasses.length === 0);
      }
    }

    // Attach participant counts
    const eventIds = filteredEvents.map((e) => e.id);
    const countMap = {};
    const regMap = {};
    const resultMap = {};

    if (eventIds.length > 0) {
      const counts = await prisma.eventRegistration.groupBy({
        by: ["eventId"],
        where: { eventId: { in: eventIds } },
        _count: { _all: true },
      });
      counts.forEach((c) => { countMap[c.eventId] = c._count._all; });

      // Check student registrations
      if (req.user.role === "student") {
        const regs = await prisma.eventRegistration.findMany({
          where: { eventId: { in: eventIds }, studentId: req.user.id },
        });
        regs.forEach((r) => { regMap[r.eventId] = true; });
      }

      // Attach published results
      const results = await prisma.eventResult.findMany({
        where: { eventId: { in: eventIds }, resultStatus: "published" },
        include: {
          firstUser: { select: { id: true, name: true, studentId: true } },
          secondUser: { select: { id: true, name: true, studentId: true } },
          thirdUser: { select: { id: true, name: true, studentId: true } },
        },
      });
      results.forEach((r) => {
        resultMap[r.eventId] = {
          ...r,
          firstPlace: r.firstUser || null,
          secondPlace: r.secondUser || null,
          thirdPlace: r.thirdUser || null,
        };
      });
    }

    const enriched = filteredEvents.map((e) => ({
      ...e,
      participantCount: countMap[e.id] || 0,
      isRegistered: regMap[e.id] || false,
      publishedResult: resultMap[e.id] || null,
    }));

    res.json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ═══════════════════════════════════════════
// STUDENT REGISTRATION
// ═══════════════════════════════════════════

// @desc    Student joins an event
// @route   POST /api/events/:id/join
// @access  Private (Student)
const joinEvent = async (req, res) => {
  try {
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });
    if (event.status !== "published") return res.status(400).json({ success: false, message: "Cannot join this event — it is not open for registration" });
    if (new Date() > new Date(event.registrationDeadline)) return res.status(400).json({ success: false, message: "Registration deadline has passed" });

    // Check eligibility
    if (event.eligibleClasses && event.eligibleClasses.length > 0) {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: req.user.id } } },
      });
      if (!studentClass || !event.eligibleClasses.includes(studentClass.className)) {
        return res.status(403).json({ success: false, message: "You are not eligible for this event" });
      }
    }

    // Check participant limit
    if (event.participantLimit > 0) {
      const currentCount = await prisma.eventRegistration.count({ where: { eventId: event.id } });
      if (currentCount >= event.participantLimit) {
        return res.status(400).json({ success: false, message: "This event has reached its participant limit" });
      }
    }

    // Check duplicate
    const existing = await prisma.eventRegistration.findUnique({
      where: { eventId_studentId: { eventId: event.id, studentId: req.user.id } },
    });
    if (existing) return res.status(400).json({ success: false, message: "You have already registered for this event" });

    await prisma.eventRegistration.create({
      data: { eventId: event.id, studentId: req.user.id },
    });

    res.status(201).json({ success: true, message: "Successfully registered for the event" });
  } catch (error) {
    if (error.code === "P2002") return res.status(400).json({ success: false, message: "Already registered" });
    res.status(500).json({ success: false, message: error.message });
  }
};

// ═══════════════════════════════════════════
// PARTICIPANT LIST (Teacher / Principal)
// ═══════════════════════════════════════════

// @desc    Get participants for an event
// @route   GET /api/events/:id/participants
// @access  Private (Teacher, Principal)
const getEventParticipants = async (req, res) => {
  try {
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });

    const registrations = await prisma.eventRegistration.findMany({
      where: { eventId: event.id },
      include: {
        student: { select: { id: true, name: true, studentId: true, email: true } },
      },
      orderBy: { registeredAt: "asc" },
    });

    // Enrich with class info
    const participants = await Promise.all(registrations.map(async (reg) => {
      const studentClass = await prisma.class.findFirst({
        where: { students: { some: { id: reg.student.id } } },
      });
      return {
        _id: reg.id,
        id: reg.id,
        student: {
          _id: reg.student.id,
          id: reg.student.id,
          name: reg.student.name,
          studentId: reg.student.studentId,
        },
        className: studentClass ? studentClass.className : "N/A",
        registeredAt: reg.registeredAt,
      };
    }));

    res.json({ success: true, data: participants });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ═══════════════════════════════════════════
// RESULTS (Teacher submit, Principal approve)
// ═══════════════════════════════════════════

// @desc    Teacher submits results for a completed event
// @route   POST /api/events/:id/results
// @access  Private (Teacher)
const submitResults = async (req, res) => {
  try {
    const { firstPlace, secondPlace, thirdPlace } = req.body;
    const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
    if (!event) return res.status(404).json({ success: false, message: "Event not found" });
    if (event.status !== "completed") return res.status(400).json({ success: false, message: "Results can only be submitted for completed events" });

    // Validate winners are registered participants
    const winnerIds = [firstPlace, secondPlace, thirdPlace].filter(Boolean);
    if (winnerIds.length === 0) return res.status(400).json({ success: false, message: "At least one winner must be specified" });

    // Check for duplicate positions
    const uniqueWinners = new Set(winnerIds);
    if (uniqueWinners.size !== winnerIds.length) {
      return res.status(400).json({ success: false, message: "The same student cannot occupy multiple winning positions" });
    }

    for (const wId of winnerIds) {
      const reg = await prisma.eventRegistration.findUnique({
        where: { eventId_studentId: { eventId: event.id, studentId: wId } },
      });
      if (!reg) return res.status(400).json({ success: false, message: `Student ${wId} is not a registered participant` });
    }

    const existing = await prisma.eventResult.findUnique({ where: { eventId: event.id } });
    if (existing && existing.resultStatus === "published") {
      return res.status(400).json({ success: false, message: "Results have already been published" });
    }

    const resultData = {
      firstPlace: firstPlace || null,
      secondPlace: secondPlace || null,
      thirdPlace: thirdPlace || null,
      resultStatus: "submitted",
      submittedBy: req.user.id,
      submittedAt: new Date(),
      returnNote: "",
    };

    const result = existing
      ? await prisma.eventResult.update({ where: { eventId: event.id }, data: resultData })
      : await prisma.eventResult.create({ data: { eventId: event.id, ...resultData } });

    res.json({ success: true, message: "Results submitted for approval", data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get results for an event
// @route   GET /api/events/:id/results
// @access  Private
const getResults = async (req, res) => {
  try {
    const result = await prisma.eventResult.findUnique({
      where: { eventId: req.params.id },
      include: {
        firstUser: { select: { id: true, name: true, studentId: true } },
        secondUser: { select: { id: true, name: true, studentId: true } },
        thirdUser: { select: { id: true, name: true, studentId: true } },
        submitter: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
      },
    });

    if (!result) return res.json({ success: true, data: null });

    // Non-principal users can only see published results
    if (req.user.role !== "principal" && req.user.role !== "teacher" && result.resultStatus !== "published") {
      return res.json({ success: true, data: null });
    }

    // Teachers can see submitted/returned/published but students only published
    if (req.user.role === "student" && result.resultStatus !== "published") {
      return res.json({ success: true, data: null });
    }

    const formatted = {
      ...result,
      firstPlace: result.firstUser || null,
      secondPlace: result.secondUser || null,
      thirdPlace: result.thirdUser || null,
      submittedBy: result.submitter || null,
      approvedBy: result.approver || null,
    };

    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Principal approves/returns/publishes results
// @route   PUT /api/events/:id/results/review
// @access  Private (Principal)
const reviewResults = async (req, res) => {
  try {
    const { action, returnNote, firstPlace, secondPlace, thirdPlace } = req.body;
    const result = await prisma.eventResult.findUnique({ where: { eventId: req.params.id } });
    if (!result) return res.status(404).json({ success: false, message: "No results found for this event" });

    if (action === "return") {
      if (!["submitted"].includes(result.resultStatus)) {
        return res.status(400).json({ success: false, message: "Can only return submitted results" });
      }
      const updated = await prisma.eventResult.update({
        where: { id: result.id },
        data: { resultStatus: "returned", returnNote: returnNote || "" },
      });
      return res.json({ success: true, message: "Results returned to teacher", data: updated });
    }

    if (action === "approve") {
      if (!["submitted"].includes(result.resultStatus)) {
        return res.status(400).json({ success: false, message: "Can only approve submitted results" });
      }
      const updated = await prisma.eventResult.update({
        where: { id: result.id },
        data: {
          resultStatus: "approved",
          approvedBy: req.user.id,
          approvedAt: new Date(),
        },
      });
      return res.json({ success: true, message: "Results approved", data: updated });
    }

    if (action === "publish") {
      if (!["approved", "submitted"].includes(result.resultStatus)) {
        return res.status(400).json({ success: false, message: "Can only publish approved or submitted results" });
      }

      // Allow principal to override winners on publish
      const newFirst = firstPlace !== undefined ? (firstPlace || null) : result.firstPlace;
      const newSecond = secondPlace !== undefined ? (secondPlace || null) : result.secondPlace;
      const newThird = thirdPlace !== undefined ? (thirdPlace || null) : result.thirdPlace;

      // Validate no duplicate positions
      const winnerIds = [newFirst, newSecond, newThird].filter(Boolean).map(String);
      if (new Set(winnerIds).size !== winnerIds.length) {
        return res.status(400).json({ success: false, message: "Same student cannot occupy multiple positions" });
      }

      const updated = await prisma.eventResult.update({
        where: { id: result.id },
        data: {
          firstPlace: newFirst,
          secondPlace: newSecond,
          thirdPlace: newThird,
          resultStatus: "published",
          approvedBy: req.user.id,
          approvedAt: new Date(),
          publishedAt: new Date(),
        },
      });

      // Notify participants
      try {
        const { getIo } = require("../utils/socket");
        const event = await prisma.schoolEvent.findUnique({ where: { id: req.params.id } });
        getIo().to("role:teacher").to("role:student").emit("event:results_published", { eventId: req.params.id, title: event?.title });
      } catch (e) { /* socket not in test */ }

      return res.json({ success: true, message: "Results published", data: updated });
    }

    return res.status(400).json({ success: false, message: "Invalid action. Use 'approve', 'return', or 'publish'" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get events with pending results for principal review
// @route   GET /api/events/pending-results
// @access  Private (Principal)
const getPendingResults = async (req, res) => {
  try {
    const results = await prisma.eventResult.findMany({
      where: { resultStatus: { in: ["submitted", "approved"] } },
      include: {
        firstUser: { select: { id: true, name: true, studentId: true } },
        secondUser: { select: { id: true, name: true, studentId: true } },
        thirdUser: { select: { id: true, name: true, studentId: true } },
        submitter: { select: { id: true, name: true } },
        event: true,
      },
    });

    const enriched = results.map((r) => ({
      ...r,
      firstPlace: r.firstUser || null,
      secondPlace: r.secondUser || null,
      thirdPlace: r.thirdUser || null,
      submittedBy: r.submitter || null,
      event: r.event || null,
    }));

    res.json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ═══════════════════════════════════════════
// EVENT GALLERY
// ═══════════════════════════════════════════

// @desc    Upload event photo
// @route   POST /api/events/gallery
// @access  Private (Principal)
const uploadEventPhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Please upload an image" });
    }

    const photo = await prisma.eventGallery.create({
      data: {
        imageUrl: req.file.path,
        description: req.body.description || "",
        createdBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, message: "Photo added to gallery", data: photo });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete event photo
// @route   DELETE /api/events/gallery/:id
// @access  Private (Principal)
const deleteEventPhoto = async (req, res) => {
  try {
    const photo = await prisma.eventGallery.findUnique({ where: { id: req.params.id } });
    if (!photo) {
      return res.status(404).json({ success: false, message: "Photo not found" });
    }

    // Extract public id from Cloudinary URL and delete it
    // Example url: https://res.cloudinary.com/demo/image/upload/v1312461204/sample.jpg
    const urlParts = photo.imageUrl.split("/");
    const publicIdWithExtension = urlParts[urlParts.length - 1];
    const publicId = publicIdWithExtension.split(".")[0];
    const folder = urlParts[urlParts.length - 2];

    // delete from cloudinary
    if (folder && publicId) {
      try {
        await cloudinary.uploader.destroy(`${folder}/${publicId}`);
      } catch (err) {
        console.error("Cloudinary delete error:", err);
      }
    }

    await prisma.eventGallery.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Photo deleted" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all event photos
// @route   GET /api/events/gallery
// @access  Private
const getAllEventPhotos = async (req, res) => {
  try {
    const photos = await prisma.eventGallery.findMany({ orderBy: { createdAt: "desc" } });
    res.json({ success: true, data: photos });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createEvent, updateEvent, updateEventStatus, getAllEvents, getEventById,
  getPublishedEvents, joinEvent, getEventParticipants,
  submitResults, getResults, reviewResults, getPendingResults,
  uploadEventPhoto, deleteEventPhoto, getAllEventPhotos,
};
