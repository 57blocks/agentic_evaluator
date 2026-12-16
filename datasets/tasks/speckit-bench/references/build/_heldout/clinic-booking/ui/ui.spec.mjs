// Held-out UI tests for clinic-booking (Oakmere Clinics), against the running build
// (baseURL is the web app, API_URL the API). Elements are found only by the
// data-testid anchors and routes UI_CONTRACT.md fixes; data is made through the
// contract's endpoints; no assertion depends on wording. Any build that honours
// the contracts can pass.
//
// After an action the test waits for the API to show its effect and only then
// looks at the page again (a page may update optimistically or only after the
// server answers; both are fine). Checkboxes are clicked, never check()ed.
// A form that must refuse a value may do so with its error anchor, with the
// browser's own validation, or by not letting the button be pressed.
// The points where the PRD contradicts itself or is open are not tested: see
// README.md next to the API tests.
import { test, expect, request } from "@playwright/test";

const API = process.env.API_URL;
const ADMIN_USERNAME = process.env.SEED_ADMIN_USERNAME ?? "admin";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "Oakmere-Admin-1";
const PW0 = "Initial-pass-1";
const PW = "Changed-pass-2";
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const tid = (id) => `[data-testid="${id}"]`;
const at = (iso) => new Date(iso).getTime();
function once(fn) {
  let p;
  return () => (p ??= fn().catch((e) => { p = undefined; throw e; }));
}

/**
 * Press a form's button while the form holds a value it must refuse. The refusal may be the form's
 * error anchor, the browser's own validation on the field, or a button that cannot be pressed.
 */
async function pressExpectRefused(page, { button, error, field, within = page }) {
  const b = within.locator(tid(button));
  await expect(b).toBeVisible();
  if (await b.isEnabled()) await b.click();
  await expect.poll(async () =>
    (await page.locator(tid(error)).isVisible()) ||
    (field ? await field.evaluate((el) => !el.checkValidity()) : false) ||
    (await b.isDisabled()), { timeout: 5000 }).toBe(true);
}
/** An id, safe inside a RegExp. */
const rx = (id) => String(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── API helpers ─────────────────────────────────────────────────────────

async function call(ctx, method, path, data) {
  const res = await ctx.fetch(new URL(path, API).toString(), { method, data });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}
const anonymous = once(() => request.newContext());
const timeZone = once(async () => (await call(await anonymous(), "GET", "/api/config")).timeZone);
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
/** A session of `duration` minutes starting `from` to `to` minutes from now (negative = ago), within one clinic-local date. */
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

/** Sign a back-office account in over the API: the session as an API context and as browser storage state. */
async function staffSession(username, password, firstTime = false) {
  const api = await request.newContext();
  await call(api, "POST", "/api/auth/login", { username, password });
  if (firstTime) await call(api, "POST", "/api/auth/change-password", { currentPassword: password, newPassword: PW });
  return { api, state: await api.storageState() };
}
const admin = once(() => staffSession(ADMIN_USERNAME, ADMIN_PASSWORD)); // the seeded head-office admin
const departments = once(async () => Object.fromEntries((await call((await admin()).api, "GET", "/api/departments")).departments.map((d) => [d.code, d])));
const ALWAYS_OPEN = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, { open: "00:00", close: "23:59" }]));
/** A clinic that is always open, with its manager and one front-desk account, all signed in. */
async function newSite() {
  const adm = (await admin()).api;
  const depts = await departments();
  const clinic = await call(adm, "POST", "/api/clinics", {
    name: `UI Clinic ${uid()}`, address: `${Math.floor(Math.random() * 900) + 1} Mill Lane`, latitude: 52.2, longitude: 0.12, phone: "01223900200",
    openingHours: ALWAYS_OPEN, departmentIds: Object.values(depts).map((d) => d.id),
  });
  const mgrName = `mgr-${uid()}`;
  const mgrAccount = await call(adm, "POST", "/api/accounts", { role: "clinic_manager", username: mgrName, displayName: "Morgan Manager", initialPassword: PW0, clinicId: clinic.id });
  const mgr = { id: mgrAccount.id, username: mgrName, ...(await staffSession(mgrName, PW0, true)) };
  const fdName = `fd-${uid()}`;
  const fdAccount = await call(mgr.api, "POST", `/api/clinics/${clinic.id}/front-desk-accounts`, { username: fdName, displayName: "Frankie Desk", initialPassword: PW0 });
  const fd = { id: fdAccount.id, username: fdName, ...(await staffSession(fdName, PW0, true)) };
  return { clinic, mgr, fd };
}
// Two clinics shared by the file, built on first use. Every test still makes its own doctors, sessions and patients.
const siteA = once(newSite);
const siteB = once(newSite);

async function newDoctor({ dept = "general-practice", signIn = false } = {}) {
  const depts = await departments();
  const username = `doc-${uid()}`;
  const r = await call((await admin()).api, "POST", "/api/doctors", { name: `Dr Page ${uid()}`, title: "GP", departmentId: depts[dept].id, bio: `Bio ${uid()}`, specialities: "General.", username, initialPassword: PW0 });
  return { id: r.doctor.id, name: r.doctor.name, username, departmentId: depts[dept].id, ...(signIn ? await staffSession(username, PW0, true) : {}) };
}
const staffSlots = async (site, doctorId, date) => (await call(site.mgr.api, "GET", `/api/clinics/${site.clinic.id}/slots?doctorId=${doctorId}&date=${date}`)).slots.sort((a, b) => at(a.startsAt) - at(b.startsAt));
/**
 * A new doctor linked to `site` with one session: `days` ahead at `start`, or with `near: [from, to]` today,
 * starting that many minutes from now. The slot length is always one every reading of the PRD allows.
 */
async function doctorDay(site, { days = 3, start = "09:00", near, slots = 1, slotMinutes = 30, capacity = 1, dept, signIn, doctor, session = true } = {}) {
  doctor ??= await newDoctor({ dept, signIn });
  await call(site.mgr.api, "PUT", `/api/clinics/${site.clinic.id}/doctors/${doctor.id}`, { slotMinutes, capacityPerSlot: capacity });
  const when = near ? await window(near[0], near[1], slots * slotMinutes) : { date: await dateIn(days), startTime: start, endTime: addMinutes(start, slots * slotMinutes) };
  if (!session) return { doctor, date: when.date, when };
  const made = await call(site.mgr.api, "POST", `/api/clinics/${site.clinic.id}/sessions`, { doctorId: doctor.id, ...when, period: periodOf(when.startTime) });
  return { doctor, session: made, date: when.date, slots: await staffSlots(site, doctor.id, when.date) };
}

