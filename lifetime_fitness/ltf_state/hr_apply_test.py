"""Round-trip tests of the HR write path: an action's payload (as the browser sends it) goes through
hr_apply.apply_hr, then ltf_state.hr.export_hr() must give back what the engine holds after the action.

Each test builds the payload from export_hr() and the action's rules in frontend/src/engine/hr.ts, applies it,
exports again and compares the records, then ROLLS BACK (the database holds the real books).

Run all:  bench --site frontend execute lifetime_fitness.ltf_state.hr_apply_test.run
One:      bench --site frontend execute lifetime_fitness.ltf_state.hr_apply_test.run --kwargs "{'only': 'payrun'}"
Payloads made by the real engine (a JSON file {payloads: [...], hr: {...}}, see run_payloads):
          bench --site frontend execute lifetime_fitness.ltf_state.hr_apply_test.run_payloads --kwargs "{'path': '/tmp/o.json'}"
"""

import calendar
import copy
import json
import time
import traceback
from collections import defaultdict
from datetime import date, timedelta

import frappe

from lifetime_fitness.ltf_state import common
from lifetime_fitness.ltf_state import hr as R
from lifetime_fitness.ltf_state.common import r2
from lifetime_fitness.ltf_state.hr_apply import apply_hr
from lifetime_fitness.setup import data as D

HR_KEYS = R.HR_KEYS
USER = "Mariam Khoury"  # HR manager: decides, pays and records


# ---------------------------------------------------------------------------------------------
# harness


class Fail(AssertionError):
	pass


def export():
	common.clear()
	return R.export_hr()


def today():
	return R.today()


def payload(type_, p, hr, gl=None, user=USER):
	return {"action": {"type": type_, "p": p, "user": user}, "hr": hr, "gl": gl or [], "approvals": None}


def login(full_name):
	"""The user signed in to the screens (ltf_api.apply runs as them)."""
	rows = frappe.get_all("User", {"full_name": full_name, "enabled": 1}, pluck="name", order_by="creation")
	return rows[0] if rows else "Administrator"


def apply(pl):
	"""Saves the payload as ltf_api.apply would: signed in as the acting user."""
	frappe.set_user(login(pl["action"]["user"]))
	try:
		apply_hr(pl["action"], pl["hr"], pl["gl"], pl.get("approvals"))
	finally:
		frappe.set_user("Administrator")


def changed(coll, *recs):
	return {coll: {"changed": list(recs), "removed": []}}


def diff(a, b, path=""):
	out = []
	R._diff(a, b, path, "", out)
	return [f"{p or '.'}: expected {R._short(x, 70)}, got {R._short(y, 70)}" for p, _l, x, y in out]


def expect(hr, coll, key, want):
	"""The exported record with this key equals want (want None: there is none)."""
	recs = hr[coll]
	if isinstance(recs, dict):
		got = recs.get(key)
	else:
		kf = HR_KEYS[coll]
		got = next((x for x in recs if (x[kf] if isinstance(kf, str) else tuple(x[f] for f in kf)) == key), None)
	if want is None:
		if got is not None:
			raise Fail(f"{coll} {key}: expected none, got {R._short(got, 200)}")
		return
	if got is None:
		raise Fail(f"{coll} {key}: not exported")
	d = diff(want, got)
	if d:
		raise Fail(f"{coll} {key}: " + "; ".join(d[:8]))


def same_except(before, after, skip):
	"""Nothing else moved: every collection equals the one before the action, but for the keys in skip."""
	problems = []
	for coll, kf in list(HR_KEYS.items()) + [("att", None), ("allowance", None)]:
		a, b = before[coll], after[coll]
		if isinstance(a, dict):
			ia, ib = a, b
		else:
			key = (lambda x: x[kf]) if isinstance(kf, str) else (lambda x: tuple(x[f] for f in kf))
			ia, ib = {key(x): x for x in a}, {key(x): x for x in b}
		for k in set(ia) | set(ib):
			if (coll, k) in skip or (coll, "*") in skip:
				continue
			if k not in ia or k not in ib or diff(ia[k], ib[k]):
				problems.append(f"{coll} {k}")
	if problems:
		raise Fail("also changed: " + ", ".join(problems[:10]))


def counter(prefix, c, d):
	"""The engine's next number (hrNo): counters are the highest number used, as ltf_state.misc reads them."""
	from lifetime_fitness.ltf_state.misc import counters

	key = f"{prefix}-{c}-{d[2:4]}"
	n = counters(D.state().get("counters") or {}).get(key, 0) + 1
	return f"{key}-{n:05d}"


def approval_id():
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get

	return f"APR-{len(get('approvals') or D.state()['approvals']) + 1:04d}"


def emp(hr, eid):
	return next(e for e in hr["employees"] if e["id"] == eid)


def masters():
	return D.hr_masters()


# ---------------------------------------------------------------------------------------------
# the engine's calendar (engine/hr.ts dayAttendance, workingDays, monthAttendance)


