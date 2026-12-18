"""Replays the Lifetime Fitness demo's documents as real ERPNext documents, in date order, under the demo's numbers.

Every document keeps its demo number (SINV-AE-25-00001 ...), parties, items, quantities, rates, serial and
batch numbers, taxes and links (Quotation > Sales Order > Delivery Note > Sales Invoice > Payment Entry,
Material Request > Purchase Order > Purchase Receipt > Purchase Invoice > Payment Entry, landed costs ...).
Safe to stop and run again: documents that already exist are skipped.

Run in the background:
  bench --site frontend execute lifetime_fitness.setup.transactions.run
Progress goes to logs/ltf_import.log; failures to logs/ltf_import_errors.log.
"""

import collections
import json
import time
import traceback
from datetime import date, timedelta

import frappe
from frappe.utils import add_months, cint, flt, get_last_day, getdate

from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.data import COMPANY_IDS

LOG = "/home/frappe/frappe-bench/logs/ltf_import.log"
ERR = "/home/frappe/frappe-bench/logs/ltf_import_errors.log"

# demo type -> ERPNext doctype it becomes
DOCTYPE = {
	"Quotation": "Quotation", "Sales Order": "Sales Order", "Delivery Note": "Delivery Note",
	"Sales Invoice": "Sales Invoice", "Payment Entry": "Payment Entry", "Journal Entry": "Journal Entry",
	"Material Request": "Material Request", "Purchase Order": "Purchase Order", "Purchase Receipt": "Purchase Receipt",
	"Purchase Invoice": "Purchase Invoice", "Landed Cost Voucher": "Landed Cost Voucher", "Stock Entry": "Stock Entry",
	"Request for Quotation": "Request for Quotation", "Supplier Quotation": "Supplier Quotation",
	"Payment Request": "Payment Request", "Stock Reconciliation": "Stock Reconciliation",
	"Advance Invoice": "Sales Invoice", "Sales Return Order": "Sales Invoice", "Purchase Return": "Purchase Receipt",
	"Purchase Return Order": "Purchase Receipt", "Expense Voucher": "Journal Entry", "Prepaid Expense": "Journal Entry",
	"Cash Transfer": "Payment Entry", "Service Note": "Delivery Note", "Rebate Note": "Journal Entry",
}
ADVANCE_ITEM = "ADVANCE"


def log(*a, file=LOG):
	line = " ".join(str(x) for x in a)
	print(line, flush=True)
	with open(file, "a") as f:
		f.write(line + "\n")


# ---------------------------------------------------------------------------------------------
# lookups built once from the demo


class Demo:
	def __init__(self):
		st = D.state()
		self.docs = st["docs"]
		self.by_no = {x["no"]: x for x in self.docs}
		self.pos = {x["no"]: i for i, x in enumerate(self.docs)}
		self.sle = collections.defaultdict(list)
		for s in st["sle"]:
			self.sle[s["vn"]].append(s)
		self.gl = collections.defaultdict(list)
		for g in st["gl"]:
			self.gl[g["vn"]].append(g)
		self.cheque_by_pe = {c["pe"]: c for c in st["cheques"] if c.get("pe")}
		self.users = {u["name"]: u["email"] for u in st["users"]}
		self.items = {i["code"]: i for i in D.masters()["ITEMS"] + D.masters()["SERVICE_ITEMS"]}
		self.sales_persons = D.masters()["SALES_PERSONS"]
		self.suppliers = {s["id"]: s for s in D.masters()["SUPPLIERS"]}
		# posting times keep the demo's order within a day
		self.time = {}
		per_day = collections.Counter()
		for x in sorted(self.docs, key=self.order_key):
			per_day[x["d"]] += 1
			self.time[x["no"]] = seconds_to_time(8 * 3600 + per_day[x["d"]] * 7)

	def order_key(self, x):
		return (x["d"], self.pos[x["no"]])

	def user(self, name):
		return self.users.get(name) or "Administrator"


def seconds_to_time(s):
	return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


_demo = None


def demo():
	"""The demo's lookups; while the screens save a change (ltf_state.apply), the same lookups for that change."""
	live = getattr(frappe.local, "ltf_live", None)
	if live is not None:
		return live
	global _demo
	if _demo is None:
		_demo = Demo()
	return _demo


# ---------------------------------------------------------------------------------------------
# entry points


def run(limit=None, until=None, types=None, companies=None):
	"""Import every demo document not imported yet. `limit`: stop after that many new documents;
	`until`: last date (yyyy-mm-dd) to import; `types`: comma separated demo types to import;
	`companies`: comma separated company ids (AE,SA,QA). The companies share no stock, ledger or
	payment, so one process per company can run side by side."""
	frappe.flags.mute_emails = True
	frappe.flags.mute_messages = True
	prepare()
	dm = demo()
	wanted = set(types.split(",")) if types else None
	cos = set(companies.split(",")) if companies else None
	todo = [x for x in sorted(dm.docs, key=dm.order_key)
			if (not wanted or x["type"] in wanted) and (not until or x["d"] <= until) and (not cos or x["c"] in cos)]
	tag = f"[{companies}] " if companies else ""
	log(f"== {tag}import: {len(todo)} demo documents in scope")
	started, made, failed = time.time(), 0, 0
	for n, x in enumerate(todo, 1):
		if exists(x):
			continue
		ok = make(x)
		made += ok
		failed += not ok
		# one transaction per document: parallel company imports hold their locks briefly, and a
		# deadlock (which rolls back the whole transaction) costs only the document being made
		frappe.db.commit()
		if n % 200 == 0:
			process_reposts(cos)
			rate = made / max(time.time() - started, 1)
			log(f"   {tag}{n}/{len(todo)} at {x['d']} · {made} made · {failed} failed · {rate:.1f} docs/s")
		if limit and made >= cint(limit):
			break
	frappe.db.commit()
	process_reposts(cos)
	log(f"== {tag}done: {made} made, {failed} failed in {time.time() - started:.0f}s")


def make(x, tries=4):
	"""Create one demo document (and anything it comes from that is still missing). True when it worked.
	Runs in its own transaction; a lock deadlock with a parallel import is retried."""
	for attempt in range(tries):
		# ERPNext caches "no later stock entries" per request; this import is one long request
		frappe.local.future_sle = {}
		try:
			ensure_sources(x)
			HANDLERS[x["type"]](x)
			return True
		except (frappe.QueryDeadlockError, frappe.QueryTimeoutError):
			frappe.db.rollback()
			frappe.clear_messages()
			if attempt + 1 < tries:
				time.sleep(1 + attempt * 2)
				continue
			return log_failure(x)
		except Exception:
			frappe.db.rollback()
			frappe.clear_messages()
			return log_failure(x)


