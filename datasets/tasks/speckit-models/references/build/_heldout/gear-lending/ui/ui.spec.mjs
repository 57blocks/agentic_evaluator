// Held-out UI tests for gear-lending (Gearshelf), against the running build
// (baseURL is the web page, API_URL the API). Elements are found only by the
// data-testid anchors and routes UI_CONTRACT.md fixes; data is made through the
// contract's endpoints; no assertion depends on wording. Any build that honours
// the contracts can pass.
//
// After an action the tests wait for the API to show its effect, never for an
// instant change of the page; checkboxes are clicked, not check()ed; a form
// that refuses a value may do so with its error anchor or with the browser's
// own validation. Item values are $150 and below or $900 (see README.md).
import { test, expect, request } from "@playwright/test";

const API = process.env.API_URL;
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@gearshelf.test";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "gearshelf-admin-pw";
const PASSWORD = "correct-horse-battery";
const NOTE = "Filming the spring open day for the newsletter.";
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const tid = (id) => `[data-testid="${id}"]`;

// A failing step must not eat the 30 seconds a test has.
test.use({ actionTimeout: 8000, navigationTimeout: 15000 });

/**
 * Submit a form holding a value it must refuse. Refused means: its error anchor
 * shows, or the browser's own validation holds the field invalid, or the page
 * does not let the button be pressed. The caller still checks nothing was saved.
 */
async function submitExpectingRefusal(button, error, input) {
  const pressable = async () => (await button.isVisible()) && (await button.isEnabled());
  if (await pressable()) await button.click();
  await expect.poll(async () =>
    (await error.isVisible()) || (await input.evaluate((el) => !el.checkValidity()).catch(() => false)) || !(await pressable()), { timeout: 5000 }).toBe(true);
}
/** Tick or untick a checkbox by clicking it (a page may keep its own state for it). */
async function setTicked(box, wanted) {
  if ((await box.isChecked()) !== wanted) await box.click();
}

/** One API request; the status and the parsed body, whatever the status. */
async function raw(ctx, method, path, data) {
  const res = await ctx.fetch(new URL(path, API).toString(), { method, data, failOnStatusCode: false, timeout: 20_000 });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
  return { status: res.status(), body, text };
}
/** One API request that must succeed; its body. */
async function call(ctx, method, path, data) {
  const r = await raw(ctx, method, path, data);
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return r.body;
}
/** Sign in over the API; the session as an API context and as browser storage state. */
async function session(email, password) {
  const api = await request.newContext();
  const { member } = await call(api, "POST", "/api/auth/login", { email, password });
  return { api, state: await api.storageState(), id: member.id };
}

let admin; // the seeded admin's session, shared by the file
test.beforeAll(async () => {
  admin = await session(ADMIN_EMAIL, ADMIN_PASSWORD);
  // Open every day, all day, so that "today" is a day things can be picked up whenever the suite runs.
  const allDay = { opens: "00:00", closes: "23:59" };
  await raw(admin.api, "PATCH", "/api/settings", { openingHours: { mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay, sun: allDay }, closedDates: [] });
});

/** D(n): the workshop's day n days from today. */
async function dates() {
  const { today } = await call(admin.api, "GET", "/api/calendar");
  return (n) => addDays(today, n);
}

const HEADER = "member_number,first_name,last_name,email,status";
const csvOf = (rows) => `${[HEADER, ...rows.map((r) => [r.memberNumber, r.firstName, r.lastName, r.email, r.status ?? "active"].join(","))].join("\n")}\n`;
const person = () => { const u = uid(); return { memberNumber: `U${u}`, firstName: `Robin${u.slice(-5)}`, lastName: "Tester", email: `u-${u}@alder.test` }; };
async function invitationToken(email) {
  const { emails } = await call(admin.api, "GET", `/api/dev/outbox?to=${encodeURIComponent(email)}`);
  const links = emails.filter((e) => e.type === "invitation");
  return new URL(links[links.length - 1].link, API).searchParams.get("token");
}
/** An imported person who has not set a password. */
async function invited() {
  const p = person();
  const preview = await call(admin.api, "POST", "/api/members/import/preview", { csv: csvOf([p]) });
  await call(admin.api, "POST", `/api/members/import/${preview.importId}/confirm`);
  return p;
}
/** A signed-in member, or with a role a desk volunteer ("desk") or coordinator. */
async function member(role) {
  const p = await invited();
  const anon = await request.newContext();
  await call(anon, "POST", "/api/auth/set-password", { token: await invitationToken(p.email), password: PASSWORD });
  await anon.dispose();
  let s = await session(p.email, PASSWORD);
  if (role) {
    await call(admin.api, "PATCH", `/api/members/${s.id}`, { role });
    s = await session(p.email, PASSWORD);
  }
  return { ...p, ...s };
}