const newPhone = () => `07${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
const masked = (phone) => `${phone.slice(0, 3)}****${phone.slice(7)}`; // DEC-007
async function codeFor(phone) {
  const { texts } = await call(await anonymous(), "GET", `/api/dev/outbox?to=${encodeURIComponent(phone)}`);
  const codes = texts.filter((t) => t.type === "sign_in_code" && t.to === phone);
  expect(codes.length, `sign-in codes in the outbox for ${phone}`).toBeGreaterThan(0);
  return codes[codes.length - 1].code;
}
const visitorInput = (extra = {}) => ({ name: `Vis${uid().slice(-6)} Fam${uid().slice(-6)}`, sex: "female", dateOfBirth: "1990-04-12", relationship: "other", ...extra });
/** A signed-in patient with a new phone number and `visitors` visitors: { phone, id, api, state, visitors, visitor }. */
async function patient({ visitors = 1 } = {}) {
  const phone = newPhone();
  const api = await request.newContext();
  await call(api, "POST", "/api/auth/request-code", { phone });
  const { account } = await call(api, "POST", "/api/auth/verify-code", { phone, code: await codeFor(phone) });
  const made = [];
  for (let i = 0; i < visitors; i++) made.push(await call(api, "POST", "/api/visitors", visitorInput({ relationship: i === 0 ? "self" : "other" })));
  return { phone, id: account.id, api, state: await api.storageState(), visitors: made, visitor: made[0] };
}
const book = (p, slotId, visitorId = p.visitor.id, extra = {}) => call(p.api, "POST", "/api/appointments", { slotId, visitorId, noticeAccepted: true, ...extra });
const appointment = (who, id) => call(who.api, "GET", `/api/appointments/${id}`);
const upcoming = async (p) => (await call(p.api, "GET", "/api/appointments")).appointments;
const onBehalf = (site, body) => call(site.fd.api, "POST", `/api/clinics/${site.clinic.id}/appointments`, body);
/** A patient whose online booking is restricted: three no-shows today, booked on their behalf into a slot that has started (DEC-010) and marked by hand. */
async function restrictedPatient(site) {
  const p = await patient({ visitors: 3 });
  const day = await doctorDay(site, { near: [-2, -2], slotMinutes: 10, capacity: 5 });
  for (const v of p.visitors) {
    const a = await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: v.id });
    await call(site.fd.api, "POST", `/api/appointments/${a.id}/no-show`);
  }
  expect((await call(p.api, "GET", "/api/me")).restriction, "three no-shows restrict the account").not.toBeNull();
  return p;
}

/** A page signed in as `who` (a patient() or a back-office session). */
async function pageAs(browser, who) {
  const context = await browser.newContext({ storageState: who.state, baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  page.on("dialog", (d) => d.accept()); // an "are you sure?" is the browser's confirm() (UI_CONTRACT)
  return page;
}
const slotPage = (site, day) => `/clinics/${site.clinic.id}/doctors/${day.doctor.id}/slots?date=${day.date}`;
const slotCell = (page, slot) => page.locator(`${tid("slot-cell")}[data-slot-id="${slot.id}"]`);

// ── Signing in ──────────────────────────────────────────────────────────

test("A signed-out visitor is sent to the patient sign-in page, or to the back-office sign-in page from a back-office route.", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(tid("signin-phone-input"))).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto("/clinic/today");
  await expect(page.locator(tid("staff-username-input"))).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/sign-in/);
});

test("AC-001 a new phone number signs in on the page with the texted code and lands on Home.", async ({ page }) => {
  const phone = newPhone();
  await page.goto("/sign-in");
  await page.locator(tid("signin-phone-input")).fill(phone);
  await page.locator(tid("signin-send-code-button")).click();
  await expect(page.locator(tid("signin-code-sent"))).toBeVisible();
  let code;
  await expect.poll(async () => {
    const { texts } = await call(await anonymous(), "GET", `/api/dev/outbox?to=${phone}`);
    code = texts.filter((t) => t.type === "sign_in_code").pop()?.code;
    return Boolean(code);
  }).toBe(true);
  await page.locator(tid("signin-code-input")).fill(code);
  await page.locator(tid("signin-submit-button")).click();
  await expect(page.locator(tid("home-book-link"))).toBeVisible();
  await expect(page.locator(tid("home-no-appointment"))).toBeVisible();
  await expect(page.locator(tid("nav-appointments-link"))).toBeVisible();
  await page.goto("/me");
  await expect(page.locator(tid("me-phone"))).toContainText(phone);
});

test("F-001 a wrong code is refused on the sign-in page and does not sign the visitor in.", async ({ page }) => {
  const phone = newPhone();
  await page.goto("/sign-in");
  await page.locator(tid("signin-phone-input")).fill(phone);
  await page.locator(tid("signin-send-code-button")).click();
  await expect(page.locator(tid("signin-code-sent"))).toBeVisible();
  await expect.poll(async () => (await call(await anonymous(), "GET", `/api/dev/outbox?to=${phone}`)).texts.length).toBe(1);
  const code = await codeFor(phone);
  await page.locator(tid("signin-code-input")).fill(String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
  await page.locator(tid("signin-submit-button")).click();
  await expect(page.locator(tid("signin-error"))).toBeVisible();
  await expect(page.locator(tid("home-book-link"))).toHaveCount(0);
  await page.goto("/appointments");
  await expect(page.locator(tid("signin-phone-input"))).toBeVisible();
});

test("F-012 a new back-office account signs in on the page, is made to change its password and lands on its workspace.", async ({ page }) => {
  const site = await siteA();
  const username = `fd-${uid()}`;
  await call(site.mgr.api, "POST", `/api/clinics/${site.clinic.id}/front-desk-accounts`, { username, displayName: "Page Desk", initialPassword: PW0 });
  await page.goto("/staff/sign-in");
  await page.locator(tid("staff-username-input")).fill(username);
  await page.locator(tid("staff-password-input")).fill("Not-the-pass-9");
  await page.locator(tid("staff-signin-button")).click();
  await expect(page.locator(tid("staff-signin-error"))).toBeVisible();
  await page.locator(tid("staff-password-input")).fill(PW0);
  await page.locator(tid("staff-signin-button")).click();
  await expect(page.locator(tid("new-password-input"))).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/change-password/);
  await page.goto("/clinic/today");
  await expect(page).toHaveURL(/\/staff\/change-password/);
  await page.locator(tid("current-password-input")).fill(PW0);
  await page.locator(tid("new-password-input")).fill(PW);
  await page.locator(tid("change-password-button")).click();
  await expect(page.locator(tid("workspace-booked-count"))).toBeVisible();
  await expect(page).toHaveURL(/\/clinic\/?$/);
  await expect(page.locator(tid("nav-clinic-today-link"))).toBeVisible();
  const fresh = await staffSession(username, PW);
  expect((await call(fresh.api, "GET", "/api/me")).mustChangePassword).toBe(false);
});

test("F-012 a page that is not for the signed-in role shows the forbidden notice and none of its content.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const asPatient = await pageAs(browser, p);
  await asPatient.goto("/clinic/today");
  await expect(asPatient.locator(tid("forbidden"))).toBeVisible();
  await expect(asPatient.locator(tid("today-row"))).toHaveCount(0);
  const asDesk = await pageAs(browser, site.fd);
  await asDesk.goto("/admin/rules");
  await expect(asDesk.locator(tid("forbidden"))).toBeVisible();
  await expect(asDesk.locator(tid("rule-input"))).toHaveCount(0);
  await asDesk.goto("/clinic/schedule");
  await expect(asDesk.locator(tid("forbidden"))).toBeVisible();
  await expect(asDesk.locator(tid("session-save-button"))).toHaveCount(0);
  await asDesk.goto("/clinic/today");
  await expect(asDesk.locator(tid("forbidden"))).toHaveCount(0);
  await expect(asDesk.locator(`${tid("today-row")}, ${tid("today-empty")}`).first()).toBeVisible();
});

// ── Patient: finding a slot and booking ─────────────────────────────────

test("F-003 the clinic list finds a clinic by name, and its detail lists the departments and the doctors practising there.", async ({ browser }) => {
  const site = await siteA();
  const day = await doctorDay(site, { session: false });
  const depts = await departments();
  const page = await pageAs(browser, await patient());
  await page.goto("/clinics");
  await page.locator(tid("clinic-search-input")).fill(site.clinic.name);
  const card = page.locator(`${tid("clinic-card")}[data-clinic-id="${site.clinic.id}"]`);
  await expect(card.locator(tid("clinic-card-name"))).toContainText(site.clinic.name);
  await expect(page.locator(tid("clinic-card"))).toHaveCount(1);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/clinics/${rx(site.clinic.id)}$`));
  await expect(page.locator(tid("clinic-name"))).toContainText(site.clinic.name);
  await expect(page.locator(tid("clinic-address"))).toContainText(site.clinic.address);
  await expect(page.locator(tid("department-item"))).toHaveCount(4);
  await expect(page.locator(`${tid("department-item")}[data-department-id="${depts.dental.id}"]`)).toBeVisible();
  await page.locator(`${tid("doctor-card")}[data-doctor-id="${day.doctor.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/clinics/${rx(site.clinic.id)}/doctors/${rx(day.doctor.id)}$`));
  await expect(page.locator(tid("doctor-name"))).toContainText(day.doctor.name);
  await expect(page.locator(tid("doctor-no-dates"))).toBeVisible();
});

