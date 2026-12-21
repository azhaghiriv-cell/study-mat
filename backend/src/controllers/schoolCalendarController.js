const { prisma } = require('../config/prisma');

// GET /api/calendar
// Get calendar events for a given month and year
exports.getCalendarEvents = async (req, res) => {
  try {
    const { month, year } = req.query;

    const where = {};
    if (month && year) {
      const startDate = new Date(year, parseInt(month) - 1, 1);
      const endDate = new Date(year, parseInt(month), 0, 23, 59, 59, 999);

      where.date = {
        gte: startDate,
        lte: endDate
      };
    }

    const events = await prisma.schoolCalendar.findMany({
      where,
      orderBy: { date: 'asc' }
    });

    res.json({
      success: true,
      data: events
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error fetching calendar' });
  }
};

// GET /api/calendar/:id
exports.getCalendarEventById = async (req, res) => {
  try {
    const event = await prisma.schoolCalendar.findUnique({ where: { id: req.params.id } });
    if (!event) {
      return res.status(404).json({ success: false, message: 'Calendar event not found' });
    }
    res.json({ success: true, data: event });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error fetching calendar event' });
  }
};

// POST /api/calendar
exports.createCalendarEvent = async (req, res) => {
  try {
    const { date, title, type, description, announcementMessage, sendAnnouncement } = req.body;

    const parsedDate = new Date(date);
    const dateObj = new Date(Date.UTC(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate()));

    const existing = await prisma.schoolCalendar.findUnique({ where: { date: dateObj } });
    if (existing) {
      return res.status(400).json({ success: false, message: 'A holiday already exists for this date.' });
    }

    const newEvent = await prisma.schoolCalendar.create({
      data: {
        date: dateObj,
        title,
        type,
        description: description || '',
        announcementMessage: announcementMessage || '',
        isHoliday: true,
        createdBy: req.user.id
      }
    });

    if (sendAnnouncement && announcementMessage) {
      await prisma.announcement.create({
        data: {
          title,
          message: announcementMessage,
          role: req.user.role === 'main_principal' ? 'principal' : req.user.role,
          targetAudience: ['student', 'teacher', 'parent'],
          isImportant: true,
          createdBy: req.user.id
        }
      });
    }

    res.status(201).json({ success: true, data: newEvent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error creating calendar event' });
  }
};

// PUT /api/calendar/:id
exports.updateCalendarEvent = async (req, res) => {
  try {
    const { date, title, type, description, announcementMessage } = req.body;

    const event = await prisma.schoolCalendar.findUnique({ where: { id: req.params.id } });
    if (!event) {
      return res.status(404).json({ success: false, message: 'Calendar event not found' });
    }

    const updateData = {};

    if (date) {
      const parsedDate = new Date(date);
      const dateObj = new Date(Date.UTC(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate()));

      const existing = await prisma.schoolCalendar.findFirst({
        where: { date: dateObj, id: { not: event.id } }
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'A holiday already exists for this new date.' });
      }
      updateData.date = dateObj;
    }

    if (title) updateData.title = title;
    if (type) updateData.type = type;
    if (description !== undefined) updateData.description = description;
    if (announcementMessage !== undefined) updateData.announcementMessage = announcementMessage;

    const updatedEvent = await prisma.schoolCalendar.update({
      where: { id: event.id },
      data: updateData
    });

    res.json({ success: true, data: updatedEvent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error updating calendar event' });
  }
};

// DELETE /api/calendar/:id
exports.deleteCalendarEvent = async (req, res) => {
  try {
    const event = await prisma.schoolCalendar.findUnique({ where: { id: req.params.id } });
    if (!event) {
      return res.status(404).json({ success: false, message: 'Calendar event not found' });
    }

    await prisma.schoolCalendar.delete({ where: { id: event.id } });

    res.json({ success: true, message: 'Calendar event deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Server error deleting calendar event' });
  }
};
