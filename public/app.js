const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const MARK = { done: '✓', late: 'L', sick: 'S', missed: '✕', open: '', none: '', out: '–' };
const WORD = { done: 'Done', late: 'Late', sick: 'Sick day', missed: 'Missed', open: 'Still to go', none: 'Nothing logged', out: 'Out' };
let S = null, me = Number(store.get('me')) || null, tab = 'today', busy = false, gridScrolled = false;

// Builds elements. Text always goes in as text, so names and notes can't inject markup.
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'on') el.addEventListener('click', v);
    else if (k === 'submit') el.addEventListener('submit', (e) => { e.preventDefault(); v(e); });
    else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}
const person = (id) => S.people.find((p) => p.id === id);
const mine = () => person(me);
const logOf = (id, day) => S.logs.find((l) => l.p === id && l.day === day);
const pollOf = (id, day) => S.polls.find((p) => p.person === id && p.day === day);
const plus = (day, n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const nice = (day, long) => new Date(day + 'T00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: long ? 'long' : 'short', day: 'numeric', weekday: long ? 'long' : undefined });
const inRange = (day) => day >= S.challenge.start && day <= S.challenge.end;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const img = (id, alt) => h('img', { src: '/api?photo=' + id, alt, loading: 'lazy' });

function status(p, day) {
  const l = logOf(p.id, day);
  if (l) return l.status;
  if (p.missed.includes(day)) return 'missed';
  if (p.out_day && day > p.out_day) return 'out';
  return day === p.today ? 'open' : 'none';
}

async function call(body = {}) {
  const res = await fetch('/api', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ me, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...body }),
  });
  const data = await res.json().catch(() => ({ error: 'Something went wrong. Try again in a moment.' }));
  if (!res.ok) throw new Error(data.error);
  S = data;
  me = data.me;
  store.set('me', me && String(me));
}
async function act(body, said) {
  if (busy) return false;
  busy = true;
  document.body.setAttribute('aria-busy', 'true');
  try {
    await call(body);
    draw();
    if (said) toast(said);
    return true;
  } catch (e) {
    toast(e instanceof TypeError ? "You're offline. Nothing was saved." : e.message);
    return false;
  } finally { busy = false; document.body.removeAttribute('aria-busy'); }
}
let timer;
function toast(text) {
  const t = $('toast');
  // A dialog sits above the page, so the message has to move inside it to be seen.
  ($('sheet').open ? $('sheet') : document.body).append(t);
  t.textContent = text; t.className = 'show';
  clearTimeout(timer); timer = setTimeout(() => (t.className = ''), 3500);
}

function pickPhoto() {
  return new Promise((done) => {
    const f = $('file');
    f.value = '';
    f.onchange = async () => {
      if (!f.files[0]) return;
      try { done(await shrink(f.files[0])); } catch { toast("That photo couldn't be read. Try another one."); }
    };
    f.click();
  });
}
async function shrink(file) {
  const url = URL.createObjectURL(file), i = new Image();
  i.src = url;
  await i.decode();
  const c = document.createElement('canvas');
  let size = 1280, out;
  do {
    const k = Math.min(1, size / Math.max(i.naturalWidth, i.naturalHeight));
    c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', 0.72);
    size *= 0.75;
  } while (out.length > 4e5 && size > 400); // about 0.3 MB
  URL.revokeObjectURL(url);
  return out;
}

function sheet(...kids) {
  const s = $('sheet');
  document.body.append($('toast'));
  s.replaceChildren(...kids.flat().filter(Boolean), h('.row', null, h('button.grow', { on: () => s.close() }, 'Close')));
  if (!s.open) s.showModal();
}
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').close(); });
$('sheet').addEventListener('close', () => document.body.append($('toast')));