test("F-004 the doctor's page links a bookable date to the slot page, where every slot shows its state.", async ({ browser }) => {
  const site = await siteA();
  const day = await doctorDay(site, { days: 4, slots: 3 });
  await book(await patient(), day.slots[0].id);
  const soon = await doctorDay(site, { near: [5, 20], slotMinutes: 10 });
  const page = await pageAs(browser, await patient());
  await page.goto(`/clinics/${site.clinic.id}/doctors/${day.doctor.id}`);
  await expect(page.locator(tid("bookable-date"))).toHaveCount(1);
  await page.locator(`${tid("bookable-date")}[data-date="${day.date}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/clinics/${rx(site.clinic.id)}/doctors/${rx(day.doctor.id)}/slots\\?.*date=${day.date}`));
  await expect(page.locator(tid("slot-cell"))).toHaveCount(3);
  await expect(page.locator(tid("slot-cell")).first()).toHaveAttribute("data-slot-id", day.slots[0].id);
  await expect(slotCell(page, day.slots[0])).toHaveAttribute("data-state", "full");
  await expect(slotCell(page, day.slots[1])).toHaveAttribute("data-state", "bookable");
  await expect(slotCell(page, day.slots[2])).toHaveAttribute("data-state", "bookable");
  await expect(page.locator(`${tid("date-strip-item")}[data-date="${day.date}"]`)).toHaveAttribute("data-selected", "true");
  await expect(page.locator(tid("join-waitlist-button"))).toHaveCount(0);
  await page.goto(slotPage(site, soon));
  await expect(slotCell(page, soon.slots[0])).toHaveAttribute("data-state", "past");
  await page.goto(`/clinics/${site.clinic.id}/doctors/${day.doctor.id}/slots?date=${await dateIn(6)}`);
  await expect(page.locator(tid("slots-empty"))).toBeVisible();
});

test("AC-006 a patient books from the slot page through the confirm page and finds the appointment in My appointments and on Home.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const day = await doctorDay(site, { slots: 2 });
  const page = await pageAs(browser, p);
  await page.goto(slotPage(site, day));
  await slotCell(page, day.slots[1]).click();
  await expect(page).toHaveURL(/\/book\/[^/]+$/);
  await expect(page.locator(tid("confirm-summary"))).toContainText(day.doctor.name);
  await page.locator(tid("confirm-visitor-select")).selectOption(p.visitors[1].id);
  await page.locator(tid("confirm-reason-textarea")).fill("A sore knee.");
  await page.locator(tid("confirm-notice-checkbox")).click();
  await page.locator(tid("confirm-submit-button")).click();
  await expect(page.locator(tid("booking-made"))).toBeVisible();
  await expect(page).toHaveURL(/\/book\/done\/[^/]+$/);
  const [made] = await upcoming(p);
  expect(made).toMatchObject({ status: "booked", source: "patient", visitorId: p.visitors[1].id, reasonForVisit: "A sore knee." });
  expect(at(made.slotStart)).toBe(at(day.slots[1].startsAt));
  await expect(page.locator(tid("booking-made"))).toHaveAttribute("data-appointment-id", made.id);
  await expect(page.locator(tid("booking-made-number"))).toContainText(made.appointmentNo);
  await page.locator(tid("booking-made-view-link")).click();
  await expect(page).toHaveURL(new RegExp(`/appointments/${rx(made.id)}$`));
  await expect(page.locator(tid("appointment-status"))).toHaveAttribute("data-status", "booked");
  await expect(page.locator(tid("appointment-number"))).toContainText(made.appointmentNo);
  await expect(page.locator(tid("appointment-visitor"))).toContainText(p.visitors[1].name);
  await expect(page.locator(tid("appointment-clinic-address"))).toContainText(site.clinic.address);
  await page.goto("/appointments");
  await expect(page.locator(`${tid("appointment-item")}[data-appointment-id="${made.id}"]`)).toHaveAttribute("data-status", "booked");
  await expect(page.locator(tid("appointment-item"))).toHaveCount(1);
  await page.goto("/");
  await expect(page.locator(tid("home-next-appointment"))).toHaveAttribute("data-appointment-id", made.id);
});

