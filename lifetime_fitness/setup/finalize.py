"""Finishing touches once the masters, the transaction history and the HR history are in.

- naming series that carry on the demo's numbering (SO-AE-26-00448 is the next sales order in Dubai)
- leave and expense approvers, and approval workflows for the documents the demo routes through its
  Approvals inbox, with the demo's pending, returned and rejected requests in those states
- the post-dated cheques still in hand (draft receipts dated on the cheque date) and the bounced cheque
- FY2025 closed into retained earnings (Stock Closing Entry + Period Closing Voucher) and the demo's
  closed months as Accounting Periods
- normal running settings: no negative stock

Safe to run again: what exists is skipped.
Run after transactions and hr: bench --site frontend execute lifetime_fitness.setup.finalize.run
"""

import re
import time
from collections import defaultdict

import frappe
from frappe.utils import flt, get_last_day, getdate

from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.data import COMPANY_IDS
from lifetime_fitness.setup.hr import log, user_of
from lifetime_fitness.setup.masters import ensure, set_single

TAIL = "-.ABBR.-.YY.-.#####"
# ERPNext doctype -> demo prefixes, the first one is the default
SERIES = {
	"Quotation": ["QTN"], "Sales Order": ["SO"], "Delivery Note": ["DN", "DNR", "SCN"],
	"Sales Invoice": ["SINV", "ADV", "SRO"], "Payment Entry": ["PE", "CT", "LNV"], "Material Request": ["MR"],
	"Purchase Order": ["PO"], "Purchase Receipt": ["PR", "PRET", "PRO"], "Purchase Invoice": ["PINV"],
	"Landed Cost Voucher": ["LCV"], "Stock Entry": ["STE"], "Journal Entry": ["JV", "EXP", "PPE", "RBT", "SPAY", "SIP"],
	"Request for Quotation": ["RFQ"], "Supplier Quotation": ["SQ"], "Payment Request": ["PREQ"],
	"Stock Reconciliation": ["SREC"], "Expense Claim": ["ECL"], "Leave Application": ["LV"],
	"Employee Advance": ["LN"], "Additional Salary": ["ADD", "DED", "OT", "PW"],
}
MASTER_SERIES = {"Customer": "CUS-.###", "Supplier": "SUP-.##", "Employee": "EMP-.ABBR.-.###"}

# demo approval kinds -> doctype
KIND = {
	"Sales Order": "Sales Order", "Purchase Order": "Purchase Order", "Journal Entry": "Journal Entry",
	"Payment Request": "Payment Request", "Stock Adjustment": "Stock Reconciliation",
	"Cash Advance / Loan": "Employee Advance", "Expense Claim": "Expense Claim", "Leave Request": "Leave Application",
}
STATE = {"Pending": "Pending Approval", "Approved": "Approved", "Rejected": "Rejected", "Returned for Revision": "Returned for Revision"}

# doctype -> (roles that raise it, role that approves it)
WORKFLOWS = {
	"Sales Order": (["Sales User"], "Sales Manager"),
	"Purchase Order": (["Purchase User"], "Purchase Manager"),
	"Journal Entry": (["Accounts User"], "Accounts Manager"),
	"Payment Request": (["Accounts User"], "Accounts Manager"),
	"Stock Reconciliation": (["Stock User"], "Stock Manager"),
	"Employee Advance": (["Employee", "HR User"], "HR Manager"),
}
STATES = [  # (state, docstatus, style) - the first state of each docstatus is the default for existing records
	("Draft", 0, ""), ("Pending Approval", 0, "Warning"), ("Returned for Revision", 0, "Info"),
	("Rejected", 0, "Danger"), ("Approved", 1, "Success"), ("Cancelled", 2, "Inverse"),
]
ACTIONS = ["Submit for Approval", "Approve", "Reject", "Return for Revision", "Resubmit", "Reopen", "Cancel"]
FX_AED = {"AE": 1.0, "SA": 0.9793, "QA": 1.0089}  # demo group translation rates: AED per unit
HR_APPROVER, HR_APPROVER_SELF = "Mariam Khoury", "Omar Haddad"


