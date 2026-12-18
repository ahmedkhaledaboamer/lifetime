"""Server side of the Lifetime Fitness desk shell (sidebar and top bar, see public/js/ltf_desk.js):
the signed-in user and their companies, global search, the notification bell, and the approvals
waiting in the workflow, as the Lifetime Fitness ERP demo shows them.
"""

import re

import frappe
from frappe import _
from frappe.utils import cint, date_diff, flt, getdate, nowdate, strip_html

CO_ORDER = {"AE": 0, "SA": 1, "QA": 2}
CO_COLORS = {"AE": "#2952e3", "SA": "#0ea5a4", "QA": "#d97706"}
FX_TO_AED = {"AED": 1.0, "SAR": 0.9793, "QAR": 1.0089}

# documents that go through approval, as the demo names them
APPROVAL_KINDS = {
	"Sales Order": "Sales Order",
	"Purchase Order": "Purchase Order",
	"Journal Entry": "Journal Entry",
	"Payment Request": "Payment Request",
	"Stock Reconciliation": "Stock Adjustment",
	"Employee Advance": "Cash Advance / Loan",
	"Expense Claim": "Expense Claim",
	"Leave Application": "Leave Request",
}
WORKFLOW_DOCTYPES = ("Sales Order", "Purchase Order", "Journal Entry", "Payment Request", "Stock Reconciliation", "Employee Advance")
PO_LIMIT_AED = 60000


def companies():
	"""Companies the user may see, in the demo's order (UAE, KSA, Qatar)."""
	rows = frappe.get_list("Company", fields=["name", "abbr", "default_currency", "ltf_short_name"], order_by="creation asc")
	rows.sort(key=lambda r: CO_ORDER.get(r.abbr, 9))
	return [{"name": r.name, "abbr": r.abbr, "currency": r.default_currency, "short": r.ltf_short_name or r.name,
			 "color": CO_COLORS.get(r.abbr, "#78716c")} for r in rows]


def role_label(user=None):
	user = user or frappe.session.user
	if user == "Administrator":
		return "Super Admin"
	return frappe.db.get_value("User", user, "role_profile_name") or ""


def access():
	"""Which parts of the ERP the user works in, as the demo's module permissions."""
	r = set(frappe.get_roles())
	admin = "System Manager" in r or frappe.session.user == "Administrator"
	return {
		"fin": admin or bool(r & {"Accounts User", "Accounts Manager"}),
		"sal": admin or bool(r & {"Sales User", "Sales Manager"}),
		"stk": admin or bool(r & {"Stock User", "Stock Manager"}),
		"pur": admin or bool(r & {"Purchase User", "Purchase Manager"}),
		"hr": admin or bool(r & {"HR User", "HR Manager"}),
		"admin": admin,
	}


@frappe.whitelist()
def info():
	"""What the top bar shows: the user, their role and the companies they can switch between."""
	u = frappe.db.get_value("User", frappe.session.user, ["full_name", "email"], as_dict=True) or {}
	name = u.get("full_name") or frappe.session.user
	return {
		"user": frappe.session.user,
		"name": name,
		"email": u.get("email") or frappe.session.user,
		"initials": "".join(w[0] for w in name.split()[:2]).upper(),
		"role": role_label(),
		"companies": companies(),
		"access": access(),
		"today": nowdate(),
		"years": frappe.get_all("Fiscal Year", {"disabled": 0}, pluck="name", order_by="year_start_date desc"),
	}


# ---------------------------------------------------------------------------------------------
# approvals


def _approvers():
	"""Roles allowed to act on a document waiting in each approval workflow."""
	out = {}
	for w in frappe.get_all("Workflow", {"is_active": 1}, ["name", "document_type"]):
		roles = frappe.get_all("Workflow Transition", {"parent": w.name, "state": "Pending Approval"}, pluck="allowed")
		out[w.document_type] = set(roles)
	return out


