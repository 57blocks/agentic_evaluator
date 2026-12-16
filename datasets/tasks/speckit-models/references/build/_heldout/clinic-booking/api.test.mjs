// Held-out API tests for clinic-booking (Oakmere Clinics), black box over HTTP (API_URL).
// Written against docs/PRD.md, docs/DESIGN.md and _contracts/api-routes.json only:
// no import of the build's code, so any build that honours the contract can pass.
//
// Not covered, on purpose (see README.md next to this file):
//   - what needs the clock to move (reminders, an offer running out, the schedule job);
//   - the four points where the PRD contradicts itself (the self-cancellation cut-off,
//     the slot lengths, who may lift a restriction, how far ahead schedules are
//     generated) and its open questions. No test depends on how a build read them:
//     cancellations are tried days ahead or under two hours ahead and never in between,
//     the slot length is always set to a value every reading allows, a restriction is
//     lifted by a clinic manager, and every session is added by hand.
// Time-dependent states are reached the way DEC-008 says: a session today whose slots
// start in a few minutes or started a few minutes ago (DEC-009, DEC-010). Nothing waits.
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.API_URL;
if (!BASE) throw new Error("API_URL is not set");
const ADMIN_USERNAME = process.env.SEED_ADMIN_USERNAME ?? "admin";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "Oakmere-Admin-1";
const PW0 = "Initial-pass-1"; // the initial password every test account is created with
const PW = "Changed-pass-2"; // what its first sign-in changes it to
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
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
    return { status: res.status, body: json, text };
  };
}
const anon = client();
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
/** The request was refused with this status (or one of these, where the inputs leave more than one defensible). */
const refused = (r, status, what) => {
  const allowed = [status].flat();
  assert.ok(allowed.includes(r.status), `${what}: expected HTTP ${allowed.join(" or ")}, got ${r.status} ${JSON.stringify(r.body)}`);
};
/** Refused, whatever the 4xx: for a request that is valid in itself, so that only the rule can have refused it. */
const refused4xx = (r, what) => assert.ok(r.status >= 400 && r.status < 500, `${what}: expected a refusal, got HTTP ${r.status} ${JSON.stringify(r.body)}`);
const details = (r) => r.body?.error?.details ?? {};
const at = (iso) => new Date(iso).getTime(); // instants are compared as instants, never as strings
/** Run fn once; a failure is not remembered, so one bad start does not fail every later test for nothing. */
function once(fn) {
  let p;
  return () => (p ??= fn().catch((e) => { p = undefined; throw e; }));
}

// ── Clinic-local time (DEC-008) ─────────────────────────────────────────

const timeZone = once(async () => {
  const tz = ok(await anon("GET", "/api/config"), "config").timeZone;
  assert.ok(typeof tz === "string" && tz.length > 0, "GET /api/config gives no timeZone");
  return tz;
});
function localIn(tz, ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const local = async (ms = Date.now()) => localIn(await timeZone(), ms);
const dateIn = async (days) => (await local(Date.now() + days * DAY)).date;
const addMinutes = (hhmm, n) => {
  const t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) + n;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const periodOf = (hhmm) => (hhmm < "12:00" ? "morning" : hhmm < "18:00" ? "afternoon" : "evening");
/**
 * A session of `duration` minutes that starts between `from` and `to` minutes from now (negative = ago)
 * and does not cross clinic-local midnight (a session has one date). A start in the past must be today.
 */
async function window(from, to, duration) {
  const tz = await timeZone();
  const base = from < 0 ? Math.floor(Date.now() / MIN) * MIN : Math.ceil(Date.now() / MIN) * MIN;
  const today = localIn(tz, Date.now()).date;
  for (let k = from; k <= to; k++) {
    const s = localIn(tz, base + k * MIN);
    const e = localIn(tz, base + (k + duration) * MIN);
    if (s.date === e.date && (k >= 0 || s.date === today)) return { date: s.date, startTime: s.time, endTime: e.time };
  }
  throw new Error(`no ${duration}-minute session fits ${from} to ${to} minutes from now without crossing clinic-local midnight: grade at another time of day (README, "When to grade")`);
}
/** PRD open question 2 leaves places freed overnight (22:00-08:00) undecided: an offer is only certain by day. */
const overnight = async () => { const { minutes } = await local(); return minutes < 8 * 60 + 10 || minutes >= 21 * 60 + 45; };
const OVERNIGHT = "the PRD leaves open what happens to a place freed between 22:00 and 08:00 (open question 2); this test only runs by day, clinic time";

// ── Accounts and the shared clinics ─────────────────────────────────────

async function login(username, password) {
  const c = client();
  ok(await c("POST", "/api/auth/login", { username, password }), `sign in as ${username}`);
  return c;
}
/** Sign in with the initial password and change it (DEC-006). */
async function firstSignIn(username) {
  const c = await login(username, PW0);
  ok(await c("POST", "/api/auth/change-password", { currentPassword: PW0, newPassword: PW }), "change the initial password");
  return c;
}
const admin = once(() => login(ADMIN_USERNAME, ADMIN_PASSWORD)); // the seeded head-office admin: one session for the file
const departments = once(async () => {
  const list = ok(await (await admin())("GET", "/api/departments"), "departments").departments;
  const byCode = Object.fromEntries(list.map((d) => [d.code, d]));
  for (const code of ["general-practice", "dental", "paediatrics", "physiotherapy"]) assert.ok(byCode[code], `the seeded department ${code} is missing (DEC-004)`);
  return byCode;
});
const ALWAYS_OPEN = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, { open: "00:00", close: "23:59" }]));
async function newClinic(extra = {}) {
  const depts = await departments();
  return ok(await (await admin())("POST", "/api/clinics", {
    name: `Heldout Clinic ${uid()}`, address: `${Math.floor(Math.random() * 900) + 1} Fen Road`, latitude: 52.2, longitude: 0.12, phone: "01223900100",
    openingHours: ALWAYS_OPEN, departmentIds: Object.values(depts).map((d) => d.id), ...extra,
  }), "create clinic");
}
async function newManager(clinicId) {
  const username = `mgr-${uid()}`;
  const account = ok(await (await admin())("POST", "/api/accounts", { role: "clinic_manager", username, displayName: "Morgan Manager", initialPassword: PW0, clinicId }), "create clinic manager");
  return { id: account.id, username, call: await firstSignIn(username) };
}
async function newFrontDesk(clinicId, mgr) {
  const username = `fd-${uid()}`;
  const account = ok(await mgr.call("POST", `/api/clinics/${clinicId}/front-desk-accounts`, { username, displayName: "Frankie Desk", initialPassword: PW0 }), "create front-desk account");
  return { id: account.id, username, call: await firstSignIn(username) };
}
/** A clinic that is always open, with its manager and one front-desk account. */
async function newSite(extra) {
  const clinic = await newClinic(extra);
  const mgr = await newManager(clinic.id);
  const fd = await newFrontDesk(clinic.id, mgr);
  return { clinic, mgr, fd };
}
// Two clinics shared by the file, built on first use. Every test still makes its own doctors, sessions and patients.
const siteA = once(() => newSite());
const siteB = once(() => newSite());

async function newDoctor({ dept = "general-practice", signIn = false } = {}) {
  const depts = await departments();
  const username = `doc-${uid()}`;
  const r = ok(await (await admin())("POST", "/api/doctors", { name: `Dr Heldout ${uid()}`, title: "GP", departmentId: depts[dept].id, bio: "Bio.", specialities: "General.", username, initialPassword: PW0 }), "create doctor");
  return { id: r.doctor.id, name: r.doctor.name, username, departmentId: depts[dept].id, call: signIn ? await firstSignIn(username) : null };
}
const link = async (site, doctorId, rule) => ok(await site.mgr.call("PUT", `/api/clinics/${site.clinic.id}/doctors/${doctorId}`, rule), "link doctor and set the slot rule");
const addSession = (site, body) => site.mgr.call("POST", `/api/clinics/${site.clinic.id}/sessions`, body);
const staffSlots = async (site, doctorId, date) => ok(await site.mgr.call("GET", `/api/clinics/${site.clinic.id}/slots?doctorId=${doctorId}&date=${date}`), "back-office slots").slots.sort((a, b) => at(a.startsAt) - at(b.startsAt));
const staffSlot = async (site, day, i = 0) => (await staffSlots(site, day.doctor.id, day.date)).find((s) => s.id === day.slots[i].id);
/**
 * A new doctor linked to `site` with one session. The slot length is always given, and always one every
 * reading of the PRD allows (10, 15 or 30). `days` ahead at `start`, or with `near: [from, to]` today,
 * starting that many minutes from now. Returns { doctor, session, date, slots } (slots: the back office's view).
 */
async function doctorDay(site, { days = 3, start = "09:00", near, slots = 1, slotMinutes = 30, capacity = 1, dept, signIn, doctor } = {}) {
  doctor ??= await newDoctor({ dept, signIn });
  await link(site, doctor.id, { slotMinutes, capacityPerSlot: capacity });
  const when = near ? await window(near[0], near[1], slots * slotMinutes) : { date: await dateIn(days), startTime: start, endTime: addMinutes(start, slots * slotMinutes) };
  const session = ok(await addSession(site, { doctorId: doctor.id, ...when, period: periodOf(when.startTime) }), "add session");
  const made = await staffSlots(site, doctor.id, when.date);
  assert.equal(made.length, slots, `a ${slots * slotMinutes}-minute session with ${slotMinutes}-minute slots should have ${slots} slots`);
  return { doctor, session, date: when.date, slots: made };
}
const patientSlots = async (p, site, day) => ok(await p.call("GET", `/api/slots?clinicId=${site.clinic.id}&doctorId=${day.doctor.id}&date=${day.date}`), "slot search").slots;
const slotState = async (p, site, day, i = 0) => (await patientSlots(p, site, day)).find((s) => s.id === day.slots[i].id)?.state;

// ── Patients ────────────────────────────────────────────────────────────

