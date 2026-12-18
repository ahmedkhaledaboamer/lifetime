"""Sets up ERPNext like the Lifetime Fitness ERP demo: three companies on the demo's chart of accounts,
cost centres, warehouses, items, price lists, customers, suppliers, taxes, banks, roles and users.

Safe to run again: every step skips what already exists.
Run: bench --site frontend execute lifetime_fitness.setup.masters.run
"""

import math

import frappe
from frappe.utils import add_months, cint, flt

from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.data import COMPANY_IDS


def log(*a):
	print("[ltf]", *a, flush=True)


def set_fields(doc, **values):
	"""Set only the fields this version of the doctype has; report the rest."""
	meta = frappe.get_meta(doc.doctype)
	for k, v in values.items():
		if meta.has_field(k) or k in ("name",):
			doc.set(k, v)
		else:
			log(f"  ({doc.doctype} has no field {k}; skipped)")
	return doc


def set_single(doctype, **values):
	doc = frappe.get_single(doctype)
	set_fields(doc, **values)
	doc.flags.ignore_mandatory = True
	doc.save(ignore_permissions=True)


def ensure(doctype, name, values, set_name=False):
	"""Insert a record if it does not exist yet. Returns the document."""
	if frappe.db.exists(doctype, name):
		return frappe.get_doc(doctype, name)
	doc = frappe.new_doc(doctype)
	set_fields(doc, **values)
	doc.flags.ignore_permissions = True
	doc.insert(set_name=name if set_name else None)
	return doc


def try_delete(doctype, name):
	"""Delete if nothing links to it any more; otherwise keep it (harmless) without undoing earlier work."""
	if not frappe.db.exists(doctype, name):
		return
	frappe.db.savepoint("ltf_try_delete")
	try:
		frappe.delete_doc(doctype, name, ignore_permissions=True)
	except Exception as e:
		frappe.db.rollback(save_point="ltf_try_delete")
		log(" kept", doctype, name, "-", frappe.as_unicode(e)[:100])


def run():
	frappe.flags.mute_emails = True
	steps = [
		settings, custom_fields, currencies_and_rates, fiscal_years, companies, charts_of_accounts, cost_centres,
		warehouses, company_defaults, uoms, item_groups_and_brands, territories_and_groups, payment_terms,
		sales_persons, price_list_docs, suppliers, customers, items, reorder_levels, price_lists, taxes, pricing_rules,
		modes_of_payment, banks, letter_heads, users,
	]
	for step in steps:
		log("step:", step.__name__)
		step()
		frappe.db.commit()
	frappe.clear_cache()
	log("masters done")


# ---------------------------------------------------------------------------------------------
def settings():
	set_single(
		"Stock Settings",
		valuation_method="Moving Average",
		allow_negative_stock=0,
		enable_serial_and_batch_no_for_item=1,
		use_serial_batch_fields=1,
		auto_create_serial_and_batch_bundle_for_outward=1,
		pick_serial_and_batch_based_on="Expiry",
		item_naming_by="Item Code",
	)
	set_single(
		"Accounts Settings",
		allow_multi_currency_invoices_against_single_party_account=1,
		check_supplier_invoice_uniqueness=0,
		unlink_payment_on_cancellation_of_invoice=1,
		book_asset_depreciation_entry_automatically=0,
		credit_controller="Accounts Manager",
	)
	set_single("Selling Settings", so_required="No", dn_required="No", allow_multiple_items=1, cust_master_name="Naming Series")
	set_single("Buying Settings", po_required="No", pr_required="No", allow_multiple_items=1, supp_master_name="Naming Series")
	set_single("System Settings", currency_precision="2", float_precision="3", number_format="#,###.##", date_format="dd-mm-yyyy")
	frappe.db.set_default("country", "United Arab Emirates")


