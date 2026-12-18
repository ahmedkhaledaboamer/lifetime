"""Saves an action taken in the screens into ERPNext.

The browser runs the engine (its checks and figures), then sends what the action did (frappe/bridge.ts persist):
  action   {type, p, user}: what was done
  created  the documents it made (engine Doc). They are made in ERPNext by the code that imported the demo
           (setup/transactions.py), under the engine's numbers, as real submitted documents
  updated  the documents it changed: approvals decided, cancellations, e-invoice clearance, edits
  changes  the screens' registers and settings it changed, whole (approvals, cheques, audit trail...)
  hr       the HR records it added, changed or removed (ltf_state/hr_apply.py)
  gl, sle  the ledger rows it posted, which tell whether a sale moved stock
It all runs in the request's transaction: when ERPNext refuses, nothing is saved, the browser shows why and
loads the books again. The books are then read back from ERPNext (ltf_state.export), so what the screens show
is always what ERPNext holds.
"""

from collections import defaultdict

import frappe
from frappe.utils import cint, get_last_day, getdate, now_datetime, nowtime

from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import put
from lifetime_fitness.ltf_state.docs import PREFIX_TYPE, prefix
from lifetime_fitness.ltf_state.misc import STORE_KEYS
from lifetime_fitness.setup import data as D
from lifetime_fitness.setup import transactions as T
from lifetime_fitness.setup.finalize import KIND, STATE, WORKFLOWS

HR_KINDS = {"Leave Request", "Expense Claim", "Cash Advance / Loan"}
# where each document keeps its free-text remarks
REMARKS_FIELD = {"Quotation": "ltf_remarks", "Sales Order": "ltf_remarks", "Stock Reconciliation": "ltf_remarks",
				 "Landed Cost Voucher": "ltf_remarks", "Journal Entry": "user_remark", "Material Request": "title"}


class _Now(dict):
	"""Posting times: now, for whatever is made."""

	def __missing__(self, key):
		return nowtime()

	def __contains__(self, key):
		return True


class _Docs(dict):
	"""Documents by number: those this action made, and for those already in ERPNext their number and type."""

	def get(self, no, default=None):
		if not no:
			return default
		if no in self:
			return self[no]
		typ = PREFIX_TYPE.get(prefix(no))
		return {"no": no, "type": typ} if typ else default


class Live:
	"""What setup/transactions.py reads from the demo (transactions.demo()), for the documents of one action."""

	live = True

	def __init__(self, created, gl, sle, cheques, actor):
		from lifetime_fitness.ltf_state.masters import export_masters

		m = export_masters()
		self.actor = actor
		self.docs = created
		self.by_no = _Docs({x["no"]: x for x in created})
		self.gl, self.sle = defaultdict(list), defaultdict(list)
		for g in gl or []:
			self.gl[g["vn"]].append(g)
		for e in sle or []:
			self.sle[e["vn"]].append(e)
		self.cheque_by_pe = {c["pe"]: c for c in cheques or [] if c.get("pe")}
		self.items = {i["code"]: i for i in m["ITEMS"] + m["SERVICE_ITEMS"]}
		self.sales_persons = m["SALES_PERSONS"]
		self.suppliers = {s["id"]: s for s in m["SUPPLIERS"]}
		self.time = _Now()
		self.users = {u.full_name: u.name for u in frappe.get_all("User", fields=["name", "full_name"])}

	def user(self, name):
		return self.users.get(name) or self.actor


def apply(action, created, updated, changes, hr, gl, sle):
	actor = frappe.session.user
	typ = action.get("type")
	frappe.flags.mute_emails = True
	frappe.local.ltf_live = Live(created, gl, sle, (changes or {}).get("cheques"), actor)
	# the screens' roles decide who may do what (the engine checked them); ERPNext's documents are made as the
	# system, then stamped with the user who made them
	frappe.set_user("Administrator")
	try:
		ctx = frappe._dict(action=action, p=action.get("p") or {}, user=action.get("user"), created=created,
						   updated={x["no"]: x for x in updated}, changes=changes or {})
		before = BEFORE.get(typ)
		if before:
			before(ctx)
		for x in created:
			make(x, ctx)
		after = AFTER.get(typ)
		if after:
			after(ctx)
		for x in updated:
			einvoice(x)
		if hr or typ in HR_ACTIONS or (typ == "decide" and approval(ctx)["kind"] in HR_KINDS):
			from lifetime_fitness.ltf_state.hr_apply import apply_hr

			apply_hr(action, hr or {}, gl or [], ctx.changes.get("approvals"))
		registers(ctx)
		if frappe.db.exists("Repost Item Valuation", {"status": "Queued", "docstatus": 1}):
			frappe.enqueue("lifetime_fitness.ltf_state.apply.run_reposts", queue="long", enqueue_after_commit=True,
						   job_id="ltf_reposts", deduplicate=True)
	finally:
		frappe.local.ltf_live = None
		frappe.set_user(actor)


