"""General ledger, stock ledger and bins in the engine's shape (core.ts GLRow, SLE, Bin), read from ERPNext.

Each ERPNext GL Entry / Stock Ledger Entry becomes one engine row. Rows are labelled the way the engine labels
them: by the engine's document type (an advance invoice's rows are "Advance Invoice", an expense voucher's
"Expense Voucher"), HR vouchers by what they are (payroll accruals "Payroll Entry" under the payrun's number,
salary and social-insurance payments "Salary Payment", loan disbursements "Employee Loan"), the opening balances
"Opening" under OPEN-<c>-2025, and the goods side of a credit note (DNR-...) under the credit note itself.

ERPNext posts landed costs on the receipt they revalue; the engine posts them on the landed cost voucher, on its
own date. The receipt's landed-cost rows are moved to the voucher here, so a voucher shows its own entries.

Row ids are the ERPNext names read as base-36 numbers: stable from one export to the next (bank clearing is
keyed on them) and below 2**53.
"""

from collections import defaultdict

import frappe
from frappe.utils import flt

from lifetime_fitness.ltf_state.common import acct, cc, co, r2, wh
from lifetime_fitness.ltf_state.docs import PREFIX_TYPE, num, prefix, sql

HR_TYPES = ("Payroll Entry", "Salary Payment", "Expense Claim", "Employee Loan")


def row_id(name):
	try:
		return int(name, 36)
	except ValueError:
		return abs(hash(name)) % (2**52)


class Labels:
	"""ERPNext voucher -> (engine voucher type, engine voucher number, sort key)."""

	def __init__(self):
		self.payroll_of = {r.parent: r.reference_name for r in sql(
			"""select parent, reference_name from `tabJournal Entry Account`
			where reference_type = 'Payroll Entry' and ifnull(reference_name, '') != ''""")}
		self.created = {}
		for dt in ("Sales Invoice", "Purchase Invoice", "Payment Entry", "Journal Entry", "Delivery Note", "Purchase Receipt",
				   "Stock Entry", "Stock Reconciliation", "Period Closing Voucher", "Expense Claim", "Landed Cost Voucher"):
			for r in sql(f"select name, creation from `tab{dt}`"):
				self.created[(dt, r.name)] = str(r.creation)

	def __call__(self, voucher_type, voucher_no):
		pre = prefix(voucher_no)
		key = self.created.get((voucher_type, voucher_no), "")
		if "-OPEN-" in voucher_no:
			c = voucher_no.split("-")[1]
			return "Opening", f"OPEN-{c}-{voucher_no.rsplit('-', 1)[1]}", key
		if voucher_type == "Period Closing Voucher":
			return "Period Closing Voucher", voucher_no, key
		if voucher_type == "Expense Claim":
			return "Expense Claim", voucher_no, key
		if voucher_type == "Journal Entry":
			if pre == "PPV":  # the price difference of a purchase invoice, cleared to cost of sales with it
				return "Purchase Invoice", "PINV-" + voucher_no.split("-", 1)[1], key
			if pre in ("SIP", "SPAY"):
				return "Salary Payment", voucher_no, key
			if voucher_no in self.payroll_of:
				return "Payroll Entry", self.payroll_of[voucher_no], key
		if voucher_type == "Payment Entry" and pre == "LNV":
			return "Employee Loan", voucher_no, key
		if voucher_type == "Delivery Note" and pre == "DNR":
			return "Sales Invoice", "SINV-" + voucher_no.split("-", 1)[1], key
		if pre in PREFIX_TYPE:
			return PREFIX_TYPE[pre], voucher_no, key
		return voucher_type, voucher_no, key


# ---------------------------------------------------------------------------------------------
# general ledger


