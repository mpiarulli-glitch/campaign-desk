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
      [{ id, owner: "luis", value: 12500, wonAt: "2026-12-19T17:00:00Z" }],
    );
  } finally {
    closeDbForTests();
    process.chdir(previousCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
