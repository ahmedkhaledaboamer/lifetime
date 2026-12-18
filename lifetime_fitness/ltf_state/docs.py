"""Business documents in the engine's shape (frontend/src/engine/core.ts Doc), read from ERPNext.

The inverse of setup/transactions.py: every demo document type is an ERPNext document under the demo's own
number (SO-AE-26-00001), so the type follows from the doctype and the number's prefix. Documents ERPNext
keeps for HR (payroll accruals, salary payments, loans), cheque receipts and opening entries are not engine
documents; hr.py, misc.py and ledgers.py read them.

export_docs(today, approval_of) -> list of docs in the order they were made, with links filled.
"""

import math
import re
from collections import defaultdict

import frappe
from frappe.utils import cstr, date_diff, flt

from lifetime_fitness.ltf_state.common import acct, cc, co, companies, r2, sp, user, wh

PREFIX_TYPE = {
	"QTN": "Quotation", "SO": "Sales Order", "DN": "Delivery Note", "SINV": "Sales Invoice", "PE": "Payment Entry",
	"MR": "Material Request", "RFQ": "Request for Quotation", "SQ": "Supplier Quotation", "PO": "Purchase Order",
	"PR": "Purchase Receipt", "PINV": "Purchase Invoice", "LCV": "Landed Cost Voucher", "STE": "Stock Entry",
	"SREC": "Stock Reconciliation", "JV": "Journal Entry", "PREQ": "Payment Request", "ADV": "Advance Invoice",
	"SRO": "Sales Return Order", "PRO": "Purchase Return Order", "PRET": "Purchase Return", "RBT": "Rebate Note",
	"EXP": "Expense Voucher", "PPE": "Prepaid Expense", "CT": "Cash Transfer", "SCN": "Service Note",
}
# documents ERPNext holds for HR or as cheque receipts: not engine documents
HR_JE_PREFIXES = ("ACC", "SIP", "SPAY")
FX_TO_AED = {"AED": 1, "SAR": 0.9793, "QAR": 1.0089, "USD": 3.6725, "EUR": 4.0}
PO_APPROVAL_AED = 60000


# ---------------------------------------------------------------------------------------------
# small helpers


def num(v):
	"""A number as the engine wrote it: whole numbers without decimals."""
	v = flt(v)
	return int(v) if v == int(v) and abs(v) < 1e15 else v


def prefix(name):
	return name.split("-", 1)[0]


def ds(d):
	return str(d)[:10] if d else None


def js_round(x):
	return math.floor(x + 0.5)


def eur_on(d):
	y, m = int(d[:4]), int(d[5:7])
	i = (y - 2025) * 12 + (m - 1)
	return js_round((3.96 + 0.06 * math.sin(i / 2.2) + i * 0.0025) * 10000) / 10000


def rate_on(f, t, d):
	a = eur_on(d) if f == "EUR" else FX_TO_AED[f]
	b = eur_on(d) if t == "EUR" else FX_TO_AED[t]
	return a / b


_EX = None


def exact_rate(ex, cur=None, ccur=None, d=None):
	"""ERPNext keeps exchange rates to 9 decimals; the engine keeps the full float it computed. Give back the
	engine's float when the rate is one of its demo rates."""
	global _EX
	ex = flt(ex)
	if ex == 1:
		return 1
	if _EX is None:
		_EX = {}
		for f in FX_TO_AED:
			for t in FX_TO_AED:
				if f == t:
					continue
				for y in range(2024, 2029):
					for m in range(1, 13):
						v = rate_on(f, t, f"{y}-{m:02d}-01")
						_EX.setdefault(round(v, 6), v)
	v = _EX.get(round(ex, 6))
	if v is not None and abs(v - ex) < 5e-9:
		return v
	if cur and ccur and d:
		v = rate_on(cur, ccur, d)
		if abs(v - ex) < 5e-9:
			return v
	return ex


def sql(query, values=None):
	if values is None:
		return frappe.db.sql(query, as_dict=True)
	return frappe.db.sql(query, values, as_dict=True)


def grouped(table, fields, where="", order="idx"):
	rows = sql(f"select parent, {fields} from `tab{table}` {where} order by parent, {order}")
	g = defaultdict(list)
	for r in rows:
		g[r.parent].append(r)
	return g


def invoice_status(x, today):
	"""core.ts invoiceStatus."""
	if x.get("isReturn"):
		return "Return"
	if x["status"] in ("Cancelled", "Draft"):
		return x["status"]
	o = x.get("outstanding") or 0
	if o <= 0.01:
		return "Paid"
	if x.get("due") and x["due"] < today:
		return "Overdue · Part paid" if o < x["grand"] - 0.01 else "Overdue"
	return "Partly Paid" if o < x["grand"] - 0.01 else "Unpaid"


def workflow_status(r, submitted="Submitted"):
	if r.docstatus == 1:
		return submitted
	if r.docstatus == 2:
		return "Cancelled"
	state = r.get("workflow_state") or "Draft"
	return {"Pending Approval": "Pending Approval", "Rejected": "Rejected"}.get(state, "Draft")


# ---------------------------------------------------------------------------------------------
# what every builder needs


class Ctx:
	def __init__(self, today, approval_of):
		self.today = today
		self.approval_of = approval_of or {}
		self.ccur = {abbr: row.default_currency for abbr, row in companies()[1].items()}
		self.docs = []
		self.order = {}  # doc no -> sort key (creation)
		self.links = defaultdict(list)  # doc no -> [(key, linked no)]
		self.twice = set()  # (doc no, linked no) the engine lists twice
		self.sales_team = {r.parent: r.sales_person for r in reversed(sql(
			"select parent, sales_person from `tabSales Team` order by parent, idx"))}
		self.internal_customer = {r.name for r in sql("select name from `tabCustomer` where is_internal_customer = 1")}
		self.internal_supplier = {r.name for r in sql("select name from `tabSupplier` where is_internal_supplier = 1")}
		self.supplier_currency = {r.name: r.default_currency for r in sql("select name, default_currency from `tabSupplier`")}
		self.service = {r.name for r in sql("select name from `tabItem` where is_stock_item = 0")}
		self.stock_uom = {r.name: r.stock_uom for r in sql("select name, stock_uom from `tabItem`")}
		self.coa_name = {r.account_number: r.account_name for r in sql(
			"select account_number, account_name from `tabAccount` where ifnull(account_number, '') != ''")}
		self.head_office = set(frappe.get_all("Company", pluck="cost_center"))
		self.main_wh = {}
		for abbr in self.ccur:
			self.main_wh[abbr] = None
		from lifetime_fitness.setup import data as D

		for abbr in self.ccur:
			try:
				self.main_wh[abbr] = wh(D.main_warehouse(abbr))
			except Exception:
				pass
		self._bundles = None

	# serial and batch bundles: {(row name, "Inward"|"Outward"): {"batches": {b: qty}, "serials": [...]}}
	def bundle(self, row, direction):
		if self._bundles is None:
			self._bundles = {}
			for e in sql("""select b.voucher_detail_no row, b.type_of_transaction kind, e.batch_no, e.serial_no, e.qty
				from `tabSerial and Batch Bundle` b join `tabSerial and Batch Entry` e on e.parent = b.name
				where b.docstatus = 1 and b.is_cancelled = 0 order by b.voucher_detail_no, b.creation, e.idx"""):
				x = self._bundles.setdefault((e.row, e.kind), {"batches": {}, "serials": []})
				if e.batch_no:
					x["batches"][e.batch_no] = x["batches"].get(e.batch_no, 0) + abs(flt(e.qty))
				if e.serial_no:
					x["serials"].append(e.serial_no)
		return self._bundles.get((row, direction))

	def add(self, x, key):
		self.docs.append(x)
		self.order[x["no"]] = key
		if x.get("from"):
			self.link(x["from"], x["no"], key)
		return x

	def link(self, src, no, key):
		if src:
			self.links[src].append((key, no))


