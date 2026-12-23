import { createHash } from "node:crypto";

// Only a digest is deployed. Rotate this digest to revoke the private viewing link.
const SHARE_DIGEST =
  "4796cfa5af2383708272e4aca2c24b66ff24bafb876bcbe50b48a53b09dca574";
export function validSalesShare(token: string): boolean {
  return (
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    createHash("sha256").update(token).digest("hex") === SHARE_DIGEST
  );
}