def custom_fields():
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	stype = "Local\nExport\nProject\nOnline"
	ptype = "Local\nImport\nInter-company\nConsumables"
	fields = {
			"Company": [
				dict(fieldname="ltf_company_name_ar", label="Company Name (Arabic)", fieldtype="Data", insert_after="company_name", translatable=0),
				dict(fieldname="ltf_short_name", label="Short Name", fieldtype="Data", insert_after="abbr"),
				dict(fieldname="ltf_address", label="Address", fieldtype="Small Text", insert_after="ltf_short_name"),
			],
			"Customer": [
				dict(fieldname="ltf_reliability", label="Payment Reliability", fieldtype="Select", options="\ngood\naverage\nslow", insert_after="customer_group"),
				dict(fieldname="ltf_pays_by_pdc", label="Pays by Post-dated Cheque", fieldtype="Check", insert_after="ltf_reliability"),
			],
			"Supplier": [
				dict(fieldname="ltf_lead_days", label="Lead Time (days)", fieldtype="Int", insert_after="supplier_group"),
			],
			"Sales Invoice": [
				dict(fieldname="ltf_einv_section", label="E-Invoicing", fieldtype="Section Break", insert_after="remarks", collapsible=1),
				dict(fieldname="ltf_einv_status", label="E-Invoice Status", fieldtype="Data", read_only=1, no_copy=1, insert_after="ltf_einv_section", in_standard_filter=1),
				dict(fieldname="ltf_einv_kind", label="E-Invoice Type", fieldtype="Data", read_only=1, no_copy=1, insert_after="ltf_einv_status"),
				dict(fieldname="ltf_einv_col", fieldtype="Column Break", insert_after="ltf_einv_kind"),
				dict(fieldname="ltf_einv_id", label="E-Invoice UUID", fieldtype="Data", read_only=1, no_copy=1, insert_after="ltf_einv_col"),
				dict(fieldname="ltf_einv_steps", label="Clearance Trail", fieldtype="Small Text", read_only=1, no_copy=1, insert_after="ltf_einv_id"),
				dict(fieldname="ltf_einv_at", label="Cleared On", fieldtype="Date", read_only=1, no_copy=1, insert_after="ltf_einv_steps"),
			],
	}
	# remarks on documents ERPNext gives none (the demo keeps a free-text note on every document)
	for dt, after in (("Quotation", "terms"), ("Sales Order", "terms"), ("Stock Reconciliation", "items"), ("Landed Cost Voucher", "taxes")):
		fields.setdefault(dt, []).append(dict(fieldname="ltf_remarks", label="Remarks", fieldtype="Small Text", insert_after=after, no_copy=1))
	# (one list per doctype: Sales Invoice has both e-invoicing and the sale type)
	for dt, after in (("Quotation", "party_name"), ("Sales Order", "customer"), ("Delivery Note", "customer"), ("Sales Invoice", "customer")):
		fields.setdefault(dt, []).append(dict(fieldname="ltf_sale_type", label="Sale Type", fieldtype="Select", options=stype, default="Local", insert_after=after, in_standard_filter=1))
	for dt, after in (("Material Request", "material_request_type"), ("Purchase Order", "supplier"), ("Purchase Receipt", "supplier"), ("Purchase Invoice", "supplier")):
		fields.setdefault(dt, []).append(dict(fieldname="ltf_purchase_type", label="Purchase Type", fieldtype="Select", options=ptype, default="Local", insert_after=after, in_standard_filter=1))
	# why stock was written off (Damaged, Expired...), shown on the write-off register
	fields.setdefault("Stock Entry", []).append(dict(fieldname="ltf_reason", label="Write-off Reason", fieldtype="Data", insert_after="stock_entry_type", no_copy=1))
	# a credit note whose goods went back to the warehouse (the demo's "Return goods to warehouse")
	fields["Sales Invoice"].append(dict(fieldname="ltf_restock", label="Goods Returned to Warehouse", fieldtype="Check", insert_after="update_stock",
										depends_on="is_return", read_only=1, no_copy=1))
	create_custom_fields(fields, update=True)


def currencies_and_rates():
	fx = D.masters()["FX_TO_AED"]
	for cur in fx:
		frappe.db.set_value("Currency", cur, "enabled", 1)

	def add(d, f, t, rate):
		if f == t or frappe.db.exists("Currency Exchange", {"date": d, "from_currency": f, "to_currency": t}):
			return
		frappe.get_doc(
			{"doctype": "Currency Exchange", "date": d, "from_currency": f, "to_currency": t,
			 "exchange_rate": round(rate, 6), "for_buying": 1, "for_selling": 1}
		).insert(ignore_permissions=True)

	locals_ = ["AED", "SAR", "QAR"]
	for f in fx:
		if f == "EUR":
			continue
		for t in locals_:
			add("2025-01-01", f, t, fx[f] / fx[t])
	# the demo's EUR rate drifts month by month (eurToAedOn)
	for i in range(24):
		y, m = 2025 + i // 12, i % 12 + 1
		eur = round((3.96 + 0.06 * math.sin(i / 2.2) + i * 0.0025) * 10000) / 10000
		for t in locals_:
			add(f"{y}-{m:02d}-01", "EUR", t, eur / fx[t])


def fiscal_years():
	for y in ("2025", "2026"):
		fy = frappe.db.get_value("Fiscal Year", {"year_start_date": f"{y}-01-01"}, "name")
		doc = frappe.get_doc("Fiscal Year", fy) if fy else frappe.get_doc(
			{"doctype": "Fiscal Year", "year": y, "year_start_date": f"{y}-01-01", "year_end_date": f"{y}-12-31"}
		)
		have = {r.company for r in doc.get("companies", [])}
		if have:  # an empty list means every company; a partial list must name all three
			for c in COMPANY_IDS:
				if D.company_name(c) not in have and frappe.db.exists("Company", D.company_name(c)):
					doc.append("companies", {"company": D.company_name(c)})
		doc.flags.ignore_permissions = True
		doc.save() if fy else doc.insert()


