// Held-out API tests for gear-lending (Gearshelf), black box over HTTP (API_URL).
// Written against docs/PRD.md, docs/DESIGN.md and _contracts/api-routes.json only:
// no import of the build's code, so any build that honours the contract can pass.
//
// Not covered, on purpose (see README.md next to this file):
//   - what needs the real clock to move and has no record to age: link expiry
//     (AC-01's 8 days), the idle desk session (AC-34), reminder emails, lock-out
//     ending after 15 minutes;
//   - the three points where the PRD contradicts itself (the high-value
//     threshold's default, who may run a stock count, whether no-shows count
//     toward suspension) and its open questions. No test depends on how a
//     build read them: item values are $150 and below or $900, stock counts
//     are run by the admin, no member gets more than one no-show.
//
// Dates: the tests take the workshop's "today" from GET /api/calendar and open
// the workshop every day, all day, through the PRD's own Settings, so nothing
// depends on the weekday or hour of the run. The tests in the last section but
// one use DEC-008's development-only ageing routes.
import { test, before } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.API_URL;
if (!BASE) throw new Error("API_URL is not set");
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@gearshelf.test";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "gearshelf-admin-pw";
const PASSWORD = "correct-horse-battery";
const NOTE = "Filming the spring open day for the newsletter.";
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** An HTTP client that keeps its cookies, as a browser would. */
function client() {
  const jar = new Map();
  return async function call(method, path, body) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(new URL(path, BASE), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(20_000) });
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
const show = (r) => `HTTP ${r.status} ${JSON.stringify(r.body)}`;
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: ${show(r)}`); return r.body; };
const refused = (r, status, what) => assert.equal(r.status, status, `${what}: expected HTTP ${status}, got ${show(r)}`);
/** Refused, where the given inputs leave more than one status defensible. */
const refusedAny = (r, statuses, what) => assert.ok(statuses.includes(r.status), `${what}: expected HTTP ${statuses.join(" or ")}, got ${show(r)}`);
/** A value the rules do not allow: 400 (an invalid parameter) and 409 (a rule refuses it) are both defensible. */
const rejected = (r, what) => refusedAny(r, [400, 409], what);

async function outbox(to, type, about = {}) {
  const r = ok(await anon("GET", `/api/dev/outbox?to=${encodeURIComponent(to)}`), "outbox");
  return r.emails.filter((e) => e.to.toLowerCase() === to.toLowerCase() && (!type || e.type === type)
    && (!about.reservationId || e.reservationId === about.reservationId) && (!about.loanId || (e.loanIds ?? []).includes(about.loanId)));
}
async function linkToken(email, type) {
  const mails = await outbox(email, type);
  assert.ok(mails.length > 0, `no ${type} email in the outbox for ${email}`);
  const link = mails[mails.length - 1].link;
  assert.ok(link, `the ${type} email carries no link`);
  const token = new URL(link, BASE).searchParams.get("token");
  assert.ok(token, `the ${type} link has no token: ${link}`);
  return token;
}
async function login(email, password) {
  const call = client();
  const r = ok(await call("POST", "/api/auth/login", { email, password }), `sign in as ${email}`);
  return { call, member: r.member };
}

let admin; // the seeded admin's session, shared by the file
before(async () => {
  admin = (await login(ADMIN_EMAIL, ADMIN_PASSWORD)).call;
  // Open every day, all day, so that "today" is a day things can be picked up
  // whenever the suite runs. A build that refuses this fails the tests that
  // need it, not the whole file.
  const allDay = { opens: "00:00", closes: "23:59" };
  await admin("PATCH", "/api/settings", { openingHours: { mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay, sun: allDay }, closedDates: [] });
});

/** D(n): the workshop's day n days from today, as the API takes it. */
async function dates() {
  const { today } = ok(await admin("GET", "/api/calendar"), "calendar");
  assert.match(String(today), /^\d{4}-\d{2}-\d{2}$/, "calendar.today is not a YYYY-MM-DD day");
  return (n) => addDays(today, n);
}

// ── People ──────────────────────────────────────────────────────────────

const HEADER = "member_number,first_name,last_name,email,status";
const csvOf = (rows) => `${[HEADER, ...rows.map((r) => [r.memberNumber, r.firstName, r.lastName, r.email, r.status ?? "active"].join(","))].join("\n")}\n`;
const person = () => { const u = uid(); return { memberNumber: `M${u}`, firstName: `Pat${u.slice(-5)}`, lastName: "Tester", email: `m-${u}@alder.test` }; };
async function importRows(rows, fullSync = false) {
  const preview = ok(await admin("POST", "/api/members/import/preview", { csv: csvOf(rows), fullSync }), "import preview");
  const result = ok(await admin("POST", `/api/members/import/${preview.importId}/confirm`), "import confirm");
  return { preview, result };
}
/** n imported people who have not set a password. */
async function invited(n = 1) {
  const rows = Array.from({ length: n }, person);
  await importRows(rows);
  return rows;
}
/** n signed-in members: [{ id, memberNumber, firstName, lastName, email, call }]. */
async function members(n = 1) {
  const out = [];
  for (const p of await invited(n)) {
    ok(await client()("POST", "/api/auth/set-password", { token: await linkToken(p.email, "invitation"), password: PASSWORD }), "set password");
    const s = await login(p.email, PASSWORD);
    out.push({ ...p, id: s.member.id, call: s.call });
  }
  return out;
}
/** A signed-in desk volunteer ("desk") or coordinator. */
async function staff(role) {
  const [m] = await members(1);
  ok(await admin("PATCH", `/api/members/${m.id}`, { role }), `make ${role}`);
  return { ...m, call: (await login(m.email, PASSWORD)).call };
}
const memberRecord = async (id) => ok(await admin("GET", `/api/members/${id}`), "member");
const suspend = async (m, endsOn) => ok(await admin("POST", `/api/members/${m.id}/suspension`, { reason: "Held-out test suspension", endsOn }), "suspend");

// ── Things ──────────────────────────────────────────────────────────────

const tag = () => `AS-${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
const category = async (parentId) => ok(await admin("POST", "/api/categories", { name: `Cat ${uid()}`, ...(parentId ? { parentId } : {}) }), "create category");
let sharedCategory;
/** An item of its own name (so its catalog group is itself). value in dollars, days = loan period. */
async function item({ value = 80, days = 7, kit = [], name, categoryId, ...extra } = {}) {
  categoryId ??= (sharedCategory ??= await category()).id;
  for (let i = 0; i < 10; i++) { // AS- plus 5 digits leaves few tags: try another when one is taken
    const r = await admin("POST", "/api/items", { assetTag: tag(), name: name ?? `Tool ${uid()}`, categoryId, replacementValue: value, loanPeriodDays: days, condition: "good", kitContents: kit, ...extra });
    if (r.status === 409) continue;
    return ok(r, "create item");
  }
  assert.fail("no free asset tag after 10 tries");
}
const itemRecord = async (id) => ok(await admin("GET", `/api/items/${id}`), "item");
const reserve = (m, it, pickupDate, extra = {}) => m.call("POST", "/api/reservations", { itemId: it.id, pickupDate, ...extra });
const reservation = async (call, id) => ok(await call("GET", `/api/reservations/${id}`), "reservation");
const partNames = (it) => (it.kitContents ?? []).map((p) => p.name);
/** One desk visit: every kit part ticked unless kitChecked says otherwise. */
const checkout = (by, m, items, kitChecked) => by("POST", "/api/desk/checkout", { memberNumber: m.memberNumber, items: items.map((it) => ({ assetTag: it.assetTag, kitChecked: kitChecked ?? partNames(it) })) });
/** Walk-in loans of the items to the member, handed over by the admin. */
async function lend(m, ...items) {
  const { loans } = ok(await checkout(admin, m, items), "checkout");
  return items.map((it) => { const l = loans.find((x) => x.itemId === it.id); assert.ok(l, `no loan came back for ${it.assetTag}`); return l; });
}
const giveBack = (it, extra = {}) => admin("POST", "/api/desk/returns", { assetTag: it.assetTag, kitReturned: partNames(it), condition: "good", ...extra });
const loan = async (call, id) => ok(await call("GET", `/api/loans/${id}`), "loan");
const openLoansOf = async (it) => ok(await admin("GET", `/api/loans?itemId=${it.id}`), "loans of item").loans.filter((l) => l.status === "on_loan" || l.status === "overdue");
const ageLoan = async (id, days) => ok(await anon("POST", `/api/dev/loans/${id}/age`, { days }), "age loan");
const ageReservation = async (id, days) => ok(await anon("POST", `/api/dev/reservations/${id}/age`, { days }), "age reservation");

// ── Accounts and sign-in ────────────────────────────────────────────────

test("F-01 an imported member sets a password from the invitation link and signs in with it", async () => {
  const [p] = await invited(1);
  assert.equal((await outbox(p.email, "invitation")).length, 1, "one invitation email");
  refused(await anon("POST", "/api/auth/login", { email: p.email, password: PASSWORD }), 401, "signing in before a password is set");
  const token = await linkToken(p.email, "invitation");
  refused(await client()("POST", "/api/auth/set-password", { token, password: "9-letters" }), 400, "a 9-character password");
  ok(await client()("POST", "/api/auth/set-password", { token, password: PASSWORD }), "set password");
  const { call, member } = await login(p.email, PASSWORD);
  assert.equal(member.memberNumber, p.memberNumber);
  assert.equal(member.role, "member");
  const me = ok(await call("GET", "/api/me"), "me");
  assert.equal(me.id, member.id);
  assert.equal(me.firstName, p.firstName);
  assert.equal(me.suspension, null);
  const again = await client()("POST", "/api/auth/set-password", { token, password: "another-long-password" });
  assert.ok(again.status >= 400 && again.status < 500, `a used link was accepted again (HTTP ${again.status})`);
  refused(await client()("POST", "/api/auth/set-password", { token: "not-a-token", password: PASSWORD }), 400, "a made-up token");
  refused(await client()("POST", "/api/auth/login", { email: p.email, password: "not-the-password" }), 401, "a wrong password");
  ok(await call("POST", "/api/auth/logout"), "sign out");
  refused(await call("GET", "/api/me"), 401, "me after signing out");
});

test("AC-01 a member whose invitation was never used can ask for a new link, and an unknown email gets the same answer", async () => {
  const [p] = await invited(1);
  const stranger = `stranger-${uid()}@elsewhere.test`;
  const a = await anon("POST", "/api/auth/request-link", { email: p.email });
  const b = await anon("POST", "/api/auth/request-link", { email: stranger });
  ok(a, "request a new link");
  assert.equal(b.status, a.status);
  assert.deepEqual(b.body, a.body);
  assert.equal((await outbox(stranger)).length, 0, "an email was written for an unknown address");
  assert.equal((await outbox(p.email, "invitation")).length, 2, "the new link comes as a second invitation");
  ok(await client()("POST", "/api/auth/set-password", { token: await linkToken(p.email, "invitation"), password: PASSWORD }), "set password with the new link");
  await login(p.email, PASSWORD);
});

test("F-01 a password is reset through an emailed link", async () => {
  const [m] = await members(1);
  ok(await anon("POST", "/api/auth/request-link", { email: m.email }), "request a reset link");
  assert.equal((await outbox(m.email, "password_reset")).length, 1);
  ok(await client()("POST", "/api/auth/set-password", { token: await linkToken(m.email, "password_reset"), password: "a-brand-new-password" }), "set the new password");
  refused(await client()("POST", "/api/auth/login", { email: m.email, password: PASSWORD }), 401, "the old password");
  await login(m.email, "a-brand-new-password");
});

test("F-01 five failed sign-ins lock the account, even for the right password", async () => {
  const [m] = await members(1);
  for (let i = 0; i < 5; i++) refused(await client()("POST", "/api/auth/login", { email: m.email, password: `wrong-password-${i}` }), 401, `failed attempt ${i + 1}`);
  const r = await client()("POST", "/api/auth/login", { email: m.email, password: PASSWORD });
  assert.ok(r.status >= 400 && r.status < 500, `the right password signed in to a locked account (${show(r)})`);
});

test("The permissions table holds: no session gets 401, and each role is refused what is above it", async () => {
  for (const path of ["/api/me", "/api/catalog", "/api/me/loans", "/api/desk/home", "/api/items", "/api/settings"]) refused(await anon("GET", path), 401, `GET ${path} without a session`);
  const [m] = await members(1);
  const desk = await staff("desk");
  const coordinator = await staff("coordinator");
  const it = await item();
  const D = await dates();
  const newItem = { assetTag: tag(), name: `Forbidden ${uid()}`, categoryId: it.categoryId, replacementValue: 50 };
  const visit = { memberNumber: desk.memberNumber, items: [{ assetTag: it.assetTag, kitChecked: [] }] };
  const suspension = { reason: "Not allowed to do this", endsOn: D(5) };
  const importBody = { csv: csvOf([person()]) };

  ok(await m.call("GET", "/api/catalog"), "a member browsing");
  refused(await m.call("POST", "/api/desk/checkout", visit), 403, "a member checking out");
  refused(await m.call("GET", "/api/members"), 403, "a member looking up members");
  refused(await m.call("POST", "/api/items", newItem), 403, "a member adding an item");
  refused(await m.call("GET", "/api/approvals"), 403, "a member reading approvals");

  ok(await desk.call("GET", "/api/desk/home"), "a desk volunteer on the desk");
  ok(await desk.call("GET", "/api/members"), "a desk volunteer looking up members");
  refused(await desk.call("POST", "/api/items", newItem), 403, "a desk volunteer adding an item");
  refused(await desk.call("GET", "/api/approvals"), 403, "a desk volunteer reading approvals");
  refused(await desk.call("POST", `/api/members/${m.id}/suspension`, suspension), 403, "a desk volunteer suspending");
  refused(await desk.call("GET", "/api/settings"), 403, "a desk volunteer reading settings");

  ok(await coordinator.call("GET", "/api/approvals"), "a coordinator reading approvals");
  ok(await coordinator.call("GET", "/api/items"), "a coordinator listing items");
  refused(await coordinator.call("PATCH", "/api/settings", { closedDates: [] }), 403, "a coordinator changing settings");
  refused(await coordinator.call("POST", "/api/members/import/preview", importBody), 403, "a coordinator importing members");
  refused(await coordinator.call("PATCH", `/api/members/${m.id}`, { role: "desk" }), 403, "a coordinator assigning a role");
  assert.equal((await openLoansOf(it)).length, 0);
  assert.equal((await memberRecord(m.id)).role, "member");
});

test("F-12 an admin assigns a role, and it applies at once", async () => {
  const [m] = await members(1);
  refused(await m.call("GET", "/api/desk/home"), 403, "a member on the desk");
  assert.equal(ok(await admin("PATCH", `/api/members/${m.id}`, { role: "desk" }), "make desk").role, "desk");
  ok(await m.call("GET", "/api/desk/home"), "the same session, now a desk volunteer");
  refused(await admin("PATCH", `/api/members/${m.id}`, { role: "owner" }), 400, "a role that does not exist");
  assert.equal(ok(await admin("PATCH", `/api/members/${m.id}`, { role: "member" }), "back to member").role, "member");
  refused(await m.call("GET", "/api/desk/home"), 403, "a member again");
});

test("AC-33 a desk volunteer sees a member's name, number and loans, not their email address", async () => {
  const desk = await staff("desk");
  const [m] = await members(1);
  const it = await item();
  const [l] = await lend(m, it);
  const views = [
    await desk.call("GET", `/api/members/${m.id}`),
    await desk.call("GET", `/api/desk/members/${m.memberNumber}`),
    await desk.call("GET", `/api/members?search=${encodeURIComponent(m.memberNumber)}`),
  ];
  for (const v of views) {
    ok(v, "member lookup by a desk volunteer");
    assert.ok(!v.text.toLowerCase().includes(m.email), "the member's email address is in what a desk volunteer gets");
  }
  assert.equal(views[0].body.firstName, m.firstName);
  assert.equal(views[0].body.memberNumber, m.memberNumber);
  assert.ok(views[0].body.loans.some((x) => x.id === l.id), "the member's current loan is missing");
  assert.ok(views[2].body.members.some((x) => x.id === m.id), "searching by member number did not find the member");
  assert.equal((await memberRecord(m.id)).email.toLowerCase(), m.email, "an admin does see the email");
});

// ── Member import ───────────────────────────────────────────────────────

test("AC-29 a 200-row file with one invalid email: nothing changes at preview, 199 are created on confirm, 1 is listed as an error", async () => {
  const rows = Array.from({ length: 200 }, person);
  rows[136] = { ...rows[136], email: "not-an-email" };
  const preview = ok(await admin("POST", "/api/members/import/preview", { csv: csvOf(rows) }), "preview");
  assert.equal(preview.toCreate.length, 199);
  assert.equal(preview.toUpdate.length, 0);
  assert.equal(preview.toDeactivate.length, 0);
  assert.equal(preview.errors.length, 1);
  assert.equal(preview.errors[0].memberNumber, rows[136].memberNumber);
  refused(await admin("GET", `/api/desk/members/${rows[0].memberNumber}`), 404, "a previewed member before the import is confirmed");
  assert.equal((await outbox(rows[0].email)).length, 0, "an invitation went out before the import was confirmed");
  const result = ok(await admin("POST", `/api/members/import/${preview.importId}/confirm`), "confirm");
  assert.equal(result.created, 199);
  assert.equal(result.errors, 1);
  for (const i of [0, 135, 137, 199]) {
    const m = ok(await admin("GET", `/api/desk/members/${rows[i].memberNumber}`), `imported row ${i + 1}`);
    assert.equal(m.active, true);
    assert.equal(m.role, "member");
    assert.equal((await outbox(rows[i].email, "invitation")).length, 1, `invitation for row ${i + 1}`);
  }
  refused(await admin("GET", `/api/desk/members/${rows[136].memberNumber}`), 404, "the row with the invalid email");
});

test("F-12 a known member number is updated: the name changes and a changed email is confirmed to the new address", async () => {
  const [m] = await members(1);
  const newEmail = `moved-${uid()}@alder.test`;
  const preview = ok(await admin("POST", "/api/members/import/preview", { csv: csvOf([{ ...m, firstName: "Renamed", email: newEmail }]) }), "preview");
  assert.equal(preview.toCreate.length, 0);
  assert.deepEqual(preview.toUpdate.map((r) => r.memberNumber), [m.memberNumber]);
  assert.equal((await memberRecord(m.id)).firstName, m.firstName, "the preview already changed the member");
  ok(await admin("POST", `/api/members/import/${preview.importId}/confirm`), "confirm");
  assert.equal((await memberRecord(m.id)).firstName, "Renamed");
  assert.equal((await outbox(newEmail, "email_change_confirmation")).length, 1);
  assert.equal((await outbox(newEmail, "invitation")).length, 0, "an updated member was invited again");
});

test("F-12 a row with status inactive deactivates the account: its session ends and it cannot sign in", async () => {
  const [m] = await members(1);
  const { preview } = await importRows([{ ...m, status: "inactive" }]);
  assert.ok(preview.toDeactivate.some((r) => r.memberNumber === m.memberNumber), "the preview does not list the member to deactivate");
  assert.equal((await memberRecord(m.id)).active, false);
  refused(await m.call("GET", "/api/me"), 401, "the deactivated member's old session");
  const r = await client()("POST", "/api/auth/login", { email: m.email, password: PASSWORD });
  assert.ok(r.status >= 400 && r.status < 500, `a deactivated member signed in (${show(r)})`);
});

// ── Catalog and items ───────────────────────────────────────────────────

test("F-11 a coordinator adds an item, and the item fields are validated", async () => {
  const coordinator = await staff("coordinator");
  const cat = await category();
  let good;
  let created;
  for (let i = 0; i < 10 && !created; i++) {
    good = { assetTag: tag(), name: `Cordless drill ${uid()}`, categoryId: cat.id, replacementValue: 80, tags: ["power", "drill"], shelfLocation: "B-3", kitContents: [{ name: "Charger", quantity: 1 }, { name: "Battery", quantity: 2 }] };
    const r = await coordinator.call("POST", "/api/items", good);
    if (r.status !== 409) created = ok(r, "a valid item");
  }
  assert.ok(created, "no free asset tag after 10 tries");
  assert.equal(created.assetTag, good.assetTag);
  assert.equal(created.status, "available");
  assert.equal(created.condition, "good");
  assert.equal(created.loanPeriodDays, 7, "the loan period defaults to 7 days");
  assert.equal(created.highValue, false);
  assert.deepEqual(created.kitContents.map((p) => [p.name, p.quantity, p.missing]), [["Charger", 1, false], ["Battery", 2, false]]);
  refused(await admin("POST", "/api/items", { ...good, name: "Same tag again" }), 409, "an asset tag that is already used");
  const bad = (change, what) => admin("POST", "/api/items", { ...good, assetTag: tag(), name: `Invalid ${uid()}`, ...change }).then((r) => refused(r, 400, what));
  await bad({ assetTag: "AS-1234" }, "an asset tag with 4 digits");
  await bad({ assetTag: "XX-12345" }, "an asset tag without the AS- prefix");
  await bad({ name: "x".repeat(81) }, "an 81-character name");
  await bad({ name: undefined }, "no name");
  await bad({ loanPeriodDays: 0 }, "a loan period of 0 days");
  await bad({ loanPeriodDays: 15 }, "a loan period of 15 days");
  await bad({ tags: Array.from({ length: 11 }, (_, i) => `tag${i}`) }, "11 tags");
  await bad({ replacementValue: 49.5 }, "a value that is not whole dollars");
  await bad({ replacementValue: undefined }, "no replacement value");
  // 400 (an invalid field) or 404 (no such category): both defensible.
  refusedAny(await admin("POST", "/api/items", { ...good, assetTag: tag(), name: `Invalid ${uid()}`, categoryId: `no-such-${uid()}` }), [400, 404], "a category that does not exist");
  assert.equal((await item({ categoryId: cat.id, days: 14 })).loanPeriodDays, 14, "a 14-day loan period is allowed");
  assert.equal((await item({ categoryId: cat.id, days: 1 })).loanPeriodDays, 1, "a 1-day loan period is allowed");
});

test("F-11 the category tree has two levels, and an item goes in a leaf category", async () => {
  const top = await category();
  const child = await category(top.id);
  assert.equal(top.parentId, null);
  assert.equal(child.parentId, top.id);
  rejected(await admin("POST", "/api/categories", { name: `Third level ${uid()}`, parentId: child.id }), "a third level");
  const body = { name: `Leaf test ${uid()}`, replacementValue: 40 };
  rejected(await admin("POST", "/api/items", { ...body, assetTag: tag(), categoryId: top.id }), "an item in a category that has children");
  const [m] = await members(1);
  const listed = ok(await m.call("GET", "/api/categories"), "categories").categories;
  assert.equal(listed.find((c) => c.id === child.id)?.parentId, top.id);
  assert.ok(listed.some((c) => c.id === top.id));
  const it = await item({ categoryId: child.id });
  assert.equal(it.categoryId, child.id);
});

test("F-02 identical items are one catalog entry that counts how many are available", async () => {
  const [borrower, viewer] = await members(2);
  const cat = await category();
  const name = `Drill ${uid()}`;
  const items = [];
  for (let i = 0; i < 5; i++) items.push(await item({ name, categoryId: cat.id, days: 3 }));
  const other = await item({ categoryId: cat.id });
  await lend(borrower, items[0], items[1]);
  const groups = ok(await viewer.call("GET", `/api/catalog?categoryId=${cat.id}`), "catalog").groups;
  assert.equal(groups.length, 2, "five identical items and one other make two entries");
  const g = groups.find((x) => x.name === name);
  assert.equal(g.total, 5);
  assert.equal(g.available, 3);
  assert.deepEqual([...g.itemIds].sort(), items.map((x) => x.id).sort());
  assert.equal(groups.find((x) => x.name === other.name).total, 1);
  const onlyFree = ok(await viewer.call("GET", `/api/catalog?categoryId=${cat.id}&available=true`), "catalog").groups;
  assert.equal(onlyFree.length, 2);
  await lend(borrower, other);
  const afterwards = ok(await viewer.call("GET", `/api/catalog?categoryId=${cat.id}&available=true`), "catalog").groups;
  assert.deepEqual(afterwards.map((x) => x.name), [name], "an entry with nothing available passes the availability filter");
});

test("F-02 search matches name, tags and description, and lists what is available first", async () => {
  const [borrower, viewer] = await members(2);
  const cat = await category();
  const word = `zq${uid()}`;
  const byName = await item({ categoryId: cat.id, name: `Recorder ${word}` });
  const byTag = await item({ categoryId: cat.id, tags: ["audio", word] });
  const byDescription = await item({ categoryId: cat.id, description: `Comes with a ${word} adapter.` });
  const unrelated = await item({ categoryId: cat.id });
  const search = async () => ok(await viewer.call("GET", `/api/catalog?search=${word}`), "search").groups.map((g) => g.name);
  const found = await search();
  assert.deepEqual([...found].sort(), [byName.name, byTag.name, byDescription.name].sort());
  assert.ok(!found.includes(unrelated.name));
  await lend(borrower, [byName, byTag, byDescription].find((x) => x.name === found[0]));
  const after = await search();
  assert.equal(after.length, 3);
  assert.equal(after[2], found[0], "the entry with nothing available is not listed last");
});

test("AC-31 an item with a future reservation or an open loan cannot be retired", async () => {
  const D = await dates();
  const [m] = await members(1);
  const reserved = await item();
  const lent = await item();
  ok(await reserve(m, reserved, D(6)), "reserve");
  await lend(m, lent);
  refused(await admin("POST", `/api/items/${reserved.id}/retire`), 409, "retiring an item with a future reservation");
  refused(await admin("POST", `/api/items/${lent.id}/retire`), 409, "retiring an item on loan");
  assert.notEqual((await itemRecord(reserved.id)).status, "retired");
  assert.equal((await itemRecord(lent.id)).status, "on_loan");
});

test("F-11 a retired item is hidden from members and kept for staff", async () => {
  const D = await dates();
  const [m] = await members(1);
  const cat = await category();
  const it = await item({ categoryId: cat.id });
  assert.equal(ok(await admin("POST", `/api/items/${it.id}/retire`), "retire").status, "retired");
  assert.equal(ok(await m.call("GET", `/api/catalog?categoryId=${cat.id}`), "catalog").groups.length, 0, "a retired item is in a member's catalog");
  refused(await m.call("GET", `/api/items/${it.id}`), 404, "a member opening a retired item");
  // 404 (a retired item does not exist for a member) or 409 (a rule refuses it): the inputs allow both.
  refusedAny(await reserve(m, it, D(2)), [404, 409], "reserving a retired item");
  refusedAny(await checkout(admin, m, [it]), [404, 409], "checking out a retired item");
  const kept = ok(await admin("GET", `/api/items?search=${it.assetTag}`), "items").items.find((x) => x.id === it.id);
  assert.equal(kept?.status, "retired");
});

test("F-10 an item is high-value when its replacement value is at or above the threshold setting", async () => {
  const D = await dates();
  const [m] = await members(1);
  const settings = ok(await admin("GET", "/api/settings"), "settings");
  try {
    assert.equal(ok(await admin("PATCH", "/api/settings", { highValueThreshold: 150 }), "set the threshold").highValueThreshold, 150);
    const at = await item({ value: 150, days: 1 });
    const below = await item({ value: 149, days: 1 });
    assert.equal(at.highValue, true, "an item at the threshold");
    assert.equal(below.highValue, false, "an item one dollar below the threshold");
    assert.equal(ok(await reserve(m, below, D(3)), "reserve below the threshold").status, "confirmed");
    assert.equal(ok(await reserve(m, at, D(3), { purposeNote: NOTE }), "reserve at the threshold").status, "pending_approval");
  } finally {
    await admin("PATCH", "/api/settings", { highValueThreshold: settings.highValueThreshold });
  }
});

test("F-11 raising an item's value across the threshold leaves its existing reservation as it was", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ value: 80, days: 2 });
  const r = ok(await reserve(a, it, D(4)), "reserve");
  assert.equal(r.status, "confirmed");
  assert.equal(ok(await admin("PATCH", `/api/items/${it.id}`, { replacementValue: 900 }), "raise the value").highValue, true);
  assert.equal((await reservation(a.call, r.id)).status, "confirmed");
  rejected(await reserve(b, it, D(12)), "a new reservation of the now high-value item without a purpose note");
  assert.equal(ok(await reserve(b, it, D(12), { purposeNote: NOTE }), "a new reservation with a note").status, "pending_approval");
});