function daySheet(p, day) {
  const st = status(p, day), l = logOf(p.id, day), poll = pollOf(p.id, day), own = p.id === me && !p.out_day;
  const today = p.today, past = day < today, before = day < p.start_day;
  const save = async (body, said) => { if (await act(body, said)) daySheet(person(p.id), day); };
  const needs = S.needsPoll.some((n) => n.person === p.id && n.day === day);
  const note = own && l && h('textarea', { rows: 2, maxLength: 280, placeholder: 'Add a note', 'aria-label': 'Note' });
  if (note) note.value = l.note ?? '';
  const canSick = st !== 'sick' && (day >= plus(today, -1) || before || st === 'done');
  sheet(
    h('h1', null, nice(day, true)),
    h('p', null, h('b', { className: st, style: 'color:var(--c)' }, WORD[st]), ` · ${p.name}`),
    l?.photo && img(l.photo, `${p.name}'s workout photo`),
    !own && l?.note && h('p', null, l.note),
    note && [note, h('.row', null,
      h('button', { on: () => save({ action: 'log', day, status: l.status === 'sick' ? 'sick' : 'done', note: note.value }, 'Note saved') }, 'Save note'),
      h('button', { on: async () => save({ action: 'log', day, status: l.status === 'sick' ? 'sick' : 'done', photo: await pickPhoto() }, 'Photo added') }, l.photo ? 'Change photo' : 'Add photo'),
      l.photo && h('button', { on: () => save({ action: 'log', day, status: l.status === 'sick' ? 'sick' : 'done', removePhoto: true }, 'Photo removed') }, 'Remove photo'))],
    own && inRange(day) && day <= today && [
      h('.row', null,
        !['done', 'late'].includes(st) && h('button.main', { on: () => save({ action: 'log', day, status: 'done' }, 'Saved') }, past && !before ? 'I did it (saves as late)' : 'Done'),
        canSick && h('button', { on: () => save({ action: 'log', day, status: 'sick' }, 'Saved as a sick day') }, 'Sick day'),
        l && h('button', { on: () => save({ action: 'unlog', day }, 'Cleared') }, 'Clear this day')),
      past && !before && h('p.small.dim', { style: 'margin-top:10px' }, 'Changes to past days are visible to everyone. Logging late still means the group picks a punishment.')],
    needs && !mine()?.out_day && h('.row', null, h('button.main', { on: async () => { if (await startPoll(p.id, day)) $('sheet').close(); } }, 'Start a punishment poll')),
    poll && h('.row', null, h('button', { on: () => { $('sheet').close(); go('polls'); } }, 'See the poll')),
  );
}
const startPoll = async (id, day) => {
  const ok = await act({ action: 'startPoll', person: id, day }, 'Poll started. It closes in 48 hours.');
  if (ok) go('polls');
  return ok;
};

function join() {
  const input = h('input', { maxLength: 30, placeholder: 'Your name', autocomplete: 'given-name', 'aria-label': 'Your name' });
  input.dataset.keep = 'name';
  const enter = (name) => act({ action: 'join', name }, `Hi ${name}`);
  return [
    h('h1', null, S.challenge.name),
    h('p.dim', null, 'Work out every day. Log it before midnight, wherever you are.'),
    h('form', { submit: () => enter(input.value.trim()), style: 'margin-top:22px' },
      h('h2', null, "What's your name?"), input,
      h('.row', { style: 'margin-top:10px' }, h('button.main.grow', { type: 'submit' }, 'Join'))),
    hint(),
    S.people.length > 0 && [h('h2', null, 'Already on the list? Tap your name'),
      h('.row', null, S.people.map((p) => h('button', { on: () => enter(p.name) }, p.name)))],
  ];
}