def run_reposts():
	"""Back-dated stock and landed costs revalue what came after them; then the screens reload the books."""
	from lifetime_fitness.ltf_api import bump_version
	from lifetime_fitness.setup.transactions import process_reposts

	process_reposts()
	bump_version()


# ---------------------------------------------------------------------------------------------
# documents


def make(x, ctx):
	"""One document the action made, as the import made the demo's."""
	if T.exists(x):
		return
	kept = ledger_times(x["receipts"]) if x["type"] == "Landed Cost Voucher" else None
	T.HANDLERS[x["type"]](x)
	if kept:
		restore_times(kept)
	dt, name = T.DOCTYPE[x["type"]], x["no"]
	if x.get("status") == "Pending Approval" and dt in WORKFLOWS:
		frappe.db.set_value(dt, name, "workflow_state", "Pending Approval", update_modified=False)
		a = next((a for a in ctx.changes.get("approvals") or [] if a["docNo"] == name), None)
		comment(dt, name, "Workflow", "Pending Approval", ctx.user)
		if a and a["history"] and a["history"][0].get("comment"):
			comment(dt, name, "Comment", a["history"][0]["comment"], ctx.user)
	elif dt == "Stock Reconciliation" and x.get("status") == "Submitted":
		submit(dt, name)
	if x["type"] == "Purchase Invoice":
		price_difference(x)
	if dt == "Payment Entry" and str(x.get("from") or "").startswith("PREQ-"):
		# paid from an approved payment request: the request is settled by this payment
		frappe.db.sql("update `tabPayment Entry Reference` set payment_request = %s where parent = %s", (x["from"], name))
		frappe.db.set_value("Payment Request", x["from"], "status", "Paid", update_modified=False)
	if x.get("isReturn") or x["type"] == "Purchase Return":
		from lifetime_fitness.setup.finalize import link_returns

		link_returns()  # the note settles the invoice it returns, as in the demo


LEDGERS = ("tabStock Ledger Entry", "tabGL Entry")


def ledger_times(vouchers):
	"""When the rows of these vouchers were made (their place in the ledgers), in order."""
	out = {}
	for table in LEDGERS:
		for vn in vouchers:
			out[(table, vn)] = [r[0] for r in frappe.db.sql(
				f"select creation from `{table}` where voucher_no = %s and is_cancelled = 0 order by creation, name", vn)]
	return out


def restore_times(kept):
	"""A landed cost voucher posts its receipts again (cancelled rows, then new ones made now): the new rows take the
	old rows' times, so the receipt keeps its place in the ledgers, before the voucher, as in the engine."""
	for (table, vn), times in kept.items():
		if not times:
			continue
		rows = frappe.db.sql(f"select name from `{table}` where voucher_no = %s and is_cancelled = 0 order by creation, name", vn)
		for i, (name,) in enumerate(rows):
			frappe.db.sql(f"update `{table}` set creation = %s where name = %s", (times[min(i, len(times) - 1)], name))


def price_difference(x):
	"""The engine values a receipt at its own price and rate and books the invoice's difference to cost of sales
	(5100). ERPNext leaves that difference in Stock Received But Not Billed: a journal clears it to 5100, under
	PPV-<the invoice's number>, shown as part of the invoice."""
	diff = sum(float(g.get("dr") or 0) - float(g.get("cr") or 0) for g in frappe.local.ltf_live.gl.get(x["no"], []) if g.get("a") == "5100")
	diff = round(diff, 2)
	if not diff:
		return
	ppv = {"no": "PPV-" + x["no"].split("-", 1)[1], "c": x["c"], "d": x["d"], "owner": x.get("owner")}
	rows = [{"a": "5100", "dr": max(diff, 0), "cr": max(-diff, 0)}, {"a": "2150", "dr": max(-diff, 0), "cr": max(diff, 0)}]
	doc = T.journal(ppv, rows, title=f"Price difference {x['no']}", remark=f"Price and exchange difference on {x['no']}")
	T.finish(doc, ppv)


def submit(dt, name):
	doc = frappe.get_doc(dt, name)
	if doc.docstatus:
		return doc
	if doc.meta.has_field("workflow_state") and dt in WORKFLOWS:
		doc.workflow_state = "Approved"
	doc.submit()
	return doc


def einvoice(x):
	"""E-invoice clearance recorded on the invoice."""
	e = x.get("einv")
	if not e or x.get("type") not in ("Sales Invoice", "Advance Invoice") or not frappe.db.exists("Sales Invoice", x["no"]):
		return
	frappe.db.set_value("Sales Invoice", x["no"], {
		"ltf_einv_status": e.get("status"), "ltf_einv_kind": e.get("kind"), "ltf_einv_id": e.get("id"),
		"ltf_einv_steps": "\n".join(e.get("steps") or []), "ltf_einv_at": e.get("at")}, update_modified=False)