def run(steps=None):
	frappe.flags.mute_emails = True
	frappe.flags.mute_messages = True
	all_steps = [
		naming_series, approvers, hr_permissions, workflows, approval_states, approval_reasons, cheques, link_returns, history_stamps, opening_stamps,
		stock_settings, period_closing, accounting_periods, einvoices, remarks, batch_dates, sequence, store, leave_days,
	]
	wanted = set(steps.split(",")) if steps else None
	for step in all_steps:
		if wanted and step.__name__ not in wanted:
			continue
		started = time.time()
		log("step:", step.__name__)
		step()
		frappe.db.commit()
		log(f"   {step.__name__} done in {time.time() - started:.0f}s")
	frappe.clear_cache()
	log("finalize done")


# ---------------------------------------------------------------------------------------------
# numbering


def set_series_options(doctype, options):
	for prop, value in (("options", "\n".join(options)), ("default", options[0])):
		frappe.make_property_setter(
			{"doctype": doctype, "doctype_or_field": "DocField", "fieldname": "naming_series",
			 "property": prop, "value": value, "property_type": "Text"},
			validate_fields_for_doctype=False,
		)


def bump_counter(key, current):
	frappe.db.sql(
		"insert into `tabSeries` (name, current) values (%s, %s) on duplicate key update current = greatest(current, values(current))",
		(key, current),
	)


def naming_series():
	for dt, prefixes in SERIES.items():
		set_series_options(dt, [p + TAIL for p in prefixes])
	for dt, series in MASTER_SERIES.items():
		set_series_options(dt, [series])
	frappe.db.set_single_value("Selling Settings", "cust_master_name", "Naming Series")
	frappe.db.set_single_value("Buying Settings", "supp_master_name", "Naming Series")
	frappe.db.set_single_value("HR Settings", "emp_created_by", "Naming Series")

	# counters: the highest number already used under each prefix
	prefixes = {p for ps in SERIES.values() for p in ps} | {"CUS", "SUP", "EMP"}
	top = defaultdict(int)
	for dt in list(SERIES) + list(MASTER_SERIES):
		for name in frappe.get_all(dt, pluck="name"):
			m = re.match(r"^((\w+)-(?:\w+-)*)(\d+)$", name)
			if m and m.group(2) in prefixes:
				top[m.group(1)] = max(top[m.group(1)], int(m.group(3)))
	for key, n in sorted(top.items()):
		bump_counter(key, n)
	log(f"   {len(top)} series counters set, e.g. SO-AE-26- at {top.get('SO-AE-26-')}")

	# Payroll Entry has no naming series field: one naming rule per company
	for c in COMPANY_IDS:
		rule_name = f"Payroll Entry {c}"
		if frappe.db.exists("Document Naming Rule", {"document_type": "Payroll Entry", "prefix": f"PRUN-{c}-.YY.-"}):
			continue
		used = [int(n.rsplit("-", 1)[1]) for n in frappe.get_all("Payroll Entry", {"company": D.company_name(c)}, pluck="name") if n.startswith(f"PRUN-{c}-")]
		frappe.get_doc({
			"doctype": "Document Naming Rule", "document_type": "Payroll Entry", "priority": 1,
			"prefix": f"PRUN-{c}-.YY.-", "prefix_digits": 5, "counter": max(used or [0]),
			"conditions": [{"field": "company", "condition": "=", "value": D.company_name(c)}],
		}).insert(ignore_permissions=True)
		log(f"   naming rule {rule_name}")


# ---------------------------------------------------------------------------------------------
# approvals


def approvers():
	hr, ceo = user_of(HR_APPROVER), user_of(HR_APPROVER_SELF)
	for role in ("Leave Approver", "Expense Approver"):
		for user in (hr, ceo):
			u = frappe.get_doc("User", user)
			if role not in [r.role for r in u.roles]:
				u.add_roles(role)
	for emp, user_id in frappe.get_all("Employee", fields=["name", "user_id"], as_list=True):
		approver = ceo if user_id == hr else hr
		frappe.db.set_value("Employee", emp, {"leave_approver": approver, "expense_approver": approver}, update_modified=False)
	# a sales manager approves orders above the customer's credit limit
	frappe.db.set_single_value("Accounts Settings", "credit_controller", "Sales Manager")