class Calendar:
	def __init__(self, hr):
		self.hr = hr
		self.today = today()
		self.hol = {(h["c"], h["d"]) for h in hr["holidays"]}
		self.shift = {x["id"]: x for x in hr["shifts"]}
		self.slot = {x["id"]: x for x in hr["slots"]}
		x = R._Export()
		x.today = self.today
		x.calendar({"holidays": hr["holidays"], "shifts": hr["shifts"], "slots": hr["slots"], "leaves": hr["leaves"]})
		self.x = x

	def shift_of(self, e):
		return self.shift.get(e["shift"]) or next(s for s in self.shift.values() if s["c"] == e["c"])

	def working_day(self, e, d):
		return R._dow(d) in self.shift_of(e)["days"] and (e["c"], d) not in self.hol

	def working_days(self, e, a, b):
		return sum(1 for d in days(a, b) if self.working_day(e, d))

	def leave_on(self, eid, d):
		return next((l for l in self.hr["leaves"] if l["emp"] == eid and l["status"] == "Approved" and l["from"] <= d <= l["to"]), None)

	def day(self, e, d):
		if d < e["joined"] or (e.get("left") and d > e["left"]):
			return None
		mark = self.hr["att"].get(f"{e['id']}|{d}")
		if mark:
			return {"status": mark["status"]}
		sim = self.x.simulate(e, d)
		if sim and sim["status"] == "On Leave":
			sim["leave"] = self.leave_on(e["id"], d)["type"]
		return sim

	def month(self, e, ym):
		ds = [a for a in (self.day(e, d) for d in days(f"{ym}-01", month_end(ym))) if a]
		count = lambda st: sum(1 for a in ds if a["status"] == st)  # noqa: E731
		paid = masters()["PAID_LEAVE"]
		return {
			"present": count("Present") + count("Late") + count("Half Day") * 0.5, "late": count("Late"),
			"absent": count("Absent") + count("Half Day") * 0.5, "scheduled": count("Scheduled"),
			"unpaid": sum(1 for a in ds if a["status"] == "On Leave" and a.get("leave") and not paid[a["leave"]]),
		}


def days(a, b):
	d, end = date.fromisoformat(a), date.fromisoformat(b)
	while d <= end:
		yield str(d)
		d += timedelta(days=1)


def month_end(ym):
	return f"{ym}-{calendar.monthrange(int(ym[:4]), int(ym[5:7]))[1]:02d}"


def add_months(ym, n):
	y, m = int(ym[:4]), int(ym[5:7]) - 1 + n
	return f"{y + m // 12}-{m % 12 + 1:02d}"


# ---------------------------------------------------------------------------------------------
# the engine's payroll (engine/hr.ts slipFor, runTotals, submitPayrun)


def slip_for(hr, cal, e, ym, run_no):
	dim = calendar.monthrange(int(ym[:4]), int(ym[5:7]))[1]
	first, last = f"{ym}-01", month_end(ym)
	frm = e["joined"] if e["joined"] > first else first
	to = e["left"] if e.get("left") and e["left"] < last else last
	employed = max(0, int(to[8:]) - int(frm[8:]) + 1)
	factor = 1 if employed >= dim else employed / dim
	att = cal.month(e, ym)
	lop_days = r2(att["absent"] + att["unpaid"])
	pro = lambda v: r2(v * factor)  # noqa: E731
	basic, housing, transport, other = pro(e["basic"]), pro(e["housing"]), pro(e["transport"]), pro(e["other"])
	fixed = r2(e["basic"] + e["housing"] + e["transport"] + e["other"])
	lop = r2((fixed / 30) * lop_days)
	free = lambda x: not x.get("payrun") or x["payrun"] == run_no  # noqa: E731
	ots = [x for x in hr["overtime"] if x["emp"] == e["id"] and x["d"].startswith(ym) and free(x)]
	prods = [x for x in hr["production"] if x["emp"] == e["id"] and x["d"].startswith(ym) and free(x)]
	adds = [x for x in hr["additions"] if x["emp"] == e["id"] and x["ym"] == ym and free(x)]
	deds = [x for x in hr["deductions"] if x["emp"] == e["id"] and x["ym"] == ym and free(x)]
	claims = [x for x in hr["claims"] if x["emp"] == e["id"] and x["status"] == "Approved" and (x.get("posted") or x["d"]) <= last and free(x)]
	loans = [{"no": l["no"], "ym": ym, "amount": s["amount"]} for l in hr["loans"] if l["emp"] == e["id"] and l["status"] == "Disbursed"
			 for s in l["schedule"] if s["ym"] == ym and free(s)]
	ot, prod, add = r2(sum(x["amount"] for x in ots)), r2(sum(x["amount"] for x in prods)), r2(sum(x["amount"] for x in adds))
	gross = r2(basic + housing + transport + other - lop + ot + prod + add)
	soc = masters()["SOCIAL"][e["c"]]
	national = e["nationality"] == soc["nationality"]
	si_base = r2(basic + housing)
	si = r2((si_base * soc["employee"]) / 100) if national else 0
	employer_si = r2((si_base * (soc["employer"] if national else soc["employerOthers"])) / 100)
	years = int(ym[:4]) - int(e["joined"][:4])
	gratuity = 0 if national else r2((basic / 30) * (((30 if years >= 5 else 15) if e["c"] == "SA" else (30 if years >= 5 else 21)) / 12))
	ded = r2(sum(x["amount"] for x in deds))
	loan = r2(sum(x["amount"] for x in loans))
	deferred = loan > r2(gross - si - ded)
	if deferred:
		loan = 0
	claim_amt = r2(sum(x["total"] for x in claims))
	net = r2(gross - si - ded - loan + claim_amt)
	refs = {"ot": [x["no"] for x in ots], "prod": [x["no"] for x in prods], "add": [x["no"] for x in adds], "ded": [x["no"] for x in deds],
			"claims": [x["no"] for x in claims], "loans": [] if deferred else loans}
	if deferred:
		refs["deferred"] = loans
	return {
		"emp": e["id"], "name": e["name"], "dept": e["dept"], "cc": e["cc"], "days": dim, "worked": r2(att["present"] + att["scheduled"]),
		"lopDays": lop_days, "late": att["late"], "basic": basic, "housing": housing, "transport": transport, "other": other, "lop": lop,
		"otHours": r2(sum(x["hours"] for x in ots)), "ot": ot, "prod": prod, "add": add, "gross": gross, "si": si, "loan": loan, "ded": ded,
		"claims": claim_amt, "net": net, "employerSi": employer_si, "gratuity": gratuity, "refs": refs,
	}