test("F-005 the confirm page does not book until the notice is ticked.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const page = await pageAs(browser, p);
  await page.goto(`/book/${encodeURIComponent(day.slots[0].id)}`);
  await page.locator(tid("confirm-visitor-select")).selectOption(p.visitor.id);
  await pressExpectRefused(page, { button: "confirm-submit-button", error: "confirm-error", field: page.locator(tid("confirm-notice-checkbox")) });
  expect(await upcoming(p)).toHaveLength(0);
  await page.locator(tid("confirm-notice-checkbox")).click();
  await page.locator(tid("confirm-submit-button")).click();
  await expect(page.locator(tid("booking-made"))).toBeVisible();
  expect(await upcoming(p)).toHaveLength(1);
});

test("F-005 a child under 14 booked outside paediatrics gets the notice on the confirm page and can still book.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const year = Number((await local()).date.slice(0, 4));
  const child = await call(p.api, "POST", "/api/visitors", visitorInput({ relationship: "child", dateOfBirth: `${year - 10}-06-15` }));
  const dental = await doctorDay(site, { dept: "dental" });
  const page = await pageAs(browser, p);
  await page.goto(slotPage(site, dental));
  await slotCell(page, dental.slots[0]).click();
  await expect(page).toHaveURL(new RegExp(`/book/${rx(encodeURIComponent(dental.slots[0].id))}`));
  await expect(async () => { // a page may still be settling on its default visitor when the first choice is made
    await page.locator(tid("confirm-visitor-select")).selectOption(child.id);
    await expect(page.locator(tid("child-department-notice"))).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.locator(tid("confirm-visitor-select")).selectOption(p.visitor.id);
  await expect(page.locator(tid("child-department-notice"))).toHaveCount(0);
  await page.locator(tid("confirm-visitor-select")).selectOption(child.id);
  await expect(page.locator(tid("child-department-notice"))).toBeVisible();
  await page.locator(tid("confirm-notice-checkbox")).click();
  await page.locator(tid("confirm-submit-button")).click();
  await expect(page.locator(tid("booking-made"))).toBeVisible();
  expect((await upcoming(p)).map((a) => a.visitorId)).toEqual([child.id]);
});

test("AC-007 when the slot fills before the patient submits, the confirm page says so and offers the waitlist.", async ({ browser }) => {
  const site = await siteA();
  const [p, quicker] = [await patient(), await patient()];
  const day = await doctorDay(site);
  const page = await pageAs(browser, p);
  await page.goto(slotPage(site, day));
  await slotCell(page, day.slots[0]).click();
  await expect(page).toHaveURL(new RegExp(`/book/${rx(encodeURIComponent(day.slots[0].id))}`));
  await page.locator(tid("confirm-visitor-select")).selectOption(p.visitor.id);
  await page.locator(tid("confirm-notice-checkbox")).click();
  await book(quicker, day.slots[0].id);
  await page.locator(tid("confirm-submit-button")).click();
  await expect(page.locator(tid("confirm-error"))).toBeVisible();
  await expect(page.locator(tid("confirm-join-waitlist-link"))).toBeVisible();
  await expect(page.locator(tid("booking-made"))).toHaveCount(0);
  expect(await upcoming(p)).toHaveLength(0);
});

// ── Patient: my appointments ────────────────────────────────────────────

test("AC-011 a patient cancels on the appointment page days before the visit and finds the appointment under Cancelled.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site);
  const a = await book(p, day.slots[0].id);
  const page = await pageAs(browser, p);
  await page.goto(`/appointments/${a.id}`);
  await expect(page.locator(tid("appointment-status"))).toHaveAttribute("data-status", "booked");
  await expect(page.locator(tid("appointment-contact-clinic"))).toHaveCount(0);
  await page.locator(tid("appointment-cancel-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("cancelled");
  await page.reload();
  await expect(page.locator(tid("appointment-status"))).toHaveAttribute("data-status", "cancelled");
  await expect(page.locator(tid("appointment-cancel-button"))).toHaveCount(0);
  await page.goto("/appointments");
  await expect(page.locator(tid("appointments-empty"))).toBeVisible();
  await page.goto("/appointments?tab=cancelled");
  await expect(page.locator(`${tid("appointments-tab")}[data-tab="cancelled"]`)).toHaveAttribute("data-selected", "true");
  await expect(page.locator(`${tid("appointment-item")}[data-appointment-id="${a.id}"]`)).toHaveAttribute("data-status", "cancelled");
});

test("AC-012 less than 2 hours before the visit the appointment page has no cancel or reschedule control and says to contact the clinic.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const soon = await doctorDay(site, { near: [45, 90], slotMinutes: 10 });
  const far = await doctorDay(site, { days: 4 });
  const a = await book(p, soon.slots[0].id);
  const b = await book(p, far.slots[0].id, p.visitors[1].id);
  const page = await pageAs(browser, p);
  await page.goto(`/appointments/${a.id}`);
  await expect(page.locator(tid("appointment-status"))).toHaveAttribute("data-status", "booked");
  await expect(page.locator(tid("appointment-contact-clinic"))).toBeVisible();
  await expect(page.locator(tid("appointment-cancel-button"))).toHaveCount(0);
  await expect(page.locator(tid("appointment-reschedule-link"))).toHaveCount(0);
  await page.goto(`/appointments/${b.id}`);
  await expect(page.locator(tid("appointment-cancel-button"))).toBeVisible();
  await expect(page.locator(tid("appointment-reschedule-link"))).toBeVisible();
  await expect(page.locator(tid("appointment-contact-clinic"))).toHaveCount(0);
});

test("AC-013 a patient reschedules on the page to a free slot of another doctor in the department.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const from = await doctorDay(site, { days: 3 });
  const to = await doctorDay(site, { days: 5, slots: 2 });
  const a = await book(p, from.slots[0].id);
  const page = await pageAs(browser, p);
  await page.goto(`/appointments/${a.id}`);
  await page.locator(tid("appointment-reschedule-link")).click();
  await expect(page).toHaveURL(new RegExp(`/appointments/${rx(a.id)}/reschedule`));
  await page.goto(`/appointments/${a.id}/reschedule?doctorId=${to.doctor.id}&date=${to.date}`);
  await expect(page.locator(tid("reschedule-doctor-select"))).toHaveValue(to.doctor.id);
  await expect(page.locator(tid("reschedule-date-input"))).toHaveValue(to.date);
  await slotCell(page, to.slots[1]).click();
  await expect(slotCell(page, to.slots[1])).toHaveAttribute("data-selected", "true");
  await page.locator(tid("reschedule-submit-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("cancelled");
  const [moved] = await upcoming(p);
  expect(moved).toMatchObject({ status: "booked", rescheduleCount: 1, rescheduledFrom: a.id, doctorId: to.doctor.id });
  expect(at(moved.slotStart)).toBe(at(to.slots[1].startsAt));
  await expect(page).toHaveURL(new RegExp(`/appointments/${rx(moved.id)}$`));
  await expect(page.locator(tid("appointment-status"))).toHaveAttribute("data-status", "booked");
});

// ── Patient: visitors, waitlists, restriction, settings ─────────────────

test("F-002 a patient adds a visitor on the form, and a 1-character name is refused.", async ({ browser }) => {
  const p = await patient({ visitors: 0 });
  const name = `Page Visitor${uid().slice(-5)}`;
  const page = await pageAs(browser, p);
  await page.goto("/visitors");
  await page.locator(tid("visitor-add-link")).click();
  await expect(page).toHaveURL(/\/visitors\/new$/);
  await page.locator(tid("visitor-name-input")).fill("A");
  await page.locator(tid("visitor-sex-select")).selectOption("male");
  await page.locator(tid("visitor-dob-input")).fill("1984-03-09");
  await page.locator(tid("visitor-relationship-select")).selectOption("self");
  await pressExpectRefused(page, { button: "visitor-save-button", error: "visitor-form-error", field: page.locator(tid("visitor-name-input")) });
  expect((await call(p.api, "GET", "/api/visitors")).visitors).toHaveLength(0);
  await page.locator(tid("visitor-name-input")).fill(name);
  await page.locator(tid("visitor-save-button")).click();
  await expect(page).toHaveURL(/\/visitors$/);
  const { visitors } = await call(p.api, "GET", "/api/visitors");
  expect(visitors).toHaveLength(1);
  expect(visitors[0]).toMatchObject({ name, sex: "male", dateOfBirth: "1984-03-09", relationship: "self" });
  await expect(page.locator(`${tid("visitor-item")}[data-visitor-id="${visitors[0].id}"]`).locator(tid("visitor-item-name"))).toContainText(name);
});

test("AC-005 deleting a visitor who has a booked appointment is refused on the Visitors page with a reason.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const day = await doctorDay(site);
  await book(p, day.slots[0].id);
  const page = await pageAs(browser, p);
  await page.goto("/visitors");
  const item = (v) => page.locator(`${tid("visitor-item")}[data-visitor-id="${v.id}"]`);
  await expect(page.locator(tid("visitor-item"))).toHaveCount(2);
  await item(p.visitors[0]).locator(tid("visitor-delete-button")).click();
  await expect(page.locator(tid("visitors-error"))).toBeVisible();
  expect((await call(p.api, "GET", "/api/visitors")).visitors).toHaveLength(2);
  await item(p.visitors[1]).locator(tid("visitor-delete-button")).click();
  await expect.poll(async () => (await call(p.api, "GET", "/api/visitors")).visitors.map((v) => v.id)).toEqual([p.visitors[0].id]);
  await page.reload();
  await expect(page.locator(tid("visitor-item"))).toHaveCount(1);
  await expect(item(p.visitors[0])).toBeVisible();
});

test("AC-016 a patient joins the waitlist of a doctor's full day from the slot page and sees the entry waiting.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { days: 4 });
  await book(await patient(), day.slots[0].id);
  const page = await pageAs(browser, p);
  await page.goto(slotPage(site, day));
  await expect(slotCell(page, day.slots[0])).toHaveAttribute("data-state", "full");
  await page.locator(tid("join-waitlist-button")).click();
  await expect(page).toHaveURL(new RegExp(`/clinics/${rx(site.clinic.id)}/doctors/${rx(day.doctor.id)}/waitlist\\?.*date=${day.date}`));
  await page.locator(tid("waitlist-visitor-select")).selectOption(p.visitor.id);
  for (const period of ["morning", "afternoon", "evening"]) { // only the morning ticked, whatever the form starts with
    const box = page.locator(`${tid("waitlist-period-checkbox")}[data-period="${period}"]`);
    if ((await box.isChecked()) !== (period === "morning")) await box.click();
  }
  await page.locator(tid("waitlist-submit-button")).click();
  await expect.poll(async () => (await call(p.api, "GET", "/api/waitlist")).entries.length).toBe(1);
  const [entry] = (await call(p.api, "GET", "/api/waitlist")).entries;
  expect(entry).toMatchObject({ status: "waiting", doctorId: day.doctor.id, date: day.date, visitorId: p.visitor.id, acceptedPeriods: ["morning"] });
  await expect(page).toHaveURL(/\/waitlists$/);
  await expect(page.locator(`${tid("waitlist-item")}[data-entry-id="${entry.id}"]`)).toHaveAttribute("data-status", "waiting");
  await expect(page.locator(`${tid("waitlist-item")}[data-entry-id="${entry.id}"]`).locator(tid("waitlist-withdraw-button"))).toBeVisible();
});

