"""Department auto-dispatch: complaints go to the next free officer in their department."""
import app
from conftest import call, put_image

ROADS = "public-works"        # Roads -> Public Works
SANITATION = "solid-waste-management"


def place(officer_sub, dept=ROADS, available=True, on_shift=True):
    status, data = call("PUT", f"/admin/officers/{officer_sub}/profile", "Admin", "admin-1",
                        {"departmentId": dept, "available": available})
    assert status == 200, data
    if on_shift and available:
        status, data = call("PUT", "/officer/shift", "Officer", officer_sub, {"onShift": True})
        assert status == 200, data


def status_of(cid, role="Admin", sub="admin-1"):
    return call("GET", f"/complaints/{cid}", role, sub)[1]["complaint"]


def resolve(aws, cid, officer):
    assert call("PATCH", f"/complaints/{cid}/start", "Officer", officer)[0] == 200
    _, upload = call("POST", f"/complaints/{cid}/proof-upload-url", "Officer", officer, {"contentType": "image/jpeg"})
    put_image(aws["s3"], upload["proofPhotoKey"])
    status, data = call("PATCH", f"/complaints/{cid}/resolve", "Officer", officer, {"proofPhotoKey": upload["proofPhotoKey"]})
    assert status == 200, data


def test_new_complaint_goes_to_free_officer_in_its_department(aws, make_complaint):
    place("officer-1")
    complaint = make_complaint()
    assert complaint["status"] == "ASSIGNED"  # the citizen sees it assigned immediately
    stored = aws["table"].get_item(Key={"complaintId": complaint["complaintId"]})["Item"]
    assert stored["assignedOfficerSub"] == "officer-1" and stored["autoAssigned"] is True
    assert stored["history"][-1]["action"] == "auto_assigned" and stored["history"][-1]["actorRole"] == "System"


def test_officer_in_another_department_is_not_used(aws, make_complaint):
    place("officer-1", dept=SANITATION)
    assert make_complaint()["status"] == "PENDING"


def test_busy_officer_gets_next_job_after_resolving(aws, make_complaint):
    place("officer-1")
    first = make_complaint()
    second = make_complaint(title="Broken road near market")
    assert first["status"] == "ASSIGNED" and second["status"] == "PENDING"  # limit is one active job
    resolve(aws, first["complaintId"], "officer-1")
    after = status_of(second["complaintId"])
    assert after["status"] == "ASSIGNED" and after["assignedOfficerSub"] == "officer-1"


def test_queue_hands_out_highest_priority_first(aws, make_complaint):
    place("officer-1")
    busy = make_complaint()
    low = make_complaint(title="Faded road marking", description="Paint is faded", urgency="LOW")
    high = make_complaint(title="Deep pothole near school", description="Children fell, accident risk", urgency="HIGH")
    resolve(aws, busy["complaintId"], "officer-1")
    assert status_of(high["complaintId"])["assignedOfficerSub"] == "officer-1"
    assert status_of(low["complaintId"])["status"] == "PENDING"