def in_run(e, c, ym, group):
	return (e["c"] == c and (not group or e["group"] == group) and e["joined"] <= month_end(ym) and (not e.get("left") or e["left"] >= f"{ym}-01")
			and (e["active"] or (e.get("left") and e["left"] >= f"{ym}-01")))


def totals(run):
	t = defaultdict(float)
	for x in run["slips"]:
		for k in ("gross", "net", "si", "employerSi", "gratuity", "loan", "ded", "claims"):
			t[k] += x[k]
	return {k: r2(v) for k, v in t.items()}


def payroll_gl(hr, run):
	"""submitPayrun's ledger rows (enough for apply_hr's check: amounts per account)."""
	rows = []
	g = lambda a, dr=0, cr=0, cc=None: rows.append({"c": run["c"], "d": run["d"], "vt": "Payroll Entry", "vn": run["no"], "a": a, "dr": r2(dr), "cr": r2(cr), "cc": cc})  # noqa: E731
	by_cc = defaultdict(lambda: [0, 0, 0])
	for x in run["slips"]:
		k = by_cc[x["cc"]]
		k[0] += x["gross"]
		k[1] += x["employerSi"]
		k[2] += x["gratuity"]
	for cc, (gross, er, gr) in by_cc.items():
		g("6100", dr=gross, cc=cc)
		if er:
			g("6110", dr=er, cc=cc)
		if gr:
			g("6120", dr=gr, cc=cc)
	ded_acc = defaultdict(float)
	ded = {x["no"]: x for x in hr["deductions"]}
	for x in run["slips"]:
		for no in x["refs"]["ded"]:
			ded_acc[ded[no]["account"]] += ded[no]["amount"]
	for a, v in ded_acc.items():
		g(a, cr=v)
	t = totals(run)
	if t["si"] + t["employerSi"]:
		g("2460", cr=t["si"] + t["employerSi"])
	if t["gratuity"]:
		g("2470", cr=t["gratuity"])
	if t["loan"]:
		g("1450", cr=t["loan"])
	g("2450", cr=t["net"] - t["claims"])
	return rows


# ---------------------------------------------------------------------------------------------
# tests


def t_apply_leave():
	"""applyLeave (pending) -> decide Approve -> cancelLeave."""
	hr = export()
	e = emp(hr, "EMP-AE-003")
	frm, to = "2026-12-21", "2026-12-23"
	cal = Calendar(hr)
	lv = {"no": counter("LV", "AE", today()), "emp": e["id"], "c": "AE", "type": "Annual", "from": frm, "to": to,
		  "days": cal.working_days(e, frm, to), "reason": "Family visit", "status": "Pending", "applied": today(), "by": e["name"],
		  "approval": approval_id()}
	apply(payload("applyLeave", {"emp": e["id"], "type": "Annual", "from": frm, "to": to, "reason": "Family visit"},
				  changed("leaves", lv), user=e["name"]))
	after = export()
	expect(after, "leaves", lv["no"], lv)
	same_except(hr, after, {("leaves", lv["no"])})

	lv = dict(lv, status="Approved", decidedBy=USER)
	apply(payload("decide", {"id": lv["approval"], "action": "Approve"}, changed("leaves", lv)))
	after = export()
	expect(after, "leaves", lv["no"], lv)
	same_except(hr, after, {("leaves", lv["no"])})
	if frappe.db.count("Attendance", {"leave_application": lv["no"], "docstatus": 1}) != lv["days"]:
		raise Fail("the approved leave's days are not on the attendance")

	lv = dict(lv, status="Cancelled")
	apply(payload("cancelLeave", {"no": lv["no"]}, changed("leaves", lv), user=e["name"]))
	after = export()
	expect(after, "leaves", lv["no"], lv)
	same_except(hr, after, {("leaves", lv["no"])})
	return f"{lv['no']} pending -> approved -> cancelled"


