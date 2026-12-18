"""The rest of the engine's state: approvals, cheques, numbering counters, closed periods, roles, users and the
settings of the screens.

Read from ERPNext: numbering counters (the highest number used under each prefix, documents and serial numbers),
closed periods (Accounting Period), users (User, role profile, company permissions) and the status of every
approval request (the document's workflow state, or the leave / expense claim status).

Kept in LTF Store (the screens' own registers and settings, which ERPNext has no document for; seeded from the
demo): approval requests with their history, the cheque register, approval limits, print formats, sales
targets, rebate schemes, pricing rules, custom fields, user defaults, data filters, attachments, notifications,
the audit trail, bank clearing and the e-invoice allowance used.
"""

import re
from collections import defaultdict

import frappe

from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get as store_get
from lifetime_fitness.ltf_state.common import co, companies, user

STORE_KEYS = ("approvals", "cheques", "thresholds", "printFormats", "targets", "rebateSchemes", "pricingRules",
			  "customFields", "userDefaults", "dataFilters", "attachments", "notes", "audit", "bankCleared",
			  "einvUsed", "creditLimits", "roles")
DEFAULTS = {"thresholds": {"poApprovalAED": 60000, "paymentApprovalAED": 100000}, "einvUsed": 0}

KIND = {
	"Sales Order": "Sales Order", "Purchase Order": "Purchase Order", "Journal Entry": "Journal Entry",
	"Payment Request": "Payment Request", "Stock Adjustment": "Stock Reconciliation",
	"Cash Advance / Loan": "Employee Advance", "Expense Claim": "Expense Claim", "Leave Request": "Leave Application",
}
KIND_OF = {v: k for k, v in KIND.items()}
WORKFLOW_STATUS = {"Pending Approval": "Pending", "Approved": "Approved", "Rejected": "Rejected",
				   "Returned for Revision": "Returned for Revision"}

# every doctype whose names carry the engine's numbering (PREFIX-C-YY-NNNNN)
NUMBERED = ("Quotation", "Sales Order", "Delivery Note", "Sales Invoice", "Payment Entry", "Material Request",
			"Request for Quotation", "Supplier Quotation", "Purchase Order", "Purchase Receipt", "Purchase Invoice",
			"Landed Cost Voucher", "Stock Entry", "Stock Reconciliation", "Journal Entry", "Payment Request",
			"Leave Application", "Expense Claim", "Employee Advance", "Additional Salary", "Payroll Entry")
NUMBER = re.compile(r"^([A-Z]+)-(AE|SA|QA)-(\d{2})-(\d{5})$")
SERIAL = re.compile(r"^(.+)-(AE|SA|QA)(\d{2})-(\d{5})$")


def snapshot():
	try:
		from lifetime_fitness.setup import data as D

		return D.state()
	except Exception:
		return {}


def stored(key, snap):
	value = store_get(key)
	if value is None:
		value = snap.get(key, DEFAULTS.get(key))
	if value is None:
		value = {} if key in ("printFormats", "targets", "userDefaults", "dataFilters", "attachments", "bankCleared", "creditLimits") else []
	return value


def export_misc():
	snap = snapshot()
	s = {k: stored(k, snap) for k in STORE_KEYS}
	s["approvals"] = sync_approvals(s["approvals"])
	s["counters"] = counters(snap.get("counters") or {})
	s["closedPeriods"] = closed_periods()
	s["users"] = users(store_get("users") or snap.get("users") or [])
	s["bankCleared"] = {int(k): v for k, v in (s["bankCleared"] or {}).items()}
	return s


# ---------------------------------------------------------------------------------------------
# approvals


def sync_approvals(approvals):
	"""The registered requests, with the status ERPNext holds now, plus requests raised in ERPNext itself."""
	by_doc = defaultdict(list)
	for a in approvals:
		by_doc[KIND.get(a["kind"])].append(a)
	known = {a["docNo"] for a in approvals}
	for dt, items in by_doc.items():
		if not dt:
			continue
		names = [a["docNo"] for a in items]
		now = current_status(dt, names)
		for a in items:
			st = now.get(a["docNo"])
			if st == "Pending" and a["status"] == "Returned for Revision":
				continue  # ERPNext holds a returned request as still open (leave, claim, advance): the register knows
			if st and st != a["status"]:
				a["status"] = st
	# requests raised in ERPNext (desk) that the screens have not seen
	n = max([int(a["id"].split("-")[1]) for a in approvals if a.get("id", "").startswith("APR-")] or [0])
	new = []
	for dt in ("Sales Order", "Purchase Order", "Journal Entry", "Payment Request", "Stock Reconciliation", "Employee Advance"):
		amount = {"Journal Entry": "total_debit", "Payment Request": "grand_total", "Employee Advance": "advance_amount",
				  "Stock Reconciliation": "difference_amount"}.get(dt, "grand_total")
		cur = "currency" if dt in ("Sales Order", "Purchase Order", "Payment Request", "Employee Advance") else None
		party = {"Sales Order": "customer_name", "Purchase Order": "supplier_name", "Employee Advance": "employee_name"}.get(dt)
		fields = ["name", "company", "owner", "creation", amount + " as amount", "workflow_state"]
		if cur:
			fields.append(cur + " as cur")
		if party:
			fields.append(party + " as party")
		for r in frappe.get_all(dt, filters={"workflow_state": "Pending Approval", "docstatus": 0}, fields=fields, order_by="creation"):
			if r.name in known:
				continue
			n += 1
			c = co(r.company)
			who = user(r.owner)
			kind = KIND_OF[dt]
			new.append({
				"id": f"APR-{n:04d}", "kind": kind, "docNo": r.name, "c": c, "requester": who, "amount": abs(r.amount or 0),
				"cur": r.get("cur") or companies()[1][c].default_currency, "submitted": str(r.creation)[:10], "status": "Pending",
				"summary": f"{kind} {r.name}" + (f" · {r.party}" if r.get("party") else ""), "reason": "",
				"history": [{"at": str(r.creation)[:10], "user": who, "action": "Submitted for approval"}],
			})
	return list(reversed(new)) + approvals