// ── Reservations ────────────────────────────────────────────────────────

test("AC-02 a member reserves an available item 5 days ahead: it is confirmed and nobody else can have it for those days", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 3 });
  const r = ok(await reserve(a, it, D(5)), "reserve");
  assert.equal(r.status, "confirmed");
  assert.equal(r.itemId, it.id);
  assert.equal(r.memberId, a.id);
  assert.equal(r.pickupDate, D(5));
  assert.equal(r.returnDate, D(8), "the return date is the pickup date plus the loan period");
  assert.equal((await outbox(a.email, "reservation_confirmed", { reservationId: r.id })).length, 1);
  for (const n of [5, 7, 8, 3]) refused(await reserve(b, it, D(n)), 409, `another member reserving from day ${n}`);
  assert.equal((await outbox(b.email, "reservation_confirmed")).length, 0);
  ok(await reserve(b, it, D(12)), "another member reserving well after it");
  const mine = ok(await a.call("GET", "/api/me/loans"), "my loans");
  assert.deepEqual(mine.reservations.map((x) => x.id), [r.id]);
});

test("AC-02 the day after a reservation's return date is kept for inspection", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 2 });
  assert.equal(ok(await reserve(a, it, D(4)), "reserve").returnDate, D(6));
  refused(await reserve(b, it, D(7)), 409, "a pickup on the inspection day");
  ok(await reserve(b, it, D(8)), "a pickup the day after the inspection day");
});