def log_failure(x):
	log(f"FAILED {x['type']} {x['no']} ({x['d']})\n{traceback.format_exc()}", file=ERR)
	log(f"   failed {x['type']} {x['no']}: {traceback.format_exc().strip().splitlines()[-1][:200]}")
	return False


def exists(x):
	return frappe.db.exists(DOCTYPE[x["type"]], x["no"])


def ensure_sources(x):
	dm = demo()
	needed = [x.get("from")] + [r["no"] for r in x.get("refs", [])] + list(x.get("receipts", []))
	for no in needed:
		src = dm.by_no.get(no)
		if src and not exists(src):
			ensure_sources(src)
			HANDLERS[src["type"]](src)


# ---------------------------------------------------------------------------------------------
# one-time preparation: settings for the import, fiscal year 2024, batches, opening balances


def prepare():
	if frappe.flags.ltf_prepared:
		return
	from lifetime_fitness.setup.masters import set_single

	set_single("Stock Settings", allow_negative_stock=1, allow_negative_stock_for_batch=0, do_not_use_batchwise_valuation=1)
	set_single("Global Defaults", disable_rounded_total=1)
	frappe.db.set_single_value("Accounts Settings", "credit_controller", "Accounts Manager")
	if not frappe.db.exists("Fiscal Year", {"year_start_date": "2024-01-01"}):
		frappe.get_doc({"doctype": "Fiscal Year", "year": "2024", "year_start_date": "2024-01-01", "year_end_date": "2024-12-31"}).insert()
	if not frappe.db.exists("Item", ADVANCE_ITEM):
		item = frappe.get_doc({
			"doctype": "Item", "item_code": ADVANCE_ITEM, "item_name": "Advance on order", "item_group": "Service",
			"stock_uom": "Nos", "is_stock_item": 0, "is_purchase_item": 0, "description": "Advance invoiced on order confirmation",
		})
		for c in COMPANY_IDS:
			item.append("item_defaults", {"company": D.company_name(c), "income_account": D.account("2600", c)})
		item.insert()
	batches()
	opening()
	frappe.db.commit()
	frappe.flags.ltf_prepared = True


def batches():
	dm = demo()
	first, last = {}, {}
	for s in D.state()["sle"]:
		b = s.get("batch")
		if b:
			first.setdefault(b, s)
			last[b] = s["d"]
	for x in dm.docs:
		for line in x.get("lines", []):
			for bb in line.get("batches", []):
				first.setdefault(bb["b"], {"item": line["item"], "d": x["d"]})
				last[bb["b"]] = max(last.get(bb["b"], x["d"]), x["d"])
	have = set(frappe.get_all("Batch", pluck="name"))
	for b, s in first.items():
		if b in have:
			continue
		item = s["item"]
		yymm = b.rsplit("-", 2)[-2]
		made = date(2000 + int(yymm[:2]), int(yymm[2:]), 1)
		expiry = getdate(add_months(made, demo().items[item].get("shelfMonths") or 18))
		latest = getdate(last[b])
		if expiry <= latest:  # the demo still moved this batch then: keep it unexpired
			expiry = latest + timedelta(days=30)
		frappe.get_doc({"doctype": "Batch", "batch_id": b, "item": item, "manufacturing_date": made, "expiry_date": expiry,
						"use_batchwise_valuation": 0}).insert()
	log(f"   batches ready: {frappe.db.count('Batch')}")


def opening():
	"""Opening balances on 2025-01-01: a journal for cash, bank, fixed assets and equity, and an opening
	stock reconciliation per company with the demo's serial and batch numbers."""
	dm = demo()
	for c in COMPANY_IDS:
		vn = f"OPEN-{c}-2025"
		gl = [g for g in D.state()["gl"] if g["vn"] == vn]
		stock = sum(g["dr"] for g in gl if g["a"] == "1300")
		name_je = f"JV-{c}-OPEN-2025"
		if not frappe.db.exists("Journal Entry", name_je):
			je = frappe.new_doc("Journal Entry")
			je.update({"company": D.company_name(c), "posting_date": "2025-01-01", "voucher_type": "Opening Entry",
					   "is_opening": "Yes", "title": "Opening balances 2025", "user_remark": "Opening balances brought forward (demo)"})
			for g in gl:
				if g["a"] == "1300":
					continue
				cr = g["cr"] - (stock if g["a"] == "3200" else 0)
				je.append("accounts", {"account": D.account(g["a"], c), "debit_in_account_currency": g["dr"],
									   "credit_in_account_currency": cr, "cost_center": D.head_office(c)})
			je.insert(set_name=name_je)
			je.submit()
		name_sr = f"SREC-{c}-OPEN-2025"
		if not frappe.db.exists("Stock Reconciliation", name_sr):
			sr = frappe.new_doc("Stock Reconciliation")
			sr.update({"company": D.company_name(c), "purpose": "Opening Stock", "posting_date": "2025-01-01",
					   "posting_time": "00:00:01", "set_posting_time": 1, "expense_account": D.account("3200", c),
					   "cost_center": D.head_office(c)})
			for s in dm.sle[vn]:
				row = {"item_code": s["item"], "warehouse": D.warehouse(s["wh"], c), "qty": s["qty"], "valuation_rate": s["rate"],
					   "use_serial_batch_fields": 1}
				if s.get("serials"):
					row["serial_no"] = "\n".join(s["serials"])
				if s.get("batch"):
					row["batch_no"] = s["batch"]
				sr.append("items", row)
			sr.insert(set_name=name_sr)
			sr.submit()
		frappe.db.commit()
	log("   opening balances ready")


def process_reposts(companies=None):
	"""Landed costs and the odd back-dated entry queue stock reposts; run them now rather than hourly.
	Only the reposts of `companies`, so that parallel imports never run the same repost."""
	from erpnext.stock.doctype.repost_item_valuation.repost_item_valuation import execute_reposting_entry

	if getattr(demo(), "live", False):
		return  # saving from the screens: ltf_state.apply runs them once the change is committed
	filters = {"status": ["in", ("Queued", "In Progress")], "docstatus": 1}
	if companies:
		filters["company"] = ["in", [D.company_name(c) for c in companies]]
	for name in frappe.get_all("Repost Item Valuation", filters, pluck="name", order_by="posting_date, posting_time, creation"):
		execute_reposting_entry(name)
		frappe.db.commit()


# ---------------------------------------------------------------------------------------------
# shared building blocks


def base(x, doctype):
	c = x["c"]
	doc = frappe.new_doc(doctype)
	doc.company = D.company_name(c)
	doc.flags.ignore_permissions = True
	return doc


