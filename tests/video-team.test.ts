import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { getDb, closeDbForTests } from "../src/lib/db";
import { teamMonth, shiftMonth } from "../src/lib/video-team";

test("monthly team view separates real shoots, pending requests and unassigned work", () => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-"));
  try {
    process.chdir(dir);
    const db = getDb();
    db.exec(`
 INSERT INTO videographers(id,name,created_at,updated_at) VALUES('v','Sample','','');
 INSERT INTO rev_clients(id,name,videographer_id,production_enrolled,created_at,updated_at) VALUES('c','Sample','v',1,'','');
 INSERT INTO scheduled_sends(id,title,client_id,send_date,status,requested_by_client,production_brief,cancelled_at,created_at,updated_at) VALUES
 ('done','Shoot','c','2025-12-01','sent',1,'',NULL,'',''),
 ('manual','Manual','c','2025-12-04','sent',0,'{"location":"Studio"}',NULL,'',''),
 ('cancel','Cancelled','c','2025-12-05','sent',1,'','2025-12-03','',''),
 ('ad','Editorial','c','2025-12-06','sent',0,'content',NULL,'',''),
 ('pending','Request',NULL,'2025-12-31','requested',1,'',NULL,'',''),
 ('later','Next month','c','2026-01-01','sent',1,'',NULL,'','')
 `);
    const { team, shoots } = teamMonth("2025-12");
    assert.deepEqual(
      shoots.map((s) => s.id),
      ["done", "manual", "pending"],
    );
    assert.equal(team.find((p) => p.id === "v")?.assigned.length, 2);
    assert.equal(
      team.find((p) => p.id === "unassigned")?.assigned[0].stage,
      "Requested",
    );
    assert.equal(shiftMonth("2025-12", 1), "2026-01");
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