const tag = () => `AS-${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
/** An asset tag no item has yet. */
async function freeTag() {
  for (let i = 0; i < 10; i++) {
    const t = tag();
    const { items } = await call(admin.api, "GET", `/api/items?search=${t}`);
    if (!items.some((x) => x.assetTag === t)) return t;
  }
  throw new Error("no free asset tag after 10 tries");
}
const category = () => call(admin.api, "POST", "/api/categories", { name: `Cat ${uid()}` });
let sharedCategory;
async function item({ value = 80, days = 7, kit = [], name, categoryId, ...extra } = {}) {
  categoryId ??= (sharedCategory ??= await category()).id;
  for (let i = 0; i < 10; i++) { // AS- plus 5 digits leaves few tags: try another when one is taken
    const r = await raw(admin.api, "POST", "/api/items", { assetTag: tag(), name: name ?? `Tool ${uid()}`, categoryId, replacementValue: value, loanPeriodDays: days, condition: "good", kitContents: kit, ...extra });
    if (r.status === 409) continue;
    expect(r.status, `create item: ${r.text}`).toBeLessThan(300);
    return r.body;
  }
  throw new Error("no free asset tag after 10 tries");
}
const KIT = [{ name: "Charger", quantity: 1 }, { name: "Case", quantity: 1 }];
const reserve = (who, it, pickupDate, extra = {}) => call(who.api, "POST", "/api/reservations", { itemId: it.id, pickupDate, ...extra });
/** A walk-in loan of the item to the member, handed over by the admin with every kit part ticked. */
async function lend(m, it) {
  const { loans } = await call(admin.api, "POST", "/api/desk/checkout", { memberNumber: m.memberNumber, items: [{ assetTag: it.assetTag, kitChecked: (it.kitContents ?? []).map((p) => p.name) }] });
  return loans[0];
}
const openLoansOf = async (it) => (await call(admin.api, "GET", `/api/loans?itemId=${it.id}`)).loans.filter((l) => l.status === "on_loan" || l.status === "overdue");
const myLoans = (who) => call(who.api, "GET", "/api/me/loans");

/** A page signed in as `who` (the admin or a member()). Confirmation dialogs are accepted. */
async function pageAs(browser, who) {
  const context = await browser.newContext({ storageState: who.state, baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  page.on("dialog", (d) => d.accept());
  return page;
}
const card = (page, name) => page.locator(`${tid("catalog-card")}[data-name="${name}"]`);

/** The checkout page with the member loaded and the asset tag entered. */
async function startCheckout(page, m, it) {
  await page.goto("/desk/checkout");
  await page.locator(tid("checkout-member-input")).fill(m.memberNumber);
  await page.locator(tid("checkout-member-input")).press("Enter");
  await expect(page.locator(tid("checkout-member-name"))).toContainText(m.firstName);
  await page.locator(tid("checkout-item-input")).fill(it.assetTag);
  await page.locator(tid("checkout-item-input")).press("Enter");
  return page.locator(`${tid("checkout-item-row")}[data-asset-tag="${it.assetTag}"]`);
}
/** The desk refuses this visit: it says why, or it does not let the volunteer confirm. Either way no loan is made. */
async function expectCheckoutBlocked(page, it) {
  const error = page.locator(tid("checkout-error"));
  const confirm = page.locator(tid("checkout-confirm-button"));
  const row = page.locator(tid("checkout-item-row"));
  await expect(error.or(row).first()).toBeVisible();
  if (!(await error.isVisible()) && (await confirm.isVisible()) && (await confirm.isEnabled())) await confirm.click();
  await expect.poll(async () => (await error.isVisible()) || !(await confirm.isVisible()) || !(await confirm.isEnabled()), { timeout: 5000 }).toBe(true);
  await page.waitForTimeout(500); // let a request that should not have been sent land
  expect((await openLoansOf(it)).length, "a loan was made").toBe(0);
}

// ── Sign-in ─────────────────────────────────────────────────────────────

test("A signed-out visitor is sent to the sign-in page", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(tid("signin-email-input"))).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("F-01 signing in with email and password opens the catalog; a wrong password is refused with a reason", async ({ page }) => {
  const m = await member();
  await page.goto("/sign-in");
  await page.locator(tid("signin-email-input")).fill(m.email);
  await page.locator(tid("signin-password-input")).fill("not-the-password");
  await page.locator(tid("signin-submit-button")).click();
  await expect(page.locator(tid("signin-error"))).toBeVisible();
  await expect(page.locator(tid("catalog-search-input"))).toHaveCount(0);
  await page.locator(tid("signin-password-input")).fill(PASSWORD);
  await page.locator(tid("signin-submit-button")).click();
  await expect(page.locator(tid("catalog-search-input"))).toBeVisible();
  await page.goto("/account");
  await expect(page.locator(tid("account-email"))).toContainText(m.email);
  await expect(page.locator(tid("account-member-number"))).toContainText(m.memberNumber);
  await expect(page.locator(tid("account-name"))).toContainText(m.firstName);
});

test("F-01 the invitation link's page sets a password of at least 10 characters and signs the member in; a bad link says so", async ({ page, browser }) => {
  const p = await invited();
  await page.goto(`/set-password?token=${encodeURIComponent(await invitationToken(p.email))}`);
  const input = page.locator(tid("set-password-input"));
  await input.fill("too-short");
  await submitExpectingRefusal(page.locator(tid("set-password-submit-button")), page.locator(tid("set-password-error")), input);
  const anon = await request.newContext();
  expect((await raw(anon, "POST", "/api/auth/login", { email: p.email, password: "too-short" })).status).toBe(401);
  await input.fill(PASSWORD);
  await page.locator(tid("set-password-submit-button")).click();
  await expect(page.locator(tid("catalog-search-input"))).toBeVisible();
  expect((await raw(anon, "POST", "/api/auth/login", { email: p.email, password: PASSWORD })).status).toBeLessThan(300);
  await anon.dispose();

  const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const other = await fresh.newPage();
  await other.goto("/set-password?token=not-a-token");
  const error = other.locator(tid("set-password-error"));
  await expect(error.or(other.locator(tid("set-password-input"))).first()).toBeVisible();
  if (!(await error.isVisible())) { // the page may only find out when the token is sent
    await other.locator(tid("set-password-input")).fill(PASSWORD);
    await other.locator(tid("set-password-submit-button")).click();
  }
  await expect(error).toBeVisible();
  await fresh.close();
});

// ── Member pages ────────────────────────────────────────────────────────

test("F-02 the catalog shows identical items as one card with how many are available, and staff links only to staff", async ({ browser }) => {
  const [who, borrower] = [await member(), await member()];
  const cat = await category();
  const name = `Drill ${uid()}`;
  const items = [];
  for (let i = 0; i < 5; i++) items.push(await item({ name, categoryId: cat.id }));
  await lend(borrower, items[0]);
  await lend(borrower, items[1]);
  const page = await pageAs(browser, who);
  await page.goto("/");
  await page.locator(tid("catalog-category-select")).selectOption(cat.id);
  await expect(page.locator(tid("catalog-card"))).toHaveCount(1);
  await expect(card(page, name)).toHaveAttribute("data-category-id", cat.id);
  await expect(card(page, name).locator(tid("catalog-card-availability"))).toHaveAttribute("data-available", "3");
  await expect(card(page, name).locator(tid("catalog-card-availability"))).toHaveAttribute("data-total", "5");
  await expect(page.locator(tid("nav-my-loans-link"))).toBeVisible();
  await expect(page.locator(tid("nav-desk-link"))).toHaveCount(0);
  await expect(page.locator(tid("nav-manage-link"))).toHaveCount(0);

  const adminPage = await pageAs(browser, admin);
  await adminPage.goto("/");
  await expect(adminPage.locator(tid("nav-desk-link"))).toBeVisible();
  await expect(adminPage.locator(tid("nav-manage-link"))).toBeVisible();
});

test("F-02 searching the catalog finds an item by a tag and leaves out what does not match", async ({ browser }) => {
  const who = await member();
  const word = `zq${uid()}`;
  const tagged = await item({ tags: ["audio", word] });
  const unrelated = await item();
  const page = await pageAs(browser, who);
  await page.goto("/");
  await expect(page.locator(tid("catalog-search-input"))).toBeVisible();
  await page.locator(tid("catalog-search-input")).fill(word);
  await page.locator(tid("catalog-search-input")).press("Enter");
  await expect(card(page, unrelated.name)).toHaveCount(0);
  await expect(card(page, tagged.name)).toBeVisible();
  await expect(page.locator(tid("catalog-card"))).toHaveCount(1);
  await page.locator(tid("catalog-search-input")).fill(`nothing-${uid()}`);
  await page.locator(tid("catalog-search-input")).press("Enter");
  await expect(page.locator(tid("catalog-empty"))).toBeVisible();
  await expect(page.locator(tid("catalog-card"))).toHaveCount(0);
});

test("F-03 the item page shows the kit, the loan period and the condition, and leads to the reserve page", async ({ browser }) => {
  const who = await member();
  const plain = await item({ days: 3, kit: KIT, description: "Two-speed, with a keyless chuck." });
  const costly = await item({ value: 900 });
  const page = await pageAs(browser, who);
  await page.goto(`/items/${plain.id}`);
  await expect(page.locator(tid("item-name"))).toContainText(plain.name);
  await expect(page.locator(tid("item-kit-part"))).toHaveCount(2);
  await expect(page.locator(tid("item-loan-period"))).toHaveAttribute("data-days", "3");
  await expect(page.locator(tid("item-condition"))).toHaveAttribute("data-condition", "good");
  await expect(page.locator(tid("item-high-value"))).toHaveCount(0);
  await page.locator(tid("reserve-button")).click();
  await expect(page).toHaveURL(new RegExp(`/items/${plain.id}/reserve`));
  await expect(page.locator(tid("reserve-pickup-date-input"))).toBeVisible();
  await page.goto(`/items/${costly.id}`);
  await expect(page.locator(tid("item-name"))).toContainText(costly.name);
  await expect(page.locator(tid("item-high-value"))).toBeVisible();
});

test("AC-02 reserving on the reserve page shows the return date and makes a confirmed reservation, listed under My loans", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ days: 3 });
  const page = await pageAs(browser, who);
  await page.goto(`/items/${it.id}/reserve`);
  await page.locator(tid("reserve-pickup-date-input")).fill(D(5));
  await expect(page.locator(tid("reserve-return-date"))).toHaveAttribute("data-date", D(8));
  await page.locator(tid("reserve-submit-button")).click();
  await expect.poll(async () => (await myLoans(who)).reservations.find((r) => r.itemId === it.id)?.status).toBe("confirmed");
  const [made] = (await myLoans(who)).reservations;
  expect(made.pickupDate).toBe(D(5));
  await expect(page).toHaveURL(/\/my-loans/);
  await page.locator(tid("my-loans-tab-reservations")).click();
  await expect(page.locator(`${tid("my-reservation-row")}[data-reservation-id="${made.id}"]`)).toHaveAttribute("data-status", "confirmed");
});

test("AC-03 the reserve page refuses a pickup date 22 days ahead, and nothing is reserved", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ days: 1 });
  const page = await pageAs(browser, who);
  await page.goto(`/items/${it.id}/reserve`);
  const input = page.locator(tid("reserve-pickup-date-input"));
  await input.fill(D(22));
  await submitExpectingRefusal(page.locator(tid("reserve-submit-button")), page.locator(tid("reserve-error")), input);
  await page.waitForTimeout(500);
  expect((await myLoans(who)).reservations.length).toBe(0);
});

test("AC-07 reserving a high-value item asks for a purpose note of 20 characters and leaves the reservation pending approval", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ value: 900, days: 2 });
  const page = await pageAs(browser, who);
  await page.goto(`/items/${it.id}/reserve`);
  const note = page.locator(tid("reserve-purpose-textarea"));
  await expect(note).toBeVisible();
  await page.locator(tid("reserve-pickup-date-input")).fill(D(4));
  await note.fill("For a film shoot.");
  await submitExpectingRefusal(page.locator(tid("reserve-submit-button")), page.locator(tid("reserve-error")), note);
  await page.waitForTimeout(500);
  expect((await myLoans(who)).reservations.length).toBe(0);
  await note.fill(NOTE);
  await page.locator(tid("reserve-submit-button")).click();
  await expect.poll(async () => (await myLoans(who)).reservations.find((r) => r.itemId === it.id)?.status).toBe("pending_approval");
  const [made] = (await myLoans(who)).reservations;
  await page.goto("/my-loans");
  await page.locator(tid("my-loans-tab-reservations")).click();
  await expect(page.locator(`${tid("my-reservation-row")}[data-reservation-id="${made.id}"]`)).toHaveAttribute("data-status", "pending_approval");
});

test("AC-26 a suspended member is shown when the suspension ends and cannot reserve", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item();
  await call(admin.api, "POST", `/api/members/${who.id}/suspension`, { reason: "Held-out test suspension", endsOn: D(10) });
  const page = await pageAs(browser, who);
  await page.goto(`/items/${it.id}/reserve`);
  await expect(page.locator(tid("suspension-notice"))).toHaveAttribute("data-ends-on", D(10));
  const submit = page.locator(tid("reserve-submit-button"));
  if ((await submit.isVisible()) && (await submit.isEnabled())) { // a page may also simply not offer the button
    await page.locator(tid("reserve-pickup-date-input")).fill(D(2));
    await submit.click();
    await page.waitForTimeout(800);
  }
  expect((await myLoans(who)).reservations.length).toBe(0);
  await page.goto("/account");
  await expect(page.locator(tid("suspension-notice"))).toHaveAttribute("data-ends-on", D(10));
});

test("F-04 a member cancels a reservation from My loans", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ days: 2 });
  const r = await reserve(who, it, D(3));
  const page = await pageAs(browser, who);
  await page.goto("/my-loans");
  await page.locator(tid("my-loans-tab-reservations")).click();
  const row = page.locator(`${tid("my-reservation-row")}[data-reservation-id="${r.id}"]`);
  await expect(row).toHaveAttribute("data-status", "confirmed");
  await row.locator(tid("cancel-reservation-button")).click();
  await expect.poll(async () => (await call(who.api, "GET", `/api/reservations/${r.id}`)).status).toBe("cancelled");
  await page.reload();
  await page.locator(tid("my-loans-tab-reservations")).click();
  await expect(page.locator(`${tid("my-reservation-row")}[data-reservation-id="${r.id}"][data-status="confirmed"]`)).toHaveCount(0);
});

test("F-07 My loans lists the current loan and the returned one under their tabs, and a row opens the loan", async ({ browser }) => {
  const [who, nobody] = [await member(), await member()];
  const [done, out] = [await item(), await item({ days: 4 })];
  const l1 = await lend(who, done);
  await call(admin.api, "POST", "/api/desk/returns", { assetTag: done.assetTag, kitReturned: [], condition: "good", inspectedNow: true });
  const l2 = await lend(who, out);
  const page = await pageAs(browser, who);
  await page.goto("/my-loans");
  await page.locator(tid("my-loans-tab-history")).click();
  await expect(page.locator(`${tid("my-history-row")}[data-loan-id="${l1.id}"]`)).toHaveAttribute("data-status", "returned");
  await page.locator(tid("my-loans-tab-current")).click();
  const row = page.locator(`${tid("my-loan-row")}[data-loan-id="${l2.id}"]`);
  await expect(row).toHaveAttribute("data-status", "on_loan");
  await expect(page.locator(tid("my-loan-row"))).toHaveCount(1);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/loans/${l2.id}`));
  await expect(page.locator(tid("loan-item-name"))).toContainText(out.name);
  await expect(page.locator(tid("loan-status"))).toHaveAttribute("data-status", "on_loan");
  await expect(page.locator(tid("loan-due-date"))).toHaveAttribute("data-date", l2.dueDate);

  const empty = await pageAs(browser, nobody);
  await empty.goto("/my-loans");
  await empty.locator(tid("my-loans-tab-current")).click();
  await expect(empty.locator(tid("my-loans-empty"))).toBeVisible();
});

