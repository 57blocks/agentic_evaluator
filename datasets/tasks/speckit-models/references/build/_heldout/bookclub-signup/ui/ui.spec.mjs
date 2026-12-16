// Held-out UI tests for bookclub-signup (Pagegather), against the running build
// (baseURL is the web page, API_URL the API). Elements are found only by the
// data-testid anchors and routes UI_CONTRACT.md fixes; data is made through the
// contract's endpoints; no assertion depends on wording. Any build that honours
// the contracts can pass.
import { test, expect, request } from "@playwright/test";

const API = process.env.API_URL;
const ORGANIZER = process.env.SEED_ORGANIZER_EMAIL ?? "organizer@pagegather.test";
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const HOUR = 3600_000;
const inHours = (h) => new Date(Date.now() + h * HOUR).toISOString();
const tid = (id) => `[data-testid="${id}"]`;
/** A form refused a value: its error anchor shows, or the browser's own validation holds the field invalid. */
async function expectRefused(page, errorId, inputId) {
  await expect.poll(async () =>
    (await page.locator(tid(errorId)).isVisible()) ||
    (await page.locator(tid(inputId)).evaluate((el) => !el.checkValidity())), { timeout: 5000 }).toBe(true);
}
const localInput = (date) => { // the value an <input type="datetime-local"> takes, in the browser's zone
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
};

async function call(ctx, method, path, data) {
  const res = await ctx.fetch(new URL(path, API).toString(), { method, data });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}
async function tokenFor(email) {
  const anon = await request.newContext();
  await call(anon, "POST", "/api/auth/request-link", { email });
  const { emails } = await call(anon, "GET", `/api/dev/outbox?to=${encodeURIComponent(email)}`);
  await anon.dispose();
  const links = emails.filter((e) => e.type === "sign_in_link");
  return new URL(links[links.length - 1].link, API).searchParams.get("token");
}
/** Sign in over the API; returns the session as an API context and as browser storage state. */
async function session(email) {
  const ctx = await request.newContext();
  await call(ctx, "POST", "/api/auth/verify", { token: await tokenFor(email) });
  return { api: ctx, state: await ctx.storageState() };
}

let org; // one sign-in link for the seeded organizer for the whole file
test.beforeAll(async () => { org = await session(ORGANIZER); });

async function invite() {
  const email = `u-${uid()}@readers.test`;
  const { invited } = await call(org.api, "POST", "/api/members/invitations", { emails: [email] });
  return invited.find((m) => m.email.toLowerCase() === email);
}
async function member() {
  const m = await invite();
  const s = await session(m.email);
  const name = `Reader${uid().slice(-5)} Test`;
  await call(s.api, "PATCH", "/api/me", { displayName: name });
  return { id: m.id, email: m.email, name, ...s };
}
async function meeting({ startsIn = 72, capacity = 5, publish = true, ...extra } = {}) {
  const host = await invite();
  const created = await call(org.api, "POST", "/api/meetings", {
    bookTitle: `UI ${uid()}`, startsAt: inHours(startsIn), durationMinutes: 120, neighbourhood: "Riverside",
    address: "17 Quince Row, top bell", capacity, hostId: host.id, ...extra,
  });
  if (publish) await call(org.api, "POST", `/api/meetings/${created.id}/publish`);
  return { id: created.id, bookTitle: created.bookTitle, host };
}
/** A page signed in as `who` (the organizer or a member()). */
async function pageAs(browser, who) {
  const context = await browser.newContext({ storageState: who.state, baseURL: test.info().project.use.baseURL });
  return context.newPage();
}
const card = (page, id) => page.locator(`${tid("meeting-card")}[data-meeting-id="${id}"]`);

// ── Sign-in ─────────────────────────────────────────────────────────────

