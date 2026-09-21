import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuditEvent } from "../api";

export function ActivityPage() {
  const { id } = useParams();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api
      .activity(id)
      .then((data) => setEvents(data.events))
      .catch((err: Error) => setError(err.message));
  }, [id]);

  return (
    <section>
      <div className="pagehead">
        <div>
          <h1 className="pagehead__title">Activity</h1>
          <p className="pagehead__sub">Every Yahoo write this agent attempted.</p>
        </div>
        <Link className="button button--ghost" to={`/teams/${id}`}>
          Back to roster
        </Link>
      </div>
      {error ? <p className="banner banner--error">{error}</p> : null}
      <ul className="activity">
        {events.map((event) => (
          <li key={event.id} className="activity__item">
            <span className="activity__action">{event.action}</span>
            <span className="activity__time">{new Date(event.createdAt).toLocaleString()}</span>
            <pre className="activity__detail">{JSON.stringify(event.detail, null, 2)}</pre>
          </li>
        ))}
      </ul>
    </section>
  );
}