def companies():
	for c in COMPANY_IDS:
		m = D.masters()["COMPANIES"][c]
		name = m["name"]
		values = dict(
			company_name=name, abbr=c, default_currency=m["currency"], country=m["country"], tax_id=m["taxId"],
			phone_no=m["phone"], email=m["email"], registration_details=f"{m['regNo']}\n{m['taxIdLabel']}: {m['taxId']}",
			ltf_company_name_ar=m["nameAr"], ltf_short_name=m["short"], ltf_address=m["address"],
			company_logo="/assets/lifetime_fitness/images/ltf-logo.png", enable_perpetual_inventory=1,
			chart_of_accounts="Standard",
		)
		if frappe.db.exists("Company", name):
			doc = frappe.get_doc("Company", name)
			set_fields(doc, **{k: v for k, v in values.items() if k not in ("abbr", "default_currency", "company_name", "chart_of_accounts")})
			doc.save(ignore_permissions=True)
			continue
		frappe.local.flags.ignore_chart_of_accounts = True
		try:
			doc = frappe.new_doc("Company")
			set_fields(doc, **values)
			doc.insert(ignore_permissions=True)
		finally:
			frappe.local.flags.ignore_chart_of_accounts = False
	fiscal_years()  # the companies now exist; make sure both years list them


def charts_of_accounts():
	from erpnext.accounts.doctype.account.chart_of_accounts.chart_of_accounts import create_charts
	from erpnext.accounts.doctype.chart_of_accounts_importer.chart_of_accounts_importer import unset_existing_data

	for c in COMPANY_IDS:
		company = D.company_name(c)
		if frappe.db.exists("Account", D.account("1200", c)):
			continue
		if frappe.db.count("GL Entry", {"company": company}):
			frappe.throw(f"{company} already has ledger entries; its chart cannot be replaced")
		# ERPNext's own chart (created by the setup wizard) goes; the demo's chart replaces it
		for dt in ("Item Tax Template",):
			for n in frappe.get_all(dt, {"company": company}, pluck="name"):
				frappe.delete_doc(dt, n, ignore_permissions=True, force=True)
		for wh in frappe.get_all("Warehouse", {"company": company}, pluck="name"):
			frappe.db.set_value("Warehouse", wh, "account", None)
		if frappe.db.exists("DocType", "Expense Claim Account"):  # Frappe HR's defaults point at the old chart
			frappe.db.delete("Expense Claim Account", {"company": company})
		unset_existing_data(company)
		create_charts(company, custom_chart=chart_tree(c))
		log(" chart for", company, frappe.db.count("Account", {"company": company}), "accounts")


def chart_tree(c):
	cur = D.currency(c)
	accts = list(D.masters()["COA"]) + list(D.EXTRA_ACCOUNTS.values())
	nodes, tree = {}, {}
	for a in accts:
		node = {"account_number": a["code"], "account_currency": cur}
		if a.get("isGroup"):
			node["is_group"] = 1
		if D.ACCOUNT_TYPES.get(a["code"]):
			node["account_type"] = D.ACCOUNT_TYPES[a["code"]]
		nodes[a["code"]] = node
	for a in accts:
		node = nodes[a["code"]]
		if a.get("parent"):
			nodes[a["parent"]][a["name"]] = node
		else:
			node["root_type"] = a["root"]
			tree[a["name"]] = node
	return tree


def cost_centres():
	for c in COMPANY_IDS:
		company = D.company_name(c)
		root = frappe.db.get_value("Cost Center", {"company": company, "is_group": 1, "parent_cost_center": ["in", ("", None)]}, "name")
		if not root:
			root = frappe.get_doc({"doctype": "Cost Center", "cost_center_name": company, "is_group": 1, "company": company}).insert(ignore_permissions=True).name
		for cc in D.masters()["COST_CENTRES"][c]:
			if frappe.db.exists("Cost Center", D.cost_centre(cc["code"])):
				continue
			frappe.get_doc(
				{"doctype": "Cost Center", "cost_center_name": cc["name"], "cost_center_number": cc["code"],
				 "parent_cost_center": root, "company": company, "is_group": 0}
			).insert(ignore_permissions=True)
		frappe.db.set_value("Company", company, {"cost_center": D.head_office(c), "round_off_cost_center": D.head_office(c), "depreciation_cost_center": D.head_office(c)})
		try_delete("Cost Center", f"Main - {c}")