def head(r, typ, d, ctx, party=None, pt=None):
	x = {"no": r.name, "type": typ, "c": co(r.company), "d": ds(d), "links": [], "owner": user(r.owner), "created": ds(d)}
	if party:
		x["party"], x["pt"] = party, pt
	return x


def money(x, net, tax, grand, cur, ex):
	x.update({"net": r2(abs(flt(net))), "tax": r2(abs(flt(tax))), "grand": r2(abs(flt(grand))), "cur": cur, "ex": ex})


def stock_bits(l, ctx, row, direction):
	b = ctx.bundle(row.name, direction)
	batches = serials = None
	if b:
		batches = [{"b": k, "qty": num(v)} for k, v in b["batches"].items()] or None
		serials = b["serials"] or None
	else:
		if row.get("batch_no"):
			batches = [{"b": row.batch_no, "qty": num(abs(flt(row.get("stock_qty") or row.qty)))}]
		if row.get("serial_no"):
			serials = [s for s in cstr(row.serial_no).split("\n") if s.strip()] or None
	if batches:
		l["batches"] = batches
	if serials:
		l["serials"] = serials


def plain_line(row):
	return {"item": row.item_code, "qty": num(abs(flt(row.qty))), "uom": row.uom, "cf": num(row.conversion_factor or 1),
			"rate": num(r2(row.rate)), "amount": num(r2(abs(flt(row.amount))))}


# ---------------------------------------------------------------------------------------------
# selling


def quotations(ctx):
	items = grouped("Quotation Item", "item_code, qty, uom, conversion_factor, rate, amount")
	for r in sql("""select name, company, transaction_date, party_name, net_total, total_taxes_and_charges, grand_total,
		currency, conversion_rate, status, docstatus, valid_till, ltf_remarks, owner, creation from `tabQuotation` order by creation, name"""):
		x = head(r, "Quotation", r.transaction_date, ctx, r.party_name, "Customer")
		x["lines"] = [plain_line(i) for i in items.get(r.name, [])]
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, 1)
		if r.docstatus == 2 or r.status == "Lost":
			x["status"] = "Lost"
		elif r.docstatus == 0:
			x["status"] = "Draft"
		else:
			x["status"] = {"Ordered": "Ordered", "Partially Ordered": "Ordered"}.get(r.status, "Open")
		x["validTill"] = ds(r.valid_till)
		x["sp"] = sp(ctx.sales_team.get(r.name) or ctx.sales_team.get(r.party_name))
		if r.ltf_remarks:
			x["remarks"] = r.ltf_remarks
		ctx.add(x, r.creation)


def sales_orders(ctx):
	items = grouped("Sales Order Item", "item_code, qty, uom, conversion_factor, rate, amount, prevdoc_docname")
	for r in sql("""select name, company, transaction_date, delivery_date, customer, net_total, total_taxes_and_charges,
		grand_total, currency, conversion_rate, status, docstatus, workflow_state, per_delivered, per_billed, ltf_remarks, owner, creation
		from `tabSales Order` order by creation, name"""):
		rows = items.get(r.name, [])
		x = head(r, "Sales Order", r.transaction_date, ctx, r.customer, "Customer")
		x["lines"] = [plain_line(i) for i in rows]
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, 1)
		if r.docstatus == 1:
			x["status"] = {"To Deliver": "To Deliver and Bill", "On Hold": "To Deliver and Bill"}.get(r.status, r.status)
		else:
			x["status"] = workflow_status(r)
		x["due"] = ds(r.delivery_date)
		src = next((i.prevdoc_docname for i in rows if i.prevdoc_docname), None)
		if src:
			x["from"] = src
		x["sp"] = sp(ctx.sales_team.get(r.name))
		if r.ltf_remarks:
			x["remarks"] = r.ltf_remarks
		if r.name in ctx.approval_of:
			x["approval"] = ctx.approval_of[r.name]
		ctx.add(x, r.creation)


def delivery_notes(ctx):
	items = grouped("Delivery Note Item", """name, item_code, qty, stock_qty, uom, conversion_factor, rate, amount, warehouse,
		incoming_rate, batch_no, serial_no, against_sales_order""")
	dn_lines = {}
	for r in sql("""select name, company, posting_date, customer, net_total, total_taxes_and_charges, grand_total, currency,
		status, docstatus, per_billed, is_return, instructions, owner, creation from `tabDelivery Note` order by creation, name"""):
		rows = items.get(r.name, [])
		lines = []
		for i in rows:
			l = plain_line(i)
			if i.item_code not in ctx.service or not r.name.startswith("SCN"):
				l["wh"] = wh(i.warehouse) or ctx.main_wh.get(co(r.company))
				l["valRate"] = num(r2(i.incoming_rate))
				stock_bits(l, ctx, i, "Inward" if r.is_return else "Outward")
			lines.append(l)
			dn_lines[i.name] = l
		if r.is_return:  # DNR-...: the goods side of a credit note, read with the credit note
			ctx.dnr = getattr(ctx, "dnr", {})
			ctx.dnr[r.name] = lines
			continue
		scn = r.name.startswith("SCN")
		x = head(r, "Service Note" if scn else "Delivery Note", r.posting_date, ctx, r.customer, "Customer")
		x["lines"] = lines
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, 1)
		if r.docstatus == 0:
			x["status"] = "Draft"
		elif r.docstatus == 2:
			x["status"] = "Cancelled"
		else:
			x["status"] = "Completed" if flt(r.per_billed) >= 99.99 or r.status in ("Completed", "Closed") else "To Bill"
		x["wh"] = next((l["wh"] for l in lines if l.get("wh")), ctx.main_wh.get(x["c"]))
		so = next((i.against_sales_order for i in rows if i.against_sales_order), None)
		if so:
			x["from"] = so
		if scn:
			m = re.match(r"Service visit by (.*?) on equipment (.*?)\.\n(.*)", cstr(r.instructions), re.S)
			if m:
				x["technician"] = m.group(1)
				if m.group(2) and m.group(2) != "None":
					x["equipment"] = m.group(2)
				x["title"] = m.group(3).strip()
			x["sp"] = sp(ctx.sales_team.get(r.name))
		ctx.add(x, r.creation)
	ctx.dn_lines = dn_lines