def export_gl(labels=None):
	labels = labels or Labels()
	head_office = set(frappe.get_all("Company", pluck="cost_center"))
	rows = sql("""select name, company, posting_date, account, debit, credit, voucher_type, voucher_no, party_type, party,
		cost_center, remarks, creation from `tabGL Entry` where is_cancelled = 0 and (debit != 0 or credit != 0)""")
	lcv_moves = landed_cost_moves()
	out = []
	for g in rows:
		c = co(g.company)
		if not c:
			continue
		vt, vn, key = labels(g.voucher_type, g.voucher_no)
		a = acct(g.account)
		x = {"id": row_id(g.name), "c": c, "d": str(g.posting_date), "vt": vt, "vn": vn, "a": a, "dr": num(r2(g.debit)), "cr": num(r2(g.credit))}
		if g.party and g.party_type in ("Customer", "Supplier"):
			x["party"], x["pt"] = g.party, g.party_type
		hr = vt in HR_TYPES
		if hr and g.remarks and g.remarks != "No Remarks":
			x["remark"] = g.remarks
		if g.cost_center and a and a[:1] in "4567" and (hr or vt in ("Expense Voucher", "Stock Entry")) and (hr or g.cost_center not in head_office):
			x["cc"] = cc(g.cost_center)
		out.append((key, g.creation, x))
	out = move_landed_costs(out, lcv_moves, labels)
	# in the order the rows were made (setup/finalize.sequence gives the demo's rows the demo's order)
	out.sort(key=lambda t: (str(t[1]), t[0], t[2]["id"]))
	return net_rows([x for _k, _c, x in out])


def net_rows(rows):
	"""One row per voucher, account, party and cost centre, as the engine posts them: ERPNext splits a payment's
	receivable line per invoice it settles, payroll's liabilities per component, the opening equity per source."""
	merged = {}
	out = []
	for x in rows:
		k = (x["vt"], x["vn"], x["a"], x.get("party"), x.get("cc"))
		if x["vt"] == "Journal Entry":  # a journal keeps its rows as written (a revaluation has one per invoice)
			k = k + (x["id"],)
		m = merged.get(k)
		if m is None:
			merged[k] = x
			x["_net"] = flt(x["dr"]) - flt(x["cr"])
			out.append(x)
			continue
		m["_net"] += flt(x["dr"]) - flt(x["cr"])
		if not m.get("remark") and x.get("remark"):
			m["remark"] = x["remark"]
	res = []
	for x in out:
		n = r2(x.pop("_net"))
		if not n:
			continue
		x["dr"], x["cr"] = (num(n), 0) if n > 0 else (0, num(-n))
		res.append(x)
	return res


def landed_cost_moves():
	"""Per purchase receipt: the landed cost vouchers that revalued it, with their date and amount."""
	moves = defaultdict(list)
	for r in sql("""select l.name, l.posting_date, l.company, min(i.creation) creation, i.receipt_document, sum(i.applicable_charges) amount
		from `tabLanded Cost Voucher` l join `tabLanded Cost Item` i on i.parent = l.name
		where l.docstatus = 1 and i.receipt_document_type = 'Purchase Receipt'
		group by l.name, i.receipt_document order by min(i.creation)"""):
		moves[r.receipt_document].append(r)
	return moves


def move_landed_costs(out, moves, labels):
	"""Take the landed-cost part off each revalued receipt's stock and expenses-included-in-valuation rows and
	post it on the landed cost voucher, on the voucher's date."""
	if not moves:
		return out
	by_vn = defaultdict(list)
	for t in out:
		if t[2]["vt"] == "Purchase Receipt" and t[2]["vn"] in moves:
			by_vn[t[2]["vn"]].append(t)
	extra = []
	for pr, lcvs in moves.items():
		rows = by_vn.get(pr)
		if not rows:
			continue
		stock = next((t[2] for t in rows if t[2]["a"] == "1300" and t[2]["dr"]), None)
		landed = [t[2] for t in rows if t[2]["a"] == "2300" and t[2]["cr"]]
		if not stock or not landed:
			continue
		total = r2(sum(flt(l.amount) for l in lcvs))
		left = r2(sum(x["cr"] for x in landed))
		if abs(left - total) > 0.05:
			continue
		stock["dr"] = num(r2(stock["dr"] - total))
		for x in landed:
			x["cr"] = 0
		for l in lcvs:
			amt = num(r2(l.amount))
			_vt, _vn, key = labels("Landed Cost Voucher", l.name)
			base = {"c": stock["c"], "d": str(l.posting_date), "vt": "Landed Cost Voucher", "vn": l.name}
			extra.append((key, l.creation, {"id": row_id(l.name) * 4 % (2**52) + 1, **base, "a": "1300", "dr": amt, "cr": 0}))
			extra.append((key, l.creation, {"id": row_id(l.name) * 4 % (2**52) + 2, **base, "a": "2300", "dr": 0, "cr": amt}))
	kept = [t for t in out if t[2]["dr"] or t[2]["cr"]]
	return kept + extra