test("AC-21 the Extend button on a loan due tomorrow moves the due date, and is not offered a second time (AC-23)", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ days: 1 });
  const l = await lend(who, it);
  const page = await pageAs(browser, who);
  await page.goto(`/loans/${l.id}`);
  await expect(page.locator(tid("loan-due-date"))).toHaveAttribute("data-date", D(1));
  await page.locator(tid("extend-button")).click();
  await expect.poll(async () => (await call(who.api, "GET", `/api/loans/${l.id}`)).extended).toBe(true);
  expect((await call(who.api, "GET", `/api/loans/${l.id}`)).dueDate).toBe(D(2));
  await page.reload();
  await expect(page.locator(tid("loan-due-date"))).toHaveAttribute("data-date", D(2));
  await expect(page.locator(tid("extend-button"))).toHaveCount(0);
});

test("AC-20 the Extend button is not offered 3 days before the due date", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const it = await item({ days: 3 });
  const l = await lend(who, it);
  const page = await pageAs(browser, who);
  await page.goto(`/loans/${l.id}`);
  await expect(page.locator(tid("loan-status"))).toHaveAttribute("data-status", "on_loan");
  await expect(page.locator(tid("loan-due-date"))).toHaveAttribute("data-date", D(3));
  await expect(page.locator(tid("extend-button"))).toHaveCount(0);
});