def einvoice(r):
	if not r.get("ltf_einv_status"):
		return None
	e = {"status": r.ltf_einv_status}
	if r.ltf_einv_id:
		e["id"] = r.ltf_einv_id
	if r.ltf_einv_steps:
		e["steps"] = cstr(r.ltf_einv_steps).split("\n")
	if r.ltf_einv_status != "Pending":
		e["at"] = ds(r.get("ltf_einv_at") or r.posting_date)
	if r.ltf_einv_kind:
		e["kind"] = r.ltf_einv_kind
	return e


def sales_invoices(ctx):
	items = grouped("Sales Invoice Item", """name, item_code, qty, stock_qty, uom, conversion_factor, rate, amount, warehouse,
		incoming_rate, batch_no, serial_no, delivery_note, dn_detail, sales_order, description""")
	dnr = getattr(ctx, "dnr", {})
	for r in sql("""select name, company, posting_date, customer, net_total, total_taxes_and_charges, grand_total, currency,
		conversion_rate, status, docstatus, outstanding_amount, due_date, is_return, return_against, update_stock, ltf_restock, remarks,
		ltf_einv_status, ltf_einv_kind, ltf_einv_id, ltf_einv_steps, ltf_einv_at, owner, creation
		from `tabSales Invoice` order by creation, name"""):
		rows = items.get(r.name, [])
		pre = prefix(r.name)
		typ = {"ADV": "Advance Invoice", "SRO": "Sales Return Order"}.get(pre) or (
			"Sales Return Order" if r.is_return and r.docstatus == 0 else "Sales Invoice")
		x = head(r, typ, r.posting_date, ctx, r.customer, "Customer")
		c = x["c"]
		main = ctx.main_wh.get(c)
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, 1)
		remarks = cstr(r.remarks).strip()
		if remarks == "No Remarks":
			remarks = ""
		if typ == "Advance Invoice":
			title = cstr(rows[0].description).strip() if rows else ""
			m = re.match(r"Advance ([\d.]+)% of (\S+)", title)
			x["status"] = "Unpaid"
			x["outstanding"] = r2(r.outstanding_amount)
			x["due"] = ds(r.due_date)
			if rows and rows[0].sales_order:
				x["from"] = rows[0].sales_order
			if m:
				x["pct"] = num(flt(m.group(1)))
			x["title"] = title
			x["sp"] = sp(ctx.sales_team.get(r.name))
			rest = remarks[len(title):].lstrip(". ").strip() if remarks.startswith(title) else remarks
			if rest:
				x["remarks"] = rest
			x["status"] = invoice_status(x, ctx.today) if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
			ctx.add(x, r.creation)
			continue
		if typ == "Sales Return Order":
			x["lines"] = []
			for i in rows:
				l = plain_line(i)
				if i.item_code not in ctx.service:  # the engine copies the invoice line's warehouse: a service has none
					l["wh"] = wh(i.warehouse) or main
				x["lines"].append(l)
			x["status"] = "To Receive" if r.docstatus == 0 else ("Cancelled" if r.docstatus == 2 else "Completed")
			x["invoice"] = r.return_against
			x["from"] = r.return_against
			if remarks.startswith("Return order: "):
				x["reason"] = remarks[len("Return order: "):]
			x["sp"] = sp(ctx.sales_team.get(r.name))
			ctx.add(x, r.creation)
			continue

		lines = []
		goods = dnr.get("DNR-" + r.name.split("-", 1)[1]) if r.is_return else None
		pending = list(goods or [])
		for n, i in enumerate(rows):
			l = plain_line(i)
			if r.is_return:
				src = next((g for g in pending if g.get("item") == i.item_code), None)
				if src:
					pending.remove(src)
					l["wh"], l["valRate"] = src.get("wh"), src.get("valRate")
				elif (goods or r.ltf_restock) and i.item_code in ctx.service:  # restocked: a service line comes back at the main warehouse, at no cost
					l["wh"], l["valRate"] = main, 0
				elif r.update_stock:
					l["wh"] = wh(i.warehouse) or main
					l["valRate"] = num(r2(i.incoming_rate))
			elif i.dn_detail and i.dn_detail in ctx.dn_lines:
				dl = ctx.dn_lines[i.dn_detail]
				for k in ("wh", "valRate", "batches", "serials"):
					if dl.get(k) is not None:
						l[k] = dl[k]
			elif r.update_stock:
				l["wh"] = wh(i.warehouse) or main
				l["valRate"] = num(r2(i.incoming_rate))
				if i.item_code not in ctx.service:
					stock_bits(l, ctx, i, "Outward")
			lines.append(l)
		x["lines"] = lines
		x["status"] = "Draft" if r.docstatus == 0 else "Cancelled" if r.docstatus == 2 else "Unpaid"
		x["outstanding"] = 0 if r.is_return else r2(r.outstanding_amount)
		if not r.is_return:
			x["due"] = ds(r.due_date)
		src = None
		if r.is_return:
			x["isReturn"] = True
			x["returnAgainst"] = r.return_against
			src = r.return_against
		else:
			src = next((i.delivery_note for i in rows if i.delivery_note), None) or next((i.sales_order for i in rows if i.sales_order), None)
		if src:
			x["from"] = src
		x["sp"] = sp(ctx.sales_team.get(r.name))
		# an invoice billed from delivery notes, and a credit note, keep the company's main warehouse; an invoice that
		# moves stock itself, its first stock line's
		x["wh"] = main if r.is_return or not r.update_stock else next(
			(l["wh"] for l, i in zip(lines, rows) if l.get("wh") and i.item_code not in ctx.service), main)
		x["internal"] = r.customer in ctx.internal_customer
		if remarks:
			x["remarks"] = remarks
		e = einvoice(r)
		if e:
			x["einv"] = e
		x["status"] = invoice_status(x, ctx.today)
		ctx.add(x, r.creation)
		if r.is_return and remarks.startswith("Return order "):
			m = re.match(r"Return order (\S+):", remarks)
			if m:
				ctx.link(m.group(1), r.name, r.creation)


# ---------------------------------------------------------------------------------------------
# buying


def material_requests(ctx):
	items = grouped("Material Request Item", "name, item_code, qty, uom, conversion_factor, rate, amount")
	ctx.mr_rate = {}
	for r in sql("""select name, company, transaction_date, schedule_date, set_warehouse, title, status, docstatus,
		material_request_type, per_ordered, owner, creation from `tabMaterial Request` order by creation, name"""):
		x = head(r, "Material Request", r.transaction_date, ctx)
		x["lines"] = []
		for i in items.get(r.name, []):
			l = plain_line(i)
			x["lines"].append(l)
			ctx.mr_rate[i.name] = l["rate"]
		net = r2(sum(l["amount"] for l in x["lines"]))
		money(x, net, 0, net, ctx.ccur[x["c"]], 1)
		x["status"] = "Draft" if r.docstatus == 0 else "Cancelled" if r.docstatus == 2 else (
			"Ordered" if flt(r.per_ordered) > 0 or r.status == "Ordered" else "Pending")
		x["wh"] = wh(r.set_warehouse)
		x["purpose"] = "Purchase" if r.material_request_type == "Purchase" else r.material_request_type
		title = cstr(r.title).strip()
		# (ERPNext titles a request without one "Purchase Request for <items>")
		if title and title not in ("Purchase", "Material Request", r.material_request_type) and not title.startswith("Request for ") \
				and not re.match(r"^[\w ]+ Request for ", title):
			x["remarks"] = title
		x["due"] = ds(r.schedule_date)
		ctx.add(x, r.creation)


