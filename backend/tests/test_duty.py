"""Officer duty: only officers on shift and not on leave receive auto-assigned complaints."""
from datetime import timedelta

import app
from conftest import call

ROADS = "public-works"


def place(officer_sub, available=True):
    status, data = call("PUT", f"/admin/officers/{officer_sub}/profile", "Admin", "admin-1",
                        {"departmentId": ROADS, "available": available})
    assert status == 200, data


def shift(officer_sub, on):
    return call("PUT", "/officer/shift", "Officer", officer_sub, {"onShift": on})


def leave(officer_sub, start, end):
    return call("PUT", "/officer/leave", "Officer", officer_sub, {"leaveFrom": start, "leaveTo": end})


def settings(**values):
    status, data = call("PUT", "/admin/settings", "Admin", "admin-1", values)
    assert status == 200, data


def stored(cid):
    return app.get_table().get_item(Key={"complaintId": cid})["Item"]


def day(offset=0):
    return (app.utcnow().astimezone(app.IST).date() + timedelta(days=offset)).isoformat()


def test_officer_off_shift_gets_nothing_until_they_start(aws, make_complaint):
    place("officer-1")
    complaint = make_complaint()
    assert stored(complaint["complaintId"]).get("assignedOfficerSub", "") == ""
    status, data = shift("officer-1", True)
    assert status == 200 and data["duty"] == "on_duty" and data["shiftEndsAt"]
    assert stored(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"  # queued work handed out on start


def test_ending_shift_returns_not_started_work_but_keeps_work_in_progress(aws, make_complaint):
    place("officer-1")
    shift("officer-1", True)
    settings(maxActivePerOfficer=2)
    started, waiting = make_complaint(), make_complaint(title="Second road complaint")
    assert call("PATCH", f"/complaints/{started['complaintId']}/start", "Officer", "officer-1")[0] == 200
    status, data = shift("officer-1", False)
    assert status == 200 and data["released"] == 1 and data["duty"] == "off_shift"
    assert stored(started["complaintId"])["assignedOfficerSub"] == "officer-1"
    item = stored(waiting["complaintId"])
    assert item["status"] == "PENDING" and item["assignedOfficerSub"] == ""
    assert item["history"][-1]["action"] == "returned_to_queue"
    assert "officer-1" not in (item.get("declinedBy") or [])  # they can get it again on their next shift


def test_work_moves_to_an_officer_on_shift(aws, make_complaint):
    place("officer-1")
    place("officer-2")
    shift("officer-1", True)
    complaint = make_complaint()
    assert stored(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"
    shift("officer-2", True)
    shift("officer-1", False)
    assert stored(complaint["complaintId"])["assignedOfficerSub"] == "officer-2"


def test_leave_today_blocks_dispatch_and_releases_work(aws, make_complaint):
    place("officer-1")
    shift("officer-1", True)
    complaint = make_complaint()
    status, data = leave("officer-1", day(), day(2))
    assert status == 200 and data["duty"] == "on_leave" and data["released"] == 1
    assert stored(complaint["complaintId"])["status"] == "PENDING"
    assert shift("officer-1", True)[0] == 409  # cannot start a shift while on leave
    status, data = leave("officer-1", "", "")
    assert status == 200 and data["duty"] == "off_shift"


def test_future_leave_takes_effect_in_the_sweep(aws, make_complaint, monkeypatch):
    place("officer-1")
    shift("officer-1", True)
    complaint = make_complaint()
    assert leave("officer-1", day(1), day(3))[1]["duty"] == "on_duty"
    assert stored(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"
    tomorrow = app.utcnow() + timedelta(days=1)
    monkeypatch.setattr(app, "utcnow", lambda: tomorrow)
    app.reference.invalidate()
    summary = app.process_sla_checks()
    assert summary["returnedToQueue"] == 1
    assert stored(complaint["complaintId"])["status"] == "PENDING"


def test_shift_expiry_returns_only_auto_assigned_work(aws, make_complaint, monkeypatch):
    place("officer-1")
    shift("officer-1", True)
    settings(maxActivePerOfficer=2)
    auto = make_complaint()
    manual = make_complaint(title="Given by the administrator")
    # Both were auto-assigned; turn the second into a deliberate admin assignment.
    assert call("PATCH", f"/complaints/{manual['complaintId']}/unassign", "Admin", "admin-1", {})[0] == 200
    assert call("PATCH", f"/complaints/{manual['complaintId']}/assign", "Admin", "admin-1",
                {"officerSub": "officer-1"})[0] == 200
    later = app.utcnow() + timedelta(hours=13)  # default shift is 12 h
    monkeypatch.setattr(app, "utcnow", lambda: later)
    app.reference.invalidate()
    summary = app.process_sla_checks()
    assert summary["returnedToQueue"] == 1
    assert stored(auto["complaintId"])["status"] == "PENDING"
    assert stored(manual["complaintId"])["assignedOfficerSub"] == "officer-1"


def test_manual_assignment_to_officer_on_leave_needs_override(aws, make_complaint):
    place("officer-1")
    leave("officer-1", day(), day())
    complaint = make_complaint()
    status, data = call("PATCH", f"/complaints/{complaint['complaintId']}/assign", "Admin", "admin-1", {"officerSub": "officer-1"})
    assert status == 409 and "on leave" in data["error"]
    assert call("PATCH", f"/complaints/{complaint['complaintId']}/assign", "Admin", "admin-1",
                {"officerSub": "officer-1", "force": True})[0] == 200


def test_admin_can_record_leave_and_turn_off_the_shift_rule(aws, make_complaint):
    place("officer-1")
    status, data = call("PUT", "/admin/officers/officer-1/profile", "Admin", "admin-1", {"leaveFrom": day(), "leaveTo": day()})
    assert status == 200 and data["profile"]["duty"] == "on_leave"
    assert call("PUT", "/admin/officers/officer-1/profile", "Admin", "admin-1", {"leaveFrom": "", "leaveTo": ""})[0] == 200
    settings(requireShift=False)
    complaint = make_complaint()
    assert stored(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"  # no shift needed now


def test_leave_validation_and_roles(aws):
    assert leave("officer-1", day(3), day(1))[0] == 400
    assert leave("officer-1", day(-5), day(-2))[0] == 400
    assert leave("officer-1", day(), day(120))[0] == 400
    assert leave("officer-1", "29-11-2026", day())[0] == 400
    assert call("PUT", "/officer/shift", "Citizen", "citizen-1", {"onShift": True})[0] == 403
    assert call("PUT", "/officer/shift", "Officer", "officer-1", {"onShift": "yes"})[0] == 400
    assert call("PUT", "/admin/settings", "Admin", "admin-1", {"shiftHours": 30})[0] == 400


def test_admin_profile_save_keeps_the_officers_shift(aws):
    place("officer-1")
    shift("officer-1", True)
    status, data = call("PUT", "/admin/officers/officer-1/profile", "Admin", "admin-1", {"maxActive": 5})
    assert status == 200 and data["profile"]["onShift"] is True and data["profile"]["duty"] == "on_duty"