test("AC-03 a pickup date must be from today up to 21 days ahead", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ days: 1 });
  rejected(await reserve(m, it, D(22)), "a pickup 22 days ahead");
  rejected(await reserve(m, it, D(-1)), "a pickup yesterday");
  rejected(await reserve(m, it, "next tuesday"), "a pickup date that is not a date");
  assert.equal(ok(await m.call("GET", "/api/me/loans"), "my loans").reservations.length, 0);
  assert.equal(ok(await reserve(m, it, D(21)), "a pickup 21 days ahead").status, "confirmed");
});

test("AC-04 a return date that falls on a closed day moves to the next open day, and nothing is picked up on a closed day", async () => {
  const D = await dates();
  const [m] = await members(1);
  ok(await admin("PATCH", "/api/settings", { closedDates: [D(16)] }), "close day 16");
  try {
    const days = ok(await m.call("GET", "/api/calendar?days=30"), "calendar").days;
    assert.equal(days.find((d) => d.date === D(16))?.open, false, "the calendar shows the closed date as open");
    assert.equal(days.find((d) => d.date === D(17))?.open, true);
    const [moved, plain, closedPickup] = [await item({ days: 7 }), await item({ days: 7 }), await item({ days: 2 })];
    assert.equal(ok(await reserve(m, moved, D(9)), "reserve, return on the closed day").returnDate, D(17));
    assert.equal(ok(await reserve(m, plain, D(8)), "reserve, return on an open day").returnDate, D(15));
    rejected(await reserve(m, closedPickup, D(16)), "a pickup on a closed day");
  } finally {
    await admin("PATCH", "/api/settings", { closedDates: [] });
  }
});