def rfqs(ctx):
	items = grouped("Request for Quotation Item", "item_code, qty, uom, conversion_factor, material_request, material_request_item")
	sups = grouped("Request for Quotation Supplier", "supplier")
	for r in sql("""select name, company, transaction_date, status, docstatus, owner, creation
		from `tabRequest for Quotation` order by creation, name"""):
		rows = items.get(r.name, [])
		x = head(r, "Request for Quotation", r.transaction_date, ctx)
		x["lines"] = []
		for i in rows:
			rate = 0.01
			x["lines"].append({"item": i.item_code, "qty": num(i.qty), "uom": i.uom, "cf": num(i.conversion_factor or 1),
							   "rate": rate, "amount": r2(flt(i.qty) * flt(rate))})
		money(x, 0, 0, 0, ctx.ccur[x["c"]], 1)
		x["status"] = "Awaiting Quotes"
		x["suppliers"] = [s.supplier for s in sups.get(r.name, [])]
		mr = next((i.material_request for i in rows if i.material_request), None)
		if mr:
			x["from"] = mr
		x["quotes"] = []
		ctx.add(x, r.creation)


def supplier_quotations(ctx):
	items = grouped("Supplier Quotation Item", "item_code, qty, uom, conversion_factor, rate, amount, request_for_quotation, lead_time_days")
	for r in sql("""select name, company, transaction_date, supplier, net_total, total_taxes_and_charges, grand_total, currency,
		conversion_rate, status, docstatus, valid_till, owner, creation from `tabSupplier Quotation` order by creation, name"""):
		rows = items.get(r.name, [])
		x = head(r, "Supplier Quotation", r.transaction_date, ctx, r.supplier, "Supplier")
		x["lines"] = [plain_line(i) for i in rows]
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency,
			  exact_rate(r.conversion_rate, r.currency, ctx.ccur[x["c"]], ds(r.transaction_date)))
		x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
		rfq = next((i.request_for_quotation for i in rows if i.request_for_quotation), None)
		if rfq:
			x["from"] = rfq
		x["leadDays"] = num(rows[0].lead_time_days) if rows else 0
		x["validTill"] = ds(r.valid_till)
		ctx.add(x, r.creation)


def purchase_orders(ctx):
	items = grouped("Purchase Order Item", "item_code, qty, uom, conversion_factor, rate, amount, material_request, supplier_quotation")
	for r in sql("""select name, company, transaction_date, schedule_date, supplier, net_total, total_taxes_and_charges,
		grand_total, currency, conversion_rate, set_warehouse, status, docstatus, workflow_state, remarks, owner, creation
		from `tabPurchase Order` order by creation, name"""):
		rows = items.get(r.name, [])
		x = head(r, "Purchase Order", r.transaction_date, ctx, r.supplier, "Supplier")
		x["lines"] = [plain_line(i) for i in rows]
		ccur = ctx.ccur[x["c"]]
		ex = exact_rate(r.conversion_rate, r.currency, ccur, ds(r.transaction_date))
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, ex)
		if r.docstatus == 1:
			x["status"] = {"To Receive": "To Receive and Bill", "On Hold": "To Receive and Bill", "Delivered": "Completed"}.get(r.status, r.status)
		else:
			x["status"] = workflow_status(r)
		x["due"] = ds(r.schedule_date)
		src = next((i.supplier_quotation for i in rows if i.supplier_quotation), None) or next(
			(i.material_request for i in rows if i.material_request), None)
		if src:
			x["from"] = src
		x["wh"] = wh(r.set_warehouse)
		x["leadDays"] = max(0, date_diff(r.schedule_date, r.transaction_date)) if r.schedule_date else 0
		if cstr(r.remarks).strip():
			x["remarks"] = cstr(r.remarks).strip()
		if r.name in ctx.approval_of:
			x["approval"] = ctx.approval_of[r.name]
		elif r.docstatus == 1 and x["grand"] * ex * FX_TO_AED[ccur] > PO_APPROVAL_AED:
			x["approval"] = "Approved by Daniel Costa"
		ctx.add(x, r.creation)


def purchase_receipts(ctx):
	items = grouped("Purchase Receipt Item", """name, item_code, qty, stock_qty, uom, conversion_factor, rate, amount, warehouse,
		batch_no, serial_no, purchase_order, landed_cost_voucher_amount, purchase_receipt_item""")
	ctx.pr_lines = {}
	ctx.pr_rows = {}
	ctx.pr_wh = {}
	for r in sql("""select name, company, posting_date, supplier, net_total, total_taxes_and_charges, grand_total, currency,
		conversion_rate, set_warehouse, status, docstatus, per_billed, is_return, return_against, remarks, owner, creation
		from `tabPurchase Receipt` order by creation, name"""):
		rows = items.get(r.name, [])
		ccur = ctx.ccur[co(r.company)]
		ex = exact_rate(r.conversion_rate, r.currency, ccur, ds(r.posting_date))
		lines = []
		for i in rows:
			l = plain_line(i)
			l["wh"] = wh(i.warehouse) or wh(r.set_warehouse)
			if r.is_return:
				l["valRate"] = num(r2(flt(i.rate) / flt(i.conversion_factor or 1) * ex))
				stock_bits(l, ctx, i, "Outward")
			else:
				l["valRate"] = num(r2(flt(i.rate) / flt(i.conversion_factor or 1) * ex))
				stock_bits(l, ctx, i, "Inward")
			lines.append(l)
			ctx.pr_lines[i.name] = l
			ctx.pr_rows[i.name] = i
		ctx.pr_wh[r.name] = wh(r.set_warehouse)
		if r.is_return:
			pre = prefix(r.name)
			typ = "Purchase Return Order" if pre == "PRO" or r.docstatus == 0 else "Purchase Return"
			x = head(r, typ, r.posting_date, ctx, r.supplier, "Supplier")
			x["lines"] = lines
			money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, ex)
			x["wh"] = wh(r.set_warehouse)
			x["_return_against_pr"] = r.return_against
			rem = cstr(r.remarks).strip()
			if typ == "Purchase Return Order":
				for l in lines:
					l.pop("valRate", None)
					l.pop("batches", None)
					l.pop("serials", None)
				x["status"] = "To Dispatch" if r.docstatus == 0 else ("Cancelled" if r.docstatus == 2 else "Completed")
				x["reason"] = rem
			else:
				x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
				if rem:
					x["remarks"] = rem
			ctx.returns = getattr(ctx, "returns", [])
			ctx.returns.append((x, r.creation))
			continue
		x = head(r, "Purchase Receipt", r.posting_date, ctx, r.supplier, "Supplier")
		x["lines"] = lines
		money(x, r.net_total, r.total_taxes_and_charges, r.grand_total, r.currency, ex)
		if r.docstatus == 1:
			x["status"] = "Completed" if flt(r.per_billed) >= 99.99 or r.status in ("Completed", "Closed") else "To Bill"
		else:
			x["status"] = "Draft" if r.docstatus == 0 else "Cancelled"
		po = next((i.purchase_order for i in rows if i.purchase_order), None)
		if po:
			x["from"] = po
		x["wh"] = wh(r.set_warehouse)
		rem = cstr(r.remarks).strip()
		if rem and rem != "No Remarks":
			x["remarks"] = rem
		ctx.add(x, r.creation)