def warehouses():
	types = {w["type"] for c in COMPANY_IDS for w in D.masters()["WAREHOUSES"][c]}
	for t in types:
		ensure("Warehouse Type", t, {"name": t}, set_name=True)
	for c in COMPANY_IDS:
		company = D.company_name(c)
		root = f"All Warehouses - {c}"
		if not frappe.db.exists("Warehouse", root):
			frappe.get_doc({"doctype": "Warehouse", "warehouse_name": "All Warehouses", "is_group": 1, "company": company}).insert(ignore_permissions=True)
		for w in D.masters()["WAREHOUSES"][c]:
			if frappe.db.exists("Warehouse", D.warehouse(w["name"], c)):
				continue
			frappe.get_doc(
				{"doctype": "Warehouse", "warehouse_name": w["name"], "parent_warehouse": root, "company": company,
				 "warehouse_type": w["type"], "city": w["city"]}
			).insert(ignore_permissions=True)
		# ERPNext's starter warehouses are not part of the demo
		frappe.db.set_value("Company", company, {
			"default_warehouse": D.main_warehouse(c), "default_warehouse_for_sales_return": D.main_warehouse(c),
			"default_in_transit_warehouse": None, "default_wip_warehouse": None, "default_fg_warehouse": None,
			"default_scrap_warehouse": None, "sample_retention_warehouse": None,
		})
		for n in ("Stores", "Work In Progress", "Finished Goods", "Goods In Transit"):
			try_delete("Warehouse", f"{n} - {c}")


def company_defaults():
	for c in COMPANY_IDS:
		A = lambda code: D.account(code, c)  # noqa: E731
		doc = frappe.get_doc("Company", D.company_name(c))
		set_fields(
			doc,
			default_receivable_account=A("1200"), default_payable_account=A("2100"), default_cash_account=A("1110"),
			default_bank_account=A("1120"), round_off_account=A("6950"), write_off_account=A("6800"),
			exchange_gain_loss_account=A("6900"), unrealized_exchange_gain_loss_account=A("6900"),
			default_income_account=A("4100"), default_expense_account=A("5100"),
			stock_received_but_not_billed=A("2150"), default_inventory_account=A("1300"),
			stock_adjustment_account=A("5200"), expenses_included_in_valuation=A("5400"),
			accumulated_depreciation_account=A("1610"), depreciation_expense_account=A("6600"),
			default_payroll_payable_account=A("2450"), default_employee_advance_account=A("1450"),
			default_deferred_expense_account=A("1500"), default_expense_claim_payable_account=A("2400"),
			cost_center=D.head_office(c), round_off_cost_center=D.head_office(c), depreciation_cost_center=D.head_office(c),
			enable_perpetual_inventory=1,
			valuation_method="Moving Average",  # v16 keeps it per company; the demo values stock at moving average
		)
		doc.save(ignore_permissions=True)
	frappe.db.set_single_value("Global Defaults", {"default_company": D.company_name("AE"), "default_currency": "AED", "country": "United Arab Emirates"})


def uoms():
	M = D.masters()
	for u in sorted({u for it in M["ITEMS"] + M["SERVICE_ITEMS"] for u in it["uoms"]}):
		doc = ensure("UOM", u, {"uom_name": u}, set_name=False)
		if not doc.must_be_whole_number:
			frappe.db.set_value("UOM", u, "must_be_whole_number", 1)
	ensure("UOM", "Kg", {"uom_name": "Kg"})


def item_groups_and_brands():
	M = D.masters()
	for cat in list(M["CATEGORIES"]) + ["Service"]:
		ensure("Item Group", cat, {"item_group_name": cat, "parent_item_group": "All Item Groups", "is_group": 0})
	for g in ("Products", "Raw Material", "Services", "Sub Assemblies", "Consumable"):
		if not frappe.db.exists("Item", {"item_group": g}):
			try_delete("Item Group", g)
	for b in sorted({i["brand"] for i in M["ITEMS"] + M["SERVICE_ITEMS"]}):
		ensure("Brand", b, {"brand": b})
	for cat, hs in M["HS_CODE"].items():
		if hs and hs != "—":
			ensure("Customs Tariff Number", hs, {"tariff_number": hs, "description": f"{cat} (demo HS code)"})


def supplier_for(item, c):
	"""The demo's supplierFor(): where each company buys an item."""
	M = D.masters()
	sup = {s["id"]: s for s in M["SUPPLIERS"]}
	if c == "SA" and item["category"] == "Nutrition":
		return "SUP-13"
	if c == "SA" and item["code"] == "AC-FL01":
		return "SUP-12"
	if c == "QA" and item["category"] == "Accessories":
		return "SUP-15"
	if c != "AE" and sup[item["supplier"]]["country"] == "UAE":
		return "SUP-17"
	return item["supplier"]