# ---------------------------------------------------------------------------------------------
# stock ledger and bins


def bundle_entries():
	ent = defaultdict(list)
	for e in sql("""select e.parent, e.batch_no, e.serial_no, e.qty from `tabSerial and Batch Entry` e
		join `tabSerial and Batch Bundle` b on b.name = e.parent where b.docstatus = 1 and b.is_cancelled = 0
		order by e.parent, e.idx"""):
		ent[e.parent].append(e)
	return ent


def export_sle(labels=None):
	labels = labels or Labels()
	ent = bundle_entries()
	out = []
	reval = {}
	for s in sql("""select name, company, posting_date, item_code, warehouse, actual_qty, incoming_rate, valuation_rate,
		stock_value_difference, qty_after_transaction, stock_value, voucher_type, voucher_no, serial_and_batch_bundle,
		batch_no, serial_no, creation, posting_time from `tabStock Ledger Entry` where is_cancelled = 0 order by posting_date, posting_time, creation, name"""):
		c = co(s.company)
		if not c:
			continue
		vt, vn, key = labels(s.voucher_type, s.voucher_no)
		qty = flt(s.actual_qty)
		val = r2(s.stock_value_difference)
		if qty > 0:
			rate = r2(s.incoming_rate) if flt(s.incoming_rate) else r2(val / qty)
		elif qty < 0:
			rate = r2(abs(val / qty))
		else:
			rate = r2(s.valuation_rate)
		x = {"id": row_id(s.name), "d": str(s.posting_date), "c": c, "item": s.item_code, "wh": wh(s.warehouse), "qty": num(qty),
			 "rate": num(rate), "val": num(val), "vt": vt, "vn": vn, "balQty": num(s.qty_after_transaction), "balVal": num(r2(s.stock_value))}
		if s.voucher_type == "Stock Reconciliation" and vt == "Stock Entry":  # a revaluation: one row per item, its quantity unchanged
			m = reval.get((vn, s.item_code, s.warehouse))
			if m:
				m["qty"] = num(r2(flt(m["qty"]) + qty))
				m["val"] = num(r2(flt(m["val"]) + val))
				if qty > 0:
					m["rate"] = num(rate)
				m["balQty"], m["balVal"] = x["balQty"], x["balVal"]
				continue
			reval[(vn, s.item_code, s.warehouse)] = x
			out.append((key, str(s.posting_date), str(s.posting_time), str(s.creation), x))
			continue
		batches, serials = [], []
		for e in ent.get(s.serial_and_batch_bundle, []):
			if e.batch_no:
				batches.append((e.batch_no, abs(flt(e.qty))))
			if e.serial_no:
				serials.append(e.serial_no)
		if not batches and s.batch_no:
			batches.append((s.batch_no, abs(qty)))
		if not serials and s.serial_no:
			serials = [n for n in s.serial_no.split("\n") if n.strip()]
		if batches:
			x["batch"] = ", ".join(b for b, _q in batches) if qty > 0 else ", ".join(f"{b} ({num(q)})" for b, q in batches)
		if serials:
			x["serials"] = serials
		out.append((key, str(s.posting_date), str(s.posting_time), str(s.creation), x))
	out += landed_cost_rows(out, labels)
	# a stock reconciliation states the new balance; its quantity is the change from the balance before it, in posting order
	out.sort(key=lambda t: (t[1], t[2], t[3]))
	bal = {}
	for x in (t[-1] for t in out):
		if "_landed" in x:
			continue
		k = (x["c"], x["wh"], x["item"])
		if not x["qty"] and x["vt"] in ("Stock Reconciliation", "Opening") and x["balQty"] != bal.get(k, 0):
			x["qty"] = num(flt(x["balQty"]) - flt(bal.get(k, 0)))
			if x["qty"]:
				x["rate"] = num(r2(abs(flt(x["val"]) / flt(x["qty"]))))
		bal[k] = x["balQty"]
	# listed in the order the rows were made (setup/finalize.sequence gives the demo's rows the demo's order)
	out.sort(key=lambda t: (t[3], t[0], t[1], t[2]))
	bal, bal_val = {}, {}
	for x in (t[-1] for t in out):
		k = (x["c"], x["wh"], x["item"])
		lcv = x.pop("_landed", None)
		if lcv:  # the landed cost on what is still in stock, as the engine posts it: the rest went to cost of sales
			charges, received = lcv
			x["val"] = num(r2(charges * min(max(bal.get(k, 0), 0), received) / received)) if received else 0
			bal_val[k] = r2(bal_val.get(k, 0) + flt(x["val"]))
			x["balQty"], x["balVal"] = num(r2(bal.get(k, 0))), num(bal_val[k])
			continue
		# the engine's balance at that moment: everything made before it (ERPNext's own balances run in posting order,
		# so a back-dated entry would show the balance of its date, not the one the screens showed when it was made)
		bal[k] = bal.get(k, 0) + flt(x["qty"])
		bal_val[k] = r2(bal_val.get(k, 0) + flt(x["val"]))
		if abs(flt(x["balQty"]) - bal[k]) > 0.0001:  # back-dated: the balance when it was made
			x["balQty"], x["balVal"] = num(r2(bal[k])), num(bal_val[k])
		else:  # in order: ERPNext's own value balance (the running sum would carry every cent of valuation difference)
			bal_val[k] = flt(x["balVal"])
	return [t[-1] for t in out if t[-1]["vt"] != "Landed Cost Voucher" or flt(t[-1]["val"]) > 0]


