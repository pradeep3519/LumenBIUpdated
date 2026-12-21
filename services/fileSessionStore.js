// Small durable express-session store for single-host deployments. Session
// records contain only the app user and expiry metadata; SQL passwords and
// live SQL pools remain process memory only.
const session = require('express-session');
const fs = require('fs');
const path = require('path');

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
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFile(temp, JSON.stringify(value), { mode: 0o600 }, err => {
      if (err) return callback(err);
      fs.rename(temp, target, callback);
    });
  }

  destroy(sid, callback = () => {}) {
    fs.unlink(this.file(sid), err => callback(err && err.code !== 'ENOENT' ? err : null));
  }

  touch(sid, value, callback) { this.set(sid, value, callback); }
}

module.exports = FileSessionStore;