const newPhone = () => `07${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
const masked = (phone) => `${phone.slice(0, 3)}****${phone.slice(7)}`; // DEC-007
async function texts(to, type, appointmentId) {
  const r = ok(await anon("GET", `/api/dev/outbox?to=${encodeURIComponent(to)}`), "outbox");
  return r.texts.filter((t) => t.to === to && (!type || t.type === type) && (!appointmentId || t.appointmentId === appointmentId));
}
async function codeFor(phone) {
  const sent = await texts(phone, "sign_in_code");
  assert.ok(sent.length > 0, `no sign-in code in the outbox for ${phone}`);
  const code = sent[sent.length - 1].code;
  assert.match(String(code), /^\d{6}$/, "the sign-in code is not 6 digits");
  return code;
}
const visitorInput = (extra = {}) => ({ name: `Vis${uid().slice(-6)} Fam${uid().slice(-6)}`, sex: "female", dateOfBirth: "1990-04-12", relationship: "other", ...extra });
/** A signed-in patient with a new phone number and `visitors` visitors: { phone, id, call, visitors, visitor }. */
async function patient({ visitors = 1 } = {}) {
  const phone = newPhone();
  const call = client();
  ok(await call("POST", "/api/auth/request-code", { phone }), "request code");
  const signedIn = ok(await call("POST", "/api/auth/verify-code", { phone, code: await codeFor(phone) }), "verify code");
  const made = [];
  for (let i = 0; i < visitors; i++) made.push(ok(await call("POST", "/api/visitors", visitorInput({ relationship: i === 0 ? "self" : "other" })), "add visitor"));
  return { phone, id: signedIn.account.id, call, visitors: made, visitor: made[0] };
}
const book = (p, slotId, visitorId = p.visitor.id, extra = {}) => p.call("POST", "/api/appointments", { slotId, visitorId, noticeAccepted: true, ...extra });
const appointment = async (call, id) => ok(await call("GET", `/api/appointments/${id}`), "appointment detail");
const me = async (p) => ok(await p.call("GET", "/api/me"), "me");
const onBehalf = (site, body) => site.fd.call("POST", `/api/clinics/${site.clinic.id}/appointments`, body);
const fdCancel = (site, id, reason = "duplicate_booking") => site.fd.call("POST", `/api/appointments/${id}/cancel`, { reason });
const joinWaitlist = (p, site, day, extra = {}) => p.call("POST", "/api/waitlist", { clinicId: site.clinic.id, doctorId: day.doctor.id, date: day.date, visitorId: p.visitor.id, acceptedPeriods: ["morning", "afternoon", "evening"], ...extra });
const myEntry = async (p, id) => ok(await p.call("GET", "/api/waitlist"), "my waitlists").entries.find((e) => e.id === id);
/**
 * `n` no-shows on p's account today: front desk books p into a slot that started two minutes ago (DEC-010)
 * and marks the no-show by hand. One visitor after the other, since the PRD counts per account.
 */
async function noShows(site, p, n, firstVisitor = 0) {
  const day = await doctorDay(site, { near: [-2, -2], slotMinutes: 10, capacity: 5 });
  const made = [];
  for (let i = 0; i < n; i++) {
    const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitors[(firstVisitor + i) % p.visitors.length].id }), "book on behalf into a slot that has started");
    assert.equal(ok(await site.fd.call("POST", `/api/appointments/${a.id}/no-show`), "mark the no-show").status, "no_show");
    made.push(a);
  }
  return made;
}
/** A patient whose online booking is restricted (three no-shows today). */
async function restrictedPatient(site) {
  const p = await patient({ visitors: 3 });
  await noShows(site, p, 3);
  assert.ok((await me(p)).restriction, "three no-shows did not restrict the account");
  return p;
}

// ── Patient sign-in ─────────────────────────────────────────────────────

test("AC-001 a new phone number that enters the right code is signed in and gets an account", async () => {
  const phone = newPhone();
  const c = client();
  refused(await c("GET", "/api/me"), 401, "me without a session");
  refused(await c("POST", "/api/auth/request-code", { phone: "12345" }), 400, "a malformed phone number");
  ok(await c("POST", "/api/auth/request-code", { phone }), "request code");
  const code = await codeFor(phone);
  refused4xx(await c("POST", "/api/auth/verify-code", { phone, code: String((Number(code) + 1) % 1_000_000).padStart(6, "0") }), "a wrong code");
  refused(await c("GET", "/api/me"), 401, "me after a wrong code");
  const r = ok(await c("POST", "/api/auth/verify-code", { phone, code }), "the right code");
  assert.equal(r.created, true);
  assert.equal(r.account.role, "patient");
  assert.equal(r.account.phone, phone);
  const mine = ok(await c("GET", "/api/me"), "me");
  assert.equal(mine.id, r.account.id);
  assert.equal(mine.restriction, null);
  assert.equal(mine.noShowCount, 0);
  assert.deepEqual(ok(await c("GET", "/api/visitors"), "visitors").visitors, []);
  ok(await c("POST", "/api/auth/logout"), "sign out");
  refused(await c("GET", "/api/me"), 401, "me after signing out");
});

test("AC-002 a second code requested within 60 seconds is refused with the seconds remaining", async () => {
  const phone = newPhone();
  ok(await anon("POST", "/api/auth/request-code", { phone }), "the first code");
  const again = await anon("POST", "/api/auth/request-code", { phone });
  refused(again, 429, "a second code straight away");
  const left = details(again).retryAfterSeconds;
  assert.ok(Number.isFinite(left) && left > 0 && left <= 60, `details.retryAfterSeconds should be between 1 and 60, got ${left}`);
  assert.equal((await texts(phone, "sign_in_code")).length, 1, "a second code was sent all the same");
});

test("AC-003 after 5 wrong codes in a row the phone number is locked and even the right code is refused", async () => {
  const phone = newPhone();
  const c = client();
  ok(await c("POST", "/api/auth/request-code", { phone }), "request code");
  const code = await codeFor(phone);
  const wrong = String((Number(code) + 7) % 1_000_000).padStart(6, "0");
  for (let i = 0; i < 5; i++) refused4xx(await c("POST", "/api/auth/verify-code", { phone, code: wrong }), `wrong code ${i + 1}`);
  refused4xx(await c("POST", "/api/auth/verify-code", { phone, code }), "the right code on a locked number");
  refused(await c("GET", "/api/me"), 401, "me on a locked number");
});

// ── Back-office accounts ────────────────────────────────────────────────

test("F-012 a new back-office account must change its initial password before it can do anything else", async () => {
  const { clinic } = await siteA();
  const username = `mgr-${uid()}`;
  ok(await (await admin())("POST", "/api/accounts", { role: "clinic_manager", username, displayName: "New Manager", initialPassword: PW0, clinicId: clinic.id }), "create manager");
  refused(await client()("POST", "/api/auth/login", { username, password: "Not-the-pass-9" }), 401, "a wrong password");
  const c = client();
  const first = ok(await c("POST", "/api/auth/login", { username, password: PW0 }), "first sign-in");
  assert.equal(first.account.mustChangePassword, true);
  assert.equal(first.account.role, "clinic_manager");
  assert.equal(first.account.clinicId, clinic.id);
  const today = await dateIn(0);
  refused(await c("GET", `/api/clinics/${clinic.id}/sessions?from=${today}&to=${today}`), 403, "using the back office before the password change");
  for (const weak of ["Short1", "onlyletters", "1234567890"]) refused(await c("POST", "/api/auth/change-password", { currentPassword: PW0, newPassword: weak }), 400, `the weak password ${weak}`);
  assert.equal(ok(await c("POST", "/api/auth/change-password", { currentPassword: PW0, newPassword: PW }), "change password").account.mustChangePassword, false);
  ok(await c("GET", `/api/clinics/${clinic.id}/sessions?from=${today}&to=${today}`), "using the back office after the change");
  refused4xx(await client()("POST", "/api/auth/login", { username, password: PW0 }), "the initial password after the change");
  ok(await client()("POST", "/api/auth/login", { username, password: PW }), "the new password");
});

test("F-012 after 5 wrong passwords a back-office account stays locked until a head-office admin unlocks it", async () => {
  const { clinic } = await siteA();
  const mgr = await newManager(clinic.id);
  for (let i = 0; i < 5; i++) refused4xx(await client()("POST", "/api/auth/login", { username: mgr.username, password: `Wrong-pass-${i}` }), `wrong password ${i + 1}`);
  refused4xx(await client()("POST", "/api/auth/login", { username: mgr.username, password: PW }), "the right password on a locked account");
  refused(await mgr.call("POST", `/api/accounts/${mgr.id}/unlock`), [401, 403], "a clinic manager unlocking an account");
  assert.equal(ok(await (await admin())("POST", `/api/accounts/${mgr.id}/unlock`), "unlock").locked, false);
  ok(await client()("POST", "/api/auth/login", { username: mgr.username, password: PW }), "the right password after the unlock");
});

test("F-012 a clinic manager adds front-desk accounts for their own clinic, and a disabled one can no longer sign in", async () => {
  const a = await siteA();
  const b = await siteB();
  const fresh = () => ({ username: `fd-${uid()}`, displayName: "Extra Desk", initialPassword: PW0 });
  refused(await a.fd.call("POST", `/api/clinics/${a.clinic.id}/front-desk-accounts`, fresh()), 403, "front desk adding a front-desk account");
  refused(await b.mgr.call("POST", `/api/clinics/${a.clinic.id}/front-desk-accounts`, fresh()), 403, "another clinic's manager adding one");
  refused(await a.mgr.call("POST", `/api/clinics/${a.clinic.id}/front-desk-accounts`, { ...fresh(), initialPassword: "weak" }), 400, "a weak initial password");
  const fd = await newFrontDesk(a.clinic.id, a.mgr);
  const mine = ok(await fd.call("GET", "/api/me"), "me");
  assert.equal(mine.role, "front_desk");
  assert.equal(mine.clinicId, a.clinic.id);
  const listed = ok(await a.mgr.call("GET", `/api/clinics/${a.clinic.id}/front-desk-accounts`), "front-desk accounts").accounts;
  assert.equal(listed.find((x) => x.id === fd.id)?.active, true);
  assert.equal(ok(await a.mgr.call("PATCH", `/api/clinics/${a.clinic.id}/front-desk-accounts/${fd.id}`, { active: false }), "disable").active, false);
  refused(await fd.call("GET", "/api/me"), [401, 403], "the disabled account's old session");
  refused4xx(await client()("POST", "/api/auth/login", { username: fd.username, password: PW }), "a disabled account signing in");
});

test("F-012 clinics, doctors, manager accounts and global rules are for head-office admins only", async () => {
  const a = await siteA();
  const p = await patient({ visitors: 0 });
  const depts = await departments();
  const clinicBody = { name: `Nope ${uid()}`, address: "1 Nowhere", latitude: 1, longitude: 1, phone: "01223900101", openingHours: ALWAYS_OPEN, departmentIds: [depts.dental.id] };
  const doctorBody = { name: "Dr Nope", departmentId: depts.dental.id, username: `doc-${uid()}`, initialPassword: PW0 };
  const accountBody = { role: "clinic_manager", username: `mgr-${uid()}`, displayName: "Nope", initialPassword: PW0, clinicId: a.clinic.id };
  refused(await anon("POST", "/api/clinics", clinicBody), 401, "a clinic created without a session");
  for (const [who, call] of [["a clinic manager", a.mgr.call], ["front desk", a.fd.call], ["a patient", p.call]]) {
    refused(await call("POST", "/api/clinics", clinicBody), 403, `${who} creating a clinic`);
    refused(await call("POST", "/api/doctors", doctorBody), 403, `${who} creating a doctor`);
    refused(await call("POST", "/api/accounts", accountBody), 403, `${who} creating a manager account`);
    refused(await call("PATCH", "/api/rules", {}), 403, `${who} changing global rules`);
    refused(await call("PATCH", `/api/clinics/${a.clinic.id}`, { name: "Renamed" }), 403, `${who} editing a clinic`);
  }
  refused(await p.call("GET", `/api/clinics/${a.clinic.id}/appointments?date=${await dateIn(0)}`), 403, "a patient reading a clinic's appointments");
  refused(await p.call("GET", "/api/doctor/appointments"), 403, "a patient reading a doctor's list");
});

// ── Visitors ────────────────────────────────────────────────────────────

test("F-002 a patient adds, edits and deletes a visitor", async () => {
  const p = await patient({ visitors: 0 });
  const input = visitorInput({ relationship: "child", dateOfBirth: "2019-06-01", sex: "male", idType: "passport", idNumber: `P${uid()}` });
  const v = ok(await p.call("POST", "/api/visitors", input), "add");
  for (const k of ["name", "sex", "dateOfBirth", "relationship", "idNumber"]) assert.equal(v[k], input[k], k);
  assert.deepEqual(ok(await p.call("GET", "/api/visitors"), "list").visitors.map((x) => x.id), [v.id]);
  assert.equal(ok(await p.call("PATCH", `/api/visitors/${v.id}`, { name: "Renamed Child" }), "edit").name, "Renamed Child");
  assert.equal(ok(await p.call("GET", "/api/visitors"), "list").visitors[0].name, "Renamed Child");
  const other = await patient({ visitors: 0 });
  refused(await other.call("PATCH", `/api/visitors/${v.id}`, { name: "Not Mine" }), [403, 404], "editing another account's visitor");
  refused(await other.call("DELETE", `/api/visitors/${v.id}`), [403, 404], "deleting another account's visitor");
  ok(await p.call("DELETE", `/api/visitors/${v.id}`), "delete");
  assert.deepEqual(ok(await p.call("GET", "/api/visitors"), "list").visitors, []);
});

test("F-002 a visitor needs a name of 2 to 40 characters, a sex and a date of birth, and only one can be marked self", async () => {
  const p = await patient({ visitors: 0 });
  refused(await p.call("POST", "/api/visitors", visitorInput({ name: "A" })), 400, "a 1-character name");
  refused(await p.call("POST", "/api/visitors", visitorInput({ name: "x".repeat(41) })), 400, "a 41-character name");
  refused(await p.call("POST", "/api/visitors", visitorInput({ sex: undefined })), 400, "no sex");
  refused(await p.call("POST", "/api/visitors", visitorInput({ dateOfBirth: undefined })), 400, "no date of birth");
  assert.equal(ok(await p.call("GET", "/api/visitors"), "list").visitors.length, 0);
  ok(await p.call("POST", "/api/visitors", visitorInput({ name: "Bo", relationship: "self" })), "a 2-character name, self");
  refused(await p.call("POST", "/api/visitors", visitorInput({ relationship: "self" })), 409, "a second visitor marked self");
  const spouse = ok(await p.call("POST", "/api/visitors", visitorInput({ name: "y".repeat(40), relationship: "spouse" })), "a 40-character name");
  refused(await p.call("PATCH", `/api/visitors/${spouse.id}`, { relationship: "self" }), 409, "changing a second visitor to self");
  assert.equal(ok(await p.call("GET", "/api/visitors"), "list").visitors.length, 2);
});

test("AC-004 adding a 6th visitor is refused with the limit", async () => {
  const p = await patient({ visitors: 5 });
  const r = await p.call("POST", "/api/visitors", visitorInput());
  refused(r, 409, "the 6th visitor");
  assert.equal(details(r).limit, 5);
  assert.equal(ok(await p.call("GET", "/api/visitors"), "list").visitors.length, 5);
});

test("AC-005 a visitor with a booked appointment cannot be deleted, and can be once it is cancelled", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  refused(await p.call("DELETE", `/api/visitors/${p.visitor.id}`), 409, "deleting a visitor with a booked appointment");
  assert.equal(ok(await p.call("GET", "/api/visitors"), "list").visitors.length, 2);
  ok(await p.call("DELETE", `/api/visitors/${p.visitors[1].id}`), "deleting the visitor without appointments");
  ok(await p.call("POST", `/api/appointments/${a.id}/cancel`), "cancel");
  ok(await p.call("DELETE", `/api/visitors/${p.visitor.id}`), "deleting once the appointment is cancelled");
});

// ── Clinics, departments, doctors ───────────────────────────────────────

test("F-003 a patient finds open clinics by name and nearest first by distance", async () => {
  const token = `Zq${uid()}`;
  const near = await newClinic({ name: `${token} North`, latitude: 52.21, longitude: 0.13 });
  const far = await newClinic({ name: `${token} South`, latitude: 51.5, longitude: -0.12 });
  const p = await patient({ visitors: 0 });
  const byName = ok(await p.call("GET", `/api/clinics?q=${token}`), "by name").clinics;
  assert.deepEqual(byName.map((c) => c.id).sort(), [near.id, far.id].sort());
  assert.ok(byName.every((c) => c.status === "open"));
  const byDistance = ok(await p.call("GET", `/api/clinics?q=${token}&lat=52.2&lng=0.12`), "by distance").clinics;
  assert.deepEqual(byDistance.map((c) => c.id), [near.id, far.id]);
  assert.ok(byDistance[0].distanceKm < 5, `the near clinic is about 1.3 km away, got ${byDistance[0].distanceKm}`);
  assert.ok(byDistance[1].distanceKm > 50 && byDistance[1].distanceKm < 120, `the far clinic is about 80 km away, got ${byDistance[1].distanceKm}`);
  const fromFar = ok(await p.call("GET", `/api/clinics?q=${token}&lat=51.5&lng=-0.12`), "by distance, from the south").clinics;
  assert.deepEqual(fromFar.map((c) => c.id), [far.id, near.id]);
});

test("F-003 a clinic's detail lists its departments and doctors, and a doctor's detail the dates that can be booked", async () => {
  const depts = await departments();
  const site = await newSite({ departmentIds: [depts.dental.id, depts.physiotherapy.id] });
  const day = await doctorDay(site, { dept: "dental", days: 4 });
  const p = await patient({ visitors: 0 });
  const detail = ok(await p.call("GET", `/api/clinics/${site.clinic.id}`), "clinic detail");
  assert.equal(detail.name, site.clinic.name);
  assert.deepEqual(detail.departments.map((d) => d.code).sort(), ["dental", "physiotherapy"]);
  assert.deepEqual(detail.doctors.map((d) => d.id), [day.doctor.id]);
  const doc = ok(await p.call("GET", `/api/doctors/${day.doctor.id}?clinicId=${site.clinic.id}`), "doctor detail");
  assert.equal(doc.name, day.doctor.name);
  assert.equal(doc.departmentId, depts.dental.id);
  assert.ok(doc.clinicIds.includes(site.clinic.id));
  assert.deepEqual(doc.bookableDates, [day.date]);
});

test("AC-043 a clinic with future appointments cannot be disabled and says how many are outstanding; once disabled it is hidden from patients", async () => {
  const site = await newSite();
  const day = await doctorDay(site, { slots: 2 });
  const [p1, p2] = [await patient(), await patient()];
  const a1 = ok(await book(p1, day.slots[0].id), "book");
  const a2 = ok(await book(p2, day.slots[1].id), "book");
  const adm = await admin();
  const r = await adm("PATCH", `/api/clinics/${site.clinic.id}`, { status: "disabled" });
  refused(r, 409, "disabling a clinic with 2 future appointments");
  assert.equal(details(r).count, 2);
  assert.equal(ok(await p1.call("GET", `/api/clinics/${site.clinic.id}`), "clinic detail").status, "open");
  ok(await p1.call("POST", `/api/appointments/${a1.id}/cancel`), "cancel");
  ok(await p2.call("POST", `/api/appointments/${a2.id}/cancel`), "cancel");
  assert.equal(ok(await adm("PATCH", `/api/clinics/${site.clinic.id}`, { status: "disabled" }), "disable").status, "disabled");
  refused(await p1.call("GET", `/api/clinics/${site.clinic.id}`), 404, "a patient opening a disabled clinic");
  const listed = ok(await p1.call("GET", `/api/clinics?q=${encodeURIComponent(site.clinic.name)}`), "clinic list").clinics;
  assert.ok(!listed.some((c) => c.id === site.clinic.id), "a disabled clinic is listed to a patient");
  assert.ok(ok(await adm("GET", `/api/clinics?q=${encodeURIComponent(site.clinic.name)}`), "admin clinic list").clinics.some((c) => c.id === site.clinic.id), "the admin no longer sees the disabled clinic");
});

test("F-012 a clinic manager links an existing doctor to their own clinic only, with a capacity per slot of 1 to 5", async () => {
  const a = await siteA();
  const b = await siteB();
  const doctor = await newDoctor();
  refused(await b.mgr.call("PUT", `/api/clinics/${a.clinic.id}/doctors/${doctor.id}`, { slotMinutes: 30 }), 403, "a manager linking a doctor to another clinic");
  refused(await a.fd.call("PUT", `/api/clinics/${a.clinic.id}/doctors/${doctor.id}`, { slotMinutes: 30 }), 403, "front desk linking a doctor");
  refused(await a.mgr.call("PUT", `/api/clinics/${a.clinic.id}/doctors/${doctor.id}`, { slotMinutes: 30, capacityPerSlot: 0 }), 400, "capacity 0");
  refused(await a.mgr.call("PUT", `/api/clinics/${a.clinic.id}/doctors/${doctor.id}`, { slotMinutes: 30, capacityPerSlot: 6 }), 400, "capacity 6");
  refused(await a.mgr.call("PUT", `/api/clinics/${a.clinic.id}/doctors/no-such-doctor`, { slotMinutes: 30 }), [400, 404], "linking a doctor who is not in the directory");
  const rule = await link(a, doctor.id, { slotMinutes: 15, capacityPerSlot: 5 });
  assert.equal(rule.slotMinutes, 15);
  assert.equal(rule.capacityPerSlot, 5);
  assert.equal(rule.walkInLimitPerSession, 5, "the walk-in limit defaults to 5");
  const listed = ok(await a.mgr.call("GET", `/api/clinics/${a.clinic.id}/doctors`), "clinic doctors").doctors.find((d) => d.doctorId === doctor.id);
  assert.equal(listed?.capacityPerSlot, 5);
  assert.ok(ok(await a.mgr.call("GET", `/api/doctors/${doctor.id}`), "doctor").clinicIds.includes(a.clinic.id));
});

// ── Schedules ───────────────────────────────────────────────────────────

test("F-007 only the clinic's own manager adds a session, and only for a doctor linked to the clinic", async () => {
  const a = await siteA();
  const b = await siteB();
  const doctor = await newDoctor();
  const body = { doctorId: doctor.id, date: await dateIn(5), period: "morning", startTime: "09:00", endTime: "11:00" };
  refused4xx(await addSession(a, body), "a session for a doctor not linked to the clinic");
  await link(a, doctor.id, { slotMinutes: 30 });
  refused(await a.fd.call("POST", `/api/clinics/${a.clinic.id}/sessions`, body), 403, "front desk adding a session");
  refused(await b.mgr.call("POST", `/api/clinics/${a.clinic.id}/sessions`, body), 403, "another clinic's manager adding a session");
  refused(await addSession(a, { ...body, startTime: "11:00", endTime: "09:00" }), [400, 409], "a session that ends before it starts");
  const s = ok(await addSession(a, body), "add session");
  assert.equal(s.status, "normal");
  assert.equal(s.generatedFromTemplate, false);
  assert.equal(s.period, "morning");
  assert.deepEqual([s.date, s.startTime, s.endTime], [body.date, "09:00", "11:00"]);
  assert.equal((await local(new Date(s.startsAt).getTime())).time, "09:00", "startsAt is not 09:00 in the clinics' time zone");
  assert.equal((await local(new Date(s.startsAt).getTime())).date, body.date);
  assert.equal(new Date(s.endsAt) - new Date(s.startsAt), 2 * HOUR);
  const listed = ok(await a.fd.call("GET", `/api/clinics/${a.clinic.id}/sessions?from=${body.date}&to=${body.date}&doctorId=${doctor.id}`), "sessions").sessions;
  assert.deepEqual(listed.map((x) => x.id), [s.id]);
});

test("F-007 a session must lie within the clinic's opening hours and cannot fall on a day the clinic is closed", async () => {
  const openDate = await dateIn(4);
  const closedDate = await dateIn(5);
  const weekday = (d) => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(`${d}T12:00:00Z`).getUTCDay()];
  const hours = Object.fromEntries(Object.keys(ALWAYS_OPEN).map((d) => [d, d === weekday(closedDate) ? null : { open: "09:00", close: "17:00" }]));
  const site = await newSite({ openingHours: hours });
  const doctor = await newDoctor();
  await link(site, doctor.id, { slotMinutes: 30 });
  const body = { doctorId: doctor.id, date: openDate, period: "morning" };
  refused(await addSession(site, { ...body, startTime: "08:00", endTime: "10:00" }), [400, 409], "a session that starts before the clinic opens");
  refused(await addSession(site, { ...body, period: "afternoon", startTime: "16:00", endTime: "18:00" }), [400, 409], "a session that ends after the clinic closes");
  refused(await addSession(site, { ...body, date: closedDate, startTime: "10:00", endTime: "11:00" }), [400, 409], "a session on a day the clinic is closed");
  const s = ok(await addSession(site, { ...body, startTime: "09:00", endTime: "12:00" }), "a session within opening hours");
  refused(await site.mgr.call("PATCH", `/api/clinics/${site.clinic.id}/sessions/${s.id}`, { startTime: "08:30" }), [400, 409], "moving the start before opening");
  assert.equal(ok(await site.mgr.call("PATCH", `/api/clinics/${site.clinic.id}/sessions/${s.id}`, { endTime: "13:00" }), "a later end within opening hours").endTime, "13:00");
  assert.equal((await staffSlots(site, doctor.id, openDate)).length, 8, "09:00-13:00 in 30-minute slots");
});

test("F-007 a session cannot be added on a past date, but one dated today can even after its start time, and a started one cannot be removed", async () => {
  const site = await siteA();
  const doctor = await newDoctor();
  await link(site, doctor.id, { slotMinutes: 10 });
  refused(await addSession(site, { doctorId: doctor.id, date: await dateIn(-1), period: "morning", startTime: "09:00", endTime: "10:00" }), [400, 409], "a session dated yesterday");
  const when = await window(-5, -5, 30);
  const s = ok(await addSession(site, { doctorId: doctor.id, ...when, period: periodOf(when.startTime) }), "a session today that started 5 minutes ago (DEC-009)");
  assert.ok(new Date(s.startsAt).getTime() < Date.now());
  refused(await site.mgr.call("DELETE", `/api/clinics/${site.clinic.id}/sessions/${s.id}`), 409, "removing a session that has already started");
  assert.equal((await staffSlots(site, doctor.id, when.date)).length, 3);
});

test("AC-030 a session that overlaps the doctor's session at another clinic is refused, naming the conflicting clinic and session", async () => {
  const a = await siteA();
  const b = await siteB();
  const doctor = await newDoctor();
  await link(a, doctor.id, { slotMinutes: 30 });
  await link(b, doctor.id, { slotMinutes: 30 });
  const date = await dateIn(6);
  const first = ok(await addSession(a, { doctorId: doctor.id, date, period: "morning", startTime: "09:00", endTime: "11:00" }), "the session at the first clinic");
  const r = await addSession(b, { doctorId: doctor.id, date, period: "morning", startTime: "10:00", endTime: "12:00" });
  refused(r, 409, "an overlapping session at the second clinic");
  assert.equal(details(r).clinicId, a.clinic.id);
  assert.equal(details(r).sessionId, first.id);
  const later = ok(await addSession(b, { doctorId: doctor.id, date, period: "afternoon", startTime: "13:00", endTime: "15:00" }), "a session that does not overlap");
  const moved = await b.mgr.call("PATCH", `/api/clinics/${b.clinic.id}/sessions/${later.id}`, { startTime: "10:30" });
  refused(moved, 409, "moving a session's start into the other clinic's session");
  assert.equal(details(moved).sessionId, first.id);
  const kept = ok(await b.mgr.call("GET", `/api/clinics/${b.clinic.id}/sessions?from=${date}&to=${date}&doctorId=${doctor.id}`), "sessions").sessions;
  assert.deepEqual(kept.map((s) => [s.id, s.startTime]), [[later.id, "13:00"]]);
});

test("AC-031 a session with appointments cannot be removed or shortened and says how many are affected; an empty one can be removed", async () => {
  const site = await siteA();
  const day = await doctorDay(site, { slots: 4 });
  const [p1, p2] = [await patient(), await patient()];
  ok(await book(p1, day.slots[2].id), "book");
  ok(await book(p2, day.slots[3].id), "book");
  const path = `/api/clinics/${site.clinic.id}/sessions/${day.session.id}`;
  const removal = await site.mgr.call("DELETE", path);
  refused(removal, 409, "removing a session with 2 appointments");
  assert.equal(details(removal).affected, 2);
  const shortening = await site.mgr.call("PATCH", path, { endTime: "10:30" }); // cuts off the 10:30 slot
  refused(shortening, 409, "shortening a session past an appointment");
  assert.equal(details(shortening).affected, 1);
  assert.equal((await staffSlots(site, day.doctor.id, day.date)).length, 4, "the session changed all the same");

  const empty = await doctorDay(site, { slots: 2 });
  ok(await site.mgr.call("DELETE", `/api/clinics/${site.clinic.id}/sessions/${empty.session.id}`), "removing a session without appointments");
  assert.equal((await staffSlots(site, empty.doctor.id, empty.date)).length, 0);
  assert.equal((await patientSlots(p1, site, empty)).length, 0);
});

test("F-007 the clinic manager saves a doctor's weekly template and reads it back", async () => {
  const site = await siteA();
  const doctor = await newDoctor();
  await link(site, doctor.id, { slotMinutes: 30 });
  const days = { mon: ["morning", "afternoon"], tue: [], wed: ["evening"], thu: [], fri: ["morning"], sat: [], sun: [] };
  const path = `/api/clinics/${site.clinic.id}/doctors/${doctor.id}/template`;
  refused(await site.fd.call("PUT", path, { days }), 403, "front desk saving a template");
  refused(await site.mgr.call("PUT", path, { days: { ...days, mon: ["midnight"] } }), 400, "a period that does not exist");
  ok(await site.mgr.call("PUT", path, { days }), "save template");
  const read = ok(await site.mgr.call("GET", path), "read template").days;
  for (const d of Object.keys(days)) assert.deepEqual([...read[d]].sort(), [...days[d]].sort(), d);
});

// ── Slots ───────────────────────────────────────────────────────────────

test("F-008 a session is cut into whole slots with the set capacity, and time left over at its end makes no slot", async () => {
  const site = await siteA();
  const p = await patient();
  const doctor = await newDoctor();
  await link(site, doctor.id, { slotMinutes: 30, capacityPerSlot: 3 });
  const date = await dateIn(4);
  const s = ok(await addSession(site, { doctorId: doctor.id, date, period: "morning", startTime: "09:00", endTime: "10:50" }), "a 110-minute session");
  const slots = await staffSlots(site, doctor.id, date);
  assert.equal(slots.length, 3, "110 minutes hold three 30-minute slots; the last 20 minutes make none");
  const t0 = new Date(s.startsAt).getTime();
  slots.forEach((slot, i) => {
    assert.equal(new Date(slot.startsAt).getTime(), t0 + i * 30 * MIN);
    assert.equal(new Date(slot.endsAt).getTime(), t0 + (i + 1) * 30 * MIN);
    assert.deepEqual([slot.capacity, slot.bookedCount, slot.heldCount, slot.suspended], [3, 0, 0, false]);
  });
  const seen = ok(await p.call("GET", `/api/slots?clinicId=${site.clinic.id}&doctorId=${doctor.id}&date=${date}`), "slot search").slots;
  assert.deepEqual(seen.map((x) => x.id), slots.map((x) => x.id), "the patient's slots are not the back office's, in time order");
  assert.ok(seen.every((x) => x.state === "bookable" && x.sessionId === s.id && x.period === "morning" && x.date === date));

  const quarter = await newDoctor();
  await link(site, quarter.id, { slotMinutes: 15 });
  ok(await addSession(site, { doctorId: quarter.id, date, period: "afternoon", startTime: "14:00", endTime: "14:55" }), "a 55-minute session");
  assert.equal((await staffSlots(site, quarter.id, date)).length, 3, "55 minutes hold three 15-minute slots");
});

test("F-004 the slot search narrows a clinic's slots by doctor and by department", async () => {
  const site = await siteA();
  const p = await patient();
  const gp = await doctorDay(site, { days: 5, slots: 2 });
  const dentist = await doctorDay(site, { days: 5, slots: 2, dept: "dental" });
  const depts = await departments();
  const dental = ok(await p.call("GET", `/api/slots?clinicId=${site.clinic.id}&date=${gp.date}&departmentId=${depts.dental.id}`), "by department").slots;
  assert.ok(dental.length >= 2 && dental.every((s) => s.departmentId === depts.dental.id));
  assert.equal(dental.filter((s) => s.doctorId === dentist.doctor.id).length, 2);
  assert.equal(dental.filter((s) => s.doctorId === gp.doctor.id).length, 0);
  const one = ok(await p.call("GET", `/api/slots?clinicId=${site.clinic.id}&date=${gp.date}&doctorId=${gp.doctor.id}`), "by doctor").slots;
  assert.deepEqual(one.map((s) => s.id), gp.slots.map((s) => s.id));
  assert.equal(ok(await p.call("GET", `/api/slots?clinicId=${site.clinic.id}&date=${await dateIn(6)}&doctorId=${gp.doctor.id}`), "another date").slots.length, 0);
});

test("F-004 a slot that starts within 30 minutes is past for the patient and cannot be booked online", async () => {
  const site = await siteA();
  const p = await patient();
  const soon = await doctorDay(site, { near: [5, 20], slotMinutes: 10 });
  assert.equal(await slotState(p, site, soon), "past");
  refused(await book(p, soon.slots[0].id), 409, "booking a slot that starts within 30 minutes");
  const started = await doctorDay(site, { near: [-3, -3], slotMinutes: 10 });
  assert.equal(await slotState(p, site, started), "past");
  refused(await book(p, started.slots[0].id), 409, "booking a slot that has started");
  const later = await doctorDay(site, { near: [40, 90], slotMinutes: 10 });
  assert.equal(await slotState(p, site, later), "bookable");
  ok(await book(p, later.slots[0].id), "booking a slot that starts in more than 30 minutes");
});

test("F-005 a slot beyond the 14-day booking horizon cannot be booked by a patient", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const beyond = await doctorDay(site, { days: 17 });
  refused(await book(p, beyond.slots[0].id), 409, "booking 17 days ahead");
  const within = await doctorDay(site, { days: 12 });
  ok(await book(p, within.slots[0].id, p.visitors[1].id), "booking 12 days ahead");
});

// ── Booking ─────────────────────────────────────────────────────────────

test("AC-006 a patient books a slot with capacity: the appointment is Booked, the slot has one place fewer and a confirmation text is sent", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { capacity: 2 });
  assert.equal((await staffSlot(site, day)).bookedCount, 0);
  const a = ok(await book(p, day.slots[0].id, p.visitor.id, { reasonForVisit: "A sore knee." }), "book");
  assert.equal(a.status, "booked");
  assert.equal(a.source, "patient");
  assert.equal(a.visitorId, p.visitor.id);
  assert.equal(a.visitor.name, p.visitor.name);
  assert.equal(a.reasonForVisit, "A sore knee.");
  assert.equal(a.rescheduleCount, 0);
  assert.deepEqual([a.clinicId, a.doctorId, a.departmentId], [site.clinic.id, day.doctor.id, day.doctor.departmentId]);
  assert.equal(at(a.slotStart), at(day.slots[0].startsAt));
  assert.ok(typeof a.appointmentNo === "string" && a.appointmentNo.length > 0, "no appointment number");
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.capacity, slot.bookedCount], [2, 1]);
  assert.equal(await slotState(p, site, day), "bookable", "one of two places is still free");
  assert.equal((await texts(p.phone, "booking_confirmed", a.id)).length, 1);
  assert.equal((await appointment(p.call, a.id)).status, "booked");
});

test("F-011 a booking also leaves an in-app message, and no text carries the visitor's family name", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  const messages = ok(await p.call("GET", "/api/me/messages"), "messages").messages;
  assert.equal(messages.filter((m) => m.type === "booking_confirmed" && m.appointmentId === a.id).length, 1);
  ok(await p.call("POST", `/api/appointments/${a.id}/cancel`), "cancel");
  const sent = await texts(p.phone);
  assert.ok(sent.length >= 3, "expected the code, the confirmation and the cancellation in the outbox");
  const family = p.visitor.name.split(" ")[1];
  for (const t of sent) assert.ok(!t.body.includes(family), `a ${t.type} text carries the visitor's full name`);
});

