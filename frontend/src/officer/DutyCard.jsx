import { useCallback, useEffect, useState } from "react";
import { CalendarOff, LogIn, LogOut } from "lucide-react";
import { useConfirm, useToast } from "../components/feedback";
import { formatDateTime } from "../components/ui";
import { api } from "../lib/api";

const DUTY = {
  on_duty: { label: "On shift", tone: "on", text: "You can receive new complaints from your department." },
  off_shift: { label: "Off shift", tone: "off", text: "No new complaints come to you until you start your shift." },
  on_leave: { label: "On leave", tone: "leave", text: "You receive no new complaints while on leave." },
  unavailable: { label: "Unavailable", tone: "leave", text: "An administrator has switched off your assignments." },
};

function todayIst() {
  return new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
}

function prettyDate(iso) {
  return iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
}

/** Officer's own shift switch and leave dates. Only on-shift officers who are not on leave get auto-assigned. */
export default function DutyCard({ auth, onChanged, compact = false }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [me, setMe] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState(null); // {leaveFrom, leaveTo} while the form is open

  const load = useCallback(() => {
    api.me(auth).then((d) => { setMe(d.user?.profile || null); setError(""); }).catch((err) => setError(err.message));
  }, [auth]);
  useEffect(() => { load(); }, [load]);

  async function run(call, after) {
    setBusy(true);
    try {
      const res = await call();
      setMe((prev) => ({ ...prev, ...res.profile, duty: res.duty, shiftEndsAt: res.shiftEndsAt }));
      if (res.message) toast(res.message);
      after?.();
      if (res.released) onChanged?.();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function endShift() {
    const ok = await confirm({ title: "End your shift?", message: "Complaints you have not started yet go back to your department queue for an officer on shift. Work in progress stays with you.", confirmLabel: "End shift" });
    if (ok) run(() => api.setShift(auth, false));
  }

  if (error) return <div className="ct-duty ct-duty-error" role="alert">Shift status unavailable: {error}</div>;
  if (!me) return null;

  const duty = DUTY[me.duty] || DUTY.off_shift;
  const today = todayIst();
  const upcoming = me.leaveFrom && me.leaveTo && me.leaveTo >= today ? me : null;

  return (
    <section className={`ct-duty ct-duty-${duty.tone}`} aria-label="Shift and leave">
      <div className="ct-duty-main">
        <span className="ct-duty-light" aria-hidden="true" />
        <div>
          <strong>{duty.label}</strong>
          <span>
            {me.duty === "on_duty" && me.shiftEndsAt ? `Shift ends automatically at ${formatDateTime(me.shiftEndsAt)}. ` : ""}
            {duty.text}
            {me.requireShift === false && me.duty !== "on_leave" ? " (Shifts are optional right now.)" : ""}
          </span>
        </div>
        <div className="ct-duty-actions">
          {me.duty === "on_duty" && me.onShift && (
            <button type="button" className="ct-btn ct-btn-ghost" disabled={busy} onClick={endShift}><LogOut size={16} /> End shift</button>
          )}
          {(me.duty === "off_shift" || (me.duty === "on_duty" && !me.onShift && me.requireShift !== false)) && (
            <button type="button" className="ct-btn ct-btn-primary" disabled={busy} onClick={() => run(() => api.setShift(auth, true))}><LogIn size={16} /> Start shift</button>
          )}
          {!leave && (
            <button type="button" className="ct-btn ct-btn-ghost" disabled={busy} onClick={() => setLeave({ leaveFrom: upcoming?.leaveFrom || today, leaveTo: upcoming?.leaveTo || today })}>
              <CalendarOff size={16} /> {upcoming ? "Change leave" : "Add leave"}
            </button>
          )}
        </div>
      </div>
      {upcoming && !leave && (
        <p className="ct-duty-leave-line">
          Leave: <strong>{prettyDate(upcoming.leaveFrom)} – {prettyDate(upcoming.leaveTo)}</strong>
          <button type="button" className="ct-link" disabled={busy} onClick={() => run(() => api.setLeave(auth, "", ""))}>Cancel leave</button>
        </p>
      )}
      {leave && (
        <form className="ct-duty-form" onSubmit={(e) => { e.preventDefault(); run(() => api.setLeave(auth, leave.leaveFrom, leave.leaveTo), () => setLeave(null)); }}>
          <label className="ct-field">From<input type="date" required min={today} value={leave.leaveFrom} onChange={(e) => setLeave({ ...leave, leaveFrom: e.target.value, leaveTo: leave.leaveTo < e.target.value ? e.target.value : leave.leaveTo })} /></label>
          <label className="ct-field">To<input type="date" required min={leave.leaveFrom || today} value={leave.leaveTo} onChange={(e) => setLeave({ ...leave, leaveTo: e.target.value })} /></label>
          <button type="submit" className="ct-btn ct-btn-primary" disabled={busy}>Save leave</button>
          <button type="button" className="ct-btn ct-btn-ghost" onClick={() => setLeave(null)}>Cancel</button>
          {!compact && <p className="ct-muted ct-small">Leave that starts today takes effect at once: complaints you have not started go back to the queue. Dates are India time.</p>}
        </form>
      )}
    </section>
  );
}