def posting(doc, x):
	doc.posting_date = x["d"]
	doc.posting_time = demo().time[x["no"]]
	doc.set_posting_time = 1


def after_source(doc):
	"""A return made the same day as its source document is posted just after it."""
	src = doc.get("return_against")
	if not src or not doc.meta.has_field("posting_time"):
		return
	d, t = frappe.db.get_value(doc.doctype, src, ["posting_date", "posting_time"]) or (None, None)
	if not d or t is None:
		return
	src_t = frappe.utils.to_timedelta(t)
	own_d, own_t = getdate(doc.posting_date), frappe.utils.to_timedelta(doc.posting_time)
	if (own_d, own_t) <= (getdate(d), src_t):
		# (the demo has one return order dated before its invoice; post it right after the source)
		doc.posting_date = d
		doc.posting_time = str(src_t + timedelta(seconds=1))


def finish(doc, x, submit=True):
	"""Insert under the demo number, submit, then stamp the demo's author and creation date."""
	after_source(doc)
	if doc.meta.has_field("disable_rounded_total"):
		doc.disable_rounded_total = 1
	if doc.doctype == "Journal Entry":
		bank_reference(doc, x)
	match_tax(doc, x)
	doc.insert(set_name=x["no"])
	if submit:
		doc.submit()
	stamp(doc.doctype, doc.name, x)
	return doc


def match_tax(doc, x):
	"""The demo rounds VAT a little differently on some documents; keep its exact VAT amount."""
	if not doc.meta.has_field("taxes_and_charges") or "tax" not in x:
		return
	vat = [t for t in doc.get("taxes") if t.charge_type == "On Net Total" and flt(t.rate)]
	if len(vat) != 1 or len(doc.taxes) != 1:
		return
	doc.calculate_taxes_and_totals()
	sign = -1 if doc.get("is_return") else 1
	if abs(abs(flt(vat[0].tax_amount)) - flt(x["tax"])) >= 0.005:
		vat[0].charge_type = "Actual"
		vat[0].tax_amount = sign * flt(x["tax"])
		vat[0].description = (vat[0].description or "VAT") + f" ({flt(vat[0].rate):g}%)"
		vat[0].rate = 0


def stamp(doctype, name, x):
	owner = demo().user(x.get("owner"))
	if getattr(demo(), "live", False):  # made in the screens: made now, by whoever made it
		frappe.db.sql(f"update `tab{doctype}` set owner=%s where name=%s", (owner, name))
		return
	created = f"{x.get('created') or x['d']} {demo().time[x['no']]}" if x.get("no") in demo().time else x["d"]
	frappe.db.sql(f"update `tab{doctype}` set owner=%s, creation=%s, modified=%s where name=%s", (owner, created, created, name))


def currency_fields(doc, x, buying=False):
	c = x["c"]
	doc.currency = x["cur"]
	doc.conversion_rate = rate9(x["ex"])
	if buying:
		doc.buying_price_list = price_list_buying(x["cur"])
	else:
		doc.selling_price_list = {"AE": "Standard Selling", "SA": "Standard Selling SAR", "QA": "Standard Selling QAR"}[c]
	doc.price_list_currency = x["cur"]
	doc.plc_conversion_rate = rate9(x["ex"])
	doc.ignore_pricing_rule = 1


def rate9(ex):
	"""ERPNext keeps exchange rates to 9 decimals; linked documents must carry the same rounded rate."""
	return flt(ex, 9)


def price_list_buying(cur):
	return {"AED": "Standard Buying", "SAR": "Standard Buying SAR", "QAR": "Standard Buying QAR",
			"USD": "Standard Buying USD", "EUR": "Standard Buying EUR"}[cur]


def line(l, x, warehouse=True, sign=1):
	row = {"item_code": l["item"], "qty": sign * l["qty"], "uom": l.get("uom"), "conversion_factor": l.get("cf") or 1,
		   "rate": l["rate"], "price_list_rate": l["rate"], "discount_percentage": 0, "margin_type": "", "margin_rate_or_amount": 0}
	if warehouse and not demo().items[l["item"]].get("service"):
		row["warehouse"] = D.warehouse(l.get("wh") or x.get("wh") or main_wh_name(x["c"]), x["c"])
	return row


def main_wh_name(c):
	return next(w["name"] for w in D.masters()["WAREHOUSES"][c] if w.get("main"))


def serial_batch(row, l, doc, inward):
	"""The demo's own serial and batch numbers on a stock line."""
	serials = l.get("serials") or []
	batches_ = l.get("batches") or []
	if serials:
		row["serial_no"] = "\n".join(serials)
		row["use_serial_batch_fields"] = 1
	if len(batches_) == 1:
		row["batch_no"] = batches_[0]["b"]
		row["use_serial_batch_fields"] = 1
	elif len(batches_) > 1:
		row["serial_and_batch_bundle"] = batch_bundle(doc, row, batches_, inward)


def batch_bundle(doc, row, batches_, inward):
	from erpnext.stock.serial_batch_bundle import SerialBatchCreation

	total = sum(b["qty"] for b in batches_)
	bundle = SerialBatchCreation({
		"item_code": row["item_code"], "warehouse": row.get("warehouse") or row.get("s_warehouse") or row.get("t_warehouse"),
		"voucher_type": doc.doctype, "company": doc.company, "posting_date": doc.posting_date,
		"posting_time": doc.posting_time, "type_of_transaction": "Inward" if inward else "Outward",
		"qty": total if inward else -total, "batches": frappe._dict({b["b"]: b["qty"] for b in batches_}), "do_not_submit": True,
	}).make_serial_and_batch_bundle()
	return bundle.name


def link_rows(parent_doctype, parent, child_doctype):
	"""Rows of a source document, to link each new row to the row it comes from (matched by item, in order)."""
	rows = frappe.get_all(child_doctype, {"parent": parent, "parenttype": parent_doctype}, ["name", "item_code", "qty"], order_by="idx")
	pool = collections.defaultdict(list)
	for r in rows:
		pool[r.item_code].append(r.name)
	return pool


def take(pool, item):
	names = pool.get(item) or []
	return names.pop(0) if names else None


def sales_team(doc, x):
	sp = demo().sales_persons.get(x.get("sp"))
	if sp:
		doc.append("sales_team", {"sales_person": sp["name"], "allocated_percentage": 100})


def vat_rate(c):
	return D.masters()["COMPANIES"][c]["vatRate"]


def sales_taxes(doc, x):
	from lifetime_fitness.setup.masters import tax_template_name

	c = x["c"]
	if not vat_rate(c):
		return
	kind = "vat" if flt(x["tax"]) else "zero"
	template = tax_template_name(kind, c)
	doc.taxes_and_charges = template
	doc.set("taxes", [])
	for t in frappe.get_doc("Sales Taxes and Charges Template", template).taxes:
		doc.append("taxes", {k: t.get(k) for k in ("charge_type", "account_head", "rate", "description", "cost_center", "included_in_print_rate")})


