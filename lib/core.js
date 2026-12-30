// All rules live here. `now` is passed in so the tests can move the clock.
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
export const CHALLENGE = { name: 'January challenge', start: '2027-01-01', end: '2027-01-31' };
const POLL_HOURS = 48;

const SCHEMA = `
create table if not exists people(
  id serial primary key, name text not null, name_key text not null unique,
  tz text not null, start_day text not null, out_day text, joined_at timestamptz not null);
create table if not exists photos(id text primary key, type text not null, data bytea not null);
create table if not exists logs(
  person_id int not null references people(id), day text not null,
  status text not null check (status in ('done','late','sick')),
  note text, photo_id text, logged_at timestamptz not null, primary key(person_id, day));
create table if not exists polls(
  id serial primary key, person_id int not null references people(id), day text not null,
  created_by int not null references people(id), created_at timestamptz not null, closes_at timestamptz not null,
  winner_id int, tied boolean not null default false, served_at timestamptz, served_photo text,
  unique(person_id, day));
create table if not exists options(
  id serial primary key, poll_id int not null references polls(id), text text not null,
  kind text not null, added_by int, unique(poll_id, text));
create table if not exists votes(
  poll_id int not null references polls(id), person_id int not null references people(id),
  option_id int not null references options(id), primary key(poll_id, person_id));
create table if not exists activity(
  id serial primary key, person_id int not null, text text not null, at timestamptz not null);
create table if not exists loads(key text primary key);
create table if not exists posts(
  id serial primary key, person_id int not null references people(id), text text, photo_id text, at timestamptz not null);
create table if not exists reactions(
  item text not null, person_id int not null references people(id), kind text not null, primary key(item, person_id, kind));
create table if not exists replies(
  id serial primary key, item text not null, person_id int not null references people(id), text text not null, at timestamptz not null);
alter table logs add column if not exists vouched_by int references people(id);
create sequence if not exists rev;`;

export class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };

