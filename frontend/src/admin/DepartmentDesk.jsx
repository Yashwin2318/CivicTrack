import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Building2, RefreshCw, UserCheck, UserX, Users } from "lucide-react";
import { ComplaintTable } from "../components/complaints";
import { useToast } from "../components/feedback";
import { EmptyState, ErrorState, LoadingState, Panel, StatCard, formatDateTime } from "../components/ui";
import { api } from "../lib/api";
import { OPEN_STATUSES } from "../lib/lifecycle";

const OFFICER_STATUS = {
  free: { label: "Free", className: "ct-status-resolved" },
  busy: { label: "Busy", className: "ct-status-in_progress" },
  unavailable: { label: "Unavailable", className: "ct-status-rejected" },
  off_shift: { label: "Off shift", className: "ct-status-closed" },
  on_leave: { label: "On leave", className: "ct-status-reopened" },
};

function officerNote(o) {
  if (o.status === "on_leave") return `until ${o.leaveTo}`;
  if (o.shiftEndsAt && (o.status === "free" || o.status === "busy")) return `shift ends ${formatDateTime(o.shiftEndsAt)}`;
  return "";
}

function deptOf(complaint, departments) {
  return complaint.departmentId || departments.find((d) => d.name === complaint.department)?.id || "";
}

function useDispatchOverview(auth, version) {
  const [state, setState] = useState({ data: null, loading: true, error: "" });
  useEffect(() => {
    let cancelled = false;
    api.dispatchOverview(auth)
      .then((data) => { if (!cancelled) setState({ data, loading: false, error: "" }); })
      .catch((err) => { if (!cancelled) setState({ data: null, loading: false, error: err.message }); });
    return () => { cancelled = true; };
  }, [auth, version]);
  return state;
}

