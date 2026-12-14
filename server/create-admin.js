'use strict';
/* Create an administrator, or reset a password:
     node server/create-admin.js <username> <password> [viewer|admin|superadmin]
   Uses the same database as the server (DATABASE_URL, or the SQLite file in DATA_DIR). */
const dbm = require('./db');
const U = require('./util');
(async () => {
  const [username, password, role = 'superadmin'] = process.argv.slice(2);
  if (!username || !password) { console.error('Usage: node server/create-admin.js <username> <password> [viewer|admin|superadmin]'); process.exit(1); }
  if (password.length < 10) { console.error('Password must be at least 10 characters.'); process.exit(1); }
  if (!['viewer', 'admin', 'superadmin'].includes(role)) { console.error('Role must be viewer, admin or superadmin.'); process.exit(1); }
  const db = await dbm.init();
  const u = U.clean(username, 60);
  const hash = await U.hashPassword(password);
  const ex = await db.get('SELECT id FROM users WHERE LOWER(username) = ?', [u.toLowerCase()]);
  if (ex) { await db.run('UPDATE users SET pass_hash = ?, role = ?, active = 1 WHERE id = ?', [hash, role, ex.id]); await db.run('DELETE FROM admin_sessions WHERE user_id = ?', [ex.id]); console.log(`Updated "${u}" (${role}); existing sessions signed out.`); }
  else { await db.run('INSERT INTO users (id, username, name, role, pass_hash, active, created_at) VALUES (?,?,?,?,?,?,?)', [U.rid(8), u, u, role, hash, 1, Date.now()]); console.log(`Created "${u}" (${role}).`); }
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