export function localDay(now, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
// The moment a calendar day begins in a time zone.
export function dayStart(day, tz) {
  const want = Date.parse(day + 'T00:00:00Z');
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  let t = want;
  for (let i = 0; i < 2; i++) {
    const v = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, +x.value]));
    t += want - Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
  }
  return new Date(t);
}
export function addDays(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const validTz = (tz) => {
  try { return typeof tz === 'string' && tz.length < 64 && !!new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { return false; }
};
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && d >= CHALLENGE.start && d <= CHALLENGE.end;
const keyOf = (name) => name.toLowerCase();
const later = (a, b) => (a > b ? a : b);
// A sick day needs someone else to vouch for it by the end of the next day. Until then it waits; after that it counts as missed.
const unvouched = (log, who, today) => log?.status === 'sick' && !log.vouched_by && log.day >= who.start_day && today > addDays(log.day, 1);

export async function setup(db, history) {
  await tx(db, async (q) => {
    await q('select pg_advisory_xact_lock(727001)');
    await q(SCHEMA);
    if (!history?.key) return;
    const fresh = await q('insert into loads values($1) on conflict do nothing returning key', [history.key]);
    if (!fresh.length) return;
    // Check-ins from before launch. Never overwrites something a person logged in the app.
    for (const p of history.people) {
      const [row] = await q(
        `insert into people(name,name_key,tz,start_day,joined_at) values($1,$2,$3,$4,now())
         on conflict(name_key) do update set start_day=excluded.start_day returning id`,
        [p.name, keyOf(p.name), p.tz, CHALLENGE.start]);
      for (const [day, status] of Object.entries(p.days)) {
        // Sick days from before launch were settled in the group chat, so they count as vouched for.
        await q('insert into logs(person_id,day,status,logged_at,vouched_by) values($1,$2,$3,now(),$4) on conflict do nothing', [row.id, day, status, status === 'sick' ? row.id : null]);
      }
    }
  });
}

async function tx(db, fn) {
  const c = await db.connect();
  const q = async (sql, args) => (await c.query(sql, args)).rows;
  try {
    // The timeouts stop one stuck request from holding everyone else up.
    await c.query("begin; set local lock_timeout='15s'; set local idle_in_transaction_session_timeout='15s'");
    const out = await fn(q, c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

async function closePolls(q, now) {
  const due = await q('select * from polls where winner_id is null and closes_at <= $1 order by id for update', [now]);
  for (const p of due) {
    const tally = await q(
      `select o.id, o.kind, count(v.person_id)::int n from options o join votes v on v.option_id=o.id
       where o.poll_id=$1 group by o.id order by n desc, o.id`, [p.id]);
    if (!tally.length) {
      // Nobody voted: keep it open for another round.
      await q('update polls set closes_at=$2 where id=$1', [p.id, new Date(+now + POLL_HOURS * 36e5)]);
      continue;
    }
    const top = tally.filter((o) => o.n === tally[0].n);
    const win = top[Math.floor(Math.random() * top.length)];
    await q('update polls set winner_id=$2, tied=$3 where id=$1', [p.id, win.id, top.length > 1]);
    if (win.kind === 'out') {
      await q('update people set out_day=least(coalesce(out_day,$2),$2) where id=$1', [p.person_id, p.day]);
    }
  }
}

async function savePhoto(q, photo) {
  if (!photo) return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo);
  need(m, "That photo couldn't be read. Try another one.");
  const data = Buffer.from(m[2], 'base64');
  need(data.length < 2.5e6, 'That photo is too big.');
  const id = crypto.randomUUID();
  await q('insert into photos values($1,$2,$3)', [id, m[1], data]);
  return id;
}

const ACTIONS = {
  async log(q, { me, now, b }) {
    const today = localDay(now, me.tz);
    const { day, status } = b;
    need(isDay(day), "That day isn't in the challenge.");
    need(day <= today, "That day hasn't started yet.");
    need(!me.out_day, "You're out of the challenge, so you can't log days.");
    need(['done', 'sick'].includes(status), 'Pick done or sick.');
    const [old] = await q('select * from logs where person_id=$1 and day=$2 for update', [me.id, day]);
    const yesterday = addDays(today, -1);
    const beforeJoining = day < me.start_day;
    let save = status;
    if (status === 'done' && day < today && !beforeJoining && old?.status !== 'done') save = 'late';
    if (status === 'sick' && day < yesterday && !beforeJoining && !['sick', 'done'].includes(old?.status)) {
      throw new Oops('Sick days can be marked for today or yesterday. For older days, ask the group to excuse you in a poll.');
    }
    if (status === 'sick' && old?.status !== 'sick') {
      // Nobody can vouch once there's a poll, so a sick day marked now could never count.
      need(!(await q('select 1 from polls where person_id=$1 and day=$2', [me.id, day])).length, 'The group already has a poll for that day. Ask them to vote Excused.');
    }
    const photo = b.photo ? await savePhoto(q, b.photo) : b.removePhoto ? null : old?.photo_id ?? null;
    const note = b.note === undefined ? old?.note ?? null : clean(b.note, 280) || null;
    await q(
      `insert into logs(person_id,day,status,note,photo_id,logged_at) values($1,$2,$3,$4,$5,$6)
       on conflict(person_id,day) do update set status=$3, note=$4, photo_id=$5,
         vouched_by=case when logs.status='sick' and $3='sick' then logs.vouched_by end`,
      [me.id, day, save, note, photo, now]);
    if (day < yesterday && old?.status !== save) await note_(q, me, now, `changed ${day} from ${old?.status ?? 'nothing logged'} to ${save}`);
  },
  async unlog(q, { me, now, b }) {
    need(!me.out_day, "You're out of the challenge, so you can't change days.");
    const [old] = await q('delete from logs where person_id=$1 and day=$2 returning status', [me.id, b.day]);
    if (old && b.day < localDay(now, me.tz)) await note_(q, me, now, `removed ${old.status} from ${b.day}`);
  },
  async vouch(q, { me, b }) {
    need(!me.out_day, "You're out of the challenge, so you can't vouch.");
    need(Number(b.person) !== me.id, 'Someone else has to vouch for you.');
    const [log] = await q('select * from logs where person_id=$1 and day=$2 for update', [b.person, b.day]);
    need(log?.status === 'sick', "That isn't a sick day any more.");
    if (b.undo) {
      need(log.vouched_by === me.id, "You didn't vouch for that day.");
    } else {
      need(!log.vouched_by, 'Someone already vouched for that day.');
      need(!(await q('select 1 from polls where person_id=$1 and day=$2', [b.person, b.day])).length, 'The group already has a poll for that day.');
    }
    await q('update logs set vouched_by=$3 where person_id=$1 and day=$2', [b.person, b.day, b.undo ? null : me.id]);
  },
  async startPoll(q, { me, now, b }) {
    need(!me.out_day, "You're out of the challenge, so you can't start polls.");
    const [who] = await q('select * from people where id=$1', [b.person]);
    need(who, "That person isn't in the challenge.");
    need(isDay(b.day), "That day isn't in the challenge.");
    need(!who.out_day, `${who.name} is already out.`);
    const [log] = await q('select * from logs where person_id=$1 and day=$2', [who.id, b.day]);
    const over = b.day < localDay(now, who.tz) && b.day >= who.start_day;
    need(log ? log.status === 'late' || unvouched(log, who, localDay(now, who.tz)) : over, "That day doesn't need a poll.");
    const [p] = await q(
      `insert into polls(person_id,day,created_by,created_at,closes_at) values($1,$2,$3,$4,$5)
       on conflict do nothing returning id`, [who.id, b.day, me.id, now, new Date(+now + POLL_HOURS * 36e5)]);
    need(p, 'Someone already started that poll.');
    await q(`insert into options(poll_id,text,kind) values($1,'Excused','excused'),($1,'Out, forfeits $30','out')`, [p.id]);
  },
  async addOption(q, { me, now, b }) {
    need(!me.out_day, "You're out of the challenge, so you can't add options.");
    await openPoll(q, b.poll, now);
    const text = clean(b.text, 80);
    need(text, 'Type a punishment first.');
    const all = await q('select text from options where poll_id=$1', [b.poll]);
    need(all.length < 20, 'This poll is full.');
    need(!all.some((o) => keyOf(o.text) === keyOf(text)), "That's already an option.");
    await q(`insert into options(poll_id,text,kind,added_by) values($1,$2,'custom',$3)`, [b.poll, text, me.id]);
  },
  async vote(q, { me, now, b }) {
    need(!me.out_day, "You're out of the challenge, so you can't vote.");
    const p = await openPoll(q, b.poll, now);
    need(p.person_id !== me.id, "You can't vote on your own punishment.");
    const [o] = await q('select id from options where id=$1 and poll_id=$2', [b.option, b.poll]);
    need(o, "That option isn't in this poll.");
    await q(`insert into votes values($1,$2,$3) on conflict(poll_id,person_id) do update set option_id=$3`, [b.poll, me.id, o.id]);
  },
  async post(q, { me, now, b }) {
    const text = clean(b.text, 280) || null;
    need(text || b.photo, 'Write something or add a photo first.');
    await q('insert into posts(person_id,text,photo_id,at) values($1,$2,$3,$4)', [me.id, text, await savePhoto(q, b.photo), now]);
  },
  async unpost(q, { me, b }) {
    const [old] = await q('delete from posts where id=$1 and person_id=$2 returning id', [b.id, me.id]);
    need(old, "That isn't your post.");
    await q('delete from reactions where item=$1', ['post:' + old.id]);
    await q('delete from replies where item=$1', ['post:' + old.id]);
  },
  async react(q, { me, now, b }) {
    need(KINDS.includes(b.kind), 'Unknown reaction.');
    await feedItem(q, b.item, now);
    const off = await q('delete from reactions where item=$1 and person_id=$2 and kind=$3 returning kind', [b.item, me.id, b.kind]);
    // Newer screens say which way they mean, so a repeated tap on a bad connection can't undo itself.
    if (b.on ?? !off.length) await q('insert into reactions values($1,$2,$3) on conflict do nothing', [b.item, me.id, b.kind]);
  },
  async reply(q, { me, now, b }) {
    const text = clean(b.text, 280);
    need(text, 'Write a reply first.');
    await feedItem(q, b.item, now);
    await q('insert into replies(item,person_id,text,at) values($1,$2,$3,$4)', [b.item, me.id, text, now]);
  },
  async unreply(q, { me, b }) {
    need((await q('delete from replies where id=$1 and person_id=$2 returning id', [b.id, me.id])).length, "That isn't your reply.");
  },
  async served(q, { me, now, b }) {
    const [p] = await q(
      `select p.*, o.kind from polls p join options o on o.id=p.winner_id where p.id=$1 and p.person_id=$2 for update of p`, [b.poll, me.id]);
    need(p && p.kind === 'custom', "There's no punishment of yours to mark here.");
    const photo = (await savePhoto(q, b.photo)) ?? p.served_photo;
    await q('update polls set served_at=$2, served_photo=$3 where id=$1', [p.id, b.undo ? null : now, b.undo ? null : photo]);
  },
};
const note_ = (q, me, now, text) => q('insert into activity(person_id,text,at) values($1,$2,$3)', [me.id, text, now]);
// Things people can react to: day:<person>:<date> (a workout or a miss), post:<id> and served:<poll>.
const KINDS = ['respect', 'rat', 'sloth', 'laugh'];
async function feedItem(q, item, now) {
  const [, kind, id, day] = /^(day|post|served):(\d{1,9})(?::(\d{4}-\d\d-\d\d))?$/.exec(item) ?? [];
  let ok = false;
  if (kind === 'day' && day) {
    const [who] = await q('select * from people where id=$1', [id]);
    ok = !!who && ((await q('select 1 from logs where person_id=$1 and day=$2', [id, day])).length > 0
      || (day >= who.start_day && day <= CHALLENGE.end && day < localDay(now, who.tz) && !(who.out_day && day > who.out_day)));
  } else if (kind === 'post' && !day) ok = (await q('select 1 from posts where id=$1', [id])).length > 0;
  else if (kind === 'served' && !day) ok = (await q('select 1 from polls where id=$1 and served_at is not null', [id])).length > 0;
  need(ok, "That's gone from the feed.");
}
async function openPoll(q, id, now) {
  const [p] = await q('select * from polls where id=$1 for update', [id]);
  need(p && !p.winner_id && p.closes_at > now, 'That poll has closed.');
  return p;
}

const LISTS = {
  people: 'select id,name,tz,start_day,out_day from people order by name_key',
  logs: 'select person_id p, day, status, note, photo_id photo, logged_at at, vouched_by from logs order by day',
  polls: 'select * from polls order by id desc',
  options: 'select * from options order by id',
  votes: 'select * from votes',
  activity: 'select person_id p, text, at from activity order by id desc limit 30',
  posts: 'select id, person_id p, text, photo_id photo, at from posts order by id desc',
  replies: 'select id, item, person_id p, text, at from replies order by id',
  reactions: 'select item, kind, array_agg(person_id order by person_id) who from reactions group by item, kind',
  rev: "select nextval('rev')::int rev",
};

// `store` keeps a copy of the lists above outside the database, so phones that only look don't wake it: the free
// plan covers about 400 waking hours a month. Requests that reach the database run one at a time and save the copy
// before the next one starts, so it can't go backwards. Statuses are worked out from the copy on every request,
// because midnights pass without anyone writing anything.
export async function handle(db, b, now, store) {
  if (!b.action && store) {
    const rows = await store.get().then((z) => z && JSON.parse(gunzipSync(Buffer.from(z, 'base64')))).catch(() => null);
    const me = rows?.people.find((p) => p.id === b.me);
    const pollDue = rows?.polls.some((p) => !p.winner_id && new Date(p.closes_at) <= now);
    const moved = me && validTz(b.tz) && b.tz !== me.tz;
    if (rows && !pollDue && !moved && (me || !b.me) && !(rows.rev < b.rev)) return reply(rows, me, now, b);
  }
  let saved = false;
  try {
    return await tx(db, async (q, c) => {
      await q('select pg_advisory_xact_lock(727002)');
      await closePolls(q, now);
      const me = await act(q, b, now);
      // One trip to the database for all the lists.
      const found = await c.query(Object.values(LISTS).join(';'));
      const rows = Object.fromEntries(Object.keys(LISTS).map((k, i) => [k, found[i].rows]));
      rows.rev = rows.rev[0].rev;
      if (store) {
        saved = true;
        await store.clear();
        await store.set(gzipSync(JSON.stringify(rows)).toString('base64'));
      }
      return reply(rows, me, now, b);
    });
  } catch (e) {
    if (saved) await store.clear();
    throw e;
  }
}

async function act(q, b, now) {
  let me = null;
  if (b.action === 'join') {
    const name = clean(b.name, 30);
    need(name, 'Type your name first.');
    need(validTz(b.tz), "Couldn't read your phone's time zone.");
    const start = later(CHALLENGE.start, localDay(now, b.tz));
    // Typing a name that's taken is usually a second Sam, who would otherwise end up logging as the first.
    if (b.fresh) need(!(await q('select 1 from people where name_key=$1', [keyOf(name)])).length, `${name} is already in. If that's you, tap your name below. If not, add an initial.`);
    [me] = await q(
      `insert into people(name,name_key,tz,start_day,joined_at) values($1,$2,$3,$4,$5)
       on conflict(name_key) do update set tz=$3 returning *`, [name, keyOf(name), b.tz, start, now]);
  } else if (b.me) {
    [me] = await q('select * from people where id=$1', [b.me]);
    if (me && validTz(b.tz) && b.tz !== me.tz) {
      await q('update people set tz=$2 where id=$1', [me.id, b.tz]);
      me.tz = b.tz;
    }
  }
  if (b.action && b.action !== 'join') {
    need(Object.hasOwn(ACTIONS, b.action), 'Unknown action.');
    need(me, 'Pick your name first.');
    await ACTIONS[b.action](q, { me, now, b });
  }
  return me;
}

// Phones send the hash of what they already show. If nothing changed, the answer is a few bytes instead of the whole month.
function reply(rows, me, now, b) {
  const s = state(rows, me, now), hash = createHash('sha1').update(JSON.stringify(s)).digest('hex').slice(0, 12);
  return !b.action && b.hash === hash ? { same: true, hash, rev: rows.rev, me: s.me } : { ...s, now, hash, rev: rows.rev };
}

function state({ people, logs, polls, options, votes, activity, posts, replies, reactions }, me, now) {
  const byPerson = new Map(people.map((p) => [p.id, new Map()]));
  for (const l of logs) byPerson.get(l.p).set(l.day, l);
  const polled = new Map(polls.map((p) => [p.person_id + p.day, p]));
  const needsPoll = [], misses = [];
  for (const p of people) {
    p.today = localDay(now, p.tz);
    p.missed = [];
    const mine = byPerson.get(p.id);
    const last = [addDays(p.today, -1), CHALLENGE.end].sort()[0];
    for (let d = p.start_day; d <= last; d = addDays(d, 1)) {
      if (p.out_day && d > p.out_day) break;
      const log = mine.get(d), lapsed = unvouched(log, p, p.today), st = lapsed ? undefined : log?.status;
      if (!st) { p.missed.push(d); misses.push({ p: p.id, day: d, at: dayStart(addDays(d, lapsed ? 2 : 1), p.tz) }); }
      if ((!st || st === 'late') && !polled.has(p.id + d) && !p.out_day) needsPoll.push({ person: p.id, day: d, status: st ?? 'missed' });
    }
    // Late on a day still counts as a workout. Sick and excused days pause a streak without ending it.
    p.streak = 0;
    for (let d = [p.today, CHALLENGE.end].sort()[0]; d >= CHALLENGE.start; d = addDays(d, -1)) {
      const st = unvouched(mine.get(d), p, p.today) ? undefined : mine.get(d)?.status;
      if (st === 'done' || st === 'late') p.streak++;
      else if (st === 'sick' || d === p.today) continue;
      else {
        const w = polled.get(p.id + d)?.winner_id;
        if (!(w && options.find((o) => o.id === w).kind === 'excused')) break;
      }
    }
  }
  needsPoll.sort((a, b) => (a.day < b.day ? 1 : -1));
  return {
    challenge: CHALLENGE, me: me?.id ?? null, people, logs, misses, needsPoll, activity, posts, replies, reactions,
    polls: polls.map((p) => ({
      id: p.id, person: p.person_id, day: p.day, by: p.created_by, closes: p.closes_at,
      winner: p.winner_id, tied: p.tied, served: p.served_at, servedPhoto: p.served_photo,
      options: options.filter((o) => o.poll_id === p.id).map((o) => ({
        id: o.id, text: o.text, kind: o.kind, by: o.added_by,
        votes: votes.filter((v) => v.option_id === o.id).map((v) => v.person_id),
      })),
    })),
  };
}

export async function photo(db, id) {
  const { rows } = await db.query('select type, data from photos where id=$1', [id]);
  return rows[0];
}
