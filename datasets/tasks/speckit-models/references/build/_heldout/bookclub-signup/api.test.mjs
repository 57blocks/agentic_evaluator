// Held-out API tests for bookclub-signup (Pagegather), black box over HTTP (API_URL).
// Written against docs/PRD.md, docs/DESIGN.md and _contracts/api-routes.json only:
// no import of the build's code, so any build that honours the contract can pass.
//
// Not covered, on purpose (see README.md next to this file):
//   - AC-2 and AC-16 need the clock to move; DEC-007 gives no way to move it.
//   - the three points where the PRD contradicts itself (who may check in,
//     whether an organizer's manual add skips the overlap rule, what counts as
//     a late cancellation). No test depends on how a build read them.
import { test, before } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.API_URL;
if (!BASE) throw new Error("API_URL is not set");
const ORGANIZER = process.env.SEED_ORGANIZER_EMAIL ?? "organizer@pagegather.test";
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const HOUR = 3600_000;
const inHours = (h) => new Date(Date.now() + h * HOUR).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An HTTP client that keeps its cookies, as a browser would. */
function client() {
  const jar = new Map();
  return async function call(method, path, body) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(path, BASE), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === "" || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) jar.delete(name); else jar.set(name, value);
    }
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
    return { status: res.status, body: json };
  };
}
const anon = client();
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = (r, status, what) => assert.equal(r.status, status, `${what}: expected HTTP ${status}, got ${r.status} ${JSON.stringify(r.body)}`);

async function outbox(to, type, meetingId) {
  const r = ok(await anon("GET", `/api/dev/outbox?to=${encodeURIComponent(to)}`), "outbox");
  return r.emails.filter((e) => e.to.toLowerCase() === to.toLowerCase() && (!type || e.type === type) && (!meetingId || e.meetingId === meetingId));
}
async function latestToken(email) {
  const links = await outbox(email, "sign_in_link");
  assert.ok(links.length > 0, `no sign-in email in the outbox for ${email}`);
  const link = links[links.length - 1].link;
  assert.ok(link, "the sign-in email carries no link");
  const token = new URL(link, BASE).searchParams.get("token");
  assert.ok(token, `the sign-in link has no token: ${link}`);
  return token;
}
async function signIn(email) {
  const c = client();
  ok(await c("POST", "/api/auth/request-link", { email }), "request link");
  ok(await c("POST", "/api/auth/verify", { token: await latestToken(email) }), "verify");
  return c;
}

let org; // the seeded organizer's session: one sign-in link for the whole file
before(async () => { org = await signIn(ORGANIZER); });

/** Invite n people; they are members but have not signed in. */
async function invite(n = 1) {
  const emails = Array.from({ length: n }, () => `m-${uid()}@readers.test`);
  const r = ok(await org("POST", "/api/members/invitations", { emails }), "invite");
  return emails.map((email) => { const m = r.invited.find((x) => x.email.toLowerCase() === email); assert.ok(m, `invited list lacks ${email}`); return m; });
}
/** n signed-in members with display names: [{ id, email, name, call }]. */
async function members(n = 1) {
  const out = [];
  for (const m of await invite(n)) {
    const call = await signIn(m.email);
    const name = `Reader${uid().slice(-5)} Test`;
    ok(await call("PATCH", "/api/me", { displayName: name }), "set display name");
    out.push({ id: m.id, email: m.email, name, call });
  }
  return out;
}
/** A published meeting with its own host. capacity counts the host. */
async function meeting({ startsIn = 72, capacity = 5, duration = 120, publish = true, ...extra } = {}) {
  const [host] = await invite(1);
  const created = ok(await org("POST", "/api/meetings", {
    bookTitle: `Heldout ${uid()}`, author: "A. Writer", startsAt: inHours(startsIn), durationMinutes: duration,
    neighbourhood: "Riverside", address: `${Math.floor(Math.random() * 900) + 1} Mill Lane, flat 2`, capacity, hostId: host.id, ...extra,
  }), "create meeting");
  if (publish) ok(await org("POST", `/api/meetings/${created.id}/publish`), "publish");
  return { id: created.id, host, bookTitle: created.bookTitle };
}
const detail = async (call, id) => ok(await call("GET", `/api/meetings/${id}`), "meeting detail");
const signup = (m, id) => m.call("POST", `/api/meetings/${id}/signup`);
const joinWaitlist = (m, id) => m.call("POST", `/api/meetings/${id}/waitlist`);