function today() {
  const p = mine(), day = p.today, l = logOf(me, day), y = plus(day, -1);
  const live = inRange(day);
  const order = { done: 0, late: 0, sick: 1, open: 2, none: 3, out: 4 };
  const group = S.people.map((q) => ({ q, st: q.out_day ? 'out' : inRange(q.today) ? status(q, q.today) : 'none' }))
    .sort((a, b) => order[a.st] - order[b.st] || b.q.streak - a.q.streak);
  const did = group.filter((g) => g.st === 'done').length, inIt = group.filter((g) => g.st !== 'out').length;
  const owed = S.polls.find((x) => x.person === me && !x.served && x.options.some((o) => o.id === x.winner && o.kind === 'custom'));
  return [
    h('h1', null, nice(day, true)),
    h('p.dim', null, `${p.name} · ${p.streak}-day streak`),
    hint(),
    p.out_day ? h('.note', null, "You're out of the challenge. You can still follow along here.")
      : !live ? h('.note', null, day < S.challenge.start ? `The challenge starts ${nice(S.challenge.start, true)}. You're on the list.` : 'The challenge is over. Nice work.')
      : l ? h('.logged.' + l.status, null, h('b', null, l.status === 'sick' ? 'Sick day logged' : 'Done for today'),
          l.photo && img(l.photo, 'Your workout photo'), l.note && h('p', null, l.note),
          h('.row', { style: 'margin-top:10px' },
            !l.photo && l.status !== 'sick' && h('button', { on: async () => act({ action: 'log', day, status: 'done', photo: await pickPhoto() }, 'Photo added') }, 'Add photo'),
            h('button', { on: () => daySheet(p, day) }, l.note ? 'Edit' : 'Add note'),
            h('button', { on: () => act({ action: 'unlog', day }, 'Undone') }, 'Undo')))
      : [h('button.done-btn', { on: () => act({ action: 'log', day, status: 'done' }, 'Logged. Nice one.') }, 'Done'),
          h('.row', null,
            h('button.grow', { on: async () => act({ action: 'log', day, status: 'done', photo: await pickPhoto() }, 'Logged with a photo') }, 'Done with photo'),
            h('button.grow', { on: () => act({ action: 'log', day, status: 'sick' }, 'Sick day logged') }, 'Sick day'))],
    !p.out_day && p.missed.includes(y) && h('.note', null, h('p', null, `Nothing logged for yesterday, ${nice(y)}.`),
      h('button', { on: () => daySheet(p, y) }, 'Log yesterday')),
    owed && h('.note', null, h('p', null, 'You owe the group: ', h('b', null, owed.options.find((o) => o.id === owed.winner).text)),
      h('button', { on: () => go('polls') }, 'Go to polls')),
    h('h2', null, live ? `${did} of ${inIt} done today` : plural(inIt, 'person').replace('persons', 'people') + ' in'),
    h('ul.list', null, group.map(({ q, st }) => h('li', null, h('button.person', { on: () => (inRange(q.today) ? daySheet(q, q.today) : go('month')) },
      h('span.mark.' + st, { 'aria-hidden': 'true' }, MARK[st]),
      h('span.grow', null, q.name, h('small', null, `${inRange(q.today) || q.out_day ? WORD[st] + ' · ' : ''}${nice(q.today)} there`)),
      h('span.streak', null, plural(q.streak, 'day')))))),
    S.activity.length > 0 && [h('h2', null, 'Changes to past days'), h('ul.list.small', null, S.activity.slice(0, 8).map((a) =>
      h('li', { style: 'padding:8px 0' }, `${person(a.p)?.name} ${a.text.replace(/\d{4}-\d\d-\d\d/g, (d) => nice(d))}`)))],
    h('div', null, hintLink()),
    h('button.link.small.dim', { on: () => { me = null; store.set('me', null); draw(); } }, `Not ${p.name}? Switch name`),
  ];
}

// Home-screen install. Android browsers can offer a one-tap install and say if it's already there.
// iPhones can do neither, so they get steps and a dismiss button.
const UA = navigator.userAgent;
const device = /Android/.test(UA) ? 'android' : /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1) ? 'ios' : null;
const inApp = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|; wv\)/.test(UA) || (device === 'ios' && !/Safari\//.test(UA));
let installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, prompter = null;
const redraw = () => { if (S) draw(); };
addEventListener('beforeinstallprompt', (e) => { if (!device) return; e.preventDefault(); prompter = e; redraw(); });
addEventListener('appinstalled', () => { installed = true; prompter = null; redraw(); toast('Added. Open it from your home screen next time.'); });
if (!installed) navigator.getInstalledRelatedApps?.().then((apps) => { if (apps.length) { installed = true; redraw(); } }).catch(() => {});

function shareIcon() {
  const make = (tag, props) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in props) el.setAttribute(k, props[k]); return el; };
  const svg = make('svg', { viewBox: '0 0 24 24', class: 'share', 'aria-hidden': 'true' });
  svg.append(make('path', { d: 'M12 15V3M8 6.5 12 2.5l4 4M8 10H5v11h14V10h-3' }));
  return svg;
}
function installSteps() {
  const b = (t) => h('b', null, t);
  if (inApp) return [['Open the menu in this window and choose ', b(device === 'ios' ? 'Open in Safari' : 'Open in browser'), '.'], ['Follow the steps you see there.']];
  if (device === 'ios') return [
    ['Tap ', b('Share'), ' ', shareIcon(), /CriOS|FxiOS|EdgiOS/.test(UA) ? ' in the address bar or menu.' : ". Don't see it? Tap ••• first."],
    ['Tap ', b('Add to Home Screen'), '. You may need to scroll or tap ', b('View More'), '.'],
    ['Tap ', b('Add'), ', then open the app from your home screen and tap your name.']];
  return [
    /SamsungBrowser/.test(UA) ? ['Tap the install icon in the address bar, or open the browser menu.'] : ['Tap ', b('⋮'), ' next to the address bar.'],
    ['Tap ', b('Install app'), ' or ', b('Add to Home screen'), '.'],
    ['Confirm, then open the app from your home screen.']];
}
function hint() {
  if (!device || installed || store.get('install') === 'hide') return null;
  const hide = h('button', { on: () => { store.set('install', 'hide'); draw(); } }, prompter ? 'Not now' : 'Got it');
  return h('section.note.install', { ariaLabel: 'Install the app' },
    h('p', null, h('b', null, 'Add this to your home screen')),
    prompter ? h('p', null, 'It opens like any other app, with no app store.') : h('ol', null, installSteps().map((s) => h('li', null, s))),
    h('.row', null, prompter && h('button.main', { on: async () => {
      const e = prompter;
      prompter = null; // a prompt works once; after that, fall back to the steps
      await e.prompt();
      if ((await e.userChoice).outcome !== 'accepted') redraw();
    } }, 'Install'), hide));
}
const hintLink = () => device && !installed && store.get('install') === 'hide'
  && h('button.link.small.dim', { on: () => { store.set('install', null); go('today'); } }, 'How to add this to your home screen');