def purchase_taxes(doc, x):
	from lifetime_fitness.setup.masters import tax_template_name

	c = x["c"]
	doc.set("taxes", [])
	if vat_rate(c) and flt(x["tax"]):
		template = tax_template_name("vat", c)
		doc.taxes_and_charges = template
		for t in frappe.get_doc("Purchase Taxes and Charges Template", template).taxes:
			doc.append("taxes", {k: t.get(k) for k in ("charge_type", "account_head", "rate", "description", "cost_center", "category", "add_deduct_tax")})
	imp = x.get("impVat")
	if imp and flt(imp.get("vat")):
		# import VAT: reverse charge in the UAE, paid at customs (through the clearing agent) in Saudi Arabia
		credit = "2200" if imp["mode"].lower().startswith("reverse") else "2300"
		amount = flt(imp["vat"] / x["ex"], 2)
		for account, add_deduct, desc in (("1400", "Add", f"Import VAT recoverable ({imp['mode']}) on {imp['base']:,.2f}"),
										  (credit, "Deduct", f"Import VAT {imp['mode'].lower()}")):
			doc.append("taxes", {"charge_type": "Actual", "account_head": D.account(account, c), "tax_amount": amount,
								 "description": desc, "cost_center": D.head_office(c), "category": "Total", "add_deduct_tax": add_deduct})


def due(doc, x, field="due_date"):
	if x.get("due"):
		doc.set(field, max(x["due"], x["d"]))
		if doc.meta.has_field("ignore_default_payment_terms_template"):
			doc.ignore_default_payment_terms_template = 1
		doc.payment_terms_template = None
		doc.set("payment_schedule", [])


def remarks(doc, x, field="remarks"):
	if x.get("remarks"):
		doc.set(field, x["remarks"])


def has_stock(x):
	return bool(demo().sle.get(x["no"]))


# ---------------------------------------------------------------------------------------------
# selling


def quotation(x):
	doc = base(x, "Quotation")
	doc.quotation_to = "Customer"
	doc.party_name = x["party"]
	doc.transaction_date = x["d"]
	doc.valid_till = x.get("validTill")
	doc.order_type = "Sales"
	currency_fields(doc, x)
	for l in x["lines"]:
		doc.append("items", line(l, x))
	sales_taxes(doc, x)
	sales_team_quotation(doc, x)
	remarks(doc, x, "ltf_remarks")
	finish(doc, x, submit=x["status"] not in ("Draft",))


def sales_team_quotation(doc, x):
	if doc.meta.has_field("sales_team"):
		sales_team(doc, x)


def sales_order(x):
	doc = base(x, "Sales Order")
	doc.customer = x["party"]
	doc.transaction_date = x["d"]
	doc.delivery_date = max(x.get("due") or x["d"], x["d"])
	currency_fields(doc, x)
	src = x.get("from") if (x.get("from") or "").startswith("QTN") else None
	pool = link_rows("Quotation", src, "Quotation Item") if src else {}
	for l in x["lines"]:
		row = line(l, x)
		row["delivery_date"] = doc.delivery_date
		if src:
			row["prevdoc_docname"] = src
			row["quotation_item"] = take(pool, l["item"])
		doc.append("items", row)
	sales_taxes(doc, x)
	sales_team(doc, x)
	remarks(doc, x, "ltf_remarks")
	submit = x["status"] not in ("Pending Approval", "Rejected", "Draft")
	finish(doc, x, submit=submit)


def delivery_note(x, return_of=None):
	doc = base(x, "Delivery Note")
	doc.customer = x["party"]
	posting(doc, x)
	currency_fields(doc, x)
	so = x.get("from") if (x.get("from") or "").startswith("SO-") else None
	pool = link_rows("Sales Order", so, "Sales Order Item") if so else {}
	for l in x["lines"]:
		row = line(l, x)
		if so:
			row["against_sales_order"] = so
			row["so_detail"] = take(pool, l["item"])
		serial_batch(row, l, doc, inward=False)
		doc.append("items", row)
	sales_taxes(doc, x)
	sales_team(doc, x)
	if x["type"] == "Service Note":
		doc.instructions = f"Service visit by {x.get('technician')} on equipment {x.get('equipment')}.\n{x.get('title') or ''}"
	finish(doc, x)


def sales_invoice(x):
	if x.get("isReturn"):
		return sales_return(x)
	dm = demo()
	doc = base(x, "Sales Invoice")
	doc.customer = x["party"]
	posting(doc, x)
	currency_fields(doc, x)
	due(doc, x)
	doc.update_stock = 1 if has_stock(x) else 0
	src = dm.by_no.get(x.get("from")) if x.get("from") else None
	src_type = src["type"] if src else None
	if src_type in ("Delivery Note", "Service Note"):
		dn_pool = link_rows("Delivery Note", src["no"], "Delivery Note Item")
		dn_rows = {r.name: r for r in frappe.get_all("Delivery Note Item", {"parent": src["no"]}, ["name", "against_sales_order", "so_detail"])}
	elif src_type == "Sales Order":
		so_pool = link_rows("Sales Order", src["no"], "Sales Order Item")
	for l in x["lines"]:
		row = line(l, x, warehouse=bool(doc.update_stock) or src_type in ("Delivery Note", "Service Note"))
		if src_type in ("Delivery Note", "Service Note"):
			dn_detail = take(dn_pool, l["item"])
			row["delivery_note"], row["dn_detail"] = src["no"], dn_detail
			if dn_detail and dn_rows[dn_detail].against_sales_order:
				row["sales_order"], row["so_detail"] = dn_rows[dn_detail].against_sales_order, dn_rows[dn_detail].so_detail
		elif src_type == "Sales Order":
			row["sales_order"], row["so_detail"] = src["no"], take(so_pool, l["item"])
		if doc.update_stock:
			serial_batch(row, l, doc, inward=False)
		doc.append("items", row)
	sales_taxes(doc, x)
	sales_team(doc, x)
	remarks(doc, x)
	einvoice(doc, x)
	finish(doc, x)


def einvoice(doc, x):
	e = x.get("einv")
	if e and doc.meta.has_field("ltf_einv_status"):
		doc.ltf_einv_status = e.get("status")
		doc.ltf_einv_kind = e.get("kind")
		doc.ltf_einv_id = e.get("id")
		doc.ltf_einv_steps = "\n".join(e.get("steps") or [])


