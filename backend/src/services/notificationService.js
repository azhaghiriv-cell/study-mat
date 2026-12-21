const { prisma } = require("../config/prisma");
const { getIo } = require("../utils/socket");
require("../config/firebaseInit");

const createNotification = async ({
  recipientId,
  senderId,
  type,
  title,
  message,
  relatedId,
  relatedModel,
}) => {
  try {
    const notification = await prisma.notification.create({
      data: {
        recipientId: String(recipientId),
        senderId: senderId ? String(senderId) : null,
        type,
        title,
        message,
        relatedId: relatedId ? String(relatedId) : null,
        relatedModel: relatedModel || null,
      },
    });

    const payload = { ...notification, _id: notification.id };
    const io = getIo();
    io.to(`user:${recipientId}`).emit("notification:new", payload);

    // Send FCM Web Push Notification
    const user = await prisma.user.findUnique({
      where: { id: String(recipientId) },
      select: { fcmTokens: true },
    });

    if (user && user.fcmTokens && user.fcmTokens.length > 0) {
      const { getMessaging } = require("firebase-admin/messaging");

      const messageObj = {
        notification: {
          title: title || "New Notification",
          body: message || "You have a new message",
        },
        data: {
          type: type || "general",
          relatedId: String(relatedId || ""),
          url: "/",
        },
        tokens: user.fcmTokens,
      };

      try {
        await getMessaging().sendEachForMulticast(messageObj);
      } catch (fcmError) {
        console.error("FCM Push Error:", fcmError);
      }
    }

    return payload;
  } catch (error) {
    console.error("Error creating notification:", error);
  }
};

module.exports = { createNotification };