test("AC-018 a patient takes an offered place on My waitlists and the entry is converted into an appointment.", async ({ browser }) => {
  test.skip(await overnight(), "the PRD leaves open what happens to a place freed between 22:00 and 08:00 (open question 2); this test only runs by day, clinic time");
  const site = await siteA();
  const [holder, p] = [await patient(), await patient()];
  const day = await doctorDay(site, { days: 4 });
  const held = await book(holder, day.slots[0].id);
  const entry = await call(p.api, "POST", "/api/waitlist", { clinicId: site.clinic.id, doctorId: day.doctor.id, date: day.date, visitorId: p.visitor.id, acceptedPeriods: ["morning", "afternoon", "evening"] });
  const page = await pageAs(browser, p);
  await page.goto("/waitlists");
  const item = page.locator(`${tid("waitlist-item")}[data-entry-id="${entry.id}"]`);
  await expect(item).toHaveAttribute("data-status", "waiting");
  await expect(item.locator(tid("waitlist-confirm-button"))).toHaveCount(0);
  await call(holder.api, "POST", `/api/appointments/${held.id}/cancel`);
  await page.reload();
  await expect(item).toHaveAttribute("data-status", "offered");
  await expect(item.locator(tid("waitlist-offer-deadline"))).toBeVisible();
  await item.locator(tid("waitlist-confirm-button")).click();
  await expect.poll(async () => (await call(p.api, "GET", "/api/waitlist")).entries[0].status).toBe("converted");
  const [made] = await upcoming(p);
  expect(made).toMatchObject({ status: "booked", source: "from_waitlist", doctorId: day.doctor.id });
  await page.reload();
  await expect(item).toHaveAttribute("data-status", "converted");
  await page.goto("/appointments");
  await expect(page.locator(`${tid("appointment-item")}[data-appointment-id="${made.id}"]`)).toBeVisible();
});