def sales_return(x):
	"""Credit note. When the goods came back but the original invoice did not move stock (it was delivered
	on a delivery note), the goods come back on a return delivery note DNR-... and the credit note is
	financial only."""
	dm = demo()
	orig = x["returnAgainst"]
	orig_doc = frappe.get_doc("Sales Invoice", orig)
	stock_back = has_stock(x)
	via_dn = stock_back and not orig_doc.update_stock
	if via_dn:
		dn_name = next((r.delivery_note for r in orig_doc.items if r.delivery_note), None)
		dnr = base(x, "Delivery Note")
		dnr.customer = x["party"]
		posting(dnr, x)
		currency_fields(dnr, x)
		dnr.is_return = 1
		dnr.return_against = dn_name
		pool = link_rows("Delivery Note", dn_name, "Delivery Note Item")
		for l in x["lines"]:
			row = line(l, x, sign=-1)
			row["dn_detail"] = take(pool, l["item"])
			serial_batch(row, l, dnr, inward=True)
			dnr.append("items", row)
		sales_taxes(dnr, x)
		after_source(dnr)
		dnr.insert(set_name="DNR-" + x["no"].split("-", 1)[1])
		dnr.submit()
	doc = base(x, "Sales Invoice")
	doc.customer = x["party"]
	posting(doc, x)
	currency_fields(doc, x)
	doc.is_return = 1
	doc.return_against = orig
	doc.update_outstanding_for_self = 1
	doc.update_stock = 1 if stock_back and not via_dn else 0
	doc.ltf_restock = 1 if stock_back or any(l.get("wh") for l in x["lines"]) else 0
	pool = link_rows("Sales Invoice", orig, "Sales Invoice Item")
	for l in x["lines"]:
		row = line(l, x, warehouse=bool(doc.update_stock), sign=-1)
		row["sales_invoice_item"] = take(pool, l["item"])
		row["income_account"] = D.account("4200", x["c"])
		if doc.update_stock:
			serial_batch(row, l, doc, inward=True)
		doc.append("items", row)
	sales_taxes(doc, x)
	sales_team(doc, x)
	remarks(doc, x)
	einvoice(doc, x)
	finish(doc, x)


def advance_invoice(x):
	doc = base(x, "Sales Invoice")
	doc.customer = x["party"]
	posting(doc, x)
	currency_fields(doc, x)
	due(doc, x)
	doc.append("items", {"item_code": ADVANCE_ITEM, "qty": 1, "uom": "Nos", "rate": x["net"], "price_list_rate": x["net"],
						 "description": x.get("title"), "income_account": D.account("2600", x["c"]), "sales_order": x.get("from")})
	sales_taxes(doc, x)
	sales_team(doc, x)
	doc.remarks = f"{x.get('title')}. {x.get('remarks') or ''}".strip()
	finish(doc, x)
	fix_due(doc.doctype, doc.name, x)


def fix_due(doctype, name, x):
	"""ERPNext takes the payment terms of the linked order on submit; keep the demo's due date instead."""
	if not x.get("due"):
		return
	d = max(x["due"], x["d"])
	frappe.db.set_value(doctype, name, "due_date", d, update_modified=False)
	frappe.db.sql("update `tabPayment Schedule` set due_date = %s where parenttype = %s and parent = %s", (d, doctype, name))
	frappe.db.sql("update `tabPayment Ledger Entry` set due_date = %s where voucher_type = %s and voucher_no = %s", (d, doctype, name))


def sales_return_order(x):
	"""A return the customer has announced but not yet sent back: a draft credit note."""
	doc = base(x, "Sales Invoice")
	doc.customer = x["party"]
	posting(doc, x)
	currency_fields(doc, x)
	doc.is_return = 1
	doc.return_against = x["invoice"]
	orig = frappe.get_doc("Sales Invoice", x["invoice"])
	doc.update_stock = orig.update_stock
	pool = link_rows("Sales Invoice", x["invoice"], "Sales Invoice Item")
	for l in x["lines"]:
		row = line(l, x, warehouse=bool(doc.update_stock), sign=-1)
		row["sales_invoice_item"] = take(pool, l["item"])
		row["income_account"] = D.account("4200", x["c"])
		doc.append("items", row)
	sales_taxes(doc, x)
	sales_team(doc, x)
	doc.remarks = f"Return order: {x.get('reason')}"
	finish(doc, x, submit=False)


# ---------------------------------------------------------------------------------------------
# payments and journals


def payment_entry(x):
	dm = demo()
	c = x["c"]
	doc = base(x, "Payment Entry")
	posting(doc, x)
	doc.mode_of_payment = x.get("mode")
	doc.party_type = x["pt"]
	doc.party = x["party"]
	bank = D.account(x["account"], c)
	cur = D.currency(c)
	chq = dm.cheque_by_pe.get(x["no"])
	doc.reference_no = (chq or {}).get("no") or x.get("ref") or x["no"]
	doc.reference_date = (chq or {}).get("chequeDate") or x["d"]
	if chq and chq["status"] == "Cleared":
		doc.clearance_date = max(doc.reference_date, x["d"])
	if x["payType"] == "Receive":
		doc.payment_type = "Receive"
		doc.paid_from = D.account("1200", c)
		doc.paid_to = bank
		amount = flt(x["grand"] * x["ex"], 2)
	else:
		doc.payment_type = "Pay"
		doc.paid_from = bank
		doc.paid_to = D.account("2100", c)
		amount = flt(x["grand"] * x["ex"], 2)
	doc.paid_from_account_currency = doc.paid_to_account_currency = cur
	doc.source_exchange_rate = doc.target_exchange_rate = 1
	doc.paid_amount = doc.received_amount = doc.base_paid_amount = doc.base_received_amount = amount
	allocated = 0
	for r in x["refs"]:
		ref_type = "Purchase Invoice" if r["no"].startswith("PINV") else "Sales Invoice"
		inv = frappe.db.get_value(ref_type, r["no"], ["conversion_rate", "outstanding_amount", "grand_total", "base_grand_total"], as_dict=True)
		share = flt(r["amount"]) / flt(inv.grand_total) if inv.grand_total else 1
		alloc = flt(min(inv.base_grand_total * share, inv.outstanding_amount), 2)
		if abs(alloc - inv.outstanding_amount) < 0.05:
			alloc = inv.outstanding_amount
		doc.append("references", {"reference_doctype": ref_type, "reference_name": r["no"], "allocated_amount": alloc})
		allocated += alloc
	diff = flt(amount - allocated, 2) if x["payType"] == "Pay" else flt(allocated - amount, 2)
	if abs(diff) >= 0.01 and x["cur"] != cur:
		# the demo books the exchange difference of foreign-currency settlements to 6900
		doc.append("deductions", {"account": D.account("6900", c), "cost_center": D.head_office(c), "amount": diff,
								  "description": "Exchange difference on settlement"})
	remarks(doc, x)
	doc.custom_remarks = 1 if x.get("remarks") else 0  # keep the user's remark: ERPNext writes its own otherwise
	finish(doc, x)