def landed_cost_rows(out, labels):
	"""ERPNext adds a landed cost to the receipt it revalues (and reposts what came after); the engine leaves the
	receipt at its price and posts the cost on the voucher's date, on the stock still in hand. The receipt's rows
	give the cost back, and the voucher gets a row per item."""
	receipt_rows = defaultdict(list)
	for t in out:
		x = t[-1]
		if x["vt"] == "Purchase Receipt" and flt(x["qty"]) > 0:
			receipt_rows[(x["vn"], x["item"], x["wh"])].append(x)
	extra = []
	items = sql("""select l.name, l.posting_date, l.company, i.name row, i.item_code, i.receipt_document, i.applicable_charges,
		i.modified, p.warehouse, p.stock_qty, p.base_net_rate, p.conversion_factor from `tabLanded Cost Voucher` l join `tabLanded Cost Item` i on i.parent = l.name
		join `tabPurchase Receipt Item` p on p.name = i.purchase_receipt_item
		where l.docstatus = 1 and i.receipt_document_type = 'Purchase Receipt' and i.applicable_charges != 0
		order by i.modified, i.idx""")
	# the engine's share of each item: the voucher's charges by the receipt value of the line, rounded per line
	total, base = defaultdict(float), defaultdict(float)
	for r in items:
		total[r.name] += flt(r.applicable_charges)
		base[r.name] += flt(r.stock_qty) * r2(flt(r.base_net_rate) / (flt(r.conversion_factor) or 1))
	for r in items:
		c = co(r.company)
		w = wh(r.warehouse)
		weight = flt(r.stock_qty) * r2(flt(r.base_net_rate) / (flt(r.conversion_factor) or 1))
		share = r2(total[r.name] * weight / base[r.name]) if base[r.name] else 0
		charges = share if abs(share - flt(r.applicable_charges)) < 0.05 else flt(r.applicable_charges)
		rows = receipt_rows.get((r.receipt_document, r.item_code, w)) or []
		left = flt(r.applicable_charges)  # what ERPNext added to the receipt
		for x in rows:  # the receipt row(s) of this item: back to the price paid
			take = min(left, flt(x["val"])) if len(rows) > 1 else left
			price = r2(flt(r.base_net_rate) / (flt(r.conversion_factor) or 1))
			left_rate = r2((flt(x["val"]) - take) / flt(x["qty"]))
			x["rate"] = num(price if abs(price - left_rate) < 0.05 else left_rate)  # the price paid, as the engine values it
			x["val"] = num(r2(flt(x["rate"]) * flt(x["qty"])))
			left = r2(left - take)
			if left <= 0:
				break
		_vt, _vn, key = labels("Landed Cost Voucher", r.name)
		x = {"id": row_id(r.row), "d": str(r.posting_date), "c": c, "item": r.item_code, "wh": w, "qty": 0, "rate": 0, "val": 0,
			 "vt": "Landed Cost Voucher", "vn": r.name, "balQty": 0, "balVal": 0, "_landed": (charges, flt(r.stock_qty))}
		# its place: the items' `modified` (setup/finalize.landed_stock_order gives the demo's vouchers the demo's place)
		extra.append((key, str(r.posting_date), str(r.modified).split(" ")[-1], str(r.modified), x))
	return extra