def _summary(dt, d):
	"""The demo's one-line description of a request: kind, number and who or what it is for."""
	if dt == "Sales Order":
		party = d.customer_name
	elif dt == "Purchase Order":
		party = d.supplier_name
	elif dt == "Journal Entry":
		party = d.title
	elif dt == "Payment Request":
		party = d.get("party_name") or (frappe.db.get_value(d.party_type, d.party, "supplier_name" if d.party_type == "Supplier" else "customer_name") if d.party_type and d.party else "")
	elif dt == "Stock Reconciliation":
		wh = frappe.db.get_value("Stock Reconciliation Item", {"parent": d.name}, "warehouse", order_by="idx asc") or ""
		party = re.sub(r"\s-\s[A-Z]{2}$", "", wh)
	elif dt == "Employee Advance":
		party = f"{d.employee_name} · {(d.purpose or '').split(':')[0]}"
	elif dt == "Expense Claim":
		kind = frappe.db.get_value("Expense Claim Detail", {"parent": d.name}, "expense_type", order_by="idx asc") or ""
		party = f"{d.employee_name} · {kind}"
	elif dt == "Leave Application":
		lt = d.leave_type or ""
		party = f"{d.employee_name} · {lt[:1]}{lt[1:].lower()} {d.from_date} to {d.to_date}"
	else:
		party = ""
	return f"{APPROVAL_KINDS[dt]} {d.name}" + (f" · {party}" if party else "")


def _default_reason(dt, d, currency):
	if dt == "Purchase Order":
		limit = PO_LIMIT_AED / FX_TO_AED.get(currency, 1)
		return _("Order value above the {0} {1} approval threshold.").format(currency, frappe.utils.fmt_money(limit, 0))
	if dt == "Sales Order":
		return _("Credit limit exceeded.")
	if dt == "Journal Entry":
		return _("Manual journal entries require Finance Manager approval.")
	if dt == "Payment Request":
		return _("Supplier payments are released after Finance approval.")
	if dt == "Stock Reconciliation":
		return _("Physical count differs from system stock.")
	if dt == "Employee Advance":
		return d.purpose or ""
	if dt == "Expense Claim":
		return d.remark or ""
	if dt == "Leave Application":
		return _("{0} working day(s) of {1}.").format(cint(d.total_leave_days), (d.leave_type or "").lower())
	return ""


@frappe.whitelist()
def pending_approvals(company_list=None):
	"""Requests waiting for approval in the given companies, newest request first. Each says whether the
	signed-in user is one of the people who can decide it ("Your action")."""
	cos = frappe.parse_json(company_list) if isinstance(company_list, str) else company_list
	cos = cos or [c["name"] for c in companies()]
	roles = set(frappe.get_roles())
	admin = frappe.session.user == "Administrator" or "System Manager" in roles
	approvers = _approvers()
	cur_of = {c["name"]: c["currency"] for c in companies()}
	abbr_of = {c["name"]: c["abbr"] for c in companies()}
	out = []
	for dt, kind in APPROVAL_KINDS.items():
		if not frappe.has_permission(dt, "read"):
			continue
		filters = {"docstatus": 0, "company": ["in", cos]}
		if dt in WORKFLOW_DOCTYPES:
			filters["workflow_state"] = "Pending Approval"
		elif dt == "Leave Application":
			filters["status"] = "Open"
		elif dt == "Expense Claim":
			filters["approval_status"] = "Draft"
		meta = frappe.get_meta(dt)
		fields = ["name", "company", "owner", "modified"] + [f for f in (
			"customer_name", "supplier_name", "title", "party_type", "party", "employee_name", "purpose",
			"remark", "leave_type", "from_date", "to_date", "total_leave_days", "leave_approver", "expense_approver",
			"currency", "grand_total", "total_debit", "advance_amount", "total_claimed_amount",
		) if meta.has_field(f)]
		for d in frappe.get_list(dt, filters, fields, limit=50):
			currency = d.get("currency") or cur_of.get(d.company)
			amount = flt(d.get("grand_total") or d.get("total_debit") or d.get("advance_amount") or d.get("total_claimed_amount"))
			if dt == "Leave Application":
				amount, currency = flt(d.total_leave_days), "days"
			if dt == "Stock Reconciliation":
				amount = abs(flt(frappe.db.get_value(dt, d.name, "difference_amount")))
			sent = frappe.db.get_value("Comment", {"reference_doctype": dt, "reference_name": d.name, "comment_type": "Workflow",
												   "content": "Pending Approval"}, "creation", order_by="creation asc")
			reason = frappe.db.get_value("Comment", {"reference_doctype": dt, "reference_name": d.name, "comment_type": "Comment"},
										 "content", order_by="creation asc")
			if dt == "Leave Application":
				mine = admin or d.leave_approver == frappe.session.user or "HR Manager" in roles
			elif dt == "Expense Claim":
				mine = admin or d.expense_approver == frappe.session.user or "HR Manager" in roles
			else:
				mine = admin or bool(approvers.get(dt, set()) & roles)
			out.append({
				"doctype": dt, "name": d.name, "kind": kind, "company": d.company, "abbr": abbr_of.get(d.company),
				"summary": _summary(dt, d), "reason": strip_html(reason) if reason else _default_reason(dt, d, currency),
				"amount": amount, "currency": currency, "mine": mine, "sent": str(sent or d.modified),
			})
	out.sort(key=lambda x: x["sent"], reverse=True)
	return out


