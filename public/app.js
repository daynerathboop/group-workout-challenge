const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const NAME = 'Ratbags Workout Challenge';
const WORD = { done: 'Done', late: 'Late', sick: 'Sick day', wait: 'Sick, needs a vouch', missed: 'Missed', open: 'Still to go', none: 'Nothing logged', out: 'Out' };
// The month's workout. People do either one.
const REPS = '20 reps each. Single-leg moves: 10 each side.';
const WORKOUTS = [
  { name: 'Main', moves: ['Lateral lunge to knee lift', 'Shrimp squat', 'Push-ups', 'Shoulder CARs', 'Bear plank taps', "World's greatest stretch", ['Horse stance', '30 sec hold'], 'Downdog walkouts'] },
  { name: 'Mobility', moves: ['Horse stance', 'Downdog walkouts', "World's greatest stretch", 'Scorpion shoulder stretch', '90/90 hip switch', 'Half-kneeling hip flexor stretch'] },
];
let S = null, me = Number(store.get('me')) || null, tab = 'today', busy = false;
let justDone = false, replying = null, shown = 30;

// Builds elements. Text always goes in as text, so names and posts can't inject markup.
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
const called = (p) => (p.id === me ? 'You' : p.name);
const logOf = (id, day) => S.logs.find((l) => l.p === id && l.day === day);
const pollOf = (id, day) => S.polls.find((p) => p.person === id && p.day === day);
const plus = (day, n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10);
const nice = (day, long) => new Date(day + 'T00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: long ? 'long' : 'short', day: 'numeric', weekday: long ? 'long' : undefined });
const inRange = (day) => day >= S.challenge.start && day <= S.challenge.end;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dayNo = (day) => Math.round((Date.parse(day) - Date.parse(S.challenge.start)) / 864e5) + 1;
const allDays = () => Array.from({ length: dayNo(S.challenge.end) }, (_, i) => plus(S.challenge.start, i));
const count = (p) => S.logs.filter((l) => l.p === p.id && l.status !== 'sick').length;
const clock = (at, tz) => {
  const o = { hour: 'numeric', minute: '2-digit' };
  // An older phone may not know a newer time zone name someone else's phone sent.
  try { return new Date(at).toLocaleTimeString('en-US', { ...o, timeZone: tz }); } catch { return new Date(at).toLocaleTimeString('en-US', o); }
};
const phoneDay = () => { const n = new Date(); return [n.getFullYear(), n.getMonth() + 1, n.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); };
const img = (id, alt) => h('img', { src: '/api?photo=' + id, alt, loading: 'lazy' });

function status(p, day) {
  const l = logOf(p.id, day);
  if (p.missed.includes(day)) return 'missed'; // includes sick days nobody vouched for in time
  if (l) return l.status === 'sick' && !l.vouched_by && day >= p.start_day ? 'wait' : l.status;
  if (p.out_day && day > p.out_day) return 'out';
  return day === p.today ? 'open' : 'none';
}

function svg(cls, ...paths) {
  const make = (tag, props) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in props) el.setAttribute(k, props[k]); return el; };
  const el = make('svg', { viewBox: '0 0 24 24', class: cls, 'aria-hidden': 'true' });
  el.append(...paths.map((d) => make('path', { d })));
  return el;
}
const TICK = 'M4 12.5 9.5 18 20 6', CROSS = 'M6 6 18 18M18 6 6 18';
const box = (st, cls = '') => h('span.bx.' + st + cls, { ariaHidden: 'true' }, st === 'done' || st === 'late' ? svg('ck', TICK) : st === 'missed' ? svg('ck', CROSS) : st === 'sick' ? 'S' : st === 'wait' ? 'S?' : st === 'out' ? '–' : null);
const canVouch = (l) => l?.status === 'sick' && !l.vouched_by && l.p !== me && l.day >= person(l.p).start_day && !mine()?.out_day && !pollOf(l.p, l.day);
const vouch = (l, undo) => act({ action: 'vouch', person: l.p, day: l.day, undo }, undo ? 'Vouch taken back' : `You vouched for ${person(l.p).name}`);
const vouchedBy = (l) => (l.vouched_by && l.vouched_by !== l.p ? `${called(person(l.vouched_by))} vouched for ${l.p === me ? 'you' : person(l.p).name}.` : '');
const strip = (p) => {
  const days = allDays();
  return h('.strip', { role: 'img', ariaLabel: `${count(p)} done, ${p.missed.length} missed` }, days.map((d) => h('i.' + status(p, d))));
};
const card = (title, tag, ...kids) => h('section.card', null, title && h('.hd', null, h('h2', null, title), tag && h('span.tag', null, tag)), kids);
const pad = (...kids) => h('.pad', null, kids);

