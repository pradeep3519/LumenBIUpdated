/* ===========================================================================
   services/users.js — small file-backed user store.

   This is deliberately simple: a JSON file of {username, passwordHash, role}
   and bcrypt for comparison. That's the right amount of machinery for a
   handful of teammates hitting an internal tool. If this ever needs to grow
   past a few dozen people, swap this file out for a real users table — the
   two functions below (`verifyLogin`, `findUser`) are the whole surface area
   the rest of the app depends on, so nothing else has to change.
   =========================================================================== */

const fs = require('fs');
const bcrypt = require('bcryptjs');
const { env } = require('../config/env');

// A broken users file is reported ONCE per process rather than per call.
// loadUsers() is called by hasAnyUsers(), listUsernames() and every sign-in
// attempt, so the same parse error was printing several times at startup and
// on every request afterwards, which reads like several different problems.
let parseFailureReported = false;

function loadUsers() {
  if (!fs.existsSync(env.usersFile)) return [];
  try {
    const users = JSON.parse(fs.readFileSync(env.usersFile, 'utf8'));
    parseFailureReported = false;
    return users;
  } catch (e) {
    if (!parseFailureReported) {
      parseFailureReported = true;
      console.error(`\n[users] ${env.usersFile} is not valid JSON, so NOBODY CAN LOG IN.`);
      console.error(`        ${e.message}`);
      // The overwhelmingly likely cause, and one the parser's own message
      // does not hint at: a Windows-style username. JSON has no \s escape, so
      // a DOMAIN\user login has to be written with the backslash doubled.
      if (/escaped character/i.test(e.message)) {
        console.error('        A single backslash in a username is the usual cause — JSON needs it');
        console.error('        doubled, so a login like  jyo\\spkpr  is written  "jyo\\\\spkpr".');
      }
      console.error('        Fix the file by hand, or delete it and re-run:  npm run adduser\n');
    }
    return [];
  }
}

function saveUsers(users) {
  fs.mkdirSync(require('path').dirname(env.usersFile), { recursive: true });
  fs.writeFileSync(env.usersFile, JSON.stringify(users, null, 2));
}

function findUser(username) {
  return loadUsers().find(u => u.username.toLowerCase() === String(username || '').toLowerCase());
}

/* A record with no passwordHash is a ROLE ASSIGNMENT, not an account: it
   exists so an administrator can say "this SQL login is an app admin"
   without also inventing a second password for them. It must never satisfy
   a sign-in, so the check is explicit rather than left to bcrypt's behaviour
   on an undefined hash. */
const isRoleOnly = u => !u || typeof u.passwordHash !== 'string' || u.passwordHash.length === 0;

async function verifyLogin(username, password) {
  const user = findUser(username);
  if (!user || isRoleOnly(user)) return null;
  const ok = await bcrypt.compare(String(password || ''), user.passwordHash);
  return ok ? { username: user.username, role: user.role || 'member' } : null;
}

/* The app role designated for a username, independent of how they proved
   who they are. Returns null when there is no record, which lets the caller
   fall back to asking SQL Server what this login is. */
function designatedRole(username) {
  const user = findUser(username);
  return user && user.role ? user.role : null;
}

/* Records a role for a username without a password — the "this SQL login is
   an admin" case. Idempotent: calling it again updates the role. */
function setRole(username, role) {
  const users = loadUsers();
  const existing = users.find(u => u.username.toLowerCase() === String(username).toLowerCase());
  if (existing) existing.role = role;
  else users.push({ username, role });
  saveUsers(users);
}

async function addUser(username, password, role = 'member') {
  const users = loadUsers();
  if (users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
    throw new Error(`User "${username}" already exists.`);
  }
  const passwordHash = await bcrypt.hash(password, 10);
  users.push({ username, passwordHash, role });
  saveUsers(users);
}

// Usernames and roles only — callers that need a user list must never be
// able to reach password hashes through this.
function listUsernames() {
  return loadUsers().map(u => ({ username: u.username, role: u.role || 'member' }));
}

function hasAnyUsers() {
  return loadUsers().length > 0;
}

module.exports = {
  loadUsers, findUser, verifyLogin, addUser, hasAnyUsers, listUsernames,
  designatedRole, setRole, isRoleOnly,
};