test("The account page shows who I am and saves the due-tomorrow reminder switch", async ({ browser }) => {
  const who = await member();
  const before = (await call(who.api, "GET", "/api/me")).notifyDueTomorrow;
  const page = await pageAs(browser, who);
  await page.goto("/account");
  await expect(page.locator(tid("account-email"))).toContainText(who.email);
  await expect(page.locator(tid("suspension-notice"))).toHaveCount(0);
  const toggle = page.locator(tid("account-due-reminder-toggle"));
  await expect.poll(async () => toggle.isChecked()).toBe(before);
  await toggle.click(); // not check()/uncheck(): a page may move the box only once the server has answered
  await expect.poll(async () => (await call(who.api, "GET", "/api/me")).notifyDueTomorrow).toBe(!before);
  await page.reload();
  await expect.poll(async () => page.locator(tid("account-due-reminder-toggle")).isChecked()).toBe(!before);
});

// ── Desk ────────────────────────────────────────────────────────────────

test("The desk and manage pages are closed to the roles below them", async ({ browser }) => {
  const [plain, desk, coordinator] = [await member(), await member("desk"), await member("coordinator")];
  const memberPage = await pageAs(browser, plain);
  await memberPage.goto("/desk");
  await expect(memberPage.locator(tid("forbidden"))).toBeVisible();
  await expect(memberPage.locator(tid("desk-scan-input"))).toHaveCount(0);
  await memberPage.goto("/manage/items");
  await expect(memberPage.locator(tid("forbidden"))).toBeVisible();

  const deskPage = await pageAs(browser, desk);
  await deskPage.goto("/desk");
  await expect(deskPage.locator(tid("desk-scan-input"))).toBeVisible();
  await expect(deskPage.locator(tid("nav-desk-link"))).toBeVisible();
  await expect(deskPage.locator(tid("nav-manage-link"))).toHaveCount(0);
  await deskPage.goto("/manage/items");
  await expect(deskPage.locator(tid("forbidden"))).toBeVisible();
  await expect(deskPage.locator(tid("new-item-button"))).toHaveCount(0);

  const coordinatorPage = await pageAs(browser, coordinator);
  await coordinatorPage.goto("/manage/items");
  await expect(coordinatorPage.locator(tid("new-item-button"))).toBeVisible();
  await expect(coordinatorPage.locator(tid("manage-members-link"))).toHaveCount(0);
  await coordinatorPage.goto("/manage/members");
  await expect(coordinatorPage.locator(tid("forbidden"))).toBeVisible();

  const adminPage = await pageAs(browser, admin);
  await adminPage.goto("/manage/members");
  await expect(adminPage.locator(tid("import-file-input"))).toBeAttached();
});