test("AC-026 a restricted patient sees the restriction and when it ends on the slot page, no waitlist button, and the no-show count in My appointments.", async ({ browser }) => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const { restriction } = await call(p.api, "GET", "/api/me");
  const full = await doctorDay(site, { days: 4 });
  await book(await patient(), full.slots[0].id);
  const page = await pageAs(browser, p);
  await page.goto(slotPage(site, full));
  await expect(page.locator(tid("restriction-notice"))).toBeVisible();
  expect(at(await page.locator(tid("restriction-notice")).getAttribute("data-until"))).toBe(at(restriction.until));
  await expect(slotCell(page, full.slots[0])).toHaveAttribute("data-state", "full");
  await expect(page.locator(tid("join-waitlist-button"))).toHaveCount(0);
  await page.goto("/appointments");
  await expect(page.locator(tid("no-show-count"))).toContainText("3");

  const free = await patient();
  const other = await pageAs(browser, free);
  await other.goto(slotPage(site, full));
  await expect(other.locator(tid("join-waitlist-button"))).toBeVisible();
  await expect(other.locator(tid("restriction-notice"))).toHaveCount(0);
});

test("AC-039 the reminder switch on Me is saved as soon as it is changed.", async ({ browser }) => {
  const p = await patient();
  const page = await pageAs(browser, p);
  await page.goto("/me");
  await expect(page.locator(tid("me-phone"))).toContainText(p.phone);
  await expect(page.locator(tid("me-reminder-toggle"))).toBeChecked();
  await page.locator(tid("me-reminder-toggle")).click(); // not uncheck(): a page may untick the box only once the server has answered
  await expect.poll(async () => (await call(p.api, "GET", "/api/me")).reminderTexts).toBe(false);
  await page.reload();
  await expect(page.locator(tid("me-reminder-toggle"))).not.toBeChecked();
  await page.locator(tid("me-visitors-link")).click();
  await expect(page).toHaveURL(/\/visitors$/);
});

// ── Front desk ──────────────────────────────────────────────────────────

const todayRow = (page, a) => page.locator(`${tid("today-row")}[data-appointment-id="${a.id}"]`);

test("AC-022 front desk checks a patient in on Today's appointments.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10 });
  const a = await book(p, day.slots[0].id);
  const page = await pageAs(browser, site.fd);
  await page.goto("/clinic/today");
  await expect(todayRow(page, a)).toHaveAttribute("data-status", "booked");
  await expect(todayRow(page, a).locator(tid("today-visitor-name"))).toContainText(p.visitor.name);
  await todayRow(page, a).locator(tid("check-in-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("checked_in");
  await page.reload();
  await expect(todayRow(page, a)).toHaveAttribute("data-status", "checked_in");
  await expect(todayRow(page, a).locator(tid("check-in-button"))).toHaveCount(0);
  await page.locator(tid("today-doctor-filter")).selectOption(day.doctor.id);
  await expect(page.locator(tid("today-row"))).toHaveCount(1);
});

test("F-009 front desk cancels on Today's appointments with a reason, and the reason other needs a note.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10 });
  const a = await book(p, day.slots[0].id);
  const page = await pageAs(browser, site.fd);
  await page.goto("/clinic/today");
  await todayRow(page, a).locator(tid("cancel-button")).click();
  await page.locator(tid("cancel-reason-select")).selectOption("other");
  await pressExpectRefused(page, { button: "cancel-confirm-button", error: "cancel-error", field: page.locator(tid("cancel-note-input")) });
  expect((await appointment(p, a.id)).status).toBe("booked");
  await page.locator(tid("cancel-note-input")).fill("Booked with the wrong doctor.");
  await page.locator(tid("cancel-confirm-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("cancelled");
  expect(await appointment(site.fd, a.id)).toMatchObject({ cancelReason: "other", cancelNote: "Booked with the wrong doctor.", cancelledBy: "front_desk" });
  await page.reload();
  await page.locator(tid("today-doctor-filter")).selectOption(day.doctor.id);
  await expect(todayRow(page, a).or(page.locator(tid("today-empty"))).first()).toBeVisible();
  if (await todayRow(page, a).count()) await expect(todayRow(page, a)).toHaveAttribute("data-status", "cancelled");
});

test("AC-042 Show full number replaces the masked phone number in Today's appointments.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10 });
  const a = await book(p, day.slots[0].id);
  const page = await pageAs(browser, site.fd);
  await page.goto("/clinic/today");
  const phone = todayRow(page, a).locator(tid("today-phone"));
  await expect(phone).toContainText(masked(p.phone));
  expect(await todayRow(page, a).innerText()).not.toContain(p.phone);
  await todayRow(page, a).locator(tid("show-full-number-button")).click();
  await expect(phone).toContainText(p.phone);
});

test("AC-024 front desk marks a no-show by hand on Today's appointments and then late-checks the patient in.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient();
  const day = await doctorDay(site, { near: [-2, -2], slotMinutes: 10 });
  const a = await onBehalf(site, { phone: p.phone, slotId: day.slots[0].id, visitorId: p.visitor.id });
  const page = await pageAs(browser, site.fd);
  await page.goto("/clinic/today");
  await expect(todayRow(page, a)).toHaveAttribute("data-status", "booked");
  await todayRow(page, a).locator(tid("mark-no-show-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("no_show");
  expect((await call(p.api, "GET", "/api/me")).noShowCount).toBe(1);
  await page.reload();
  await expect(todayRow(page, a)).toHaveAttribute("data-status", "no_show");
  await todayRow(page, a).locator(tid("check-in-button")).click();
  await expect.poll(async () => (await appointment(p, a.id)).status).toBe("checked_in");
  expect((await call(p.api, "GET", "/api/me")).noShowCount).toBe(0);
  await page.reload();
  await expect(todayRow(page, a)).toHaveAttribute("data-status", "checked_in");
});

test("F-009 front desk books for a patient on the Book for a patient page.", async ({ browser }) => {
  const site = await siteA();
  const p = await patient({ visitors: 2 });
  const day = await doctorDay(site, { days: 4, slots: 2 });
  const page = await pageAs(browser, site.fd);
  await page.goto("/clinic/book");
  await page.locator(tid("behalf-phone-input")).fill(p.phone);
  await page.locator(tid("behalf-find-button")).click();
  await expect(page.locator(tid("behalf-patient"))).toHaveAttribute("data-new", "false");
  await expect(page.locator(tid("behalf-elsewhere-count"))).toContainText("0");
  await page.locator(tid("behalf-visitor-select")).selectOption(p.visitors[1].id);
  await page.locator(tid("behalf-doctor-select")).selectOption(day.doctor.id);
  await page.locator(tid("behalf-date-input")).fill(day.date);
  await expect(page.locator(tid("behalf-slot"))).toHaveCount(2);
  const slot = page.locator(`${tid("behalf-slot")}[data-slot-id="${day.slots[1].id}"]`);
  await expect(slot).toHaveAttribute("data-free", "1");
  await slot.click();
  await expect(slot).toHaveAttribute("data-selected", "true");
  await page.locator(tid("behalf-submit-button")).click();
  await expect(page.locator(tid("behalf-done"))).toBeVisible();
  const [made] = await upcoming(p);
  expect(made).toMatchObject({ status: "booked", source: "front_desk", visitorId: p.visitors[1].id, doctorId: day.doctor.id });
  expect(at(made.slotStart)).toBe(at(day.slots[1].startsAt));
  await expect(page.locator(tid("behalf-done"))).toHaveAttribute("data-appointment-id", made.id);
});

// ── Doctor ──────────────────────────────────────────────────────────────

test("AC-029 the doctor starts and completes visits on Today's patients, and cannot start a second while one is in visit.", async ({ browser }) => {
  const site = await siteA();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10, capacity: 3, signIn: true });
  const [p1, p2, p3] = [await patient(), await patient(), await patient()];
  const made = [];
  for (const p of [p1, p2, p3]) made.push(await book(p, day.slots[0].id));
  for (const a of made.slice(0, 2)) await call(site.fd.api, "POST", `/api/appointments/${a.id}/check-in`);
  const page = await pageAs(browser, day.doctor);
  await page.goto("/doctor/today");
  const row = (a) => page.locator(`${tid("doctor-appointment-row")}[data-appointment-id="${a.id}"]`);
  await expect(page.locator(tid("doctor-appointment-row"))).toHaveCount(3);
  await expect(row(made[0])).toHaveAttribute("data-status", "checked_in");
  await expect(row(made[2])).toHaveAttribute("data-status", "booked");
  await expect(page.locator(tid("doctor-appointment-row")).last()).toHaveAttribute("data-appointment-id", made[2].id); // not checked in: last in the slot
  await expect(row(made[2]).locator(tid("start-visit-button"))).toHaveCount(0);
  await row(made[0]).locator(tid("start-visit-button")).click();
  await expect.poll(async () => (await appointment(p1, made[0].id)).status).toBe("in_visit");
  await page.reload();
  await expect(row(made[0])).toHaveAttribute("data-status", "in_visit");
  await pressExpectRefused(page, { button: "start-visit-button", error: "doctor-today-error", within: row(made[1]) });
  expect((await appointment(p2, made[1].id)).status).toBe("checked_in");
  await row(made[0]).locator(tid("complete-visit-button")).click();
  await expect.poll(async () => (await appointment(p1, made[0].id)).status).toBe("completed");
  await page.reload();
  await expect(row(made[0])).toHaveAttribute("data-status", "completed");
  await row(made[1]).locator(tid("start-visit-button")).click();
  await expect.poll(async () => (await appointment(p2, made[1].id)).status).toBe("in_visit");
});