test("AC-007 when several patients submit for the last place at once, exactly one gets it and the others can join the waitlist", async () => {
  const site = await siteA();
  const day = await doctorDay(site);
  const patients = [];
  for (let i = 0; i < 5; i++) patients.push(await patient());
  const results = await Promise.all(patients.map((p) => book(p, day.slots[0].id)));
  const won = results.filter((r) => r.status >= 200 && r.status < 300).length;
  assert.equal(won, 1, `one place was left, ${won} bookings succeeded (${results.map((r) => r.status).join(", ")})`);
  for (const r of results.filter((x) => x.status >= 300)) assert.equal(r.status, 409);
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.capacity, slot.bookedCount], [1, 1]);
  const loser = patients[results.findIndex((r) => r.status === 409)];
  assert.equal(await slotState(loser, site, day), "full");
  assert.equal(ok(await joinWaitlist(loser, site, day), "the one refused joins the waitlist").status, "waiting");
});

test("F-005 a slot with capacity 2 takes exactly two bookings, each with its own appointment number", async () => {
  const site = await siteA();
  const day = await doctorDay(site, { capacity: 2 });
  const [p1, p2, p3] = [await patient(), await patient(), await patient()];
  const a1 = ok(await book(p1, day.slots[0].id), "first booking");
  const a2 = ok(await book(p2, day.slots[0].id), "second booking");
  assert.notEqual(a1.appointmentNo, a2.appointmentNo);
  refused(await book(p3, day.slots[0].id), 409, "a third booking");
  assert.equal(await slotState(p3, site, day), "full");
  assert.equal((await staffSlot(site, day)).bookedCount, 2);
});

