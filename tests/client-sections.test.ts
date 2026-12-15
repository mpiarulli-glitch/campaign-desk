import assert from "node:assert/strict";
import test from "node:test";
import { clientPage, clientSection, SECTIONS } from "../src/lib/client-sections";

test("each client section has a distinct page and preserves the selected month", () => {
  const ids = ["strategy", "questionnaire", "brand", "deliverables", "designs", "inspiration"];
  assert.deepEqual(SECTIONS.map(item => item.id), ids);
  for (const id of ids) {
    const section = clientSection(id);
    assert.ok(section);
    assert.equal(clientPage("a b", section.id, "2027-01"), `/admin/lifecycle/clients/a%20b/${id}?period=2027-01`);
  }
  assert.equal(clientSection("unknown"), undefined);
  assert.equal(clientPage("abc", "strategy"), "/admin/lifecycle/clients/abc/strategy");
});
