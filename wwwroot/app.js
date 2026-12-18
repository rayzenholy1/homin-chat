const el = id => document.getElementById(id);
let active = 0;
let cursor = 0;
let me;
let register = false;
let previous = '';
let loading = false;
let pending = false;

async function request(path, data) {
  const response = await fetch(path, data && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const result = await response.json();
  if (response.status === 401 && path === '/state') {
    if (me) location.reload();
    el('auth').hidden = false;
    return null;
  }
  if (!response.ok) throw new Error(result.error);
  return result;
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

let errorTimer;
function warn(error) {
  clearTimeout(errorTimer);
  el('error').textContent = error.message;
  el('error').hidden = false;
  errorTimer = setTimeout(() => { el('error').hidden = true; }, 5000);
}

function submit(id, action) {
  el(id).onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button:not([type=button])');
    button.disabled = true;
    el('error').hidden = true;
    try {
      await action(event.target);
    } catch (error) {
      if (el('dialog').open) el('problem').textContent = error.message;
      else warn(error);
    } finally {
      button.disabled = false;
    }
  };
}

el('toggle').onclick = () => {
  register = !register;
  el('heading').textContent = register ? 'Реєстрація' : 'Вхід';
  el('submitAuth').textContent = register ? 'Зареєструватися' : 'Увійти';
  el('toggle').textContent = register ? 'У мене вже є акаунт' : 'Створити акаунт';
  el('credentials').elements.password.autocomplete = register ? 'new-password' : 'current-password';
  el('error').hidden = true;
};

submit('credentials', async form => {
  await request(register ? '/register' : '/login', Object.fromEntries(new FormData(form)));
  location.reload();
});

el('logout').onclick = () => request('/logout', {}).then(() => location.reload()).catch(warn);

function selectRoom(id) {
  active = id;
  cursor = 0;
  previous = '';
  el('feed').replaceChildren();
  el('composer').reset();
  el('conversation').hidden = !id;
  el('empty').hidden = !!id;
  el('chat').classList.toggle('reading', !!id);
  el('title').textContent = '';
  el('members').textContent = '';
  refresh();
}

el('back').onclick = () => selectRoom(0);
el('close').onclick = () => el('dialog').close();
el('start').onclick = async () => {
  try {
    const users = await request('/users');
    el('create').reset();
    el('problem').textContent = '';
    el('openRoom').disabled = !users.length;
    el('kind').onchange = () => {
      const group = el('kind').selectedIndex === 1;
      el('group').hidden = !group;
      el('group').required = group;
      el('people').replaceChildren();
      if (!users.length) el('people').textContent = 'Поки що немає інших користувачів.';
      for (const user of users) {
        const label = element('label', user.name);
        const input = document.createElement('input');
        input.type = group ? 'checkbox' : 'radio';
        input.name = 'user';
        input.value = user.id;
        label.prepend(input);
        el('people').append(label);
      }
    };
    el('kind').onchange();
    el('dialog').showModal();
  } catch (error) {
    warn(error);
  }
};

submit('create', async form => {
  const users = new FormData(form).getAll('user').map(Number);
  const title = el('group').hidden ? undefined : el('group').value;
  const room = await request('/rooms', { users, title });
  el('dialog').close();
  selectRoom(room.id);
});

submit('composer', async form => {
  const body = form.elements.body.value;
  const room = active;
  await request('/messages/' + room, { body });
  if (room === active && form.elements.body.value === body) {
    form.reset();
    form.elements.body.focus();
  }
  await refresh();
});

function showRooms(rooms) {
  const snapshot = JSON.stringify(rooms);
  if (snapshot === previous) return;
  previous = snapshot;
  el('rooms').replaceChildren();
  for (const room of rooms) {
    const name = room.title || room.people;
    const button = element('button', '');
    button.append(element('b', name), element('small', room.preview || 'Немає повідомлень'));
    button.onclick = () => selectRoom(room.id);
    if (room.id === active) {
      button.className = 'selected';
      el('title').textContent = name;
      el('members').textContent = room.title ? me.name + ', ' + room.people : 'Особистий чат';
    }
    el('rooms').append(button);
  }
}

const date = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' });

async function refresh() {
  if (loading) {
    pending = true;
    return;
  }
  pending = false;
  loading = true;
  const room = active;
  try {
    const state = await request('/state');
    if (!state || room !== active) return;
    if (me && me.id !== state.me.id) return location.reload();
    me = state.me;
    el('account').textContent = '@' + me.name;
    el('chat').hidden = false;
    showRooms(state.rooms);
    if (!room) return;
    const feed = el('feed');
    const messages = await request('/messages/' + room + '?after=' + cursor);
    if (room !== active) return;
    const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 70;
    for (const message of messages) {
      const bubble = element('div', '');
      if (message.name === me.name) bubble.className = 'mine';
      bubble.append(element('b', message.name), element('p', message.body),
        element('small', date.format(message.sent)));
      feed.append(bubble);
      cursor = message.id;
    }
    if (follow) feed.scrollTop = feed.scrollHeight;
    if (messages.length === 200) setTimeout(refresh, 0);
  } catch (error) {
    warn(error);
  } finally {
    loading = false;
    if (pending || active !== room) refresh();
  }
}

const connection = new signalR.HubConnectionBuilder()
  .withUrl('/chat')
  .withAutomaticReconnect()
  .build();

async function connect() {
  try {
    await connection.start();
    await refresh();
  } catch {
    await refresh();
    if (me) setTimeout(connect, 3000);
  }
}

connection.on('Changed', refresh);
connection.onreconnected(refresh);
connection.onclose(() => setTimeout(connect, 3000));
refresh().then(() => { if (me) connect(); });