def items():
	M = D.masters()
	sup = {s["id"]: s for s in M["SUPPLIERS"]}
	for it in M["ITEMS"] + M["SERVICE_ITEMS"]:
		if frappe.db.exists("Item", it["code"]):
			continue
		service = bool(it.get("service"))
		doc = frappe.new_doc("Item")
		set_fields(
			doc,
			item_code=it["code"], item_name=it["name"], description=it["name"], item_group=it["category"],
			stock_uom=it["uom"], brand=it["brand"], is_stock_item=0 if service else 1, include_item_in_manufacturing=0,
			valuation_method="Moving Average",
			is_sales_item=1, is_purchase_item=0 if service else 1,
			has_batch_no=1 if it.get("batch") else 0, create_new_batch=0, has_expiry_date=1 if it.get("batch") else 0,
			shelf_life_in_days=cint((it.get("shelfMonths") or 0) * 30) or None,
			has_serial_no=1 if it.get("serial") else 0,
			valuation_rate=it["cost"] or 0, standard_rate=0,
			customs_tariff_number=None if service else M["HS_CODE"][it["category"]],
			weight_per_unit=M["UNIT_KG"].get(it["category"]) or 0, weight_uom="Kg" if not service else None,
			country_of_origin=None if service or not it.get("supplier") else _country(sup[it["supplier"]]["country"]),
		)
		for u, f in it["uoms"].items():
			if u != it["uom"]:
				doc.append("uoms", {"uom": u, "conversion_factor": f})
		if it.get("barcode"):
			doc.append("barcodes", {"barcode": it["barcode"]})
		for c in COMPANY_IDS:
			# explicit income account: ERPNext otherwise adopts the first non-default one it sees (a credit note's 4200)
			row = {"company": D.company_name(c), "default_warehouse": None if service else D.main_warehouse(c),
				   "income_account": D.account("4100", c)}
			if not service:
				row["default_supplier"] = supplier_for(it, c)
			doc.append("item_defaults", row)
		doc.flags.ignore_permissions = True
		doc.insert()


REORDER_SHARE = {"AE": 1, "SA": 0.78, "QA": 0.27}


def reorder_levels():
	"""Re-order level and quantity at each company's main warehouse, from the item's demand as in the demo. The
	screens suggest the reorders; ERPNext must not raise material requests by itself every night (auto indent)."""
	set_single("Stock Settings", auto_indent=0)
	for it in D.masters()["ITEMS"]:
		if it.get("service") or not it.get("demand") or not frappe.db.exists("Item", it["code"]):
			continue
		rows = []
		for c in COMPANY_IDS:
			level = max(2, math.ceil(it["demand"] * REORDER_SHARE[c] * 0.9))
			rows.append({"warehouse": D.main_warehouse(c), "warehouse_reorder_level": level,
						 "warehouse_reorder_qty": level, "material_request_type": "Purchase"})
		doc = frappe.get_doc("Item", it["code"])
		have = {(r.warehouse, flt(r.warehouse_reorder_level)) for r in doc.get("reorder_levels")}
		if have == {(r["warehouse"], flt(r["warehouse_reorder_level"])) for r in rows}:
			continue
		doc.set("reorder_levels", rows)
		doc.flags.ignore_permissions = True
		doc.save()


def item_income_accounts():
	"""Pin every item's income account per company to 4100 Sales (see items())."""
	for row in frappe.get_all("Item Default", {"parenttype": "Item", "parent": ["!=", "ADVANCE"]}, ["name", "company"]):
		c = frappe.get_cached_value("Company", row.company, "abbr")
		frappe.db.set_value("Item Default", row.name, "income_account", D.account("4100", c), update_modified=False)
	frappe.clear_cache(doctype="Item")


def _country(name):
	return {"UAE": "United Arab Emirates", "KSA": "Saudi Arabia"}.get(name, name)


def js_round(v):
	"""JavaScript's Math.round (halves go up), which the demo's prices use."""
	return math.floor(v + 0.5)


SELLING_LISTS = {"AE": "Standard Selling", "SA": "Standard Selling SAR", "QA": "Standard Selling QAR"}
BUYING_LISTS = {"AED": "Standard Buying", "SAR": "Standard Buying SAR", "QAR": "Standard Buying QAR", "USD": "Standard Buying USD", "EUR": "Standard Buying EUR"}


def price_list_docs():
	for c, pl in SELLING_LISTS.items():
		ensure("Price List", pl, {"price_list_name": pl, "currency": D.currency(c), "selling": 1, "enabled": 1})
		frappe.db.set_value("Price List", pl, "currency", D.currency(c))
	for cur, pl in BUYING_LISTS.items():
		ensure("Price List", pl, {"price_list_name": pl, "currency": cur, "buying": 1, "enabled": 1})
		frappe.db.set_value("Price List", pl, "currency", cur)


def price_lists():
	M = D.masters()
	fx = M["FX_TO_AED"]
	sup = {s["id"]: s for s in M["SUPPLIERS"]}
	selling, buying = SELLING_LISTS, BUYING_LISTS

	def price(pl, item, rate, uom, supplier=None):
		f = {"price_list": pl, "item_code": item}
		if supplier:
			f["supplier"] = supplier
		if frappe.db.exists("Item Price", f):
			return
		frappe.get_doc({"doctype": "Item Price", **f, "price_list_rate": rate, "uom": uom}).insert(ignore_permissions=True)

	for it in M["ITEMS"] + M["SERVICE_ITEMS"]:
		for c, pl in selling.items():
			v = it["price"] / fx[D.currency(c)]
			price(pl, it["code"], js_round(v) if v >= 100 else js_round(v * 4) / 4, it["uom"])
		if it.get("service"):
			continue
		for c in COMPANY_IDS:  # the demo's supplierRate(): cost in the supplier's currency, internal at cost + 8%
			s = sup[supplier_for(it, c)]
			rate = round(it["cost"] * 1.08, 2) if s.get("internal") else round(it["cost"] * (0.93 if s["currency"] in ("USD", "EUR") else 1) / fx[s["currency"]], 2)
			price(buying[s["currency"]], it["code"], rate, it["uom"], supplier=s["id"])