async function call(body = {}) {
  const from = me, stop = new AbortController(), limit = setTimeout(() => stop.abort(), body.photo ? 90000 : 25000);
  let res, data;
  try {
    res = await fetch('/api', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: stop.signal,
      body: JSON.stringify({ me, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, hash: S?.hash, rev: S?.rev, ...body }),
    });
    data = JSON.parse(await res.text());
  } catch (e) {
    throw Object.assign(new Error(e instanceof SyntaxError ? 'Something went wrong. Try again in a moment.' : "You're offline."), { lost: !(e instanceof SyntaxError) });
  } finally { clearTimeout(limit); }
  if (!res.ok) throw new Error(data.error);
  // Answers can arrive out of order. Never swap a newer screen for an older one, or bring back a name that was switched off.
  if (me !== from || data.rev < S?.rev) return;
  if (data.same) { if (data.hash === S?.hash) S.rev = data.rev; return; }
  S = data;
  me = data.me;
  store.set('me', me && String(me));
}
async function act(body, said) {
  if (busy) { toast('Still saving the last one.'); return false; }
  busy = true;
  document.body.setAttribute('aria-busy', 'true');
  if (body.photo) toast('Sending your photo…', 90000);
  let lost = false;
  try {
    await call(body);
    draw();
    toast(said);
    return true;
  } catch (e) {
    lost = e.lost;
    toast(!lost ? e.message : navigator.onLine === false ? "You're offline. Nothing was saved." : 'The connection dropped. Check if it saved before you try again.');
    return false;
  } finally { busy = false; document.body.removeAttribute('aria-busy'); if (lost) refresh(); }
}
// A screen left open overnight still shows yesterday. Catch up before acting on "today". Null if it couldn't.
async function newDay() {
  const was = mine().today;
  if (was === phoneDay()) return false;
  return (await act({})) && mine() ? mine().today !== was : null;
}
let timer;
function toast(text, ms = 3500) {
  const t = $('toast');
  if (!text) { t.className = ''; return; }
  // A dialog sits above the page, so the message has to move inside it to be seen.
  ($('sheet').open ? $('sheet') : document.body).append(t);
  t.textContent = text; t.className = 'show';
  clearTimeout(timer); timer = setTimeout(() => (t.className = ''), ms);
}

