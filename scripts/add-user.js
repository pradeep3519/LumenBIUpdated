#!/usr/bin/env node
/* ===========================================================================
   scripts/add-user.js — manage data/users.json from the command line.

   package.json has referenced `npm run adduser` for a long time but this file
   did not exist, so the command failed with MODULE_NOT_FOUND. It exists now.

   Since 2026-08-22 the SQL Server login is the account (see middleware/auth.js),
   so this script has two jobs:

     Create a LOCAL account — a username and password held here, for a
     deployment with no database, or before SQL logins are handed out:
        npm run adduser -- alice
        npm run adduser -- alice --role admin

     Designate a ROLE for a SQL login — no password, because SQL Server holds
     the password. Use this to make a database user an app admin:
        npm run adduser -- alice --role admin --sql-login

     List who is on file:
        npm run adduser -- --list
   =========================================================================== */

const readline = require('readline');
const { addUser, setRole, listUsernames, findUser, isRoleOnly } = require('../services/users');
const { env } = require('../config/env');

const argv = process.argv.slice(2);

function flagValue(name) {
  const i = argv.indexOf('--' + name);
  if (i === -1) return null;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

// Positional arguments are everything that is neither a flag nor a flag's value.
const flagValueIndexes = new Set();
argv.forEach((a, i) => {
  if (a.startsWith('--') && argv[i + 1] && !argv[i + 1].startsWith('--')) flagValueIndexes.add(i + 1);
});
const positional = argv.filter((a, i) => !a.startsWith('--') && !flagValueIndexes.has(i));

function usage(msg) {
  if (msg) console.error('\n' + msg);
  console.error([
    '',
    'Usage:',
    '  npm run adduser -- <username> [--role member|admin]        create a local account',
    '  npm run adduser -- <username> --role admin --sql-login     designate a role for a SQL login',
    '  npm run adduser -- --list                                  show who is on file',
    '',
    'Users file: ' + env.usersFile,
    '',
  ].join('\n'));
  process.exit(msg ? 1 : 0);
}

function list() {
  const users = listUsernames();
  if (!users.length) {
    console.log('\nNo users on file.\n');
    return;
  }
  console.log('');
  users.forEach(u => {
    const kind = isRoleOnly(findUser(u.username)) ? 'SQL login (role only)' : 'local account';
    console.log('  ' + u.username.padEnd(28) + String(u.role).padEnd(8) + kind);
  });
  console.log('');
}

// Reads a password without echoing it. Nothing reaches the terminal, the
// shell history, or a log — only the bcrypt hash is written to disk.
function askHidden(prompt) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const repaint = () => {
      readline.moveCursor(process.stdout, -200, 0);
      readline.clearLine(process.stdout, 1);
      process.stdout.write(prompt);
    };
    process.stdin.on('data', repaint);
    rl.question(prompt, answer => {
      process.stdin.removeListener('data', repaint);
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

(async () => {
  if (argv.includes('--help') || argv.includes('-h')) usage();
  if (argv.includes('--list')) return list();

  const username = positional[0];
  if (!username) usage('A username is required.');

  const roleFlag = flagValue('role');
  if (roleFlag === true) usage('--role needs a value: member or admin');
  const role = roleFlag || 'member';
  if (!['member', 'admin'].includes(role)) usage('Unknown role "' + role + '". Use member or admin.');

  if (argv.includes('--sql-login')) {
    setRole(username, role);
    console.log('\nRecorded "' + username + '" as ' + role + '.');
    console.log('No password is stored — they sign in with their SQL Server login.\n');
    return;
  }

  const existing = findUser(username);
  if (existing && !isRoleOnly(existing)) {
    console.error('\n"' + username + '" already has a local account. Remove it from '
      + env.usersFile + ' first.\n');
    process.exit(1);
  }

  const password = await askHidden('Password for ' + username + ': ');
  const again = await askHidden('Repeat: ');
  if (!password) { console.error('\nEmpty password — nothing written.\n'); process.exit(1); }
  if (password !== again) { console.error('\nThose did not match — nothing written.\n'); process.exit(1); }
  if (password.length < 8) { console.error('\nUse at least 8 characters — nothing written.\n'); process.exit(1); }

  await addUser(username, password, role);
  console.log('\nLocal account "' + username + '" created as ' + role + '.\n');
})().catch(e => { console.error('\n' + e.message + '\n'); process.exit(1); });
