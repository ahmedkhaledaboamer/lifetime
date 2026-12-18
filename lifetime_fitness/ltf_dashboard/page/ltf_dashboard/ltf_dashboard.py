"""Lifetime Fitness dashboard: the figures of the Lifetime Fitness ERP dashboard, read from ERPNext's
general ledger, payment ledger and stock ledger.

Scope is one company or all the companies the user may see. "All companies" is consolidated in AED at
the group's fixed translation rates, and inter-company sales, cost of sales and balances are eliminated.
"""

from collections import defaultdict

import frappe
from frappe import _
from frappe.utils import add_days, add_months, cint, date_diff, flt, getdate, nowdate

from lifetime_fitness import shell

FX_TO_AED = {"AED": 1.0, "SAR": 0.9793, "QAR": 1.0089}
CASH = ("1110", "1120", "1130")
CO_COLORS = {"AE": "#2952e3", "SA": "#0ea5a4", "QA": "#d97706"}
OPEX_NAMES = {
	"6100": "Salaries", "6110": "Social insurance", "6120": "End of service", "6200": "Rent", "6300": "Utilities", "6400": "Marketing", "6500": "Logistics",
	"6600": "Depreciation", "6700": "Bank charges", "6800": "G&A", "6900": "FX gain/loss",
}
PERIODS = ("today", "week", "month", "quarter", "year", "custom")


# ---------------------------------------------------------------------------------------------
# period and scope


