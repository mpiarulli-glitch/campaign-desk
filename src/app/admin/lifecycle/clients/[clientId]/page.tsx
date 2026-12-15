"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { clientPage, clientSection } from "@/lib/client-sections";

// Older bookmarks used a fragment, which is only available in the browser.
export default function ClientRedirect() {
  const { clientId } = useParams<{ clientId: string }>();
  const router = useRouter();
  useEffect(() => {
    const section = clientSection(window.location.hash.slice(1))?.id ?? "strategy";
    const period = new URLSearchParams(window.location.search).get("period");
    router.replace(clientPage(clientId, section, period || undefined));
  }, [clientId, router]);
  return <p className="lh-empty">Opening client…</p>;
}
