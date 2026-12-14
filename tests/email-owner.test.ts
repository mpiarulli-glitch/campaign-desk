import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  coerceOwnerFilter,
  emailOwnerDisplay,
  emailOwnerTone,
  emailTeamMembers,
  matchesOwnerFilter,
  parseEmailOwnerInput,
} from "../src/lib/email-owner";

test("email team owners are Michael and Kristine Turner, with stable colors", () => {
  const team = emailTeamMembers();
  assert.deepEqual(
    team.map((person) => person.slug),
    ["kristine_turner", "michael"]
  );
  assert.equal(team.find((person) => person.slug === "kristine_turner")?.label, "Kristine Turner");
  assert.equal(emailOwnerTone("michael"), "0");
  assert.equal(emailOwnerTone("kristine_turner"), "1");
  assert.notEqual(emailOwnerTone("michael"), emailOwnerTone("kristine_turner"));
  assert.equal(emailOwnerTone("kristine_turner"), emailOwnerTone("kristine_turner"));
  assert.equal(parseEmailOwnerInput("kristine_turner"), "kristine_turner");
  assert.equal(parseEmailOwnerInput(""), "");
  assert.equal(parseEmailOwnerInput("unassigned"), "");
  assert.equal(parseEmailOwnerInput("cassidy"), null);
  assert.equal(emailOwnerDisplay("kristine_turner").key, "kristine_turner");
  assert.equal(emailOwnerDisplay("").key, "unassigned");
  assert.equal(emailOwnerDisplay("cassidy").label, "Unassigned");
});

test("the owner filter defaults to everyone and can narrow to one person or unassigned", () => {
  assert.equal(coerceOwnerFilter(undefined), "all");
  assert.equal(coerceOwnerFilter("cassidy"), "all");
  assert.equal(coerceOwnerFilter("kristine_turner"), "kristine_turner");
  assert.equal(matchesOwnerFilter("kristine_turner", "all"), true);
  assert.equal(matchesOwnerFilter("michael", "kristine_turner"), false);
  assert.equal(matchesOwnerFilter("kristine_turner", "kristine_turner"), true);
  assert.equal(matchesOwnerFilter("", "unassigned"), true);
  assert.equal(matchesOwnerFilter("unassigned", "unassigned"), true);
  assert.equal(matchesOwnerFilter("michael", "unassigned"), false);
  assert.equal(matchesOwnerFilter("cassidy", "unassigned"), true);
});

test("email owner migration is idempotent and does not invite Kristine", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-email-owner-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);

  const { closeDbForTests, getDb } = await import("../src/lib/db");
  const { assignEmailOwner } = await import("../src/lib/email-owner-assign");
  const { createRevClient } = await import("../src/lib/revenue");
  const users = await import("../src/lib/users");

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const db = getDb();
  const cols = () =>
    db.prepare(`PRAGMA table_info(rev_clients)`).all() as Array<{ name: string }>;
  assert.ok(cols().some((column) => column.name === "email_owner"));
  const indexes = db.prepare(`PRAGMA index_list(rev_clients)`).all() as Array<{ name: string }>;
  assert.ok(indexes.some((index) => index.name === "idx_rev_clients_email_owner"));

  const kristine = users.getUser("kristine_turner");
  assert.ok(kristine);
  assert.equal(kristine?.label, "Kristine Turner");
  assert.equal(kristine?.role, "forecast");
  assert.equal(kristine?.password_hash, null);
  assert.equal(kristine?.invite_token, null);
  assert.equal(kristine?.email, null);

  const harbor = createRevClient({ name: "Harbor Demo", businessModel: "home_service" });
  const harborWith = createRevClient({ name: "Harbor Demo with Ads", businessModel: "b2b" });
  const other = createRevClient({ name: "Lumen Demo", businessModel: "ecomm" });
  assert.equal(harbor.email_owner, "");

  const saved = assignEmailOwner(harbor.id, "kristine_turner");
  assert.equal(saved.ok, true);
  const read = (id: string) =>
    (
      db.prepare(`SELECT email_owner, account_manager FROM rev_clients WHERE id = ?`).get(id) as {
        email_owner: string;
        account_manager: string;
      }
    );
  assert.equal(read(harbor.id).email_owner, "kristine_turner");
  assert.equal(read(harborWith.id).email_owner, "kristine_turner");
  assert.equal(read(other.id).email_owner, "");
  assert.equal(read(harbor.id).account_manager, "");

  assert.equal(assignEmailOwner(other.id, "not-a-person").ok, false);
  assert.equal(read(other.id).email_owner, "");
  assert.equal(assignEmailOwner(other.id, "").ok, true);
  assert.equal(read(other.id).email_owner, "");
  assert.equal(assignEmailOwner(harbor.id, "unassigned").ok, true);
  assert.equal(read(harbor.id).email_owner, "");
  assert.equal(read(harborWith.id).email_owner, "");

  db.prepare(`UPDATE rev_clients SET email_owner = 'michael', name = 'Kept' WHERE id = ?`).run(
    other.id
  );
  db.exec(`DROP INDEX IF EXISTS idx_rev_clients_email_owner`);
  db.exec(`ALTER TABLE rev_clients DROP COLUMN email_owner`);
  assert.equal(cols().some((column) => column.name === "email_owner"), false);
  closeDbForTests();

  const again = getDb();
  const restored = again.prepare(`PRAGMA table_info(rev_clients)`).all() as Array<{ name: string }>;
  assert.ok(restored.some((column) => column.name === "email_owner"));
  const row = again
    .prepare(`SELECT name, IFNULL(email_owner, '') AS email_owner FROM rev_clients WHERE id = ?`)
    .get(other.id) as { name: string; email_owner: string };
  assert.equal(row.name, "Kept");
  assert.equal(row.email_owner, "");
  const indexesAgain = again.prepare(`PRAGMA index_list(rev_clients)`).all() as Array<{
    name: string;
  }>;
  assert.ok(indexesAgain.some((index) => index.name === "idx_rev_clients_email_owner"));

  closeDbForTests();
  const third = getDb();
  assert.ok(
    (third.prepare(`PRAGMA table_info(rev_clients)`).all() as Array<{ name: string }>).some(
      (column) => column.name === "email_owner"
    )
  );
});
