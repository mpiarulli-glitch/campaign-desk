// What each department did on a client's weekly snapshot.
//
// departmentNotesForWeek returns every section. The team desk filters that
// list for the signed-in person (see snapshot-department-access). The client,
// the Friday email, and the Basecamp post only receive departments that have
// at least one item. Deliverable rows are a different record and are not
// read or removed here.
//
// Older builds stored one text blob in snapshot_department_notes. The first
// read copies that blob into a single list item and marks the blob migrated,
// so clearing the list later does not bring the blob back.

import { nanoid } from "nanoid";
import { getDb, nowIso } from "./db";
import {
  SNAPSHOT_DEPARTMENTS,
  isSnapshotDepartment,
  snapshotItemStatusFrom,
  type SnapshotDepartmentSlug,
  type SnapshotItemStatus,
} from "./snapshot-department-list";

export {
  SNAPSHOT_DEPARTMENTS,
  departmentLabel,
  isSnapshotDepartment,
  type SnapshotDepartmentSlug,
} from "./snapshot-department-list";

export type SnapshotDepartmentItem = {
  id: string;
  body: string;
  /** True when status is completed. Kept so older readers still see the check. */
  completed: boolean;
  status: SnapshotItemStatus;
  sourceKey: string;
  /** "sent" keeps the Sent for approval badge. Empty for a normal line. */
  mark: "" | "sent";
  /** Set when this line is carried by an active pin. */
  pinned: boolean;
  /** The pinned Basecamp to-do is gone, so this week keeps one marked line. */
  sourceMissing: boolean;
};

export type SnapshotDepartmentNote = {
  department: SnapshotDepartmentSlug;
  label: string;
  items: SnapshotDepartmentItem[];
};

type ItemRow = {
  id: string;
  department: string;
  body: string;
  sort_order: number;
  completed: number;
  source_key: string;
  mark: string;
  status?: string;
  pin_id?: string;
  source_missing?: number;
};