def low_stock(cos):
	"""Items below their reorder level in each company's warehouses, company by company (UAE, KSA, Qatar),
	then in item master order, as the demo lists them."""
	rows = frappe.db.sql(
		"""select w.company, ir.parent item_code, i.item_name, ir.warehouse, ir.warehouse_reorder_level lvl,
			coalesce(b.actual_qty, 0) qty, i.creation
		from `tabItem Reorder` ir join `tabItem` i on i.name = ir.parent
		join `tabWarehouse` w on w.name = ir.warehouse
		left join `tabBin` b on b.item_code = ir.parent and b.warehouse = ir.warehouse
		where w.company in %(cos)s and i.disabled = 0 and coalesce(b.actual_qty, 0) < ir.warehouse_reorder_level""",
		{"cos": cos},
		as_dict=True,
	)
	abbr = {c["name"]: c["abbr"] for c in companies()}
	rows.sort(key=lambda r: (CO_ORDER.get(abbr.get(r.company), 9), r.creation, r.item_code))
	for r in rows:
		r.abbr, r.qty, r.lvl = abbr.get(r.company), flt(r.qty), flt(r.lvl)
		r.pop("creation", None)
	return rows


# ---------------------------------------------------------------------------------------------
# global search


@frappe.whitelist()
def search(q):
	"""Customers, suppliers, items, accounts and documents matching the text, as the demo's search box."""
	q = (q or "").strip()
	if len(q) < 2:
		return []
	like = f"%{q}%"
	short_by_cur = {c["currency"]: c["short"] for c in companies()}  # each customer trades with one company, in its currency
	out = []
	if frappe.has_permission("Customer", "read"):
		rows = frappe.get_list("Customer", or_filters={"customer_name": ["like", like], "name": ["like", like]},
							   fields=["name", "customer_name", "default_currency"], limit=5, order_by="customer_name asc")
		for r in rows:
			co = short_by_cur.get(r.default_currency)
			out.append({"icon": "building", "label": r.customer_name, "sub": "Customer · " + r.name + (f" · {co}" if co else ""),
						"route": ["Form", "Customer", r.name]})
	if frappe.has_permission("Supplier", "read"):
		for r in frappe.get_list("Supplier", or_filters={"supplier_name": ["like", like], "name": ["like", like]},
								 fields=["name", "supplier_name"], limit=4, order_by="supplier_name asc"):
			out.append({"icon": "truck", "label": r.supplier_name, "sub": f"Supplier · {r.name}", "route": ["Form", "Supplier", r.name]})
	if frappe.has_permission("Item", "read"):
		codes = frappe.get_all("Item Barcode", {"barcode": ["like", like]}, pluck="parent", limit=5)
		or_f = {"item_name": ["like", like], "item_code": ["like", like]}
		if codes:
			or_f["name"] = ["in", codes]
		for r in frappe.get_list("Item", or_filters=or_f, fields=["name", "item_name", "item_group"], limit=5, order_by="item_name asc"):
			out.append({"icon": "package", "label": r.item_name, "sub": f"Item · {r.name} · {r.item_group}", "route": ["Form", "Item", r.name]})
	if frappe.has_permission("Account", "read"):
		seen = set()
		rows = frappe.get_list("Account", filters={"is_group": 0},
							   or_filters={"account_name": ["like", like], "account_number": ["like", f"{q}%"]},
							   fields=["name", "account_number", "account_name", "company"], limit=12, order_by="account_number asc")
		for r in rows:
			if r.account_number in seen or len(seen) >= 3:
				continue
			seen.add(r.account_number)
			out.append({"icon": "book-open", "label": f"{r.account_number} · {r.account_name}", "sub": "Account · General ledger",
						"route": ["query-report", "General Ledger"], "options": {"company": r.company, "account": [r.name]}})
	n = 0
	for dt, date in (("Sales Invoice", "posting_date"), ("Sales Order", "transaction_date"), ("Quotation", "transaction_date"),
					 ("Delivery Note", "posting_date"), ("Purchase Order", "transaction_date"), ("Purchase Receipt", "posting_date"),
					 ("Purchase Invoice", "posting_date"), ("Payment Entry", "posting_date"), ("Journal Entry", "posting_date"),
					 ("Material Request", "transaction_date"), ("Stock Entry", "posting_date"), ("Payment Request", "transaction_date")):
		if n >= 8 or not frappe.has_permission(dt, "read"):
			continue
		meta = frappe.get_meta(dt)
		fields = ["name", f"{date} as d", "docstatus"] + (["status"] if meta.has_field("status") else [])
		for r in frappe.get_list(dt, {"name": ["like", f"%{q.upper()}%"]}, fields, limit=8 - n, order_by="creation desc"):
			n += 1
			status = r.get("status") or ("Draft" if r.docstatus == 0 else "Cancelled" if r.docstatus == 2 else "Submitted")
			out.append({"icon": "file-text", "label": r.name, "sub": f"{dt} · {fmt_date(r.d)} · {status}", "route": ["Form", dt, r.name]})
	return out[:14]