def t_leave_reject_return():
	"""decide Return (returned for revision) -> resubmitHR -> decide Reject, on the demo's pending leave."""
	hr = export()
	lv = next(x for x in hr["leaves"] if x["status"] == "Pending")
	ret = dict(lv, status="Returned", decidedBy=USER)
	apply(payload("decide", {"id": lv.get("approval"), "action": "Return", "comment": "Dates?"}, changed("leaves", ret)))
	after = export()
	expect(after, "leaves", lv["no"], ret)
	back = dict(ret, status="Pending")  # the engine keeps decidedBy on a resubmitted request
	apply(payload("resubmitHR", {"no": lv["no"]}, changed("leaves", back), user=lv["by"]))
	after = export()
	expect(after, "leaves", lv["no"], back)
	rej = dict(lv, status="Rejected", decidedBy=USER)
	apply(payload("decide", {"id": lv.get("approval"), "action": "Reject", "comment": "Busy period"}, changed("leaves", rej)))
	after = export()
	expect(after, "leaves", lv["no"], rej)
	same_except(hr, after, {("leaves", lv["no"])})
	return f"{lv['no']} returned -> resubmitted -> rejected"


def t_cancel_pending_leave():
	hr = export()
	lv = next(x for x in hr["leaves"] if x["status"] == "Pending")
	want = dict(lv, status="Cancelled")
	apply(payload("cancelLeave", {"no": lv["no"]}, changed("leaves", want), user=lv["by"]))
	after = export()
	expect(after, "leaves", lv["no"], want)
	same_except(hr, after, {("leaves", lv["no"])})
	return f"{lv['no']} cancelled"


def t_claim():
	"""createClaim -> decide Approve (posts the claim) ; a second claim withdrawn (cancelClaim)."""
	hr = export()
	e = emp(hr, "EMP-AE-008")  # has a login: saved as her
	cat = next(x for x in masters()["CLAIM_CATEGORIES"] if x["name"] == "Fuel & local transport")
	net = 200
	vat = r2(net * D.masters()["COMPANIES"]["AE"]["vatRate"] / 100)
	x = {"no": counter("ECL", "AE", "2026-12-12"), "emp": e["id"], "c": "AE", "d": "2026-12-12", "category": cat["name"], "account": cat["account"],
		 "net": net, "vat": vat, "total": r2(net + vat), "desc": "Fuel for Al Ain visits", "status": "Pending", "by": e["name"], "approval": approval_id()}
	apply(payload("createClaim", {"emp": e["id"], "d": x["d"], "category": cat["name"], "net": net, "vat": True, "desc": x["desc"]},
				  changed("claims", x), user=e["name"]))
	after = export()
	expect(after, "claims", x["no"], x)
	same_except(hr, after, {("claims", x["no"])})

	x = dict(x, status="Approved", posted=today())
	gl = [{"c": "AE", "d": today(), "vt": "Expense Claim", "vn": x["no"], "a": cat["account"], "dr": net, "cr": 0, "cc": e["cc"]},
		  {"c": "AE", "d": today(), "vt": "Expense Claim", "vn": x["no"], "a": "1400", "dr": vat, "cr": 0},
		  {"c": "AE", "d": today(), "vt": "Expense Claim", "vn": x["no"], "a": "2450", "dr": 0, "cr": x["total"]}]
	apply(payload("decide", {"id": x["approval"], "action": "Approve"}, changed("claims", x), gl))
	after = export()
	expect(after, "claims", x["no"], x)
	same_except(hr, after, {("claims", x["no"])})

	y2 = emp(hr, "EMP-AE-007")  # no login: the name is kept in LTF Store
	y = dict(x, no=counter("ECL", "AE", "2026-12-12"), emp=y2["id"], by=y2["name"], status="Pending", approval=approval_id())
	y.pop("posted")
	apply(payload("createClaim", {}, changed("claims", y), user=y2["name"]))
	y = dict(y, status="Cancelled")
	apply(payload("cancelClaim", {"no": y["no"]}, changed("claims", y), user=y2["name"]))
	after = export()
	expect(after, "claims", y["no"], y)
	return f"{x['no']} approved (GL checked), {y['no']} withdrawn"


