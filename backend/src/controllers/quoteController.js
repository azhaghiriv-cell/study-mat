const { prisma } = require("../config/prisma");
const { getIo } = require("../utils/socket");

// @desc    Create a new quote
// @route   POST /api/quotes
// @access  Private (Principal)
const createQuote = async (req, res) => {
  try {
    const { quote, author, audience } = req.body;

    if (!quote || !audience) {
      return res.status(400).json({ success: false, message: "Quote and audience are required" });
    }

    const newQuote = await prisma.motivationalQuote.create({
      data: {
        quote,
        author: author || "Unknown",
        audience,
        status: "draft",
        createdBy: req.user.id,
      },
    });

    res.status(201).json({ success: true, data: newQuote });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all quotes (history)
// @route   GET /api/quotes
// @access  Private (Principal)
const getQuotes = async (req, res) => {
  try {
    const quotes = await prisma.motivationalQuote.findMany({
      include: { creator: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
    const formatted = quotes.map(({ creator, ...rest }) => ({
      ...rest,
      createdBy: creator,
    }));
    res.json({ success: true, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get current quote for authenticated user's role
// @route   GET /api/quotes/current
// @access  Private (All)
const getCurrentQuote = async (req, res) => {
  try {
    const role = req.user.role; // 'student' or 'teacher' or 'principal'
    const queryAudience = ["both"];

    if (role === "student") {
      queryAudience.push("students");
    } else if (role === "teacher") {
      queryAudience.push("teachers");
    } else if (role === "principal") {
      const currentQuotes = await prisma.motivationalQuote.findMany({
        where: { status: "published" },
      });
      return res.json({ success: true, data: currentQuotes });
    }

    const quote = await prisma.motivationalQuote.findFirst({
      where: {
        status: "published",
        audience: { in: queryAudience },
      },
      orderBy: { publishedAt: "desc" },
    });

    res.json({ success: true, data: quote });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update a quote
// @route   PUT /api/quotes/:id
// @access  Private (Principal)
const updateQuote = async (req, res) => {
  try {
    const { quote, author, audience } = req.body;
    const existingQuote = await prisma.motivationalQuote.findUnique({
      where: { id: req.params.id },
    });

    if (!existingQuote) {
      return res.status(404).json({ success: false, message: "Quote not found" });
    }

    const updated = await prisma.motivationalQuote.update({
      where: { id: req.params.id },
      data: {
        quote: quote || existingQuote.quote,
        author: author || existingQuote.author,
        audience: audience || existingQuote.audience,
      },
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Publish a quote
// @route   POST /api/quotes/:id/publish
// @access  Private (Principal)
const publishQuote = async (req, res) => {
  try {
    const quoteToPublish = await prisma.motivationalQuote.findUnique({
      where: { id: req.params.id },
    });

    if (!quoteToPublish) {
      return res.status(404).json({ success: false, message: "Quote not found" });
    }

    const audience = quoteToPublish.audience;

    // Determine audiences to archive
    let audiencesToArchive = [];
    if (audience === "both") {
      audiencesToArchive = ["both", "students", "teachers"];
    } else {
      audiencesToArchive = [audience];
    }

    // Archive previously published quotes for these audiences
    await prisma.motivationalQuote.updateMany({
      where: { status: "published", audience: { in: audiencesToArchive } },
      data: { status: "archived" },
    });

    const published = await prisma.motivationalQuote.update({
      where: { id: req.params.id },
      data: {
        status: "published",
        publishedAt: new Date(),
      },
    });

    // Emit Socket.IO event
    try {
      const io = getIo();
      if (audience === "students" || audience === "both") {
        io.to("role:student").emit("quote:published", published);
      }
      if (audience === "teachers" || audience === "both") {
        io.to("role:teacher").emit("quote:published", published);
      }
    } catch (ioError) {
      console.error("Socket.io emit error:", ioError);
    }

    res.json({ success: true, data: published });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Archive (soft delete) a quote
// @route   DELETE /api/quotes/:id
// @access  Private (Principal)
const archiveQuote = async (req, res) => {
  try {
    const quote = await prisma.motivationalQuote.findUnique({
      where: { id: req.params.id },
    });
    if (!quote) {
      return res.status(404).json({ success: false, message: "Quote not found" });
    }

    await prisma.motivationalQuote.update({
      where: { id: req.params.id },
      data: { status: "archived" },
    });

    res.json({ success: true, message: "Quote archived successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createQuote,
  getQuotes,
  getCurrentQuote,
  updateQuote,
  publishQuote,
  archiveQuote,
};
