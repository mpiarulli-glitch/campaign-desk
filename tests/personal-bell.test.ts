import assert from "node:assert/strict";
import test from "node:test";
import { responsibleForAlert } from "../src/lib/personal-bell";
test("explicit review assignment wins over account and email ownership", () => {
  const c = {
    internal_review_assignee: "Kristine Turner",
    email_owner: "michael",
    account_manager: "Cassidy",
  };
  assert.equal(responsibleForAlert(c, "michael", true), false);
  assert.equal(responsibleForAlert(c, "cassidy", true), false);
  assert.equal(responsibleForAlert(c, "kristine_turner", true), true);
  assert.equal(responsibleForAlert(c, "kristine_turner", false), false);
  assert.equal(responsibleForAlert(c, "michael", false), true);
  assert.equal(
    responsibleForAlert(
      { ...c, internal_review_assignee: "" },
      "cassidy",
      true,
    ),
    true,
  );
  assert.equal(
    responsibleForAlert(
      { ...c, email_owner: null, account_manager: null },
      "michael",
      false,
    ),
    false,
  );
});