def workflows():
	for state, _ds, style in STATES:
		ensure("Workflow State", state, {"workflow_state_name": state, "style": style}, set_name=True)
	for action in ACTIONS:
		ensure("Workflow Action Master", action, {"workflow_action_name": action}, set_name=True)

	for dt, (makers, approver) in WORKFLOWS.items():
		name = f"LTF {dt} Approval"
		if frappe.db.exists("Workflow", name):
			continue
		maker = makers[0]
		wf = frappe.new_doc("Workflow")
		wf.update({
			"workflow_name": name, "document_type": dt, "is_active": 1, "override_status": 1,
			"send_email_alert": 0, "workflow_state_field": "workflow_state",
		})
		edit = {"Draft": maker, "Pending Approval": approver, "Returned for Revision": maker, "Rejected": maker,
				"Approved": approver, "Cancelled": approver}
		for state, ds, _style in STATES:
			wf.append("states", {"state": state, "doc_status": str(ds), "allow_edit": edit[state]})

		def t(state, action, nxt, role, condition=None, self_ok=1):
			wf.append("transitions", {"state": state, "action": action, "next_state": nxt, "allowed": role,
									  "allow_self_approval": self_ok, "condition": condition})

		for m in makers:
			if dt == "Purchase Order":
				# below the demo's AED 60,000 threshold an order goes straight through
				for c in COMPANY_IDS:
					limit = round(60000 / FX_AED[c], 2)
					co = D.company_name(c)
					t("Draft", "Approve", "Approved", m, f'doc.company == "{co}" and doc.base_grand_total <= {limit}')
					t("Draft", "Submit for Approval", "Pending Approval", m, f'doc.company == "{co}" and doc.base_grand_total > {limit}')
			elif dt == "Sales Order":
				t("Draft", "Approve", "Approved", m)  # credit limits are enforced by ERPNext on submit
				t("Draft", "Submit for Approval", "Pending Approval", m)
			else:
				t("Draft", "Submit for Approval", "Pending Approval", m)
			t("Returned for Revision", "Resubmit", "Pending Approval", m)
			t("Rejected", "Reopen", "Draft", m)
		if dt not in ("Purchase Order", "Sales Order"):
			t("Draft", "Approve", "Approved", approver)
		t("Pending Approval", "Approve", "Approved", approver, self_ok=0)
		t("Pending Approval", "Reject", "Rejected", approver, self_ok=0)
		t("Pending Approval", "Return for Revision", "Returned for Revision", approver, self_ok=0)
		t("Approved", "Cancel", "Cancelled", approver)
		wf.insert(ignore_permissions=True)
		log(f"   workflow {name}")


def approval_states():
	from frappe.workflow.doctype.workflow_action.workflow_action import process_workflow_actions

	for a in D.state()["approvals"]:
		dt, name = KIND[a["kind"]], a["docNo"]
		if not frappe.db.exists(dt, name):
			log(f"   ! {a['kind']} {name} is not in Frappe")
			continue
		state = STATE[a["status"]]
		if dt in WORKFLOWS:
			frappe.db.set_value(dt, name, "workflow_state", state, update_modified=False)
		elif dt == "Expense Claim":
			frappe.db.set_value(dt, name, "expense_approver", user_of(HR_APPROVER), update_modified=False)
		elif dt == "Leave Application":
			frappe.db.set_value(dt, name, "leave_approver", user_of(HR_APPROVER), update_modified=False)

		for i, h in enumerate(a["history"]):
			act = h["action"]
			content = ("Pending Approval" if act.startswith("Submitted") else "Approved" if act.startswith("Approve")
					   else "Rejected" if act.startswith("Reject") else "Returned for Revision")
			when = f"{h['at']} {10 + i:02d}:00:00"
			add_comment(dt, name, "Workflow", content, h["user"], when)
			if h.get("comment"):  # on submission the comment is the reason the request needs approval
				add_comment(dt, name, "Comment", h["comment"], h["user"], when)
		if dt in WORKFLOWS and state in ("Pending Approval", "Returned for Revision"):
			process_workflow_actions(frappe.get_doc(dt, name), "on_update")
	log(f"   {len(D.state()['approvals'])} approval requests placed")