function month() {
  const days = [];
  for (let d = S.challenge.start; d <= S.challenge.end; d = plus(d, 1)) days.push(d);
  const now = mine().today;
  const wrap = h('.scroll', { tabIndex: 0, role: 'region', ariaLabel: 'Month grid' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, ''), days.map((d) => h('th', { className: d === now ? 'now' : '' }, String(+d.slice(8)))))),
    h('tbody', null, S.people.map((p) => h('tr', null, h('th', { scope: 'row' }, p.name), days.map((d) => {
      const st = status(p, d);
      return h('td', null, st === 'out' ? null : h('button.' + st, { ariaLabel: `${p.name}, ${nice(d)}: ${WORD[st]}`, disabled: d > p.today, on: () => daySheet(p, d) }, MARK[st]));
    }))))));
  if (!gridScrolled) requestAnimationFrame(() => {
    const cell = wrap.querySelector('th.now');
    if (cell) wrap.scrollLeft = cell.offsetLeft - wrap.clientWidth * 0.6;
    gridScrolled = true;
  });
  return [h('h1', null, S.challenge.name), h('p.dim', null, 'Tap a day to see its photo and note, or to change one of yours.'), wrap,
    h('.key', null, ['done', 'late', 'sick', 'missed'].map((s) => h('span', null, h('span.mark.' + s, null, MARK[s]), WORD[s])))];
}