/** Copy each unmigrated single-note blob into one list item. Idempotent. */
export function migrateLegacyDepartmentNotes(): void {
  const db = getDb();
  const pending = db
    .prepare(
      `SELECT id, client_id, week_start, department, body, logged_by, created_at
       FROM snapshot_department_notes
       WHERE migrated = 0`
    )
    .all() as Array<{
    id: string;
    client_id: string;
    week_start: string;
    department: string;
    body: string;
    logged_by: string;
    created_at: string;
  }>;
  if (!pending.length) return;
  const insert = db.prepare(
    `INSERT INTO snapshot_department_items
       (id, client_id, week_start, department, body, sort_order, logged_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
  );
  const mark = db.prepare(
    `UPDATE snapshot_department_notes SET migrated = 1 WHERE id = ?`
  );
  const now = nowIso();
  const run = db.transaction(() => {
    for (const row of pending) {
      const body = (row.body || "").trim();
      if (body) {
        insert.run(
          nanoid(12),
          row.client_id,
          row.week_start,
          row.department,
          body,
          row.logged_by || "",
          row.created_at || now,
          now
        );
      }
      mark.run(row.id);
    }
  });
  run();
}

type PinRow = {
  id: string;
  client_id: string;
  department: string;
  body: string;
  source_key: string;
  source_url: string;
  status: string;
};

function isUniqueConstraint(err: unknown): boolean {
  const code = (err as { code?: string })?.code || "";
  return code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT";
}

/**
 * Copy each active pin into this week once. A row already tied to the pin,
 * or the same Basecamp id / custom text, is reused. Safe to call on every read.
 */
export function ensureDepartmentPins(clientId: string, weekStart: string): void {
  const db = getDb();
  const pins = db
    .prepare(
      `SELECT id, client_id, department, body, source_key, source_url, status
       FROM snapshot_department_pins
       WHERE client_id = ? AND active = 1`
    )
    .all(clientId) as PinRow[];
  if (!pins.length) return;
  const now = nowIso();
  const byPin = db.prepare(
    `SELECT id FROM snapshot_department_items
     WHERE client_id = ? AND week_start = ? AND pin_id = ?`
  );
  const byKey = db.prepare(
    `SELECT id FROM snapshot_department_items
     WHERE client_id = ? AND week_start = ? AND source_key = ? AND source_key != ''`
  );
  const byText = db.prepare(
    `SELECT id FROM snapshot_department_items
     WHERE client_id = ? AND week_start = ? AND department = ?
       AND source_key = '' AND body = ?`
  );
  const claim = db.prepare(
    `UPDATE snapshot_department_items
       SET pin_id = ?, updated_at = ?
     WHERE id = ? AND pin_id = ''`
  );
  const nextOrder = db.prepare(
    `SELECT COALESCE(MAX(sort_order), -1) AS n
     FROM snapshot_department_items
     WHERE client_id = ? AND week_start = ? AND department = ?`
  );
  const insert = db.prepare(
    `INSERT INTO snapshot_department_items
       (id, client_id, week_start, department, body, sort_order, logged_by,
        created_at, updated_at, completed, source_key, mark, status, pin_id, source_missing)
     VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, '', ?, ?, 0)`
  );
  const run = db.transaction(() => {
    for (const pin of pins) {
      if (!isSnapshotDepartment(pin.department)) continue;
      const body = (pin.body || "").trim();
      if (!body) continue;
      if (byPin.get(clientId, weekStart, pin.id)) continue;
      const sourceKey = (pin.source_key || "").trim();
      const existing = sourceKey
        ? (byKey.get(clientId, weekStart, sourceKey) as { id: string } | undefined)
        : (byText.get(clientId, weekStart, pin.department, body) as { id: string } | undefined);
      if (existing) {
        claim.run(pin.id, now, existing.id);
        continue;
      }
      const order = (nextOrder.get(clientId, weekStart, pin.department) as { n: number }).n + 1;
      const status = snapshotItemStatusFrom({ status: pin.status });
      try {
        insert.run(
          nanoid(12),
          clientId,
          weekStart,
          pin.department,
          body,
          order,
          now,
          now,
          status === "completed" ? 1 : 0,
          sourceKey,
          status,
          pin.id
        );
      } catch (err) {
        if (!isUniqueConstraint(err)) throw err;
      }
    }
  });
  run();
}

export type PinnedLiveTodo = {
  sourceKey: string;
  title: string;
  status: SnapshotItemStatus;
};

/**
 * Refresh pinned Basecamp lines from a successful to-do read.
 * An empty list is ignored so a failed or blank read is not treated as deletion.
 * A missing id is marked on the one existing line. It does not insert another.
 * A to-do is marked missing only when the read included to-dos, and a card
 * only when the read included cards, so a partial walk is not a deletion.
 */
export function refreshPinnedBasecampItems(
  clientId: string,
  weekStart: string,
  live: PinnedLiveTodo[]
): void {
  if (!live.length) return;
  const db = getDb();
  const pins = db
    .prepare(
      `SELECT id, body, source_key, status
       FROM snapshot_department_pins
       WHERE client_id = ? AND active = 1 AND source_key != ''`
    )
    .all(clientId) as Array<{ id: string; body: string; source_key: string; status: string }>;
  if (!pins.length) return;
  const byKey = new Map(live.map((row) => [row.sourceKey, row]));
  const sawTodo = live.some((row) => row.sourceKey.startsWith("todo:"));
  const sawCard = live.some((row) => row.sourceKey.startsWith("card:"));
  const now = nowIso();
  const run = db.transaction(() => {
    const itemStmt = db.prepare(
      `SELECT id, body FROM snapshot_department_items
       WHERE client_id = ? AND week_start = ? AND pin_id = ?`
    );
    const markMissing = db.prepare(
      `UPDATE snapshot_department_items
         SET source_missing = 1, updated_at = ?
       WHERE id = ?`
    );
    const markFound = db.prepare(
      `UPDATE snapshot_department_items
         SET source_missing = 0, body = ?, status = ?, completed = ?, updated_at = ?
       WHERE id = ?`
    );
    const touchPin = db.prepare(
      `UPDATE snapshot_department_pins
         SET body = ?, status = ?, updated_at = ?
       WHERE id = ?`
    );
    for (const pin of pins) {
      const item = itemStmt.get(clientId, weekStart, pin.id) as
        | { id: string; body: string }
        | undefined;
      if (!item) continue;
      const hit = byKey.get(pin.source_key);
      if (!hit) {
        const card = pin.source_key.startsWith("card:");
        if (card ? sawCard : sawTodo) markMissing.run(now, item.id);
        continue;
      }
      const status = snapshotItemStatusFrom({ status: hit.status });
      const nextBody = item.body === pin.body && hit.title.trim() ? hit.title.trim() : item.body;
      markFound.run(nextBody, status, status === "completed" ? 1 : 0, now, item.id);
      touchPin.run(hit.title.trim() || pin.body, status, now, pin.id);
    }
  });
  run();
}

export function pinDepartmentItem(itemId: string): boolean {
  const db = getDb();
  const item = db
    .prepare(
      `SELECT id, client_id, week_start, department, body, source_key, status, pin_id
       FROM snapshot_department_items WHERE id = ?`
    )
    .get(itemId) as
    | {
        id: string;
        client_id: string;
        week_start: string;
        department: string;
        body: string;
        source_key: string;
        status: string;
        pin_id: string;
      }
    | undefined;
  if (!item || !isSnapshotDepartment(item.department)) return false;
  if ((item.pin_id || "").trim()) return true;
  const body = item.body.trim();
  if (!body) return false;
  const sourceKey = (item.source_key || "").trim();
  const now = nowIso();
  const existing = sourceKey
    ? (db
        .prepare(
          `SELECT id FROM snapshot_department_pins
           WHERE client_id = ? AND department = ? AND source_key = ? AND active = 1`
        )
        .get(item.client_id, item.department, sourceKey) as { id: string } | undefined)
    : (db
        .prepare(
          `SELECT id FROM snapshot_department_pins
           WHERE client_id = ? AND department = ? AND source_key = '' AND body = ? AND active = 1`
        )
        .get(item.client_id, item.department, body) as { id: string } | undefined);
  const pinId = existing?.id || nanoid(12);
  const run = db.transaction(() => {
    if (!existing) {
      db.prepare(
        `INSERT INTO snapshot_department_pins
           (id, client_id, department, body, source_key, source_url, status, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '', ?, 1, ?, ?)`
      ).run(pinId, item.client_id, item.department, body, sourceKey, item.status || "in_progress", now, now);
    }
    db.prepare(
      `UPDATE snapshot_department_items SET pin_id = ?, updated_at = ? WHERE id = ?`
    ).run(pinId, now, item.id);
  });
  try {
    run();
  } catch (err) {
    if (!isUniqueConstraint(err)) throw err;
    return false;
  }
  return true;
}

export function unpinDepartmentItem(itemId: string): boolean {
  const db = getDb();
  const item = db
    .prepare(`SELECT id, pin_id FROM snapshot_department_items WHERE id = ?`)
    .get(itemId) as { id: string; pin_id: string } | undefined;
  if (!item) return false;
  const pinId = (item.pin_id || "").trim();
  if (!pinId) return true;
  const now = nowIso();
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE snapshot_department_pins SET active = 0, updated_at = ? WHERE id = ?`
    ).run(now, pinId);
    db.prepare(
      `UPDATE snapshot_department_items SET pin_id = '', updated_at = ? WHERE pin_id = ?`
    ).run(now, pinId);
  });
  run();
  return true;
}

