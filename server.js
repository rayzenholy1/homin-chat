import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { check, openStore } from './store.js';

const store = openStore(process.env.CHAT_DB || 'homin.sqlite');
const files = new Map([['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css']]);

async function readData(req) {
  check(req.headers['content-type'] === 'application/json', 'Очікується JSON.');
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    check(body.length <= 30000, 'Запит завеликий.', 413);
  }
  const data = JSON.parse(body);
  check(data && typeof data === 'object', 'Некоректний запит.');
  return data;
}

async function api(req, res, { pathname, searchParams }) {
  const post = req.method === 'POST';
  const data = post ? await readData(req) : null;
  const token = req.headers.cookie?.match(/(?:^|; *)sid=([a-f0-9]{64})/)?.[1] || '';
  const cookie = 'Path=/; HttpOnly; SameSite=Strict';
  if (post && ['/register', '/login'].includes(pathname)) {
    const sid = await store.authenticate(data, pathname === '/register');
    res.setHeader('Set-Cookie', 'sid=' + sid + '; ' + cookie);
    return {};
  }
  if (post && pathname === '/logout') {
    store.db.prepare('DELETE FROM sessions WHERE token=?').run(token);
    res.setHeader('Set-Cookie', 'sid=; Max-Age=0; ' + cookie);
    return {};
  }
  const me = store.db.prepare(`SELECT id, name FROM users JOIN sessions ON user=id
    WHERE token=? AND expires>?`).get(token, Date.now());
  check(me, 'Увійдіть до облікового запису.', 401);
  if (!post && pathname === '/state') return { me, rooms: store.listRooms(me.id) };
  if (!post && pathname === '/users') {
    return store.db.prepare('SELECT id, name FROM users WHERE id<>? ORDER BY name').all(me.id);
  }
  if (post && pathname === '/rooms') return store.createRoom(me.id, data);
  const match = pathname.match(/^\/messages\/(\d+)$/);
  if (match) {
    const after = Number(searchParams.get('after'));
    check(Number.isSafeInteger(after) && after >= 0, 'Некоректний номер повідомлення.');
    return store.messages(me.id, Number(match[1]), after, data);
  }
  check(false, 'Не знайдено.', 404);
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const url = new URL(req.url, 'http://localhost');
    check(['GET', 'POST'].includes(req.method), 'Метод не підтримується.', 405);
    if (files.has(url.pathname) && req.method === 'GET') {
      const file = url.pathname === '/' ? '/index.html' : url.pathname;
      const content = await readFile(new URL('./public' + file, import.meta.url));
      res.setHeader('Content-Type', files.get(url.pathname) + '; charset=utf-8');
      return res.end(content);
    }
    res.end(JSON.stringify(await api(req, res, url)));
  } catch (error) {
    res.statusCode = error.status || (error instanceof SyntaxError ? 400 : 500);
    if (res.statusCode === 500) console.error(error);
    res.end(JSON.stringify({ error: error.status ? error.message : 'Помилка запиту.' }));
  }
});

server.listen(Number(process.env.PORT ?? 3000), process.env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log('http://' + address + ':' + port);
});