test("AC-05 a member with 5 items reserved cannot reserve a sixth until one is cancelled", async () => {
  const D = await dates();
  const [m] = await members(1);
  const items = [];
  for (let i = 0; i < 6; i++) items.push(await item({ days: 1 }));
  const made = [];
  for (const it of items.slice(0, 5)) made.push(ok(await reserve(m, it, D(2)), "reserve"));
  refused(await reserve(m, items[5], D(2)), 409, "a sixth reservation");
  assert.equal(ok(await m.call("GET", "/api/me/loans"), "my loans").reservations.length, 5);
  ok(await m.call("POST", `/api/reservations/${made[0].id}/cancel`), "cancel one");
  ok(await reserve(m, items[5], D(2)), "a reservation once there is room");
});

test("AC-06 a member who holds one high-value item cannot reserve a second", async () => {
  const D = await dates();
  const [m] = await members(1);
  const [first, second, cheap] = [await item({ value: 900 }), await item({ value: 900 }), await item({ value: 60 })];
  const r = ok(await reserve(m, first, D(3), { purposeNote: NOTE }), "reserve the first");
  ok(await admin("POST", `/api/reservations/${r.id}/approve`), "approve");
  refused(await reserve(m, second, D(3), { purposeNote: NOTE }), 409, "a second high-value reservation");
  assert.equal(ok(await reserve(m, cheap, D(3)), "an ordinary item is still fine").status, "confirmed");
});

