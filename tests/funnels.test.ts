import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { blank, catalog, rate, valid } from "../src/app/admin/funnels/catalog";

test("each landing page has a stable slot with previews or an explicit gap", () => {
  assert.equal(catalog.length, 12);
  catalog.forEach(({ id, steps, warning }, i) => {
    assert.equal(id, i);
    assert.ok(warning || steps[0].shot !== undefined);
    for (const s of steps) {
      assert.equal(new URL(s.url).protocol, "https:");
      if (s.shot !== undefined)
        for (const size of ["phone", "wide"])
          assert.ok(
            existsSync(
              `funnel-previews/${s.shot}-${size}${s.detail ? "-step" : ""}.jpg`,
            ),
          );
    }
  });
});
test("counts distinguish zero from unknown and reject impossible conversions", () => {
  assert.equal(rate("100", "0"), 0);
  assert.equal(rate("100", ""), null);
  assert.equal(rate("0", "0"), null);
  assert.equal(rate("80", "4"), 5);
  const row = {
    version: 0,
    extra: [{ name: "Thanks", url: "https://example.org" }],
    tests: { 1: blank() },
  };
  assert.ok(valid(row, 1));
  row.tests[1].counts = ["1", "2", "", ""];
  assert.ok(!valid(row, 1));
  row.tests[1] = blank();
  row.extra[0].url = "javascript:alert(1)";
  assert.ok(!valid(row, 1));
});