def territories_and_groups():
	for t in ("United Arab Emirates", "Saudi Arabia", "Qatar"):
		ensure("Territory", t, {"territory_name": t, "parent_territory": "All Territories", "is_group": 0})
	selling = {"AE": "Standard Selling", "SA": "Standard Selling SAR", "QA": "Standard Selling QAR"}
	for g in ("Gym Chain", "Hotel & Corporate", "Retail Partner", "Studio", "Walk-in", "Inter-company"):
		ensure("Customer Group", g, {"customer_group_name": g, "parent_customer_group": "All Customer Groups", "is_group": 0})
	for g in sorted({s["category"] for s in D.masters()["SUPPLIERS"]}):
		ensure("Supplier Group", g, {"supplier_group_name": g, "parent_supplier_group": "All Supplier Groups"})
	del selling


def payment_terms():
	for days in (0, 15, 30, 45, 60):
		name = "Due on Receipt" if days == 0 else f"Net {days}"
		ensure("Payment Term", name, {"payment_term_name": name, "invoice_portion": 100, "due_date_based_on": "Day(s) after invoice date", "credit_days": days})
		if not frappe.db.exists("Payment Terms Template", name):
			frappe.get_doc(
				{"doctype": "Payment Terms Template", "template_name": name,
				 "terms": [{"payment_term": name, "invoice_portion": 100, "due_date_based_on": "Day(s) after invoice date", "credit_days": days}]}
			).insert(ignore_permissions=True)


def terms_template(days):
	return "Due on Receipt" if not days else f"Net {days}"


def sales_persons():
	for sp_id, sp in D.masters()["SALES_PERSONS"].items():
		ensure("Sales Person", sp["name"], {"sales_person_name": sp["name"], "parent_sales_person": "Sales Team", "is_group": 0, "enabled": 1})


def customers():
	M = D.masters()
	sps = M["SALES_PERSONS"]
	selling = {"AE": "Standard Selling", "SA": "Standard Selling SAR", "QA": "Standard Selling QAR"}
	for cu in M["CUSTOMERS"]:
		if frappe.db.exists("Customer", cu["id"]):
			continue
		c = cu["company"]
		doc = frappe.new_doc("Customer")
		set_fields(
			doc, customer_name=cu["name"], customer_group=cu["group"],
			territory={"AE": "United Arab Emirates", "SA": "Saudi Arabia", "QA": "Qatar"}[c],
			customer_type="Individual" if cu["group"] == "Walk-in" else "Company", default_currency=D.currency(c),
			default_price_list=selling[c], tax_id=cu.get("taxId"), payment_terms=terms_template(cu["terms"]),
			ltf_reliability=cu["reliability"], ltf_pays_by_pdc=1 if cu.get("pdc") else 0,
		)
		if cu["creditLimit"]:
			doc.append("credit_limits", {"company": D.company_name(c), "credit_limit": cu["creditLimit"]})
		sp = sps.get(cu["salesPerson"])
		if sp:
			doc.append("sales_team", {"sales_person": sp["name"], "allocated_percentage": 100})
		if cu.get("internal"):
			set_fields(doc, is_internal_customer=1, represents_company=D.company_name(cu["internal"]))
			doc.append("companies", {"company": D.company_name(c)})
		doc.flags.ignore_permissions = True
		doc.insert(set_name=cu["id"])
		_contact_and_address("Customer", cu["id"], cu["name"], cu.get("contact"), cu.get("email"), cu.get("phone"), cu.get("city"), c)


def suppliers():
	M = D.masters()
	for s in M["SUPPLIERS"]:
		if frappe.db.exists("Supplier", s["id"]):
			continue
		doc = frappe.new_doc("Supplier")
		set_fields(
			doc, supplier_name=s["name"], supplier_group=s["category"], country=_country(s["country"]),
			default_currency=s["currency"], payment_terms=terms_template(s["terms"]), ltf_lead_days=s["leadDays"],
			supplier_type="Company",
			default_price_list={"AED": "Standard Buying", "SAR": "Standard Buying SAR", "QAR": "Standard Buying QAR", "USD": "Standard Buying USD", "EUR": "Standard Buying EUR"}[s["currency"]],
		)
		if s.get("internal"):
			set_fields(doc, is_internal_supplier=1, represents_company=D.company_name(s["internal"]))
			for c in ("SA", "QA"):
				doc.append("companies", {"company": D.company_name(c)})
		doc.flags.ignore_permissions = True
		doc.insert(set_name=s["id"])
		_contact_and_address("Supplier", s["id"], s["name"], s.get("contact"), s.get("email"), s.get("phone"), None, None, country=_country(s["country"]))