IMPORT_VAT = re.compile(r"Import VAT recoverable \((.*?)\) on ([\d,]+\.?\d*)")


def purchase_invoices(ctx):
	items = grouped("Purchase Invoice Item", """name, item_code, qty, stock_qty, uom, conversion_factor, rate, amount, warehouse,
		purchase_receipt, pr_detail""")
	taxes = grouped("Purchase Taxes and Charges", "description, account_head, tax_amount, base_tax_amount, add_deduct_tax")
	vat_rate = {}
	from lifetime_fitness.setup import data as D

	for abbr in ctx.ccur:
		vat_rate[abbr] = flt(D.masters()["COMPANIES"][abbr]["vatRate"])
	ctx.pi_of_pr = {}
	ctx.pi = {}
	for r in sql("""select name, company, posting_date, supplier, net_total, total_taxes_and_charges, grand_total,
		base_grand_total, currency, conversion_rate, status, docstatus, outstanding_amount, due_date, is_return, return_against,
		remarks, owner, creation from `tabPurchase Invoice` order by creation, name"""):
		rows = items.get(r.name, [])
		for i in rows:
			if i.purchase_receipt:
				ctx.pi_of_pr.setdefault(i.purchase_receipt, r.name)
		if r.is_return:  # debit note: the money side of a purchase return, read with the return
			continue
		x = head(r, "Purchase Invoice", r.posting_date, ctx, r.supplier, "Supplier")
		c = x["c"]
		ccur = ctx.ccur[c]
		ex = exact_rate(r.conversion_rate, r.currency, ccur, ds(r.posting_date))
		imp = None
		for t in taxes.get(r.name, []):
			m = IMPORT_VAT.match(cstr(t.description))
			if m:
				base = flt(m.group(2).replace(",", ""))
				imp = {"mode": m.group(1), "base": num(base), "vat": num(r2(base * vat_rate[c] / 100))}
		if imp:
			x["impVat"] = imp
		lines = []
		for i in rows:
			l = plain_line(i)
			src = ctx.pr_lines.get(i.pr_detail)
			if src:
				for k in ("wh", "valRate", "batches", "serials"):
					if src.get(k) is not None:
						l[k] = src[k]
				ctx.pi_from_pr = getattr(ctx, "pi_from_pr", [])
				ctx.pi_from_pr.append((r.creation, l, i.pr_detail))
			elif i.warehouse:
				l["wh"] = wh(i.warehouse)
			lines.append(l)
		x["lines"] = lines
		vat = r2(sum(flt(t.tax_amount) * (1 if t.add_deduct_tax != "Deduct" else -1) for t in taxes.get(r.name, [])
					 if not IMPORT_VAT.match(cstr(t.description)) and not cstr(t.description).startswith("Import VAT")))
		money(x, r.net_total, vat, r2(flt(r.net_total) + vat), r.currency, ex)
		x["status"] = "Unpaid"
		base_grand = flt(r.base_grand_total)
		out_base = r2(r.outstanding_amount)
		x["outstanding"] = r2(out_base * x["grand"] / base_grand) if base_grand else out_base
		if abs(x["outstanding"] - x["grand"]) < 0.02 and abs(out_base - base_grand) < 0.01:
			x["outstanding"] = x["grand"]
		x["outstandingBase"] = out_base
		x["due"] = ds(r.due_date)
		pr = next((i.purchase_receipt for i in rows if i.purchase_receipt), None)
		if pr:
			x["from"] = pr
		x["wh"] = next((l["wh"] for l in lines if l.get("wh")), ctx.pr_wh.get(pr) or ctx.main_wh.get(c))
		rem = cstr(r.remarks).strip()
		if rem and rem != "No Remarks":
			x["remarks"] = rem
		x["internal"] = r.supplier in ctx.internal_supplier
		x["status"] = "Draft" if r.docstatus == 0 else "Cancelled" if r.docstatus == 2 else invoice_status(x, ctx.today)
		ctx.pi[r.name] = x
		ctx.add(x, r.creation)


def purchase_returns(ctx):
	for x, key in getattr(ctx, "returns", []):
		pr = x.pop("_return_against_pr", None)
		inv = ctx.pi_of_pr.get(pr)
		if inv:
			x["invoice"] = inv
		inv_doc = ctx.pi.get(inv)
		if x["type"] == "Purchase Return":
			m = re.match(r"Return order (\S+): ", x.get("remarks") or "")
			x["from"] = m.group(1) if m else inv
			if inv_doc is not None:
				x["internal"] = inv_doc.get("internal", False)
				if inv_doc.get("impVat"):
					netb = r2(x["net"] * x["ex"])
					share = netb / inv_doc["impVat"]["base"] if inv_doc["impVat"]["base"] else 0
					x["impVat"] = {"mode": inv_doc["impVat"]["mode"], "base": netb, "vat": r2(inv_doc["impVat"]["vat"] * share)}
			if m and inv:
				ctx.link(inv, x["no"], key)
		else:
			x["from"] = inv
		ctx.add(x, key)


def landed_costs(ctx):
	items = grouped("Landed Cost Item", "item_code, qty, rate, amount, applicable_charges, receipt_document, purchase_receipt_item")
	recs = grouped("Landed Cost Purchase Receipt", "receipt_document")
	charges = grouped("Landed Cost Taxes and Charges", "description, amount")
	landed_so_far = defaultdict(float)
	history = defaultdict(list)  # receipt row -> [(creation, landed so far)]
	for r in sql("""select name, company, posting_date, docstatus, ltf_remarks, owner, creation
		from `tabLanded Cost Voucher` order by creation, name"""):
		x = head(r, "Landed Cost Voucher", r.posting_date, ctx)
		ch = [{"desc": t.description, "amount": num(r2(t.amount))} for t in charges.get(r.name, [])]
		total = r2(sum(c["amount"] for c in ch))
		money(x, total, 0, total, ctx.ccur[x["c"]], 1)
		x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
		x["receipts"] = [p.receipt_document for p in recs.get(r.name, [])]
		x["charges"] = ch
		if r.ltf_remarks:
			x["remarks"] = r.ltf_remarks
		lines = []
		for i in items.get(r.name, []):
			src = dict(ctx.pr_lines.get(i.purchase_receipt_item) or {"item": i.item_code, "qty": num(i.qty), "uom": None, "cf": 1, "rate": num(i.rate)})
			src.pop("landed", None)
			landed_so_far[i.purchase_receipt_item] = r2(landed_so_far[i.purchase_receipt_item] + flt(i.applicable_charges))
			src["landed"] = num(landed_so_far[i.purchase_receipt_item])
			history[i.purchase_receipt_item].append((r.creation, landed_so_far[i.purchase_receipt_item]))
			src["amount"] = src["landed"]
			lines.append(src)
		x["lines"] = lines
		ctx.add(x, r.creation)
	for row, v in landed_so_far.items():
		if row in ctx.pr_lines and v:
			ctx.pr_lines[row]["landed"] = num(v)
	# an invoice copies its receipt's lines as they were when it was made
	for key, l, row in getattr(ctx, "pi_from_pr", []):
		before = [v for k, v in history.get(row, []) if str(k) < str(key)]
		if before:
			l["landed"] = num(before[-1])


