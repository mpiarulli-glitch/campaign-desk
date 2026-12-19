import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readSalesApiKey,
  saveSalesApiKey,
  salesConnectionStatus,
} from "../src/lib/sales/connection";
import { getDb, closeDbForTests } from "../src/lib/db";
test("saved connection is encrypted, never returned in status, and takes precedence over env", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-connection-"));
  const cwd = process.cwd(),
    old = process.env.GHL_API_KEY;
  process.chdir(dir);
  process.env.GHL_API_KEY = "environment-only-test-token";
  try {
    assert.equal(readSalesApiKey(), "environment-only-test-token");
    assert.equal(salesConnectionStatus().source, "environment");
    saveSalesApiKey("private-integration-test-token-one");
    assert.equal(readSalesApiKey(), "private-integration-test-token-one");
    const stored = getDb()
      .prepare("SELECT value FROM app_settings WHERE key='sales_ghl_api_key'")
      .get() as { value: string };
    assert.ok(stored.value.startsWith("v1."));
    assert.ok(!stored.value.includes("private-integration"));
    assert.ok(!JSON.stringify(salesConnectionStatus()).includes("token"));
    saveSalesApiKey("replacement-private-integration-token");
    assert.equal(readSalesApiKey(), "replacement-private-integration-token");
    assert.equal(salesConnectionStatus().source, "saved");
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    if (old === undefined) delete process.env.GHL_API_KEY;
    else process.env.GHL_API_KEY = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