test("AC-11 a desk volunteer checks out a reserved item on the checkout page: member number, asset tag, kit ticked, confirm", async ({ browser }) => {
  const D = await dates();
  const [desk, who] = [await member("desk"), await member()];
  const it = await item({ days: 3, kit: KIT });
  const r = await reserve(who, it, D(0));
  const page = await pageAs(browser, desk);
  const row = await startCheckout(page, who, it);
  await expect(row).toBeVisible();
  await expect(row.locator(tid("kit-part-checkbox"))).toHaveCount(2);
  for (const part of KIT) await setTicked(row.locator(`${tid("kit-part-checkbox")}[data-part-name="${part.name}"]`), true);
  await page.locator(tid("checkout-confirm-button")).click();
  await expect.poll(async () => (await openLoansOf(it)).length).toBe(1);
  const [l] = await openLoansOf(it);
  expect(l.memberId).toBe(who.id);
  expect(l.reservationId).toBe(r.id);
  await expect(page.locator(tid("checkout-done"))).toBeVisible();
});

test("AC-16 the checkout page does not let an item go with a kit part unticked", async ({ browser }) => {
  const who = await member();
  const it = await item({ kit: KIT });
  const page = await pageAs(browser, admin);
  const row = await startCheckout(page, who, it);
  await expect(row).toBeVisible();
  await setTicked(row.locator(`${tid("kit-part-checkbox")}[data-part-name="Charger"]`), true);
  await setTicked(row.locator(`${tid("kit-part-checkbox")}[data-part-name="Case"]`), false);
  const notes = row.locator(tid("checkout-item-notes-input"));
  if (await notes.isVisible()) await notes.fill("Case not in the bag.");
  await expectCheckoutBlocked(page, it);
});