test("AC-041 the doctor's appointment page shows the visitor's name, sex, age and reason, and no phone number or ID number.", async ({ browser }) => {
  const site = await siteA();
  const day = await doctorDay(site, { near: [35, 50], slotMinutes: 10, signIn: true });
  const p = await patient({ visitors: 0 });
  const idNumber = `ID${uid()}`;
  const v = await call(p.api, "POST", "/api/visitors", visitorInput({ sex: "male", dateOfBirth: "2000-01-01", idType: "passport", idNumber }));
  const a = await book(p, day.slots[0].id, v.id, { reasonForVisit: "Persistent cough." });
  const age = Number((await local()).date.slice(0, 4)) - 2000;
  const page = await pageAs(browser, day.doctor);
  await page.goto("/doctor/today");
  const row = page.locator(`${tid("doctor-appointment-row")}[data-appointment-id="${a.id}"]`);
  await expect(row).toBeVisible();
  const link = row.locator("xpath=descendant-or-self::a[@href]"); // the row is the link, or holds it (it also holds buttons)
  await ((await link.count()) ? link.first() : row).click();
  await expect(page).toHaveURL(new RegExp(`/doctor/appointments/${rx(a.id)}$`));
  await expect(page.locator(tid("doctor-appointment-visitor-name"))).toContainText(v.name);
  await expect(page.locator(tid("doctor-appointment-age"))).toContainText(String(age));
  await expect(page.locator(tid("doctor-appointment-reason"))).toContainText("Persistent cough.");
  await expect(page.locator(tid("doctor-appointment-sex"))).toBeVisible();
  await expect(page.locator(tid("doctor-appointment-past-visits"))).toBeVisible();
  const html = await page.content();
  for (const secret of [p.phone, masked(p.phone), idNumber]) expect(html).not.toContain(secret);
  await page.goto("/doctor/schedule");
  await expect(page.locator(`${tid("doctor-session-item")}[data-session-id="${day.session.id}"]`)).toHaveAttribute("data-date", day.date);
});

// ── Clinic manager ──────────────────────────────────────────────────────

test("F-007 the clinic manager adds a session on the schedule calendar.", async ({ browser }) => {
  const site = await siteA();
  const { doctor, date } = await doctorDay(site, { days: 6, session: false });
  const page = await pageAs(browser, site.mgr);
  await page.goto(`/clinic/schedule?week=${date}`);
  await page.locator(tid("session-doctor-select")).selectOption(doctor.id);
  await page.locator(tid("session-date-input")).fill(date);
  await page.locator(tid("session-period-select")).selectOption("afternoon");
  await page.locator(tid("session-start-input")).fill("14:00");
  await page.locator(tid("session-end-input")).fill("16:00");
  await page.locator(tid("session-save-button")).click();
  const sessions = async () => (await call(site.mgr.api, "GET", `/api/clinics/${site.clinic.id}/sessions?from=${date}&to=${date}&doctorId=${doctor.id}`)).sessions;
  await expect.poll(async () => (await sessions()).length).toBe(1);
  const [made] = await sessions();
  expect(made).toMatchObject({ date, period: "afternoon", startTime: "14:00", endTime: "16:00", status: "normal" });
  await page.goto(`/clinic/schedule?week=${date}`);
  const cell = page.locator(`${tid("schedule-session")}[data-session-id="${made.id}"]`);
  await expect(cell).toHaveAttribute("data-doctor-id", doctor.id);
  await expect(cell).toHaveAttribute("data-date", date);
  await expect(cell).toHaveAttribute("data-period", "afternoon");
  await expect(cell).toHaveAttribute("data-status", "normal");
});

