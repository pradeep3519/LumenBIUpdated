/* ===========================================================================
   routes/upload.js — CSV / Excel upload as a data source.
   =========================================================================== */

const express = require('express');
const multer = require('multer');
const uploads = require('../services/uploads');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB — generous for a spreadsheet, not for a data dump
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx|xls)$/i.test(file.originalname);
    cb(ok ? null : new Error('Only .csv, .xlsx, or .xls files are accepted.'), ok);
  },
});

const router = express.Router();

router.get('/api/uploads', (req, res) => {
  res.json({ uploads: uploads.listUploads() });
});

router.post('/api/uploads', (req, res) => {
  upload.single('file')(req, res, async err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file was attached.' });
    try {
      const result = await uploads.addUpload({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        uploadedBy: (req.session && req.session.user && req.session.user.username) || 'unknown',
      });
      res.json({
        key: `upload:${result.key}`, label: result.label,
        rowCount: result.rows.length, numeric: result.numeric, dimensions: result.dimensions,
      });
    } catch (e) {
      console.error('[/api/uploads]', e.message);
      res.status(400).json({ error: e.message });
    }
  });
});

router.delete('/api/uploads/:key', async (req, res) => {
  try {
    const removed = await uploads.removeUpload(req.params.key);
    if (!removed) return res.status(404).json({ error: 'No upload with that key.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
