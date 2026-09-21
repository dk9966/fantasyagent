import { useEffect, useState } from "react";
import { api, type Proposal } from "../api";
import { ProposalEvidence } from "../components/ProposalEvidence";

export function InboxPage() {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const data = await api.proposals();
    setProposals(data.proposals);
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, []);

  async function act(id: string, kind: "approve" | "reject") {
    setBusy(id);
    try {
      if (kind === "approve") await api.approve(id);
      else await api.reject(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  const pending = proposals.filter((p) => p.status === "pending");
  const done = proposals.filter((p) => p.status !== "pending");

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Inbox</h1>
          <p className="pagehead__sub">Approve add/drops and trades. Auto-claims show as already done.</p>
        </div>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      {!pending.length ? <p className="status">Nothing waiting on you.</p> : null}
      <ul className="proposallist">
        {pending.map((proposal) => (
          <li key={proposal.id} className="proposal">
            <ProposalHeader proposal={proposal} />
            <p className="proposal__body">{proposal.rationale}</p>
            <ProposalEvidence evidence={proposal.evidence} />
            <div className="proposal__actions">
              <button className="button button--primary" type="button" disabled={busy === proposal.id} onClick={() => void act(proposal.id, "approve")}>
                Approve
              </button>
              <button className="button" type="button" disabled={busy === proposal.id} onClick={() => void act(proposal.id, "reject")}>
                Reject
              </button>
            </div>
          </li>
        ))}
      </ul>
      {done.length ? <h2 className="pagehead__title">History</h2> : null}
      <ul className="proposallist">
        {done.slice(0, 20).map((proposal) => (
          <li key={proposal.id} className="proposal proposal--done">
            <ProposalHeader proposal={proposal} />
            <p className="proposal__body">{proposal.rationale}</p>
            <ProposalEvidence evidence={proposal.evidence} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProposalHeader({ proposal }: { proposal: Proposal }) {
  const add = proposal.payload.addPlayerName;
  const drop = proposal.payload.dropPlayerName;
  return (
    <div className="proposal__head">
      <p className="proposal__kind">
        {proposal.kind.replace("_", "/")} · {proposal.teamName} · {proposal.status.replace("_", " ")}
      </p>
      {typeof add === "string" ? (
        <p className="proposal__move">
          Add <strong>{add}</strong>
          {typeof drop === "string" ? (
            <>
              , drop <strong>{drop}</strong>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