def hr_permissions():
	"""HRMS 16 gives Employee Advance to employees and expense approvers only, yet the HR and finance teams
	approve, pay and settle advances (the workflow's approver is the HR Manager): give them the document too."""
	from frappe.permissions import add_permission, update_permission_property
	full = ("read", "write", "create", "submit", "cancel", "amend", "report", "export", "print", "email", "share")
	grants = {"HR Manager": full, "HR User": full, "Accounts Manager": full, "Accounts User": ("read", "report", "print")}
	for role, rights in grants.items():
		add_permission("Employee Advance", role, 0)
		for right in rights:
			update_permission_property("Employee Advance", role, 0, right, 1, validate=False)
	frappe.clear_cache(doctype="Employee Advance")
	log("   Employee Advance opened to HR and finance")


def approval_reasons():
	"""Why each request needed approval, as the requester's comment at submission (sites set up before
	approval_states recorded it)."""
	n = 0
	for a in D.state()["approvals"]:
		dt, name, h = KIND[a["kind"]], a["docNo"], a["history"][0]
		if frappe.db.exists(dt, name) and h.get("comment"):
			add_comment(dt, name, "Comment", h["comment"], h["user"], f"{h['at']} 10:00:00")
			n += 1
	log(f"   {n} approval reasons recorded")


def add_comment(dt, name, kind, content, user_name, when):
	if frappe.db.exists("Comment", {"reference_doctype": dt, "reference_name": name, "comment_type": kind, "content": content}):
		return
	email = user_of(user_name)
	c = frappe.get_doc({
		"doctype": "Comment", "comment_type": kind, "reference_doctype": dt, "reference_name": name,
		"content": content, "comment_email": email, "comment_by": user_name,
	}).insert(ignore_permissions=True)
	frappe.db.sql("update `tabComment` set owner=%s, creation=%s, modified=%s where name=%s", (email, when, when, c.name))


# ---------------------------------------------------------------------------------------------
# cheques


def cheques():
	"""Post-dated cheques still in hand become draft receipts dated on the cheque date, named after the
	cheque register entry; the bounced cheque is a receipt that was cancelled when the bank returned it."""
	from erpnext.accounts.doctype.payment_entry.payment_entry import get_payment_entry

	made = 0
	for ch in D.state()["cheques"]:
		if ch["status"] == "Cleared" or frappe.db.exists("Payment Entry", ch["id"]):
			continue
		c = ch["c"]
		inv = ch.get("invoice")
		due = flt(frappe.db.get_value("Sales Invoice", inv, "outstanding_amount")) if inv else 0
		if due > 0:
			pe = get_payment_entry("Sales Invoice", inv, party_amount=ch["amount"])
			for ref in pe.references:  # a cheque larger than what is still due leaves the rest unallocated
				ref.outstanding_amount = due
				ref.allocated_amount = min(due, ch["amount"])
		else:
			pe = frappe.new_doc("Payment Entry")
			pe.update({"payment_type": "Receive", "company": D.company_name(c), "party_type": ch["pt"], "party": ch["party"],
					   "paid_amount": ch["amount"], "received_amount": ch["amount"], "paid_from": D.account("1200", c)})
		pe.update({
			"mode_of_payment": "Cheque", "posting_date": ch["chequeDate"], "paid_to": D.account("1130", c),
			"paid_to_account_currency": D.currency(c), "reference_no": ch["no"], "reference_date": ch["chequeDate"],
			"remarks": f"{'Bounced' if ch['status'] == 'Bounced' else 'Post-dated'} cheque {ch['no']} on {ch['bank']}, "
					   f"received {ch['received']}" + (f" against {inv}" if inv else ""),
		})
		pe.flags.ignore_permissions = True
		pe.insert(set_name=ch["id"])
		if ch["status"] == "Bounced":
			pe.submit()
			pe.cancel()
			add_comment("Payment Entry", pe.name, "Comment",
						f"Cheque {ch['no']} returned unpaid by {ch['bank']} on {ch['chequeDate']}. Receipt reversed.",
						"Faisal Al Qahtani" if c == "SA" else "Rahul Menon", f"{ch['chequeDate']} 12:00:00")
		frappe.db.sql("update `tabPayment Entry` set creation=%s where name=%s", (f"{ch['received']} 11:00:00", pe.name))
		made += 1
	log(f"   {made} cheque receipts")


# ---------------------------------------------------------------------------------------------
# housekeeping