// Android's photo picker has no camera in it, so ask first. iPhones offer the camera in their own menu.
function pickPhoto() {
  if (device !== 'android') return openPicker(false);
  return new Promise((done) => {
    const s = $('source'), pick = (camera) => () => { s.close(); done(openPicker(camera)); };
    s.replaceChildren(h('h1', null, 'Add a photo'),
      h('button.main.wide', { on: pick(true) }, 'Take a photo'),
      h('button.wide', { on: pick(false) }, 'Choose from your photos'),
      h('button.wide.link', { on: () => s.close() }, 'Cancel'));
    s.showModal();
  });
}
$('source').addEventListener('click', (e) => { if (e.target === $('source')) $('source').close(); });
function openPicker(camera) {
  return new Promise((done) => {
    const f = $('file');
    if (camera) f.setAttribute('capture', 'environment'); else f.removeAttribute('capture');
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
  try { await new Promise((ok, no) => { i.onload = ok; i.onerror = no; i.src = url; }); } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
  const c = document.createElement('canvas');
  let size = 1280, out;
  do {
    const k = Math.min(1, size / Math.max(i.naturalWidth, i.naturalHeight));
    c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', 0.72);
    size *= 0.75;
  } while (out.length > 4e5 && size > 400); // about 0.3 MB
  return out;
}

function sheet(...kids) {
  const s = $('sheet');
  document.body.append($('toast'));
  s.replaceChildren(...kids.flat().filter(Boolean), h('.row', null, h('button.grow', { on: () => s.close() }, 'Close')));
  if (!s.open) { s.showModal(); s.scrollTop = 0; } // focus lands on Close, which can scroll a long sheet down
}
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').close(); });
$('sheet').addEventListener('close', () => document.body.append($('toast')));

function daySheet(p, day) {
  const st = status(p, day), l = logOf(p.id, day), poll = pollOf(p.id, day), own = p.id === me && !p.out_day;
  const today = p.today, past = day < today, before = day < p.start_day;
  const save = async (body, said) => { if (await act(body, said)) daySheet(person(p.id), day); };
  const needs = S.needsPoll.some((n) => n.person === p.id && n.day === day);
  const same = l?.status === 'sick' ? 'sick' : 'done';
  const canSick = !poll && l?.status !== 'sick' && (day >= plus(today, -1) || before || st === 'done');
  sheet(
    h('.hd', null, h('h1', null, `Day ${dayNo(day)}`), h('span.tag.' + st, null, WORD[st])),
    h('p.dim', null, `${called(p)} · ${nice(day, true)}`),
    l?.photo && img(l.photo, `${p.name}'s workout photo`),
    l?.status === 'sick' && h('p.line', null, vouchedBy(l) || (l.vouched_by || before ? 'Sick day.' : st === 'missed' ? 'Called in sick, but nobody vouched in time.' : own ? `Someone else has to vouch for you by the end of ${nice(plus(day, 1))}, or it counts as missed.` : 'Nobody has vouched for this sick day yet.')),
    canVouch(l) && h('.row', null, h('button.main', { on: async () => { if (await vouch(l)) daySheet(person(p.id), day); } }, `Vouch for ${p.name}`)),
    l?.vouched_by === me && l.p !== me && h('.row', null, h('button', { on: async () => { if (await vouch(l, true)) daySheet(person(p.id), day); } }, 'Take back your vouch')),
    own && l && h('.row', null,
      h('button', { on: async () => save({ action: 'log', day, status: same, photo: await pickPhoto() }, 'Photo added') }, l.photo ? 'Change photo' : 'Add photo'),
      l.photo && h('button', { on: () => save({ action: 'log', day, status: same, removePhoto: true }, 'Photo removed') }, 'Remove photo')),
    own && inRange(day) && day <= today && [
      h('.row', null,
        !['done', 'late'].includes(st) && h('button.main', { on: () => save({ action: 'log', day, status: 'done' }, 'Logged') }, past && !before ? 'I did it (saves as late)' : 'Log it'),
        canSick && h('button', { on: () => save({ action: 'log', day, status: 'sick' }, 'Now get someone to vouch for you') }, 'Sick day'),
        l && h('button', { on: () => save({ action: 'unlog', day }, 'Cleared') }, 'Clear this day')),
      past && !before && h('p.small.dim', { style: 'margin-top:12px' }, 'Changes to past days are visible to everyone. Logging late still means the group picks a punishment.')],
    needs && !mine()?.out_day && h('.row', null, h('button.main', { on: async () => { if (await startPoll(p.id, day)) $('sheet').close(); } }, 'Start a punishment poll')),
    poll && h('.row', null, h('button', { on: () => { $('sheet').close(); go('polls'); } }, 'See the poll')),
  );
}
function personSheet(p) {
  sheet(
    h('.hd', null, h('h1', null, called(p)), h('span.tag', null, `${p.streak} day streak`)),
    h('p.dim', null, `${count(p)} done · ${p.missed.length} missed. Tap a day to see it.`),
    h('.days', null, allDays().map((d) => {
      const st = status(p, d);
      return h('button.' + st, { ariaLabel: `${nice(d)}: ${WORD[st]}`, disabled: d > p.today || st === 'out', on: () => daySheet(p, d) }, String(dayNo(d)));
    })), key());
}
function groupDaySheet(day) {
  sheet(h('h1', null, `Day ${dayNo(day)}`), h('p.dim', null, nice(day, true)),
    h('ul.list', null, S.people.map((p) => { const st = status(p, day); return h('li', null, h('button.person', { on: () => daySheet(p, day) },
      h('span.grow', null, called(p)), h('span.dim.small', null, WORD[st]), box(st))); })));
}
const key = () => h('.key', null, ['done', 'late', 'missed', 'sick', 'open'].map((s) => h('span', null, h('i.' + s), s === 'sick' ? 'Sick' : s === 'open' ? 'Today, not logged' : WORD[s])));
const startPoll = async (id, day) => {
  const ok = await act({ action: 'startPoll', person: id, day }, 'Poll started. It closes in 48 hours.');
  if (ok) go('polls');
  return ok;
};

function join() {
  const input = h('input', { maxLength: 30, placeholder: 'Your name', autocomplete: 'given-name', 'aria-label': 'Your name' });
  input.dataset.keep = 'name';
  const enter = (name) => act({ action: 'join', name }, `You're in, ${name}.`);
  // Someone else may have joined since this screen loaded, so a taken name needs the latest list to tap.
  const typed = async (name) => { if (!(await act({ action: 'join', name, fresh: true }, `You're in, ${name}.`))) { await call().catch(() => {}); draw(); } };
  return [
    h('.top', null, h('div', null, h('p', null, `${nice(S.challenge.start)} to ${nice(S.challenge.end)}`), h('h1', null, NAME))),
    card("What's your name?", null, pad(
      h('p.dim', null, 'Work out every day. Log it before midnight, wherever you are.'),
      h('form', { submit: () => typed(input.value.trim()) }, input, h('button.main.wide', { type: 'submit' }, 'Join')))),
    hint(),
    S.people.length > 0 && card('Already in?', 'Tap your name', pad(h('.row', null, S.people.map((p) => h('button', { on: () => enter(p.name) }, p.name))))),
  ];
}

function untilMidnight() {
  const n = new Date(), m = Math.max(1, Math.ceil((new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1) - n) / 6e4));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`;
}
setInterval(() => { if ($('left')) $('left').textContent = untilMidnight(); if (S && mine() && mine().today !== phoneDay()) refresh(); }, 15000);

// The icon, drawn at full size, when today's workout goes in.
function slam() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = h('.slam', { ariaHidden: 'true' }, h('.tally', null, h('i'), h('i'), h('i'), h('i'), h('b')));
  document.body.append(el);
  setTimeout(() => navigator.vibrate?.(25), 420);
  setTimeout(() => el.remove(), 1500);
}
async function logToday(body, said) {
  if ((await newDay()) === null) return;
  const p = mine(), first = !logOf(me, p.today);
  if (!inRange(p.today) || (!first && !body)) return;
  justDone = true;
  const ok = await act({ action: 'log', day: p.today, status: 'done', ...body }, said);
  justDone = false;
  if (ok && first) slam();
}
async function withPhoto(send) { const photo = await pickPhoto(); return send(photo); }

function logCard(p) {
  const day = p.today, l = logOf(me, day), did = l && l.status !== 'sick';
  const past = [-2, -1].map((n) => plus(day, n)).filter((d) => d >= S.challenge.start);
  const short = (d) => new Date(d + 'T00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }) + ' ' + +d.slice(8);
  return card('Your log', `${p.streak} day streak`, pad(strip(p)),
    h('.log', null,
      past.map((d) => { const st = status(p, d); return h('button.tr', { on: () => daySheet(p, d), ariaLabel: `${nice(d, true)}: ${WORD[st]}` },
        h('b.dim', null, short(d)), h('span.cut' + (st === 'missed' ? '.red' : ''), null, WORD[st]), box(st)); }),
      l ? h('button.tr.now' + (justDone ? '.flash' : ''), { on: () => daySheet(p, day) }, h('b', null, short(day)), h('span.cut', null, WORD[status(p, day)]), box(status(p, day), '.big' + (justDone ? '.pop' : '')))
        : h('.tr.now', null, h('b', null, short(day)), h('span.dim', null, 'Not logged yet'), h('button.bx.big.todo', { ariaLabel: 'Log today', on: () => logToday() }))),
    l ? h('.pad.after', null,
        h('p', null, h('b', null, did ? `Logged ${clock(l.at)}.` : 'Sick day.'), h('span.dim', null, did ? (day < S.challenge.end ? ` ${plural(dayNo(S.challenge.end) - dayNo(day), 'day')} to go.` : ' That was the last one.') : l.vouched_by ? ` ${vouchedBy(l)} Your streak is safe.` : ` Someone else has to vouch for you by the end of tomorrow, or it counts as missed.`)),
        l.photo && img(l.photo, 'Your workout photo'),
        h('.row', null,
          did && h('button.grow', { on: () => withPhoto((photo) => act({ action: 'log', day, status: 'done', photo }, 'Photo added')) }, l.photo ? 'New photo' : 'Add photo'),
          h('button.grow', { on: async () => { const over = await newDay(); if (over) toast('That was yesterday. Nothing was undone.'); else if (over === false) act({ action: 'unlog', day }, 'Undone'); } }, 'Undo')))
      : pad(h('button.main.wide', { on: () => logToday() }, 'Log today'),
        h('.row', null,
          h('button.grow', { on: () => withPhoto((photo) => logToday({ photo })) }, 'Log with photo'),
          h('button.grow', { on: async () => { if ((await newDay()) !== null && inRange(mine().today)) act({ action: 'log', day: mine().today, status: 'sick' }, 'Now get someone to vouch for you'); } }, 'Sick day'))));
}

function workoutSheet(w) {
  sheet(h('.hd', null, h('h1', null, w.name), h('span.tag', null, `${w.moves.length} moves`)), h('p.dim', null, REPS),
    h('ul.list.moves', null, w.moves.map((m) => { const [name, note] = [m].flat(); return h('li', null, name, note && h('span.dim', null, note)); })));
}
const workoutCard = () => card('January workout', 'Pick either one', pad(h('.row.picks', null, WORKOUTS.map((w) =>
  h('button.grow', { on: () => workoutSheet(w) }, w.name, h('small', null, `${w.moves.length} moves`))))));

// Made once and reused, so a redraw never reloads or flickers them.
const LIGHTS = ['off', 'on'].map((x) => h('img', { src: `/hero-${x}.webp`, alt: '' }));
function today() {
  const p = mine(), day = p.today, y = plus(day, -1), live = inRange(day), last = dayNo(S.challenge.end);
  const order = { open: 0, none: 0, done: 1, late: 1, sick: 2, wait: 2, out: 3 };
  const group = S.people.map((q) => ({ q, st: q.out_day ? 'out' : inRange(q.today) ? status(q, q.today) : 'none', l: logOf(q.id, q.today) }))
    .sort((a, b) => order[a.st] - order[b.st] || (a.l && b.l ? (a.l.at < b.l.at ? 1 : -1) : 0));
  const did = group.filter((g) => g.st === 'done').length, inIt = group.filter((g) => g.st !== 'out').length;
  const owed = S.polls.find((x) => x.person === me && !x.served && x.options.some((o) => o.id === x.winner && o.kind === 'custom'));
  const wait = dayNo(day) - 1;
  const asking = S.logs.filter((l) => canVouch(l) && l.day >= person(l.p).start_day && status(person(l.p), l.day) === 'wait');
  // The barbell sits under red light until today is logged, then the lights come up.
  const lit = !live || !!logOf(me, day);
  return [
    h('.top.hero' + (lit ? '.lit' : '') + (justDone ? '.now' : ''), null,
      LIGHTS,
      h('div', null, h('p', null, nice(day, true)), h('h1', null, live ? `Day ${dayNo(day)} of ${last}` : wait < 0 ? (wait === -1 ? 'Starts tomorrow' : `Starts in ${-wait} days`) : 'January is done')),
      live && !p.out_day && !logOf(me, day) && h('.left', null, h('p', null, 'Time left'), h('b', { id: 'left' }, untilMidnight()))),
    hint(),
    p.out_day ? card("You're out", null, pad(h('p.dim', null, 'You can still follow along, and say what you think in the feed.')))
      : live ? logCard(p)
      : card(wait < 0 ? "You're in" : 'Your January', wait < 0 ? null : `${count(p)} of ${last}`, pad(wait < 0
          ? h('p.dim', null, `Day 1 is ${nice(S.challenge.start, true)}. It opens at midnight, your time.`) : strip(p))),
    wait < last && workoutCard(),
    !p.out_day && p.missed.includes(y) && card('Yesterday is blank', nice(y), pad(h('p.dim', null, 'You can still log it, but it counts as late and the group picks a punishment.'),
      h('button.wide', { on: () => daySheet(p, y) }, 'Log yesterday'))),
    owed && card('You owe the group', null, pad(h('p.line', null, owed.options.find((o) => o.id === owed.winner).text), h('button.wide', { on: () => go('polls') }, 'Go to polls'))),
    asking.length > 0 && card('Vouch for them?', null, h('ul.list', null, asking.map((l) => h('li.row.pad', null,
      h('span.grow', null, `${person(l.p).name} says they're sick`, h('small', null, `Day ${dayNo(l.day)}. Without a vouch, it counts as missed.`)),
      h('button', { on: () => vouch(l) }, 'Vouch'))))),
    card('The group', live ? `${did} of ${inIt} in` : `${inIt} in`,
      h('.group', null, h('.th', null, h('span', null, 'Name'), h('span', null, 'Streak'), h('span', null, 'Done'), h('span', null, 'Missed'), h('span', null, 'Today')),
        group.map(({ q, st, l }) => h('button.tr', { on: () => personSheet(q), ariaLabel: `${called(q)}: ${WORD[st]}, ${q.streak} day streak, ${count(q)} done, ${q.missed.length} missed` },
          h('span.cut', null, called(q), q.today !== day && h('small', null, `${nice(q.today)} there`)),
          h('b', null, String(q.streak)), h('b', null, String(count(q))), h('b' + (q.missed.length ? '.red' : ''), null, String(q.missed.length)),
          h('span.at', null, l && l.status !== 'sick' ? h('small', null, clock(l.at, q.tz)) : st === 'out' ? h('small', null, 'Out') : null, box(st)))))),
    S.activity.length > 0 && card('Changes to past days', null, h('ul.list.small.pad', null, S.activity.slice(0, 8).map((a) =>
      h('li', null, `${person(a.p)?.name} ${a.text.replace(/\d{4}-\d\d-\d\d/g, (d) => nice(d))}`)))),
    pad(hintLink(), h('button.link.small.dim', { on: () => { me = null; store.set('me', null); draw(); } }, `Not ${p.name}? Switch name`)),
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

