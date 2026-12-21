const socketIo = require("socket.io");
const jwt = require("jsonwebtoken");
const { prisma } = require("../config/prisma");

let io;

const initSocket = (server) => {
  io = socketIo(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error("Authentication error: No token provided"));
      }
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
      });
      if (!user) {
        return next(new Error("Authentication error: User not found"));
      }
      const { password, ...safeUser } = user;
      safeUser._id = safeUser.id;
      socket.user = safeUser;
      next();
    } catch (err) {
      return next(new Error("Authentication error: Invalid token"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`User connected: ${socket.user.name} (${socket.user.id})`);

    socket.join(`user:${socket.user.id}`);
    socket.join(`role:${socket.user.role}`);

    socket.on("join_room", async (roomId) => {
      try {
        if (roomId.startsWith("class_")) {
          const classId = roomId.split("_")[1];
          const classDoc = await prisma.class.findUnique({
            where: { id: classId },
            include: { students: { select: { id: true } } },
          });
          if (!classDoc) return socket.emit("error", "Class not found");

          let authorized = false;
          if (socket.user.role === "principal") {
            authorized = true;
          } else if (socket.user.role === "student") {
            if (classDoc.students.some((s) => s.id === socket.user.id)) {
              authorized = true;
            }
          } else if (socket.user.role === "teacher") {
            if (classDoc.teacherId && classDoc.teacherId === socket.user.id) {
              authorized = true;
            } else {
              const standard = await prisma.standard.findFirst({ where: { name: classDoc.standard } });
              const section = standard
                ? await prisma.section.findFirst({ where: { name: classDoc.section, standardId: standard.id } })
                : null;
              if (standard && section) {
                const assignment = await prisma.teacherAssignment.findFirst({
                  where: {
                    teacherId: socket.user.id,
                    standardId: standard.id,
                    sectionId: section.id,
                  },
                });
                if (assignment) authorized = true;
              }
            }
          }

          if (!authorized) {
            return socket.emit("error", "Not authorized to join this room");
          }
        }

        socket.join(roomId);
        console.log(`User ${socket.user.name} joined room: ${roomId}`);
      } catch (err) {
        console.error("Join room error:", err);
      }
    });

    socket.on("send_message", async (data) => {
      try {
        const { roomId, text } = data;
        if (!socket.rooms.has(roomId)) {
          return socket.emit("error", "You must join the room first");
        }

        const newMessage = await prisma.message.create({
          data: {
            roomId,
            senderId: socket.user.id,
            senderName: socket.user.name,
            senderRole: socket.user.role,
            text,
          },
        });

        io.to(roomId).emit("receive_message", { ...newMessage, _id: newMessage.id });
      } catch (err) {
        console.error("Send message error:", err);
        socket.emit("error", "Failed to send message");
      }
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.user.name}`);
    });
  });

  return io;
};

const getIo = () => {
  if (!io) {
    if (process.env.NODE_ENV === "test") {
      return {
        to: () => ({ emit: () => {} }),
        emit: () => {},
      };
    }
    throw new Error("Socket.io not initialized!");
  }
  return io;
};

module.exports = { initSocket, getIo };