MON = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def fmt_date(d):
	if not d:
		return ""
	d = getdate(d)
	return f"{d.day:02d} {MON[d.month - 1]} {d.year}"


# ---------------------------------------------------------------------------------------------
# notifications


@frappe.whitelist()
def notifications(scope="ALL"):
	"""The bell's alerts: approvals waiting for the user, overdue customers, low stock, expired batches,
	post-dated cheques due, then the user's own notifications. Each alert goes only to the roles that act on it."""
	cos_all = companies()
	cos = [c["name"] for c in cos_all] if scope in (None, "", "ALL") else [scope]
	if not set(cos) <= {c["name"] for c in cos_all}:
		frappe.throw(_("You do not have access to {0}").format(scope), frappe.PermissionError)
	a = access()
	today = getdate(nowdate())
	out = []

	mine = [x for x in pending_approvals([c["name"] for c in cos_all]) if x["mine"]]
	if mine:
		out.append({"id": "apr-" + ",".join(x["name"] for x in mine), "tone": "warning",
					"title": _("{0} approval{1} waiting for you").format(len(mine), "s" if len(mine) > 1 else ""),
					"body": " · ".join(x["summary"] for x in mine[:2]), "route": ["List", "Workflow Action"], "options": {"status": "Open"}})

	if a["fin"] or a["sal"]:
		rows = frappe.db.sql(
			"""select count(distinct customer) from `tabSales Invoice`
			where docstatus = 1 and is_return = 0 and outstanding_amount > 0.01 and company in %(cos)s
			and datediff(%(today)s, coalesce(due_date, posting_date)) > 30""",
			{"cos": cos, "today": today},
		)
		ov = cint(rows[0][0]) if rows else 0
		if ov:
			out.append({"id": f"ov-{ov}", "tone": "danger", "title": _("{0} customers with invoices over 30 days overdue").format(ov),
						"body": _("Review receivable ageing and follow up on collections."),
						"route": ["query-report", "Accounts Receivable"] if a["fin"] else ["List", "Sales Invoice"]})

	if a["fin"] or a["stk"] or a["pur"]:
		low = low_stock(cos)
		if low:
			out.append({"id": f"ls-{len(low)}", "tone": "warning", "title": _("{0} items below reorder level").format(len(low)),
						"body": ", ".join(r.item_name for r in low[:3]), "route": ["query-report", "Itemwise Recommended Reorder Level"]})

	if a["fin"] or a["stk"]:
		exp = frappe.db.sql(
			"""select count(*) from `tabBatch` b join `tabItem` i on i.name = b.item
			where b.expiry_date < %(today)s and b.batch_qty > 0""",
			{"today": today},
		)
		n = cint(exp[0][0]) if exp else 0
		if n:
			out.append({"id": f"ex-{n}", "tone": "danger", "title": _("{0} expired batches still in stock").format(n),
						"body": _("Issue them out as expired stock."), "route": ["List", "Stock Entry"], "options": {"purpose": "Material Issue"}})

	if a["fin"]:
		pdc = frappe.db.count("Payment Entry", {"docstatus": 0, "mode_of_payment": "Cheque", "company": ["in", cos], "reference_date": ["<=", today]})
		if pdc:
			out.append({"id": f"pdc-{pdc}", "tone": "info", "title": _("{0} post-dated cheques due for deposit").format(pdc),
						"body": _("Deposit them today to avoid delays."), "route": ["List", "Payment Entry"],
						"options": {"mode_of_payment": "Cheque", "docstatus": 0}})

	for n in frappe.get_all("Notification Log", {"for_user": frappe.session.user}, ["name", "subject", "email_content", "document_type", "document_name", "type"],
							order_by="creation desc", limit=8):
		out.append({"id": f"n-{n.name}", "tone": "danger" if n.type == "Alert" else "info", "title": strip_html(n.subject or ""),
					"body": strip_html(n.email_content or "")[:140],
					"route": ["Form", n.document_type, n.document_name] if n.document_type and n.document_name else ["List", "Notification Log"]})
	return out