/** Admin view of each department's queue, active work and officers; complaints are auto-dispatched. */
export default function DepartmentDesk({ auth, complaints, reference, onOpen, onChanged, goToOfficers }) {
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const [deptId, setDeptId] = useState(null);
  const [running, setRunning] = useState(false);
  const { data, loading, error } = useDispatchOverview(auth, version);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  // Assignments happen on the server (new complaints, resolves, profile changes), so reload the
  // complaint list when the desks open; otherwise queues could show work that was already handed out.
  const changedRef = useRef(onChanged);
  useEffect(() => { changedRef.current?.(); }, []);

  const byDept = useMemo(() => {
    const map = {};
    for (const c of complaints) (map[deptOf(c, reference.departments)] ||= []).push(c);
    return map;
  }, [complaints, reference.departments]);

  async function dispatchNow(id) {
    setRunning(true);
    try {
      const res = await api.runDispatch(auth, id);
      toast(res.assigned ? `${res.assigned} complaint(s) handed to free officers.` : "Nothing to hand out: no free officer or no queued complaint.");
      refresh();
      onChanged?.();
    } catch (err) { toast(err.message, "error"); } finally { setRunning(false); }
  }

  if (loading && !data) return <LoadingState label="Loading departments..." />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  const departments = data.departments.filter((d) => d.active !== false);
  const modeNote = data.autoAssign
    ? `Auto-assign is on: each complaint goes to the next free officer in its department (${data.maxActivePerOfficer} active job${data.maxActivePerOfficer === 1 ? "" : "s"} per officer)${data.requireShift === false ? "." : `, counting only officers on shift (shifts end after ${data.shiftHours} h) and not on leave.`}`
    : "Auto-assign is off (Settings). Complaints wait in their department queue for manual assignment.";

  if (!deptId) {
    return (
      <>
        <p className="ct-muted ct-small">{modeNote}</p>
        {data.officersWithoutDepartment.length > 0 && (
          <Panel title="Officers not placed in a department" subtitle="They receive no automatic work until a department is set on their profile"
            actions={<button type="button" className="ct-link" onClick={goToOfficers}>Open Officers</button>}>
            <p className="ct-small">{data.officersWithoutDepartment.map((o) => o.name || o.email).join(", ")}</p>
          </Panel>
        )}
        <div className="ct-dept-grid">
          {departments.map((d) => {
            const free = d.officers.filter((o) => o.status === "free").length;
            const onDuty = d.officers.filter((o) => o.status === "free" || o.status === "busy").length;
            return (
              <button type="button" key={d.id} className="ct-dept-card" onClick={() => setDeptId(d.id)} aria-label={`Open ${d.name} desk`}>
                <span className="ct-dept-card-head"><Building2 size={18} /> <strong>{d.name}</strong></span>
                <span className="ct-dept-card-stats">
                  <span><b>{d.queued}</b> waiting</span>
                  <span><b>{d.assigned + d.inProgress}</b> active</span>
                  <span className={d.overdue ? "ct-text-danger" : ""}><b>{d.overdue}</b> overdue</span>
                </span>
                <span className="ct-small ct-muted">{d.officers.length ? `${d.officers.length} officer${d.officers.length === 1 ? "" : "s"} · ${onDuty} on duty · ${free} free` : "No officers yet"}</span>
              </button>
            );
          })}
        </div>
      </>
    );
  }

  const dept = departments.find((d) => d.id === deptId) || data.departments.find((d) => d.id === deptId);
  const mine = byDept[deptId] || [];
  const queued = mine.filter((c) => (c.status === "PENDING" || c.status === "REOPENED") && !c.assignedOfficerSub)
    .sort((a, b) => a.sla.remainingMs - b.sla.remainingMs);
  const active = mine.filter((c) => OPEN_STATUSES.has(c.status) && c.assignedOfficerSub);
  const done = mine.filter((c) => !OPEN_STATUSES.has(c.status)).slice(0, 10);

  return (
    <>
      <div className="ct-desk-head">
        <button type="button" className="ct-btn ct-btn-ghost" onClick={() => setDeptId(null)}><ArrowLeft size={15} /> All departments</button>
        <h2>{dept.name}</h2>
        <button type="button" className="ct-btn ct-btn-ghost" disabled={running} onClick={() => dispatchNow(deptId)}><RefreshCw size={15} /> Hand out queued work now</button>
      </div>
      <p className="ct-muted ct-small">{modeNote}</p>
      <div className="ct-stats">
        <StatCard label="Waiting in queue" value={queued.length} tone="orange" />
        <StatCard label="Assigned / in progress" value={active.length} tone="purple" />
        <StatCard label="Overdue" value={mine.filter((c) => c.sla.state === "breached").length} tone="red" />
        <StatCard label="Officers free" value={`${dept.officers.filter((o) => o.status === "free").length}/${dept.officers.length}`} note={`${dept.officers.filter((o) => o.status === "on_leave").length} on leave · ${dept.officers.filter((o) => o.status === "off_shift").length} off shift`} icon={Users} tone="green" />
      </div>
      <Panel title="Officers" subtitle="Only free officers (on shift, not on leave, under the job limit) receive new complaints"
        actions={<button type="button" className="ct-link" onClick={goToOfficers}>Manage officers</button>}>
        {dept.officers.length ? (
          <div className="ct-table-wrap">
            <table className="ct-table">
              <thead><tr><th>Officer</th><th>Status</th><th>Active jobs</th></tr></thead>
              <tbody>
                {dept.officers.map((o) => (
                  <tr key={o.sub}>
                    <td className="ct-cell-main"><strong>{o.name}</strong><span className="ct-muted ct-small">{o.email}</span></td>
                    <td><span className={`ct-badge ${(OFFICER_STATUS[o.status] || OFFICER_STATUS.unavailable).className}`}>{o.status === "free" ? <UserCheck size={13} /> : <UserX size={13} />} {(OFFICER_STATUS[o.status] || OFFICER_STATUS.unavailable).label}</span>{officerNote(o) && <span className="ct-muted ct-small ct-ml">{officerNote(o)}</span>}</td>
                    <td>{o.activeJobs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No officers in this department" message="Set an officer's department on the Officers page; queued complaints are then handed out automatically." />}
      </Panel>
      <div className="ct-grid-2">
        <Panel title="Waiting in queue" subtitle="Handed to the next free officer, highest priority and nearest deadline first">
          {queued.length ? <ComplaintTable complaints={queued} onOpen={onOpen} columns={["id", "title", "priority", "sla"]} /> : <EmptyState title="Queue is empty" />}
        </Panel>
        <Panel title="Assigned and in progress">
          {active.length ? <ComplaintTable complaints={active} onOpen={onOpen} columns={["id", "title", "status", "officer", "sla"]} /> : <EmptyState title="No active work" />}
        </Panel>
      </div>
      <Panel title="Recently finished" subtitle="Last 10 resolved, closed or rejected">
        {done.length ? <ComplaintTable complaints={done} onOpen={onOpen} columns={["id", "title", "status", "officer", "date"]} /> : <EmptyState title="Nothing finished yet" />}
      </Panel>
    </>
  );
}
