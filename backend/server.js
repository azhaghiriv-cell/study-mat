require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const connectDB = require("./src/config/db");
const { idCompatMiddleware } = require("./src/middleware/idCompatMiddleware");

// Routes
const authRoutes = require("./src/routes/authRoutes");
const dashboardRoutes = require("./src/routes/dashboardRoutes");

const app = express();

// Socket is initialized conditionally later
let server, initSocket;
if (process.env.NODE_ENV !== "test") {
  const http = require("http");
  initSocket = require("./src/utils/socket").initSocket;
  server = http.createServer(app);
  initSocket(server);
}

// CORS origins (Render + Firebase Hosting + local dev)
const defaultDevOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
const envOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const allowedOrigins = Array.from(
  new Set([
    ...defaultDevOrigins,
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL.trim()] : []),
    ...envOrigins,
  ])
);

// Middleware
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (
        allowedOrigins.includes(origin) ||
        /\.web\.app$/.test(origin) ||
        /\.firebaseapp\.com$/.test(origin)
      ) {
        return callback(null, true);
      }
      if (process.env.NODE_ENV !== "production") {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  })
);
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(idCompatMiddleware);

// Health check endpoints
app.get("/health", (req, res) => {
  res.status(200).json({ ok: true, status: "ok" });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({ ok: true, status: "ok" });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/classes", require("./src/routes/classRoutes"));
app.use("/api/class-requests", require("./src/routes/classRequestRoutes"));
app.use("/api/subjects", require("./src/routes/subjectRoutes"));
app.use("/api/homework", require("./src/routes/homeworkRoutes"));
app.use("/api/submissions", require("./src/routes/submissionRoutes"));
app.use("/api/attendance", require("./src/routes/attendanceRoutes"));
app.use("/api/leave-requests", require("./src/routes/leaveRoutes"));
app.use("/api/notifications", require("./src/routes/notificationRoutes"));
app.use("/api/dashboard", require("./src/routes/dashboardRoutes"));
app.use("/api/users", require("./src/routes/userRoutes"));
app.use("/api/standards", require("./src/routes/standardRoutes"));
app.use("/api/teacher-assignments", require("./src/routes/teacherAssignmentRoutes"));
app.use("/api/principal/teachers", require("./src/routes/principalTeacherRoutes"));
app.use("/api/principal/students", require("./src/routes/principalStudentRoutes"));
app.use("/api/principal/student-details", require("./src/routes/principalStudentRoutes"));
app.use("/api/teacher/students", require("./src/routes/principalStudentRoutes"));
app.use("/api/teacher/student-details", require("./src/routes/principalStudentRoutes"));
app.use("/api/projects", require("./src/routes/projectRoutes"));
app.use("/api/tests", require("./src/routes/testRoutes"));
app.use("/api/academic-years", require("./src/routes/academicYearRoutes"));
app.use("/api/promotions", require("./src/routes/promotionRoutes"));
app.use("/api/admissions", require("./src/routes/admissionRoutes"));
app.use("/api/general-register", require("./src/routes/generalRegisterRoutes"));
app.use("/api/parents", require("./src/routes/parentRoutes"));
app.use("/api/syllabus", require("./src/routes/syllabusRoutes"));
app.use("/api/exams", require("./src/routes/examRoutes"));
app.use("/api/chat", require("./src/routes/chatRoutes"));
app.use("/api/reports", require("./src/routes/reportRoutes"));
app.use("/api/quotes", require("./src/routes/quoteRoutes"));
app.use("/api/announcements", require("./src/routes/announcementRoutes"));
app.use("/api/resources", require("./src/routes/resourceRoutes"));
app.use("/api/timetable", require("./src/routes/timetableRoutes"));
app.use("/api/todos", require("./src/routes/todoRoutes"));
app.use("/api/temporary-principal-access", require("./src/routes/temporaryAccessRoutes"));
app.use("/api/id-card", require("./src/routes/idCardRoutes"));
app.use("/api/fee-status", require("./src/routes/feeStatusRoutes"));
app.use("/api/events", require("./src/routes/eventRoutes"));
app.use("/api/weather", require("./src/routes/weatherRoutes"));
app.use("/api/special-classes", require("./src/routes/specialClassRoutes"));
app.use("/api/birthdays", require("./src/routes/birthdayRoutes"));
app.use("/api/calendar", require("./src/routes/schoolCalendarRoutes"));
app.use("/api/fun-activities", require("./src/routes/quizRoutes"));
app.use("/api/super-admin", require("./src/routes/superAdminRoutes"));
app.use("/api/principal/ai", require("./src/routes/principalAiRoutes"));
app.use("/api/transport", require("./src/routes/transportRoutes"));
app.use("/api/class-sessions", require("./src/routes/classSessionRoutes"));
app.use("/api/hand-raises", require("./src/routes/handRaiseRoutes"));
app.use("/api/substitutes", require("./src/routes/substituteRoutes"));
app.use("/api/staff-leave", require("./src/routes/staffLeaveRoutes"));

app.use("/api", dashboardRoutes);

// Root route
app.get("/", (req, res) => {
  res.json({ message: "StudyMate API (PostgreSQL + Prisma)" });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ success: false, message: err.message || "Server Error" });
});

const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV !== "test") {
  connectDB().then(async () => {
    const { seedPrincipal, seedSuperAdmin } = require("./src/utils/seed");
    await seedPrincipal();
    await seedSuperAdmin();

    const { initBirthdayScheduler } = require("./src/services/birthdayScheduler");
    initBirthdayScheduler();
  });

  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = app;
