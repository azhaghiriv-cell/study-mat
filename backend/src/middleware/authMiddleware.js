const jwt = require("jsonwebtoken");
const { prisma } = require("../config/prisma");

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer")
  ) {
    try {
      token = req.headers.authorization.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
      });

      if (!user) {
        return res.status(401).json({ success: false, message: "Not authorized, user not found" });
      }

      const { password, ...safeUser } = user;
      safeUser._id = safeUser.id;
      req.user = safeUser;

      // Check session version safely
      const userSessionVersion = req.user.sessionVersion || 1;
      const tokenSessionVersion = decoded.sessionVersion || 1;
      if (tokenSessionVersion !== userSessionVersion) {
        return res.status(401).json({ success: false, message: "Session expired or revoked" });
      }

      return next();
    } catch (error) {
      console.error(error);
      return res.status(401).json({ success: false, message: "Not authorized, token failed" });
    }
  }

  if (!token) {
    return res.status(401).json({ success: false, message: "Not authorized, no token" });
  }
};

const requireRole = (...roles) => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: "Not authorized" });
    }

    if (roles.includes(req.user.role)) {
      return next();
    }

    // Check Temporary Principal Access if "principal" role is required
    if (roles.includes("principal") && req.user.role === "teacher") {
      const now = new Date();
      const activeAccess = await prisma.temporaryPrincipalAccess.findFirst({
        where: {
          teacherId: req.user.id,
          status: { notIn: ["Revoked", "Expired"] },
          startAt: { lte: now },
          expiresAt: { gt: now },
        },
      });

      if (activeAccess) {
        req.user.isTempPrincipal = true;
        return next();
      }
    }

    return res.status(403).json({ success: false, message: "Access denied" });
  };
};

const requireMainPrincipal = (req, res, next) => {
  if (req.user && req.user.role === "principal" && !req.user.isTempPrincipal) {
    return next();
  }
  return res.status(403).json({ success: false, message: "Action restricted to Main Principal only" });
};

const requireSuperAdmin = (req, res, next) => {
  if (req.user && req.user.role === "superadmin") {
    return next();
  }
  return res.status(403).json({ success: false, message: "Action restricted to Super Admin only" });
};

module.exports = { protect, requireRole, authorize: requireRole, requireMainPrincipal, requireSuperAdmin };