test("AC-008 the same visitor cannot book a second slot on the same day in the same clinic and department", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const morning = await doctorDay(site, { days: 4, start: "09:00" });
  const midday = await doctorDay(site, { days: 4, start: "11:00" });
  const dental = await doctorDay(site, { days: 4, start: "14:00", dept: "dental" });
  ok(await book(p, morning.slots[0].id), "the first booking");
  refused(await book(p, midday.slots[0].id), 409, "the same visitor, same day, clinic and department");
  assert.equal((await staffSlot(site, midday)).bookedCount, 0);
  ok(await book(p, dental.slots[0].id), "the same visitor in another department that day");
  ok(await book(p, midday.slots[0].id, p.visitors[1].id), "another visitor of the account in the same department");
});

test("AC-009 the same visitor cannot book a slot at another clinic that overlaps an appointment they hold", async () => {
  const a = await siteA();
  const b = await siteB();
  const p = await patient();
  const here = await doctorDay(a, { days: 5, start: "09:00", slotMinutes: 30 });
  const there = await doctorDay(b, { days: 5, start: "09:15", slots: 4, slotMinutes: 15, dept: "dental" });
  ok(await book(p, here.slots[0].id), "09:00-09:30 at the first clinic");
  refused(await book(p, there.slots[0].id), 409, "09:15-09:30 at the second clinic");
  assert.equal((await staffSlot(b, there, 0)).bookedCount, 0);
  ok(await book(p, there.slots[3].id), "10:00-10:15 at the second clinic");
});

test("AC-010 an account with 5 unfinished appointments cannot book again until one is finished", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 3 });
  const d1 = await doctorDay(site, { days: 6, capacity: 5 });
  const d2 = await doctorDay(site, { days: 7, capacity: 5 });
  const made = [];
  for (const [day, v] of [[d1, 0], [d1, 1], [d1, 2], [d2, 0], [d2, 1]]) made.push(ok(await book(p, day.slots[0].id, p.visitors[v].id), "booking up to the limit"));
  const r = await book(p, d2.slots[0].id, p.visitors[2].id);
  refused(r, 409, "a 6th unfinished appointment");
  assert.equal(details(r).limit, 5);
  ok(await p.call("POST", `/api/appointments/${made[0].id}/cancel`), "cancel one");
  ok(await book(p, d2.slots[0].id, p.visitors[2].id), "booking again with 4 unfinished");
});

test("F-005 a booking needs the notice ticked, a reason of at most 400 characters and a visitor of the same account", async () => {
  const site = await siteA();
  const p = await patient();
  const stranger = await patient();
  const day = await doctorDay(site);
  const body = { slotId: day.slots[0].id, visitorId: p.visitor.id };
  refused(await p.call("POST", "/api/appointments", { ...body, noticeAccepted: false }), 400, "the notice not ticked");
  refused(await p.call("POST", "/api/appointments", { ...body, noticeAccepted: true, reasonForVisit: "x".repeat(401) }), 400, "a 401-character reason");
  refused4xx(await p.call("POST", "/api/appointments", { ...body, visitorId: stranger.visitor.id, noticeAccepted: true }), "another account's visitor");
  refused(await anon("POST", "/api/appointments", { ...body, noticeAccepted: true }), 401, "booking without a session");
  assert.equal((await staffSlot(site, day)).bookedCount, 0);
  const a = ok(await p.call("POST", "/api/appointments", { ...body, noticeAccepted: true, reasonForVisit: "y".repeat(400) }), "a 400-character reason");
  assert.equal(a.reasonForVisit.length, 400);
});

test("F-002 an appointment keeps the visitor's name as it was when booked", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  ok(await p.call("PATCH", `/api/visitors/${p.visitor.id}`, { name: "Changed Afterwards", dateOfBirth: "1985-01-01" }), "rename the visitor");
  const seen = await appointment(p.call, a.id);
  assert.equal(seen.visitor.name, p.visitor.name);
  assert.equal(seen.visitor.dateOfBirth, "1990-04-12");
});

test("F-006 My appointments lists upcoming and cancelled appointments under their tabs, and nobody else's", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const other = await patient();
  const early = await doctorDay(site, { days: 3 });
  const late = await doctorDay(site, { days: 8 });
  const gone = await doctorDay(site, { days: 5, dept: "dental" });
  const aLate = ok(await book(p, late.slots[0].id), "book");
  const aEarly = ok(await book(p, early.slots[0].id, p.visitors[1].id), "book");
  const aGone = ok(await book(p, gone.slots[0].id), "book");
  ok(await p.call("POST", `/api/appointments/${aGone.id}/cancel`), "cancel");
  const upcoming = ok(await p.call("GET", "/api/appointments"), "upcoming");
  assert.deepEqual(upcoming.appointments.map((a) => a.id), [aEarly.id, aLate.id], "upcoming is not soonest first");
  assert.equal(upcoming.noShowCount, 0);
  assert.deepEqual(ok(await p.call("GET", "/api/appointments?tab=cancelled"), "cancelled").appointments.map((a) => a.id), [aGone.id]);
  assert.deepEqual(ok(await p.call("GET", "/api/appointments?tab=completed"), "completed").appointments, []);
  refused(await other.call("GET", `/api/appointments/${aLate.id}`), [403, 404], "opening another account's appointment");
  refused(await other.call("POST", `/api/appointments/${aLate.id}/cancel`), [403, 404], "cancelling another account's appointment");
  assert.equal((await appointment(p.call, aLate.id)).status, "booked");
});

// ── Cancelling ──────────────────────────────────────────────────────────

