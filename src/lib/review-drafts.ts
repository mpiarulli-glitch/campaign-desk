export type DraftEnvelope<T> = { version: 1; savedAt: number; value: T | null };
let connection: Promise<IDBDatabase> | null = null;
let lastRevision = 0;
function mirrorKey(key: string) {
  return `cd-review-draft-mirror:${key}`;
}
function readMirror<T>(key: string): DraftEnvelope<T> | null {
  try {
    const row = JSON.parse(localStorage.getItem(mirrorKey(key)) || "null");
    return row?.version === 1 ? row : null;
  } catch {
    return null;
  }
}
/** Synchronous text safety net for pagehide, before an async IndexedDB transaction can finish. */
export function mirrorDraft<T>(
  key: string,
  value: T | null,
  revision = Math.max(Date.now(), lastRevision + 1),
): number {
  lastRevision = Math.max(lastRevision, revision);
  try {
    if ((readMirror(key)?.savedAt || 0) > revision) return revision;
    const row =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : null;
    const mirrorValue =
      row && Array.isArray(row.images) && row.images.length
        ? {
            ...row,
            images: [],
            draftImageIds: row.images.map((image) =>
              image && typeof image === "object"
                ? (image as { id?: string }).id
                : null,
            ),
            imagesNeedReattaching: true,
          }
        : value;
    const serialized = JSON.stringify({
      version: 1,
      savedAt: revision,
      value: mirrorValue,
    });
    if (serialized.length < 150_000)
      localStorage.setItem(mirrorKey(key), serialized);
  } catch {
    /* Primary IndexedDB storage still reports its own success/failure. */
  }
  return revision;
}
function database(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open("campaign-desk-review-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        connection = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      connection = null;
      reject(request.error);
    };
    request.onblocked = () => {
      connection = null;
      reject(new Error("Draft storage is blocked."));
    };
  });
  return connection;
}
export function reviewDraftKey(
  scope: string,
  token: string,
  email: string,
  variant: string,
  kind = "general",
): string {
  return JSON.stringify(["review-v1", scope, token, email, variant, kind]);
}
export async function readDraft<T>(key: string): Promise<T | null> {
  try {
    const db = await database();
    const row = await new Promise<DraftEnvelope<T> | null>(
      (resolve, reject) => {
        const request = db.transaction("drafts").objectStore("drafts").get(key);
        request.onsuccess = () =>
          resolve(request.result?.version === 1 ? request.result : null);
        request.onerror = () => reject(request.error);
      },
    );
    const mirror = readMirror<T>(key);
    if (mirror && (!row || mirror.savedAt > row.savedAt)) {
      const recovered = mirror.value as Record<string, unknown> | null;
      const prior = row?.value as Record<string, unknown> | undefined;
      if (
        recovered?.imagesNeedReattaching &&
        Array.isArray(recovered.draftImageIds) &&
        Array.isArray(prior?.images)
      ) {
        const ids = recovered.draftImageIds;
        const images = prior.images.filter(
          (image) =>
            image &&
            typeof image === "object" &&
            ids.includes((image as { id?: string }).id),
        );
        const result: Record<string, unknown> = {
          ...recovered,
          images,
          imagesNeedReattaching: images.length !== ids.length,
        };
        delete result.draftImageIds;
        if (!result.imagesNeedReattaching) delete result.imagesNeedReattaching;
        return result as T;
      }
      return mirror.value;
    }
    return row?.value ?? null;
  } catch (error) {
    const mirror = readMirror<T>(key);
    if (mirror) return mirror.value;
    throw error;
  }
}
export async function writeDraft<T>(
  key: string,
  value: T | null,
  revision = mirrorDraft(key, value),
): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("drafts", "readwrite");
    const store = tx.objectStore("drafts");
    if (value === null) store.delete(key);
    else store.put({ version: 1, savedAt: revision, value }, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export type ReviewResume = {
  emailId: string;
  variant: "a" | "b";
  scroll: number;
  focus: boolean;
  fit?: boolean;
};
export function readReviewResume(key: string): ReviewResume | null {
  try {
    const row = JSON.parse(localStorage.getItem(key) || "null");
    return row &&
      typeof row.emailId === "string" &&
      ["a", "b"].includes(row.variant)
      ? {
          emailId: row.emailId,
          variant: row.variant,
          scroll: Math.max(0, Number(row.scroll) || 0),
          focus: row.focus === true,
          fit: row.fit === true,
        }
      : null;
  } catch {
    return null;
  }
}
export function rememberReviewerName(token: string, name: string): void {
  try {
    localStorage.setItem(`cd_reviewer_name:${token}`, name);
  } catch {
    /* Draft storage reports its own status. */
  }
}
export function rememberedReviewerName(token: string): string | null {
  try {
    return localStorage.getItem(`cd_reviewer_name:${token}`);
  } catch {
    return null;
  }
}