def current_status(dt, names):
	if not names:
		return {}
	if dt == "Leave Application":
		rows = frappe.get_all(dt, filters={"name": ["in", names]}, fields=["name", "status", "docstatus"])
		return {r.name: {"Open": "Pending", "Approved": "Approved", "Rejected": "Rejected", "Cancelled": "Rejected"}.get(r.status) for r in rows}
	if dt == "Expense Claim":
		rows = frappe.get_all(dt, filters={"name": ["in", names]}, fields=["name", "approval_status"])
		return {r.name: {"Draft": "Pending", "Approved": "Approved", "Rejected": "Rejected"}.get(r.approval_status) for r in rows}
	if not frappe.get_meta(dt).has_field("workflow_state"):
		return {}
	rows = frappe.get_all(dt, filters={"name": ["in", names]}, fields=["name", "workflow_state", "docstatus"])
	out = {}
	for r in rows:
		st = WORKFLOW_STATUS.get(r.workflow_state)
		if r.docstatus == 1:
			st = "Approved"
		out[r.name] = st
	return out


# ---------------------------------------------------------------------------------------------
# numbering, periods, users


def counters(base):
	top = dict(base)
	# the engine's own prefixes only: ERPNext's companion vouchers (DNR, SIP...) are not numbered by the screens
	ours = {k.split("-")[0] for k in base if not k.startswith("SN-")}
	for dt in NUMBERED:
		for name in frappe.get_all(dt, pluck="name"):
			m = NUMBER.match(name)
			if m and (not ours or m.group(1) in ours):
				k = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
				top[k] = max(top.get(k, 0), int(m.group(4)))
	for name, item in frappe.db.sql("select name, item_code from `tabSerial No`"):
		m = SERIAL.match(name)
		if m and m.group(1) == item:
			k = f"SN-{item}-{m.group(2)}"
			top[k] = max(top.get(k, 0), int(m.group(4)))
	return top


def closed_periods():
	out = {}
	for r in frappe.get_all("Accounting Period", fields=["company", "start_date", "owner", "creation"], order_by="start_date"):
		c = co(r.company)
		if c:
			out[f"{c}|{str(r.start_date)[:7]}"] = {"by": user(r.owner), "on": str(r.creation)[:10]}
	return out


def users(snap_users):
	"""The screens' users: ERPNext users with a Lifetime Fitness role profile."""
	known = {u["email"]: u for u in snap_users}
	profiles = set(frappe.get_all("Role Profile", pluck="name"))
	prof_of = defaultdict(list)
	for r in frappe.get_all("User Role Profile", fields=["parent", "role_profile"], order_by="idx"):
		prof_of[r.parent].append(r.role_profile)
	allowed = defaultdict(list)
	for r in frappe.get_all("User Permission", filters={"allow": "Company"}, fields=["user", "for_value"], order_by="creation"):
		c = co(r.for_value)
		if c:
			allowed[r.user].append(c)
	order = {c: i for i, c in enumerate(("AE", "SA", "QA"))}
	out = []
	n = max([int(u["id"].split("-")[1]) for u in snap_users if u.get("id", "").startswith("U-")] or [0])
	rows = frappe.get_all("User", filters={"user_type": "System User", "name": ["not in", ("Administrator", "Guest")]},
						  fields=["name", "full_name", "enabled", "creation"], order_by="creation")
	for r in rows:
		roles = [p for p in prof_of.get(r.name, []) if p in profiles]
		if not roles and r.name not in known:
			continue
		k = known.get(r.name, {})
		if not k:
			n += 1
		cos = sorted(set(allowed.get(r.name) or ("AE", "SA", "QA")), key=lambda c: order[c])
		out.append({
			"id": k.get("id") or f"U-{n:02d}", "name": r.full_name, "email": r.name, "role": roles[0] if roles else k.get("role"),
			"companies": cos, "department": k.get("department", ""), "title": k.get("title", ""), "active": bool(r.enabled),
		})
	ids = [u["id"] for u in snap_users]
	out.sort(key=lambda u: (ids.index(u["id"]) if u["id"] in ids else len(ids), u["id"]))
	return out