test("a signed-out visitor is sent to the sign-in page", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(tid("signin-email-input"))).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("AC-1 the sign-in page confirms the same way for an uninvited email", async ({ page }) => {
  await page.goto("/sign-in");
  await page.locator(tid("signin-email-input")).fill(`nobody-${uid()}@elsewhere.test`);
  await page.locator(tid("signin-submit-button")).click();
  await expect(page.locator(tid("signin-confirmation"))).toBeVisible();
});

test("F-1 opening the emailed link signs the member in; a bad token says so", async ({ page }) => {
  const m = await invite();
  const token = await tokenFor(m.email);
  await page.goto(`/auth/verify?token=${encodeURIComponent(token)}`);
  await expect(page.locator(`${tid("meeting-list")}, ${tid("meetings-empty")}, ${tid("profile-name-input")}`).first()).toBeVisible();
  await page.goto("/profile");
  await expect(page.locator(tid("profile-email"))).toContainText(m.email);

  const fresh = await page.context().browser().newContext({ baseURL: test.info().project.use.baseURL });
  const other = await fresh.newPage();
  await other.goto("/auth/verify?token=not-a-token");
  await expect(other.locator(tid("verify-error"))).toBeVisible();
  await fresh.close();
});

// ── Member pages ────────────────────────────────────────────────────────

test("the upcoming list shows published meetings with seats left, not drafts, and organizer links only to organizers", async ({ browser }) => {
  const who = await member();
  const published = await meeting({ capacity: 6 });
  const draft = await meeting({ publish: false });
  const page = await pageAs(browser, who);
  await page.goto("/");
  await expect(card(page, published.id).locator(tid("meeting-card-title"))).toContainText(published.bookTitle);
  await expect(card(page, published.id).locator(tid("meeting-card-seats"))).toContainText("5");
  await expect(card(page, published.id).locator(tid("meeting-card-status"))).toHaveAttribute("data-status", "none");
  await expect(card(page, draft.id)).toHaveCount(0);
  await expect(page.locator(tid("nav-my-meetings-link"))).toBeVisible();
  await expect(page.locator(tid("new-meeting-button"))).toHaveCount(0);
  await expect(page.locator(tid("nav-members-link"))).toHaveCount(0);

  const orgPage = await pageAs(browser, org);
  await orgPage.goto("/");
  await expect(orgPage.locator(tid("new-meeting-button"))).toBeVisible();
  await expect(orgPage.locator(tid("nav-members-link"))).toBeVisible();
});

test("AC-4/AC-14 signing up on the detail page gives a seat and reveals the address", async ({ browser }) => {
  const who = await member();
  const m = await meeting({ capacity: 4 });
  const page = await pageAs(browser, who);
  await page.goto(`/meetings/${m.id}`);
  await expect(page.locator(tid("meeting-title"))).toContainText(m.bookTitle);
  await expect(page.locator(tid("meeting-neighbourhood"))).toContainText("Riverside");
  await expect(page.locator(tid("meeting-address"))).toHaveCount(0);
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "none");
  await expect(page.locator(tid("meeting-seats"))).toContainText("3");
  await page.locator(tid("signup-button")).click();
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "going");
  await expect(page.locator(tid("meeting-address"))).toContainText("17 Quince Row");
  await expect(page.locator(tid("meeting-seats"))).toContainText("2");
  await expect(page.locator(tid("cancel-signup-button"))).toBeVisible();
  await expect(page.locator(tid("signup-button"))).toHaveCount(0);
  await expect(page.locator(tid("attendee-name")).filter({ hasText: who.name.split(" ")[0] })).toHaveCount(1);

  await page.goto("/");
  await expect(card(page, m.id).locator(tid("meeting-card-status"))).toHaveAttribute("data-status", "going");
});