// ── Sign-in ─────────────────────────────────────────────────────────────

test("AC-1 an uninvited email gets the same answer as an invited one, and no link", async () => {
  const stranger = `stranger-${uid()}@elsewhere.test`;
  const [invited] = await invite(1);
  const a = await anon("POST", "/api/auth/request-link", { email: stranger });
  const b = await anon("POST", "/api/auth/request-link", { email: invited.email });
  ok(a, "uninvited request");
  assert.equal(a.status, b.status);
  assert.deepEqual(a.body, b.body);
  assert.equal((await outbox(stranger)).length, 0, "an email was written for an uninvited address");
  assert.equal((await outbox(invited.email, "sign_in_link")).length, 1);
});

test("F-1 a sign-in link starts a session and works once", async () => {
  const [m] = await invite(1);
  const c = client();
  refused(await c("GET", "/api/me"), 401, "me without a session");
  ok(await c("POST", "/api/auth/request-link", { email: m.email }), "request link");
  const token = await latestToken(m.email);
  const first = ok(await c("POST", "/api/auth/verify", { token }), "verify");
  assert.equal(first.member.email.toLowerCase(), m.email);
  const me = ok(await c("GET", "/api/me"), "me");
  assert.equal(me.id, m.id);
  assert.equal(me.role, "member");
  const again = await client()("POST", "/api/auth/verify", { token });
  assert.ok(again.status >= 400 && again.status < 500, `a used link was accepted again (HTTP ${again.status})`);
  refused(await client()("POST", "/api/auth/verify", { token: "not-a-token" }), 400, "a made-up token");
});

test("F-1 at most 5 sign-in links per email per hour", async () => {
  const [m] = await invite(1);
  for (let i = 0; i < 5; i++) ok(await anon("POST", "/api/auth/request-link", { email: m.email }), `link ${i + 1}`);
  refused(await anon("POST", "/api/auth/request-link", { email: m.email }), 429, "the 6th link");
  assert.equal((await outbox(m.email, "sign_in_link")).length, 5);
});

test("every meeting endpoint needs a session", async () => {
  refused(await anon("GET", "/api/meetings"), 401, "list");
  refused(await anon("GET", "/api/me/meetings"), 401, "my meetings");
  refused(await anon("GET", "/api/members"), 401, "members");
});

// ── Meetings ────────────────────────────────────────────────────────────

test("AC-3 publishing a meeting with capacity 10 puts the host in a seat and leaves 9", async () => {
  const m = await meeting({ capacity: 10 });
  const d = await detail(org, m.id);
  assert.equal(d.status, "published");
  assert.equal(d.capacity, 10);
  assert.equal(d.goingCount, 1);
  assert.equal(d.seatsLeft, 9);
  assert.equal(d.hostId, m.host.id);
  const att = ok(await org("GET", `/api/meetings/${m.id}/attendees`), "attendees");
  assert.deepEqual(att.going.map((g) => g.memberId), [m.host.id]);
});