def link_returns():
	"""Credit and debit notes settle the invoice they return, as in the demo: the note's receivable or
	payable line is set against the original invoice (what ERPNext does when "Update Outstanding for
	Self" is off), so the original's outstanding drops and the note carries none of its own."""
	from erpnext.accounts.utils import update_voucher_outstanding

	moved = 0
	for dt, account_field, party_type, party_field in (
		("Sales Invoice", "debit_to", "Customer", "customer"), ("Purchase Invoice", "credit_to", "Supplier", "supplier")):
		notes = frappe.db.sql(
			f"""select r.name, r.return_against, r.{account_field} account, r.{party_field} party, r.outstanding_amount ret_out,
			o.outstanding_amount orig_out from `tab{dt}` r join `tab{dt}` o on o.name = r.return_against
			where r.is_return = 1 and r.docstatus = 1 and r.update_outstanding_for_self = 1""", as_dict=True)
		for n in notes:
			if dt == "Sales Invoice" and not (n.ret_out < 0 and n.orig_out + n.ret_out >= -0.01):
				continue
			if dt == "Purchase Invoice" and not (n.ret_out < 0 and n.orig_out + n.ret_out >= -0.01):
				continue
			frappe.db.sql("update `tabGL Entry` set against_voucher=%s where voucher_no=%s and account=%s and against_voucher=%s and is_cancelled=0",
						  (n.return_against, n.name, n.account, n.name))
			frappe.db.sql("update `tabPayment Ledger Entry` set against_voucher_no=%s where voucher_no=%s and against_voucher_no=%s and delinked=0",
						  (n.return_against, n.name, n.name))
			frappe.db.set_value(dt, n.name, "update_outstanding_for_self", 0, update_modified=False)
			for name in (n.return_against, n.name):
				update_voucher_outstanding(dt, name, n.account, party_type, n.party)
				doc = frappe.get_doc(dt, name)
				doc.set_status(update=True)
			moved += 1
	log(f"   {moved} returns set against their invoices")


def history_stamps():
	"""Records made while loading the history get the date of the business they record as their
	creation date, so lists sorted by "created" read like the demo's history."""
	fields = {
		"Journal Entry": "posting_date", "Payment Entry": "posting_date", "Salary Slip": "posting_date",
		"Payroll Entry": "posting_date", "Additional Salary": "payroll_date", "Expense Claim": "posting_date",
		"Employee Advance": "posting_date", "Leave Application": "posting_date", "Attendance": "attendance_date",
		"Leave Allocation": "from_date", "Salary Structure Assignment": "from_date",
		"Holiday List Assignment": "from_date", "Stock Closing Entry": "to_date", "Delivery Note": "posting_date",
	}
	for dt, field in fields.items():
		frappe.db.sql(
			f"""update `tab{dt}` set creation = timestamp({field}, '18:00:00'), modified = timestamp({field}, '18:00:00')
			where creation > %s and {field} <= %s""",
			("2026-12-15", D.state()["today"]),
		)


def opening_stamps():
	for c in COMPANY_IDS:
		for dt, name in (("Journal Entry", f"JV-{c}-OPEN-2025"), ("Stock Reconciliation", f"SREC-{c}-OPEN-2025")):
			frappe.db.sql(f"update `tab{dt}` set creation='2025-01-01 08:00:00', modified='2025-01-01 08:00:00' where name=%s", name)


def stock_settings():
	negative = frappe.db.sql("select item_code, warehouse, actual_qty from `tabBin` where actual_qty < 0")
	if negative:
		log(f"   ! {len(negative)} bins below zero, negative stock left allowed: {negative[:5]}")
		return
	set_single("Stock Settings", allow_negative_stock=0)


# ---------------------------------------------------------------------------------------------
# period close


def wait_for(doctype, name, field, done, timeout=1800):
	started = time.time()
	while time.time() - started < timeout:
		frappe.db.commit()  # see what the workers wrote
		value = frappe.db.get_value(doctype, name, field)
		if value in done:
			return value
		time.sleep(5)
	return frappe.db.get_value(doctype, name, field)