def export_bins():
	batches = defaultdict(dict)
	meta = {r.name: r for r in sql("select name, expiry_date, manufacturing_date from `tabBatch`")}
	for e in sql("""select b.warehouse, b.item_code, e.batch_no, sum(e.qty) qty, min(b.creation) first
		from `tabSerial and Batch Entry` e join `tabSerial and Batch Bundle` b on b.name = e.parent
		where b.docstatus = 1 and b.is_cancelled = 0 and ifnull(e.batch_no, '') != ''
		group by b.warehouse, b.item_code, e.batch_no order by first"""):
		m = meta.get(e.batch_no) or frappe._dict()
		batches[(e.warehouse, e.item_code)][e.batch_no] = {"b": e.batch_no, "exp": str(m.expiry_date or ""), "mfg": str(m.manufacturing_date or ""), "qty": num(flt(e.qty))}
	serials = defaultdict(list)
	for s in sql("""select name, item_code, warehouse from `tabSerial No` where ifnull(warehouse, '') != '' and status = 'Active'
		order by name"""):
		serials[(s.warehouse, s.item_code)].append(s.name)
	out = []
	for b in sql("""select b.item_code, b.warehouse, b.actual_qty, b.stock_value, w.company from `tabBin` b
		join `tabWarehouse` w on w.name = b.warehouse order by b.creation"""):
		c = co(b.company)
		if not c:
			continue
		k = (b.warehouse, b.item_code)
		out.append({"key": f"{c}|{wh(b.warehouse)}|{b.item_code}", "qty": num(b.actual_qty), "val": num(r2(b.stock_value)),
					"batches": list(batches.get(k, {}).values()), "serials": serials.get(k, [])})
	# the engine keeps an empty bin for every place an item was ever looked up in; ERPNext only where it moved
	seen = {b["key"] for b in out}
	try:
		from lifetime_fitness.setup import data as D

		for b in D.state()["bins"]:
			if b["key"] not in seen and not b["qty"]:
				out.append({"key": b["key"], "qty": 0, "val": 0, "batches": [], "serials": []})
	except Exception:
		pass
	return out


def export_ledgers():
	labels = Labels()
	return {"gl": export_gl(labels), "sle": export_sle(labels), "bins": export_bins()}
