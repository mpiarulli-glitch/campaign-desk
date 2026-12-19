import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("won ledger preserves original attribution and is idempotent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meg-sales-ledger-"));
  const previousCwd = process.cwd();
  const { recordWon, wonRecords } = await import("../src/lib/sales/store");
  const { closeDbForTests } = await import("../src/lib/db");
  process.chdir(dir);
  try {
    const id = "sales-ledger-idempotency-test";
    recordWon({
      id,
      owner: "luis",
      value: 12500,
      wonAt: "2026-12-19T17:00:00Z",
    });
    recordWon({
      id,
      owner: "onboarding",
      value: 500,
      wonAt: "2026-12-20T17:00:00Z",
    });
    assert.deepEqual(
      wonRecords().filter((w) => w.id === id),
      [
        {
          id,
          owner: "luis",
          value: 12500,
          wonAt: "2026-12-19T17:00:00Z",
          contactId: null,
        },
      ],
    );
  } finally {
    closeDbForTests();
    process.chdir(previousCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy won ledger gains contact linkage without changing original sales credit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-ledger-migrate-")),
    cwd = process.cwd();
  const { getDb, closeDbForTests } = await import("../src/lib/db");
  const { recordWon, wonRecords, attachWonContact } =
    await import("../src/lib/sales/store");
  process.chdir(dir);
  try {
    const db = getDb();
    db.exec(
      "CREATE TABLE sales_won_ledger (id TEXT PRIMARY KEY, owner TEXT NOT NULL, value REAL NOT NULL, wonAt TEXT NOT NULL)",
    );
    db.prepare("INSERT INTO sales_won_ledger VALUES (?,?,?,?)").run(
      "legacy",
      "luis",
      120000,
      "2026-12-19T17:00:00Z",
    );
    assert.equal(wonRecords()[0].contactId, null);
    recordWon({
      id: "legacy",
      owner: "onboarding",
      value: 500,
      wonAt: "2026-12-20T17:00:00Z",
      contactId: "original-contact",
    });
    attachWonContact("legacy", "different-contact");
    assert.deepEqual(wonRecords(), [
      {
        id: "legacy",
        owner: "luis",
        value: 120000,
        wonAt: "2026-12-19T17:00:00Z",
        contactId: "original-contact",
      },
    ]);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
