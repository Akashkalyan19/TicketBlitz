const { ZodError } = require("zod");

function formatIssues(err) {
  return err.issues.map((i) => ({
    path: i.path.join("."),
    message: i.message,
  }));
}

function validateBody(schema) {
  return (req, res, next) => {
    try {
      req.validatedBody = schema.parse(req.body ?? {});
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return res.status(400).json({
          error: "Validation failed",
          details: formatIssues(err),
        });
      }
      next(err);
    }
  };
}

function validateQuery(schema) {
  return (req, res, next) => {
    try {
      req.validatedQuery = schema.parse(req.query ?? {});
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return res.status(400).json({
          error: "Invalid query parameters",
          details: formatIssues(err),
        });
      }
      next(err);
    }
  };
}

class HttpError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

module.exports = {
  validateBody,
  validateQuery,
  HttpError,
};