test("AC-07 a reservation of a high-value item waits for approval and needs a purpose note of 20 characters", async () => {
  // The PRD's example is a $450 camera; its two threshold values disagree on
  // $450, so this uses $900, which is high-value under both.
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [m] = await members(1);
  const camera = await item({ value: 900, days: 2 });
  const tripod = await item({ value: 60, days: 2 });
  assert.equal(camera.highValue, true);
  assert.equal(tripod.highValue, false);
  rejected(await reserve(m, camera, D(4)), "a high-value reservation without a purpose note");
  rejected(await reserve(m, camera, D(4), { purposeNote: "For a film shoot." }), "a purpose note of 17 characters");
  const r = ok(await reserve(m, camera, D(4), { purposeNote: NOTE }), "reserve with a note");
  assert.equal(r.status, "pending_approval");
  assert.equal(r.highValue, true);
  assert.equal(r.purposeNote, NOTE);
  assert.equal((await outbox(coordinator.email, "approval_needed", { reservationId: r.id })).length, 1);
  assert.equal((await outbox(m.email, "reservation_confirmed", { reservationId: r.id })).length, 0);
  const pending = ok(await coordinator.call("GET", "/api/approvals"), "approvals").approvals.find((x) => x.id === r.id);
  assert.equal(pending?.member.id, m.id);
  assert.equal(ok(await reserve(m, tripod, D(4)), "an ordinary item needs no note").status, "confirmed");
});

test("F-04 reserving a group of identical items assigns each member a different one until none is left", async () => {
  const D = await dates();
  const [a, b, c] = await members(3);
  const cat = await category();
  const name = `Tripod ${uid()}`;
  const pair = [await item({ name, categoryId: cat.id, days: 2 }), await item({ name, categoryId: cat.id, days: 2 })];
  const ask = (m) => m.call("POST", "/api/reservations", { name, categoryId: cat.id, pickupDate: D(3) });
  const ra = ok(await ask(a), "the first of the group");
  const rb = ok(await ask(b), "the second of the group");
  assert.notEqual(ra.itemId, rb.itemId);
  assert.deepEqual([ra.itemId, rb.itemId].sort(), pair.map((x) => x.id).sort());
  refused(await ask(c), 409, "a third reservation of a group of two");
});

test("F-04 a member cancels their own reservation before pickup, and the item is free again", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 2 });
  const r = ok(await reserve(a, it, D(3)), "reserve");
  refusedAny(await b.call("POST", `/api/reservations/${r.id}/cancel`), [403, 404], "cancelling someone else's reservation");
  refused(await reserve(b, it, D(3)), 409, "reserving what is taken");
  assert.equal(ok(await a.call("POST", `/api/reservations/${r.id}/cancel`), "cancel").status, "cancelled");
  refused(await a.call("POST", `/api/reservations/${r.id}/cancel`), 409, "cancelling twice");
  assert.equal(ok(await a.call("GET", "/api/me/loans"), "my loans").reservations.filter((x) => x.status === "pending_approval" || x.status === "confirmed").length, 0);
  ok(await reserve(b, it, D(3)), "reserving what was cancelled");
});

// ── High-value approval ─────────────────────────────────────────────────

test("F-10 a coordinator approves a pending request: it is confirmed and the member is told", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [m] = await members(1);
  const it = await item({ value: 900 });
  const r = ok(await reserve(m, it, D(5), { purposeNote: NOTE }), "reserve");
  assert.equal(ok(await coordinator.call("POST", `/api/reservations/${r.id}/approve`), "approve").status, "confirmed");
  assert.equal((await reservation(m.call, r.id)).status, "confirmed");
  assert.equal((await outbox(m.email, "reservation_confirmed", { reservationId: r.id })).length, 1);
  refused(await coordinator.call("POST", `/api/reservations/${r.id}/approve`), 409, "approving twice");
  refused(await coordinator.call("POST", `/api/reservations/${r.id}/decline`, { reason: "Changed my mind" }), 409, "declining what is approved");
  assert.ok(!ok(await coordinator.call("GET", "/api/approvals"), "approvals").approvals.some((x) => x.id === r.id));
});

test("F-10 the item is held while a request is pending; declining needs a reason, which the member sees", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ value: 900 });
  const r = ok(await reserve(a, it, D(5), { purposeNote: NOTE }), "reserve");
  refused(await reserve(b, it, D(5), { purposeNote: NOTE }), 409, "reserving an item held for a pending request");
  refused(await admin("POST", `/api/reservations/${r.id}/decline`, {}), 400, "declining without a reason");
  assert.equal((await reservation(a.call, r.id)).status, "pending_approval");
  const declined = ok(await admin("POST", `/api/reservations/${r.id}/decline`, { reason: "Booked for the youth course that week" }), "decline");
  assert.equal(declined.status, "declined");
  assert.equal((await reservation(a.call, r.id)).declineReason, "Booked for the youth course that week");
  assert.equal((await outbox(a.email, "reservation_declined", { reservationId: r.id })).length, 1);
  assert.equal(ok(await reserve(b, it, D(5), { purposeNote: NOTE }), "reserving once it is declined").status, "pending_approval");
});

test("AC-08 a coordinator cannot approve their own request; another coordinator can", async () => {
  const D = await dates();
  const mine = await staff("coordinator");
  const other = await staff("coordinator");
  const it = await item({ value: 900 });
  const r = ok(await reserve(mine, it, D(5), { purposeNote: NOTE }), "a coordinator reserving");
  assert.equal(r.status, "pending_approval");
  // 409 own_request (the contract) or 403 (not allowed to do this): both defensible.
  refusedAny(await mine.call("POST", `/api/reservations/${r.id}/approve`), [403, 409], "approving my own request");
  assert.equal((await reservation(mine.call, r.id)).status, "pending_approval");
  assert.equal(ok(await other.call("POST", `/api/reservations/${r.id}/approve`), "the other coordinator approving").status, "confirmed");
});

// ── Checkout ────────────────────────────────────────────────────────────

test("AC-11 a desk volunteer checks out a reserved item to its member: a loan with a due date, and a receipt by email", async () => {
  const D = await dates();
  const desk = await staff("desk");
  const [m] = await members(1);
  const it = await item({ days: 3, kit: [{ name: "Charger", quantity: 1 }] });
  const r = ok(await reserve(m, it, D(0)), "reserve for today");
  const { loans } = ok(await checkout(desk.call, m, [it]), "checkout");
  assert.equal(loans.length, 1);
  const [l] = loans;
  assert.equal(l.status, "on_loan");
  assert.equal(l.memberId, m.id);
  assert.equal(l.itemId, it.id);
  assert.equal(l.reservationId, r.id);
  assert.equal(l.dueDate, r.returnDate);
  assert.equal(l.dueDate, D(3));
  assert.ok(Date.parse(l.dueAt) > Date.now(), "dueAt is not in the future");
  assert.equal((await reservation(m.call, r.id)).status, "picked_up");
  assert.equal((await itemRecord(it.id)).status, "on_loan");
  assert.equal((await outbox(m.email, "checkout_receipt", { loanId: l.id })).length, 1);
  const mine = ok(await m.call("GET", "/api/me/loans"), "my loans");
  assert.deepEqual(mine.current.map((x) => x.id), [l.id]);
  assert.equal(mine.reservations.length, 0);
  refused(await checkout(desk.call, m, [it]), 409, "checking out an item that is on loan");
});

test("AC-12 an item reserved by someone else for tomorrow cannot be checked out", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 2 });
  const r = ok(await reserve(a, it, D(1)), "reserve for tomorrow");
  refused(await checkout(admin, b, [it]), 409, "a walk-in checkout over someone's reservation");
  assert.equal((await openLoansOf(it)).length, 0);
  assert.equal((await reservation(a.call, r.id)).status, "confirmed");
});

test("AC-13 a desk volunteer cannot check out to themselves; someone else can do it for them", async () => {
  const D = await dates();
  const desk = await staff("desk");
  const it = await item({ days: 7 });
  // 409 own_checkout (the contract) or 403: both defensible.
  refusedAny(await checkout(desk.call, desk, [it]), [403, 409], "a volunteer checking out to themselves");
  assert.equal((await openLoansOf(it)).length, 0);
  const [l] = await lend(desk, it);
  assert.equal(l.memberId, desk.id);
  assert.equal(l.reservationId, null, "a walk-in loan has no reservation");
  assert.equal(l.dueDate, D(7), "a walk-in loan is due after the item's loan period");
});