test("cancelling on the detail page gives the seat back", async ({ browser }) => {
  const who = await member();
  const m = await meeting({ capacity: 4 });
  await call(who.api, "POST", `/api/meetings/${m.id}/signup`);
  const page = await pageAs(browser, who);
  await page.goto(`/meetings/${m.id}`);
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "going");
  page.on("dialog", (d) => d.accept());
  await page.locator(tid("cancel-signup-button")).click();
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "none");
  await expect(page.locator(tid("signup-button"))).toBeVisible();
  await expect(page.locator(tid("meeting-address"))).toHaveCount(0);
  const d = await call(who.api, "GET", `/api/meetings/${m.id}`);
  expect(d.myStatus).toBeNull();
});

test("AC-7 a full meeting offers the waitlist, and shows the position", async ({ browser }) => {
  const [filler, first, who] = [await member(), await member(), await member()];
  const m = await meeting({ capacity: 2 });
  await call(filler.api, "POST", `/api/meetings/${m.id}/signup`);
  await call(first.api, "POST", `/api/meetings/${m.id}/waitlist`);
  const page = await pageAs(browser, who);
  await page.goto(`/meetings/${m.id}`);
  await expect(page.locator(tid("join-waitlist-button"))).toBeVisible();
  await expect(page.locator(tid("signup-button"))).toHaveCount(0);
  await page.locator(tid("join-waitlist-button")).click();
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "waitlisted");
  await expect(page.locator(tid("waitlist-position"))).toContainText("2");
  await expect(page.locator(tid("meeting-address"))).toHaveCount(0);
  page.on("dialog", (d) => d.accept());
  await page.locator(tid("leave-waitlist-button")).click();
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "none");
});

test("AC-5 an overlapping sign-up is refused on the page with a reason", async ({ browser }) => {
  const who = await member();
  const a = await meeting({ startsIn: 900 });
  const b = await meeting({ startsIn: 901 });
  await call(who.api, "POST", `/api/meetings/${a.id}/signup`);
  const page = await pageAs(browser, who);
  await page.goto(`/meetings/${b.id}`);
  await page.locator(tid("signup-button")).click();
  await expect(page.locator(tid("meeting-error"))).toBeVisible();
  await expect(page.locator(tid("meeting-my-status"))).toHaveAttribute("data-status", "none");
});

test("My meetings lists going and waitlisted meetings with their status", async ({ browser }) => {
  const [filler, who] = [await member(), await member()];
  const full = await meeting({ capacity: 2, startsIn: 1000 });
  const open = await meeting({ startsIn: 1010 });
  await call(filler.api, "POST", `/api/meetings/${full.id}/signup`);
  await call(who.api, "POST", `/api/meetings/${full.id}/waitlist`);
  await call(who.api, "POST", `/api/meetings/${open.id}/signup`);
  const page = await pageAs(browser, who);
  await page.goto("/my-meetings");
  await expect(page.locator(`${tid("my-upcoming-item")}[data-meeting-id="${open.id}"]`)).toHaveAttribute("data-status", "going");
  await expect(page.locator(`${tid("my-upcoming-item")}[data-meeting-id="${full.id}"]`)).toHaveAttribute("data-status", "waitlisted");
  await expect(page.locator(tid("my-upcoming-item"))).toHaveCount(2);

  const nobody = await member();
  const empty = await pageAs(browser, nobody);
  await empty.goto("/my-meetings");
  await expect(empty.locator(tid("my-meetings-empty"))).toBeVisible();
});

test("the profile page saves the display name and the notification preference", async ({ browser }) => {
  const who = await member();
  const page = await pageAs(browser, who);
  await page.goto("/profile");
  await expect(page.locator(tid("profile-name-input"))).toHaveValue(who.name);
  await page.locator(tid("profile-name-input")).fill("Quill Fairweather");
  await expect(page.locator(tid("profile-notify-toggle"))).toBeChecked();
  await page.locator(tid("profile-notify-toggle")).click();
  await page.locator(tid("profile-save-button")).click();
  await expect(page.locator(tid("profile-saved"))).toBeVisible();
  const me = await call(who.api, "GET", "/api/me");
  expect(me.displayName).toBe("Quill Fairweather");
  expect(me.notifyNewMeetings).toBe(false);
  await page.reload();
  await expect(page.locator(tid("profile-name-input"))).toHaveValue("Quill Fairweather");
  await expect(page.locator(tid("profile-notify-toggle"))).not.toBeChecked();

  await page.locator(tid("profile-name-input")).fill("Q");
  await page.locator(tid("profile-save-button")).click();
  await expectRefused(page, "profile-error", "profile-name-input");
  expect((await call(who.api, "GET", "/api/me")).displayName).toBe("Quill Fairweather");
});