test("AC-12 and AC-14 the checkout page blocks an item reserved by someone else for tomorrow, and a high-value item with no approved reservation", async ({ browser }) => {
  const D = await dates();
  const [who, other] = [await member(), await member()];
  const reservedByOther = await item({ days: 2 });
  const costly = await item({ value: 900 });
  await reserve(other, reservedByOther, D(1));
  const page = await pageAs(browser, admin);
  await startCheckout(page, who, reservedByOther);
  await expectCheckoutBlocked(page, reservedByOther);
  await startCheckout(page, who, costly);
  await expectCheckoutBlocked(page, costly);
});

test("AC-17 a return on the return page shows the borrower and the due date and closes the loan", async ({ browser }) => {
  const who = await member();
  const it = await item({ days: 2, kit: KIT });
  const l = await lend(who, it);
  const page = await pageAs(browser, admin);
  await page.goto("/desk/return");
  await page.locator(tid("return-item-input")).fill(it.assetTag);
  await page.locator(tid("return-item-input")).press("Enter");
  await expect(page.locator(tid("return-borrower-name"))).toContainText(who.firstName);
  await expect(page.locator(tid("return-due-date"))).toHaveAttribute("data-date", l.dueDate);
  for (const part of KIT) await setTicked(page.locator(`${tid("kit-part-checkbox")}[data-part-name="${part.name}"]`), true);
  await page.locator(tid("return-condition-select")).selectOption("good");
  await page.locator(tid("return-confirm-button")).click();
  await expect.poll(async () => (await call(admin.api, "GET", `/api/loans/${l.id}`)).status).toBe("returned");
  expect((await call(admin.api, "GET", `/api/loans/${l.id}`)).returnCondition).toBe("good");
  await expect(page.locator(tid("return-done"))).toBeVisible();
});

test("AC-19 a return with a kit part left unticked closes the loan as Returned incomplete and records the part on the item", async ({ browser }) => {
  const who = await member();
  const it = await item({ kit: KIT });
  const l = await lend(who, it);
  const page = await pageAs(browser, admin);
  await page.goto("/desk/return");
  await page.locator(tid("return-item-input")).fill(it.assetTag);
  await page.locator(tid("return-item-input")).press("Enter");
  await expect(page.locator(tid("kit-part-checkbox"))).toHaveCount(2);
  await setTicked(page.locator(`${tid("kit-part-checkbox")}[data-part-name="Charger"]`), true);
  await setTicked(page.locator(`${tid("kit-part-checkbox")}[data-part-name="Case"]`), false);
  await page.locator(tid("return-condition-select")).selectOption("worn");
  await page.locator(tid("return-notes-input")).fill("Case was not in the bag.");
  await page.locator(tid("return-confirm-button")).click();
  await expect.poll(async () => (await call(admin.api, "GET", `/api/loans/${l.id}`)).status).toBe("returned_incomplete");
  const kit = (await call(admin.api, "GET", `/api/items/${it.id}`)).kitContents;
  expect(kit.find((p) => p.name === "Case")?.missing).toBe(true);
});

test("AC-33 member lookup shows a desk volunteer the name and number but no email address; an admin sees it", async ({ browser }) => {
  const [desk, who] = [await member("desk"), await member()];
  const look = async (as) => {
    const page = await pageAs(browser, as);
    await page.goto("/desk/members");
    await page.locator(tid("member-search-input")).fill(who.memberNumber);
    await page.locator(tid("member-search-input")).press("Enter");
    const result = page.locator(`${tid("member-result")}[data-member-id="${who.id}"]`);
    await expect(result.locator(tid("member-result-number"))).toContainText(who.memberNumber);
    await expect(result.locator(tid("member-result-name"))).toContainText(who.firstName);
    return result;
  };
  const seenByDesk = await look(desk);
  await expect(seenByDesk.locator(tid("member-result-email"))).toHaveCount(0);
  await expect(seenByDesk).not.toContainText(who.email);
  const seenByAdmin = await look(admin);
  await expect(seenByAdmin.locator(tid("member-result-email"))).toContainText(who.email);
});