# ---------------------------------------------------------------------------------------------
# stock


def stock_entries(ctx):
	items = grouped("Stock Entry Detail", """name, item_code, qty, transfer_qty, uom, conversion_factor, basic_rate, basic_amount,
		amount, s_warehouse, t_warehouse, expense_account, cost_center, batch_no, serial_no""")
	reason = {r.name: r.ltf_reason for r in sql("select name, ltf_reason from `tabStock Entry` where ifnull(ltf_reason, '') != ''")} \
		if frappe.get_meta("Stock Entry").has_field("ltf_reason") else {}
	for r in sql("""select name, company, posting_date, purpose, stock_entry_type, docstatus, remarks, owner, creation
		from `tabStock Entry` order by creation, name"""):
		rows = items.get(r.name, [])
		x = head(r, "Stock Entry", r.posting_date, ctx)
		lines = []
		exp = None
		for i in rows:
			cf = flt(i.conversion_factor or 1)
			l = {"item": i.item_code, "qty": num(i.qty), "rate": num(r2(flt(i.basic_rate) * cf)), "uom": i.uom, "cf": num(cf),
				 "amount": num(r2(i.basic_amount))}
			if i.s_warehouse:
				l["wh"] = wh(i.s_warehouse)
			if i.t_warehouse:
				l["toWh"] = wh(i.t_warehouse)
			l["valRate"] = num(r2(i.basic_rate))
			stock_bits(l, ctx, i, "Outward" if i.s_warehouse else "Inward")
			lines.append(l)
			exp = exp or (i.expense_account, i.cost_center)
		x["lines"] = lines
		if r.purpose == "Repack":  # a conversion: what is consumed shows negative, and the entry is worth what went in
			for l in lines:
				if l.get("wh") and not l.get("toWh"):
					l["amount"] = num(-l["amount"])
			net = r2(-sum(l["amount"] for l in lines if l["amount"] < 0))
		else:
			net = r2(sum(l["amount"] for l in lines))
		money(x, net, 0, net, ctx.ccur[x["c"]], 1)
		x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
		purpose = r.purpose
		code = acct(exp[0]) if exp and exp[0] else None
		if purpose == "Material Issue" and code not in ("5200", "5300"):
			purpose = "Consumable Issue"
		elif purpose == "Repack":
			purpose = "Conversion"
		elif purpose == "Material Receipt":
			purpose = "Material Receipt"
		x["purpose"] = purpose
		x["wh"] = next((l["wh"] for l in lines if l.get("wh")), next((l.get("toWh") for l in lines), None))
		rem = cstr(r.remarks).strip()
		if purpose == "Material Issue" and code == "5300":
			x["reason"] = reason.get(r.name) or (rem.split(" ")[0] if rem else "Damaged")
		if purpose == "Consumable Issue":
			x["expAccount"] = code
			x["cc"] = cc(exp[1])
		if rem:
			x["remarks"] = rem
		ctx.add(x, r.creation)


def stock_reconciliations(ctx):
	items = grouped("Stock Reconciliation Item", "item_code, warehouse, qty, valuation_rate, current_qty, current_valuation_rate, amount_difference")
	for r in sql("""select name, company, posting_date, purpose, docstatus, workflow_state, ltf_remarks, owner, creation
		from `tabStock Reconciliation` order by creation, name"""):
		if r.purpose == "Opening Stock" or "-OPEN-" in r.name:
			continue
		if prefix(r.name) == "STE":  # a revaluation: the demo files it as a stock entry
			revaluation(r, items.get(r.name, []), ctx)
			continue
		x = head(r, "Stock Reconciliation", r.posting_date, ctx)
		lines = []
		for i in items.get(r.name, []):
			diff = r2(flt(i.qty) - flt(i.current_qty))
			rate = r2(i.valuation_rate)
			lines.append({"item": i.item_code, "qty": num(abs(diff)), "uom": ctx.stock_uom.get(i.item_code), "cf": 1, "rate": num(rate),
						  "amount": num(r2(diff * rate)), "wh": wh(i.warehouse), "counted": num(i.qty), "diff": num(diff), "valRate": num(rate)})
		x["lines"] = lines
		net = r2(sum(l["amount"] for l in lines))
		money(x, net, 0, net, ctx.ccur[x["c"]], 1)
		x["net"] = x["grand"] = net
		x["status"] = workflow_status(r)
		x["wh"] = lines[0]["wh"] if lines else None
		if r.docstatus == 1:
			x["posted"] = True
		if r.ltf_remarks:
			x["remarks"] = r.ltf_remarks
		if r.name in ctx.approval_of:
			x["approval"] = ctx.approval_of[r.name]
		ctx.add(x, r.creation)


def revaluation(r, rows, ctx):
	"""A new valuation rate on the stock in hand (an ERPNext stock reconciliation under a stock entry number)."""
	x = head(r, "Stock Entry", r.posting_date, ctx)
	qty = r2(sum(flt(i.qty) for i in rows))
	old = r2(sum(flt(i.current_qty) * flt(i.current_valuation_rate) for i in rows) / qty) if qty else 0
	diff = r2(sum(flt(i.amount_difference) for i in rows))
	i = rows[0] if rows else frappe._dict()
	x["lines"] = [{"item": i.item_code, "qty": num(qty), "uom": ctx.stock_uom.get(i.item_code), "cf": 1, "rate": num(r2(i.valuation_rate)),
				   "amount": num(diff), "wh": wh(i.warehouse), "valRate": num(old)}] if rows else []
	money(x, diff, 0, diff, ctx.ccur[x["c"]], 1)
	x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
	x["purpose"] = "Revaluation"
	x["wh"] = wh(i.warehouse) if rows else None
	if r.ltf_remarks:
		x["remarks"] = r.ltf_remarks
	ctx.add(x, r.creation)


# ---------------------------------------------------------------------------------------------
# payments and journals


AUTO_PE_REMARK = re.compile(r"^Amount \S+ [\d,.]+ (received from|paid to|transferred from) ")