def period_range(period, anchor, from_date=None, to_date=None):
	"""The period that ends on `anchor`, and the period it is compared with (as the demo does)."""
	a = getdate(anchor)
	start, end = a, a
	if period == "week":
		start = add_days(a, -a.weekday())
	elif period == "month":
		start = a.replace(day=1)
	elif period == "quarter":
		start = a.replace(month=(a.month - 1) // 3 * 3 + 1, day=1)
	elif period == "year":
		start = a.replace(month=1, day=1)
	elif period == "custom":
		start, end = getdate(from_date or add_days(a, -89)), getdate(to_date or a)
	start, end = getdate(start), getdate(end)
	if period == "year":
		prev = (start.replace(year=start.year - 1), getdate(add_months(end, -12)))
	elif period in ("month", "quarter"):
		n = -1 if period == "month" else -3
		prev_to = getdate(add_months(end, n))
		prev = (getdate(add_months(start, n)), min(prev_to, getdate(add_days(start, -1))))
	else:
		length = date_diff(end, start)
		prev = (getdate(add_days(start, -length - 1)), getdate(add_days(start, -1)))
	return start, end, prev


class Scope:
	def __init__(self, scope):
		rows = frappe.get_list("Company", fields=["name", "abbr", "default_currency", "company_name"], order_by="creation asc")
		order = {"AE": 0, "SA": 1, "QA": 2}
		rows.sort(key=lambda r: order.get(r.abbr, 9))
		self.allowed = rows
		self.by_name = {r.name: r for r in rows}
		if scope and scope != "ALL" and scope not in self.by_name:
			frappe.throw(_("You do not have access to {0}").format(scope), frappe.PermissionError)
		self.all = not scope or scope == "ALL"
		self.companies = [r.name for r in rows] if self.all else [scope]
		self.currency = "AED" if self.all else self.by_name[scope].default_currency

	def factor(self, company):
		"""Multiplier from the company's currency to the scope currency."""
		return FX_TO_AED.get(self.by_name[company].default_currency, 1.0) if self.all else 1.0

	def aed(self, company):
		return FX_TO_AED.get(self.by_name[company].default_currency, 1.0)


def roles():
	r = set(frappe.get_roles())
	admin = "System Manager" in r or frappe.session.user == "Administrator"
	return {
		"fin": admin or bool(r & {"Accounts User", "Accounts Manager"}),
		"sal": admin or bool(r & {"Sales User", "Sales Manager"}),
		"stk": admin or bool(r & {"Stock User", "Stock Manager"}),
		"pur": admin or bool(r & {"Purchase User", "Purchase Manager"}),
		"hr": admin or bool(r & {"HR User", "HR Manager"}),
	}


# ---------------------------------------------------------------------------------------------
# ledgers


def balances(sc, from_date, to_date, with_closing=False):
	"""Net debit - credit by account number for the scope and window, in scope currency."""
	cond = "" if with_closing else "and gle.voucher_type != 'Period Closing Voucher'"
	if from_date:
		cond += " and gle.posting_date >= %(from)s"
	rows = frappe.db.sql(
		f"""select gle.company, acc.account_number num, sum(gle.debit - gle.credit) amt
		from `tabGL Entry` gle join `tabAccount` acc on acc.name = gle.account
		where gle.is_cancelled = 0 and gle.company in %(cos)s and gle.posting_date <= %(to)s {cond}
		group by gle.company, acc.account_number""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	out = defaultdict(float)
	for r in rows:
		out[r.num] += flt(r.amt) * sc.factor(r.company)
	return out


def internal_sales(sc, from_date, to_date, bucket=None):
	"""Net inter-company sales in AED (eliminated on consolidation), optionally by date bucket."""
	if not sc.all:
		return {} if bucket else 0.0
	rows = frappe.db.sql(
		"""select company, posting_date d, base_net_total amt from `tabSales Invoice`
		where docstatus = 1 and is_internal_customer = 1 and company in %(cos)s
		and posting_date between %(from)s and %(to)s""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	if not bucket:
		return sum(flt(r.amt) * sc.factor(r.company) for r in rows)
	out = defaultdict(float)
	for r in rows:
		out[bucket(r.d)] += flt(r.amt) * sc.factor(r.company)
	return out


def internal_balances(sc, as_of):
	"""Inter-company receivable and payable in AED at a date."""
	if not sc.all:
		return 0.0, 0.0
	rows = frappe.db.sql(
		"""select gle.company, acc.account_number num, sum(gle.debit - gle.credit) amt
		from `tabGL Entry` gle join `tabAccount` acc on acc.name = gle.account
		left join `tabCustomer` cu on gle.party_type = 'Customer' and cu.name = gle.party
		left join `tabSupplier` su on gle.party_type = 'Supplier' and su.name = gle.party
		where gle.is_cancelled = 0 and gle.company in %(cos)s and gle.posting_date <= %(to)s
		and acc.account_number in ('1200', '2100')
		and (cu.is_internal_customer = 1 or su.is_internal_supplier = 1)
		group by gle.company, acc.account_number""",
		{"cos": sc.companies, "to": as_of},
		as_dict=True,
	)
	ar = sum(flt(r.amt) * sc.factor(r.company) for r in rows if r.num == "1200")
	ap = sum(-flt(r.amt) * sc.factor(r.company) for r in rows if r.num == "2100")
	return ar, ap


def profit_loss(sc, from_date, to_date):
	b = balances(sc, from_date, to_date)
	elim = internal_sales(sc, from_date, to_date)
	revenue = -b["4100"] - elim
	returns, rebates, other = b["4200"], b["4250"], -b["4300"]
	net_revenue = revenue - returns - rebates + other
	cogs = b["5100"] - elim
	cost_of_sales = cogs + b["5200"] + b["5300"]
	gross = net_revenue - cost_of_sales
	opex = {k: v for k, v in b.items() if k and k.startswith("6")}
	opex_total = sum(opex.values())
	tax = b["7100"]
	net = gross - opex_total - tax
	return frappe._dict(
		revenue=revenue, returns=returns, rebates=rebates, other_income=other, net_revenue=net_revenue,
		cogs=cogs, cost_of_sales=cost_of_sales, gross=gross, opex=opex, opex_total=opex_total, tax=tax, net=net,
		margin=(net / net_revenue * 100) if net_revenue else 0, gross_margin=(gross / net_revenue * 100) if net_revenue else 0,
	)


def health(pl):
	band = max(1, abs(pl.net_revenue) * 0.005)
	if abs(pl.net) <= band:
		return {"status": _("Break-even"), "tone": "warning"}
	return {"status": _("Profitable"), "tone": "success"} if pl.net > 0 else {"status": _("Operating at a loss"), "tone": "danger"}


def balance_at(sc, nums, as_of):
	b = balances(sc, None, as_of, with_closing=True)
	return sum(b[n] for n in nums)


def outstanding(sc, party_type, as_of, with_rows=False):
	"""Open invoices as they stood on a date, from the payment ledger."""
	inv = "Sales Invoice" if party_type == "Customer" else "Purchase Invoice"
	internal = "is_internal_customer" if party_type == "Customer" else "is_internal_supplier"
	sign = 1  # the payment ledger keeps open invoices positive for customers and suppliers alike
	rows = frappe.db.sql(
		f"""select inv.name, inv.company, inv.party_name, inv.due_date, inv.posting_date, sum(ple.amount) amt
		from `tabPayment Ledger Entry` ple
		join (select name, company, {'customer' if party_type == 'Customer' else 'supplier'} party_name,
				coalesce(due_date, posting_date) due_date, posting_date, {internal} internal
			from `tab{inv}` where docstatus = 1 and is_return = 0 and company in %(cos)s and posting_date <= %(to)s) inv
			on inv.name = ple.against_voucher_no
		where ple.delinked = 0 and ple.against_voucher_type = %(inv)s and ple.posting_date <= %(to)s
		{'and inv.internal = 0' if sc.all else ''}
		group by inv.name""",
		{"cos": sc.companies, "to": as_of, "inv": inv},
		as_dict=True,
	)
	out = frappe._dict(amount=0.0, count=0, overdue=0.0, overdue_count=0, rows=[])
	as_of = getdate(as_of)
	for r in rows:
		o = flt(r.amt) * sign
		if o <= 0.01:
			continue
		v = o * sc.factor(r.company)
		out.amount += v
		out.count += 1
		late = getdate(r.due_date) < as_of
		if late:
			out.overdue += v
			out.overdue_count += 1
		if with_rows:
			out.rows.append(frappe._dict(r, value=v, days=date_diff(as_of, r.due_date)))
	return out


def ageing(sc, party_type, as_of):
	b = {"Not due": 0.0, "1–30": 0.0, "31–60": 0.0, "61–90": 0.0, "90+": 0.0}
	for r in outstanding(sc, party_type, as_of, with_rows=True).rows:
		d = r.days
		k = "Not due" if d <= 0 else "1–30" if d <= 30 else "31–60" if d <= 60 else "61–90" if d <= 90 else "90+"
		b[k] += r.value
	return [{"bucket": k, "amount": round(v, 2)} for k, v in b.items()]


# ---------------------------------------------------------------------------------------------
# series and breakdowns


def series(sc, from_date, to_date):
	"""Revenue, expenses, profit, cash and purchases by day (spans up to 62 days) or by month."""
	daily = date_diff(to_date, from_date) <= 62
	keys = []
	d = getdate(from_date)
	if daily:
		while d <= getdate(to_date):
			keys.append(str(d))
			d = getdate(add_days(d, 1))
	else:
		d = d.replace(day=1)
		while d <= getdate(to_date):
			keys.append(str(d)[:7])
			d = getdate(add_months(d, 1))

	def bucket(day):
		return str(day) if daily else str(day)[:7]

	m = {k: defaultdict(float) for k in keys}
	rows = frappe.db.sql(
		"""select gle.company, gle.posting_date d, left(acc.account_number, 1) root,
			sum(gle.debit - gle.credit) amt
		from `tabGL Entry` gle join `tabAccount` acc on acc.name = gle.account
		where gle.is_cancelled = 0 and gle.company in %(cos)s and gle.posting_date between %(from)s and %(to)s
		and gle.voucher_type != 'Period Closing Voucher' and left(acc.account_number, 1) in ('4', '5', '6', '7')
		group by gle.company, gle.posting_date, root""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	for r in rows:
		x = m.get(bucket(r.d))
		if x is None:
			continue
		v = flt(r.amt) * sc.factor(r.company)
		x[{"4": "revenue", "5": "cogs", "6": "opex", "7": "tax"}[r.root]] += -v if r.root == "4" else v
	cash = frappe.db.sql(
		"""select gle.company, gle.posting_date d, gle.voucher_no, sum(gle.debit - gle.credit) amt
		from `tabGL Entry` gle join `tabAccount` acc on acc.name = gle.account
		where gle.is_cancelled = 0 and gle.company in %(cos)s and gle.posting_date between %(from)s and %(to)s
		and gle.voucher_type != 'Period Closing Voucher' and acc.account_number in %(cash)s
		group by gle.company, gle.posting_date, gle.voucher_no""",
		{"cos": sc.companies, "from": from_date, "to": to_date, "cash": CASH},
		as_dict=True,
	)
	for r in cash:
		x = m.get(bucket(r.d))
		if x is None:
			continue
		v = flt(r.amt) * sc.factor(r.company)
		x["cash_in" if v > 0 else "cash_out"] += abs(v)
	purchases = frappe.db.sql(
		f"""select company, posting_date d, base_grand_total amt from `tabPurchase Invoice`
		where docstatus = 1 and is_return = 0 and company in %(cos)s and posting_date between %(from)s and %(to)s
		{'and is_internal_supplier = 0' if sc.all else ''}""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	for r in purchases:
		x = m.get(bucket(r.d))
		if x is not None:
			x["purchases"] += flt(r.amt) * sc.factor(r.company)
	elim = internal_sales(sc, from_date, to_date, bucket=bucket)
	out = []
	for k in keys:
		x = m[k]
		e = elim.get(k, 0) if elim else 0
		revenue, cogs = x["revenue"] - e, x["cogs"] - e
		out.append({
			"key": k, "revenue": round(revenue, 2), "expenses": round(cogs + x["opex"], 2), "gross": round(revenue - cogs, 2),
			"net": round(revenue - cogs - x["opex"] - x["tax"], 2), "cash_in": round(x["cash_in"], 2),
			"cash_out": round(x["cash_out"], 2), "net_cash": round(x["cash_in"] - x["cash_out"], 2),
			"purchases": round(x["purchases"], 2),
		})
	return out, daily


def invoice_lines(sc, from_date, to_date):
	return frappe.db.sql(
		f"""select si.company, sii.item_code, sii.item_name, sii.item_group, sii.base_net_amount amt
		from `tabSales Invoice Item` sii join `tabSales Invoice` si on si.name = sii.parent
		where si.docstatus = 1 and si.company in %(cos)s and si.posting_date between %(from)s and %(to)s
		and sii.item_code != 'ADVANCE' {'and si.is_internal_customer = 0' if sc.all else ''}""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)


def top_products(sc, lines):
	m = {}
	for r in lines:
		x = m.setdefault(r.item_code, {"item": r.item_code, "name": r.item_name, "revenue": 0.0})
		x["revenue"] += flt(r.amt) * sc.factor(r.company)
	return sorted(m.values(), key=lambda x: -x["revenue"])[:8]


def by_sales_person(sc, from_date, to_date):
	rows = frappe.db.sql(
		f"""select si.company, st.sales_person, si.base_net_total * st.allocated_percentage / 100 amt,
			si.is_return, si.customer
		from `tabSales Team` st join `tabSales Invoice` si on si.name = st.parent and st.parenttype = 'Sales Invoice'
		where si.docstatus = 1 and si.company in %(cos)s and si.posting_date between %(from)s and %(to)s
		{'and si.is_internal_customer = 0' if sc.all else ''}""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	m = {}
	for r in rows:
		x = m.setdefault(r.sales_person, {"name": r.sales_person, "revenue": 0.0, "invoices": 0, "customers": set()})
		x["revenue"] += flt(r.amt) * sc.factor(r.company)
		x["invoices"] += 0 if r.is_return else 1
		x["customers"].add(r.customer)
	out = sorted(m.values(), key=lambda x: -x["revenue"])
	for x in out:
		x["customers"] = len(x["customers"])
	return out


def revenue_by_company(sc, from_date, to_date):
	out = []
	for c in [r.name for r in sc.allowed]:
		one = Scope(c)
		pl = profit_loss(one, from_date, to_date)
		f = sc.aed(c)
		abbr = sc.by_name[c].abbr
		out.append({
			"company": c, "abbr": abbr, "color": CO_COLORS.get(abbr), "name": short_name(c),
			"revenue_aed": round(pl.net_revenue * f, 2), "net_aed": round(pl.net * f, 2),
		})
	return out


def short_name(company):
	return frappe.get_cached_value("Company", company, "ltf_short_name") or company


def inventory_by_category(sc, from_date, to_date):
	stock = frappe.db.sql(
		"""select w.company, i.item_group, sum(b.stock_value) val
		from `tabBin` b join `tabWarehouse` w on w.name = b.warehouse join `tabItem` i on i.name = b.item_code
		where w.company in %(cos)s group by w.company, i.item_group""",
		{"cos": sc.companies},
		as_dict=True,
	)
	# cost of goods sold on the period's sales invoices (returns net it back), at the valuation rate of the
	# stock that left: the invoice's own stock movement, or the delivery note it bills
	cogs = frappe.db.sql(
		f"""with sle as (
			select voucher_detail_no, sum(stock_value_difference) v, sum(actual_qty) q
			from `tabStock Ledger Entry`
			where is_cancelled = 0 and company in %(cos)s and voucher_type in ('Sales Invoice', 'Delivery Note')
			group by voucher_detail_no)
		select si.company, i.item_group,
			sum(sii.stock_qty * coalesce(own.v / nullif(own.q, 0), dn.v / nullif(dn.q, 0), 0)) val
		from `tabSales Invoice Item` sii join `tabSales Invoice` si on si.name = sii.parent
		join `tabItem` i on i.name = sii.item_code
		left join sle own on own.voucher_detail_no = sii.name
		left join sle dn on dn.voucher_detail_no = sii.dn_detail
		where si.docstatus = 1 and si.company in %(cos)s and si.posting_date between %(from)s and %(to)s
		and i.is_stock_item = 1 {'and si.is_internal_customer = 0' if sc.all else ''}
		group by si.company, i.item_group""",
		{"cos": sc.companies, "from": from_date, "to": to_date},
		as_dict=True,
	)
	val, cost = defaultdict(float), defaultdict(float)
	for r in stock:
		val[r.item_group] += flt(r.val) * sc.factor(r.company)
	for r in cogs:
		cost[r.item_group] += flt(r.val) * sc.factor(r.company)
	days = max(1, date_diff(to_date, from_date) + 1)
	# the demo's category order (Cardio, Strength, Free Weights, Accessories, Nutrition, Recovery) is the tree's
	groups = [g for g in frappe.get_all("Item Group", {"is_group": 0}, pluck="name", order_by="lft") if g != "Service"]
	return [{
		"category": g, "value": round(val[g], 2), "cogs": round(cost[g], 2),
		"turnover": round(cost[g] / val[g] * 365 / days, 2) if val[g] else 0,
		"days_on_hand": round(val[g] / cost[g] * days) if cost[g] else 0,
	} for g in groups]


def low_stock(sc):
	return shell.low_stock(sc.companies)


def pending_approvals(sc):
	"""Requests waiting for approval in every company the user can see (the demo's queue is not scoped)."""
	rows = shell.pending_approvals([r.name for r in sc.allowed])
	return rows[:6], len(rows)


def overdue_invoices(sc, today):
	rows = frappe.get_all(
		"Sales Invoice",
		{"docstatus": 1, "is_return": 0, "outstanding_amount": [">", 0.01], "due_date": ["<", today], "company": ["in", sc.companies]},
		["name", "company", "customer_name", "due_date", "outstanding_amount", "currency", "conversion_rate"],
		order_by="due_date asc", limit=6,
	)
	for r in rows:
		r.abbr = sc.by_name[r.company].abbr
		r.days = date_diff(today, r.due_date)
		r.outstanding = flt(r.outstanding_amount) / (flt(r.conversion_rate) or 1)
	return rows


def recent(sc, perms):
	"""The latest documents of the kinds the demo lists, newest first."""
	kinds = []
	if perms["sal"] or perms["fin"]:
		kinds += [("Sales Invoice", "customer_name", "posting_date"), ("Sales Order", "customer_name", "transaction_date")]
	if perms["pur"] or perms["fin"]:
		kinds += [("Purchase Invoice", "supplier_name", "posting_date"), ("Purchase Order", "supplier_name", "transaction_date")]
	if perms["fin"]:
		kinds += [("Payment Entry", "party_name", "posting_date"), ("Journal Entry", "title", "posting_date")]
	out = []
	for dt, party, date in kinds:
		meta = frappe.get_meta(dt)
		amount = {"Payment Entry": "paid_amount", "Journal Entry": "total_debit"}.get(dt, "grand_total")
		cur = {"Payment Entry": "paid_from_account_currency", "Journal Entry": None}.get(dt, "currency")
		fields = ["name", "company", f"{party} as party", f"{date} as date", "docstatus", f"{amount} as amount", "creation"]
		fields += [f for f in ("status", "workflow_state", "is_return") if meta.has_field(f)]
		if cur:
			fields.append(f"{cur} as currency")
		for r in frappe.get_list(dt, {"docstatus": ["<", 2], "company": ["in", sc.companies]}, fields, order_by="creation desc", limit=16):
			# the demo keeps return orders (draft credit notes) and advance invoices apart from invoices
			if dt == "Sales Invoice" and ((r.is_return and not r.docstatus) or r.name.startswith("ADV-")):
				continue
			r.doctype = dt
			r.abbr = sc.by_name[r.company].abbr
			r.currency = r.get("currency") or frappe.get_cached_value("Company", r.company, "default_currency")
			wf = r.get("workflow_state")
			if wf in ("Pending Approval", "Rejected", "Returned for Revision"):
				r.status = wf
			elif not r.get("status") or r.status in ("Draft", "Submitted"):
				r.status = "Submitted" if r.docstatus == 1 else "Draft"
			out.append(r)
	out.sort(key=lambda r: r.creation, reverse=True)
	return out[:8]


# ---------------------------------------------------------------------------------------------
# entry point


@frappe.whitelist()
def get_dashboard(scope="ALL", period="year", from_date=None, to_date=None, fy=None):
	if period not in PERIODS:
		period = "year"
	sc = Scope(scope)
	perms = roles()
	today = getdate(nowdate())
	# the period ends today in the current financial year, on 31 December in an earlier one (as the demo)
	anchor = today if not fy or cint(fy) >= today.year else getdate(f"{cint(fy)}-12-31")
	start, end, (pstart, pend) = period_range(period, anchor, from_date, to_date)
	if start > end:
		frappe.throw(_("The start date must be before the end date."))

	pl, plp = profit_loss(sc, start, end), profit_loss(sc, pstart, pend)
	ic, icp = internal_balances(sc, end), internal_balances(sc, pend)
	out, outp = outstanding(sc, "Customer", end), outstanding(sc, "Customer", pend)
	k = {
		"revenue": [pl.net_revenue, plp.net_revenue],
		"expenses": [pl.cost_of_sales + pl.opex_total, plp.cost_of_sales + plp.opex_total],
		"net": [pl.net, plp.net],
		"gross": [pl.gross, plp.gross],
		"margin": [pl.margin, plp.margin],
		"cash": [balance_at(sc, CASH, end), balance_at(sc, CASH, pend)],
		"ar": [balance_at(sc, ["1200"], end) - ic[0], balance_at(sc, ["1200"], pend) - icp[0]],
		"ap": [-balance_at(sc, ["2100"], end) - ic[1], -balance_at(sc, ["2100"], pend) - icp[1]],
		"inv": [balance_at(sc, ["1300"], end), balance_at(sc, ["1300"], pend)],
		"out": [out.amount, outp.amount],
	}
	data = {
		"scope": "ALL" if sc.all else sc.companies[0],
		"companies": [{"name": r.name, "abbr": r.abbr, "short": short_name(r.name), "currency": r.default_currency,
					   "color": CO_COLORS.get(r.abbr)} for r in sc.allowed],
		"currency": sc.currency,
		"period": period,
		"today": str(today),
		"anchor": str(anchor),
		"fy": str(anchor.year),
		"from": str(start), "to": str(end), "prev_from": str(pstart), "prev_to": str(pend),
		"perms": perms,
		"kpi": {key: [round(v[0], 2), round(v[1], 2)] for key, v in k.items()},
		"outstanding": {"count": out.count, "overdue_count": out.overdue_count},
		"pl": {key: (round(v, 2) if isinstance(v, float) else v) for key, v in pl.items() if key != "opex"},
		"plp": {key: (round(v, 2) if isinstance(v, float) else v) for key, v in plp.items() if key != "opex"},
		"health": health(pl),
	}
	data["series"], data["daily"] = series(sc, start, end)
	if perms["fin"] or perms["sal"]:
		data["by_company"] = revenue_by_company(sc, start, end)
		data["overdue"] = overdue_invoices(sc, today)
	if perms["sal"]:
		data["top"] = top_products(sc, invoice_lines(sc, start, end))
		data["sales_people"] = by_sales_person(sc, start, end)
	if perms["fin"]:
		data["ar_ageing"] = ageing(sc, "Customer", today)
		data["ap_ageing"] = ageing(sc, "Supplier", today)
		data["opex"] = sorted(
			[{"name": OPEX_NAMES.get(a, a), "value": round(v, 2)} for a, v in pl.opex.items() if v >= 0.5],  # not round-off cents
			key=lambda x: -x["value"],
		)
	if perms["fin"] or perms["stk"]:
		data["categories"] = inventory_by_category(sc, start, end)
		low = low_stock(sc)
		data["low_stock"], data["low_stock_count"] = low[:6], len(low)
	if perms["pur"] and not perms["fin"]:
		data["open_po"] = frappe.get_all(
			"Purchase Order",
			{"docstatus": 1, "status": ["in", ("To Receive and Bill", "To Bill", "To Receive")], "company": ["in", sc.companies]},
			["name", "company", "supplier_name", "status", "base_grand_total", "transaction_date"],
			order_by="transaction_date desc", limit=7,
		)
		for r in data["open_po"]:
			r.abbr = sc.by_name[r.company].abbr
			r.currency = frappe.get_cached_value("Company", r.company, "default_currency")
	data["approvals"], data["approvals_count"] = pending_approvals(sc)
	data["recent"] = recent(sc, perms)
	return data