def doc_of(ctx, no):
	x = ctx.updated.get(no) or {"no": no, "type": PREFIX_TYPE.get(prefix(no))}
	return x, T.DOCTYPE.get(x["type"])


def cancel_doc(ctx):
	x, dt = doc_of(ctx, ctx.p["no"])
	doc = frappe.get_doc(dt, x["no"])
	if dt == "Quotation":
		if doc.docstatus == 0:
			doc.submit()
		doc.db_set("status", "Lost")
		return
	if doc.docstatus == 0:
		doc = submit(dt, x["no"])  # an order still pending: posted and reversed, so it stays on file as cancelled
	doc.cancel()


def quotation_status(ctx):
	doc = frappe.get_doc("Quotation", ctx.p["no"])
	if doc.docstatus == 0 and ctx.p["status"] != "Draft":
		doc.submit()
	doc.db_set("status", ctx.p["status"])


def update_doc(ctx):
	"""An edited draft or open document: its remarks, or made again with the new lines under the same number."""
	x, dt = doc_of(ctx, ctx.p["no"])
	if set(ctx.p) <= {"no", "remarks"}:
		field = REMARKS_FIELD.get(dt, "remarks")
		frappe.db.set_value(dt, x["no"], field, ctx.p.get("remarks") or "")
		if dt == "Payment Entry":
			frappe.db.set_value(dt, x["no"], "custom_remarks", 1)
		return
	state = frappe.db.get_value(dt, x["no"], "workflow_state") if dt in WORKFLOWS else None
	doc = frappe.get_doc(dt, x["no"])
	if doc.docstatus == 1:
		doc.cancel()
	frappe.delete_doc(dt, x["no"], force=True, ignore_permissions=True, delete_permanently=True)
	T.HANDLERS[x["type"]](x)
	if state and state != "Approved" and frappe.db.get_value(dt, x["no"], "docstatus") == 0:
		frappe.db.set_value(dt, x["no"], "workflow_state", state, update_modified=False)


# ---------------------------------------------------------------------------------------------
# approvals


def approval(ctx):
	aid = ctx.p.get("id")
	if not aid:
		no = ctx.p.get("docNo")
		return next((a for a in ctx.changes.get("approvals") or [] if a["docNo"] == no), {"kind": ""})
	return next((a for a in ctx.changes.get("approvals") or [] if a["id"] == aid), {"kind": ""})


def decide(ctx):
	a = approval(ctx)
	if not a.get("docNo") or a["kind"] in HR_KINDS:
		return  # HR requests: hr_apply
	dt, name = KIND[a["kind"]], a["docNo"]
	state = STATE[a["status"]]
	if state == "Approved" and dt in ("Sales Order", "Purchase Order", "Journal Entry", "Stock Reconciliation"):
		submit(dt, name)
	else:
		frappe.db.set_value(dt, name, "workflow_state", state, update_modified=False)
	comment(dt, name, "Workflow", state, ctx.user)
	if ctx.p.get("comment"):
		comment(dt, name, "Comment", ctx.p["comment"], ctx.user)


def resubmit(ctx):
	a = approval(ctx)
	if not a.get("docNo") or a["kind"] in HR_KINDS:
		return
	dt, name = KIND[a["kind"]], a["docNo"]
	frappe.db.set_value(dt, name, "workflow_state", "Pending Approval", update_modified=False)
	comment(dt, name, "Workflow", "Pending Approval", ctx.user)
	if ctx.p.get("comment"):
		comment(dt, name, "Comment", ctx.p["comment"], ctx.user)


def comment(dt, name, kind, content, user_name):
	email = frappe.local.ltf_live.user(user_name) if getattr(frappe.local, "ltf_live", None) else frappe.session.user
	c = frappe.get_doc({"doctype": "Comment", "comment_type": kind, "reference_doctype": dt, "reference_name": name,
						"content": content, "comment_email": email, "comment_by": user_name}).insert(ignore_permissions=True)
	frappe.db.set_value("Comment", c.name, "owner", email, update_modified=False)


# ---------------------------------------------------------------------------------------------
# payments


