import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("department pins carry forward without duplicates", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-snap-pin-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  t.after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { closeDbForTests } = await import("../src/lib/db");
  const revenue = await import("../src/lib/revenue");
  const depts = await import("../src/lib/snapshot-departments");
  t.after(() => closeDbForTests());

  const client = revenue.createRevClient({
    name: "12 Volt Power",
    businessModel: "home_service",
  });
  const week1 = "2026-11-09";
  const week2 = "2026-11-16";
  const week3 = "2026-11-23";

  const custom = depts.addDepartmentItem({
    clientId: client.id,
    weekStart: week1,
    department: "seo",
    body: "Month 1 October Content",
  });
  const linked = depts.addDepartmentItem({
    clientId: client.id,
    weekStart: week1,
    department: "seo",
    body: "Conducted technical SEO health checks",
    sourceKey: "todo:10415008653",
    status: "completed",
    completed: true,
  });
  assert.ok(custom && linked);
  assert.equal(depts.pinDepartmentItem(custom.id), true);
  assert.equal(depts.pinDepartmentItem(linked.id), true);

  const again = depts
    .departmentNotesForWeek(client.id, week1)
    .find((note) => note.department === "seo");
  assert.equal(again?.items.length, 2);
  assert.equal(again?.items.filter((item) => item.pinned).length, 2);

  function seo(week: string) {
    return depts
      .departmentNotesForWeek(client.id, week)
      .find((note) => note.department === "seo");
  }

  await t.test("the next week gets each pin once", () => {
    const first = seo(week2);
    assert.deepEqual(
      first?.items.map((item) => item.body).sort(),
      ["Conducted technical SEO health checks", "Month 1 October Content"]
    );
    assert.equal(first?.items.every((item) => item.pinned), true);
    const second = seo(week2);
    assert.equal(second?.items.length, 2);
  });

  await t.test("removing one week keeps the pin for the week after", () => {
    const current = seo(week2)?.items.find((item) => item.sourceKey === "todo:10415008653");
    assert.ok(current);
    assert.equal(depts.deleteDepartmentItem(current.id), true);
    assert.equal(
      seo(week2)?.items.some((item) => item.sourceKey === "todo:10415008653"),
      false
    );
    const later = seo(week3)?.items.find((item) => item.sourceKey === "todo:10415008653");
    assert.ok(later);
    assert.equal(later.pinned, true);
  });

  await t.test("unpin stops the next copy", () => {
    const carried = seo(week3)?.items.find((item) => item.body === "Month 1 October Content");
    assert.ok(carried);
    assert.equal(depts.unpinDepartmentItem(carried.id), true);
    const week4 = depts.departmentNotesForWeek(client.id, "2026-11-30");
    assert.equal(
      week4
        .find((note) => note.department === "seo")
        ?.items.some((item) => item.body === "Month 1 October Content"),
      false
    );
    assert.equal(
      week4
        .find((note) => note.department === "seo")
        ?.items.some((item) => item.sourceKey === "todo:10415008653"),
      true
    );
  });

  await t.test("moving a pinned item moves later weeks with it", () => {
    const row = seo(week3)?.items.find((item) => item.sourceKey === "todo:10415008653");
    assert.ok(row);
    const moved = depts.moveDepartmentItem({ itemId: row.id, department: "video" });
    assert.ok(moved);
    const week4 = depts.departmentNotesForWeek(client.id, "2026-12-07");
    assert.equal(
      week4.find((note) => note.department === "seo")?.items.some((item) => item.sourceKey === row.sourceKey),
      false
    );
    const video = week4
      .find((note) => note.department === "video")
      ?.items.find((item) => item.sourceKey === row.sourceKey);
    assert.ok(video);
    assert.equal(video.pinned, true);
  });

  await t.test("a deleted Basecamp to-do is marked once and not copied again", () => {
    const week = "2026-12-14";
    depts.departmentNotesForWeek(client.id, week);
    depts.refreshPinnedBasecampItems(client.id, week, [
      { sourceKey: "todo:other", title: "Still open", status: "in_progress" },
    ]);
    const notes = depts.departmentNotesForWeek(client.id, week);
    const copies = notes
      .flatMap((note) => note.items)
      .filter((item) => item.sourceKey === "todo:10415008653");
    assert.equal(copies.length, 1);
    assert.equal(copies[0].sourceMissing, true);
    depts.refreshPinnedBasecampItems(client.id, week, [
      {
        sourceKey: "todo:10415008653",
        title: "Conducted technical SEO health checks",
        status: "in_progress",
      },
      { sourceKey: "todo:other", title: "Still open", status: "in_progress" },
    ]);
    const restored = depts
      .departmentNotesForWeek(client.id, week)
      .flatMap((note) => note.items)
      .filter((item) => item.sourceKey === "todo:10415008653");
    assert.equal(restored.length, 1);
    assert.equal(restored[0].sourceMissing, false);
    assert.equal(restored[0].status, "in_progress");

    const card = depts.addDepartmentItem({
      clientId: client.id,
      weekStart: week,
      department: "video",
      body: "07 Oct Vid",
      sourceKey: "card:77",
    });
    assert.ok(card);
    assert.equal(depts.pinDepartmentItem(card.id), true);
    depts.refreshPinnedBasecampItems(client.id, week, [
      { sourceKey: "todo:other", title: "Still open", status: "in_progress" },
    ]);
    const untouched = depts
      .departmentNotesForWeek(client.id, week)
      .flatMap((note) => note.items)
      .find((item) => item.sourceKey === "card:77");
    assert.equal(untouched?.sourceMissing, false);
    depts.refreshPinnedBasecampItems(client.id, week, [
      { sourceKey: "todo:other", title: "Still open", status: "in_progress" },
      { sourceKey: "card:other", title: "Another card", status: "in_progress" },
    ]);
    const gone = depts
      .departmentNotesForWeek(client.id, week)
      .flatMap((note) => note.items)
      .filter((item) => item.sourceKey === "card:77");
    assert.equal(gone.length, 1);
    assert.equal(gone[0].sourceMissing, true);
  });
});

test("an unpinned line does not appear in a later week", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-snap-unpin-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  try {
    const { closeDbForTests } = await import("../src/lib/db");
    const revenue = await import("../src/lib/revenue");
    const depts = await import("../src/lib/snapshot-departments");
    const client = revenue.createRevClient({
      name: "Quiet Co",
      businessModel: "home_service",
    });
    depts.addDepartmentItem({
      clientId: client.id,
      weekStart: "2026-11-09",
      department: "seo",
      body: "One-off note",
    });
    const later = depts.departmentNotesForWeek(client.id, "2026-11-16");
    assert.equal(later.every((note) => note.items.length === 0), true);
    closeDbForTests();
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
