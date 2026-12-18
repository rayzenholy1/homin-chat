import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const random = () => randomBytes(32).toString('hex');

export function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT UNIQUE, salt TEXT, hash BLOB
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user INTEGER REFERENCES users, expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY, title TEXT, pair TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS members (
      room INTEGER REFERENCES rooms, user INTEGER REFERENCES users,
      PRIMARY KEY (room, user)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, room INTEGER REFERENCES rooms,
      author INTEGER REFERENCES users, body TEXT, sent INTEGER
    );
    CREATE INDEX IF NOT EXISTS timeline ON messages(room, id);
  `);

  async function authenticate({ name, password }, register) {
    check(typeof name === 'string' && /^[a-zA-Z0-9_]{3,24}$/.test(name),
      'Логін має містити 3–24 латинські літери, цифри або _.');
    check(typeof password === 'string' && password.length >= 8 && password.length <= 128,
      'Пароль має містити 8–128 символів.');
    name = name.toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE name=?').get(name);
    const salt = user?.salt ?? random();
    const hash = await derive(password, salt, 64);
    let id = user?.id;
    if (register) {
      const result = db.prepare('INSERT OR IGNORE INTO users(name,salt,hash) VALUES(?,?,?)')
        .run(name, salt, hash);
      check(result.changes, 'Логін уже зайнятий.', 409);
      id = result.lastInsertRowid;
    } else {
      check(user && timingSafeEqual(hash, user.hash), 'Неправильний логін або пароль.', 401);
    }
    const token = random();
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, id, Date.now() + 86400000);
    return token;
  }

  function createRoom(me, { title, users }) {
    check(Array.isArray(users) && users.length > 0 && users.length <= 50 &&
      users.every(Number.isSafeInteger), 'Оберіть учасників.');
    const ids = [...new Set([me, ...users])].sort((a, b) => a - b);
    const direct = title === undefined;
    check(ids.length >= 2 && ids.every(id => db.prepare('SELECT id FROM users WHERE id=?').get(id)),
      'Перевірте учасників.');
    if (direct) check(ids.length === 2, 'Оберіть одного співрозмовника.');
    else check(typeof title === 'string' && title.trim() && title.length <= 60, 'Вкажіть назву групи.');
    const pair = direct ? ids.join(':') : null;
    const existing = db.prepare('SELECT id FROM rooms WHERE pair=?').get(pair);
    if (existing) return existing;
    db.exec('BEGIN');
    try {
      const id = db.prepare('INSERT INTO rooms(title,pair) VALUES(?,?)')
        .run(title?.trim() ?? null, pair).lastInsertRowid;
      for (const user of ids) db.prepare('INSERT INTO members VALUES(?,?)').run(id, user);
      db.exec('COMMIT');
      return { id };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function listRooms(me) {
    return db.prepare(`
      SELECT r.id, r.title, group_concat(u.name, ', ') AS people,
        m.body AS preview, m.sent
      FROM members mine JOIN rooms r ON r.id=mine.room
      JOIN members other ON other.room=r.id AND other.user<>mine.user
      JOIN users u ON u.id=other.user
      LEFT JOIN messages m ON m.id=(SELECT max(id) FROM messages WHERE room=r.id)
      WHERE mine.user=? GROUP BY r.id ORDER BY m.id DESC, r.id DESC
    `).all(me);
  }

  function messages(me, room, after, data) {
    check(db.prepare('SELECT 1 FROM members WHERE room=? AND user=?').get(room, me),
      'Чат недоступний.', 403);
    if (data) {
      check(typeof data.body === 'string' && data.body.trim() && data.body.length <= 4000,
        'Введіть від 1 до 4000 символів.');
      db.prepare('INSERT INTO messages(room,author,body,sent) VALUES(?,?,?,?)')
        .run(room, me, data.body.trim(), Date.now());
      return {};
    }
    return db.prepare(`
      SELECT m.id, u.name, m.body, m.sent FROM messages m JOIN users u ON u.id=m.author
      WHERE m.room=? AND m.id>? ORDER BY m.id LIMIT 200
    `).all(room, after);
  }

  return { db, authenticate, createRoom, listRooms, messages };
}