def clean_email(email):
	"""Some demo emails end the local part with a dot ('name.@client.demo'), which Frappe rejects."""
	import re

	return re.sub(r"\.+@", "@", email.strip()) if email else None


def _contact_and_address(link_doctype, link_name, title, person, email, phone, city, c, country=None):
	email = clean_email(email)
	country = country or {"AE": "United Arab Emirates", "SA": "Saudi Arabia", "QA": "Qatar"}.get(c)
	if person and not frappe.db.exists("Dynamic Link", {"link_doctype": link_doctype, "link_name": link_name, "parenttype": "Contact"}):
		first, _, last = person.partition(" ")
		ct = frappe.get_doc({"doctype": "Contact", "first_name": first, "last_name": last, "company_name": title,
							 "links": [{"link_doctype": link_doctype, "link_name": link_name}]})
		if email:
			ct.append("email_ids", {"email_id": email, "is_primary": 1})
		if phone:
			ct.append("phone_nos", {"phone": phone, "is_primary_mobile_no": 1})
		ct.insert(ignore_permissions=True)
		frappe.db.set_value(link_doctype, link_name, {
			"customer_primary_contact" if link_doctype == "Customer" else "supplier_primary_contact": ct.name,
			"email_id": email, "mobile_no": phone,
		})
	if country and not frappe.db.exists("Dynamic Link", {"link_doctype": link_doctype, "link_name": link_name, "parenttype": "Address"}):
		frappe.get_doc({"doctype": "Address", "address_title": title, "address_type": "Billing", "address_line1": city or country,
						"city": city or country, "country": country, "is_primary_address": 1,
						"links": [{"link_doctype": link_doctype, "link_name": link_name}]}).insert(ignore_permissions=True)


def tax_template_name(kind, c):
	rate = D.masters()["COMPANIES"][c]["vatRate"]
	return {"vat": f"VAT {rate}% - {c}", "zero": f"Zero Rated - {c}", "rc": f"Import VAT Reverse Charge - {c}", "customs": f"Import VAT Paid at Customs - {c}"}[kind]


def taxes():
	for c in COMPANY_IDS:
		company = D.company_name(c)
		rate = D.masters()["COMPANIES"][c]["vatRate"]
		A = lambda code: D.account(code, c)  # noqa: E731
		if not rate:
			continue  # Qatar: no VAT
		sales = [("vat", [{"charge_type": "On Net Total", "account_head": A("2200"), "rate": rate, "description": f"VAT {rate}%"}], 1),
				 ("zero", [{"charge_type": "On Net Total", "account_head": A("2200"), "rate": 0, "description": "VAT 0% (zero rated)"}], 0)]
		for kind, rows, default in sales:
			title = tax_template_name(kind, c).rsplit(" - ", 1)[0]
			if not frappe.db.exists("Sales Taxes and Charges Template", tax_template_name(kind, c)):
				frappe.get_doc({"doctype": "Sales Taxes and Charges Template", "title": title, "company": company, "is_default": default,
								"taxes": [dict(r, cost_center=D.head_office(c)) for r in rows]}).insert(ignore_permissions=True)
		purchase = [("vat", [{"charge_type": "On Net Total", "account_head": A("1400"), "rate": rate, "description": f"Input VAT {rate}%", "category": "Total", "add_deduct_tax": "Add"}], 1)]
		if c == "AE":
			purchase.append(("rc", [
				{"charge_type": "On Net Total", "account_head": A("1400"), "rate": rate, "description": "Import VAT recoverable (reverse charge)", "category": "Total", "add_deduct_tax": "Add"},
				{"charge_type": "On Net Total", "account_head": A("2200"), "rate": rate, "description": "Import VAT payable (reverse charge)", "category": "Total", "add_deduct_tax": "Deduct"},
			], 0))
		else:
			purchase.append(("customs", [
				{"charge_type": "On Net Total", "account_head": A("1400"), "rate": rate, "description": "Import VAT paid at customs", "category": "Total", "add_deduct_tax": "Add"},
				{"charge_type": "On Net Total", "account_head": A("2300"), "rate": rate, "description": "Import VAT due to customs agent", "category": "Total", "add_deduct_tax": "Deduct"},
			], 0))
		for kind, rows, default in purchase:
			title = tax_template_name(kind, c).rsplit(" - ", 1)[0]
			if not frappe.db.exists("Purchase Taxes and Charges Template", tax_template_name(kind, c)):
				frappe.get_doc({"doctype": "Purchase Taxes and Charges Template", "title": title, "company": company, "is_default": default,
								"taxes": [dict(r, cost_center=D.head_office(c)) for r in rows]}).insert(ignore_permissions=True)