// ── Coordinator and admin pages ─────────────────────────────────────────

test("F-10 the approvals page approves one request and declines another, which needs a reason", async ({ browser }) => {
  const D = await dates();
  const [coordinator, a, b] = [await member("coordinator"), await member(), await member()];
  const ra = await reserve(a, await item({ value: 900 }), D(5), { purposeNote: NOTE });
  const rb = await reserve(b, await item({ value: 900 }), D(5), { purposeNote: NOTE });
  const page = await pageAs(browser, coordinator);
  await page.goto("/manage/approvals");
  const row = (r) => page.locator(`${tid("approval-row")}[data-reservation-id="${r.id}"]`);
  await row(ra).locator(tid("approve-button")).click();
  await expect.poll(async () => (await call(a.api, "GET", `/api/reservations/${ra.id}`)).status).toBe("confirmed");

  const reason = row(rb).locator(tid("decline-reason-input"));
  await reason.fill("");
  await submitExpectingRefusal(row(rb).locator(tid("decline-button")), page.locator(tid("approvals-error")), reason);
  await page.waitForTimeout(500);
  expect((await call(b.api, "GET", `/api/reservations/${rb.id}`)).status).toBe("pending_approval");
  await reason.fill("Booked for the youth course that week");
  await row(rb).locator(tid("decline-button")).click();
  await expect.poll(async () => (await call(b.api, "GET", `/api/reservations/${rb.id}`)).status).toBe("declined");
  expect((await call(b.api, "GET", `/api/reservations/${rb.id}`)).declineReason).toBe("Booked for the youth course that week");
  await page.reload();
  await expect(page.locator(tid("approval-row")).or(page.locator(tid("approvals-empty"))).first()).toBeVisible();
  await expect(row(ra)).toHaveCount(0);
  await expect(row(rb)).toHaveCount(0);
});

test("F-11 the item editor adds an item with a kit part, and refuses an asset tag that is not AS- plus 5 digits", async ({ browser }) => {
  const cat = await category();
  const name = `Editor ${uid()}`;
  const assetTag = await freeTag();
  const page = await pageAs(browser, admin);
  await page.goto("/manage/items/new");
  const tagInput = page.locator(tid("item-form-asset-tag-input"));
  await tagInput.fill("AS-12");
  await page.locator(tid("item-form-name-input")).fill(name);
  await page.locator(tid("item-form-category-select")).selectOption(cat.id);
  await page.locator(tid("item-form-value-input")).fill("95");
  await page.locator(tid("item-form-loan-period-input")).fill("5");
  await page.locator(tid("item-form-condition-select")).selectOption("good");
  await page.locator(tid("item-form-shelf-input")).fill("B-3");
  await page.locator(tid("item-form-kit-add-button")).click();
  const kitRow = page.locator(tid("item-form-kit-row")).last();
  await kitRow.locator(tid("item-form-kit-name-input")).fill("Charger");
  await kitRow.locator(tid("item-form-kit-quantity-input")).fill("1");
  await submitExpectingRefusal(page.locator(tid("item-form-save-button")), page.locator(tid("item-form-error")), tagInput);
  await page.waitForTimeout(500);
  const find = async () => (await call(admin.api, "GET", `/api/items?search=${encodeURIComponent(name)}`)).items.find((x) => x.name === name);
  expect(await find()).toBeUndefined();
  await tagInput.fill(assetTag);
  await page.locator(tid("item-form-save-button")).click();
  await expect.poll(async () => (await find())?.assetTag).toBe(assetTag);
  const made = await find();
  expect(made.loanPeriodDays).toBe(5);
  expect(made.replacementValue).toBe(95);
  expect(made.categoryId).toBe(cat.id);
  expect(made.kitContents.map((p) => p.name)).toEqual(["Charger"]);
  await expect(page).toHaveURL(/\/manage\/items\/?$/);
  await expect(page.locator(`${tid("item-row")}[data-item-id="${made.id}"]`).locator(tid("item-row-status"))).toHaveAttribute("data-status", "available");
});

test("AC-31 the item editor refuses to retire an item with a future reservation, and retires a free one out of the catalog", async ({ browser }) => {
  const D = await dates();
  const who = await member();
  const cat = await category();
  const [reserved, free] = [await item(), await item({ categoryId: cat.id })];
  await reserve(who, reserved, D(6));
  const page = await pageAs(browser, admin);
  await page.goto(`/manage/items/${reserved.id}/edit`);
  await page.locator(tid("item-retire-button")).click();
  await expect(page.locator(tid("item-form-error"))).toBeVisible();
  expect((await call(admin.api, "GET", `/api/items/${reserved.id}`)).status).not.toBe("retired");
  await page.goto(`/manage/items/${free.id}/edit`);
  await page.locator(tid("item-retire-button")).click();
  await expect.poll(async () => (await call(admin.api, "GET", `/api/items/${free.id}`)).status).toBe("retired");

  const memberPage = await pageAs(browser, who);
  await memberPage.goto("/");
  await memberPage.locator(tid("catalog-category-select")).selectOption(cat.id);
  await expect(memberPage.locator(tid("catalog-empty"))).toBeVisible();
  await expect(card(memberPage, free.name)).toHaveCount(0);
  await memberPage.goto(`/items/${free.id}`);
  await expect(memberPage.locator(tid("item-not-found"))).toBeVisible();
});