def payment_entries(ctx):
	refs = grouped("Payment Entry Reference", "reference_doctype, reference_name, allocated_amount, payment_request")
	inv = {}
	for dt in ("Sales Invoice", "Purchase Invoice"):
		for r in sql(f"select name, grand_total, base_grand_total from `tab{dt}`"):
			inv[r.name] = r
	for r in sql("""select name, company, posting_date, payment_type, party_type, party, paid_from, paid_to, paid_amount,
		received_amount, mode_of_payment, reference_no, docstatus, remarks, custom_remarks, owner, creation
		from `tabPayment Entry` order by creation, name"""):
		pre = prefix(r.name)
		if pre in ("CHQ", "LNV"):
			continue
		c = co(r.company)
		ccur = ctx.ccur[c]
		rem = cstr(r.remarks).strip() if r.custom_remarks or not AUTO_PE_REMARK.match(cstr(r.remarks)) else ""
		if r.payment_type == "Internal Transfer":
			x = head(r, "Cash Transfer", r.posting_date, ctx)
			money(x, r.paid_amount, 0, r.paid_amount, ccur, 1)
			x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
			x["account"], x["toAccount"] = acct(r.paid_from), acct(r.paid_to)
			if r.reference_no and r.reference_no != r.name:
				x["ref"] = r.reference_no
			title = f"{ctx.coa_name.get(x['account'], x['account'])} → {ctx.coa_name.get(x['toAccount'], x['toAccount'])}"
			x["title"] = title
			rest = rem[len(title):].lstrip(".").strip() if rem.startswith(title) else rem
			if rest:
				x["remarks"] = rest
			ctx.add(x, r.creation)
			continue
		if r.party_type not in ("Customer", "Supplier"):
			continue
		x = head(r, "Payment Entry", r.posting_date, ctx, r.party, r.party_type)
		receive = r.payment_type == "Receive"
		cur, ex = ccur, 1
		if not receive:
			sc = ctx.supplier_currency.get(r.party)
			if sc and sc != ccur:
				cur, ex = sc, rate_on(sc, ccur, ds(r.posting_date))
		amount = flt(r.received_amount if receive else r.paid_amount)
		rr = []
		for f in refs.get(r.name, []):
			i = inv.get(f.reference_name)
			amt = flt(f.allocated_amount)
			if i and flt(i.base_grand_total) and abs(flt(i.grand_total) - flt(i.base_grand_total)) > 0.005:
				amt = amt * flt(i.grand_total) / flt(i.base_grand_total)
			rr.append({"no": f.reference_name, "amount": num(r2(amt))})
		grand = r2(amount / ex) if ex != 1 else r2(amount)
		if ex != 1 and rr:
			alloc = r2(sum(f["amount"] for f in rr))
			if abs(alloc - grand) < 0.05:
				grand = alloc
		money(x, grand, 0, grand, cur, ex)
		x["status"] = "Submitted" if r.docstatus == 1 else ("Draft" if r.docstatus == 0 else "Cancelled")
		x["refs"] = rr
		x["account"] = acct(r.paid_to if receive else r.paid_from)
		x["mode"] = r.mode_of_payment
		if r.reference_no and r.reference_no != r.name:
			x["ref"] = r.reference_no
		x["payType"] = "Receive" if receive else "Pay"
		if rem:
			x["remarks"] = rem
		preq = next((f.payment_request for f in refs.get(r.name, []) if f.payment_request), None)
		if preq:
			x["from"] = preq
		ctx.add(x, r.creation)
		for f in rr:
			ctx.link(f["no"], r.name, r.creation)


def payment_requests(ctx):
	for r in sql("""select name, company, transaction_date, party_type, party, reference_name, grand_total, currency, status,
		docstatus, workflow_state, message, owner, creation from `tabPayment Request` order by creation, name"""):
		x = head(r, "Payment Request", r.transaction_date, ctx, r.party, r.party_type)
		ccur = ctx.ccur[x["c"]]
		ex = rate_on(r.currency, ccur, ds(r.transaction_date)) if r.currency != ccur else 1
		money(x, r.grand_total, 0, r.grand_total, r.currency, ex)
		state = r.workflow_state or ""
		if r.status == "Paid":
			x["status"] = "Paid"
		elif state in ("Pending Approval", "Rejected"):
			x["status"] = state
		elif state == "Approved" or r.docstatus == 1:
			x["status"] = "Approved"
		else:
			x["status"] = "Draft"
		x["refs"] = [{"no": r.reference_name, "amount": num(r2(r.grand_total))}]
		x["account"] = "1120"
		if r.message:
			x["remarks"] = r.message
		if r.name in ctx.approval_of:
			x["approval"] = ctx.approval_of[r.name]
		ctx.add(x, r.creation)


def journal_entries(ctx):
	rows = grouped("Journal Entry Account", """account, debit_in_account_currency dr, credit_in_account_currency cr, party_type,
		party, cost_center, reference_type, reference_name""")
	for r in sql("""select name, company, posting_date, voucher_type, title, user_remark, total_debit, docstatus,
		workflow_state, owner, creation from `tabJournal Entry` order by creation, name"""):
		pre = prefix(r.name)
		if pre in HR_JE_PREFIXES or pre == "PPV" or r.voucher_type == "Opening Entry" or "-OPEN-" in r.name:
			continue  # (PPV-: a purchase invoice's price difference, shown on the invoice: ledgers.Labels)
		acc = rows.get(r.name, [])
		if any(a.reference_type in ("Payroll Entry", "Salary Slip", "Expense Claim", "Employee Advance") for a in acc):
			continue
		typ = {"EXP": "Expense Voucher", "PPE": "Prepaid Expense", "RBT": "Rebate Note"}.get(pre, "Journal Entry")
		x = head(r, typ, r.posting_date, ctx)
		c = x["c"]
		ccur = ctx.ccur[c]
		title = cstr(r.title)
		remark = cstr(r.user_remark).strip()
		status = workflow_status(r)
		if typ == "Journal Entry":
			je = []
			for a in acc:
				row = {"a": acct(a.account), "dr": num(r2(a.dr)), "cr": num(r2(a.cr))}
				if a.party and a.party_type in ("Customer", "Supplier"):
					row["party"], row["pt"] = a.party, a.party_type
				if a.cost_center and a.cost_center not in ctx.head_office:
					row["cc"] = cc(a.cost_center)
				je.append(row)
			money(x, r.total_debit, 0, r.total_debit, ccur, 1)
			x["status"] = status
			x["je"] = je
			x["title"] = title
			x["posted"] = r.docstatus == 1
			if remark and remark != title:
				x["remarks"] = remark
			m = re.match(r"Released from (\S+)$", remark)
			if m:
				x["from"] = m.group(1)
			if r.name in ctx.approval_of:
				x["approval"] = ctx.approval_of[r.name]
			ctx.add(x, r.creation)
			continue
		credit = next((a for a in acc if flt(a.cr) and acct(a.account) in ("1110", "1120", "1130")), None)
		if typ == "Expense Voucher":
			payee = title[len("Expense: "):] if title.startswith("Expense: ") else title
			exp_row = next((a for a in acc if flt(a.dr) and acct(a.account) != "1400"), None)
			tax = r2(sum(flt(a.dr) for a in acc if acct(a.account) == "1400"))
			net = r2(flt(exp_row.dr)) if exp_row else 0
			money(x, net, tax, r2(net + tax), ccur, 1)
			x["status"] = status
			x["account"] = acct(credit.account) if credit else None
			x["expAccount"] = acct(exp_row.account) if exp_row else None
			x["payee"] = payee
			m = re.match(r"^(.*?): " + re.escape(payee) + r"\. ?(.*?)(?: \(against (\S+)\))?$", remark, re.S)
			if m:
				x["category"] = m.group(1)
				if m.group(3):
					x["against"] = x["from"] = m.group(3)
				if m.group(2).strip():
					x["remarks"] = m.group(2).strip()
			if exp_row and exp_row.cost_center and exp_row.cost_center not in ctx.head_office:
				x["cc"] = cc(exp_row.cost_center)
			x["title"] = payee
		elif typ == "Prepaid Expense":
			tax = r2(sum(flt(a.dr) for a in acc if acct(a.account) == "1400"))
			net = r2(sum(flt(a.dr) for a in acc if acct(a.account) == "1500"))
			money(x, net, tax, r2(net + tax), ccur, 1)
			x["status"] = "Active"
			x["title"] = title[len("Prepaid: "):] if title.startswith("Prepaid: ") else title
			x["account"] = acct(credit.account) if credit else None
			m = re.match(r"Prepaid to (.*?), released to (\S+) monthly\. Schedule: (.*)$", remark, re.S)
			if m:
				x["expAccount"] = m.group(2)
				x["payee"] = m.group(1)
				x["schedule"] = [{"d": d, "amount": num(flt(a.replace(",", "")))} for d, a in re.findall(r"(\d{4}-\d{2}-\d{2}): ([\d,]+\.\d+)", m.group(3))]
			ctx.prepaid = getattr(ctx, "prepaid", [])
			ctx.prepaid.append(x)
		elif typ == "Rebate Note":
			net = r2(sum(flt(a.dr) for a in acc if acct(a.account) == "4250"))
			tax = r2(sum(flt(a.dr) for a in acc if acct(a.account) == "2200"))
			party = next((a.party for a in acc if a.party), None)
			x["party"], x["pt"] = party, "Customer"
			money(x, net, tax, r2(net + tax), ccur, 1)
			x["status"] = status
			m = re.match(r"^(.*) \(scheme (\S+)\)$", remark, re.S)
			if m:
				x["scheme"] = m.group(2)
				x["remarks"] = m.group(1)
			elif remark:
				x["remarks"] = remark
			x["refs"] = [{"no": a.reference_name, "amount": num(r2(a.cr))} for a in acc if a.reference_name and flt(a.cr)]
			x["title"] = title
			for f in x["refs"]:
				ctx.link(f["no"], r.name, r.creation)
		ctx.add(x, r.creation)


