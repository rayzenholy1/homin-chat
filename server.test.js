import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('registration, direct chat, group access and logout', async t => {
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, CHAT_DB: ':memory:', HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  t.after(() => server.kill());
  const [address] = await once(server.stdout, 'data');
  const base = address.toString().trim();

  function client(name) {
    let cookie = '';
    const credentials = { name, password: 'test-only-123' };
    async function call(path, data, status = 200) {
      const response = await fetch(base + path, {
        headers: { cookie, 'Content-Type': 'application/json' },
        method: data ? 'POST' : 'GET',
        body: JSON.stringify(data)
      });
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return result;
    }
    return { call, credentials };
  }

  for (const path of ['/', '/app.js', '/style.css']) {
    assert.ok((await fetch(base + path)).ok);
  }
  const [a, b, c] = ['alice', 'bob', 'carol'].map(client);
  await a.call('/state', undefined, 401);
  for (const user of [a, b, c]) await user.call('/register', user.credentials);
  await a.call('/register', a.credentials, 409);
  assert.equal((await a.call('/users')).length, 2);
  const direct = await a.call('/rooms', { users: [2] });
  assert.deepEqual(await b.call('/rooms', { users: [1] }), direct);
  const path = '/messages/' + direct.id;
  await a.call(path, { body: 'Привіт' });
  assert.equal((await b.call(path))[0].body, 'Привіт');
  await c.call(path, undefined, 403);
  await c.call(path, { body: 'hello' }, 403);
  assert.deepEqual((await c.call('/state')).rooms, []);
  const group = await b.call('/rooms', { title: 'Команда', users: [1, 3] });
  const chat = '/messages/' + group.id;
  await c.call(chat, { body: '  ' }, 400);
  await c.call(chat, { body: 'Разом' });
  assert.equal((await a.call('/state')).rooms[0].preview, 'Разом');
  const [first] = await b.call(chat);
  await a.call(chat, { body: 'Так' });
  assert.equal((await c.call(chat + '?after=' + first.id))[0].body, 'Так');
  await b.call('/logout', {});
  await b.call(chat, undefined, 401);
  await b.call('/login', b.credentials);
  assert.equal((await b.call(chat)).length, 2);
});
