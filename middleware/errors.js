/* ===========================================================================
   middleware/errors.js — how the server answers when no route matched or a
   route threw.

   Before this, both servers ended with app.get('*') sending index.html, so a
   mistyped or removed /api/ path came back as 200 with a page of HTML, and
   the frontend reported "Unexpected token '<'" instead of "not found". And
   with no error handler, Express's default one answered a thrown error (or a
   request body that was not valid JSON) with an HTML page that included the
   stack trace whenever NODE_ENV was not "production".
   =========================================================================== */

// Mount after every API router and before the SPA catch-all.
function apiNotFound(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: `No API endpoint at ${req.method} ${req.path}.` });
  }
  return next();
}

// Mount last. Express recognises an error handler by its four parameters.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // A body that is not valid JSON, or too large, is the caller's mistake.
  const status = err.status || err.statusCode || 500;
  const clientError = status >= 400 && status < 500;
  if (!clientError) console.error(`[${req.method} ${req.path}]`, err && err.stack ? err.stack : err);
  if (res.headersSent) return next(err);
  const message = clientError
    ? (err.type === 'entity.parse.failed' ? 'The request body is not valid JSON.' : err.message || 'Bad request.')
    : 'Something went wrong on the server. The details are in the server log.';
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: message });
  return res.status(status).type('text').send(message);
}

module.exports = { apiNotFound, errorHandler };