/** Every section, in display order. A department with no items has []. */
export function departmentNotesForWeek(
  clientId: string,
  weekStart: string
): SnapshotDepartmentNote[] {
  migrateLegacyDepartmentNotes();
  ensureDepartmentPins(clientId, weekStart);
  const rows = getDb()
    .prepare(
      `SELECT id, department, body, sort_order, completed, source_key, mark, status,
              pin_id, source_missing
       FROM snapshot_department_items
       WHERE client_id = ? AND week_start = ? AND hidden = 0
       ORDER BY sort_order ASC, created_at ASC, id ASC`
    )
    .all(clientId, weekStart) as ItemRow[];
  const bySlug = new Map<string, SnapshotDepartmentItem[]>();
  for (const row of rows) {
    const body = (row.body || "").trim();
    if (!body) continue;
    const list = bySlug.get(row.department) || [];
    const mark = row.mark === "sent" ? "sent" : "";
    const status = snapshotItemStatusFrom({
      status: row.status,
      completed: row.completed,
      mark,
    });
    list.push({
      id: row.id,
      body,
      completed: status === "completed",
      status,
      sourceKey: row.source_key || "",
      mark,
      pinned: Boolean((row.pin_id || "").trim()),
      sourceMissing: row.source_missing === 1,
    });
    bySlug.set(row.department, list);
  }
  return SNAPSHOT_DEPARTMENTS.map((dept) => ({
    department: dept.slug,
    label: dept.label,
    items: bySlug.get(dept.slug) || [],
  }));
}

/** Client-facing list: departments that have items, still in display order. */
export function filledDepartmentNotes(
  clientId: string,
  weekStart: string
): SnapshotDepartmentNote[] {
  return departmentNotesForWeek(clientId, weekStart).filter((note) => note.items.length > 0);
}