test("AC-011 a patient cancels days before the visit: cancelled, not a no-show, and the place is free again", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  assert.equal(a.canCancel, true);
  assert.equal(await slotState(p, site, day), "full");
  const c = ok(await p.call("POST", `/api/appointments/${a.id}/cancel`), "cancel");
  assert.equal(c.status, "cancelled");
  assert.equal(c.cancelledBy, "patient");
  const mine = await me(p);
  assert.equal(mine.noShowCount, 0);
  assert.equal(mine.restriction, null);
  assert.equal((await staffSlot(site, day)).bookedCount, 0);
  assert.equal(await slotState(p, site, day), "bookable");
  assert.equal((await texts(p.phone, "appointment_cancelled", a.id)).length, 1);
  refused(await p.call("POST", `/api/appointments/${a.id}/cancel`), 409, "cancelling twice");
  ok(await book(await patient(), day.slots[0].id), "someone else taking the freed place");
});

test("AC-012 less than 2 hours before the visit a patient can neither cancel nor reschedule", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const soon = await doctorDay(site, { near: [45, 90], slotMinutes: 10 });
  const later = await doctorDay(site, { days: 3, doctor: soon.doctor, slotMinutes: 10 });
  const a = ok(await book(p, soon.slots[0].id), "book a slot under 2 hours away");
  const seen = await appointment(p.call, a.id);
  assert.equal(seen.canCancel, false);
  assert.equal(seen.canReschedule, false);
  refused(await p.call("POST", `/api/appointments/${a.id}/cancel`), 409, "cancelling under 2 hours before");
  refused(await p.call("POST", `/api/appointments/${a.id}/reschedule`, { slotId: later.slots[0].id }), 409, "rescheduling under 2 hours before");
  assert.equal((await appointment(p.call, a.id)).status, "booked");
  assert.equal((await staffSlot(site, later)).bookedCount, 0);
  const far = ok(await book(p, later.slots[0].id, p.visitors[1].id), "book a slot days away");
  assert.equal(far.canCancel, true);
  assert.equal(far.canReschedule, true);
});

test("F-009 front desk cancels a booked appointment at any time, with a reason, and a note when the reason is other", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [45, 90], slotMinutes: 10 });
  const a = ok(await book(p, day.slots[0].id), "book");
  const path = `/api/appointments/${a.id}/cancel`;
  refused(await site.fd.call("POST", path), 400, "front desk cancelling without a reason");
  refused(await site.fd.call("POST", path, { reason: "because" }), 400, "a reason that is not on the list");
  refused(await site.fd.call("POST", path, { reason: "other" }), 400, "the reason other without a note");
  assert.equal((await appointment(p.call, a.id)).status, "booked");
  const c = ok(await site.fd.call("POST", path, { reason: "other", note: "Booked with the wrong doctor." }), "cancel with a note");
  assert.deepEqual([c.status, c.cancelReason, c.cancelNote, c.cancelledBy], ["cancelled", "other", "Booked with the wrong doctor.", "front_desk"]);
  assert.equal((await staffSlot(site, day)).bookedCount, 0);
  assert.equal((await texts(p.phone, "appointment_cancelled", a.id)).length, 1);
});

test("F-009 a checked-in appointment can be cancelled by front desk only, with a reason, and a cancelled one is final", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10 });
  const a = ok(await book(p, day.slots[0].id), "book");
  ok(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), "check in");
  refused(await p.call("POST", `/api/appointments/${a.id}/cancel`), [403, 409], "the patient cancelling after check-in");
  refused(await site.fd.call("POST", `/api/appointments/${a.id}/cancel`), 400, "front desk cancelling a checked-in appointment without a reason");
  assert.equal((await appointment(p.call, a.id)).status, "checked_in");
  assert.equal(ok(await fdCancel(site, a.id, "doctor_unavailable"), "front desk cancelling with a reason").status, "cancelled");
  refused(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), 409, "checking in a cancelled appointment");
  refused(await fdCancel(site, a.id), 409, "cancelling a cancelled appointment");
});

// ── Rescheduling ────────────────────────────────────────────────────────

test("AC-013 a reschedule cancels the original, books the new slot with the count up by 1, and sends rescheduled, not booking confirmed", async () => {
  const site = await siteA();
  const p = await patient();
  const from = await doctorDay(site, { days: 3 });
  const to = await doctorDay(site, { days: 4 });
  const a = ok(await book(p, from.slots[0].id), "book");
  const b = ok(await p.call("POST", `/api/appointments/${a.id}/reschedule`, { slotId: to.slots[0].id }), "reschedule");
  assert.notEqual(b.id, a.id);
  assert.deepEqual([b.status, b.source, b.rescheduleCount, b.rescheduledFrom], ["booked", "from_reschedule", 1, a.id]);
  assert.equal(b.doctorId, to.doctor.id, "the doctor may change");
  assert.equal(at(b.slotStart), at(to.slots[0].startsAt));
  assert.equal(b.visitorId, p.visitor.id);
  const old = await appointment(p.call, a.id);
  assert.deepEqual([old.status, old.rescheduledTo], ["cancelled", b.id]);
  assert.equal((await staffSlot(site, from)).bookedCount, 0);
  assert.equal((await staffSlot(site, to)).bookedCount, 1);
  const sent = await texts(p.phone);
  assert.equal(sent.filter((t) => t.type === "rescheduled").length, 1);
  assert.equal(sent.filter((t) => t.type === "booking_confirmed").length, 1, "the reschedule sent a booking-confirmed text");
});

test("AC-014 an appointment already rescheduled twice cannot be rescheduled again", async () => {
  const site = await siteA();
  const p = await patient();
  const days = [];
  for (const d of [3, 4, 5, 6]) days.push(await doctorDay(site, { days: d }));
  let current = ok(await book(p, days[0].slots[0].id), "book");
  for (const n of [1, 2]) {
    current = ok(await p.call("POST", `/api/appointments/${current.id}/reschedule`, { slotId: days[n].slots[0].id }), `reschedule ${n}`);
    assert.equal(current.rescheduleCount, n);
  }
  const r = await p.call("POST", `/api/appointments/${current.id}/reschedule`, { slotId: days[3].slots[0].id });
  refused(r, 409, "a third reschedule");
  assert.equal(details(r).limit, 2);
  assert.equal((await appointment(p.call, current.id)).status, "booked");
  assert.equal((await staffSlot(site, days[3])).bookedCount, 0);
});

test("AC-015 a reschedule to a slot that is full fails and leaves the original appointment as it was", async () => {
  const site = await siteA();
  const [p, holder] = [await patient(), await patient()];
  const from = await doctorDay(site, { days: 3 });
  const to = await doctorDay(site, { days: 4 });
  const a = ok(await book(p, from.slots[0].id), "book");
  ok(await book(holder, to.slots[0].id), "fill the target slot");
  refused(await p.call("POST", `/api/appointments/${a.id}/reschedule`, { slotId: to.slots[0].id }), 409, "rescheduling to a full slot");
  const still = await appointment(p.call, a.id);
  assert.deepEqual([still.status, still.rescheduleCount, still.rescheduledTo], ["booked", 0, null]);
  assert.equal((await staffSlot(site, from)).bookedCount, 1);
  assert.equal(ok(await p.call("GET", "/api/appointments"), "upcoming").appointments.length, 1);
});

test("F-006 a reschedule stays within the same clinic and department", async () => {
  const a = await siteA();
  const b = await siteB();
  const p = await patient();
  const from = await doctorDay(a, { days: 3 });
  const dental = await doctorDay(a, { days: 4, dept: "dental" });
  const elsewhere = await doctorDay(b, { days: 4 });
  const booked = ok(await book(p, from.slots[0].id), "book");
  refused(await p.call("POST", `/api/appointments/${booked.id}/reschedule`, { slotId: dental.slots[0].id }), [400, 409], "rescheduling into another department");
  refused(await p.call("POST", `/api/appointments/${booked.id}/reschedule`, { slotId: elsewhere.slots[0].id }), [400, 409], "rescheduling into another clinic");
  assert.equal((await appointment(p.call, booked.id)).status, "booked");
  assert.equal((await staffSlot(a, dental)).bookedCount, 0);
  assert.equal((await staffSlot(b, elsewhere)).bookedCount, 0);
});

// ── Front desk ──────────────────────────────────────────────────────────

test("AC-022 front desk checks a patient in within 60 minutes before the visit, and not days before", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const soon = await doctorDay(site, { near: [35, 50], slotMinutes: 10 });
  const far = await doctorDay(site, { days: 3 });
  const a = ok(await book(p, soon.slots[0].id), "book");
  const b = ok(await book(p, far.slots[0].id, p.visitors[1].id), "book");
  refused(await p.call("POST", `/api/appointments/${a.id}/check-in`), 403, "a patient checking themselves in");
  refused(await site.fd.call("POST", `/api/appointments/${b.id}/check-in`), 409, "checking in 3 days before the visit");
  assert.equal((await appointment(p.call, b.id)).status, "booked");
  const c = ok(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), "check in");
  assert.equal(c.status, "checked_in");
  assert.ok(c.checkedInAt && Math.abs(new Date(c.checkedInAt) - Date.now()) < 5 * MIN, "checkedInAt is not now");
  refused(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), 409, "checking in twice");
  const listed = ok(await site.mgr.call("GET", `/api/clinics/${site.clinic.id}/appointments?date=${soon.date}&doctorId=${soon.doctor.id}`), "the day's appointments").appointments;
  assert.deepEqual(listed.map((x) => [x.id, x.status]), [[a.id, "checked_in"]]);
});

test("AC-040 front desk cannot search, open or act on another clinic's appointments", async () => {
  const a = await siteA();
  const b = await siteB();
  const p = await patient();
  const day = await doctorDay(a, { near: [35, 50], slotMinutes: 10 });
  const booked = ok(await book(p, day.slots[0].id), "book");
  refused(await b.fd.call("GET", `/api/clinics/${a.clinic.id}/appointments?date=${day.date}`), 403, "searching another clinic's appointments");
  refused(await b.mgr.call("GET", `/api/clinics/${a.clinic.id}/appointments?phone=${p.phone}`), 403, "a manager searching another clinic's appointments");
  refused(await b.fd.call("GET", `/api/clinics/${a.clinic.id}/slots?doctorId=${day.doctor.id}&date=${day.date}`), 403, "reading another clinic's slots");
  // 403 (not this account's clinic) or 404 (not visible to this account): the contract allows both where the path names the appointment.
  refused(await b.fd.call("GET", `/api/appointments/${booked.id}`), [403, 404], "opening another clinic's appointment");
  refused(await b.fd.call("POST", `/api/appointments/${booked.id}/check-in`), [403, 404], "checking in another clinic's appointment");
  refused(await b.fd.call("POST", `/api/appointments/${booked.id}/cancel`, { reason: "duplicate_booking" }), [403, 404], "cancelling another clinic's appointment");
  assert.equal((await appointment(p.call, booked.id)).status, "booked");
  const own = ok(await a.fd.call("GET", `/api/clinics/${a.clinic.id}/appointments?phone=${p.phone}`), "searching one's own clinic by phone").appointments;
  assert.deepEqual(own.map((x) => x.id), [booked.id]);
  assert.ok(ok(await (await admin())("GET", `/api/clinics/${a.clinic.id}/appointments?date=${day.date}`), "head office reading a clinic's appointments").appointments.some((x) => x.id === booked.id));
});

test("F-009 front desk books for a phone number not seen before, and that patient finds the appointment after signing in", async () => {
  const site = await siteA();
  const day = await doctorDay(site);
  const phone = newPhone();
  const lookup = `/api/clinics/${site.clinic.id}/patients?phone=${phone}`;
  assert.equal(ok(await site.fd.call("GET", lookup), "lookup").patient, null);
  const visitor = visitorInput({ relationship: "self" });
  const a = ok(await onBehalf(site, { phone, slotId: day.slots[0].id, visitor, reasonForVisit: "Rang the desk." }), "book on behalf");
  assert.deepEqual([a.status, a.source, a.visitor.name], ["booked", "front_desk", visitor.name]);
  assert.equal((await staffSlot(site, day)).bookedCount, 1);
  const found = ok(await site.fd.call("GET", lookup), "lookup").patient;
  assert.equal(found.phoneMasked, masked(phone));
  assert.deepEqual(found.visitors.map((v) => v.name), [visitor.name]);
  assert.equal(found.unfinishedHere, 1);
  refused(await onBehalf(site, { phone, slotId: day.slots[0].id, visitorId: found.visitors[0].id }), 409, "booking on behalf into a full slot");

  const c = client();
  ok(await c("POST", "/api/auth/request-code", { phone }), "request code");
  const signedIn = ok(await c("POST", "/api/auth/verify-code", { phone, code: await codeFor(phone) }), "verify");
  assert.equal(signedIn.created, false, "the account was made by the front desk's booking");
  assert.deepEqual(ok(await c("GET", "/api/appointments"), "upcoming").appointments.map((x) => x.id), [a.id]);
});

test("F-009 when booking for a patient, front desk sees how many unfinished appointments they hold at other clinics, and only the count", async () => {
  const a = await siteA();
  const b = await siteB();
  const p = await patient({ visitors: 2 });
  const there = await doctorDay(b, { days: 3 });
  const here = await doctorDay(a, { days: 4 });
  const elsewhere = ok(await book(p, there.slots[0].id), "book at the other clinic");
  const r = await a.fd.call("GET", `/api/clinics/${a.clinic.id}/patients?phone=${p.phone}`);
  const found = ok(r, "lookup").patient;
  assert.equal(found.id, p.id);
  assert.deepEqual([found.unfinishedHere, found.unfinishedElsewhere], [0, 1]);
  assert.ok(!r.text.includes(elsewhere.id) && !r.text.includes(elsewhere.appointmentNo), "the lookup gives away the other clinic's appointment");
  ok(await onBehalf(a, { phone: p.phone, slotId: here.slots[0].id, visitorId: p.visitors[1].id }), "book on behalf");
  const after = ok(await a.fd.call("GET", `/api/clinics/${a.clinic.id}/patients?phone=${p.phone}`), "lookup").patient;
  assert.deepEqual([after.unfinishedHere, after.unfinishedElsewhere], [1, 1]);
  refused(await p.call("GET", `/api/clinics/${a.clinic.id}/patients?phone=${p.phone}`), 403, "a patient using the lookup");
});

