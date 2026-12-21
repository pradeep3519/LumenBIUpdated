/* ===========================================================================
   routes/upload.js — CSV / Excel upload as a data source.
   =========================================================================== */

const express = require('express');
const multer = require('multer');
const uploads = require('../services/uploads');
const access = require('../services/tableAccess');
const ws = require('../services/workspaces');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB — generous for a spreadsheet, not for a data dump
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx|xls)$/i.test(file.originalname);
    cb(ok ? null : new Error('Only .csv, .xlsx, or .xls files are accepted.'), ok);
  },
});

const router = express.Router();
const me = req => (req.session && req.session.user) || null;

// Only the uploads in workspaces this person belongs to. ?workspaceId=
// narrows it to one.
router.get('/api/uploads', (req, res) => {
  const user = me(req);
  const only = req.query.workspaceId || null;
  res.json({
    uploads: uploads.listUploads()
      .filter(u => access.canSeeUpload(u, user))
      .filter(u => !only || u.workspaceId === only),
  });
});

router.post('/api/uploads', (req, res) => {
  upload.single('file')(req, res, async err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file was attached.' });
    // Multer has parsed the form by now, so the workspace field is readable.
    const workspaceId = req.body && req.body.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Pick a workspace to upload into.' });
    if (!ws.getWorkspace(workspaceId)) return res.status(400).json({ error: 'That workspace no longer exists.' });
    if (!ws.canAuthorIn(workspaceId, me(req))) {
      return res.status(403).json({ error: 'You can view this workspace but not add data to it. Ask a workspace admin for contributor access.' });
    }
    try {
      const result = await uploads.addUpload({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        uploadedBy: (me(req) && me(req).username) || 'unknown',
        workspaceId,
      });
      res.json({
        key: `upload:${result.key}`, label: result.label, workspaceId,
        rowCount: result.rows.length, numeric: result.numeric, dimensions: result.dimensions,
      });
    } catch (e) {
      console.error('[/api/uploads]', e.message);
      res.status(400).json({ error: e.message });
    }
  });
});

router.delete('/api/uploads/:key', async (req, res) => {
  const upload = uploads.getUpload(req.params.key);
  // Someone who cannot see it is told it does not exist.
  if (!upload || !access.canSeeUpload(upload, me(req))) return res.status(404).json({ error: 'No upload with that key.' });
  if (!access.canManageUpload(upload, me(req))) {
    return res.status(403).json({ error: 'Only contributors and admins of this workspace can delete its uploads.' });
  }
  try {
    const removed = await uploads.removeUpload(req.params.key);
    if (!removed) return res.status(404).json({ error: 'No upload with that key.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