def reconcile(ctx):
	"""An advance payment set against an invoice of the same party."""
	from erpnext.accounts.utils import reconcile_against_document

	pe = frappe.get_doc("Payment Entry", ctx.p["pe"])
	inv = ctx.p["inv"]
	inv_dt = "Purchase Invoice" if inv.startswith("PINV") else "Sales Invoice"
	receivable = pe.payment_type == "Receive"
	account = pe.paid_from if receivable else pe.paid_to
	amount = float(ctx.p["amount"])
	reconcile_against_document([frappe._dict({
		"voucher_type": "Payment Entry", "voucher_no": pe.name, "voucher_detail_no": None,
		"against_voucher_type": inv_dt, "against_voucher": inv, "account": account, "exchange_rate": 1,
		"party_type": pe.party_type, "party": pe.party, "is_advance": "Yes",
		"dr_or_cr": "credit_in_account_currency" if receivable else "debit_in_account_currency",
		"unreconciled_amount": pe.unallocated_amount, "unadjusted_amount": pe.unallocated_amount,
		"allocated_amount": amount, "difference_amount": 0, "difference_account": None, "cost_center": pe.cost_center,
	})])


# ---------------------------------------------------------------------------------------------
# registers and settings


def registers(ctx):
	ch = ctx.changes
	for key in STORE_KEYS:
		if key in ch:
			put(key, ch[key])
	if "closedPeriods" in ch:
		periods(ch["closedPeriods"] or {})
	if "users" in ch:
		put("users", ch["users"])
		users(ch["users"] or [])


def periods(closed):
	"""Closed months as ERPNext Accounting Periods: nothing can be posted, amended or cancelled in them."""
	have = {}
	for r in frappe.get_all("Accounting Period", fields=["name", "company", "start_date"]):
		c = {D.company_name(x): x for x in D.COMPANY_IDS}.get(r.company)
		if c:
			have[f"{c}|{str(r.start_date)[:7]}"] = r.name
	for key, info in closed.items():
		if key in have:
			continue
		c, ym = key.split("|")
		start = getdate(f"{ym}-01")
		doc = frappe.get_doc({
			"doctype": "Accounting Period", "period_name": f"{c} {ym}", "company": D.company_name(c),
			"start_date": start, "end_date": get_last_day(start),
			"closed_documents": [{"document_type": dt, "closed": 1} for dt in frappe.get_hooks("period_closing_doctypes")],
		}).insert(ignore_permissions=True)
		# closed by whom and when, as the screens show it
		frappe.db.sql("update `tabAccounting Period` set owner=%s, creation=%s where name=%s",
					  (frappe.local.ltf_live.user(info.get("by")), f"{info.get('on') or getdate()} {nowtime()}", doc.name))
	for key, name in have.items():
		if key not in closed:
			frappe.delete_doc("Accounting Period", name, force=True, ignore_permissions=True)


def users(rows):
	"""The screens' users as ERPNext users: role profile (the screens' role), companies, enabled."""
	profiles = set(frappe.get_all("Role Profile", pluck="name"))
	for u in rows:
		email = (u.get("email") or "").strip().lower()
		if not email:
			continue
		if frappe.db.exists("User", email):
			doc = frappe.get_doc("User", email)
		else:
			doc = frappe.new_doc("User")
			doc.email = email
			doc.send_welcome_email = 0
			doc.user_type = "System User"
		first, _, last = (u.get("name") or email).partition(" ")
		doc.first_name, doc.last_name = first, last
		doc.enabled = 1 if u.get("active", True) else 0
		if u.get("role") in profiles:
			if doc.meta.has_field("role_profiles"):
				doc.set("role_profiles", [{"role_profile": u["role"]}])
			else:
				doc.role_profile_name = u["role"]
		doc.flags.ignore_permissions = True
		doc.save()
		allowed = [D.company_name(c) for c in u.get("companies") or []]
		have = {r.for_value: r.name for r in frappe.get_all("User Permission", filters={"user": email, "allow": "Company"},
															fields=["name", "for_value"])}
		every = len(allowed) == len(D.COMPANY_IDS)
		for co, name in have.items():
			if every or co not in allowed:
				frappe.delete_doc("User Permission", name, force=True, ignore_permissions=True)
		if not every:
			for co in allowed:
				if co not in have:
					frappe.get_doc({"doctype": "User Permission", "user": email, "allow": "Company", "for_value": co,
									"apply_to_all_doctypes": 1}).insert(ignore_permissions=True)


HR_ACTIONS = {
	"upsertEmployee", "markAttendance", "setHoliday", "setTimeSlot", "setShift", "assignShift", "setPayrollGroup", "setAllowance",
	"applyLeave", "cancelLeave", "resubmitHR", "addOvertime", "addProduction", "addAddition", "calcCommission", "addDeduction",
	"removeHRLine", "createClaim", "cancelClaim", "requestLoan", "disburseLoan", "cancelLoan", "createPayrun", "recalcPayrun",
	"submitPayrun", "payPayrun", "paySocial", "cancelPayrun",
}
BEFORE = {"cancelDoc": cancel_doc, "quotationStatus": quotation_status, "updateDoc": update_doc}
AFTER = {"decide": decide, "resubmit": resubmit, "reconcile": reconcile}