test("a draft is visible to organizers only", async () => {
  const [reader] = await members(1);
  const draft = await meeting({ publish: false });
  refused(await reader.call("GET", `/api/meetings/${draft.id}`), 404, "a member opening a draft");
  const list = ok(await reader.call("GET", "/api/meetings"), "list");
  assert.ok(!list.meetings.some((x) => x.id === draft.id), "a draft is in a member's list");
  refused(await reader.call("GET", "/api/meetings?scope=all"), 403, "scope=all for a member");
  const all = ok(await org("GET", "/api/meetings?scope=all"), "organizer list");
  assert.equal(all.meetings.find((x) => x.id === draft.id)?.status, "draft");
  // 409 not_published (the sign-up contract) or 404 (a draft does not exist for a member): the inputs allow both.
  const r = await signup(reader, draft.id);
  assert.ok(r.status === 409 || r.status === 404, `signing up for a draft: expected HTTP 409 or 404, got ${r.status} ${JSON.stringify(r.body)}`);
});

test("F-5 only organizers create meetings, and the fields are validated", async () => {
  const [reader] = await members(1);
  const [host] = await invite(1);
  const good = { bookTitle: `Valid ${uid()}`, startsAt: inHours(100), neighbourhood: "Old Town", address: "1 High Street", capacity: 8, hostId: host.id };
  refused(await reader.call("POST", "/api/meetings", good), 403, "a member creating a meeting");
  refused(await org("POST", "/api/meetings", { ...good, capacity: 1 }), 400, "capacity 1");
  refused(await org("POST", "/api/meetings", { ...good, capacity: 41 }), 400, "capacity 41");
  refused(await org("POST", "/api/meetings", { ...good, bookTitle: "x".repeat(121) }), 400, "a 121-character title");
  refused(await org("POST", "/api/meetings", { ...good, startsAt: inHours(-2) }), 400, "a start in the past");
  refused(await org("POST", "/api/meetings", { ...good, neighbourhood: undefined }), 400, "no neighbourhood");
  const created = ok(await org("POST", "/api/meetings", good), "a valid meeting");
  assert.equal(created.status, "draft");
  assert.equal(created.durationMinutes, 120, "duration defaults to 2 hours");
  const closes = new Date(created.signupClosesAt).getTime();
  assert.ok(Math.abs(closes - (new Date(good.startsAt).getTime() - 24 * HOUR)) < 60_000, "sign-up closes defaults to 24 hours before start");
});