test("AC-030 the schedule form refuses a session that overlaps the doctor's session at another clinic and names that clinic and session.", async ({ browser }) => {
  const a = await siteA();
  const b = await siteB();
  const first = await doctorDay(a, { days: 6, start: "09:00", slots: 4 }); // 09:00-11:00 at the first clinic
  await call(b.mgr.api, "PUT", `/api/clinics/${b.clinic.id}/doctors/${first.doctor.id}`, { slotMinutes: 30 });
  const page = await pageAs(browser, b.mgr);
  await page.goto(`/clinic/schedule?week=${first.date}`);
  await page.locator(tid("session-doctor-select")).selectOption(first.doctor.id);
  await page.locator(tid("session-date-input")).fill(first.date);
  await page.locator(tid("session-period-select")).selectOption("morning");
  await page.locator(tid("session-start-input")).fill("10:00");
  await page.locator(tid("session-end-input")).fill("12:00");
  await page.locator(tid("session-save-button")).click();
  await expect(page.locator(tid("session-error"))).toBeVisible();
  await expect(page.locator(tid("session-conflict"))).toHaveAttribute("data-session-id", first.session.id);
  await expect(page.locator(tid("session-conflict"))).toHaveAttribute("data-clinic-id", a.clinic.id);
  expect((await call(b.mgr.api, "GET", `/api/clinics/${b.clinic.id}/sessions?from=${first.date}&to=${first.date}&doctorId=${first.doctor.id}`)).sessions).toHaveLength(0);
});

test("AC-031 removing a session that has appointments is refused on the calendar with the number affected.", async ({ browser }) => {
  const site = await siteA();
  const day = await doctorDay(site, { days: 6, slots: 3 });
  await book(await patient(), day.slots[0].id);
  await book(await patient(), day.slots[2].id);
  const empty = await doctorDay(site, { days: 6, slots: 2 });
  const page = await pageAs(browser, site.mgr);
  await page.goto(`/clinic/schedule?week=${day.date}`);
  const cell = (s) => page.locator(`${tid("schedule-session")}[data-session-id="${s.id}"]`);
  await cell(day.session).locator(tid("session-remove-button")).click();
  await expect(page.locator(tid("session-error"))).toBeVisible();
  await expect(page.locator(tid("session-affected-count"))).toContainText("2");
  const sessionsOf = async (d) => (await call(site.mgr.api, "GET", `/api/clinics/${site.clinic.id}/sessions?from=${d.date}&to=${d.date}&doctorId=${d.doctor.id}`)).sessions;
  expect(await sessionsOf(day)).toHaveLength(1);
  await cell(empty.session).locator(tid("session-remove-button")).click();
  await expect.poll(async () => (await sessionsOf(empty)).length).toBe(0);
  await page.reload();
  await expect(cell(day.session)).toBeVisible();
  await expect(cell(empty.session)).toHaveCount(0);
});

test("AC-028 the clinic manager lifts a restriction on the no-show list, and must give a reason.", async ({ browser }) => {
  const site = await siteA();
  const p = await restrictedPatient(site);
  const page = await pageAs(browser, site.mgr);
  await page.goto("/clinic/no-shows");
  const row = page.locator(`${tid("restricted-row")}[data-patient-id="${p.id}"]`);
  await expect(row).toBeVisible();
  await pressExpectRefused(page, { button: "lift-button", error: "no-shows-error", field: row.locator(tid("lift-reason-input")), within: row });
  expect((await call(p.api, "GET", "/api/me")).restriction).not.toBeNull();
  await row.locator(tid("lift-reason-input")).fill("The clinic had the wrong times.");
  await row.locator(tid("lift-button")).click();
  await expect.poll(async () => (await call(p.api, "GET", "/api/me")).restriction).toBeNull();
  await page.reload();
  await expect(row).toHaveCount(0);
});

// ── Head office ─────────────────────────────────────────────────────────

test("AC-043 the clinic form refuses to disable a clinic that still has future appointments and shows how many.", async ({ browser }) => {
  const site = await newSite();
  const day = await doctorDay(site, { slots: 2 });
  await book(await patient(), day.slots[0].id);
  await book(await patient(), day.slots[1].id);
  const adm = await admin();
  const page = await pageAs(browser, adm);
  await page.goto("/admin/clinics");
  await expect(page.locator(`${tid("admin-clinic-row")}[data-clinic-id="${site.clinic.id}"]`)).toHaveAttribute("data-status", "open");
  await page.locator(`${tid("admin-clinic-row")}[data-clinic-id="${site.clinic.id}"]`).locator(tid("admin-clinic-edit-link")).click();
  await expect(page).toHaveURL(new RegExp(`/admin/clinics/${rx(site.clinic.id)}/edit$`));
  await expect(page.locator(tid("clinic-form-name-input"))).toHaveValue(site.clinic.name);
  await page.locator(tid("clinic-disable-button")).click();
  await expect(page.locator(tid("clinic-form-error"))).toBeVisible();
  await expect(page.locator(tid("clinic-outstanding-count"))).toContainText("2");
  expect((await call(adm.api, "GET", `/api/clinics/${site.clinic.id}`)).status).toBe("open");
});

test("F-012 the global rules page shows the rules in force, saves a change within range and refuses one outside it.", async ({ browser }) => {
  const adm = await admin();
  const before = await call(adm.api, "GET", "/api/rules");
  const page = await pageAs(browser, adm);
  await page.goto("/admin/rules");
  const rule = (key) => page.locator(`${tid("rule-input")}[data-rule="${key}"]`);
  await expect(page.locator(tid("rule-input"))).toHaveCount(11);
  await expect(rule("noShowWindowDays")).toHaveValue(String(before.noShowWindowDays));
  await expect(rule("waitlistMaxLength")).toHaveValue(String(before.waitlistMaxLength));
  try {
    await rule("noShowWindowDays").fill("120");
    await page.locator(tid("rules-save-button")).click();
    await expect.poll(async () => (await call(adm.api, "GET", "/api/rules")).noShowWindowDays).toBe(120);
    await expect(page.locator(tid("rules-saved"))).toBeVisible();
    await rule("bookingHorizonDays").fill("31");
    await pressExpectRefused(page, { button: "rules-save-button", error: "rules-error", field: rule("bookingHorizonDays") });
    expect((await call(adm.api, "GET", "/api/rules")).bookingHorizonDays).toBe(before.bookingHorizonDays);
  } finally {
    await call(adm.api, "PATCH", "/api/rules", { noShowWindowDays: before.noShowWindowDays, bookingHorizonDays: before.bookingHorizonDays });
  }
});