test("AC-14 a high-value item cannot be checked out as a walk-in, nor while its request is pending", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ value: 900, days: 1 });
  refused(await checkout(admin, m, [it]), 409, "a walk-in checkout of a high-value item");
  ok(await reserve(m, it, D(3), { purposeNote: NOTE }), "reserve");
  refused(await checkout(admin, m, [it]), 409, "a checkout while the request is pending");
  assert.equal((await openLoansOf(it)).length, 0);
});

test("AC-15 when two desks check out the same item at once, one succeeds and the other is refused", async () => {
  const desk = await staff("desk");
  const [a, b] = await members(2);
  const it = await item();
  const results = await Promise.all([checkout(admin, a, [it]), checkout(desk.call, b, [it])]);
  const won = results.filter((r) => r.status >= 200 && r.status < 300);
  assert.equal(won.length, 1, `exactly one checkout should succeed (${results.map((r) => r.status).join(", ")})`);
  refused(results.find((r) => r.status >= 300), 409, "the checkout that lost");
  assert.equal((await openLoansOf(it)).length, 1);
});

test("AC-16 an unticked kit part blocks checkout unless a coordinator has recorded it as missing", async () => {
  const [m] = await members(1);
  const it = await item({ kit: [{ name: "Charger", quantity: 1 }, { name: "Case", quantity: 1 }] });
  const visit = { memberNumber: m.memberNumber, items: [{ assetTag: it.assetTag, kitChecked: ["Charger"], notes: "Case is not in the bag." }] };
  refused(await admin("POST", "/api/desk/checkout", visit), 409, "a checkout with the case unticked");
  assert.equal((await openLoansOf(it)).length, 0);
  const edited = ok(await admin("PATCH", `/api/items/${it.id}`, { kitContents: [{ name: "Charger", quantity: 1, missing: false }, { name: "Case", quantity: 1, missing: true }] }), "record the case as missing");
  assert.equal(edited.kitContents.find((p) => p.name === "Case")?.missing, true);
  ok(await admin("POST", "/api/desk/checkout", visit), "a checkout without the part recorded missing");
  assert.equal((await openLoansOf(it)).length, 1);
});

test("F-05 checkout is refused for a suspended member, a deactivated member, and an item under repair", async () => {
  const D = await dates();
  const [suspended, gone, previous, fine] = await members(4);
  const it = await item();
  await suspend(suspended, D(10));
  refused(await checkout(admin, suspended, [it]), 409, "a checkout to a suspended member");
  await importRows([{ ...gone, status: "inactive" }]);
  // 409 member_inactive (the contract) or 404 (no such active member): both defensible.
  refusedAny(await checkout(admin, gone, [it]), [404, 409], "a checkout to a deactivated member");
  assert.equal((await openLoansOf(it)).length, 0);
  await lend(previous, it);
  ok(await giveBack(it, { condition: "needs_repair" }), "return needing repair");
  refused(await checkout(admin, fine, [it]), 409, "a checkout of an item under repair");
  assert.equal((await openLoansOf(it)).length, 0);
});

test("F-05 a walk-in that would take a member past 5 items is refused; picking up their own reservation is not", async () => {
  const D = await dates();
  const [m] = await members(1);
  const items = [];
  for (let i = 0; i < 6; i++) items.push(await item({ days: 1 }));
  ok(await reserve(m, items[0], D(0)), "reserve for today");
  for (const it of items.slice(1, 5)) ok(await reserve(m, it, D(2)), "reserve");
  refused(await checkout(admin, m, [items[5]]), 409, "a sixth item as a walk-in");
  assert.equal((await openLoansOf(items[5])).length, 0);
  ok(await checkout(admin, m, [items[0]]), "picking up one of the five");
});

// ── Returns ─────────────────────────────────────────────────────────────

test("AC-17 a return in good condition closes the loan; the item is not free the same day unless it was inspected now", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const [waits, inspected] = [await item({ days: 2 }), await item({ days: 2 })];
  const [l1, l2] = await lend(a, waits, inspected);
  const back = ok(await giveBack(waits), "return");
  assert.equal(back.loan.id, l1.id);
  assert.equal(back.loan.status, "returned");
  assert.equal(back.loan.returnCondition, "good");
  assert.equal(back.loan.returnedLate, false);
  assert.ok(back.loan.returnedAt, "returnedAt is empty");
  refused(await checkout(admin, b, [waits]), 409, "a checkout on the day of an uninspected return");
  ok(await reserve(b, waits, D(2)), "a reservation from the day after the inspection day");

  const now = ok(await giveBack(inspected, { inspectedNow: true }), "return, inspected now");
  assert.equal(now.loan.id, l2.id);
  assert.equal(now.item.status, "available");
  ok(await checkout(admin, b, [inspected]), "a checkout right after an inspected return");
  const mine = ok(await a.call("GET", "/api/me/loans"), "my loans");
  assert.equal(mine.current.length, 0);
  assert.deepEqual(mine.history.map((x) => x.id).sort(), [l1.id, l2.id].sort());
});

test("AC-18 a return marked Needs repair puts the item under repair and flags its reservations in the next 14 days, without cancelling them", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [a, soon, later] = await members(3);
  const it = await item({ days: 2 });
  const [l] = await lend(a, it);
  const near = ok(await reserve(soon, it, D(5)), "a reservation in 5 days");
  const far = ok(await reserve(later, it, D(19)), "a reservation in 19 days");
  assert.equal(near.flaggedForReview, false);
  const back = ok(await giveBack(it, { condition: "needs_repair", notes: "Chuck is loose." }), "return");
  assert.equal(back.loan.status, "returned");
  assert.equal(back.item.status, "under_repair");
  assert.equal((await itemRecord(it.id)).condition, "needs_repair");
  const nearNow = await reservation(soon.call, near.id);
  assert.equal(nearNow.flaggedForReview, true);
  assert.equal(nearNow.status, "confirmed", "a flagged reservation was cancelled");
  assert.equal((await reservation(later.call, far.id)).flaggedForReview, false, "a reservation more than 14 days ahead was flagged");
  assert.equal((await outbox(coordinator.email, "needs_repair", { loanId: l.id })).length, 1);
});

test("AC-19 a return with a kit part missing closes the loan as Returned incomplete, records the part on the item and tells the coordinators", async () => {
  const coordinator = await staff("coordinator");
  const [m] = await members(1);
  const it = await item({ kit: [{ name: "Charger", quantity: 1 }, { name: "Case", quantity: 1 }] });
  const [l] = await lend(m, it);
  const back = ok(await giveBack(it, { kitReturned: ["Charger"] }), "return without the case");
  assert.equal(back.loan.status, "returned_incomplete");
  assert.deepEqual(back.loan.missingParts, ["Case"]);
  const kit = (await itemRecord(it.id)).kitContents;
  assert.equal(kit.find((p) => p.name === "Case")?.missing, true);
  assert.equal(kit.find((p) => p.name === "Charger")?.missing, false);
  assert.equal((await outbox(coordinator.email, "returned_incomplete", { loanId: l.id })).length, 1);
  assert.equal(ok(await m.call("GET", "/api/me/loans"), "my loans").history[0]?.status, "returned_incomplete");
});

test("AC-27 a suspended member's item is taken back", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item();
  const [l] = await lend(m, it);
  await suspend(m, D(10));
  assert.equal(ok(await giveBack(it), "return for a suspended member").loan.status, "returned");
  assert.equal((await loan(admin, l.id)).status, "returned");
  assert.notEqual((await memberRecord(m.id)).suspension, null, "returning lifted the suspension");
});

// ── My loans, extensions, due dates ─────────────────────────────────────

test("F-07 My loans holds my current loans, my reservations and my history, and nobody else's", async () => {
  const D = await dates();
  const [m, other] = await members(2);
  const [done, out, booked, theirs] = [await item(), await item(), await item(), await item()];
  const [l1] = await lend(m, done);
  ok(await giveBack(done, { inspectedNow: true }), "return");
  const [l2] = await lend(m, out);
  const r = ok(await reserve(m, booked, D(3)), "reserve");
  const [l3] = await lend(other, theirs);
  const mine = ok(await m.call("GET", "/api/me/loans"), "my loans");
  assert.deepEqual(mine.current.map((x) => x.id), [l2.id]);
  assert.deepEqual(mine.reservations.map((x) => x.id), [r.id]);
  assert.deepEqual(mine.history.map((x) => x.id), [l1.id]);
  assert.equal(mine.current[0].itemName, out.name);
  assert.equal((await loan(m.call, l2.id)).dueDate, l2.dueDate);
  refusedAny(await m.call("GET", `/api/loans/${l3.id}`), [403, 404], "opening someone else's loan");
});

