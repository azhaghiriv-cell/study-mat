/**
 * Recursively attaches `_id: obj.id` on response objects so existing React
 * frontend code expecting MongoDB `_id` continues working seamlessly with
 * PostgreSQL/Prisma `id` fields.
 */
function addUnderscoreId(value, seen = new WeakSet()) {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date || Buffer.isBuffer(value)) {
    return value;
  }
  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = addUnderscoreId(value[i], seen);
    }
    return value;
  }

  if (typeof value.id === "string" && value._id === undefined) {
    value._id = value.id;
  }

  for (const key of Object.keys(value)) {
    if (key === "_id") continue;
    value[key] = addUnderscoreId(value[key], seen);
  }
  return value;
}

const idCompatMiddleware = (req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    try {
      return originalJson(addUnderscoreId(body));
    } catch {
      return originalJson(body);
    }
  };
  next();
};

module.exports = { idCompatMiddleware, addUnderscoreId };