export function addDepartmentItem(input: {
  clientId: string;
  weekStart: string;
  department: SnapshotDepartmentSlug;
  body: string;
  loggedBy?: string;
  /** Set when the line is a completed Basecamp to-do. */
  completed?: boolean;
  status?: SnapshotItemStatus;
  sourceKey?: string;
  /** "sent" when the line came from a Sent-for-approval card. */
  mark?: "" | "sent";
}): SnapshotDepartmentItem | null {
  const body = input.body.trim();
  if (!body) return null;
  migrateLegacyDepartmentNotes();
  const db = getDb();
  const now = nowIso();
  const max = db
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS n
       FROM snapshot_department_items
       WHERE client_id = ? AND week_start = ? AND department = ?`
    )
    .get(input.clientId, input.weekStart, input.department) as { n: number };
  const id = nanoid(12);
  const sourceKey = (input.sourceKey || "").trim();
  const mark = input.mark === "sent" ? "sent" : "";
  const status = snapshotItemStatusFrom({
    status: input.status,
    completed: input.completed,
    mark,
  });
  const completed = status === "completed" ? 1 : 0;
  db.prepare(
    `INSERT INTO snapshot_department_items
       (id, client_id, week_start, department, body, sort_order, logged_by,
        created_at, updated_at, completed, source_key, mark, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.clientId,
    input.weekStart,
    input.department,
    body,
    (max?.n ?? -1) + 1,
    input.loggedBy || "",
    now,
    now,
    completed,
    sourceKey,
    mark,
    status
  );
  return {
    id,
    body,
    completed: Boolean(completed),
    status,
    sourceKey,
    mark,
    pinned: false,
    sourceMissing: false,
  };
}

export function updateDepartmentItem(input: {
  itemId: string;
  body?: string;
  completed?: boolean;
  status?: SnapshotItemStatus;
  loggedBy?: string;
}): SnapshotDepartmentItem | null {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT id, body, completed, source_key, mark, status, pin_id, source_missing
       FROM snapshot_department_items WHERE id = ?`
    )
    .get(input.itemId) as
    | {
        id: string;
        body: string;
        completed: number;
        source_key: string;
        mark: string;
        status: string;
        pin_id: string;
        source_missing: number;
      }
    | undefined;
  if (!existing) return null;
  const body = input.body === undefined ? existing.body : input.body.trim();
  if (!body) return null;
  const mark = existing.mark === "sent" ? "sent" : "";
  let status = snapshotItemStatusFrom({
    status: existing.status,
    completed: existing.completed,
    mark,
  });
  if (input.status) status = input.status;
  else if (input.completed === true) status = "completed";
  else if (input.completed === false && status === "completed") status = "in_progress";
  const completed = status === "completed" ? 1 : 0;
  const now = nowIso();
  db.prepare(
    `UPDATE snapshot_department_items
       SET body = ?, completed = ?, status = ?, logged_by = ?, updated_at = ?
     WHERE id = ?`
  ).run(body, completed, status, input.loggedBy || "", now, input.itemId);
  const pinId = (existing.pin_id || "").trim();
  if (pinId && body !== existing.body.trim()) {
    try {
      db.prepare(
        `UPDATE snapshot_department_pins
           SET body = ?, updated_at = ?
         WHERE id = ? AND active = 1`
      ).run(body, now, pinId);
    } catch (err) {
      if (!isUniqueConstraint(err)) throw err;
    }
  }
  return {
    id: existing.id,
    body,
    completed: Boolean(completed),
    status,
    sourceKey: existing.source_key || "",
    mark,
    pinned: Boolean((existing.pin_id || "").trim()),
    sourceMissing: existing.source_missing === 1,
  };
}

/**
 * Move an item to a department and place it before `beforeId`, or at the end.
 * Text, check, Basecamp id, and sent-for-approval mark stay on the row.
 */
export function moveDepartmentItem(input: {
  itemId: string;
  department: SnapshotDepartmentSlug;
  beforeId?: string | null;
}): { clientId: string; weekStart: string } | null {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT id, client_id, week_start, pin_id, source_key, body
       FROM snapshot_department_items WHERE id = ?`
    )
    .get(input.itemId) as
    | {
        id: string;
        client_id: string;
        week_start: string;
        pin_id: string;
        source_key: string;
        body: string;
      }
    | undefined;
  if (!existing) return null;
  const siblings = db
    .prepare(
      `SELECT id FROM snapshot_department_items
       WHERE client_id = ? AND week_start = ? AND department = ? AND id != ? AND hidden = 0
       ORDER BY sort_order ASC, created_at ASC, id ASC`
    )
    .all(existing.client_id, existing.week_start, input.department, existing.id) as Array<{
    id: string;
  }>;
  const ids = siblings.map((row) => row.id);
  const before = (input.beforeId || "").trim();
  const index = before ? ids.indexOf(before) : -1;
  if (index >= 0) ids.splice(index, 0, existing.id);
  else ids.push(existing.id);
  const now = nowIso();
  const place = db.prepare(
    `UPDATE snapshot_department_items
       SET department = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`
  );
  const run = db.transaction(() => {
    ids.forEach((id, order) => {
      place.run(input.department, order, now, id);
    });
    const pinId = (existing.pin_id || "").trim();
    if (!pinId) return;
    const sourceKey = (existing.source_key || "").trim();
    const clash = sourceKey
      ? (db
          .prepare(
            `SELECT id FROM snapshot_department_pins
             WHERE client_id = ? AND department = ? AND source_key = ? AND active = 1 AND id != ?`
          )
          .get(existing.client_id, input.department, sourceKey, pinId) as { id: string } | undefined)
      : (db
          .prepare(
            `SELECT id FROM snapshot_department_pins
             WHERE client_id = ? AND department = ? AND source_key = '' AND body = ? AND active = 1 AND id != ?`
          )
          .get(existing.client_id, input.department, existing.body.trim(), pinId) as
          | { id: string }
          | undefined);
    if (clash) {
      db.prepare(
        `UPDATE snapshot_department_items SET pin_id = ?, updated_at = ? WHERE pin_id = ?`
      ).run(clash.id, now, pinId);
      db.prepare(
        `UPDATE snapshot_department_pins SET active = 0, updated_at = ? WHERE id = ?`
      ).run(now, pinId);
      return;
    }
    db.prepare(
      `UPDATE snapshot_department_pins
         SET department = ?, updated_at = ?
       WHERE id = ? AND active = 1`
    ).run(input.department, now, pinId);
  });
  run();
  return { clientId: existing.client_id, weekStart: existing.week_start };
}

