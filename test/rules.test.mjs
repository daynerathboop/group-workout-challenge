import test from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
import { handle, setup, photo, dayStart } from '../lib/core.js';
const pg = createRequire(import.meta.url)('pg');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const SYD = 'Australia/Sydney', LA = 'America/Los_Angeles';
const at = (s) => new Date(s);
const go = (me, tz, now, body = {}) => handle(db, { me, tz, ...body }, at(now));
const st = (s, p, d) => s.logs.find((l) => l.p === p && l.day === d)?.status;
const P = (s, id) => s.people.find((p) => p.id === id);
test.beforeEach(async () => { await db.query('drop schema public cascade; create schema public'); await setup(db, null); });
test.after(() => db.end());
const join = async (name, tz, now) => (await go(null, tz, now, { action: 'join', name })).me;
const log = (day, status = 'done', x = {}) => ({ action: 'log', day, status, ...x });
const PRE = '2026-12-30T00:00:00Z';

test('midnight is local: Sydney starts 19 hours before Oregon', async () => {
  const s = await join('Syd', SYD, PRE), o = await join('Ore', LA, PRE);
  // 12:59 UTC Dec 31 = 23:59 Sydney Dec 31
  await assert.rejects(go(s, SYD, '2026-12-31T12:59:59Z', log('2027-01-01')), /hasn't started/);
  assert.equal(st(await go(s, SYD, '2026-12-31T13:00:00Z', log('2027-01-01')), s, '2027-01-01'), 'done');
  await assert.rejects(go(o, LA, '2026-12-31T13:00:00Z', log('2027-01-01')), /hasn't started/);
  // 23:59:59 on Jan 1 in Oregon still counts; Sydney is well into Jan 2 and still has Jan 2 open
  const r = await go(o, LA, '2027-01-02T07:59:59Z', log('2027-01-01'));
  assert.equal(st(r, o, '2027-01-01'), 'done'); assert.deepEqual(P(r, s).missed, []); assert.equal(P(r, s).today, '2027-01-02');
});
test('one second after midnight is late, and needs a poll', async () => {
  const o = await join('Ore', LA, PRE);
  let r = await go(o, LA, '2027-01-02T08:00:00Z');
  assert.deepEqual(r.needsPoll, [{ person: o, day: '2027-01-01', status: 'missed' }]);
  r = await go(o, LA, '2027-01-02T08:00:00Z', log('2027-01-01'));
  assert.equal(st(r, o, '2027-01-01'), 'late'); assert.equal(r.needsPoll[0].status, 'late');
});
test('last day ends at local midnight and nothing is missed after it', async () => {
  const s = await join('Syd', SYD, PRE);
  for (let d = 1; d <= 30; d++) await go(s, SYD, `2027-01-${String(d).padStart(2, '0')}T02:00:00Z`, log(`2027-01-${String(d).padStart(2, '0')}`));
  assert.deepEqual(P(await go(s, SYD, '2027-01-31T12:59:59Z'), s).missed, []);
  const r = await go(s, SYD, '2027-02-20T00:00:00Z');
  assert.deepEqual(P(r, s).missed, ['2027-01-31']);
  await assert.rejects(go(s, SYD, '2027-02-20T00:00:00Z', log('2027-02-01')), /isn't in the challenge/);
});
test('time zone follows the phone', async () => {
  const o = await join('Ore', LA, PRE), now = '2027-01-05T14:00:00Z';
  assert.equal(P(await go(o, LA, now), o).today, '2027-01-05');
  assert.equal(P(await go(o, SYD, now), o).today, '2027-01-06');
});
test('sick days: today and yesterday only, no poll, streak pauses', async () => {
  const o = await join('Ore', LA, PRE);
  await go(o, LA, '2027-01-01T20:00:00Z', log('2027-01-01'));
  let r = await go(o, LA, '2027-01-03T20:00:00Z', log('2027-01-02', 'sick'));
  r = await go(o, LA, '2027-01-03T20:00:00Z', log('2027-01-03'));
  assert.equal(P(r, o).streak, 2); assert.deepEqual(r.needsPoll, []);
  await assert.rejects(go(o, LA, '2027-01-06T20:00:00Z', log('2027-01-04', 'sick')), /excuse you/);
  assert.equal(P(await go(o, LA, '2027-01-06T20:00:00Z'), o).streak, 0);
});
test('older fix is late and shows as a change; clearing a done day cannot launder it', async () => {
  const o = await join('Ore', LA, PRE);
  let r = await go(o, LA, '2027-01-05T20:00:00Z', log('2027-01-01'));
  assert.equal(st(r, o, '2027-01-01'), 'late'); assert.match(r.activity[0].text, /nothing logged to late/);
  r = await go(o, LA, '2027-01-05T20:00:00Z', log('2027-01-01', 'done', { note: 'swim' }));
  assert.equal(st(r, o, '2027-01-01'), 'late');
  await assert.rejects(go(o, LA, '2027-01-05T20:00:00Z', log('2027-01-01', 'sick')), /excuse/);
});
test('editing a day logged on time keeps it done', async () => {
  const o = await join('Ore', LA, PRE);
  await go(o, LA, '2027-01-01T20:00:00Z', log('2027-01-01'));
  assert.equal(st(await go(o, LA, '2027-01-04T20:00:00Z', log('2027-01-01', 'done', { note: 'ran' })), o, '2027-01-01'), 'done');
});
test('poll: rules, options, vote changes, close at 48h, punishment done', async () => {
  const a = await join('A', LA, PRE), b = await join('B', SYD, PRE), t0 = '2027-01-02T20:00:00Z';
  let r = await go(b, SYD, t0, { action: 'startPoll', person: a, day: '2027-01-01' });
  const p = r.polls[0]; assert.deepEqual(p.options.map((o) => o.text), ['Excused', 'Out, forfeits $30']);
  await assert.rejects(go(a, LA, t0, { action: 'startPoll', person: a, day: '2027-01-01' }), /already started/);
  await assert.rejects(go(a, LA, t0, { action: 'vote', poll: p.id, option: p.options[0].id }), /own punishment/);
  r = await go(a, LA, t0, { action: 'addOption', poll: p.id, text: ' 100  burpees ' });
  const burp = r.polls[0].options[2]; assert.equal(burp.text, '100 burpees');
  await assert.rejects(go(b, SYD, t0, { action: 'addOption', poll: p.id, text: '100 BURPEES' }), /already an option/);
  await go(b, SYD, t0, { action: 'vote', poll: p.id, option: p.options[1].id });
  r = await go(b, SYD, '2027-01-04T19:59:59Z', { action: 'vote', poll: p.id, option: burp.id });
  assert.equal(r.polls[0].options.reduce((n, o) => n + o.votes.length, 0), 1); assert.equal(r.polls[0].winner, null);
  await assert.rejects(go(b, SYD, '2027-01-04T20:00:00Z', { action: 'vote', poll: p.id, option: burp.id }), /closed/);
  r = await go(b, SYD, '2027-01-04T20:00:01Z'); assert.equal(r.polls[0].winner, burp.id);
  await assert.rejects(go(b, SYD, '2027-01-04T20:00:01Z', { action: 'served', poll: p.id }), /no punishment/);
  assert.ok((await go(a, LA, '2027-01-04T20:00:01Z', { action: 'served', poll: p.id })).polls[0].served);
});
test('tie picks one of the tied options at random, once', async () => {
  const seen = new Set();
  for (let i = 0; i < 16 && seen.size < 2; i++) {
    const a = await join('A' + i, LA, PRE), b = await join('B' + i, LA, PRE), c = await join('C' + i, LA, PRE);
    let r = await go(b, LA, '2027-01-02T20:00:00Z', { action: 'startPoll', person: a, day: '2027-01-01' });
    const p = r.polls[0];
    r = await go(b, LA, '2027-01-02T20:00:00Z', { action: 'addOption', poll: p.id, text: 'Cold plunge' });
    const x = r.polls[0].options;
    await go(b, LA, '2027-01-02T20:00:00Z', { action: 'vote', poll: p.id, option: x[0].id });
    await go(c, LA, '2027-01-02T20:00:00Z', { action: 'vote', poll: p.id, option: x[2].id });
    const [w1, w2] = await Promise.all([go(b, LA, '2027-01-05T00:00:00Z'), go(c, LA, '2027-01-05T00:00:00Z')]);
    const q = w1.polls.find((z) => z.id === p.id); assert.ok(q.tied);
    assert.equal(q.winner, w2.polls.find((z) => z.id === p.id).winner); assert.notEqual(q.winner, x[1].id);
    seen.add(x.findIndex((o) => o.id === q.winner));
  }
  assert.equal(seen.size, 2);
});
test('no votes: runs again. Out: no more misses, logging or voting', async () => {
  const a = await join('A', LA, PRE), b = await join('B', LA, PRE);
  let r = await go(b, LA, '2027-01-02T20:00:00Z', { action: 'startPoll', person: a, day: '2027-01-01' });
  const p = r.polls[0];
  r = await go(b, LA, '2027-01-04T20:00:00Z'); assert.equal(r.polls[0].winner, null); assert.equal(+r.polls[0].closes, +at('2027-01-06T20:00:00Z'));
  await go(b, LA, '2027-01-04T20:00:00Z', { action: 'vote', poll: p.id, option: p.options[1].id });
  r = await go(b, LA, '2027-01-10T20:00:00Z');
  assert.equal(P(r, a).out_day, '2027-01-01'); assert.deepEqual(P(r, a).missed, ['2027-01-01']);
  assert.ok(!r.needsPoll.some((n) => n.person === a));
  await assert.rejects(go(a, LA, '2027-01-10T20:00:00Z', log('2027-01-10')), /out of the challenge/);
});
test('excused keeps the streak', async () => {
  const a = await join('A', LA, PRE), b = await join('B', LA, PRE);
  await go(a, LA, '2027-01-01T20:00:00Z', log('2027-01-01'));
  await go(a, LA, '2027-01-03T20:00:00Z', log('2027-01-03'));
  const r = await go(b, LA, '2027-01-03T20:00:00Z', { action: 'startPoll', person: a, day: '2027-01-02' });
  await go(b, LA, '2027-01-03T20:00:00Z', { action: 'vote', poll: r.polls[0].id, option: r.polls[0].options[0].id });
  assert.equal(P(await go(a, LA, '2027-01-05T20:00:00Z', log('2027-01-05')), a).streak, 1);
  assert.equal(P(await go(a, LA, '2027-01-05T20:00:00Z', log('2027-01-04')), a).streak, 4);
});
test('joining mid-month: earlier days are blank, can be filled without a late mark', async () => {
  const a = await join('A', SYD, '2027-01-04T20:00:00Z'); // Jan 5 in Sydney
  let r = await go(a, SYD, '2027-01-04T20:00:00Z'); assert.deepEqual(P(r, a).missed, []);
  r = await go(a, SYD, '2027-01-04T20:00:00Z', log('2027-01-02')); assert.equal(st(r, a, '2027-01-02'), 'done');
  assert.match(r.activity[0].text, /to done/);
});
test('same name signs in as the same person; WhatsApp history loads once and keeps app logs', async () => {
  const a = await join('Sam', LA, PRE); assert.equal(await join(' sam ', LA, PRE), a);
  await go(a, LA, '2027-01-02T20:00:00Z', log('2027-01-02', 'sick'));
  const h = { key: 'w1', people: [{ name: 'Sam', tz: LA, days: { '2027-01-01': 'done', '2027-01-02': 'done' } }, { name: 'New', tz: SYD, days: { '2027-01-01': 'done' } }] };
  await setup(db, h); await setup(db, h);
  const r = await go(a, LA, '2027-01-02T20:00:00Z');
  assert.equal(st(r, a, '2027-01-01'), 'done'); assert.equal(st(r, a, '2027-01-02'), 'sick'); assert.equal(r.people.length, 2);
});
test('photos are stored; other files are refused', async () => {
  const a = await join('A', LA, PRE);
  const r = await go(a, LA, '2027-01-01T20:00:00Z', log('2027-01-01', 'done', { photo: 'data:image/jpeg;base64,/9j/AAAA' }));
  assert.equal((await photo(db, r.logs[0].photo)).type, 'image/jpeg');
  await assert.rejects(go(a, LA, '2027-01-01T20:00:00Z', log('2027-01-01', 'done', { photo: 'data:text/html;base64,AAAA' })), /couldn't be read/);
});
test('25 people logging at once', async () => {
  const ids = []; for (let i = 0; i < 25; i++) ids.push(await join('P' + i, i % 2 ? LA : SYD, PRE));
  await Promise.all(ids.map((id, i) => go(id, i % 2 ? LA : SYD, '2027-01-01T20:00:00Z', log('2027-01-01'))));
  assert.equal((await go(ids[0], SYD, '2027-01-01T20:00:00Z')).logs.length, 25);
});
test('a day starts at local midnight, either side of a clock change', () => {
  assert.equal(+dayStart('2027-01-02', LA), +at('2027-01-02T08:00:00Z'));
  assert.equal(+dayStart('2027-01-02', SYD), +at('2027-01-01T13:00:00Z'));
  assert.equal(+dayStart('2027-03-15', LA), +at('2027-03-15T07:00:00Z'));
  assert.equal(+dayStart('2027-01-02', 'Asia/Kolkata'), +at('2027-01-01T18:30:00Z'));
});
test('feed: a missed day shows up at local midnight and goes once it is logged', async () => {
  const o = await join('Ore', LA, PRE);
  assert.deepEqual((await go(o, LA, '2027-01-02T07:59:59Z')).misses, []);
  const [m] = (await go(o, LA, '2027-01-02T08:00:00Z')).misses;
  assert.equal(m.p, o); assert.equal(m.day, '2027-01-01'); assert.equal(+m.at, +at('2027-01-02T08:00:00Z'));
  assert.deepEqual((await go(o, LA, '2027-01-02T09:00:00Z', log('2027-01-01'))).misses, []);
});
test('feed: reactions switch on and off, and only work on real things', async () => {
  const a = await join('A', LA, PRE), b = await join('B', LA, PRE), now = '2027-01-02T20:00:00Z', item = `day:${a}:2027-01-01`;
  const react = (who, kind, i = item) => go(who, LA, now, { action: 'react', item: i, kind });
  await react(a, 'laugh'); await react(b, 'laugh');
  let r = await react(b, 'rat');
  assert.deepEqual(r.reactions.find((x) => x.kind === 'laugh'), { item, kind: 'laugh', who: [a, b] }); assert.equal(r.reactions.length, 2);
  r = await react(b, 'laugh'); assert.deepEqual(r.reactions.find((x) => x.kind === 'laugh').who, [a]);
  await assert.rejects(react(b, 'love'), /Unknown reaction/);
  for (const bad of [`day:${a}:2027-01-02`, `day:${a}:2026-12-31`, `day:999:2027-01-01`, 'post:1', 'served:1', 'day:1', `post:${a}:2027-01-01`, "x'; drop table people", null]) await assert.rejects(react(b, 'rat', bad), /gone from the feed/);
});
test('feed: posts and replies, and only the author can delete them', async () => {
  const a = await join('A', LA, PRE), b = await join('B', LA, PRE);
  await assert.rejects(go(a, LA, PRE, { action: 'post', text: '  ' }), /Write something/);
  let r = await go(a, LA, PRE, { action: 'post', text: ' Who is  in? ', photo: 'data:image/jpeg;base64,/9j/AAAA' });
  const p = r.posts[0], item = 'post:' + p.id; assert.equal(p.text, 'Who is in?'); assert.ok(p.photo);
  r = await go(b, LA, PRE, { action: 'reply', item, text: 'Me' });
  assert.deepEqual([r.replies[0].item, r.replies[0].p, r.replies[0].text], [item, b, 'Me']);
  await assert.rejects(go(a, LA, PRE, { action: 'unreply', id: r.replies[0].id }), /isn't your reply/);
  await assert.rejects(go(b, LA, PRE, { action: 'unpost', id: p.id }), /isn't your post/);
  await assert.rejects(go(b, LA, PRE, { action: 'reply', item, text: '' }), /Write a reply/);
  r = await go(a, LA, PRE, { action: 'unpost', id: p.id }); assert.deepEqual([r.posts, r.replies], [[], []]);
});
test('the new tables are added to a database that already has people and check-ins', async () => {
  const a = await join('A', LA, PRE); await go(a, LA, '2027-01-01T20:00:00Z', log('2027-01-01', 'done', { note: 'ran' }));
  await db.query('drop table posts, reactions, replies'); await setup(db, null);
  const r = await go(a, LA, '2027-01-01T20:00:00Z');
  assert.equal(r.people.length, 1); assert.equal(r.logs[0].note, 'ran'); assert.deepEqual([r.posts, r.replies, r.reactions], [[], [], []]);
});

test('a sick day waits for a vouch until the end of the next day, then counts as missed', async () => {
  const o = await join('Ore', LA, PRE), w = await join('Wen', LA, PRE), D = '2027-01-02';
  await go(o, LA, '2027-01-01T20:00:00Z', log('2027-01-01'));
  await go(o, LA, '2027-01-02T20:00:00Z', log(D, 'sick'));
  // 23:59:59 on Jan 3 in Oregon: still waiting
  let r = await go(o, LA, '2027-01-04T07:59:59Z');
  assert.deepEqual(P(r, o).missed, []); assert.equal(P(r, o).streak, 1);
  await assert.rejects(go(w, LA, '2027-01-04T07:59:59Z', { action: 'startPoll', person: o, day: D }), /doesn't need a poll/);
  r = await go(o, LA, '2027-01-04T08:00:00Z');
  assert.deepEqual(P(r, o).missed, [D, '2027-01-03']);
  assert.equal(r.misses.find((m) => m.p === o && m.day === D).at.toISOString(), '2027-01-04T08:00:00.000Z');
  assert.ok(r.needsPoll.some((n) => n.person === o && n.day === D && n.status === 'missed'));
  // A late vouch still saves it, as long as no poll has started
  r = await go(w, LA, '2027-01-04T09:00:00Z', { action: 'vouch', person: o, day: D });
  assert.deepEqual(P(r, o).missed, ['2027-01-03']); assert.equal(r.logs.find((l) => l.p === o && l.day === D).vouched_by, w);
});
test('vouching: not for yourself, once, undone only by the same person, and not once a poll is on', async () => {
  const o = await join('Ore', LA, PRE), w = await join('Wen', LA, PRE), x = await join('Xan', LA, PRE), D = '2027-01-02', T = '2027-01-02T20:00:00Z';
  const v = (who, now = T, more = {}) => go(who, LA, now, { action: 'vouch', person: o, day: D, ...more });
  await go(o, LA, T, log(D));
  await assert.rejects(v(w), /isn't a sick day/);
  await go(o, LA, T, log(D, 'sick'));
  await assert.rejects(v(o), /Someone else/);
  await v(w);
  await assert.rejects(v(x), /already vouched/); await assert.rejects(v(x, T, { undo: true }), /didn't vouch/);
  // Adding a photo keeps the vouch; switching away and back drops it
  const by = (r) => r.logs.find((l) => l.p === o && l.day === D).vouched_by;
  assert.equal(by(await go(o, LA, T, log(D, 'sick', { note: 'flu' }))), w);
  await go(o, LA, T, log(D)); assert.equal(by(await go(o, LA, T, log(D, 'sick'))), null);
  await v(w); assert.equal(by(await v(w, T, { undo: true })), null);
  const L = '2027-01-04T20:00:00Z';
  await go(x, LA, L, { action: 'startPoll', person: o, day: D });
  await assert.rejects(v(w, L), /already has a poll/);
});
test('vouch column is added to a database that already has logs, and imported sick days stand', async () => {
  await db.query('alter table logs drop column vouched_by');
  const o = await db.query("insert into people(name,name_key,tz,start_day,joined_at) values('Ore','ore',$1,'2027-01-01',now()) returning id", [LA]);
  await db.query("insert into logs(person_id,day,status,logged_at) values($1,'2027-01-01','done',now())", [o.rows[0].id]);
  await setup(db, { key: 'k', people: [{ name: 'Imp', tz: LA, days: { '2027-01-01': 'sick' } }] });
  const r = await go(null, LA, '2027-01-05T20:00:00Z');
  assert.equal(st(r, o.rows[0].id, '2027-01-01'), 'done'); assert.ok(!r.people.find((p) => p.name === 'Imp').missed.includes('2027-01-01'));
});