function photos() {
  const all = [
    ...S.logs.filter((l) => l.photo).map((l) => ({ id: l.photo, who: person(l.p), at: l.at, day: l.day, text: l.note })),
    ...S.polls.filter((p) => p.servedPhoto).map((p) => ({ id: p.servedPhoto, who: person(p.person), at: p.served, day: p.day, text: `Punishment done: ${p.options.find((o) => o.id === p.winner)?.text}` })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  return [h('h1', null, 'Photos'), all.length ? h('.feed', { style: 'margin-top:14px' }, all.map((x) => h('figure', null, img(x.id, `Photo from ${x.who.name}`),
    h('figcaption', null, h('b', null, x.who.name), ` · ${nice(x.day)}`, x.text && h('p', null, x.text)))))
    : h('p.dim', null, 'No photos yet. Tap "Done with photo" on the Today tab to add the first one.')];
}

function left(closes) {
  const m = Math.max(1, Math.round((Date.parse(closes) - Date.now()) / 6e4));
  return m >= 60 ? plural(Math.round(m / 60), 'hour') : plural(m, 'minute');
}
function pollCard(p) {
  const who = person(p.person), total = p.options.reduce((n, o) => n + o.votes.length, 0), open = !p.winner;
  const can = open && p.person !== me && !mine().out_day;
  const win = p.options.find((o) => o.id === p.winner);
  const input = h('input', { maxLength: 80, placeholder: 'Add a punishment', 'aria-label': 'Add a punishment' });
  input.dataset.keep = 'opt' + p.id;
  return h('section.poll', null,
    h('h3', null, `${who.name}, ${nice(p.day)}`),
    h('p.small.dim', null, `${WORD[status(who, p.day)]} · started by ${person(p.by)?.name} · ${open ? `closes in ${left(p.closes)}` : 'closed'}`),
    win && h('p', null, 'Result: ', h('b', null, win.text), p.tied && ' (picked at random after a tie)'),
    p.options.map((o) => h('button.opt' + (o.votes.includes(me) ? '.mine' : ''), { disabled: !can, ariaPressed: String(o.votes.includes(me)), on: () => act({ action: 'vote', poll: p.id, option: o.id }, 'Vote saved') },
      h('i', { style: `width:${total ? (100 * o.votes.length) / total : 0}%` }),
      h('span', null, o.text, h('small', null, o.votes.map((v) => person(v).name).join(', '))), h('b', null, String(o.votes.length)))),
    open && p.person === me && h('p.small.dim', null, "You can add options, but you can't vote on your own punishment."),
    open && !mine().out_day && h('form.row', { submit: async () => { const text = input.value; input.value = ''; if (!(await act({ action: 'addOption', poll: p.id, text }, 'Option added'))) input.value = text; } },
      h('.grow', null, input), h('button', { type: 'submit' }, 'Add')),
    win?.kind === 'custom' && (p.served
      ? [h('p', null, h('b.done', { style: 'color:var(--c)' }, '✓ Punishment done')), p.servedPhoto && h('.feed', null, img(p.servedPhoto, 'Punishment photo')),
        p.person === me && h('button.link.small', { on: () => act({ action: 'served', poll: p.id, undo: true }, 'Undone') }, 'Undo')]
      : p.person === me ? h('.row', null, h('button.main', { on: () => act({ action: 'served', poll: p.id }, 'Marked as done') }, "I've done it"),
          h('button', { on: async () => act({ action: 'served', poll: p.id, photo: await pickPhoto() }, 'Marked as done') }, 'Done with photo'))
      : h('p.dim', null, `Waiting for ${who.name} to do it.`)));
}
function polls() {
  const open = S.polls.filter((p) => !p.winner), closed = S.polls.filter((p) => p.winner);
  const can = !mine().out_day;
  return [h('h1', null, 'Punishment polls'),
    h('p.dim', null, 'Polls run for 48 hours. A tie is settled at random, and a poll with no votes runs again.'),
    open.length > 0 && [h('h2', null, 'Voting now'), open.map(pollCard)],
    S.needsPoll.length > 0 && [h('h2', null, 'Needs a poll'), h('ul.list', null, S.needsPoll.map((n) => h('li.row', { style: 'padding:8px 0' },
      h('span.mark.' + n.status, { ariaHidden: 'true' }, MARK[n.status]), h('span.grow', null, person(n.person).name, h('small.dim', { style: 'display:block' }, `${WORD[n.status]} · ${nice(n.day)}`)),
      can && h('button', { on: () => startPoll(n.person, n.day) }, 'Start poll'))))],
    closed.length > 0 && [h('h2', null, 'Decided'), closed.map(pollCard)],
    !S.needsPoll.length && !S.polls.length && h('.note', null, 'Nobody has missed a day yet.')];
}

const TABS = { today: ['Today', today], month: ['Month', month], photos: ['Photos', photos], polls: ['Polls', polls] };
function go(name) { tab = name; gridScrolled = false; draw(); scrollTo(0, 0); }
function draw() {
  const joined = !!(me && mine());
  $('tabs').hidden = !joined;
  // Keep half-typed text, focus and grid position when fresh data arrives.
  const typed = [...document.querySelectorAll('[data-keep]')].map((e) => [e.dataset.keep, e.value, e === document.activeElement]);
  const x = document.querySelector('.scroll')?.scrollLeft;
  $('app').replaceChildren(...(joined ? TABS[tab][1]() : join()).flat(9).filter((n) => n != null && n !== false));
  for (const [k, v, f] of typed) { const e = document.querySelector(`[data-keep="${k}"]`); if (e) { e.value = v; if (f) e.focus(); } }
  const grid = document.querySelector('.scroll');
  if (grid && gridScrolled) grid.scrollLeft = x;
  if (!joined) return;
  const todo = S.needsPoll.length + S.polls.filter((p) => !p.winner && p.person !== me && !p.options.some((o) => o.votes.includes(me))).length;
  $('tabs').replaceChildren(...Object.entries(TABS).map(([k, [label]]) => h('button', { on: () => go(k), 'aria-current': k === tab ? 'page' : null },
    label, k === 'polls' && todo > 0 && !mine().out_day && h('em', { ariaLabel: `${todo} waiting` }, String(todo)))));
}
async function refresh() {
  if (busy || document.hidden || $('sheet').open || (!me && S)) return;
  try { await call(); draw(); } catch (e) {
    if (!S) $('app').replaceChildren(h('.wait', null, h('p', null, e instanceof TypeError ? "You're offline." : e.message), h('button', { on: refresh }, 'Try again')));
  }
}
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 120000);
refresh();