const shareIcon = () => svg('share', 'M12 15V3M8 6.5 12 2.5l4 4M8 10H5v11h14V10h-3');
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
  return h('section.card.install', { ariaLabel: 'Install the app' }, h('.hd', null, h('h2', null, 'Add this to your home screen')), pad(
    prompter ? h('p.dim', null, 'It opens like any other app, with no app store.') : h('ol', null, installSteps().map((s) => h('li', null, s))),
    h('.row', null, prompter && h('button.main', { on: async () => {
      const e = prompter;
      prompter = null; // a prompt works once; after that, fall back to the steps
      await e.prompt();
      if ((await e.userChoice).outcome !== 'accepted') redraw();
    } }, 'Install'), hide)));
}
const hintLink = () => device && !installed && store.get('install') === 'hide'
  && h('button.link.small.dim', { on: () => { store.set('install', null); go('today'); } }, 'How to add this to your home screen');

function month() {
  const days = allDays(), now = mine().today;
  const per = days.map((d) => S.logs.filter((l) => l.day === d && l.status !== 'sick').length), most = Math.max(1, S.people.length);
  return [
    h('.top', null, h('div', null, h('p', null, 'January 2027'), h('h1', null, 'Month'))),
    card('Workouts a day', `${per.reduce((a, b) => a + b, 0)} so far`, h('.tiles.pad', null, days.map((d, i) => h('button', {
      disabled: d > now && !per[i], ariaLabel: `${nice(d)}: ${plural(per[i], 'workout')}`, on: () => groupDaySheet(d),
      style: per[i] ? `--f:${Math.round(25 + (75 * per[i]) / most)}%` : null, className: [d === now && 'now', per[i] && 'on', per[i] / most > 0.45 && 'hi'].filter(Boolean).join(' ') },
      h('b', null, d <= now || per[i] ? String(per[i]) : ''), h('small', null, String(i + 1)))))),
    card('Everyone', 'Tap a name', pad(key()), h('.every', null, h('.th', null, h('span', null, 'Name'), h('span.scale', null, ['1', '7', '14', '21', String(days.length)].map((n) => h('span', null, n))), h('span', null, 'Done')),
      S.people.map((p) => h('button.tr', { on: () => personSheet(p), ariaLabel: `${called(p)}: ${count(p)} done, ${p.missed.length} missed` }, h('span.cut', null, called(p)), strip(p), h('b', null, String(count(p)))))))];
}

