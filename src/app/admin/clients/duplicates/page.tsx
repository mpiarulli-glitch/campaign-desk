"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Evidence = {
  campaigns: number;
  snapshotRows: number;
  forecastTasks: number;
  forecastHours: number;
  sends: number;
  metrics: number;
  contacts: number;
  basecamp: number;
  integrations: number;
};

type Member = {
  id: string;
  name: string;
  createdAt: string;
  active: boolean;
  archived: boolean;
  basecampProjectId: string;
  contactName: string;
  contactEmail: string;
  evidence: Evidence;
  score: number;
};

type Group = {
  key: string;
  survivorId: string;
  survivorWillBeActive: boolean;
  members: Member[];
};

function evidenceLine(member: Member): string {
  const bits: string[] = [];
  const ev = member.evidence;
  if (ev.campaigns) bits.push(`${ev.campaigns} campaign${ev.campaigns === 1 ? "" : "s"}`);
  if (ev.snapshotRows) bits.push(`${ev.snapshotRows} snapshot row${ev.snapshotRows === 1 ? "" : "s"}`);
  if (ev.forecastTasks || ev.forecastHours) {
    bits.push(`${ev.forecastTasks} forecast task${ev.forecastTasks === 1 ? "" : "s"}, ${ev.forecastHours}h`);
  }
  if (ev.sends) bits.push(`${ev.sends} calendar send${ev.sends === 1 ? "" : "s"}`);
  if (ev.metrics) bits.push(`${ev.metrics} metric month${ev.metrics === 1 ? "" : "s"}`);
  if (ev.contacts) bits.push(member.contactName || member.contactEmail || "contact on file");
  if (ev.basecamp) bits.push(`Basecamp ${member.basecampProjectId}`);
  if (ev.integrations) bits.push(`${ev.integrations} integration${ev.integrations === 1 ? "" : "s"}`);
  if (member.archived) bits.push("archived");
  else if (!member.active) bits.push("inactive");
  return bits.length ? bits.join(" · ") : "No campaigns, hours, snapshots, contacts, or Basecamp link";
}

export default function DuplicateClientsPage() {
  const router = useRouter();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/client-duplicates");
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || "Could not load duplicate accounts.");
      setGroups([]);
      return;
    }
    setGroups(Array.isArray(json.groups) ? json.groups : []);
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  async function merge(group: Group) {
    const survivor = group.members.find((member) => member.id === group.survivorId);
    if (!survivor) return;
    const others = group.members.filter((member) => member.id !== group.survivorId);
    const lines = others.map((member) => `${member.name} (${member.id})`).join("\n");
    const ok = window.confirm(
      `Merge into ${survivor.name} (${survivor.id})?\n\n${lines}\n\nCampaigns, forecast hours, snapshots, contacts, and Basecamp links move onto the account that is kept. Overlapping metric months are added together. The other rows are archived. This does not run unless you confirm.`
    );
    if (!ok) return;
    setBusy(group.survivorId);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/client-duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ survivorId: group.survivorId, confirm: "merge" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not merge those accounts.");
      } else if (json.alreadyMerged) {
        setNotice(`${survivor.name} was already merged.`);
      } else {
        const left = Array.isArray(json.basecampLeftBehind) ? json.basecampLeftBehind : [];
        setNotice(
          left.length
            ? `${survivor.name} kept its Basecamp project. The other project id (${left.join(", ")}) stays on the archived row.`
            : `${survivor.name} now holds the other row's campaigns, hours, and history.`
        );
      }
      await load();
    } catch {
      setError("Could not reach the server.");
    }
    setBusy("");
  }

  return (
    <div className="ops-scope">
      <div className="ops-page">
        <div className="ops-page-head">
          <div>
            <p className="ops-eyebrow">Clients</p>
            <h1 className="ops-title">Duplicate accounts.</h1>
            <p className="ops-sub">
              Same account name, more than one row. The row that already holds the work is the one
              kept. Nothing here changes production data until you merge and confirm.
            </p>
          </div>
        </div>

        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="ops-sub">{notice}</p> : null}

        {groups === null ? (
          <p className="muted">Loading...</p>
        ) : groups.length === 0 ? (
          <p className="muted">No duplicate accounts.</p>
        ) : (
          <div className="stack">
            {groups.map((group) => {
              const survivor = group.members.find((member) => member.id === group.survivorId);
              return (
                <section key={group.key} className="card card-pad stack">
                  <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                    <strong>{survivor?.name || group.key}</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy === group.survivorId}
                      onClick={() => void merge(group)}
                    >
                      {busy === group.survivorId ? "Merging..." : `Merge into ${survivor?.name || "the kept account"}`}
                    </button>
                  </div>
                  <ul className="stack" style={{ margin: 0, paddingLeft: 18 }}>
                    {group.members.map((member) => (
                      <li key={member.id}>
                        <div>
                          {member.name}{" "}
                          <span className="muted">
                            {member.id}
                            {member.id === group.survivorId ? " · kept" : " · archived on merge"}
                          </span>
                        </div>
                        <div className="muted" style={{ fontSize: 13 }}>
                          {evidenceLine(member)}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