def t_loan():
	"""requestLoan -> decide Approve -> disburseLoan (LNV payment entry, recovery schedule) ; another cancelled."""
	hr = export()
	e = emp(hr, "EMP-AE-006")  # has a login
	n, amount, start = 2, 1000, "2027-01"
	each = r2(amount / n)
	sched = [{"ym": add_months(start, i), "amount": r2(amount - each * (n - 1)) if i == n - 1 else each} for i in range(n)]
	ln = {"no": counter("LN", "AE", today()), "emp": e["id"], "c": "AE", "kind": "Cash Advance", "amount": amount, "instalments": n,
		  "startYm": start, "reason": "School fees", "status": "Pending", "applied": today(), "by": e["name"], "schedule": sched,
		  "approval": approval_id()}
	apply(payload("requestLoan", {"emp": e["id"], "kind": "Cash Advance", "amount": amount, "instalments": n, "startYm": start, "reason": "School fees"},
				  changed("loans", ln), user=e["name"]))
	after = export()
	expect(after, "loans", ln["no"], ln)
	same_except(hr, after, {("loans", ln["no"])})

	ln = dict(ln, status="Approved")
	apply(payload("decide", {"id": ln["approval"], "action": "Approve"}, changed("loans", ln)))
	after = export()
	expect(after, "loans", ln["no"], ln)

	vn = counter("LNV", "AE", today())
	ln = dict(ln, status="Disbursed", voucher={"no": vn, "d": today(), "account": "1120", "by": USER})
	gl = [{"c": "AE", "d": today(), "vt": "Employee Loan", "vn": vn, "a": "1450", "dr": amount, "cr": 0},
		  {"c": "AE", "d": today(), "vt": "Employee Loan", "vn": vn, "a": "1120", "dr": 0, "cr": amount}]
	apply(payload("disburseLoan", {"no": ln["no"], "d": today(), "account": "1120"}, changed("loans", ln), gl))
	after = export()
	expect(after, "loans", ln["no"], ln)
	same_except(hr, after, {("loans", ln["no"])})

	o2 = emp(hr, "EMP-AE-012")  # no login
	other = dict(ln, no=counter("LN", "AE", today()), emp=o2["id"], by=o2["name"], status="Pending", approval=approval_id(), amount=500, instalments=1,
				 schedule=[{"ym": start, "amount": 500}])
	other.pop("voucher")
	apply(payload("requestLoan", {}, changed("loans", other), user=o2["name"]))
	other = dict(other, status="Cancelled")
	apply(payload("cancelLoan", {"no": other["no"]}, changed("loans", other), user=o2["name"]))
	after = export()
	expect(after, "loans", other["no"], other)
	return f"{ln['no']} approved and paid by {vn} (GL checked), {other['no']} cancelled"


def t_inputs():
	"""addAddition, addDeduction (one to an account no recovery component credits), addOvertime, addProduction, removeHRLine."""
	hr = export()
	ym = today()[:7]
	ops = emp(hr, "EMP-AE-011")  # OPS group, piece rate 40
	add = {"no": counter("ADD", "AE", f"{ym}-01"), "emp": "EMP-AE-004", "c": "AE", "ym": ym, "kind": "Bonus", "amount": 750,
		   "note": "Year-end target", "by": USER}
	apply(payload("addAddition", {"emp": add["emp"], "ym": ym, "kind": "Bonus", "amount": 750, "note": add["note"]}, changed("additions", add)))
	ded = {"no": counter("DED", "AE", f"{ym}-01"), "emp": "EMP-AE-013", "c": "AE", "ym": ym, "d": today(), "reason": "Traffic fine recovery",
		   "account": "6500", "amount": 300, "by": USER}
	apply(payload("addDeduction", {}, changed("deductions", ded)))
	ded2 = {"no": counter("DED", "AE", f"{ym}-01"), "emp": "EMP-AE-013", "c": "AE", "ym": ym, "d": "2026-12-02", "reason": "Uniform not returned",
			"account": "6200", "amount": 120, "by": USER}
	apply(payload("addDeduction", {}, changed("deductions", ded2)))
	hourly = r2(ops["basic"] / 30 / 8)
	ot = {"no": counter("OT", "AE", "2026-12-10"), "emp": ops["id"], "c": "AE", "d": "2026-12-10", "hours": 2.5, "kind": "Night", "rate": 1.5,
		  "amount": r2(2.5 * hourly * 1.5), "reason": "Late delivery", "by": USER}
	apply(payload("addOvertime", {}, changed("overtime", ot)))
	pw = {"no": counter("PW", "AE", "2026-12-11"), "emp": ops["id"], "c": "AE", "d": "2026-12-11", "task": "Treadmill assembly", "units": 3,
		  "rate": ops["pieceRate"], "amount": r2(3 * ops["pieceRate"]), "ref": "SO-AE-26-00001", "by": USER}
	apply(payload("addProduction", {}, changed("production", pw)))
	after = export()
	for coll, x in (("additions", add), ("deductions", ded), ("deductions", ded2), ("overtime", ot), ("production", pw)):
		expect(after, coll, x["no"], x)
	same_except(hr, after, {("additions", add["no"]), ("deductions", ded["no"]), ("deductions", ded2["no"]), ("overtime", ot["no"]),
						   ("production", pw["no"])})
	apply(payload("removeHRLine", {"no": add["no"]}, {"additions": {"changed": [], "removed": [add["no"]]}}))
	apply(payload("removeHRLine", {"no": ded2["no"]}, {"deductions": {"changed": [], "removed": [ded2["no"]]}}))
	after = export()
	expect(after, "additions", add["no"], None)
	expect(after, "deductions", ded2["no"], None)
	expect(after, "deductions", ded["no"], ded)
	return f"{add['no']}, {ded['no']}, {ded2['no']}, {ot['no']}, {pw['no']} recorded; {add['no']}, {ded2['no']} removed"