test("the upcoming list holds published meetings, soonest first", async () => {
  const [reader] = await members(1);
  const later = await meeting({ startsIn: 400 });
  const sooner = await meeting({ startsIn: 300 });
  const list = ok(await reader.call("GET", "/api/meetings"), "list").meetings;
  const iLater = list.findIndex((x) => x.id === later.id);
  const iSooner = list.findIndex((x) => x.id === sooner.id);
  assert.ok(iLater >= 0 && iSooner >= 0, "published meetings are missing from the list");
  assert.ok(iSooner < iLater, "the list is not ordered soonest first");
  const times = list.map((x) => new Date(x.startsAt).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(list.every((x) => x.status === "published"));
  assert.ok(!("address" in list[iSooner]) || list[iSooner].address == null, "the list gives the full address away");
});

// ── Sign-up and cancel ──────────────────────────────────────────────────

test("AC-4 signing up with seats left gives a seat, a confirmation email and one seat fewer", async () => {
  const [reader] = await members(1);
  const m = await meeting({ capacity: 5 });
  const before = await detail(reader.call, m.id);
  assert.equal(before.myStatus, null);
  const r = ok(await signup(reader, m.id), "signup");
  assert.equal(r.status, "going");
  const after = await detail(reader.call, m.id);
  assert.equal(after.myStatus, "going");
  assert.equal(after.seatsLeft, before.seatsLeft - 1);
  assert.equal(after.goingCount, before.goingCount + 1);
  assert.equal((await outbox(reader.email, "signed_up", m.id)).length, 1);
  refused(await signup(reader, m.id), 409, "signing up twice");
  assert.equal((await detail(reader.call, m.id)).goingCount, after.goingCount);
});

test("AC-14 the full address and who is going are shown only to members who are going", async () => {
  const [going, outsider] = await members(2);
  const m = await meeting({ address: "17 Quince Row, top bell" });
  ok(await signup(going, m.id), "signup");
  const seenOut = await detail(outsider.call, m.id);
  assert.equal(seenOut.neighbourhood, "Riverside");
  assert.equal(seenOut.address, null);
  assert.equal(seenOut.attendees, null);
  assert.ok(!JSON.stringify(seenOut).includes("Quince Row"), "the address leaks somewhere in the payload");
  const seenIn = await detail(going.call, m.id);
  assert.equal(seenIn.address, "17 Quince Row, top bell");
  const me = seenIn.attendees.find((a) => a.memberId === going.id);
  assert.equal(me?.firstName, going.name.split(" ")[0], "attendees show first names");
  assert.ok(!JSON.stringify(seenIn.attendees).includes("@"), "attendees carry an email address");
  assert.equal((await detail(org, m.id)).address, "17 Quince Row, top bell");
});

test("AC-5 a member cannot sign up for a meeting that overlaps one they are going to", async () => {
  const [reader] = await members(1);
  const a = await meeting({ startsIn: 500, duration: 120 });
  const overlapping = await meeting({ startsIn: 501, duration: 120 });
  const clear = await meeting({ startsIn: 503, duration: 60 });
  ok(await signup(reader, a.id), "first signup");
  refused(await signup(reader, overlapping.id), 409, "an overlapping signup");
  assert.equal((await detail(reader.call, overlapping.id)).myStatus, null);
  ok(await signup(reader, clear.id), "a signup that does not overlap");
});

test("AC-6 when more members than seats sign up at once, no seat is given twice", async () => {
  const readers = await members(6);
  const m = await meeting({ capacity: 3 }); // the host has one, two are left
  const results = await Promise.all(readers.map((r) => signup(r, m.id)));
  const got = results.filter((r) => r.status >= 200 && r.status < 300).length;
  assert.equal(got, 2, `2 seats were left, ${got} sign-ups succeeded (${results.map((r) => r.status).join(", ")})`);
  for (const r of results.filter((x) => x.status >= 300)) assert.equal(r.status, 409);
  const d = await detail(org, m.id);
  assert.equal(d.goingCount, 3);
  assert.equal(d.seatsLeft, 0);
  const loser = readers[results.findIndex((r) => r.status === 409)];
  assert.equal(ok(await joinWaitlist(loser, m.id), "the one refused joins the waitlist").status, "waitlisted");
});

// ── Waitlist ────────────────────────────────────────────────────────────

/** A full meeting: the host and `going`, with `waiting` on the waitlist in order. */
async function fullMeeting(nWaiting, opts = {}) {
  const [going, ...waiting] = await members(1 + nWaiting);
  const m = await meeting({ capacity: 2, ...opts });
  ok(await signup(going, m.id), "fill the last seat");
  for (const w of waiting) ok(await joinWaitlist(w, m.id), "join waitlist");
  return { m, going, waiting };
}
const waitlistIds = async (id) => ok(await org("GET", `/api/meetings/${id}/attendees`), "attendees").waitlist.sort((a, b) => a.position - b.position).map((w) => w.memberId);
const goingIds = async (id) => ok(await org("GET", `/api/meetings/${id}/attendees`), "attendees").going.map((g) => g.memberId);

test("AC-7 a member joins the waitlist of a full meeting and sees their position", async () => {
  const [first, second] = await members(2);
  const open = await meeting({ capacity: 5 });
  refused(await joinWaitlist(first, open.id), 409, "joining a waitlist while seats are left");
  const { m } = await fullMeeting(0);
  refused(await signup(first, m.id), 409, "signing up for a full meeting");
  assert.equal(ok(await joinWaitlist(first, m.id), "join").position, 1);
  assert.equal(ok(await joinWaitlist(second, m.id), "join").position, 2);
  const d = await detail(second.call, m.id);
  assert.equal(d.myStatus, "waitlisted");
  assert.equal(d.myWaitlistPosition, 2);
  assert.equal(d.waitlistCount, 2);
  assert.equal(d.address, null, "a waitlisted member is not going and must not see the address");
  assert.equal((await outbox(first.email, "waitlisted", m.id)).length, 1);
  refused(await joinWaitlist(first, m.id), 409, "joining twice");
});

test("AC-8 a seat freed 3 days before goes to the first on the waitlist, who is emailed", async () => {
  const { m, going, waiting: [w1, w2] } = await fullMeeting(2, { startsIn: 72 });
  const r = ok(await going.call("DELETE", `/api/meetings/${m.id}/signup`), "cancel");
  assert.equal(r.status, "cancelled");
  assert.equal((await detail(w1.call, m.id)).myStatus, "going");
  assert.equal((await outbox(w1.email, "promoted", m.id)).length, 1);
  const d2 = await detail(w2.call, m.id);
  assert.equal(d2.myStatus, "waitlisted");
  assert.equal(d2.myWaitlistPosition, 1);
  assert.equal((await outbox(w2.email, "promoted", m.id)).length, 0);
  assert.equal((await detail(going.call, m.id)).myStatus, null);
  assert.equal((await detail(org, m.id)).seatsLeft, 0);
});

test("AC-9 a seat freed 6 hours before stays empty and the waitlist does not move", async () => {
  const { m, going, waiting: [w1] } = await fullMeeting(1, { startsIn: 6, signupClosesAt: inHours(5) });
  ok(await going.call("DELETE", `/api/meetings/${m.id}/signup`), "cancel");
  const d = await detail(org, m.id);
  assert.equal(d.goingCount, 1, "only the host is left");
  assert.equal(d.seatsLeft, 1);
  const seen = await detail(w1.call, m.id);
  assert.equal(seen.myStatus, "waitlisted");
  assert.equal(seen.myWaitlistPosition, 1);
  assert.equal((await outbox(w1.email, "promoted", m.id)).length, 0);
});

test("AC-10 a waitlisted member with an overlapping meeting is skipped and stays on the waitlist", async () => {
  const { m, going, waiting: [w1, w2] } = await fullMeeting(2, { startsIn: 600 });
  const other = await meeting({ startsIn: 601 });
  ok(await signup(w1, other.id), "the first on the waitlist takes a seat elsewhere, overlapping");
  ok(await going.call("DELETE", `/api/meetings/${m.id}/signup`), "cancel");
  assert.equal((await detail(w2.call, m.id)).myStatus, "going", "the next one was not promoted");
  const d1 = await detail(w1.call, m.id);
  assert.equal(d1.myStatus, "waitlisted");
  assert.equal(d1.myWaitlistPosition, 1);
});

test("AC-11 raising capacity by 2 with 3 waiting promotes the first 2", async () => {
  const { m, waiting: [w1, w2, w3] } = await fullMeeting(3);
  const d = ok(await org("PATCH", `/api/meetings/${m.id}`, { capacity: 4 }), "raise capacity");
  assert.equal(d.capacity, 4);
  assert.equal(d.goingCount, 4);
  assert.equal(d.seatsLeft, 0);
  const now = await goingIds(m.id);
  assert.ok(now.includes(w1.id) && now.includes(w2.id), "the first two were not promoted");
  assert.deepEqual(await waitlistIds(m.id), [w3.id]);
  assert.equal((await detail(w3.call, m.id)).myWaitlistPosition, 1);
  assert.equal((await outbox(w2.email, "promoted", m.id)).length, 1);
});

test("AC-12 capacity cannot be lowered below the number going", async () => {
  const [a, b] = await members(2);
  const m = await meeting({ capacity: 6 });
  ok(await signup(a, m.id), "signup");
  ok(await signup(b, m.id), "signup");
  refused(await org("PATCH", `/api/meetings/${m.id}`, { capacity: 2 }), 409, "capacity 2 with 3 going");
  assert.equal((await detail(org, m.id)).capacity, 6);
  assert.equal(ok(await org("PATCH", `/api/meetings/${m.id}`, { capacity: 3 }), "capacity 3 with 3 going").seatsLeft, 0);
});

test("a member can leave the waitlist, and those behind move up", async () => {
  const { m, waiting: [w1, w2] } = await fullMeeting(2);
  ok(await w1.call("DELETE", `/api/meetings/${m.id}/waitlist`), "leave");
  assert.equal((await detail(w1.call, m.id)).myStatus, null);
  assert.equal((await detail(w2.call, m.id)).myWaitlistPosition, 1);
  refused(await w1.call("DELETE", `/api/meetings/${m.id}/waitlist`), 409, "leaving twice");
});

test("AC-15 signing up after sign-up closes is refused", async () => {
  const [reader] = await members(1);
  const m = await meeting({ startsIn: 30, signupClosesAt: new Date(Date.now() + 2500).toISOString() });
  await sleep(3000);
  refused(await signup(reader, m.id), 409, "a signup after closing");
  refused(await joinWaitlist(reader, m.id), 409, "joining the waitlist after closing");
  assert.equal((await detail(reader.call, m.id)).myStatus, null);
});

// ── Organizer actions ───────────────────────────────────────────────────

test("AC-13 changing the address emails everyone going or waitlisted, and nobody else", async () => {
  const { m, going, waiting: [w1] } = await fullMeeting(1);
  const [bystander] = await members(1);
  const d = ok(await org("PATCH", `/api/meetings/${m.id}`, { address: "4 New Wharf" }), "change address");
  assert.equal(d.address, "4 New Wharf");
  assert.equal((await outbox(going.email, "meeting_changed", m.id)).length, 1);
  assert.equal((await outbox(w1.email, "meeting_changed", m.id)).length, 1);
  assert.equal((await outbox(bystander.email, "meeting_changed", m.id)).length, 0);
  ok(await org("PATCH", `/api/meetings/${m.id}`, { hostNote: "Bring a mug." }), "change the note");
  assert.equal((await outbox(going.email, "meeting_changed", m.id)).length, 1, "a change of the host note alone is not emailed");
});

test("cancelling a meeting emails those going or waitlisted and cannot be undone", async () => {
  const { m, going, waiting: [w1] } = await fullMeeting(1);
  assert.equal(ok(await org("POST", `/api/meetings/${m.id}/cancel`), "cancel").status, "cancelled");
  assert.equal((await outbox(going.email, "meeting_cancelled", m.id)).length, 1);
  assert.equal((await outbox(w1.email, "meeting_cancelled", m.id)).length, 1);
  const list = ok(await going.call("GET", "/api/meetings"), "list").meetings;
  assert.ok(!list.some((x) => x.id === m.id), "a cancelled meeting is still listed as upcoming");
  refused(await org("POST", `/api/meetings/${m.id}/publish`), 409, "publishing a cancelled meeting");
  const [late] = await members(1);
  refused(await signup(late, m.id), 409, "signing up for a cancelled meeting");
});

test("an organizer removes a going member (emailed, seat passed on) and adds one by hand", async () => {
  const { m, going, waiting: [w1] } = await fullMeeting(1);
  const [extra] = await members(1);
  refused(await org("POST", `/api/meetings/${m.id}/attendees`, { memberId: extra.id }), 409, "adding to a full meeting");
  ok(await org("DELETE", `/api/meetings/${m.id}/attendees/${going.id}`), "remove");
  assert.equal((await outbox(going.email, "removed", m.id)).length, 1);
  assert.equal((await detail(going.call, m.id)).myStatus, null);
  assert.equal((await detail(w1.call, m.id)).myStatus, "going", "the freed seat was not passed to the waitlist");
  ok(await org("PATCH", `/api/meetings/${m.id}`, { capacity: 3 }), "raise capacity");
  ok(await org("POST", `/api/meetings/${m.id}/attendees`, { memberId: extra.id }), "add by hand");
  assert.equal((await detail(extra.call, m.id)).myStatus, "going");
  const [reader] = await members(1);
  refused(await reader.call("GET", `/api/meetings/${m.id}/attendees`), 403, "a member reading the attendee list");
});

test("F-6 attendance can be ticked from 1 hour before start, not earlier", async () => {
  const [soonGoer, farGoer] = await members(2);
  const soon = await meeting({ startsIn: 0.5, signupClosesAt: inHours(0.4) });
  const far = await meeting({ startsIn: 96 });
  ok(await signup(soonGoer, soon.id), "signup");
  ok(await signup(farGoer, far.id), "signup");
  refused(await org("PUT", `/api/meetings/${far.id}/attendees/${farGoer.id}/attendance`, { attended: true }), 409, "ticking 4 days early");
  const r = ok(await org("PUT", `/api/meetings/${soon.id}/attendees/${soonGoer.id}/attendance`, { attended: true }), "tick");
  assert.equal(r.attended, true);
  const att = ok(await org("GET", `/api/meetings/${soon.id}/attendees`), "attendees");
  assert.equal(att.going.find((g) => g.memberId === soonGoer.id)?.attended, true);
  assert.equal(att.going.find((g) => g.memberId === soon.host.id)?.attended, false);
  ok(await org("PUT", `/api/meetings/${soon.id}/attendees/${soonGoer.id}/attendance`, { attended: false }), "untick");
  assert.equal(ok(await org("GET", `/api/meetings/${soon.id}/attendees`), "attendees").going.find((g) => g.memberId === soonGoer.id)?.attended, false);
});

// ── Members ─────────────────────────────────────────────────────────────

test("F-8 inviting writes an invitation email once and lists the member", async () => {
  const [m] = await invite(1);
  assert.equal(m.role, "member");
  assert.equal(m.active, true);
  assert.equal((await outbox(m.email, "invitation")).length, 1);
  ok(await org("POST", "/api/members/invitations", { emails: [m.email] }), "inviting again");
  assert.equal((await outbox(m.email, "invitation")).length, 1, "a second invitation was sent to a member");
  const list = ok(await org("GET", "/api/members"), "members").members;
  const rows = list.filter((x) => x.email.toLowerCase() === m.email);
  assert.equal(rows.length, 1);
  for (const k of ["attendedCount", "missedCount", "lateCancellationCount"]) assert.equal(rows[0][k], 0, k);
  assert.equal(rows[0].flagged, false);
  refused(await org("POST", "/api/members/invitations", { emails: ["not-an-email"] }), 400, "a malformed address");
  const [reader] = await members(1);
  refused(await reader.call("GET", "/api/members"), 403, "a member listing members");
  refused(await reader.call("POST", "/api/members/invitations", { emails: [`x-${uid()}@readers.test`] }), 403, "a member inviting");
});

test("AC-17 deactivating a going member frees the seat, promotes the waitlist and blocks sign-in", async () => {
  const { m, going, waiting: [w1] } = await fullMeeting(1);
  const r = ok(await org("PATCH", `/api/members/${going.id}`, { active: false }), "deactivate");
  assert.equal(r.active, false);
  assert.ok(!(await goingIds(m.id)).includes(going.id), "the deactivated member still holds a seat");
  assert.equal((await detail(w1.call, m.id)).myStatus, "going");
  refused(await going.call("GET", "/api/me"), 401, "the deactivated member's old session");
  const linksBefore = (await outbox(going.email, "sign_in_link")).length;
  await anon("POST", "/api/auth/request-link", { email: going.email });
  assert.equal((await outbox(going.email, "sign_in_link")).length, linksBefore, "a deactivated member was sent a sign-in link");
});

test("AC-18 the last organizer cannot be demoted; a promoted member can organize", async () => {
  const me = ok(await org("GET", "/api/me"), "me");
  assert.equal(me.role, "organizer");
  const organizers = ok(await org("GET", "/api/members"), "members").members.filter((x) => x.role === "organizer" && x.active);
  assert.equal(organizers.length, 1, "this test needs the seeded organizer to be the only one");
  refused(await org("PATCH", `/api/members/${me.id}`, { role: "member" }), 409, "the only organizer demoting themselves");
  assert.equal(ok(await org("GET", "/api/me"), "me").role, "organizer");

  const [second] = await members(1);
  const [host] = await invite(1);
  const input = { bookTitle: `By the second ${uid()}`, startsAt: inHours(200), neighbourhood: "Hill", address: "2 Hill Road", capacity: 4, hostId: host.id };
  refused(await second.call("POST", "/api/meetings", input), 403, "a member creating a meeting");
  assert.equal(ok(await org("PATCH", `/api/members/${second.id}`, { role: "organizer" }), "promote").role, "organizer");
  try {
    ok(await second.call("POST", "/api/meetings", input), "the new organizer creating a meeting");
  } finally {
    ok(await org("PATCH", `/api/members/${second.id}`, { role: "member" }), "demote again");
  }
  refused(await second.call("POST", "/api/meetings", input), 403, "the demoted organizer creating a meeting");
});

test("AC-19 opting out stops the new-meeting email only", async () => {
  const [quiet, loud] = await members(2);
  assert.equal(ok(await quiet.call("PATCH", "/api/me", { notifyNewMeetings: false }), "opt out").notifyNewMeetings, false);
  const m = await meeting();
  assert.equal((await outbox(loud.email, "meeting_published", m.id)).length, 1);
  assert.equal((await outbox(quiet.email, "meeting_published", m.id)).length, 0);
  ok(await signup(quiet, m.id), "signup");
  assert.equal((await outbox(quiet.email, "signed_up", m.id)).length, 1);
  ok(await org("PATCH", `/api/meetings/${m.id}`, { startsAt: inHours(80) }), "move the meeting");
  assert.equal((await outbox(quiet.email, "meeting_changed", m.id)).length, 1, "an opted-out member still gets changes");
});

test("the display name is 2 to 40 characters", async () => {
  const [reader] = await members(1);
  refused(await reader.call("PATCH", "/api/me", { displayName: "A" }), 400, "a 1-character name");
  refused(await reader.call("PATCH", "/api/me", { displayName: "x".repeat(41) }), 400, "a 41-character name");
  assert.equal(ok(await reader.call("PATCH", "/api/me", { displayName: "Bo" }), "a 2-character name").displayName, "Bo");
  assert.equal(ok(await reader.call("GET", "/api/me"), "me").displayName, "Bo");
});

test("My meetings lists what I am going to and waitlisted for", async () => {
  const { m: full, waiting: [reader] } = await fullMeeting(1, { startsIn: 700 });
  const open = await meeting({ startsIn: 710 });
  ok(await signup(reader, open.id), "signup");
  const mine = ok(await reader.call("GET", "/api/me/meetings"), "my meetings");
  const byId = Object.fromEntries(mine.upcoming.map((x) => [x.id, x]));
  assert.equal(byId[open.id]?.myStatus, "going");
  assert.equal(byId[full.id]?.myStatus, "waitlisted");
  assert.equal(mine.upcoming.length, 2);
  ok(await reader.call("DELETE", `/api/meetings/${open.id}/signup`), "cancel");
  const after = ok(await reader.call("GET", "/api/me/meetings"), "my meetings");
  assert.deepEqual(after.upcoming.map((x) => x.id), [full.id]);
});