# ---------------------------------------------------------------------------------------------
# guided tours


@frappe.whitelist()
def demo_counts():
	"""What the guided tours' note says about the data in this demo."""
	a = access()
	cos = [c["name"] for c in companies()]
	docs = 0
	for dt in ("Quotation", "Sales Order", "Delivery Note", "Sales Invoice", "Material Request", "Request for Quotation",
			   "Supplier Quotation", "Purchase Order", "Purchase Receipt", "Purchase Invoice", "Landed Cost Voucher",
			   "Payment Entry", "Journal Entry", "Payment Request", "Stock Entry", "Stock Reconciliation"):
		if frappe.has_permission(dt, "read"):
			docs += frappe.db.count(dt, {"company": ["in", cos]})
	first = frappe.db.sql("select min(posting_date) from `tabGL Entry` where is_cancelled = 0 and company in %(cos)s", {"cos": cos})
	return {
		"companies": len(cos),
		"customers": frappe.db.count("Customer", {"disabled": 0}),
		"suppliers": frappe.db.count("Supplier", {"disabled": 0}),
		"items": frappe.db.count("Item", {"disabled": 0, "is_stock_item": 1}),
		"documents": docs,
		"postings": frappe.db.count("GL Entry", {"is_cancelled": 0, "company": ["in", cos]}) if a["fin"] else None,
		"from": str(first[0][0]) if first and first[0][0] else None,
		"today": nowdate(),
		"access": a,
		"can_approve_so": a["admin"] or bool(set(frappe.get_roles()) & _approvers().get("Sales Order", set())),
	}