def t_attendance():
	"""markAttendance (late, absent, a holiday mark) and clearing a correction."""
	hr = export()
	marks = [
		{"emp": "EMP-AE-001", "d": "2026-12-10", "status": "Late", "in": "09:25", "out": "18:05", "note": "Traffic on E11", "by": USER, "at": today()},
		{"emp": "EMP-AE-002", "d": "2026-12-09", "status": "Absent", "by": USER, "at": today()},
		{"emp": "EMP-AE-003", "d": "2026-12-08", "status": "Present", "in": "09:00", "out": "18:00", "note": "On sick leave by mistake", "by": USER, "at": today()},
		{"emp": "EMP-AE-005", "d": "2026-12-11", "status": "Holiday", "note": "Compensatory day", "by": USER, "at": today()},
		{"emp": "EMP-AE-004", "d": "2026-12-10", "status": "Half Day", "in": "09:00", "out": "13:00", "by": USER, "at": today()},
		{"emp": "EMP-AE-006", "d": "2026-12-09", "status": "On Leave", "note": "Leave not applied for", "by": USER, "at": today()},
	]
	for m in marks:
		apply(payload("markAttendance", {k: v for k, v in m.items() if k not in ("by", "at")}, {"att": {"changed": {f"{m['emp']}|{m['d']}": m}, "removed": []}}))
	after = export()
	for m in marks:
		expect(after, "att", f"{m['emp']}|{m['d']}", m)
	same_except(hr, after, {("att", f"{m['emp']}|{m['d']}") for m in marks})
	for m in marks[:3] + [{"emp": "EMP-AE-009", "d": "2026-12-03"}]:
		key = f"{m['emp']}|{m['d']}"
		apply(payload("markAttendance", {"emp": m["emp"], "d": m["d"], "clear": True}, {"att": {"changed": {}, "removed": [key]}}))
	after = export()
	for m in marks[:3] + [{"emp": "EMP-AE-009", "d": "2026-12-03"}]:
		expect(after, "att", f"{m['emp']}|{m['d']}", None)
	same_except(hr, after, {("att", f"{m['emp']}|{m['d']}") for m in marks[3:]} | {("att", "EMP-AE-009|2026-12-03")})
	return f"{len(marks)} marks recorded (Late, Absent, Present on a leave day, Holiday, Half Day, On Leave), 4 cleared (incl. the demo's own)"


def t_new_employee():
	"""upsertEmployee: a new warehouse technician who joined this month, then a pay rise."""
	hr = export()
	n = max(int(e["id"][-3:]) for e in hr["employees"] if e["c"] == "AE") + 1
	e = {"id": f"EMP-AE-{n:03d}", "c": "AE", "name": "Karim Fawzi", "nationality": "Egyptian", "gender": "M", "dept": "Service",
		 "designation": "Assembly Technician", "joined": "2026-12-01", "group": "PG-AE-OPS", "shift": "SH-AE-WH", "cc": "CC-AE-03",
		 "basic": 2700, "housing": 1000, "transport": 400, "other": 0, "pieceRate": 32, "email": "karim.fawzi@ltf.demo",
		 "phone": "+971 50 000 1990", "iban": "AE07 0331 2345 6789 01 0222 (demo)", "idNo": "784XXXXXXXX44 (demo)",
		 "idExpiry": "2028-03-15", "passportExpiry": "2031-06-10", "active": True}
	apply(payload("upsertEmployee", dict(e, isNew=True), changed("employees", e)))
	after = export()
	expect(after, "employees", e["id"], e)
	same_except(hr, after, {("employees", e["id"])})
	if not frappe.db.count("Attendance", {"employee": e["id"], "docstatus": 1}):
		raise Fail("no attendance made for the new employee's days")
	e2 = dict(e, basic=2900, housing=1100, pieceRate=35, designation="Senior Assembly Technician")
	apply(payload("upsertEmployee", e2, changed("employees", e2)))
	after = export()
	expect(after, "employees", e["id"], e2)
	return f"{e['id']} created (attendance {frappe.db.count('Attendance', {'employee': e['id'], 'docstatus': 1})} days), then given a rise"


def t_masters():
	"""setTimeSlot, setShift (new), assignShift, setPayrollGroup, setHoliday (add and remove, in the past)."""
	hr = export()
	slot = {"id": f"TS-{len(hr['slots']) + 1:02d}", "name": "Late warehouse", "start": "11:00", "end": "20:00", "breakMin": 45, "grace": 5}
	apply(payload("setTimeSlot", slot, {"slots": {"changed": [slot], "removed": []}}))
	shift = {"id": f"SH-AE-{len([s for s in hr['shifts'] if s['c'] == 'AE']) + 1:02d}", "c": "AE", "name": "Late warehouse", "slot": slot["id"],
			 "days": [0, 1, 2, 3, 4, 6]}
	apply(payload("setShift", shift, {"shifts": {"changed": [shift], "removed": []}}))
	group = {"id": f"PG-AE-{len([g for g in hr['groups'] if g['c'] == 'AE']) + 1:02d}", "c": "AE", "name": "Drivers", "description": "Delivery drivers",
			 "overtime": True, "production": False}
	apply(payload("setPayrollGroup", group, {"groups": {"changed": [group], "removed": []}}))
	e = dict(emp(hr, "EMP-AE-013"), shift=shift["id"], group=group["id"])
	apply(payload("upsertEmployee", e, changed("employees", e)))
	hol = {"c": "AE", "d": "2026-12-07", "name": "Company day"}
	apply(payload("setHoliday", hol, {"holidays": {"changed": [hol], "removed": []}}))
	after = export()
	expect(after, "slots", slot["id"], slot)
	expect(after, "shifts", shift["id"], shift)
	expect(after, "groups", group["id"], group)
	expect(after, "employees", e["id"], e)
	expect(after, "holidays", ("AE", hol["d"]), hol)
	same_except(hr, after, {("slots", slot["id"]), ("shifts", shift["id"]), ("groups", group["id"]), ("employees", e["id"]),
						   ("holidays", ("AE", hol["d"]))})
	apply(payload("setHoliday", dict(hol, remove=True), {}))
	after = export()
	expect(after, "holidays", ("AE", hol["d"]), None)
	same_except(hr, after, {("slots", slot["id"]), ("shifts", shift["id"]), ("groups", group["id"]), ("employees", e["id"])})
	return f"{slot['id']}, {shift['id']}, {group['id']} made, EMP-AE-013 moved to them, holiday {hol['d']} added and removed"


