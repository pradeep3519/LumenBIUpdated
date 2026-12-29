// Small durable express-session store for single-host deployments. Session
// records contain only the app user and expiry metadata; SQL passwords and
// live SQL pools remain process memory only.
const session = require('express-session');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Each write gets its own temporary file. With pid + Date.now() alone, two
// requests on one session in the same millisecond wrote the same temp path:
// the first rename moved it away and the second failed with ENOENT, which
// failed that request.
let tempSeq = 0;
const tempSuffix = () => `${process.pid}.${Date.now()}.${++tempSeq}.${crypto.randomBytes(3).toString('hex')}.tmp`;

class FileSessionStore extends session.Store {
  constructor(directory) {
    super();
    this.directory = directory;
    fs.mkdirSync(directory, { recursive: true });
  }

  file(sid) { return path.join(this.directory, `${sid}.json`); }

  get(sid, callback) {
    fs.readFile(this.file(sid), 'utf8', (err, raw) => {
      if (err) return callback(err.code === 'ENOENT' ? null : err);
      try {
        const value = JSON.parse(raw);
        if (value.cookie && value.cookie.expires && Date.parse(value.cookie.expires) <= Date.now()) {
          return this.destroy(sid, destroyErr => callback(destroyErr || null, null));
        }
        callback(null, value);
      } catch (parseErr) { callback(parseErr); }
    });
  }

  set(sid, value, callback = () => {}) {
    const target = this.file(sid);
    const temp = `${target}.${tempSuffix()}`;
    fs.writeFile(temp, JSON.stringify(value), { mode: 0o600 }, err => {
      if (err) { fs.unlink(temp, () => callback(err)); return; }
      fs.rename(temp, target, renameErr => {
        if (renameErr) { fs.unlink(temp, () => callback(renameErr)); return; }
        callback(null);
      });
    });
  }

  destroy(sid, callback = () => {}) {
    fs.unlink(this.file(sid), err => callback(err && err.code !== 'ENOENT' ? err : null));
  }

  touch(sid, value, callback) { this.set(sid, value, callback); }
}

module.exports = FileSessionStore;