function ago(at) {
  const m = Math.round((Date.now() - Date.parse(at)) / 6e4);
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${plural(Math.round(m / 1440), 'day')} ago`;
}
function feedItems() {
  const owes = (p, day) => { const x = pollOf(p, day), w = x?.options.find((o) => o.id === x.winner); return w?.text; };
  return [
    ...S.logs.filter((l) => (l.photo || l.status === 'sick') && status(person(l.p), l.day) !== 'missed').map((l) => ({ key: `day:${l.p}:${l.day}`, p: l.p, at: l.at, tag: `${{ done: 'Day', late: 'Late, day', sick: 'Sick, day' }[l.status]} ${dayNo(l.day)}`, photo: l.photo, st: l.status, sick: l.status === 'sick' && l, text: l.status === 'sick' ? vouchedBy(l) || (l.vouched_by ? '' : 'Needs someone to vouch for it.') : null })),
    ...S.misses.map((m) => ({ key: `day:${m.p}:${m.day}`, p: m.p, at: m.at, st: 'missed', tag: `Missed day ${dayNo(m.day)}`, text: logOf(m.p, m.day)?.status === 'sick' ? 'Called in sick. Nobody vouched.' : 'No reason given.', sick: logOf(m.p, m.day), miss: m, owes: owes(m.p, m.day) })),
    ...S.posts.map((x) => ({ key: 'post:' + x.id, p: x.p, at: x.at, text: x.text, photo: x.photo, post: x.id })),
    ...S.polls.filter((x) => x.served).map((x) => ({ key: 'served:' + x.id, p: x.person, at: x.served, tag: 'Punishment done', text: x.options.find((o) => o.id === x.winner)?.text, photo: x.servedPhoto })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
}
function feedCard(x) {
  const who = person(x.p), replies = S.replies.filter((r) => r.item === x.key), open = replying === x.key;
  const input = open && h('input', { maxLength: 280, placeholder: 'Reply', 'aria-label': `Reply to ${who.name}`, enterKeyHint: 'send' });
  if (input) input.dataset.keep = 're' + x.key;
  const can = !mine().out_day, poll = x.miss && pollOf(x.p, x.miss.day);
  return h('article.card', null,
    h('.hd', null, h('h2', null, called(who)), h('span.tag' + (x.st ? '.' + x.st : ''), null, [x.tag, ago(x.at)].filter(Boolean).join(' · '))),
    x.text && h('p.pad.line', null, x.text),
    x.photo && img(x.photo, `Photo from ${who.name}`),
    x.sick && canVouch(x.sick) && pad(h('button.wide', { on: () => vouch(x.sick) }, `Vouch for ${who.name}`)),
    x.miss && pad(poll ? h('button.wide', { on: () => go('polls') }, x.owes ? `Verdict: ${x.owes}` : 'Vote on what they owe')
      : can && S.needsPoll.some((n) => n.person === x.p && n.day === x.miss.day) && h('button.wide', { on: () => startPoll(x.p, x.miss.day) }, 'Start a punishment poll')),
    h('.pad.react', null, [['respect', '💪', 'Respect'], ['rat', '🐀', 'Ratbag'], ['sloth', '🦥', 'Sloth'], ['laugh', '😂', 'Laugh']].map(([kind, emoji, label]) => {
      const who = S.reactions.find((r) => r.item === x.key && r.kind === kind)?.who ?? [];
      return h('button.emoji', { ariaPressed: String(who.includes(me)), ariaLabel: `${label}, ${who.length}`, title: [label, who.map((id) => person(id)?.name).join(', ')].filter(Boolean).join(': '), on: () => act({ action: 'react', item: x.key, kind, on: !who.includes(me) }) }, emoji, who.length > 0 && h('b', null, String(who.length)));
    }), h('button', { ariaExpanded: String(open), on: () => { replying = open ? null : x.key; draw(); document.querySelector(`[data-keep="re${x.key}"]`)?.focus(); } }, 'Reply')),
    (replies.length > 0 || open) && h('.replies', null, replies.map((r) => h('p', null, h('b', null, called(person(r.p))), ' ', r.text,
      r.p === me && h('button.link.small.dim', { ariaLabel: 'Delete your reply', on: () => act({ action: 'unreply', id: r.id }, 'Deleted') }, 'Delete'))),
      open && h('form.row', { submit: async () => {
        const text = input.value; input.value = ''; replying = null;
        if (!(await act({ action: 'reply', item: x.key, text }))) { replying = x.key; draw(); const e = document.querySelector(`[data-keep="re${x.key}"]`); if (e) e.value = text; }
      } }, h('.grow', null, input), h('button.main', { type: 'submit' }, 'Send'))),
    x.post && x.p === me && pad(h('button.link.small.dim', { on: () => act({ action: 'unpost', id: x.post }, 'Deleted') }, 'Delete post')));
}
function feed() {
  const all = feedItems(), input = h('input', { maxLength: 280, placeholder: 'Say something', 'aria-label': 'Say something to the group' });
  input.dataset.keep = 'post';
  const send = async (photo) => { const text = input.value; input.value = ''; if (!(await act({ action: 'post', text, photo }))) { const e = document.querySelector('[data-keep="post"]'); if (e) e.value = text; } };
  return [
    h('.top', null, h('div', null, h('p', null, 'Everything said, done and missed'), h('h1', null, 'Feed'))),
    h('form.card.say', { submit: () => send() }, input, h('button', { type: 'button', on: () => withPhoto(send) }, 'Photo'), h('button.main', { type: 'submit' }, 'Post')),
    all.slice(0, shown).map(feedCard),
    all.length > shown && pad(h('button.wide', { on: () => { shown += 30; draw(); } }, 'Show older')),
    !all.length && card(null, null, h('p.pad.dim', { style: 'padding-top:14px' }, 'Nothing here yet. Workout photos, posts and missed days land here.'))];
}

function left(closes) {
  const m = Math.max(1, Math.round((Date.parse(closes) - Date.now()) / 6e4));
  return m >= 60 ? plural(Math.round(m / 60), 'hour') : plural(m, 'minute');
}
function pollCard(p) {
  const who = person(p.person), top = Math.max(1, ...p.options.map((o) => o.votes.length)), open = !p.winner;
  const can = open && p.person !== me && !mine().out_day;
  const win = p.options.find((o) => o.id === p.winner);
  const input = h('input', { maxLength: 80, placeholder: 'Add a punishment', 'aria-label': 'Add a punishment' });
  input.dataset.keep = 'opt' + p.id;
  const options = [...p.options].sort((a, b) => b.votes.length - a.votes.length || a.id - b.id);
  return card(`${called(who)}, day ${dayNo(p.day)}`, open ? `Closes in ${left(p.closes)}` : 'Closed',
    h('p.pad.dim', null, `${WORD[status(who, p.day)]} ${nice(p.day)}. Poll started by ${p.by === me ? 'you' : person(p.by)?.name}.`),
    win && h('p.pad.line', null, h('b', null, win.text), p.tied && h('span.dim', null, ' Picked at random after a tie.')),
    options.map((o) => h('button.opt', { disabled: !can, ariaPressed: String(o.votes.includes(me)), on: () => act({ action: 'vote', poll: p.id, option: o.id }, 'Vote saved') },
      box(o.votes.includes(me) || o.id === p.winner ? 'done' : 'none'),
      h('span', null, h('b', null, o.text), h('i', { ariaHidden: 'true' }, h('i', { style: `width:${(100 * o.votes.length) / top}%` })), h('small', null, o.votes.map((v) => called(person(v))).join(', ') || 'Nobody')),
      h('b.n', null, String(o.votes.length)))),
    open && p.person === me && h('p.pad.small.dim', { style: 'padding-top:12px' }, "You can add options, but you can't vote on your own punishment."),
    open && !mine().out_day && h('form.row.pad.add', { submit: async () => { const text = input.value; input.value = ''; if (!(await act({ action: 'addOption', poll: p.id, text }, 'Option added'))) input.value = text; } },
      h('.grow', null, input), h('button', { type: 'submit' }, 'Add')),
    win?.kind === 'custom' && h('.pad.after', null, p.served
      ? [h('p', null, h('b', null, 'Punishment done.')), p.servedPhoto && img(p.servedPhoto, 'Punishment photo'),
        p.person === me && h('button.link.small.dim', { on: () => act({ action: 'served', poll: p.id, undo: true }, 'Undone') }, 'Undo')]
      : p.person === me ? h('.row', null, h('button.main.grow', { on: () => act({ action: 'served', poll: p.id }, 'Marked as done') }, "I've done it"),
          h('button.grow', { on: () => withPhoto((photo) => act({ action: 'served', poll: p.id, photo }, 'Marked as done')) }, 'Done, with photo'))
      : h('p.dim', null, `Waiting for ${who.name} to do it.`)));
}
function polls() {
  const open = S.polls.filter((p) => !p.winner), closed = S.polls.filter((p) => p.winner);
  const can = !mine().out_day;
  return [h('.top', null, h('div', null, h('p', null, '48 hours each. Ties are settled at random.'), h('h1', null, 'Polls'))),
    open.map(pollCard),
    S.needsPoll.length > 0 && card('Needs a poll', String(S.needsPoll.length), h('ul.list', null, S.needsPoll.map((n) => h('li.row.pad', null,
      h('span.grow', null, called(person(n.person)), h('small', null, `${WORD[n.status]} day ${dayNo(n.day)}`)),
      can && h('button', { on: () => startPoll(n.person, n.day) }, 'Start poll'))))),
    closed.map(pollCard),
    !S.needsPoll.length && !S.polls.length && card(null, null, h('p.pad.dim', { style: 'padding-top:14px' }, 'Nobody has missed a day yet.'))];
}

const TABS = {
  today: ['Today', today, 'M5 12.5 10 17.5 19 7'], month: ['Month', month, 'M4 6H20V20H4ZM4 10.5H20M9 3V7M15 3V7'],
  feed: ['Feed', feed, 'M4 5H20V16H11L7 20V16H4Z'], polls: ['Polls', polls, 'M6 20V11M12 20V4M18 20V14'],
};
function go(name) { tab = name; shown = 30; draw(); scrollTo(0, 0); }
function draw() {
  const joined = !!(me && mine());
  $('tabs').hidden = !joined;
  // Keep half-typed text and focus when fresh data arrives.
  const typed = [...document.querySelectorAll('[data-keep]')].map((e) => [e.dataset.keep, e.value, e === document.activeElement]);
  $('app').replaceChildren(...(joined ? TABS[tab][1]() : join()).flat(9).filter((n) => n != null && n !== false));
  for (const [k, v, f] of typed) { const e = document.querySelector(`[data-keep="${CSS.escape(k)}"]`); if (e) { e.value = v; if (f) e.focus(); } }
  if (!joined) return;
  const todo = S.needsPoll.length + S.polls.filter((p) => !p.winner && p.person !== me && !p.options.some((o) => o.votes.includes(me))).length;
  $('tabs').replaceChildren(...Object.entries(TABS).map(([k, [label, , icon]]) => h('button', { on: () => go(k), 'aria-current': k === tab ? 'page' : null },
    svg('ic', icon), label, k === 'polls' && todo > 0 && !mine().out_day && h('em', { ariaLabel: `${todo} waiting` }, String(todo)))));
}
async function refresh() {
  if (busy || document.hidden || $('sheet').open || (!me && S)) return;
  try { await call(); draw(); } catch (e) {
    if (!S) $('app').replaceChildren(h('.wait', null, h('p', null, e.message), h('button', { on: refresh }, 'Try again')));
  }
}
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 120000);
refresh();