def t_payrun():
	"""createPayrun -> recalcPayrun -> submitPayrun (accrual, GL checked) -> payPayrun (SPAY) -> paySocial (SIP), for a
	month that has no payrun yet; a second (group) payrun created and cancelled first."""
	hr = export()
	c, ym = "AE", today()[:7]
	if any(r["ym"] == ym and r["c"] == c and r["status"] != "Cancelled" for r in hr["payruns"]):
		return f"skipped: {c} {ym} already has a payrun"
	d = today() if today() < f"{ym}-25" else f"{ym}-25"
	cal = Calendar(hr)

	# a group payrun, cancelled while draft
	no0 = counter("PRUN", c, d)
	run0 = {"no": no0, "c": c, "ym": ym, "group": "PG-AE-OFF", "d": d, "status": "Draft", "slips": [], "by": USER, "created": today()}
	run0["slips"] = [slip_for(hr, cal, e, ym, no0) for e in hr["employees"] if in_run(e, c, ym, "PG-AE-OFF")]
	apply(payload("createPayrun", {"c": c, "ym": ym, "group": "PG-AE-OFF"}, changed("payruns", run0)))
	after = export()
	expect(after, "payruns", no0, run0)
	run0 = dict(run0, status="Cancelled")
	apply(payload("cancelPayrun", {"no": no0}, changed("payruns", run0)))
	after = export()
	expect(after, "payruns", no0, run0)

	no = counter("PRUN", c, d)
	run = {"no": no, "c": c, "ym": ym, "group": "", "d": d, "status": "Draft", "slips": [], "by": USER, "created": today()}
	run["slips"] = [slip_for(hr, cal, e, ym, no) for e in hr["employees"] if in_run(e, c, ym, "")]
	apply(payload("createPayrun", {"c": c, "ym": ym}, changed("payruns", run)))
	after = export()
	expect(after, "payruns", no, run)
	same_except(hr, after, {("payruns", no), ("payruns", no0)})

	# an overtime line after the draft: recalculating takes it in
	ops = emp(hr, "EMP-AE-012")
	ot = {"no": counter("OT", c, f"{ym}-09"), "emp": ops["id"], "c": c, "d": f"{ym}-09", "hours": 2, "kind": "Normal", "rate": 1.25,
		  "amount": r2(2 * r2(ops["basic"] / 30 / 8) * 1.25), "reason": "Stock count", "by": USER}
	apply(payload("addOvertime", {}, changed("overtime", ot)))
	hr2 = export()
	cal = Calendar(hr2)
	run["slips"] = [slip_for(hr2, cal, emp(hr2, x["emp"]), ym, no) for x in run["slips"]]
	apply(payload("recalcPayrun", {"no": no}, changed("payruns", run)))
	after = export()
	expect(after, "payruns", no, run)

	# submit: the inputs, claims and loan instalments of the slips are marked with the payrun
	run = dict(run, status="Submitted", submitted={"d": d, "by": USER})
	gl = payroll_gl(hr2, run)
	marked = defaultdict(list)
	for coll, ref in (("overtime", "ot"), ("production", "prod"), ("additions", "add"), ("deductions", "ded"), ("claims", "claims")):
		nos = {n for x in run["slips"] for n in x["refs"][ref]}
		marked[coll] = [dict(x, payrun=no) for x in hr2[coll] if x["no"] in nos]
	loans = []
	for l in hr2["loans"]:
		hits = [(r["no"], r["ym"]) for x in run["slips"] for r in x["refs"]["loans"] if r["no"] == l["no"]]
		if hits:
			l = copy.deepcopy(l)
			for s in l["schedule"]:
				if (l["no"], s["ym"]) in hits:
					s["payrun"] = no
			if all(s.get("payrun") for s in l["schedule"]):
				l["status"] = "Closed"
			loans.append(l)
	delta = {"payruns": {"changed": [run], "removed": []}, "loans": {"changed": loans, "removed": []}}
	for coll, recs in marked.items():
		delta[coll] = {"changed": recs, "removed": []}
	apply(payload("submitPayrun", {"no": no}, delta, gl))
	after = export()
	expect(after, "payruns", no, run)
	for coll, recs in marked.items():
		for x in recs:
			expect(after, coll, x["no"], x)
	for l in loans:
		expect(after, "loans", l["no"], l)

	t = totals(run)
	paid = {"d": today(), "by": USER, "account": "1120", "vn": no.replace("PRUN", "SPAY")}
	run = dict(run, status="Paid", paid=paid)
	claims = [dict(x, status="Paid") for x in marked["claims"]]
	gl = [{"c": c, "d": today(), "vt": "Salary Payment", "vn": paid["vn"], "a": "2450", "dr": t["net"], "cr": 0},
		  {"c": c, "d": today(), "vt": "Salary Payment", "vn": paid["vn"], "a": "1120", "dr": 0, "cr": t["net"]}]
	apply(payload("payPayrun", {"no": no, "d": today(), "account": "1120"}, {"payruns": {"changed": [run], "removed": []},
																		  "claims": {"changed": claims, "removed": []}}, gl))
	after = export()
	expect(after, "payruns", no, run)
	for x in claims:
		expect(after, "claims", x["no"], x)

	social = {"d": today(), "by": USER, "account": "1120", "vn": no.replace("PRUN", "SIP")}
	run = dict(run, social=social)
	amt = r2(t["si"] + t["employerSi"])
	gl = [{"c": c, "d": today(), "vt": "Salary Payment", "vn": social["vn"], "a": "2460", "dr": amt, "cr": 0},
		  {"c": c, "d": today(), "vt": "Salary Payment", "vn": social["vn"], "a": "1120", "dr": 0, "cr": amt}]
	apply(payload("paySocial", {"no": no, "d": today(), "account": "1120"}, changed("payruns", run), gl))
	after = export()
	expect(after, "payruns", no, run)
	skip = {("payruns", no), ("payruns", no0), ("overtime", ot["no"])} | {(coll, x["no"]) for coll, recs in marked.items() for x in recs}
	skip |= {("loans", l["no"]) for l in loans}
	same_except(hr, after, skip)
	return (f"{no0} cancelled; {no}: {len(run['slips'])} slips, net {t['net']:,.2f}, submitted (GL checked), paid {paid['vn']}, "
			f"contributions {social['vn']} {amt:,.2f}")


