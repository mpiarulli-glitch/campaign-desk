import { can } from "./auth";

/** Who can check things off on the Campaigns Clients view: the same people who
 * can log off-app sends on the Lifecycle hub or edit clients. */
export async function canMarkDeskDone(): Promise<boolean> {
  return (await can("page.lifecycle")) || (await can("tool.client_edit"));
}