// ── Organizer pages ─────────────────────────────────────────────────────

test("AC-3 an organizer creates and publishes a meeting from the form", async ({ browser }) => {
  const host = await invite();
  const title = `Form ${uid()}`;
  const page = await pageAs(browser, org);
  await page.goto("/meetings/new");
  await page.locator(tid("meeting-form-title-input")).fill(title);
  await page.locator(tid("meeting-form-author-input")).fill("A. Writer");
  await page.locator(tid("meeting-form-starts-at-input")).fill(localInput(new Date(Date.now() + 1200 * HOUR)));
  await page.locator(tid("meeting-form-neighbourhood-input")).fill("Canal Side");
  await page.locator(tid("meeting-form-address-input")).fill("9 Lock Keeper's Yard");
  await page.locator(tid("meeting-form-capacity-input")).fill("10");
  await page.locator(tid("meeting-form-host-select")).selectOption(host.id);
  await page.locator(tid("meeting-form-publish-button")).click();
  await expect(page).toHaveURL(/\/meetings\/[^/]+$/);
  await expect(page.locator(tid("meeting-title"))).toContainText(title);
  await expect(page.locator(tid("meeting-seats"))).toContainText("9");
  const { meetings } = await call(org.api, "GET", "/api/meetings");
  const made = meetings.find((x) => x.bookTitle === title);
  expect(made?.status).toBe("published");
  expect(made?.capacity).toBe(10);
  await page.goto("/");
  await expect(card(page, made.id)).toBeVisible();
});

test("the form saves a draft, and refuses a capacity of 1 with a reason", async ({ browser }) => {
  const host = await invite();
  const title = `Draft ${uid()}`;
  const page = await pageAs(browser, org);
  await page.goto("/meetings/new");
  await page.locator(tid("meeting-form-title-input")).fill(title);
  await page.locator(tid("meeting-form-starts-at-input")).fill(localInput(new Date(Date.now() + 1300 * HOUR)));
  await page.locator(tid("meeting-form-neighbourhood-input")).fill("Canal Side");
  await page.locator(tid("meeting-form-address-input")).fill("9 Lock Keeper's Yard");
  await page.locator(tid("meeting-form-host-select")).selectOption(host.id);
  await page.locator(tid("meeting-form-capacity-input")).fill("1");
  await page.locator(tid("meeting-form-save-button")).click();
  await expectRefused(page, "meeting-form-error", "meeting-form-capacity-input");
  let all = (await call(org.api, "GET", "/api/meetings?scope=all")).meetings;
  expect(all.some((x) => x.bookTitle === title)).toBe(false);
  await page.locator(tid("meeting-form-capacity-input")).fill("6");
  await page.locator(tid("meeting-form-save-button")).click();
  await expect(page).toHaveURL(/\/meetings\/[^/]+$/);
  all = (await call(org.api, "GET", "/api/meetings?scope=all")).meetings;
  expect(all.find((x) => x.bookTitle === title)?.status).toBe("draft");
});