test("F-009 front desk books a patient into a slot of today that has already started, which the patient cannot do online", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [-2, -2], slotMinutes: 10 });
  refused(await book(p, day.slots[0].id), 409, "a patient booking a slot that has started");
  const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id }), "front desk booking it (DEC-010)");
  assert.deepEqual([a.status, a.source, a.patientId], ["booked", "front_desk", p.id]);
  assert.ok(new Date(a.slotStart).getTime() < Date.now());
  assert.equal(ok(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), "checking in after the start time").status, "checked_in");
});

test("AC-037 a session takes 5 walk-ins and refuses the 6th; walk-ins use no online capacity", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  ok(await book(p, day.slots[0].id), "fill the session");
  const path = `/api/clinics/${site.clinic.id}/sessions/${day.session.id}/walk-ins`;
  refused(await p.call("POST", path, { phone: p.phone, visitorId: p.visitor.id }), 403, "a patient adding a walk-in");
  for (let i = 0; i < 5; i++) {
    const w = ok(await site.fd.call("POST", path, { phone: newPhone(), visitor: visitorInput({ relationship: "self" }) }), `walk-in ${i + 1}`);
    assert.equal(w.source, "walk_in");
    assert.equal(w.doctorId, day.doctor.id);
  }
  const sixth = await site.mgr.call("POST", path, { phone: newPhone(), visitor: visitorInput({ relationship: "self" }) });
  refused(sixth, 409, "a 6th walk-in");
  assert.equal(details(sixth).limit, 5);
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.capacity, slot.bookedCount], [1, 1], "walk-ins took online capacity");
});

test("AC-042 the back office sees a phone number masked until front desk asks for the full number", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  assert.equal(a.phoneMasked, null, "a patient's own appointment needs no masked number");
  const r = await site.fd.call("GET", `/api/clinics/${site.clinic.id}/appointments?date=${day.date}&doctorId=${day.doctor.id}`);
  const row = ok(r, "the day's appointments").appointments.find((x) => x.id === a.id);
  assert.equal(row.phoneMasked, masked(p.phone));
  assert.ok(!r.text.includes(p.phone), "the list carries the full number");
  const one = await site.fd.call("GET", `/api/appointments/${a.id}`);
  assert.equal(ok(one, "detail").phoneMasked, masked(p.phone));
  assert.ok(!one.text.includes(p.phone), "the detail carries the full number");
  refused(await p.call("POST", `/api/appointments/${a.id}/reveal-phone`), 403, "a patient using show full number");
  assert.equal(ok(await site.fd.call("POST", `/api/appointments/${a.id}/reveal-phone`), "show full number").phone, p.phone);
});

// ── No-shows ────────────────────────────────────────────────────────────

test("AC-023 an appointment not checked in 15 minutes after its start time is a no-show without anyone marking it", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [-20, -20], slotMinutes: 30 });
  const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id }), "front desk booking a slot that started 20 minutes ago (DEC-010)");
  let status;
  for (let i = 0; i < 6 && status !== "no_show"; i++) { // DEC-008 says at once; a few seconds are allowed
    if (i) await sleep(1000);
    status = (await appointment(site.fd.call, a.id)).status;
  }
  assert.equal(status, "no_show");
  assert.equal((await me(p)).noShowCount, 1);

  const fresh = await doctorDay(site, { near: [-5, -5], slotMinutes: 30 });
  const q = await patient();
  const b = ok(await onBehalf(site, { phone: q.phone, slotId: fresh.slots[0].id, visitorId: q.visitor.id }), "booking a slot that started 5 minutes ago");
  assert.equal((await appointment(site.fd.call, b.id)).status, "booked", "5 minutes after the start is not yet a no-show");
});

test("F-014 front desk marks an appointment whose time has come as a no-show by hand", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [-2, -2], slotMinutes: 10 });
  const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id }), "book on behalf");
  refused(await p.call("POST", `/api/appointments/${a.id}/no-show`), 403, "a patient marking a no-show");
  assert.equal(ok(await site.fd.call("POST", `/api/appointments/${a.id}/no-show`), "mark the no-show").status, "no_show");
  refused(await site.fd.call("POST", `/api/appointments/${a.id}/no-show`), 409, "marking it twice");
  const mine = await me(p);
  assert.equal(mine.noShowCount, 1);
  assert.equal(mine.restriction, null);
  assert.equal(ok(await p.call("GET", "/api/appointments"), "my appointments").noShowCount, 1);
});

test("AC-024 front desk late-checks-in a no-show the same day and the no-show record is withdrawn", async () => {
  const site = await siteA();
  const p = await patient();
  const [a] = await noShows(site, p, 1);
  assert.equal((await me(p)).noShowCount, 1);
  const c = ok(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), "late check-in");
  assert.equal(c.status, "checked_in");
  assert.equal((await me(p)).noShowCount, 0);
});

test("AC-025 the 3rd no-show on an account restricts online booking for 14 days and the patient is texted", async () => {
  const site = await siteA();
  const p = await patient({ visitors: 3 });
  await noShows(site, p, 2);
  const two = await me(p);
  assert.equal(two.noShowCount, 2);
  assert.equal(two.restriction, null, "two no-shows already restrict the account");
  assert.equal((await texts(p.phone, "no_show_restriction")).length, 0);
  await noShows(site, p, 1, 2);
  const three = await me(p);
  assert.equal(three.noShowCount, 3);
  assert.ok(three.restriction, "three no-shows on three visitors of one account did not restrict it");
  const daysLeft = (new Date(three.restriction.until) - Date.now()) / DAY;
  assert.ok(daysLeft > 13 && daysLeft <= 15, `the restriction should end in 14 days, it ends in ${daysLeft.toFixed(1)}`);
  assert.equal((await texts(p.phone, "no_show_restriction")).length, 1);
  const listed = ok(await site.mgr.call("GET", "/api/restrictions"), "the no-show list").restrictions.find((r) => r.patientId === p.id);
  assert.equal(listed?.phoneMasked, masked(p.phone));
});

test("AC-026 a restricted account can neither book online nor join a waitlist, and is told when the restriction ends", async () => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const until = (await me(p)).restriction.until;
  const day = await doctorDay(site, { slots: 2 });
  const r = await book(p, day.slots[0].id);
  refused(r, 409, "a restricted account booking online");
  assert.equal(at(details(r).until), at(until));
  assert.equal((await staffSlot(site, day)).bookedCount, 0);
  const full = await doctorDay(site, { days: 4 });
  ok(await book(await patient(), full.slots[0].id), "fill the day");
  refused(await joinWaitlist(p, site, full), 409, "a restricted account joining a waitlist");
  assert.equal(ok(await p.call("GET", "/api/waitlist"), "my waitlists").entries.length, 0);
});

test("AC-027 front desk can book on behalf of a restricted account", async () => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const day = await doctorDay(site);
  const found = ok(await site.fd.call("GET", `/api/clinics/${site.clinic.id}/patients?phone=${p.phone}`), "lookup").patient;
  assert.equal(found.restricted, true);
  const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id }), "front desk booking for a restricted account");
  assert.deepEqual([a.status, a.source], ["booked", "front_desk"]);
  assert.ok((await me(p)).restriction, "the booking lifted the restriction");
});

test("AC-028 a clinic manager lifts a restriction with a reason: it ends at once and the count starts again", async () => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const doctor = await newDoctor({ signIn: true });
  const path = `/api/restrictions/${p.id}/lift`;
  refused(await p.call("POST", path, { reason: "Please." }), 403, "a patient lifting their own restriction");
  refused(await doctor.call("POST", path, { reason: "My patient." }), 403, "a doctor lifting a restriction");
  refused(await site.mgr.call("POST", path, {}), 400, "lifting without a reason");
  assert.ok((await me(p)).restriction, "a refused attempt lifted the restriction");
  ok(await site.mgr.call("POST", path, { reason: "The clinic had the wrong times." }), "lift");
  assert.equal((await me(p)).restriction, null);
  assert.ok(!ok(await site.mgr.call("GET", "/api/restrictions"), "the no-show list").restrictions.some((r) => r.patientId === p.id));
  const day = await doctorDay(site);
  ok(await book(p, day.slots[0].id), "booking online after the lift");
  await noShows(site, p, 1);
  assert.equal((await me(p)).restriction, null, "one no-show after the lift restricted the account again: the count did not start from 0");
});

// ── Doctor ──────────────────────────────────────────────────────────────

/** A doctor signed in, with a session starting in 35-50 minutes; `n` patients booked and checked in, in order. */
async function clinicInProgress(site, n, { capacity = 3, slots = 1 } = {}) {
  const day = await doctorDay(site, { near: [35, 50], slots, slotMinutes: 10, capacity, signIn: true });
  const made = [];
  for (let i = 0; i < n; i++) {
    const p = await patient();
    const a = ok(await book(p, day.slots[0].id, p.visitor.id, { reasonForVisit: `Reason ${i + 1}` }), "book");
    ok(await site.fd.call("POST", `/api/appointments/${a.id}/check-in`), "check in");
    made.push({ p, a });
  }
  return { day, doctor: day.doctor, made };
}

test("F-010 the doctor's list is in slot order, within a slot by check-in time, with patients not yet checked in last", async () => {
  const site = await siteA();
  const day = await doctorDay(site, { near: [35, 45], slots: 2, slotMinutes: 10, capacity: 3, signIn: true }); // both slots start within the hour
  const [pa, pb, pc, pd] = [await patient(), await patient(), await patient(), await patient()];
  const a = ok(await book(pa, day.slots[0].id), "book");
  const b = ok(await book(pb, day.slots[0].id), "book");
  const c = ok(await book(pc, day.slots[0].id), "book");
  const d = ok(await book(pd, day.slots[1].id), "book");
  for (const x of [d, b, a]) { // d (second slot) arrives first, then b, then a; c has not arrived
    ok(await site.fd.call("POST", `/api/appointments/${x.id}/check-in`), "check in");
    await sleep(1100);
  }
  const list = ok(await day.doctor.call("GET", `/api/doctor/appointments?date=${day.date}`), "the doctor's list");
  assert.equal(list.date, day.date);
  assert.deepEqual(list.appointments.map((x) => x.id), [b.id, a.id, c.id, d.id]);
  assert.deepEqual(list.appointments.map((x) => x.status), ["checked_in", "checked_in", "booked", "checked_in"]);
  const other = await newDoctor({ signIn: true });
  assert.deepEqual(ok(await other.call("GET", `/api/doctor/appointments?date=${day.date}`), "another doctor's list").appointments, []);
  refused(await site.fd.call("GET", "/api/doctor/appointments"), 403, "front desk reading the doctor's list");
});

test("F-010 Start visit and Complete take a checked-in appointment through In visit to Completed, and only its doctor can", async () => {
  const site = await siteA();
  const { day, doctor, made: [{ p, a }] } = await clinicInProgress(site, 1);
  const notHere = ok(await book(await patient(), day.slots[0].id), "a second booking, not checked in");
  const other = await newDoctor({ signIn: true });
  refused(await site.fd.call("POST", `/api/appointments/${a.id}/start`), 403, "front desk starting a visit");
  refused(await other.call("POST", `/api/appointments/${a.id}/start`), [403, 404], "another doctor starting the visit");
  refused(await doctor.call("POST", `/api/appointments/${notHere.id}/start`), 409, "starting a visit for a patient not checked in");
  refused(await doctor.call("POST", `/api/appointments/${a.id}/complete`), 409, "completing a visit that has not started");
  assert.equal(ok(await doctor.call("POST", `/api/appointments/${a.id}/start`), "start").status, "in_visit");
  const during = await appointment(p.call, a.id);
  assert.equal(during.status, "in_visit");
  assert.ok(during.startedAt);
  refused(await p.call("POST", `/api/appointments/${a.id}/cancel`), [403, 409], "the patient cancelling during the visit");
  assert.equal(ok(await doctor.call("POST", `/api/appointments/${a.id}/complete`), "complete").status, "completed");
  const after = await appointment(p.call, a.id);
  assert.equal(after.status, "completed");
  assert.ok(after.finishedAt);
  refused(await fdCancel(site, a.id), 409, "cancelling a completed appointment");
  refused(await doctor.call("POST", `/api/appointments/${a.id}/start`), 409, "starting a completed visit again");
  assert.deepEqual(ok(await p.call("GET", "/api/appointments?tab=completed"), "completed tab").appointments.map((x) => x.id), [a.id]);
});

test("AC-029 a doctor cannot start a visit while another appointment is in visit", async () => {
  const site = await siteA();
  const { doctor, made: [first, second] } = await clinicInProgress(site, 2);
  ok(await doctor.call("POST", `/api/appointments/${first.a.id}/start`), "start the first");
  const r = await doctor.call("POST", `/api/appointments/${second.a.id}/start`);
  refused(r, 409, "starting a second visit");
  assert.equal(details(r).appointmentId, first.a.id);
  assert.equal((await appointment(second.p.call, second.a.id)).status, "checked_in");
  ok(await doctor.call("POST", `/api/appointments/${first.a.id}/complete`), "complete the first");
  assert.equal(ok(await doctor.call("POST", `/api/appointments/${second.a.id}/start`), "start the second").status, "in_visit");
});