def test_decline_moves_to_next_free_officer_never_back(aws, make_complaint):
    place("officer-1")
    complaint = make_complaint()
    assert status_of(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"
    place("officer-2")
    status, data = call("PATCH", f"/complaints/{complaint['complaintId']}/decline", "Officer", "officer-1",
                        {"reason": "On leave from tomorrow, cannot attend"})
    assert status == 200 and "department queue" in data["message"]
    assert status_of(complaint["complaintId"])["assignedOfficerSub"] == "officer-2"


def test_decline_with_no_other_officer_stays_queued(aws, make_complaint):
    place("officer-1")
    complaint = make_complaint()
    call("PATCH", f"/complaints/{complaint['complaintId']}/decline", "Officer", "officer-1", {"reason": "Not my ward at all, sorry"})
    after = status_of(complaint["complaintId"])
    assert after["status"] == "PENDING" and not after.get("assignedOfficerSub")


def test_unavailable_officer_is_skipped_until_available(aws, make_complaint):
    place("officer-1", available=False)
    complaint = make_complaint()
    assert complaint["status"] == "PENDING"
    place("officer-1", available=True)  # coming back from leave picks up the queue
    assert status_of(complaint["complaintId"])["assignedOfficerSub"] == "officer-1"


def test_disabled_account_is_never_assigned(aws, make_complaint):
    place("officer-disabled")
    assert make_complaint()["status"] == "PENDING"


def test_auto_assign_can_be_switched_off_and_limit_raised(aws, make_complaint):
    place("officer-1")
    assert call("PUT", "/admin/settings", "Admin", "admin-1", {"autoAssign": False})[0] == 200
    assert make_complaint()["status"] == "PENDING"
    assert call("PUT", "/admin/settings", "Admin", "admin-1", {"autoAssign": True, "maxActivePerOfficer": 2})[0] == 200
    status, data = call("POST", "/admin/dispatch", "Admin", "admin-1", {})
    assert status == 200 and data["assigned"] == 1
    assert make_complaint(title="Second road issue")["status"] == "ASSIGNED"  # second job allowed with limit 2
    assert call("PUT", "/admin/settings", "Admin", "admin-1", {"maxActivePerOfficer": 0})[0] == 400


def test_officer_claim_is_conflict_safe(aws):
    place("officer-1")
    config = aws["config"]
    assert app._claim_officer(config, "officer-1", 0, "2026-11-29T10:00:00+00:00") is True
    # A second dispatcher that read the same version loses the race.
    assert app._claim_officer(config, "officer-1", 0, "2026-11-29T10:00:01+00:00") is False
    assert app._claim_officer(config, "officer-1", 1, "2026-11-29T10:00:02+00:00") is True


def test_profile_update_keeps_dispatch_bookkeeping(aws, make_complaint):
    place("officer-1")
    make_complaint()
    seq = aws["config"].get_item(Key={"pk": "OFFICER", "sk": "officer-1"})["Item"]["dispatchSeq"]
    place("officer-1")  # re-saving the profile must not reset the claim counter
    assert aws["config"].get_item(Key={"pk": "OFFICER", "sk": "officer-1"})["Item"]["dispatchSeq"] == seq


def test_sweep_catches_up_queued_complaints(aws, make_complaint):
    complaint = make_complaint()  # no officer placed yet
    aws["config"].put_item(Item={"pk": "OFFICER", "sk": "officer-2", "departmentId": ROADS, "available": True,
                                 "onShift": True, "shiftStartedAt": app.utcnow().isoformat()})
    app.reference.invalidate()
    summary = app.process_sla_checks()
    assert summary["autoAssigned"] == 1
    assert status_of(complaint["complaintId"])["assignedOfficerSub"] == "officer-2"


def test_department_overview_for_admin_only(aws, make_complaint):
    place("officer-1")
    make_complaint()
    make_complaint(title="Another road complaint")
    status, data = call("GET", "/admin/dispatch", "Admin", "admin-1")
    assert status == 200 and data["autoAssign"] is True and data["maxActivePerOfficer"] == 1
    roads = next(d for d in data["departments"] if d["id"] == ROADS)
    assert roads["queued"] == 1 and roads["assigned"] == 1
    [officer] = roads["officers"]
    assert {k: officer[k] for k in ("sub", "name", "email", "available", "activeJobs", "status", "duty")} == {
        "sub": "officer-1", "name": "Officer One", "email": "officer1@civictrack.test",
        "available": True, "activeJobs": 1, "status": "busy", "duty": "on_duty"}
    assert officer["shiftEndsAt"] and data["requireShift"] is True and data["shiftHours"] == 12
    assert {o["sub"] for o in data["officersWithoutDepartment"]} >= {"officer-2"}
    assert call("GET", "/admin/dispatch", "Officer", "officer-1")[0] == 403
    assert call("POST", "/admin/dispatch", "Citizen", "citizen-1", {})[0] == 403