def period_closing():
	"""FY2025 closed into 3200 Retained Earnings, as the demo's PCV-<c>-2025 vouchers do."""
	fy = frappe.db.get_value("Fiscal Year", {"year_start_date": "2025-01-01"}, "name")
	for c in COMPANY_IDS:
		co = D.company_name(c)
		name = f"PCV-{c}-2025"
		if frappe.db.get_value("Period Closing Voucher", name, "docstatus") == 1:
			continue

		sce = frappe.db.get_value("Stock Closing Entry", {"company": co, "to_date": "2025-12-31", "docstatus": 1}, "name")
		if not sce:
			doc = frappe.get_doc({"doctype": "Stock Closing Entry", "company": co, "from_date": "2025-01-01", "to_date": "2025-12-31"})
			doc.insert(ignore_permissions=True)
			doc.submit()
			sce = doc.name
			frappe.db.commit()
		status = wait_for("Stock Closing Entry", sce, "status", ("Completed", "Failed"))
		log(f"   {c} stock closing {sce}: {status}")
		if status != "Completed":
			continue

		pcv = frappe.get_doc("Period Closing Voucher", name) if frappe.db.exists("Period Closing Voucher", name) else frappe.new_doc("Period Closing Voucher")
		pcv.update({
			"transaction_date": "2025-12-31", "posting_date": "2025-12-31", "fiscal_year": fy, "company": co,
			"period_start_date": "2025-01-01", "period_end_date": "2025-12-31",
			"closing_account_head": D.account("3200", c), "remarks": f"Year-end close FY2025 · {co}",
		})
		diff = pcv.get_stock_value_difference()
		if diff.get("difference"):
			log(f"   {c} stock value difference {diff}")
			if diff.get("within_tolerance"):
				pcv.stock_value_difference = diff["difference"]
		pcv.flags.ignore_permissions = True
		if pcv.is_new():
			pcv.insert(set_name=name)
		else:
			pcv.save()
		pcv.submit()
		frappe.db.sql("update `tabPeriod Closing Voucher` set owner=%s, creation='2026-01-15 10:00:00' where name=%s",
					  (user_of("Priya Nair"), name))
		frappe.db.commit()
		status = wait_for("Period Closing Voucher", name, "gle_processing_status", ("Completed", "Failed"))
		log(f"   {name}: {status}")


def einvoices():
	"""The e-invoicing trail of every invoice (UAE PINT AE via the ASP, ZATCA clearance or reporting), for sites
	whose invoices were loaded before the e-invoicing fields existed."""
	from lifetime_fitness.setup.masters import custom_fields

	custom_fields()
	frappe.db.commit()
	n = 0
	for x in D.state()["docs"]:
		e = x.get("einv")
		if not e or x["type"] != "Sales Invoice":
			continue
		frappe.db.sql(
			"""update `tabSales Invoice` set ltf_einv_status=%s, ltf_einv_kind=%s, ltf_einv_id=%s, ltf_einv_steps=%s
			where name=%s and ifnull(ltf_einv_status, '') = ''""",
			(e.get("status"), e.get("kind"), e.get("id"), "\n".join(e.get("steps") or []), x["no"]),
		)
		n += 1
	log(f"   {n} e-invoice trails recorded")


def remarks():
	"""The demo's remarks on documents whose remarks were not kept when they were loaded: payments (ERPNext writes
	its own unless told not to), cash transfers, quotations, sales and purchase orders, stock counts."""
	from lifetime_fitness.setup.masters import custom_fields

	custom_fields()
	frappe.db.commit()
	n = 0
	for x in D.state()["docs"]:
		rem = x.get("remarks")
		t = x["type"]
		if t == "Payment Entry" and rem:
			frappe.db.sql("update `tabPayment Entry` set remarks=%s, custom_remarks=1 where name=%s", (rem, x["no"]))
		elif t == "Cash Transfer":
			frappe.db.sql("update `tabPayment Entry` set remarks=%s, custom_remarks=1 where name=%s",
						  (f"{x.get('title')}. {rem or ''}".strip(), x["no"]))
		elif t in ("Quotation", "Sales Order", "Stock Reconciliation", "Landed Cost Voucher") and rem:
			frappe.db.sql(f"update `tab{t}` set ltf_remarks=%s where name=%s", (rem, x["no"]))
		elif t == "Purchase Order" and rem:
			frappe.db.sql("update `tabPurchase Order` set remarks=%s where name=%s", (rem, x["no"]))
		else:
			continue
		n += 1
	log(f"   {n} remarks restored")