test("AC-12 the edit page refuses a capacity below the number going", async ({ browser }) => {
  const [a, b] = [await member(), await member()];
  const m = await meeting({ capacity: 6 });
  await call(a.api, "POST", `/api/meetings/${m.id}/signup`);
  await call(b.api, "POST", `/api/meetings/${m.id}/signup`);
  const page = await pageAs(browser, org);
  await page.goto(`/meetings/${m.id}/edit`);
  await expect(page.locator(tid("meeting-form-capacity-input"))).toHaveValue("6");
  await page.locator(tid("meeting-form-capacity-input")).fill("2");
  await page.locator(tid("meeting-form-save-button")).click();
  await expect(page.locator(tid("meeting-form-error"))).toBeVisible();
  expect((await call(org.api, "GET", `/api/meetings/${m.id}`)).capacity).toBe(6);
});

test("the attendees page lists going and waitlist in order; removing passes the seat on", async ({ browser }) => {
  const [goer, w1, w2] = [await member(), await member(), await member()];
  const m = await meeting({ capacity: 2 });
  await call(goer.api, "POST", `/api/meetings/${m.id}/signup`);
  await call(w1.api, "POST", `/api/meetings/${m.id}/waitlist`);
  await call(w2.api, "POST", `/api/meetings/${m.id}/waitlist`);
  const page = await pageAs(browser, org);
  await page.goto(`/meetings/${m.id}/attendees`);
  const goingRow = (id) => page.locator(`${tid("going-row")}[data-member-id="${id}"]`);
  await expect(goingRow(goer.id)).toBeVisible();
  await expect(goingRow(m.host.id)).toBeVisible();
  await expect(page.locator(tid("waitlist-row"))).toHaveCount(2);
  await expect(page.locator(tid("waitlist-row")).first()).toHaveAttribute("data-member-id", w1.id);
  page.on("dialog", (d) => d.accept());
  await goingRow(goer.id).locator(tid("remove-attendee-button")).click();
  await expect(goingRow(goer.id)).toHaveCount(0);
  await expect(goingRow(w1.id)).toBeVisible();
  await expect(page.locator(tid("waitlist-row"))).toHaveCount(1);
  await expect(page.locator(tid("waitlist-row")).first()).toHaveAttribute("data-member-id", w2.id);
});

test("F-6 ticking attendance on the attendees page is kept", async ({ browser }) => {
  const goer = await member();
  const m = await meeting({ startsIn: 0.5, signupClosesAt: inHours(0.4) });
  await call(goer.api, "POST", `/api/meetings/${m.id}/signup`);
  const page = await pageAs(browser, org);
  await page.goto(`/meetings/${m.id}/attendees`);
  const toggle = page.locator(`${tid("going-row")}[data-member-id="${goer.id}"]`).locator(tid("attendance-toggle"));
  await expect(toggle).not.toBeChecked();
  await toggle.click(); // not check(): a page may tick the box only once the server has answered
  await expect.poll(async () => (await call(org.api, "GET", `/api/meetings/${m.id}/attendees`)).going.find((g) => g.memberId === goer.id)?.attended).toBe(true);
  await page.reload();
  await expect(toggle).toBeChecked();
});

test("F-8 the members page invites by email; a member is told the page is for organizers", async ({ browser }) => {
  const email = `invited-${uid()}@readers.test`;
  const page = await pageAs(browser, org);
  await page.goto("/members");
  await expect(page.locator(tid("member-row")).first()).toBeVisible();
  await page.locator(tid("invite-emails-input")).fill(email);
  await page.locator(tid("invite-submit-button")).click();
  await expect(page.locator(tid("member-row")).filter({ hasText: email })).toHaveCount(1);
  await expect(page.locator(tid("member-row")).filter({ hasText: email }).locator(tid("member-role"))).toHaveAttribute("data-role", "member");
  const { members } = await call(org.api, "GET", "/api/members");
  expect(members.some((x) => x.email.toLowerCase() === email)).toBe(true);

  const who = await member();
  const other = await pageAs(browser, who);
  await other.goto("/members");
  await expect(other.locator(tid("forbidden"))).toBeVisible();
  await expect(other.locator(tid("member-row"))).toHaveCount(0);
  await other.goto("/meetings/new");
  await expect(other.locator(tid("forbidden"))).toBeVisible();
});