export function departmentHasSourceKey(
  clientId: string,
  weekStart: string,
  sourceKey: string
): boolean {
  const key = sourceKey.trim();
  if (!key) return false;
  const row = getDb()
    .prepare(
      `SELECT id FROM snapshot_department_items
       WHERE client_id = ? AND week_start = ? AND source_key = ?
       LIMIT 1`
    )
    .get(clientId, weekStart, key) as { id: string } | undefined;
  return Boolean(row);
}

/** Show a line that was removed from this week only, when the team adds it again. */
export function revealDepartmentSource(
  clientId: string,
  weekStart: string,
  sourceKey: string
): void {
  const key = sourceKey.trim();
  if (!key) return;
  getDb()
    .prepare(
      `UPDATE snapshot_department_items
         SET hidden = 0, updated_at = ?
       WHERE client_id = ? AND week_start = ? AND source_key = ? AND hidden = 1`
    )
    .run(nowIso(), clientId, weekStart, key);
}

export function departmentItemClientId(itemId: string): string | null {
  return departmentItemLocation(itemId)?.clientId || null;
}

export function departmentItemLocation(itemId: string): {
  clientId: string;
  weekStart: string;
  department: string;
} | null {
  const row = getDb()
    .prepare(
      `SELECT client_id, week_start, department
       FROM snapshot_department_items WHERE id = ?`
    )
    .get(itemId) as
    | { client_id: string; week_start: string; department: string }
    | undefined;
  if (!row) return null;
  return {
    clientId: row.client_id,
    weekStart: row.week_start,
    department: row.department,
  };
}

/**
 * Drop one line.
 * A pinned line stays in the week as a hidden row so the pin is not copied
 * back into this week. The pin itself stays active for later weeks.
 * Unpin clears pin_id first, and that path deletes the row.
 */
export function deleteDepartmentItem(itemId: string): boolean {
  const db = getDb();
  const row = db
    .prepare(`SELECT pin_id FROM snapshot_department_items WHERE id = ?`)
    .get(itemId) as { pin_id: string } | undefined;
  if (!row) return false;
  if ((row.pin_id || "").trim()) {
    const hidden = db
      .prepare(
        `UPDATE snapshot_department_items
           SET hidden = 1, updated_at = ?
         WHERE id = ?`
      )
      .run(nowIso(), itemId);
    return hidden.changes > 0;
  }
  const res = db.prepare(`DELETE FROM snapshot_department_items WHERE id = ?`).run(itemId);
  return res.changes > 0;
}