def cash_transfer(x):
	c = x["c"]
	doc = base(x, "Payment Entry")
	posting(doc, x)
	doc.payment_type = "Internal Transfer"
	doc.paid_from = D.account(x["account"], c)
	doc.paid_to = D.account(x["toAccount"], c)
	doc.paid_amount = doc.received_amount = x["grand"]
	doc.source_exchange_rate = doc.target_exchange_rate = 1
	doc.reference_no = x.get("ref") or x["no"]
	doc.reference_date = x["d"]
	doc.mode_of_payment = "Cash"
	doc.remarks = f"{x.get('title')}. {x.get('remarks') or ''}".strip()
	doc.custom_remarks = 1
	finish(doc, x)


def journal(x, rows, title=None, remark=None, voucher_type="Journal Entry"):
	c = x["c"]
	doc = base(x, "Journal Entry")
	doc.posting_date = x["d"]
	doc.voucher_type = voucher_type
	doc.title = title or x.get("title")
	doc.user_remark = remark or x.get("remarks") or x.get("title")
	for r in rows:
		row = {"account": D.account(r["a"], c), "debit_in_account_currency": flt(r.get("dr")),
			   "credit_in_account_currency": flt(r.get("cr")), "cost_center": D.cost_centre(r["cc"]) if r.get("cc") else D.head_office(c)}
		if r.get("party") and r.get("pt") and not r.get("party_type"):  # the engine's own row: party and pt
			r = {**r, "party_type": r["pt"]}
		for k in ("party_type", "party", "reference_type", "reference_name"):
			if r.get(k):
				row[k] = r[k]
		doc.append("accounts", row)
	types = {frappe.get_cached_value("Account", a.account, "account_type") for a in doc.accounts}
	if "Depreciation" in types or "Accumulated Depreciation" in types:
		doc.voucher_type = "Depreciation Entry"
	if "Bank" in types:
		doc.cheque_no = x["no"]
		doc.cheque_date = x["d"]
	return doc


def journal_entry(x):
	doc = journal(x, x["je"])
	finish(doc, x, submit=x["status"] == "Submitted")


def expense_voucher(x):
	rows = [{"a": x["expAccount"], "dr": x["net"], "cc": x.get("cc")}]
	if flt(x["tax"]):
		rows.append({"a": "1400", "dr": x["tax"]})
	rows.append({"a": x["account"], "cr": x["grand"]})
	remark = f"{x.get('category')}: {x.get('payee')}. {x.get('remarks') or ''}" + (f" (against {x['against']})" if x.get("against") else "")
	doc = journal(x, rows, title=f"Expense: {x.get('payee')}", remark=remark, voucher_type=cash_or_bank(x))
	finish(doc, x)


def cash_or_bank(x):
	return "Cash Entry" if x.get("account") == "1110" else "Bank Entry"


def bank_reference(doc, x):
	"""A bank entry needs a reference number and date: the voucher's own number when it has none."""
	if doc.voucher_type == "Bank Entry" and not doc.cheque_no:
		doc.cheque_no, doc.cheque_date = x["no"], x["d"]


def prepaid_expense(x):
	rows = [{"a": "1500", "dr": x["net"]}]
	if flt(x["tax"]):
		rows.append({"a": "1400", "dr": x["tax"]})
	rows.append({"a": x["account"], "cr": x["grand"]})
	plan = ", ".join(f"{s['d']}: {s['amount']:,.2f}" for s in x.get("schedule", []))
	doc = journal(x, rows, title=f"Prepaid: {x.get('title')}", remark=f"Prepaid to {x.get('payee')}, released to {x.get('expAccount')} monthly. Schedule: {plan}", voucher_type=cash_or_bank(x))
	finish(doc, x)


def rebate_note(x):
	share = flt(x["grand"])
	rows = [{"a": "4250", "dr": x["net"]}, {"a": "2200", "dr": x["tax"]}]
	for r in x["refs"]:
		rows.append({"a": "1200", "cr": r["amount"], "party_type": "Customer", "party": x["party"],
					 "reference_type": "Sales Invoice", "reference_name": r["no"]})
	del share
	doc = journal(x, rows, title=x.get("title"), remark=f"{x.get('remarks')} (scheme {x.get('scheme')})", voucher_type="Credit Note")
	finish(doc, x)


def payment_request(x):
	r = x["refs"][0]
	doc = base(x, "Payment Request")
	doc.payment_request_type = "Outward"
	doc.transaction_date = x["d"]
	doc.party_type = x["pt"]
	doc.party = x["party"]
	doc.reference_doctype = "Purchase Invoice"
	doc.reference_name = r["no"]
	doc.grand_total = r["amount"]
	doc.currency = x["cur"]
	doc.mode_of_payment = "Bank Transfer"
	doc.subject = f"Payment for {r['no']}"
	doc.message = x.get("remarks")
	finish(doc, x, submit=False)


# ---------------------------------------------------------------------------------------------
# buying


def material_request(x):
	doc = base(x, "Material Request")
	doc.material_request_type = "Purchase"
	doc.transaction_date = x["d"]
	doc.schedule_date = max(x.get("due") or x["d"], x["d"])
	doc.set_warehouse = D.warehouse(x["wh"], x["c"])
	for l in x["lines"]:
		row = line(l, x)
		row["schedule_date"] = doc.schedule_date
		row.pop("price_list_rate", None)
		for k in ("discount_percentage", "margin_type", "margin_rate_or_amount"):
			row.pop(k, None)
		doc.append("items", row)
	doc.title = x.get("remarks") or None
	finish(doc, x)


def purchase_order(x):
	doc = base(x, "Purchase Order")
	doc.supplier = x["party"]
	doc.transaction_date = x["d"]
	doc.schedule_date = max(x.get("due") or x["d"], x["d"])
	doc.set_warehouse = D.warehouse(x["wh"], x["c"])
	currency_fields(doc, x, buying=True)
	mr = x.get("from") if (x.get("from") or "").startswith("MR-") else None
	pool = link_rows("Material Request", mr, "Material Request Item") if mr else {}
	for l in x["lines"]:
		row = line(l, x)
		row["schedule_date"] = doc.schedule_date
		if mr:
			row["material_request"], row["material_request_item"] = mr, take(pool, l["item"])
		doc.append("items", row)
	purchase_taxes(doc, x)
	remarks(doc, x)
	finish(doc, x, submit=x["status"] not in ("Pending Approval", "Draft", "Rejected"))