def batch_dates():
	"""The demo's manufacturing and expiry dates on every batch (the import dated them on receipt)."""
	n = 0
	for b in D.state()["bins"]:
		for x in b["batches"]:
			if x.get("mfg") or x.get("exp"):
				n += frappe.db.sql("update `tabBatch` set manufacturing_date=%s, expiry_date=%s where name=%s and (ifnull(manufacturing_date, '') != %s or ifnull(expiry_date, '') != %s)",
								   (x.get("mfg") or None, x.get("exp") or None, x["b"], x.get("mfg") or "", x.get("exp") or "")) or 0
	log("   batch dates set")


def accounting_periods():
	"""The demo's closed months: no posting, amending or cancelling in them."""
	made = 0
	for key, info in sorted(D.state()["closedPeriods"].items()):
		c, ym = key.split("|")
		period_name = f"{c} {ym}"
		if frappe.db.exists("Accounting Period", period_name):
			continue
		start = getdate(f"{ym}-01")
		doc = frappe.get_doc({
			"doctype": "Accounting Period", "period_name": period_name, "company": D.company_name(c),
			"start_date": start, "end_date": get_last_day(start),
			# filled here: ERPNext's own bootstrap reads its dicts as objects when the table starts empty
			"closed_documents": [{"document_type": dt, "closed": 1} for dt in frappe.get_hooks("period_closing_doctypes")],
		})
		doc.insert(ignore_permissions=True)
		frappe.db.sql("update `tabAccounting Period` set owner=%s, creation=%s, modified=%s where name=%s",
					  (user_of(info["by"]), f"{info['on']} 17:00:00", f"{info['on']} 17:00:00", doc.name))
		made += 1
	log(f"   {made} accounting periods closed")


# ---------------------------------------------------------------------------------------------
# the demo's order


class Clock:
	"""Creation times that keep a sequence's order: each on its date (08:00) unless the one before is later."""

	def __init__(self):
		from datetime import datetime, timedelta

		self.dt, self.step, self.last = datetime, timedelta(milliseconds=1), None

	def __call__(self, d):
		t = self.dt.fromisoformat(f"{d} 08:00:00")
		if self.last and t <= self.last:
			t = self.last + self.step
		self.last = t
		return t


def set_creation(table, pairs, also_modified=False):
	"""Bulk update of `creation` from (name, datetime) pairs, a thousand rows a statement."""
	pairs = list(dict(pairs).items())
	extra = ", x.modified = greatest(x.modified, s.t)" if also_modified else ""
	for i in range(0, len(pairs), 1000):
		chunk = pairs[i:i + 1000]
		rows = " union all ".join(["select %s as name, %s as t"] * len(chunk))
		frappe.db.sql(f"update `{table}` x join ({rows}) s on s.name = x.name set x.creation = s.t{extra}",
					  [v for pair in chunk for v in pair])
	return len(pairs)


