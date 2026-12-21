import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("Sales logins use individual invites and restricted dashboard permissions", async () => {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-logins-"));
  const envNames = ["BASECAMP_CLIENT_ID", "BASECAMP_CLIENT_SECRET", "REQUIRE_2FA", "REQUIRE_BASECAMP_CONNECT"] as const;
  const previous = Object.fromEntries(envNames.map(key => [key, process.env[key]]));
  process.chdir(dir);
  process.env.BASECAMP_CLIENT_ID = "test-client";
  process.env.BASECAMP_CLIENT_SECRET = "test-secret";
  process.env.REQUIRE_2FA = "1";
  process.env.REQUIRE_BASECAMP_CONNECT = "1";
  const { getDb, closeDbForTests, seedUsers } = await import("../src/lib/db");
  const users = await import("../src/lib/users");
  const access = await import("../src/lib/access");
  const { setupStateFor } = await import("../src/lib/setup");
  const { SALES_PEOPLE, landingPageFor } = await import("../src/lib/people");
  const { login } = await import("../src/lib/auth");
  try {
    for (const person of SALES_PEOPLE) {
      const user = users.getUser(person.slug);
      assert.equal(user?.label, person.label);
      assert.equal(user?.active, 1);
      assert.equal(user?.role, "forecast");
      assert.equal(user?.password_hash, null);
      const subject = access.subjectFor(person.slug);
      assert.deepEqual(access.CAPABILITIES.filter(cap => access.allows(subject, cap.key)).map(cap => cap.key).sort(), ["page.home", "page.sales"]);
      assert.equal(landingPageFor(person.slug), "/admin/sales");
      assert.equal((await login(person.slug, "forecast-desk-dev")).ok, false);
      const setup = setupStateFor(person.slug)!;
      assert.deepEqual(setup.required, ["password", "twofactor"]);
      assert.equal(setup.complete, false);
      const token = users.createInvite(person.slug)!;
      assert.ok(token);
      assert.equal(users.getUserByInvite(token)?.slug, person.slug);
      assert.equal(users.acceptInvite(token, "violet-orchard-Sunday-57").ok, true);
      assert.equal(users.authenticate(person.slug, "violet-orchard-Sunday-57").ok, true);
      assert.equal(users.getUserByInvite(token), null);
      assert.deepEqual(setupStateFor(person.slug)?.remaining, ["twofactor"]);
    }
    assert.equal(users.getUser("luis_romero")?.role, "admin");
    assert.equal(landingPageFor("michael"), "/admin/hub");
    access.setOverride("luis_gomez", "page.forecast", true, "michael");
    assert.ok(setupStateFor("luis_gomez")?.required.includes("basecamp"));
    seedUsers(getDb());
    assert.equal(users.authenticate("jaycob_forrest", "violet-orchard-Sunday-57").ok, true);
    assert.equal(access.allows(access.subjectFor("luis_gomez"), "page.forecast"), true);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    for (const key of envNames) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