def prepaid_schedules(ctx):
	by_from = defaultdict(list)
	for x in ctx.docs:
		if x["type"] == "Journal Entry" and x.get("from", "").startswith("PPE-"):
			by_from[x["from"]].append(x)
	for p in getattr(ctx, "prepaid", []):
		rel = by_from.get(p["no"], [])
		for je in rel:
			m = re.match(r"Prepaid release (\d+)/", je.get("title") or "")
			if m and p.get("schedule") and int(m.group(1)) <= len(p["schedule"]):
				p["schedule"][int(m.group(1)) - 1]["je"] = je["no"]
		if p.get("schedule") and all(s.get("je") for s in p["schedule"]):
			p["status"] = "Completed"


# ---------------------------------------------------------------------------------------------
# relations the engine keeps on the source documents


def statuses_from_relations(ctx):
	idx = {x["no"]: x for x in ctx.docs}
	# a supplier quotation turned into an order, an RFQ with its quotations
	for x in ctx.docs:
		if x["type"] == "Supplier Quotation" and x.get("from") in idx:
			rfq = idx[x["from"]]
			rfq.setdefault("quotes", []).append(x["no"])
	for x in ctx.docs:
		if x["type"] == "Request for Quotation":
			if len(x.get("quotes") or []) >= (len(x.get("suppliers") or []) or 1):
				x["status"] = "Quotes Received"
			if x.get("from") in idx and idx[x["from"]]["status"] == "Pending":
				idx[x["from"]]["status"] = "RFQ Sent"
	for x in ctx.docs:
		src = idx.get(x.get("from"))
		if x["type"] == "Purchase Order" and src and src["type"] == "Material Request" and x["status"] != "Cancelled":
			src["status"] = "Ordered"  # the engine marks the request ordered as soon as the order is raised
	for x in ctx.docs:
		if x["type"] == "Purchase Order" and x.get("from") in idx and idx[x["from"]]["type"] == "Supplier Quotation":
			sq = idx[x["from"]]
			sq["status"] = "Ordered"
			rfq = idx.get(sq.get("from"))
			key = ctx.order[x["no"]]
			if rfq:
				rfq["status"] = "Completed"
				ctx.link(rfq["no"], x["no"], key)
				mr = idx.get(rfq.get("from"))
				if mr:
					mr["status"] = "Ordered"
					ctx.link(mr["no"], x["no"], key)
	# an invoice from a delivery note also links the order; a purchase invoice from a receipt, the purchase order
	for x in ctx.docs:
		src = idx.get(x.get("from"))
		if not src:
			continue
		if x["type"] == "Sales Invoice" and not x.get("isReturn") and src["type"] == "Delivery Note" and src.get("from"):
			ctx.link(src["from"], x["no"], ctx.order[x["no"]])
		if x["type"] == "Purchase Invoice" and src["type"] == "Purchase Receipt" and src.get("from"):
			ctx.link(src["from"], x["no"], ctx.order[x["no"]])
	# payment requests paid by a payment entry
	for x in ctx.docs:
		if x["type"] == "Payment Entry" and x.get("from") in idx and idx[x["from"]]["type"] == "Payment Request":
			idx[x["from"]]["status"] = "Paid"
			ctx.twice.add((x["from"], x["no"]))  # the engine lists the payment twice: made from the request, then released
	# a return order received (its credit note) or dispatched (its purchase return): "Return order SRO-…: reason"
	for x in ctx.docs:
		m = RETURN_ORDER.match(x.get("remarks") or "")
		ro = idx.get(m.group(1)) if m else None
		if not ro or ro["type"] not in ("Sales Return Order", "Purchase Return Order"):
			continue
		if ro["status"] in ("To Receive", "To Dispatch"):
			ro["status"] = "Completed"
		if x["type"] == "Purchase Return":
			x["from"] = ro["no"]
		ctx.link(ro["no"], x["no"], ctx.order[x["no"]])


RETURN_ORDER = re.compile(r"^(?:Debit note: )?Return order ((?:SRO|PRO)-[A-Z]{2}-\d{2}-\d{5}): ")


def fill_links(ctx):
	for no, pairs in ctx.links.items():
		x = ctx.index.get(no)
		if not x:
			continue
		seen = []
		for _key, n in sorted(pairs, key=lambda p: (str(p[0]), p[1])):
			if n not in seen:
				seen.append(n)
				if (no, n) in ctx.twice:
					seen.append(n)
		x["links"] = seen


# ---------------------------------------------------------------------------------------------


def export_docs(today, approval_of=None):
	ctx = Ctx(today, approval_of)
	for step in (quotations, sales_orders, delivery_notes, sales_invoices, material_requests, rfqs, supplier_quotations,
				 purchase_orders, purchase_receipts, purchase_invoices, purchase_returns, landed_costs, stock_entries,
				 stock_reconciliations, payment_entries, payment_requests, journal_entries):
		step(ctx)
	prepaid_schedules(ctx)
	ctx.index = {x["no"]: x for x in ctx.docs}
	statuses_from_relations(ctx)
	fill_links(ctx)
	ctx.docs.sort(key=lambda x: (str(ctx.order[x["no"]]), x["no"]))
	for x in ctx.docs:
		for k in [k for k, v in x.items() if v is None]:
			del x[k]
	return ctx.docs