def pricing_rules():
	groups = {"Gym Chain": 8, "Hotel & Corporate": 5, "Retail Partner": 10, "Studio": 3}
	for g, pct in groups.items():
		title = f"{g} discount {pct}%"
		if frappe.db.exists("Pricing Rule", {"title": title}):
			continue
		frappe.get_doc({
			"doctype": "Pricing Rule", "title": title, "apply_on": "Item Group", "item_groups": [{"item_group": "All Item Groups"}],
			"applicable_for": "Customer Group", "customer_group": g, "selling": 1, "rate_or_discount": "Discount Percentage",
			"discount_percentage": pct, "price_or_product_discount": "Price", "priority": "1",
		}).insert(ignore_permissions=True)


def modes_of_payment():
	for mop, code, typ in (("Cash", "1110", "Cash"), ("Bank Transfer", "1120", "Bank"), ("Cheque", "1130", "Bank"), ("Card", "1130", "Bank")):
		doc = ensure("Mode of Payment", mop, {"mode_of_payment": mop, "type": typ, "enabled": 1})
		have = {r.company for r in doc.accounts}
		for c in COMPANY_IDS:
			if D.company_name(c) not in have:
				doc.append("accounts", {"company": D.company_name(c), "default_account": D.account(code, c)})
		doc.save(ignore_permissions=True)


def banks():
	for c in COMPANY_IDS:
		bank = D.masters()["COMPANIES"][c]["bank"]
		ensure("Bank", bank, {"bank_name": bank})
		for code, label in (("1120", "Main Operating"), ("1130", "Collections")):
			name = f"{label} - {bank}"
			if frappe.db.exists("Bank Account", {"account": D.account(code, c)}):
				continue
			frappe.get_doc({"doctype": "Bank Account", "account_name": label, "bank": bank, "account": D.account(code, c),
							"company": D.company_name(c), "is_company_account": 1, "is_default": 1 if code == "1120" else 0,
							"iban": None}).insert(ignore_permissions=True)
			del name


def letter_heads():
	for c in COMPANY_IDS:
		m = D.masters()["COMPANIES"][c]
		name = f"Lifetime Fitness - {c}"
		if frappe.db.exists("Letter Head", name):
			continue
		html = (
			'<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #fa4e1d;padding-bottom:8px">'
			'<img src="/assets/lifetime_fitness/images/ltf-logo-print.png" style="height:56px">'
			f'<div style="text-align:right;font-size:11px;color:#57534e"><b style="color:#1c1917;font-size:13px">{m["name"]}</b><br>'
			f'<span dir="rtl">{m["nameAr"]}</span><br>{m["address"]}<br>{m["taxIdLabel"]}: {m["taxId"]} · {m["phone"]}</div></div>'
		)
		frappe.get_doc({"doctype": "Letter Head", "letter_head_name": name, "source": "HTML", "content": html,
						"is_default": 1 if c == "AE" else 0}).insert(ignore_permissions=True)
		frappe.db.set_value("Company", D.company_name(c), "default_letter_head", name)


def users():
	from frappe.utils.password import update_password

	for profile, roles in D.ROLE_PROFILES.items():
		roles = [r for r in roles if frappe.db.exists("Role", r)]
		doc = frappe.get_doc("Role Profile", profile) if frappe.db.exists("Role Profile", profile) else frappe.new_doc("Role Profile")
		doc.role_profile = profile
		doc.set("roles", [{"role": r} for r in roles])
		doc.save(ignore_permissions=True) if not doc.is_new() else doc.insert(ignore_permissions=True)

	for u in D.state()["users"]:
		email = u["email"]
		first, _, last = u["name"].partition(" ")
		if not frappe.db.exists("User", email):
			doc = frappe.get_doc({"doctype": "User", "email": email, "first_name": first, "last_name": last,
								  "send_welcome_email": 0, "user_type": "System User", "role_profiles": [{"role_profile": u["role"]}],
								  "enabled": 1 if u.get("active", True) else 0, "language": "en", "time_zone": "Asia/Dubai"})
			doc.flags.ignore_permissions = True
			doc.insert()
		else:
			doc = frappe.get_doc("User", email)
			if u["role"] not in {r.role_profile for r in doc.role_profiles}:
				doc.set("role_profiles", [{"role_profile": u["role"]}])
				doc.save(ignore_permissions=True)
		update_password(email, D.DEMO_PASSWORD)
		# users restricted to some companies see only those (the demo's company access)
		allowed = [D.company_name(x) for x in u["companies"]]
		frappe.db.delete("User Permission", {"user": email, "allow": "Company"})
		if len(allowed) < len(COMPANY_IDS):
			for i, comp in enumerate(allowed):
				frappe.get_doc({"doctype": "User Permission", "user": email, "allow": "Company", "for_value": comp,
								"is_default": 1 if i == 0 else 0, "apply_to_all_doctypes": 1}).insert(ignore_permissions=True)
		frappe.defaults.set_user_default("company", allowed[0], email)
