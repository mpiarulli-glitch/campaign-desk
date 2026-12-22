import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { validSalesShare } from "../src/lib/sales/sharing";
import { GET } from "../src/app/api/sales/shared/[token]/[[...section]]/route";

test("unlisted Sales rejects missing, malformed and unknown viewing keys", async () => {
  for (const token of ["", "invalid", "a".repeat(43), "../settings"]) {
    assert.equal(validSalesShare(token), false);
    const response = await GET(
      new NextRequest("https://example.com/api/sales/shared/invalid"),
      { params: Promise.resolve({ token }) },
    );
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.match(response.headers.get("X-Robots-Tag") || "", /noindex/);
    assert.deepEqual(await response.json(), { error: "Link unavailable." });
  }
});
