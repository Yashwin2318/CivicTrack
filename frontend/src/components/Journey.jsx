import { useEffect, useState } from "react";
import { buildTimeline } from "../lib/lifecycle";
import { formatDateTime } from "./ui";

const STEPS = [
  { key: "submitted", title: "Submitted", actions: ["created"] },
  { key: "assigned", title: "Assigned", actions: ["assigned", "auto_assigned", "reassigned", "accepted"] },
  { key: "working", title: "Work in progress", actions: ["work_started", "progress_update"] },
  { key: "resolved", title: "Resolved", actions: ["resolved", "closed"] },
];

// How far along each status is: index of the last finished step.
const DONE_UPTO = { PENDING: 0, ASSIGNED: 1, IN_PROGRESS: 2, REOPENED: 0, RESOLVED: 3, CLOSED: 3, REJECTED: 0 };

function latestAt(history, actions) {
  const hits = history.filter((h) => actions.includes(h.action) && h.date);
  return hits.length ? hits[hits.length - 1].date : null;
}

/** Derives the four-step journey from the complaint's real status and audit history. */
function journeySteps(complaint) {
  const history = buildTimeline(complaint);
  const status = complaint.status;
  const doneUpto = DONE_UPTO[status] ?? 0;
  const final = status === "RESOLVED" || status === "CLOSED";
  return STEPS.map((step, i) => {
    // Use the complaint's own timestamps where they exist so the journey matches the details below it.
    const own = { submitted: complaint.createdDate, resolved: complaint.resolvedDate }[step.key];
    const at = own || latestAt(history, step.actions);
    let state = i <= doneUpto ? "done" : i === doneUpto + 1 && !final ? "current" : "todo";
    let title = step.title;
    let note = state === "done" ? (at ? formatDateTime(at) : "Done") : state === "current" ? "Happening now" : "Pending";
    if (status === "REJECTED" && i === 1) {
      state = "alert"; title = "Closed without action"; note = complaint.rejectionReason || "Not taken up";
    } else if (status === "REJECTED" && i > 1) {
      state = "todo"; note = "—";
    } else if (status === "REOPENED" && i === 1) {
      state = "alert"; title = "Reopened"; note = `Back in the queue${complaint.reopenCount ? ` (reopened ${complaint.reopenCount}×)` : ""}`;
    } else if (status === "PENDING" && i === 1) {
      note = "Waiting for the next free officer";
    } else if (status === "ASSIGNED" && i === 2) {
      note = "Officer will start work";
    }
    return { ...step, title, state, note };
  });
}

export function Journey({ complaint }) {
  const steps = journeySteps(complaint);
  const lastDone = steps.reduce((n, s, i) => (s.state === "done" ? i : n), 0);
  const [fill, setFill] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setFill(lastDone), 60);
    return () => clearTimeout(t);
  }, [lastDone]);
  const span = 66 * (steps.length - 1);
  return (
    <div className="ct-journey">
      <span className="ct-journey-track" style={{ height: span }} aria-hidden="true" />
      <span className="ct-journey-fill" style={{ height: (fill / (steps.length - 1)) * span }} aria-hidden="true" />
      <ol aria-label="Complaint journey">
      {steps.map((s, i) => (
        <li key={s.key} className={s.state} aria-current={s.state === "current" ? "step" : undefined}>
          <span className="ct-journey-node" aria-hidden="true">
            {s.state === "current" && <span className="ct-ring" />}
            <b>{s.state === "done" ? "✓" : s.state === "alert" ? "!" : i + 1}</b>
          </span>
          <span className="ct-journey-text">
            <strong>{s.title}</strong>
            <span>{s.note}</span>
          </span>
        </li>
      ))}
      </ol>
    </div>
  );
}

const CIRC = 2 * Math.PI * 64;
const pad = (n) => String(n).padStart(2, "0");

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [active]);
  return now;
}

/** Live countdown ring for the complaint's SLA deadline. */
export function SlaClock({ complaint }) {
  const sla = complaint.sla || {};
  const running = sla.state === "on_track" || sla.state === "warning";
  const now = useNow(running);
  if (!sla.deadline || sla.state === "unknown" || sla.state === "not_applicable") return null;

  const totalMs = (sla.hours || 48) * 3600000;
  const remaining = Math.max(0, sla.deadline.getTime() - now);
  const breached = sla.state === "breached";
  let frac = 1;
  let big;
  let sub;
  let note;
  if (sla.state === "met") {
    big = "Met"; sub = `within ${sla.hours} h`; note = "Fixed inside the promised window.";
  } else if (sla.state === "missed") {
    frac = 0; big = "Missed"; sub = `${sla.hours} h SLA`; note = "Resolved, but after the deadline.";
  } else if (breached) {
    frac = 0; big = "00:00:00"; sub = "SLA breached";
    note = "The deadline passed without a fix. It has been escalated automatically (checked every 15 minutes).";
  } else {
    frac = Math.min(1, remaining / totalMs);
    const s = Math.floor(remaining / 1000);
    big = `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
    sub = `left of ${sla.hours} h SLA`;
    note = `Due ${formatDateTime(sla.deadline)}. If the clock runs out, it escalates on its own.`;
  }
  const color = breached || sla.state === "missed" || (running && frac <= 0.25) ? "#BF3219" : "#141414";

  return (
    <div className={`ct-clock ${breached ? "breached" : ""}`} role="timer" aria-label={`SLA: ${big} ${sub}`}>
      <span className="ct-clock-label">SLA clock</span>
      <div className="ct-clock-face">
        <svg width="150" height="150" viewBox="0 0 150 150" aria-hidden="true">
          <circle cx="75" cy="75" r="64" fill="none" stroke="#E0DDD6" strokeWidth="10" />
          <circle className="ct-clock-arc" cx="75" cy="75" r="64" fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
            strokeDasharray={CIRC.toFixed(2)} strokeDashoffset={(CIRC * (1 - frac)).toFixed(2)} transform="rotate(-90 75 75)" />
        </svg>
        <div className="ct-clock-read"><strong style={{ color }}>{big}</strong><span>{sub}</span></div>
      </div>
      <p>{note}</p>
    </div>
  );
}