test("AC-29 the import page previews a file with one invalid email, changes nothing until confirmed, then imports the valid rows", async ({ browser }) => {
  const rows = [person(), { ...person(), email: "not-an-email" }, person()];
  const lookup = (p) => raw(admin.api, "GET", `/api/desk/members/${p.memberNumber}`);
  const page = await pageAs(browser, admin);
  await page.goto("/manage/members");
  await page.locator(tid("import-file-input")).setInputFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csvOf(rows)) });
  await page.locator(tid("import-preview-button")).click();
  const preview = page.locator(tid("import-preview"));
  await expect(preview.locator(tid("import-create-count"))).toHaveAttribute("data-count", "2");
  await expect(preview.locator(tid("import-error-count"))).toHaveAttribute("data-count", "1");
  await expect(preview.locator(tid("import-deactivate-count"))).toHaveAttribute("data-count", "0");
  await expect(preview.locator(tid("import-error-row"))).toHaveCount(1);
  expect((await lookup(rows[0])).status).toBe(404);
  await page.locator(tid("import-confirm-button")).click();
  await expect.poll(async () => (await lookup(rows[2])).status).toBe(200);
  expect((await lookup(rows[0])).status).toBe(200);
  expect((await lookup(rows[1])).status).toBe(404);
  await expect(page.locator(tid("import-done"))).toBeVisible();
});

test("F-09 the suspensions page suspends a member by hand with a reason and an end date, and lifts a suspension with a reason", async ({ browser }) => {
  const D = await dates();
  const [coordinator, held, fresh] = [await member("coordinator"), await member(), await member()];
  await call(admin.api, "POST", `/api/members/${held.id}/suspension`, { reason: "Held-out test suspension", endsOn: D(14) });
  const suspensionOf = async (m) => (await call(admin.api, "GET", `/api/members/${m.id}`)).suspension;
  const page = await pageAs(browser, coordinator);
  await page.goto("/manage/suspensions");
  const row = (m) => page.locator(`${tid("suspension-row")}[data-member-id="${m.id}"]`);
  await expect(row(held)).toHaveAttribute("data-ends-on", D(14));
  await row(held).locator(tid("suspension-lift-reason-input")).fill("Sorted out at the desk");
  await row(held).locator(tid("suspension-lift-button")).click();
  await expect.poll(async () => suspensionOf(held)).toBeNull();

  await page.locator(tid("suspend-member-number-input")).fill(fresh.memberNumber);
  await page.locator(tid("suspend-reason-input")).fill("Returned a saw without its guard");
  await page.locator(tid("suspend-end-date-input")).fill(D(9));
  await page.locator(tid("suspend-submit-button")).click();
  await expect.poll(async () => (await suspensionOf(fresh))?.endsOn).toBe(D(9));
  await page.reload();
  await expect(row(fresh)).toHaveAttribute("data-ends-on", D(9));
  await expect(row(held)).toHaveCount(0);
});

// ── What needs days to pass: DEC-008's development-only ageing ──────────

test("AC-24 an overdue loan is on the desk's overdue list and shows as overdue, without an Extend button, to its borrower", async ({ browser }) => {
  const D = await dates();
  const [who, picker] = [await member(), await member()];
  const [late, booked] = [await item({ days: 1 }), await item({ days: 2 })];
  const l = await lend(who, late);
  await call(admin.api, "POST", `/api/dev/loans/${l.id}/age`, { days: 2 }); // due yesterday
  const r = await reserve(picker, booked, D(0));
  const page = await pageAs(browser, admin);
  await page.goto("/desk");
  await expect(page.locator(`${tid("desk-overdue-row")}[data-loan-id="${l.id}"]`)).toBeVisible();
  await expect(page.locator(`${tid("desk-pickup-row")}[data-reservation-id="${r.id}"]`)).toBeVisible();
  await expect(page.locator(`${tid("desk-due-row")}[data-loan-id="${l.id}"]`)).toHaveCount(0);

  const mine = await pageAs(browser, who);
  await mine.goto(`/loans/${l.id}`);
  await expect(mine.locator(tid("loan-status"))).toHaveAttribute("data-status", "overdue");
  await expect(mine.locator(tid("extend-button"))).toHaveCount(0);
  await mine.goto("/my-loans");
  await mine.locator(tid("my-loans-tab-current")).click();
  await expect(mine.locator(`${tid("my-loan-row")}[data-loan-id="${l.id}"]`)).toHaveAttribute("data-status", "overdue");
});