def sequence():
	"""The demo made its documents, postings and stock moves one after another, not in date order (a document can
	be dated back, a journal is posted when it is approved). Lists, ledgers and the e-invoice chain read in that
	order, so `creation` carries it: of each document, of each general ledger row and of each stock ledger row."""
	from lifetime_fitness.ltf_state.common import acct, clear, wh
	from lifetime_fitness.ltf_state.ledgers import Labels

	clear()
	s = D.state()
	labels = Labels()

	# documents: every ERPNext document under a demo number (a credit note's goods side, DNR-, with it)
	where = defaultdict(list)
	for dt in SERIES:
		for name in frappe.get_all(dt, pluck="name"):
			where[name].append(dt)
	clock, per_table = Clock(), defaultdict(list)
	for x in s["docs"]:
		t = clock(x["d"])
		for no in (x["no"], "DNR-" + x["no"].split("-", 1)[1]) if x.get("isReturn") else (x["no"],):
			for dt in where.get(no, []):
				per_table[dt].append((no, t))
	for dt, pairs in per_table.items():
		set_creation(f"tab{dt}", pairs, also_modified=True)
	log(f"   {len(s['docs'])} documents in the demo's order")

	# general ledger: each row at the place of its voucher, account and party in the demo's ledger
	clock, first, first_vn = Clock(), {}, {}
	for g in s["gl"]:
		t = clock(g["d"])
		first.setdefault((g["vt"], g["vn"], g["a"], g.get("party")), t)
		first_vn.setdefault((g["vt"], g["vn"]), t)
	pairs, lcv = [], {}
	for g in frappe.db.sql("""select name, voucher_type, voucher_no, account, party_type, party from `tabGL Entry`
		where is_cancelled = 0""", as_dict=True):
		vt, vn, _k = labels(g.voucher_type, g.voucher_no)
		party = g.party if g.party_type in ("Customer", "Supplier") else None
		t = first.get((vt, vn, acct(g.account), party)) or first_vn.get((vt, vn))
		if t:
			pairs.append((g.name, t))
	for (vt, vn), t in first_vn.items():
		if vt == "Landed Cost Voucher":
			lcv[vn] = t
	log(f"   {set_creation('tabGL Entry', pairs)} ledger rows in the demo's order")
	# a landed cost voucher's own rows are made from its items (ledgers.move_landed_costs): their creation places them
	n = 0
	for name, t in lcv.items():
		n += frappe.db.sql("update `tabLanded Cost Item` set creation=%s where parent=%s", (t, name)) or 0

	# stock ledger: each row at the place of its voucher, item and warehouse in the demo's stock ledger
	clock, first, first_vn = Clock(), {}, {}
	for e in s["sle"]:
		t = clock(e["d"])
		first.setdefault((e["vt"], e["vn"], e["item"], e["wh"]), t)
		first_vn.setdefault((e["vt"], e["vn"]), t)
	pairs = []
	for e in frappe.db.sql("""select name, voucher_type, voucher_no, item_code, warehouse from `tabStock Ledger Entry`
		where is_cancelled = 0""", as_dict=True):
		vt, vn, _k = labels(e.voucher_type, e.voucher_no)
		t = first.get((vt, vn, e.item_code, wh(e.warehouse))) or first_vn.get((vt, vn))
		if t:
			pairs.append((e.name, t))
	log(f"   {set_creation('tabStock Ledger Entry', pairs)} stock ledger rows in the demo's order")
	landed_stock_order(s)


def landed_stock_order(s=None):
	"""A landed cost voucher has no stock ledger rows in ERPNext (ledgers.landed_cost_rows makes them): its items'
	`modified` keeps the place of its rows in the demo's stock ledger, on the stock ledger's clock."""
	s = s or D.state()
	clock, at = Clock(), {}
	for e in s["sle"]:
		t = clock(e["d"])
		if e["vt"] == "Landed Cost Voucher":
			at.setdefault((e["vn"], e["item"]), t)
	for (vn, item), t in at.items():
		frappe.db.sql("update `tabLanded Cost Item` set modified=%s where parent=%s and item_code=%s", (t, vn, item))
	log(f"   {len(at)} landed cost rows placed in the stock ledger")


def store():
	"""The screens' own registers and settings (approval requests, cheque register, notifications, audit trail,
	print formats...) into LTF Store, from the demo. What is already stored is kept."""
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import put
	from lifetime_fitness.ltf_state.misc import DEFAULTS, STORE_KEYS

	s = D.state()
	n = 0
	for key in STORE_KEYS:
		if frappe.db.exists("LTF Store", key):
			continue
		value = s.get(key, DEFAULTS.get(key))
		if value is None:
			continue
		put(key, value)
		n += 1
	log(f"   {n} registers stored")


def leave_days():
	"""Leave counts working days only, as in the demo: ERPNext's own Sick Leave type came with holidays included
	(setup.hr ensures but does not overwrite), so sick leave over a weekend counted the weekend."""
	from hrms.hr.doctype.leave_application.leave_application import get_number_of_leave_days

	for lt in frappe.get_all("Leave Type", filters={"include_holiday": 1}, pluck="name"):
		frappe.db.set_value("Leave Type", lt, "include_holiday", 0)
		for la in frappe.get_all("Leave Application", filters={"leave_type": lt, "docstatus": ["<", 2]},
								 fields=["name", "employee", "from_date", "to_date", "half_day", "half_day_date", "total_leave_days"]):
			days = get_number_of_leave_days(la.employee, lt, la.from_date, la.to_date, la.half_day, la.half_day_date)
			if flt(days) == flt(la.total_leave_days):
				continue
			frappe.db.set_value("Leave Application", la.name, "total_leave_days", days, update_modified=False)
			frappe.db.sql("""update `tabLeave Ledger Entry` set leaves = %s
				where transaction_type = 'Leave Application' and transaction_name = %s and leaves < 0""", (-flt(days), la.name))
			log(f"   {la.name}: {la.total_leave_days} -> {days} days")