test("AC-041 a doctor sees a visitor's name, sex, age and reason, and never a phone number or an ID number", async () => {
  const site = await siteA();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10, signIn: true });
  const p = await patient({ visitors: 0 });
  const idNumber = `ID${uid()}`;
  const v = ok(await p.call("POST", "/api/visitors", visitorInput({ sex: "male", dateOfBirth: "2000-01-01", idType: "passport", idNumber })), "add visitor");
  const a = ok(await book(p, day.slots[0].id, v.id, { reasonForVisit: "Persistent cough." }), "book");
  const age = Number((await local()).date.slice(0, 4)) - 2000;
  const list = await day.doctor.call("GET", `/api/doctor/appointments?date=${day.date}`);
  const one = await day.doctor.call("GET", `/api/doctor/appointments/${a.id}`);
  for (const [r, row] of [[list, ok(list, "list").appointments.find((x) => x.id === a.id)], [one, ok(one, "detail")]]) {
    assert.deepEqual([row.visitorName, row.sex, row.age, row.reasonForVisit], [v.name, "male", age, "Persistent cough."]);
    assert.equal(typeof row.pastVisits, "number");
    for (const secret of [p.phone, masked(p.phone), idNumber]) assert.ok(!r.text.includes(secret), `the doctor's view carries ${secret}`);
  }
  refused(await day.doctor.call("GET", `/api/appointments/${a.id}`), [403, 404], "a doctor opening the back office's view of the appointment");
  refused(await day.doctor.call("POST", `/api/appointments/${a.id}/reveal-phone`), [403, 404], "a doctor using show full number");
  const other = await newDoctor({ signIn: true });
  refused(await other.call("GET", `/api/doctor/appointments/${a.id}`), [403, 404], "a doctor opening another doctor's patient");
});

test("F-010 a doctor's schedule lists their coming sessions at every clinic where they practise", async () => {
  const a = await siteA();
  const b = await siteB();
  const first = await doctorDay(a, { days: 2, signIn: true });
  const second = await doctorDay(b, { days: 5, doctor: first.doctor });
  const sessions = ok(await first.doctor.call("GET", "/api/doctor/schedule"), "my schedule").sessions;
  assert.deepEqual(sessions.map((s) => [s.id, s.clinicId, s.date]), [[first.session.id, a.clinic.id, first.date], [second.session.id, b.clinic.id, second.date]]);
  refused(await first.doctor.call("POST", `/api/clinics/${a.clinic.id}/sessions`, { doctorId: first.doctor.id, date: first.date, period: "evening", startTime: "18:00", endTime: "19:00" }), 403, "a doctor adding a session (the schedule is read-only)");
});

// ── Waitlist ────────────────────────────────────────────────────────────

/** A doctor's day with one slot, booked by `holder`. `waiting` patients have joined its waitlist, in order. */
async function fullDay(site, nWaiting, opts = {}) {
  const day = await doctorDay(site, { days: 4, ...opts });
  const holder = await patient();
  const held = ok(await book(holder, day.slots[0].id), "fill the only slot");
  const waiting = [];
  for (let i = 0; i < nWaiting; i++) {
    const p = await patient();
    p.entry = ok(await joinWaitlist(p, site, day), "join the waitlist");
    waiting.push(p);
  }
  return { day, holder, held, waiting };
}

test("AC-016 a patient joins the waitlist of a doctor's full day, and not of a day with a free slot", async () => {
  const site = await siteA();
  const [p, second] = [await patient(), await patient()];
  const open = await doctorDay(site, { days: 3, slots: 2 });
  ok(await book(await patient(), open.slots[0].id), "book one of two slots");
  refused(await joinWaitlist(p, site, open), 409, "joining a waitlist while a slot is free");
  const { day, holder } = await fullDay(site, 0);
  refused(await joinWaitlist(p, site, day, { acceptedPeriods: [] }), 400, "joining without accepting any session");
  const e = ok(await joinWaitlist(p, site, day, { acceptedPeriods: ["morning"] }), "join");
  assert.deepEqual([e.status, e.doctorId, e.clinicId, e.date, e.visitorId], ["waiting", day.doctor.id, site.clinic.id, day.date, p.visitor.id]);
  assert.deepEqual(e.acceptedPeriods, ["morning"]);
  assert.equal(e.offeredSlotId, null);
  const e2 = ok(await joinWaitlist(second, site, day), "a second patient joins");
  assert.deepEqual(ok(await p.call("GET", "/api/waitlist"), "my waitlists").entries.map((x) => [x.id, x.status]), [[e.id, "waiting"]]);
  const listed = ok(await site.fd.call("GET", `/api/clinics/${site.clinic.id}/waitlist?doctorId=${day.doctor.id}&date=${day.date}`), "the clinic's waitlist").entries;
  assert.deepEqual(listed.map((x) => x.id), [e.id, e2.id], "the clinic's waitlist is not in joining order");
  assert.equal(listed[0].phoneMasked, masked(p.phone));
  refused(await joinWaitlist(holder, site, day), 409, "a visitor who already holds an appointment that day in the department");
});

test("F-013 an account can have at most 3 waitlist entries in progress, and leaving one makes room", async () => {
  const site = await siteA();
  const holder = await patient();
  const days = [];
  for (const d of [3, 4, 5, 6]) {
    const day = await doctorDay(site, { days: d });
    ok(await book(holder, day.slots[0].id), "fill the day");
    days.push(day);
  }
  const p = await patient();
  const entries = [];
  for (const day of days.slice(0, 3)) entries.push(ok(await joinWaitlist(p, site, day), "join"));
  const r = await joinWaitlist(p, site, days[3]);
  refused(r, 409, "a 4th waitlist entry");
  assert.equal(details(r).limit, 3);
  assert.equal(ok(await p.call("DELETE", `/api/waitlist/${entries[0].id}`), "leave one").status, "withdrawn");
  assert.equal((await myEntry(p, entries[0].id)).status, "withdrawn");
  ok(await joinWaitlist(p, site, days[3]), "joining again with 2 in progress");
  refused(await p.call("DELETE", `/api/waitlist/${entries[0].id}`), 409, "leaving a waitlist twice");
});

test("AC-021 a waitlist that already has 20 people refuses the 21st", async () => {
  const site = await siteA();
  const { day } = await fullDay(site, 20);
  const late = await patient();
  const r = await joinWaitlist(late, site, day);
  refused(r, 409, "the 21st on the waitlist");
  assert.equal(details(r).limit, 20);
  assert.equal(ok(await site.fd.call("GET", `/api/clinics/${site.clinic.id}/waitlist?doctorId=${day.doctor.id}&date=${day.date}`), "the clinic's waitlist").entries.length, 20);
});

test("AC-017 a freed place is offered to the first waitlist entry that accepts its session, and held for that patient", async (t) => {
  if (await overnight()) return t.skip(OVERNIGHT);
  const site = await siteA();
  const day = await doctorDay(site, { days: 4, start: "09:00" }); // a morning session
  const holder = await patient();
  const held = ok(await book(holder, day.slots[0].id), "fill the only slot");
  const [eveningOnly, first, second, walkUp] = [await patient(), await patient(), await patient(), await patient()];
  const e0 = ok(await joinWaitlist(eveningOnly, site, day, { acceptedPeriods: ["evening"] }), "join, evenings only");
  const e1 = ok(await joinWaitlist(first, site, day, { acceptedPeriods: ["morning", "afternoon"] }), "join");
  const e2 = ok(await joinWaitlist(second, site, day), "join");
  ok(await holder.call("POST", `/api/appointments/${held.id}/cancel`), "the holder cancels, days ahead");
  const offered = await myEntry(first, e1.id);
  assert.equal(offered.status, "offered", "the first entry that accepts mornings was not offered the place");
  assert.equal(offered.offeredSlotId, day.slots[0].id);
  assert.equal(at(offered.offeredSlotStart), at(day.slots[0].startsAt));
  const minutesLeft = (new Date(offered.offerExpiresAt) - Date.now()) / MIN;
  assert.ok(minutesLeft > 28 && minutesLeft <= 30.5, `the offer should run for 30 minutes, it has ${minutesLeft.toFixed(1)} left`);
  assert.equal((await myEntry(eveningOnly, e0.id)).status, "waiting", "an entry that does not accept mornings was offered a morning place");
  assert.equal((await myEntry(second, e2.id)).status, "waiting");
  assert.equal((await texts(first.phone, "waitlist_offer")).length, 1);
  assert.equal((await texts(second.phone, "waitlist_offer")).length, 0);
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.bookedCount, slot.heldCount], [0, 1]);
  assert.equal(await slotState(walkUp, site, day), "full", "a held place shows as bookable");
  refused(await book(walkUp, day.slots[0].id), 409, "someone else booking the held place");
  refused(await onBehalf(site, { phone: walkUp.phone, slotId: day.slots[0].id, visitorId: walkUp.visitor.id }), 409, "front desk booking the held place for someone else");
});

test("AC-018 confirming an offer in time creates an appointment from the waitlist and converts the entry", async (t) => {
  if (await overnight()) return t.skip(OVERNIGHT);
  const site = await siteA();
  const { day, holder, held, waiting: [first, second] } = await fullDay(site, 2);
  refused(await first.call("POST", `/api/waitlist/${first.entry.id}/confirm`), 409, "confirming before any offer");
  ok(await holder.call("POST", `/api/appointments/${held.id}/cancel`), "the holder cancels");
  refused(await second.call("POST", `/api/waitlist/${first.entry.id}/confirm`), [403, 404], "confirming someone else's offer");
  const r = ok(await first.call("POST", `/api/waitlist/${first.entry.id}/confirm`), "confirm");
  assert.equal(r.entry.status, "converted");
  assert.deepEqual([r.appointment.status, r.appointment.source, r.appointment.visitorId, at(r.appointment.slotStart)], ["booked", "from_waitlist", first.visitor.id, at(day.slots[0].startsAt)]);
  assert.equal((await myEntry(first, first.entry.id)).status, "converted");
  assert.deepEqual(ok(await first.call("GET", "/api/appointments"), "upcoming").appointments.map((a) => a.id), [r.appointment.id]);
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.bookedCount, slot.heldCount], [1, 0]);
  assert.equal((await myEntry(second, second.entry.id)).status, "waiting");
});

test("AC-019 an offer that is declined expires and the place passes to the next entry", async (t) => {
  if (await overnight()) return t.skip(OVERNIGHT);
  const site = await siteA();
  const { day, holder, held, waiting: [first, second] } = await fullDay(site, 2);
  ok(await holder.call("POST", `/api/appointments/${held.id}/cancel`), "the holder cancels");
  assert.equal((await myEntry(first, first.entry.id)).status, "offered");
  refused(await second.call("POST", `/api/waitlist/${second.entry.id}/decline`), 409, "declining without an offer");
  assert.equal(ok(await first.call("POST", `/api/waitlist/${first.entry.id}/decline`), "decline").status, "expired");
  const next = await myEntry(second, second.entry.id);
  assert.deepEqual([next.status, next.offeredSlotId], ["offered", day.slots[0].id]);
  assert.equal((await texts(second.phone, "waitlist_offer")).length, 1);
  assert.equal((await staffSlot(site, day)).heldCount, 1);
  refused(await first.call("POST", `/api/waitlist/${first.entry.id}/confirm`), 409, "confirming an offer already declined");
  assert.equal(ok(await second.call("POST", `/api/waitlist/${second.entry.id}/decline`), "the second declines too").status, "expired");
  assert.equal((await myEntry(first, first.entry.id)).status, "expired", "a declined entry was offered the place again");
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.bookedCount, slot.heldCount], [0, 0], "with nobody left to offer, the place is free");
});

test("AC-020 a place freed less than 2 hours before the visit is not offered to the waitlist and can be booked straight away", async () => {
  const site = await siteA();
  const { day, held, waiting: [waiter] } = await fullDay(site, 1, { near: [45, 90], slotMinutes: 10 });
  ok(await fdCancel(site, held.id, "duplicate_booking"), "front desk cancels under 2 hours before the visit");
  assert.equal((await myEntry(waiter, waiter.entry.id)).status, "waiting");
  assert.equal((await texts(waiter.phone, "waitlist_offer")).length, 0);
  const slot = await staffSlot(site, day);
  assert.deepEqual([slot.bookedCount, slot.heldCount], [0, 0]);
  const walkUp = await patient();
  assert.equal(await slotState(walkUp, site, day), "bookable");
  ok(await book(walkUp, day.slots[0].id), "someone books the freed place");
});

// ── Suspended sessions ──────────────────────────────────────────────────

/** A doctor's day of `slots` slots with one patient booked into each of the first `booked`, then suspended. */
async function suspendedDay(site, { slots = 2, booked = 1, ...opts } = {}) {
  const day = await doctorDay(site, { days: 4, slots, ...opts });
  const made = [];
  for (let i = 0; i < booked; i++) {
    const p = await patient();
    made.push({ p, a: ok(await book(p, day.slots[i].id), "book") });
  }
  const r = ok(await site.mgr.call("POST", `/api/clinics/${site.clinic.id}/suspensions`, { doctorId: day.doctor.id, sessionIds: [day.session.id] }), "suspend the session");
  return { day, made, suspension: r.suspension, affected: r.affected };
}
const handle = (site, s, body) => site.mgr.call("POST", `/api/clinics/${site.clinic.id}/suspensions/${s.id}/handle`, body);