TESTS = [t_apply_leave, t_leave_reject_return, t_cancel_pending_leave, t_claim, t_loan, t_inputs, t_attendance, t_new_employee, t_masters, t_payrun]


def run(only=None):
	"""Runs the tests (only: comma-separated names without the t_ prefix), each rolled back."""
	frappe.flags.mute_emails = True
	frappe.db.rollback()
	results = []
	for t in TESTS:
		name = t.__name__[2:]
		if only and name not in only.split(","):
			continue
		started = time.time()
		try:
			msg = t()
			results.append((name, "PASS", msg))
		except Fail as e:
			results.append((name, "FAIL", str(e)))
		except Exception as e:
			results.append((name, "ERROR", f"{type(e).__name__}: {e}\n{traceback.format_exc()[-1500:]}"))
		finally:
			frappe.db.rollback()
			frappe.clear_cache(doctype="Employee")
		print(f"{results[-1][1]:5} {name} ({time.time() - started:.1f}s): {results[-1][2]}", flush=True)
	ok = sum(1 for r in results if r[1] == "PASS")
	print(f"\n{ok}/{len(results)} passed")


def run_payloads(path):
	"""Applies the payloads the real engine made (a file {payloads: [{action, hr, gl, changes: {approvals}}], hr: final
	state.hr}, made by running the engine on export()'s books), then compares export_hr() with the engine's
	state.hr. Rolled back."""
	frappe.flags.mute_emails = True
	with open(path) as f:
		data = json.load(f)
	try:
		for pl in data["payloads"]:
			if pl.get("error"):
				print("engine refused", pl["action"]["type"], pl["error"])
				continue
			started = time.time()
			apply({"action": pl["action"], "hr": pl["hr"], "gl": pl.get("gl") or [], "approvals": (pl.get("changes") or {}).get("approvals")})
			print(f"applied {pl['action']['type']} {pl['action'].get('ref') or ''} in {time.time() - started:.1f}s", flush=True)
		hr = export()
		total = 0
		for k, v in data["hr"].items():
			total += R._compare(f"hr.{k}", v, hr.get(k), HR_KEYS.get(k))
			kf = HR_KEYS.get(k)
			if isinstance(v, list) and kf:  # the order of the records counts too (the screens list them as they come)
				key = (lambda x: x[kf]) if isinstance(kf, str) else (lambda x: tuple(x[f] for f in kf))
				ours = [key(x) for x in hr.get(k) or []]
				if [key(x) for x in v if key(x) in set(ours)] != [x for x in ours if x in {key(y) for y in v}]:
					total += 1
		print(f"\ntotal differences (fields, missing and extra records, collections out of order): {total}")
	finally:
		frappe.db.rollback()
		frappe.clear_cache(doctype="Employee")