def purchase_receipt(x):
	doc = base(x, "Purchase Receipt")
	doc.supplier = x["party"]
	posting(doc, x)
	doc.set_warehouse = D.warehouse(x["wh"], x["c"])
	currency_fields(doc, x, buying=True)
	po = x.get("from")
	pool = link_rows("Purchase Order", po, "Purchase Order Item")
	for l in x["lines"]:
		row = line(l, x)
		row["purchase_order"], row["purchase_order_item"] = po, take(pool, l["item"])
		serial_batch(row, l, doc, inward=True)
		doc.append("items", row)
	purchase_taxes(doc, x)
	finish(doc, x)


def purchase_invoice(x):
	doc = base(x, "Purchase Invoice")
	doc.supplier = x["party"]
	posting(doc, x)
	currency_fields(doc, x, buying=True)
	due(doc, x)
	doc.update_stock = 0
	pr = x.get("from")
	pr_rows = {r.name: r for r in frappe.get_all("Purchase Receipt Item", {"parent": pr}, ["name", "purchase_order", "purchase_order_item"])}
	pool = link_rows("Purchase Receipt", pr, "Purchase Receipt Item")
	for l in x["lines"]:
		row = line(l, x)
		detail = take(pool, l["item"])
		row["purchase_receipt"], row["pr_detail"] = pr, detail
		if detail:
			row["purchase_order"], row["po_detail"] = pr_rows[detail].purchase_order, pr_rows[detail].purchase_order_item
		doc.append("items", row)
	purchase_taxes(doc, x)
	rem = x.get("remarks") or ""
	if rem.startswith("Supplier invoice "):
		doc.bill_no = rem.replace("Supplier invoice ", "")
		doc.bill_date = x["d"]
	doc.remarks = rem
	finish(doc, x)


def landed_cost_voucher(x):
	from erpnext.stock.doctype.landed_cost_voucher.landed_cost_voucher import get_pr_items

	c = x["c"]
	doc = base(x, "Landed Cost Voucher")
	doc.posting_date = x["d"]
	doc.distribute_charges_based_on = "Amount"
	for pr in x["receipts"]:
		p = frappe.db.get_value("Purchase Receipt", pr, ["supplier", "base_grand_total", "posting_date"], as_dict=True)
		doc.append("purchase_receipts", {"receipt_document_type": "Purchase Receipt", "receipt_document": pr,
										 "supplier": p.supplier, "grand_total": p.base_grand_total, "posting_date": p.posting_date})
	doc.get_items_from_purchase_receipts()
	for ch in x["charges"]:
		doc.append("taxes", {"description": ch["desc"], "expense_account": D.account("2300", c), "amount": ch["amount"]})
	remarks(doc, x, "ltf_remarks")
	del get_pr_items
	finish(doc, x)
	process_reposts([x["c"]])  # revalue what was sold between the receipt and these landed costs


def request_for_quotation(x):
	doc = base(x, "Request for Quotation")
	doc.transaction_date = x["d"]
	doc.schedule_date = x["d"]
	doc.message_for_supplier = "Please quote your best price and lead time for the items below."
	for s in x["suppliers"]:
		doc.append("suppliers", {"supplier": s, "send_email": 0})
	mr = x.get("from")
	pool = link_rows("Material Request", mr, "Material Request Item") if mr and frappe.db.exists("Material Request", mr) else {}
	for l in x["lines"]:
		row = {"item_code": l["item"], "qty": l["qty"], "uom": l["uom"], "conversion_factor": l.get("cf") or 1,
			   "warehouse": D.warehouse(main_wh_name(x["c"]), x["c"]), "schedule_date": x["d"]}
		if pool:
			row["material_request"], row["material_request_item"] = mr, take(pool, l["item"])
		doc.append("items", row)
	finish(doc, x)


def supplier_quotation(x):
	doc = base(x, "Supplier Quotation")
	doc.supplier = x["party"]
	doc.transaction_date = x["d"]
	doc.valid_till = x.get("validTill")
	currency_fields(doc, x, buying=True)
	rfq = x.get("from")
	pool = link_rows("Request for Quotation", rfq, "Request for Quotation Item")
	for l in x["lines"]:
		row = line(l, x)
		row["request_for_quotation"], row["request_for_quotation_item"] = rfq, take(pool, l["item"])
		row["lead_time_days"] = x.get("leadDays")
		doc.append("items", row)
	purchase_taxes(doc, x)
	finish(doc, x)


def purchase_return(x, draft=False):
	"""Goods sent back to the supplier: a return receipt (stock) under the demo number and, once
	dispatched, a debit note against the invoice under the same number."""
	inv = frappe.get_doc("Purchase Invoice", x["invoice"])
	pr = next(r.purchase_receipt for r in inv.items if r.purchase_receipt)
	doc = base(x, "Purchase Receipt")
	doc.supplier = x["party"]
	posting(doc, x)
	currency_fields(doc, x, buying=True)
	doc.is_return = 1
	doc.return_against = pr
	doc.set_warehouse = D.warehouse(x["wh"], x["c"])
	pool = link_rows("Purchase Receipt", pr, "Purchase Receipt Item")
	received = set(frappe.get_all("Purchase Receipt Item", {"parent": pr, "batch_no": ["is", "set"]}, pluck="batch_no")) | set(frappe.db.sql_list(
		"""select e.batch_no from `tabSerial and Batch Entry` e join `tabSerial and Batch Bundle` b on b.name = e.parent
		where b.voucher_type = 'Purchase Receipt' and b.voucher_no = %s and b.is_cancelled = 0""", pr))
	for l in x["lines"]:
		row = line(l, x, sign=-1)
		row["purchase_receipt_item"] = take(pool, l["item"])
		if all(b["b"] in received for b in l.get("batches") or []):
			serial_batch(row, l, doc, inward=False)  # ERPNext returns only batches the receipt brought in: otherwise its own pick
		doc.append("items", row)
	purchase_taxes(doc, x)
	doc.remarks = x.get("remarks") or x.get("reason")
	finish(doc, x, submit=not draft)
	if draft:
		return
	dn = base(x, "Purchase Invoice")
	dn.supplier = x["party"]
	posting(dn, x)
	currency_fields(dn, x, buying=True)
	dn.is_return = 1
	dn.return_against = inv.name
	dn.update_outstanding_for_self = 1
	dn.update_stock = 0
	pool = link_rows("Purchase Invoice", inv.name, "Purchase Invoice Item")
	ret_rows = link_rows("Purchase Receipt", doc.name, "Purchase Receipt Item")
	for l in x["lines"]:
		row = line(l, x, sign=-1)
		row["pi_detail"] = take(pool, l["item"])
		row["purchase_receipt"], row["pr_detail"] = doc.name, take(ret_rows, l["item"])
		dn.append("items", row)
	purchase_taxes(dn, x)
	dn.remarks = f"Debit note: {x.get('remarks') or ''}"
	finish(dn, x)