test("AC-20 an extension is not offered 3 days before the due date", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ days: 3 });
  const [l] = await lend(m, it);
  assert.equal((await loan(m.call, l.id)).canExtend, false);
  refused(await m.call("POST", `/api/loans/${l.id}/extend`), 409, "an extension 3 days before due");
  const now = await loan(m.call, l.id);
  assert.equal(now.dueDate, D(3));
  assert.equal(now.extended, false);
});

test("AC-21 an extension with nobody waiting is approved and moves the due date by the loan period; AC-23 a second one is refused", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ days: 1 });
  const [l] = await lend(m, it);
  assert.equal(l.dueDate, D(1));
  assert.equal((await loan(m.call, l.id)).canExtend, true);
  const extended = ok(await m.call("POST", `/api/loans/${l.id}/extend`), "extend");
  assert.equal(extended.dueDate, D(2));
  assert.equal(extended.extended, true);
  assert.equal(extended.status, "on_loan");
  refused(await m.call("POST", `/api/loans/${l.id}/extend`), 409, "a second extension");
  const now = await loan(m.call, l.id);
  assert.equal(now.dueDate, D(2));
  assert.equal(now.canExtend, false);
});

test("F-08 only the borrower extends a loan, and not while suspended", async () => {
  const D = await dates();
  const [m, other] = await members(2);
  const it = await item({ days: 1 });
  const [l] = await lend(m, it);
  refusedAny(await other.call("POST", `/api/loans/${l.id}/extend`), [403, 404], "extending someone else's loan");
  await suspend(m, D(10));
  refused(await m.call("POST", `/api/loans/${l.id}/extend`), 409, "an extension while suspended");
  const now = await loan(admin, l.id);
  assert.equal(now.dueDate, D(1));
  assert.equal(now.extended, false);
});

test("F-09 a coordinator changes a due date by hand; a member cannot", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [m] = await members(1);
  const it = await item({ days: 7 });
  const [l] = await lend(m, it);
  refused(await m.call("PATCH", `/api/loans/${l.id}`, { dueDate: D(10) }), 403, "a member changing their due date");
  assert.equal(ok(await coordinator.call("PATCH", `/api/loans/${l.id}`, { dueDate: D(10) }), "change the due date").dueDate, D(10));
  assert.equal((await loan(m.call, l.id)).dueDate, D(10));
  refused(await coordinator.call("PATCH", `/api/loans/${l.id}`, { dueDate: "soon" }), 400, "a due date that is not a date");
});

// ── Suspension by hand, Lost by hand ────────────────────────────────────

test("AC-26 a suspended member cannot reserve and sees when the suspension ends; lifting it needs a reason", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [m] = await members(1);
  const it = await item();
  rejected(await coordinator.call("POST", `/api/members/${m.id}/suspension`, { endsOn: D(14) }), "suspending without a reason");
  rejected(await coordinator.call("POST", `/api/members/${m.id}/suspension`, { reason: "Returned a saw without its guard" }), "suspending without an end date");
  const s = ok(await coordinator.call("POST", `/api/members/${m.id}/suspension`, { reason: "Returned a saw without its guard", endsOn: D(14) }), "suspend").suspension;
  assert.equal(s.endsOn, D(14));
  assert.equal(s.reason, "Returned a saw without its guard");
  assert.equal((await outbox(m.email, "suspension_started")).length, 1);
  refused(await reserve(m, it, D(2)), 409, "a suspended member reserving");
  assert.equal(ok(await m.call("GET", "/api/me"), "me").suspension?.endsOn, D(14));
  ok(await m.call("GET", "/api/catalog"), "a suspended member browsing");
  assert.ok(ok(await coordinator.call("GET", "/api/suspensions"), "suspensions").members.some((x) => x.id === m.id));

  rejected(await coordinator.call("POST", `/api/members/${m.id}/suspension/lift`, {}), "lifting without a reason");
  assert.equal(ok(await coordinator.call("POST", `/api/members/${m.id}/suspension/lift`, { reason: "Guard was found in the bin" }), "lift").suspension, null);
  assert.equal((await outbox(m.email, "suspension_ended")).length, 1);
  assert.ok(!ok(await coordinator.call("GET", "/api/suspensions"), "suspensions").members.some((x) => x.id === m.id));
  ok(await reserve(m, it, D(2)), "reserving once the suspension is lifted");
});

test("F-09 a coordinator marks a loan Lost: the item is Missing and the member is suspended until someone lifts it", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const desk = await staff("desk");
  const [m, other] = await members(2);
  const [it, another] = [await item(), await item()];
  const [l] = await lend(m, it);
  refused(await desk.call("POST", `/api/loans/${l.id}/mark-lost`), 403, "a desk volunteer marking a loan Lost");
  assert.equal(ok(await coordinator.call("POST", `/api/loans/${l.id}/mark-lost`), "mark lost").status, "lost");
  assert.equal((await itemRecord(it.id)).status, "missing");
  const s = (await memberRecord(m.id)).suspension;
  assert.notEqual(s, null, "the member is not suspended");
  assert.equal(s.endsOn, null, "the suspension has an end date");
  assert.equal((await outbox(m.email, "loan_lost", { loanId: l.id })).length, 1);
  assert.equal((await outbox(coordinator.email, "loan_lost", { loanId: l.id })).length, 1);
  refused(await reserve(m, another, D(2)), 409, "reserving while suspended for a lost item");
  refused(await checkout(admin, other, [it]), 409, "checking out a missing item");
  // The item turns up: a coordinator records the return.
  const back = ok(await coordinator.call("POST", "/api/desk/returns", { assetTag: it.assetTag, kitReturned: [], condition: "good" }), "return of the found item");
  assert.equal(back.loan.status, "returned");
  assert.notEqual((await itemRecord(it.id)).status, "missing");
  assert.notEqual((await memberRecord(m.id)).suspension, null, "the suspension ended without anyone lifting it");
});

// ── Stock count (P1) ────────────────────────────────────────────────────

test("AC-32 (P1) a stock count that closes with 3 items not seen lists them and changes no status", async () => {
  const [borrower] = await members(1);
  const cat = await category();
  const shelf = [];
  for (let i = 0; i < 5; i++) shelf.push(await item({ categoryId: cat.id, shelfLocation: "C-1" }));
  const out = await item({ categoryId: cat.id, shelfLocation: "C-1" });
  await lend(borrower, out);
  const session = ok(await admin("POST", "/api/stock-counts", { categoryId: cat.id }), "start a count of one category");
  let report;
  try {
    refused(await admin("POST", "/api/stock-counts", { categoryId: cat.id }), 409, "a second session while one is open");
    for (const it of shelf.slice(0, 2)) assert.equal(ok(await admin("POST", `/api/stock-counts/${session.id}/scans`, { assetTag: it.assetTag }), "scan").known, true);
  } finally {
    report = await admin("POST", `/api/stock-counts/${session.id}/close`);
  }
  report = ok(report, "close");
  assert.deepEqual(report.notSeen.map((x) => x.id).sort(), shelf.slice(2).map((x) => x.id).sort(), "not seen = the three unscanned items; the one on loan is not expected");
  for (const it of shelf.slice(2)) assert.equal((await itemRecord(it.id)).status, "available", "closing the count changed an item's status");
});

// ── What needs days to pass: DEC-008's development-only ageing ──────────