test("F-103 a suspended session's slots show as suspended and cannot be booked; its appointments are listed to handle", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { days: 4, slots: 2 });
  refused(await site.fd.call("POST", `/api/clinics/${site.clinic.id}/suspensions`, { doctorId: day.doctor.id, sessionIds: [day.session.id] }), 403, "front desk suspending a session");
  const booker = await patient();
  const a = ok(await book(booker, day.slots[0].id), "book");
  const r = ok(await site.mgr.call("POST", `/api/clinics/${site.clinic.id}/suspensions`, { doctorId: day.doctor.id, from: day.date, to: day.date }), "suspend by date range");
  assert.deepEqual(r.suspension.sessionIds, [day.session.id]);
  assert.equal(r.suspension.reversed, false);
  assert.deepEqual(r.affected.map((x) => [x.id, x.toHandle]), [[a.id, true]]);
  assert.deepEqual((await patientSlots(p, site, day)).map((s) => s.state), ["suspended", "suspended"]);
  assert.ok((await staffSlots(site, day.doctor.id, day.date)).every((s) => s.suspended));
  refused(await book(p, day.slots[1].id), 409, "booking a suspended slot");
  const session = ok(await site.mgr.call("GET", `/api/clinics/${site.clinic.id}/sessions?from=${day.date}&to=${day.date}&doctorId=${day.doctor.id}`), "sessions").sessions[0];
  assert.equal(session.status, "suspended");
  const kept = ok(await handle(site, r.suspension, { action: "keep", appointmentIds: [a.id] }), "keep for manual contact").results;
  assert.deepEqual(kept.map((x) => [x.appointmentId, x.outcome, x.appointment.status, x.appointment.toHandle]), [[a.id, "to_handle", "booked", true]]);
  const toHandle = ok(await site.fd.call("GET", `/api/clinics/${site.clinic.id}/appointments?date=${day.date}&toHandle=true`), "front desk's to-handle list").appointments;
  assert.ok(toHandle.some((x) => x.id === a.id));
});

test("AC-032 suspending with cancel and notify cancels the affected appointments, not as no-shows, and texts the patients", async () => {
  const site = await siteA();
  const { suspension, made: [one, two] } = await suspendedDay(site, { booked: 2 });
  const results = ok(await handle(site, suspension, { action: "cancel", appointmentIds: [one.a.id, two.a.id] }), "cancel and notify").results;
  assert.deepEqual(results.map((r) => r.outcome), ["cancelled", "cancelled"]);
  for (const { p, a } of [one, two]) {
    const seen = await appointment(p.call, a.id);
    assert.equal(seen.status, "cancelled");
    assert.equal(seen.rescheduleCount, 0);
    const mine = await me(p);
    assert.deepEqual([mine.noShowCount, mine.restriction], [0, null]);
    // The PRD lists both "appointment cancelled" and "doctor unavailable" texts; either tells the patient.
    const told = (await texts(p.phone)).filter((t) => t.type === "doctor_unavailable" || t.type === "appointment_cancelled");
    assert.ok(told.length >= 1, "the patient was not texted about the cancellation");
  }
});

test("AC-033 moving to another doctor succeeds when that doctor's slot at the same time has room, and leaves the appointment to handle when it is full", async () => {
  const site = await siteA();
  const { suspension, made: [one, two] } = await suspendedDay(site, { booked: 2, days: 5 });
  const target = await doctorDay(site, { days: 5, slots: 2 });
  ok(await book(await patient(), target.slots[1].id), "fill the target doctor's second slot");
  const results = ok(await handle(site, suspension, { action: "move", appointmentIds: [one.a.id, two.a.id], targetDoctorId: target.doctor.id }), "move").results;
  const byId = Object.fromEntries(results.map((r) => [r.appointmentId, r]));
  assert.equal(byId[one.a.id].outcome, "moved");
  assert.deepEqual([byId[one.a.id].appointment.doctorId, byId[one.a.id].appointment.status, at(byId[one.a.id].appointment.slotStart)], [target.doctor.id, "booked", at(one.a.slotStart)]);
  assert.equal(byId[one.a.id].appointment.rescheduleCount, 0, "a move counted as a reschedule");
  const mine = ok(await one.p.call("GET", "/api/appointments"), "the moved patient's upcoming").appointments;
  assert.deepEqual(mine.map((a) => [a.doctorId, at(a.slotStart), a.status]), [[target.doctor.id, at(one.a.slotStart), "booked"]]);
  assert.equal(byId[two.a.id].outcome, "to_handle");
  const stuck = await appointment(two.p.call, two.a.id);
  assert.deepEqual([stuck.status, stuck.doctorId, stuck.toHandle], ["booked", two.a.doctorId, true]);
  assert.deepEqual((await staffSlots(site, target.doctor.id, target.date)).map((s) => s.bookedCount), [1, 1]);
});

test("AC-034 reversing a suspension makes the slots bookable again and does not restore cancelled appointments", async () => {
  const site = await siteA();
  const { day, suspension, made: [one] } = await suspendedDay(site);
  ok(await handle(site, suspension, { action: "cancel", appointmentIds: [one.a.id] }), "cancel and notify");
  const r = ok(await site.mgr.call("POST", `/api/clinics/${site.clinic.id}/suspensions/${suspension.id}/reverse`), "reverse");
  assert.equal(r.suspension.reversed, true);
  assert.deepEqual((await patientSlots(one.p, site, day)).map((s) => s.state), ["bookable", "bookable"]);
  assert.equal((await appointment(one.p.call, one.a.id)).status, "cancelled");
  assert.deepEqual((await staffSlots(site, day.doctor.id, day.date)).map((s) => [s.bookedCount, s.suspended]), [[0, false], [0, false]]);
  ok(await book(await patient(), day.slots[0].id), "booking after the reversal");
  refused(await site.mgr.call("POST", `/api/clinics/${site.clinic.id}/suspensions/${suspension.id}/reverse`), 409, "reversing twice");
  assert.ok(ok(await site.mgr.call("GET", `/api/clinics/${site.clinic.id}/suspensions`), "suspensions").suspensions.some((s) => s.id === suspension.id && s.reversed));
});

// ── Global rules, notifications, reports, privacy ───────────────────────

test("F-012 a head-office admin changes a global rule only within its allowed range", async () => {
  const adm = await admin();
  const before = ok(await adm("GET", "/api/rules"), "rules");
  for (const k of ["bookingHorizonDays", "bookingLeadMinutes", "selfCancelCutoffHours", "maxReschedules", "maxUnfinishedPerAccount", "autoNoShowDelayMinutes", "noShowWindowDays", "noShowThreshold", "noShowRestrictionDays", "waitlistConfirmMinutes", "waitlistMaxLength"]) assert.equal(typeof before[k], "number", k);
  assert.deepEqual([before.bookingHorizonDays, before.bookingLeadMinutes, before.maxReschedules, before.maxUnfinishedPerAccount, before.autoNoShowDelayMinutes, before.noShowWindowDays, before.noShowThreshold, before.noShowRestrictionDays, before.waitlistConfirmMinutes, before.waitlistMaxLength], [14, 30, 2, 5, 15, 90, 3, 14, 30, 20], "the defaults are not the PRD's");
  for (const bad of [{ bookingHorizonDays: 31 }, { bookingHorizonDays: 6 }, { waitlistMaxLength: 4 }, { noShowThreshold: 1 }, { selfCancelCutoffHours: 49 }, { autoNoShowDelayMinutes: 61 }]) {
    refused(await adm("PATCH", "/api/rules", bad), 400, `the out-of-range rule ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(ok(await adm("GET", "/api/rules"), "rules"), before, "a refused change altered the rules");
  try {
    assert.equal(ok(await adm("PATCH", "/api/rules", { noShowWindowDays: 120 }), "a change within the range").noShowWindowDays, 120);
    assert.equal(ok(await (await patient({ visitors: 0 })).call("GET", "/api/rules"), "rules, read by a patient").noShowWindowDays, 120);
  } finally {
    ok(await adm("PATCH", "/api/rules", { noShowWindowDays: before.noShowWindowDays }), "put the rule back");
  }
});

test("AC-044 after the cancellation cut-off is changed to 6 hours, new appointments use it and existing ones keep the old rule", async () => {
  const site = await siteA();
  const adm = await admin();
  const before = ok(await adm("GET", "/api/rules"), "rules");
  const day = await doctorDay(site, { near: [5 * 60, 5 * 60 + 40], slotMinutes: 30, capacity: 2 }); // about 5 hours from now
  const [earlier, later] = [await patient(), await patient()];
  const existing = ok(await book(earlier, day.slots[0].id), "book before the change");
  try {
    assert.equal(ok(await adm("PATCH", "/api/rules", { selfCancelCutoffHours: 6 }), "change the cut-off to 6 hours").selfCancelCutoffHours, 6);
    const created = ok(await book(later, day.slots[0].id), "book after the change");
    assert.equal(created.canCancel, false);
    refused(await later.call("POST", `/api/appointments/${created.id}/cancel`), 409, "cancelling 5 hours ahead an appointment made under the 6-hour rule");
    assert.equal((await appointment(later.call, created.id)).status, "booked");
    assert.equal(ok(await earlier.call("POST", `/api/appointments/${existing.id}/cancel`), "cancelling 5 hours ahead an appointment made before the change").status, "cancelled");
  } finally {
    ok(await adm("PATCH", "/api/rules", { selfCancelCutoffHours: before.selfCancelCutoffHours }), "put the cut-off back");
  }
});

test("AC-039 turning reminder texts off is saved and stops no other text", async () => {
  const site = await siteA();
  const p = await patient();
  assert.equal((await me(p)).reminderTexts, true);
  assert.equal(ok(await p.call("PATCH", "/api/me", { reminderTexts: false }), "turn reminders off").reminderTexts, false);
  assert.equal((await me(p)).reminderTexts, false);
  const day = await doctorDay(site);
  const a = ok(await book(p, day.slots[0].id), "book");
  assert.equal((await texts(p.phone, "booking_confirmed", a.id)).length, 1);
  ok(await p.call("POST", `/api/appointments/${a.id}/cancel`), "cancel");
  assert.equal((await texts(p.phone, "appointment_cancelled", a.id)).length, 1);
  assert.equal((await texts(p.phone, "visit_reminder")).length, 0);
});

test("F-011 a phone number gets at most 20 texts a day, the sign-in code included; in-app messages go on", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  for (let i = 0; i < 11; i++) { // 1 code + 11 confirmations + 11 cancellations = 23 texts wanted
    const a = ok(await book(p, day.slots[0].id), `booking ${i + 1}`);
    ok(await p.call("POST", `/api/appointments/${a.id}/cancel`), `cancellation ${i + 1}`);
  }
  assert.equal((await texts(p.phone)).length, 20);
  const messages = ok(await p.call("GET", "/api/me/messages"), "messages").messages;
  assert.equal(messages.filter((m) => m.type === "booking_confirmed").length, 11);
  assert.equal(messages.filter((m) => m.type === "appointment_cancelled").length, 11);
});

test("AC-045 a report over 400 days is refused with the maximum of 366 days (P1 reports)", async () => {
  const site = await siteA();
  const b = await siteB();
  const to = await dateIn(0);
  const r = await site.mgr.call("GET", `/api/reports/summary?clinicId=${site.clinic.id}&from=${await dateIn(-400)}&to=${to}`);
  refused(r, 400, "a report over 400 days");
  assert.equal(details(r).maxDays, 366);
  assert.ok(Array.isArray(ok(await site.mgr.call("GET", `/api/reports/summary?clinicId=${site.clinic.id}&from=${await dateIn(-30)}&to=${to}`), "a 30-day report").rows));
  refused(await site.mgr.call("GET", `/api/reports/summary?clinicId=${b.clinic.id}&from=${await dateIn(-30)}&to=${to}`), 403, "a manager reading another clinic's report");
  refused(await site.fd.call("GET", `/api/reports/summary?clinicId=${site.clinic.id}&from=${await dateIn(-30)}&to=${to}`), 403, "front desk reading a report");
  ok(await (await admin())("GET", `/api/reports/summary?from=${await dateIn(-30)}&to=${to}&groupBy=clinic`), "head office reading all clinics");
});

test("AC-028/AC-042 lifting a restriction and showing a full number each write an audit entry (P1 audit log)", async () => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const day = await doctorDay(site);
  const a = ok(await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id }), "book on behalf");
  ok(await site.fd.call("POST", `/api/appointments/${a.id}/reveal-phone`), "show full number");
  ok(await site.mgr.call("POST", `/api/restrictions/${p.id}/lift`, { reason: "Audit check." }), "lift");
  const log = async (action) => ok(await site.mgr.call("GET", `/api/audit-log?clinicId=${site.clinic.id}&action=${action}`), `audit log, ${action}`).entries;
  const revealed = (await log("phone_revealed")).find((e) => e.targetId === a.id || e.appointmentNo === a.appointmentNo);
  assert.ok(revealed, "no audit entry for showing the full number");
  assert.deepEqual([revealed.actorId, revealed.actorRole, revealed.action], [site.fd.id, "front_desk", "phone_revealed"]);
  const lifted = (await log("restriction_lifted")).find((e) => e.targetId === p.id);
  assert.ok(lifted, "no audit entry for lifting the restriction");
  assert.equal(lifted.actorId, site.mgr.id);
  refused(await site.fd.call("GET", `/api/audit-log?clinicId=${site.clinic.id}`), 403, "front desk reading the audit log");
});

test("AC-047 an account with an unfinished appointment cannot be deleted", async () => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  ok(await book(p, day.slots[0].id), "book");
  refused(await p.call("DELETE", "/api/me"), 409, "deleting an account with a booked appointment");
  assert.equal((await me(p)).id, p.id);
  assert.equal(ok(await p.call("GET", "/api/appointments"), "upcoming").appointments.length, 1);
});