def purchase_return_order(x):
	purchase_return(x, draft=True)


# ---------------------------------------------------------------------------------------------
# stock


def stock_revaluation(x):
	"""A new valuation rate on the stock in hand: ERPNext does this with a stock reconciliation, filed under the demo's stock entry number."""
	from erpnext.stock.doctype.batch.batch import get_batch_qty

	c, l = x["c"], x["lines"][0]
	doc = base(x, "Stock Reconciliation")
	posting(doc, x)
	doc.purpose = "Stock Reconciliation"
	doc.expense_account = D.account("5200", c)
	doc.cost_center = D.head_office(c)
	warehouse = D.warehouse(l.get("wh") or x["wh"], c)
	item = frappe.get_cached_value("Item", l["item"], ["has_batch_no", "has_serial_no"], as_dict=True)
	row = {"item_code": l["item"], "warehouse": warehouse, "valuation_rate": l["rate"], "use_serial_batch_fields": 1}
	if item.has_batch_no:
		# every batch in one row: revalued together, at the warehouse's average (one row per batch would revalue
		# the first and then take the second out at the average the first had just changed)
		held = [{"b": b["batch_no"], "qty": flt(b["qty"])} for b in get_batch_qty(item_code=l["item"], warehouse=warehouse) or [] if flt(b.get("qty")) > 0]
		doc.posting_date = x["d"]
		bundle = batch_bundle(doc, {**row, "item_code": l["item"]}, held, inward=True)
		doc.append("items", {**row, "use_serial_batch_fields": 0, "serial_and_batch_bundle": bundle, "qty": sum(b["qty"] for b in held)})
	elif item.has_serial_no:
		serials = frappe.get_all("Serial No", filters={"item_code": l["item"], "warehouse": warehouse, "status": "Active"}, pluck="name", order_by="name")
		doc.append("items", {**row, "serial_no": "\n".join(serials), "qty": len(serials)})
	else:
		doc.append("items", {**row, "qty": l["qty"]})
	remarks(doc, x, "ltf_remarks")
	finish(doc, x)


def stock_entry(x):
	if x.get("purpose") == "Revaluation":
		return stock_revaluation(x)
	c = x["c"]
	doc = base(x, "Stock Entry")
	posting(doc, x)
	purpose = {"Material Transfer": "Material Transfer", "Conversion": "Repack"}.get(x["purpose"], "Material Issue")
	doc.stock_entry_type = purpose
	doc.purpose = purpose
	doc.remarks = x.get("remarks")
	if x.get("reason") and doc.meta.has_field("ltf_reason"):
		doc.ltf_reason = x["reason"]
	issue_account = D.account(x.get("expAccount") or ("5300" if x.get("reason") else "5200"), c)
	for l in x["lines"]:
		row = {"item_code": l["item"], "qty": l["qty"], "uom": l.get("uom"), "conversion_factor": l.get("cf") or 1}
		produced = purpose == "Repack" and flt(l.get("amount")) > 0  # a conversion: consumed lines carry a negative amount
		if produced:
			row["t_warehouse"] = D.warehouse(l.get("wh") or x["wh"], c)
			row["is_finished_item"] = 1
		else:
			row["s_warehouse"] = D.warehouse(l.get("wh") or x["wh"], c)
		if purpose == "Material Transfer":
			row["t_warehouse"] = D.warehouse(l["toWh"], c)
		elif purpose == "Material Issue":
			row["expense_account"] = issue_account
			row["cost_center"] = D.cost_centre(x["cc"]) if x.get("cc") else D.head_office(c)
		serial_batch(row, l, doc, inward=produced)
		doc.append("items", row)
	finish(doc, x)


def stock_reconciliation(x):
	c = x["c"]
	doc = base(x, "Stock Reconciliation")
	posting(doc, x)
	doc.purpose = "Stock Reconciliation"
	doc.expense_account = D.account("5200", c)
	doc.cost_center = D.head_office(c)
	for l in x["lines"]:
		doc.append("items", {"item_code": l["item"], "warehouse": D.warehouse(l.get("wh") or x["wh"], c),
							 "qty": l.get("counted", l["qty"]), "valuation_rate": l.get("valRate") or l["rate"]})
	remarks(doc, x, "ltf_remarks")
	finish(doc, x, submit=False)


HANDLERS = {
	"Quotation": quotation, "Sales Order": sales_order, "Delivery Note": delivery_note, "Sales Invoice": sales_invoice,
	"Payment Entry": payment_entry, "Journal Entry": journal_entry, "Material Request": material_request,
	"Purchase Order": purchase_order, "Purchase Receipt": purchase_receipt, "Purchase Invoice": purchase_invoice,
	"Landed Cost Voucher": landed_cost_voucher, "Stock Entry": stock_entry, "Request for Quotation": request_for_quotation,
	"Supplier Quotation": supplier_quotation, "Payment Request": payment_request, "Stock Reconciliation": stock_reconciliation,
	"Advance Invoice": advance_invoice, "Sales Return Order": sales_return_order, "Purchase Return": purchase_return,
	"Purchase Return Order": purchase_return_order, "Expense Voucher": expense_voucher, "Prepaid Expense": prepaid_expense,
	"Cash Transfer": cash_transfer, "Service Note": delivery_note, "Rebate Note": rebate_note,
}


# ---------------------------------------------------------------------------------------------
# checks


def compare(c="AE", upto=None):
	"""Trial balance per account: ERPNext against the demo (both in company currency)."""
	gl = collections.defaultdict(float)
	for g in D.state()["gl"]:
		if g["c"] == c and (not upto or g["d"] <= upto) and g["vt"] not in ("Period Closing Voucher",):
			gl[g["a"]] += g["dr"] - g["cr"]
	rows = frappe.db.sql(
		"""select account, sum(debit - credit) from `tabGL Entry` where company=%s and is_cancelled=0
		and (%s is null or posting_date <= %s) group by account""",
		(D.company_name(c), upto, upto),
	)
	erp = {a.split(" - ")[0]: v for a, v in rows}
	for code in sorted(set(gl) | set(erp)):
		d, e = round(gl.get(code, 0), 2), round(erp.get(code, 0), 2)
		flag = "" if abs(d - e) < 1 else "  <-- " + f"{e - d:,.2f}"
		print(f"{code}  demo {d:>16,.2f}  erpnext {e:>16,.2f}{flag}")