test("AC-24 a loan not returned by closing on its due date is Overdue, shows on the desk's overdue list, and cannot be extended", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ days: 1 });
  const [l] = await lend(m, it);
  await ageLoan(l.id, 1);
  const dueToday = await loan(m.call, l.id);
  assert.equal(dueToday.dueDate, D(0));
  assert.equal(dueToday.status, "on_loan", "a loan due today is not overdue before closing");
  assert.ok(ok(await admin("GET", "/api/desk/home"), "desk home").dueToday.some((x) => x.id === l.id), "the loan is not on today's due list");
  await ageLoan(l.id, 1);
  const late = await loan(m.call, l.id);
  assert.equal(late.dueDate, D(-1));
  assert.equal(late.status, "overdue");
  assert.equal(late.canExtend, false);
  assert.ok(ok(await admin("GET", "/api/desk/home"), "desk home").overdue.some((x) => x.id === l.id), "the loan is not on the overdue list");
  assert.equal(ok(await m.call("GET", "/api/me/loans"), "my loans").current.find((x) => x.id === l.id)?.status, "overdue");
  refused(await m.call("POST", `/api/loans/${l.id}/extend`), 409, "extending an overdue loan");
});

test("AC-25 the third late return within 90 days suspends the member for 30 days; a return one day after due is not late", async () => {
  const D = await dates();
  const [m] = await members(1);
  const items = [];
  for (let i = 0; i < 6; i++) items.push(await item({ days: 1 }));
  const inGrace = items.slice(0, 3);
  const late = items.slice(3);
  for (const l of await lend(m, ...inGrace)) await ageLoan(l.id, 2); // due yesterday
  for (const it of inGrace) assert.equal(ok(await giveBack(it, { inspectedNow: true }), "return a day after due").loan.returnedLate, false);
  assert.equal((await memberRecord(m.id)).suspension, null, "three returns inside the grace day suspended the member");

  for (const l of await lend(m, ...late)) await ageLoan(l.id, 4); // due 3 days ago
  for (const it of late.slice(0, 2)) assert.equal(ok(await giveBack(it, { inspectedNow: true }), "a late return").loan.returnedLate, true);
  assert.equal((await memberRecord(m.id)).suspension, null, "suspended after two late returns");
  assert.equal(ok(await giveBack(late[2], { inspectedNow: true }), "the third late return").loan.returnedLate, true);
  const s = (await memberRecord(m.id)).suspension;
  assert.notEqual(s, null, "not suspended after the third late return");
  assert.ok(s.endsOn >= D(29) && s.endsOn <= D(31), `the suspension should end 30 days from today, it ends ${s.endsOn}`);
  assert.equal((await outbox(m.email, "suspension_started")).length, 1);
  refused(await reserve(m, items[0], D(3)), 409, "reserving once suspended");
});

test("AC-28 a loan 30 days overdue is Lost, its item Missing, and the member suspended until lifted", async () => {
  const [m] = await members(1);
  const it = await item({ days: 1 });
  const [l] = await lend(m, it);
  await ageLoan(l.id, 32); // due 31 days ago
  assert.equal((await loan(admin, l.id)).status, "lost");
  assert.equal((await itemRecord(it.id)).status, "missing");
  const s = (await memberRecord(m.id)).suspension;
  assert.notEqual(s, null, "the member is not suspended");
  assert.equal(s.endsOn, null, "the suspension has an end date");
  assert.equal((await outbox(m.email, "loan_lost", { loanId: l.id })).length, 1);
  const back = ok(await giveBack(it), "the item turns up").loan;
  assert.equal(back.status, "returned");
  assert.equal(back.returnedLate, true);
  assert.notEqual((await memberRecord(m.id)).suspension, null, "the suspension ended without anyone lifting it");
});

test("AC-22 an extension is refused when another member has the item reserved inside the extended range", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 5 });
  const [l] = await lend(a, it);
  await ageLoan(l.id, 4);
  assert.equal((await loan(a.call, l.id)).dueDate, D(1));
  ok(await reserve(b, it, D(3)), "another member reserving after the due date");
  refused(await a.call("POST", `/api/loans/${l.id}/extend`), 409, "an extension into someone's reservation");
  const now = await loan(a.call, l.id);
  assert.equal(now.dueDate, D(1));
  assert.equal(now.extended, false);
});

test("AC-09 a request nobody decides for 48 hours is declined as not reviewed in time, and the member and coordinators are told", async () => {
  const D = await dates();
  const coordinator = await staff("coordinator");
  const [m, next] = await members(2);
  const it = await item({ value: 900, days: 2 });
  const r = ok(await reserve(m, it, D(10), { purposeNote: NOTE }), "reserve");
  await ageReservation(r.id, 3); // asked 72 hours ago, pickup now 7 days ahead
  const now = await reservation(m.call, r.id);
  assert.equal(now.status, "declined");
  assert.match(String(now.declineReason), /not reviewed in time/i);
  assert.equal((await outbox(m.email, "approval_timed_out", { reservationId: r.id })).length, 1);
  assert.equal((await outbox(coordinator.email, "approval_timed_out", { reservationId: r.id })).length, 1);
  refused(await admin("POST", `/api/reservations/${r.id}/approve`), 409, "approving after the time ran out");
  ok(await reserve(next, it, D(7), { purposeNote: NOTE }), "the item is free for someone else");
});

test("AC-10 a reservation not picked up by closing time becomes a No-show and the item is free again", async () => {
  const D = await dates();
  const [a, b] = await members(2);
  const it = await item({ days: 2 });
  const r = ok(await reserve(a, it, D(1)), "reserve");
  await ageReservation(r.id, 2); // its pickup day was yesterday
  assert.equal((await reservation(a.call, r.id)).status, "no_show");
  assert.equal((await outbox(a.email, "reservation_auto_cancelled", { reservationId: r.id })).length, 1);
  assert.equal(ok(await a.call("GET", "/api/me/loans"), "my loans").reservations.filter((x) => x.status === "pending_approval" || x.status === "confirmed").length, 0);
  ok(await reserve(b, it, D(1)), "another member reserving the freed item");
});

test("AC-14 an approved high-value reservation is checked out on its pickup day; F-08 the member cannot extend that loan", async () => {
  const D = await dates();
  const [m] = await members(1);
  const it = await item({ value: 900, days: 1 });
  const r = ok(await reserve(m, it, D(2), { purposeNote: NOTE }), "reserve");
  ok(await admin("POST", `/api/reservations/${r.id}/approve`), "approve");
  await ageReservation(r.id, 2); // its pickup day is today
  const aged = await reservation(m.call, r.id);
  assert.equal(aged.pickupDate, D(0));
  assert.equal(aged.status, "confirmed");
  const { loans: [l] } = ok(await checkout(admin, m, [it]), "checkout of the approved reservation");
  assert.equal(l.reservationId, r.id);
  assert.equal(l.dueDate, D(1));
  assert.equal((await loan(m.call, l.id)).canExtend, false);
  refused(await m.call("POST", `/api/loans/${l.id}/extend`), 409, "a member extending a high-value loan");
  assert.equal((await loan(m.call, l.id)).dueDate, D(1));
});

// ── Last: a full sync deactivates whoever the file leaves out ───────────

test("AC-30 a full-sync import that omits a member with an open loan deactivates the account and keeps the loan", async () => {
  const [gone, stays] = await members(2);
  const it = await item();
  const [l] = await lend(gone, it);
  // The file is everyone who is active now, except the one member.
  const everyone = ok(await admin("GET", "/api/members"), "members").members.filter((x) => x.active && x.id !== gone.id);
  assert.ok(everyone.some((x) => x.id === stays.id));
  const preview = ok(await admin("POST", "/api/members/import/preview", { csv: csvOf(everyone), fullSync: true }), "preview");
  const leaving = preview.toDeactivate.map((x) => x.memberNumber);
  assert.ok(leaving.includes(gone.memberNumber), "the omitted member is not listed to deactivate");
  assert.ok(!leaving.includes(stays.memberNumber), "a member in the file is listed to deactivate");
  assert.equal(preview.toCreate.length, 0);
  assert.equal((await memberRecord(gone.id)).active, true, "the preview already deactivated the member");
  ok(await admin("POST", `/api/members/import/${preview.importId}/confirm`), "confirm");
  assert.equal((await memberRecord(gone.id)).active, false);
  refused(await gone.call("GET", "/api/me"), 401, "the deactivated member's session");
  ok(await stays.call("GET", "/api/me"), "a member who was in the file");
  ok(await admin("GET", "/api/me"), "the admin who ran the import");
  const open = ok(await admin("GET", `/api/loans?memberId=${gone.id}`), "the member's loans").loans;
  assert.equal(open.find((x) => x.id === l.id)?.status, "on_loan", "the open loan is gone or closed");
  assert.equal(ok(await giveBack(it), "a return for a deactivated member").loan.status, "returned");
});
