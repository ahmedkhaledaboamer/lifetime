"""Master data in the shape of the engine's data/masters.ts, read from ERPNext (the inverse of setup/masters.py).

export_masters() -> {COMPANIES, WAREHOUSES, ITEMS, ITEM, SERVICE_ITEMS, SUPPLIERS, SUPPLIER, CUSTOMERS, CUSTOMER,
                     SALES_PERSONS, COA, ACCOUNT, COST_CENTRES, COST_CENTRE, FX_TO_AED}

What ERPNext holds wins, so records added or edited there show in the screens. What it does not hold (the demo's
simulation parameters such as a customer's weight or an item's demand, a company's colour, an account's report group)
comes from the demo snapshot's record with the same id, and new records get the defaults the engine's own import
gives them. Lists keep the snapshot's order; records new in ERPNext follow in creation order. The maps (ITEM,
CUSTOMER, SUPPLIER, ACCOUNT, COST_CENTRE) hold the very objects of the lists.

Check against the snapshot: bench --site frontend execute lifetime_fitness.ltf_state.masters.compare_masters
"""

import math
from collections import Counter, defaultdict

import frappe
from frappe.utils import cint, flt, getdate, nowdate

from lifetime_fitness.ltf_state import common
from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.masters import REORDER_SHARE, SELLING_LISTS, clean_email

KEYS = ("COMPANIES", "WAREHOUSES", "ITEMS", "ITEM", "SERVICE_ITEMS", "SUPPLIERS", "SUPPLIER", "CUSTOMERS", "CUSTOMER",
		"SALES_PERSONS", "COA", "ACCOUNT", "COST_CENTRES", "COST_CENTRE", "FX_TO_AED")

COUNTRY_SHORT = {"United Arab Emirates": "UAE"}  # the demo's suppliers say "UAE"; setup._country() spells it out
FIXED_ASSET_TYPES = ("Fixed Asset", "Accumulated Depreciation", "Capital Work in Progress")
PALETTE = ("#2952e3", "#0ea5a4", "#d97706", "#7c3aed", "#db2777", "#059669")


def _num(v, nd=2):
	"""A number as the demo writes it: rounded, whole values as int."""
	v = round(flt(v), nd)
	return int(v) if v == int(v) else v


def _ordered(snap_ids, recs):
	"""recs {id: record} in ERPNext's creation order -> the snapshot's records in its order, then the new ones."""
	out = [recs[i] for i in snap_ids if i in recs]
	known = set(snap_ids)
	return out + [r for i, r in recs.items() if i not in known]


def _by(rows, key="parent"):
	out = defaultdict(list)
	for r in rows:
		out[r[key]].append(r)
	return out


def export_masters() -> dict:
	S = D.masters()
	today = getdate(nowdate())
	cos = _companies(S)
	whs = _warehouses(S, cos)
	cost_centres = _cost_centres(S, cos, whs)
	sps = _sales_persons(S, cos)
	contacts, addresses = _contacts(), _addresses()
	terms = _terms()
	suppliers = _suppliers(S, cos, contacts, terms)
	customers = _customers(S, cos, sps, contacts, addresses, terms, today)
	_fill_sales_person_companies(sps, customers)
	items, services = _items(S, cos, suppliers, today)
	coa = _accounts(S, cos)
	m = {
		"COMPANIES": cos,
		"WAREHOUSES": whs,
		"ITEMS": items,
		"ITEM": {x["code"]: x for x in items + services},
		"SERVICE_ITEMS": services,
		"SUPPLIERS": suppliers,
		"SUPPLIER": {x["id"]: x for x in suppliers},
		"CUSTOMERS": customers,
		"CUSTOMER": {x["id"]: x for x in customers},
		"SALES_PERSONS": sps,
		"COA": coa,
		"ACCOUNT": {x["code"]: x for x in coa},
		"COST_CENTRES": cost_centres,
		"COST_CENTRE": {x["code"]: x for c in cost_centres for x in cost_centres[c]},
		"FX_TO_AED": _fx(S, today),
	}
	return m


# ---------------------------------------------------------------------------------------------
# companies, warehouses, cost centres


def _companies(S):
	"""The engine's companies (its COMPANY_IDS; other ERPNext companies have no place in it)."""
	snap = S["COMPANIES"]
	rows = frappe.get_all(
		"Company",
		fields=["name", "abbr", "default_currency", "country", "tax_id", "phone_no", "email", "registration_details",
				"ltf_company_name_ar", "ltf_short_name", "ltf_address", "default_warehouse"],
	)
	vat = {r.company: flt(r.rate) for r in frappe.db.sql(
		"""select t.company, max(d.rate) rate from `tabSales Taxes and Charges Template` t
		join `tabSales Taxes and Charges` d on d.parent = t.name and d.parenttype = 'Sales Taxes and Charges Template'
		where t.is_default = 1 and t.disabled = 0 group by t.company""", as_dict=True)}
	banks = {}
	for r in frappe.get_all("Bank Account", {"is_company_account": 1}, ["company", "bank"], order_by="is_default desc, creation"):
		banks.setdefault(r.company, r.bank)
	out = {}
	by_abbr = {r.abbr: r for r in rows}
	for i, c in enumerate([x for x in common.CO_ORDER if x in snap] + [x for x in snap if x not in common.CO_ORDER]):
		r = by_abbr.get(c)
		if not r:
			continue
		s = snap.get(c) or {}
		reg = (r.registration_details or "").split("\n")
		label = reg[1].partition(": ")[0].strip() if len(reg) > 1 and ": " in reg[1] else ""
		out[c] = {
			"id": c,
			"name": r.name,
			"nameAr": r.ltf_company_name_ar or s.get("nameAr", ""),
			"short": r.ltf_short_name or s.get("short") or r.name,
			"country": r.country or s.get("country", ""),
			"currency": r.default_currency or s.get("currency", "AED"),
			"vatRate": _num(vat.get(r.name, 0)),
			"taxIdLabel": label or s.get("taxIdLabel") or "Tax ID",
			"taxId": r.tax_id or s.get("taxId", ""),
			"regNo": reg[0].strip() or s.get("regNo", ""),
			"address": r.ltf_address or s.get("address", ""),
			"phone": r.phone_no or s.get("phone", ""),
			"email": r.email or s.get("email", ""),
			"fiscalYearStart": s.get("fiscalYearStart", "01-01"),
			"bank": banks.get(r.name) or s.get("bank", ""),
			"color": s.get("color") or PALETTE[i % len(PALETTE)],
		}
	return out


def _warehouses(S, cos):
	names = {co["name"]: c for c, co in cos.items()}
	main = {r.name: r.default_warehouse for r in frappe.get_all("Company", fields=["name", "default_warehouse"])}
	rows = frappe.get_all("Warehouse", {"is_group": 0}, ["name", "company", "warehouse_type", "city", "disabled"], order_by="creation")
	recs = defaultdict(dict)
	for r in rows:
		c = names.get(r.company)
		if not c:
			continue
		name = common.wh(r.name)
		s = next((x for x in S["WAREHOUSES"].get(c, []) if x["name"] == name), None)
		if r.disabled and not s:
			continue
		w = {"name": name, "type": r.warehouse_type or (s or {}).get("type") or "Store", "city": r.city or (s or {}).get("city", "")}
		is_main = r.name == main[r.company] if main.get(r.company) else (s or {}).get("main")  # the company's default warehouse
		if is_main:
			w["main"] = True
		recs[c][name] = w
	return {c: _ordered([x["name"] for x in S["WAREHOUSES"].get(c, [])], recs[c]) for c in cos}


def _cost_centres(S, cos, whs):
	names = {co["name"]: c for c, co in cos.items()}
	snap = {x["code"]: x for c in S["COST_CENTRES"] for x in S["COST_CENTRES"][c]}
	rows = frappe.get_all("Cost Center", {"is_group": 0}, ["name", "cost_center_name", "cost_center_number", "company", "disabled"], order_by="creation")
	recs = defaultdict(dict)
	for r in rows:
		c = names.get(r.company)
		if not c:
			continue
		code = r.cost_center_number or r.name  # as common.cc()
		s = snap.get(code)
		if r.disabled and not s:
			continue
		x = {"code": code, "name": r.cost_center_name, "c": c}
		if s:
			x["type"] = s["type"]
			if s.get("wh"):
				x["wh"] = s["wh"]
		else:  # the demo names a branch cost centre "<city> <Distribution|Showroom|Store>" after its warehouse
			w = next((w for w in whs.get(c, []) if r.cost_center_name in (w["name"], f"{w['city']} {w['type']}")), None)
			x["type"] = ("Wholesale" if w["type"] == "Distribution" else "Retail") if w else "Overheads"
			if w:
				x["wh"] = w["name"]
		recs[c][code] = x
	return {c: _ordered([x["code"] for x in S["COST_CENTRES"].get(c, [])], recs[c]) for c in cos}


# ---------------------------------------------------------------------------------------------
# parties


def _terms():
	"""Payment Terms Template -> days (the demo's terms)."""
	days = defaultdict(int)
	for r in frappe.get_all("Payment Terms Template Detail", {"parenttype": "Payment Terms Template"}, ["parent", "credit_days", "credit_months"]):
		days[r.parent] = max(days[r.parent], cint(r.credit_days) + 30 * cint(r.credit_months))
	return dict(days)


def _contacts():
	"""{(doctype, name): [contact rows]} for customers and suppliers, primary ones first."""
	rows = frappe.db.sql(
		"""select dl.link_doctype, dl.link_name, c.name, c.first_name, c.last_name, c.full_name, c.email_id,
			c.mobile_no, c.phone, c.is_primary_contact
		from `tabContact` c join `tabDynamic Link` dl on dl.parent = c.name and dl.parenttype = 'Contact'
		where dl.link_doctype in ('Customer', 'Supplier') order by c.is_primary_contact desc, c.creation""", as_dict=True)
	out = defaultdict(list)
	for r in rows:
		out[(r.link_doctype, r.link_name)].append(r)
	return out


def _addresses():
	rows = frappe.db.sql(
		"""select dl.link_doctype, dl.link_name, a.name, a.city from `tabAddress` a
		join `tabDynamic Link` dl on dl.parent = a.name and dl.parenttype = 'Address'
		where dl.link_doctype in ('Customer', 'Supplier') and a.disabled = 0
		order by a.is_primary_address desc, a.creation""", as_dict=True)
	out = defaultdict(list)
	for r in rows:
		out[(r.link_doctype, r.link_name)].append(r)
	return out


def _person(contacts, dt, name, primary):
	rows = contacts.get((dt, name)) or []
	ct = next((x for x in rows if x.name == primary), None) or (rows[0] if rows else None)
	if not ct:
		return None, "", ""
	full = (ct.full_name or " ".join(x for x in (ct.first_name, ct.last_name) if x)).strip()
	return full, ct.email_id or "", ct.mobile_no or ct.phone or ""


def _email(email, s):
	"""setup.clean_email() dropped a dot before '@' that Frappe refuses; the snapshot's spelling comes back."""
	if s and s.get("email") and clean_email(s["email"]) == email:
		return s["email"]
	return email


def _suppliers(S, cos, contacts, terms):
	snap = {x["id"]: x for x in S["SUPPLIERS"]}
	co_of = {co["name"]: c for c, co in cos.items()}
	cur_of_country = {co["country"]: co["currency"] for co in cos.values()}
	rows = frappe.get_all(
		"Supplier",
		fields=["name", "supplier_name", "supplier_group", "country", "default_currency", "payment_terms", "ltf_lead_days",
				"is_internal_supplier", "represents_company", "supplier_primary_contact", "email_id", "mobile_no"],
		order_by="creation",
	)
	recs = {}
	for r in rows:
		s = snap.get(r.name) or {}
		contact, email, phone = _person(contacts, "Supplier", r.name, r.supplier_primary_contact)
		country = r.country or ""
		if s.get("country") and {"UAE": "United Arab Emirates", "KSA": "Saudi Arabia"}.get(s["country"], s["country"]) == country:
			country = s["country"]
		else:
			country = COUNTRY_SHORT.get(country, country)
		x = {
			"id": r.name,
			"name": r.supplier_name,
			"country": country,
			"currency": r.default_currency or s.get("currency") or cur_of_country.get(r.country) or "AED",
			"terms": terms[r.payment_terms] if r.payment_terms in terms else s.get("terms", 30),
			"leadDays": cint(r.ltf_lead_days) or s.get("leadDays") or 7,
			"contact": contact if contact is not None else s.get("contact", ""),
			"email": _email(email or r.email_id or "", s),
			"phone": phone or r.mobile_no or "",
			"category": r.supplier_group or s.get("category", ""),
		}
		if r.is_internal_supplier and co_of.get(r.represents_company):
			x["internal"] = co_of[r.represents_company]
		recs[r.name] = x
	return _ordered([x["id"] for x in S["SUPPLIERS"]], recs)


def _discounts(today):
	"""Selling discount rules: {customer: %} and {customer group: [(company, %)]}."""
	cust, group = {}, defaultdict(list)
	rows = frappe.get_all(
		"Pricing Rule",
		{"disable": 0, "selling": 1, "rate_or_discount": "Discount Percentage", "applicable_for": ["in", ["Customer", "Customer Group"]],
		 "apply_on": ["in", ["Item Group", "Transaction"]]},
		["applicable_for", "customer", "customer_group", "discount_percentage", "company", "valid_from", "valid_upto", "priority"],
		order_by="creation",
	)
	rows = [r for r in rows if (not r.valid_from or getdate(r.valid_from) <= today) and (not r.valid_upto or getdate(r.valid_upto) >= today)]
	for r in sorted(rows, key=lambda r: cint(r.priority)):  # a higher priority wins
		if r.applicable_for == "Customer" and r.customer:
			cust[r.customer] = _num(r.discount_percentage)
		elif r.applicable_for == "Customer Group" and r.customer_group:
			group[r.customer_group].insert(0, (r.company, _num(r.discount_percentage)))
	return cust, group


def _customers(S, cos, sps, contacts, addresses, terms, today):
	snap = {x["id"]: x for x in S["CUSTOMERS"]}
	group_defaults = S.get("GROUP_DEFAULTS", {})
	co_of = {co["name"]: c for c, co in cos.items()}
	co_of_cur = {}
	for c, co in cos.items():
		co_of_cur.setdefault(co["currency"], c)
	co_of_country = {co["country"]: c for c, co in cos.items()}
	limits = _by(frappe.get_all("Customer Credit Limit", {"parenttype": "Customer"}, ["parent", "company", "credit_limit"], order_by="idx"))
	team = _by(frappe.get_all("Sales Team", {"parenttype": "Customer"}, ["parent", "sales_person", "allocated_percentage"], order_by="idx"))
	cust_disc, group_disc = _discounts(today)
	rows = frappe.get_all(
		"Customer",
		fields=["name", "customer_name", "customer_group", "territory", "default_currency", "tax_id", "payment_terms",
				"ltf_reliability", "ltf_pays_by_pdc", "is_internal_customer", "represents_company",
				"customer_primary_contact", "email_id", "mobile_no"],
		order_by="creation",
	)
	recs = {}
	for r in rows:
		s = snap.get(r.name) or {}
		lim = [x for x in limits.get(r.name, []) if co_of.get(x.company)]
		c = (co_of.get(lim[0].company) if lim else None) or co_of_cur.get(r.default_currency) or co_of_country.get(r.territory) \
			or s.get("company") or common.CO_ORDER[0]
		group = r.customer_group or s.get("group") or ""
		gd = group_defaults.get(group) or {"discount": 0, "terms": 30}
		members = [common.sp(x.sales_person) for x in sorted(team.get(r.name, []), key=lambda x: -flt(x.allocated_percentage))]
		sp = next((x for x in members if x in sps), None)
		sp = sp or s.get("salesPerson") or next((k for k, v in sps.items() if v["company"] == c), None) or next(iter(sps), "")
		if r.name in cust_disc:
			discount = cust_disc[r.name]
		elif group_disc.get(group):
			discount = next((d for co, d in group_disc[group] if co_of.get(co) == c), group_disc[group][0][1])
		elif s and s.get("group") == group:
			discount = s.get("discount", gd["discount"])
		else:
			discount = gd["discount"]
		contact, email, phone = _person(contacts, "Customer", r.name, r.customer_primary_contact)
		addr = addresses.get(("Customer", r.name)) or []
		x = {
			"id": r.name,
			"name": r.customer_name,
			"company": c,
			"group": group,
			"city": (addr[0].city if addr else None) or s.get("city", ""),
			"contact": contact if contact is not None else s.get("contact", ""),
			"creditLimit": _num(next((x.credit_limit for x in lim if co_of.get(x.company) == c), 0)),
			"reliability": r.ltf_reliability or s.get("reliability") or "good",
			"weight": s.get("weight", 1),
			"salesPerson": sp,
			"pdc": bool(r.ltf_pays_by_pdc),
			"discount": discount,
			"terms": terms[r.payment_terms] if r.payment_terms in terms else s.get("terms", gd["terms"]),
			"email": _email(email or r.email_id or "", s),
			"phone": phone or r.mobile_no or "",
		}
		if r.tax_id:
			x["taxId"] = r.tax_id
		if r.is_internal_customer and co_of.get(r.represents_company):
			x["internal"] = co_of[r.represents_company]
		recs[r.name] = x
	return _ordered([x["id"] for x in S["CUSTOMERS"]], recs)


def _sales_persons(S, cos):
	"""{id: {name, company}}. Ids are common.sp()'s: the demo's SP-xx by name, a new sales person's own name."""
	snap = S["SALES_PERSONS"]
	co_of = {co["name"]: c for c, co in cos.items()}
	rows = frappe.get_all("Sales Person", {"is_group": 0}, ["name", "sales_person_name", "enabled", "employee"], order_by="creation")
	emp = {}
	if any(r.employee for r in rows):
		emp = {e.name: e.company for e in frappe.get_all("Employee", {"name": ["in", [r.employee for r in rows if r.employee]]}, ["name", "company"])}
	recs = {}
	for r in rows:
		sp_id = common.sp(r.name)
		s = snap.get(sp_id)
		if not r.enabled and not s:
			continue
		recs[sp_id] = {"name": r.sales_person_name or r.name, "company": co_of.get(emp.get(r.employee)) or (s or {}).get("company")}
	return {k: recs[k] for k in [i for i in snap if i in recs] + [i for i in recs if i not in snap]}


def _fill_sales_person_companies(sps, customers):
	"""A new sales person without an employee belongs to the company most of their customers are in."""
	for sp_id, v in sps.items():
		if not v["company"]:
			n = Counter(x["company"] for x in customers if x["salesPerson"] == sp_id)
			v["company"] = n.most_common(1)[0][0] if n else common.CO_ORDER[0]


# ---------------------------------------------------------------------------------------------
# items


def _items(S, cos, suppliers, today):
	snap = {x["code"]: x for x in S["ITEMS"] + S["SERVICE_ITEMS"]}
	co_of = {co["name"]: c for c, co in cos.items()}
	sup_ids = {x["id"] for x in suppliers}
	rows = frappe.get_all(
		"Item",
		{"name": ["!=", "ADVANCE"], "has_variants": 0, "is_fixed_asset": 0},
		["name", "item_name", "item_group", "stock_uom", "brand", "is_stock_item", "has_batch_no", "has_serial_no",
		 "shelf_life_in_days", "valuation_rate", "standard_rate", "disabled"],
		order_by="creation",
	)
	rows = [r for r in rows if not r.disabled or r.name in snap]
	uoms = _by(frappe.get_all("UOM Conversion Detail", {"parenttype": "Item"}, ["parent", "uom", "conversion_factor"], order_by="idx"))
	barcodes = _by(frappe.get_all("Item Barcode", {"parenttype": "Item"}, ["parent", "barcode"], order_by="idx"))
	defaults = _by(frappe.get_all("Item Default", {"parenttype": "Item"}, ["parent", "company", "default_supplier"], order_by="idx"))
	prices = _selling_prices(today)
	buy_sup = {}
	for r in frappe.get_all("Item Price", {"buying": 1, "supplier": ["is", "set"]}, ["item_code", "supplier"], order_by="creation"):
		buy_sup.setdefault(r.item_code, r.supplier)
	levels = _reorder_levels(cos)

	recs, services = {}, {}
	for r in rows:
		s = snap.get(r.name) or {}
		service = not r.is_stock_item
		conv = {r.stock_uom: 1}
		for u in uoms.get(r.name, []):
			if u.uom != r.stock_uom:
				conv[u.uom] = _num(u.conversion_factor, 6)
		price = _price(prices.get(r.name), r.stock_uom, conv)
		x = {
			"code": r.name,
			"name": r.item_name,
			"category": r.item_group or s.get("category", ""),
			"uom": r.stock_uom,
			"uoms": conv,
			"price": _num(price) if price is not None else s.get("price", _num(r.standard_rate)),
			"cost": _num(r.valuation_rate),
			"demand": 0 if service else _demand(s, levels.get(r.name, {})),
		}
		if service:
			x.update(supplier="", barcode=(barcodes[r.name][0].barcode if barcodes.get(r.name) else ""), brand=r.brand or "", service=True)
			services[r.name] = x
			continue
		by_co = {co_of.get(d.company): d.default_supplier for d in defaults.get(r.name, []) if d.default_supplier in sup_ids}
		sup = by_co.get(common.CO_ORDER[0]) or next((v for v in by_co.values() if v), None) or \
			(buy_sup.get(r.name) if buy_sup.get(r.name) in sup_ids else None) or (s.get("supplier") if s.get("supplier") in sup_ids else None)
		x["supplier"] = sup or ""
		x["brand"] = r.brand or ""
		x["barcode"] = barcodes[r.name][0].barcode if barcodes.get(r.name) else ""
		x["batch"] = bool(r.has_batch_no)
		x["serial"] = bool(r.has_serial_no)
		if r.has_batch_no:
			x["shelfMonths"] = max(1, round(cint(r.shelf_life_in_days) / 30)) if cint(r.shelf_life_in_days) else s.get("shelfMonths", 18)
		recs[r.name] = x

	# a stock item needs a supplier the screens can show: the one most items of its category buy from
	for x in recs.values():
		if not x["supplier"]:
			n = Counter(y["supplier"] for y in recs.values() if y["category"] == x["category"] and y["supplier"])
			x["supplier"] = n.most_common(1)[0][0] if n else next((y["id"] for y in suppliers if not y.get("internal")), "")

	items = _ordered([x["code"] for x in S["ITEMS"]], recs)
	return items, _ordered([x["code"] for x in S["SERVICE_ITEMS"]], services)


def _selling_prices(today):
	"""Item -> its rows in the AED selling list (the demo's price is in AED), latest last; valid ones preferred."""
	rows = frappe.db.sql(
		"""select item_code, uom, price_list_rate, valid_from, valid_upto from `tabItem Price`
		where price_list = %s and ifnull(customer, '') = '' and ifnull(batch_no, '') = ''
		order by valid_from, modified""", SELLING_LISTS["AE"], as_dict=True)
	out = defaultdict(list)
	for r in rows:
		r.valid = (not r.valid_from or getdate(r.valid_from) <= today) and (not r.valid_upto or getdate(r.valid_upto) >= today)
		out[r.item_code].append(r)
	return out


def _price(rows, stock_uom, conv):
	if not rows:
		return None
	pick = [r for r in rows if r.valid] or rows
	same = [r for r in pick if not r.uom or r.uom == stock_uom]
	if same:
		return flt(same[-1].price_list_rate)
	other = [r for r in pick if r.uom in conv]
	return flt(other[-1].price_list_rate) / flt(conv[other[-1].uom]) if other else None


def _reorder_levels(cos):
	"""Item -> {company: re-order level at its main warehouse (or its first)}."""
	wh_co = {r.name: r.company for r in frappe.get_all("Warehouse", fields=["name", "company"])}
	main = {r.name: r.default_warehouse for r in frappe.get_all("Company", fields=["name", "default_warehouse"])}
	co_of = {co["name"]: c for c, co in cos.items()}
	out = defaultdict(dict)
	for r in frappe.get_all("Item Reorder", {"parenttype": "Item"}, ["parent", "warehouse", "warehouse_reorder_level"], order_by="idx"):
		comp = wh_co.get(r.warehouse)
		c = co_of.get(comp)
		if c and (c not in out[r.parent] or r.warehouse == main.get(comp)):
			out[r.parent][c] = flt(r.warehouse_reorder_level)
	return out


def _demand(s, levels):
	"""The demo's monthly demand. setup.reorder_levels() stored max(2, ceil(demand x share x 0.9)) per company; when that
	still matches the snapshot's demand, the snapshot's (exact) figure stays, otherwise it is read back from the level."""
	d = s.get("demand")
	shares = {c: v for c, v in levels.items() if c in REORDER_SHARE}
	if d is not None and all(max(2, math.ceil(d * REORDER_SHARE[c] * 0.9)) == lvl for c, lvl in shares.items()):
		return d
	for c in common.CO_ORDER:
		if c in shares:
			return int(math.floor(shares[c] / (0.9 * REORDER_SHARE[c]) + 1e-9))
	return d or 0


# ---------------------------------------------------------------------------------------------
# accounts and rates


def _cash_flow(root, account_type, is_group):
	"""The demo's cash-flow class of a new ledger account (group accounts have none)."""
	if is_group:
		return None
	if account_type in ("Cash", "Bank"):
		return "cash"
	if account_type == "Fixed Asset":
		return "investing"
	if root == "Equity":
		return "financing"
	if root in ("Asset", "Liability"):
		return "operating"
	return None


def _accounts(S, cos):
	"""One chart for all companies by account number (the first company's wording), like the demo's COA."""
	snap = {x["code"]: x for x in S["COA"]}
	co_rank = {co["name"]: i for i, co in enumerate(cos.values())}
	rows = frappe.get_all(
		"Account",
		{"company": ["in", list(co_rank)]},
		["name", "account_number", "account_name", "root_type", "is_group", "parent_account", "account_type", "company", "disabled"],
		order_by="creation, lft",
	)
	# accounts without a number are named in full by common.acct(); they count only when something posts to them
	bare = [r.name for r in rows if not r.account_number]
	used = set(frappe.get_all("GL Entry", {"account": ["in", bare], "is_cancelled": 0}, pluck="account", distinct=True)) if bare else set()
	pos = {r.name: i for i, r in enumerate(rows)}
	pick = {}
	for r in sorted(rows, key=lambda r: co_rank[r.company]):  # sorted() is stable: creation order within a company
		code = common.acct(r.name)
		if code in pick or (not r.account_number and r.name not in used) or (r.disabled and code not in snap):
			continue
		pick[code] = r
	recs = {}
	for code in sorted(pick, key=lambda k: pos[pick[k].name]):  # creation order across companies
		r = pick[code]
		s = snap.get(code) or {}
		x = {"code": code, "name": r.account_name, "root": r.root_type or s.get("root", "")}
		# the report group; for new accounts filled below
		x["group"] = s.get("group") or ("Fixed Assets" if r.account_type in FIXED_ASSET_TYPES else None)
		if r.parent_account:
			x["parent"] = common.acct(r.parent_account)
		if r.is_group:
			x["isGroup"] = True
		if r.account_type == "Bank":
			x["bank"] = True
		cf = s.get("cf") if s else _cash_flow(r.root_type, r.account_type, r.is_group)
		if cf:
			x["cf"] = cf
		recs[code] = x
	for x in recs.values():
		if not x["group"]:
			x["group"] = _report_group(x, recs)
	return _ordered([x["code"] for x in S["COA"]], recs)


def _report_group(x, recs):
	"""A new account reports where most of its siblings do, else where its parent does (a root: under its own name)."""
	if not x.get("parent"):
		return x["name"]
	n = Counter(y["group"] for y in recs.values() if y.get("parent") == x["parent"] and y is not x and y["group"] and not y.get("isGroup"))
	if n:
		return n.most_common(1)[0][0]
	p = recs.get(x["parent"])
	return (p["group"] or _report_group(p, recs)) if p else x["name"]


def _eur_drift(d):
	"""masters.ts eurToAedOn(): the EUR rate setup.currencies_and_rates() stored for every month."""
	i = (d.year - 2025) * 12 + (d.month - 1)
	return round((3.96 + 0.06 * math.sin(i / 2.2) + i * 0.0025) * 10000) / 10000


def _fx(S, today):
	"""Value of one unit in AED: the latest Currency Exchange to AED (or the inverse of AED to it) up to today.
	EUR's monthly rates follow the demo's drift (the engine applies it by date); its static rate stays the snapshot's
	unless ERPNext has an EUR rate off that curve."""
	snap = S["FX_TO_AED"]
	rows = frappe.get_all(
		"Currency Exchange", {"date": ["<=", today]}, ["date", "from_currency", "to_currency", "exchange_rate"], order_by="date, creation"
	)
	rate, drift = {"AED": 1}, {}
	for r in rows:  # later rows overwrite earlier ones
		f, t, v = r.from_currency, r.to_currency, flt(r.exchange_rate)
		if not v or f == t:
			continue
		cur, aed = (f, v) if t == "AED" else (t, 1 / v) if f == "AED" else (None, None)
		if not cur:
			continue
		if cur == "EUR" and abs(aed - _eur_drift(getdate(r.date))) < 1e-4:
			drift[cur] = aed
			continue
		rate[cur] = aed
	out = {}
	for cur in list(snap) + [c for c in list(rate) + list(drift) if c not in snap]:
		if cur in rate:
			out[cur] = _num(rate[cur], 6)
		elif cur in snap:
			out[cur] = snap[cur]
		elif cur not in out:
			out[cur] = _num(drift[cur], 6)
	return out


# ---------------------------------------------------------------------------------------------
# check against the demo's snapshot

_MISSING = "<absent>"


def _flat(key, val):
	"""A master as ({record id: record}, [ids in order])."""
	if key in ("WAREHOUSES", "COST_CENTRES"):
		recs = {f"{c}:{x.get('code') or x.get('name')}": x for c in val for x in val[c]}
	elif key == "FX_TO_AED":
		recs = {k: {"rate": v} for k, v in val.items()}
	elif isinstance(val, list):
		recs = {(x.get("id") or x.get("code")): x for x in val}
	else:
		recs = dict(val)
	return recs, list(recs)


def _same(a, b):
	if isinstance(a, bool) or isinstance(b, bool):
		return type(a) is type(b) and a == b
	if isinstance(a, (int, float)) and isinstance(b, (int, float)):
		return abs(a - b) < 1e-9
	if isinstance(a, dict) and isinstance(b, dict):
		return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
	return a == b


def compare_masters():
	import time

	common.clear()
	t0 = time.time()
	m = export_masters()
	took = time.time() - t0
	S = D.masters()
	print(f"export_masters() took {took:.2f}s")
	assert tuple(m) == KEYS, f"keys differ: {list(m)}"
	total = 0
	for key in KEYS:
		mine, mine_order = _flat(key, m[key])
		ref, ref_order = _flat(key, S[key])
		missing = [i for i in ref_order if i not in mine]
		extra = [i for i in mine_order if i not in ref]
		common_ids = [i for i in ref_order if i in mine]
		# JavaScript orders integer-like object keys numerically, so such a map's key order says nothing
		order_ok = all(str(i).isdigit() for i in ref_order) or [i for i in mine_order if i in ref] == common_ids
		fields = defaultdict(list)
		for i in common_ids:
			a, b = mine[i], ref[i]
			if not isinstance(a, dict):
				a, b = {"value": a}, {"value": b}
			for f in list(b) + [k for k in a if k not in b]:
				va, vb = a.get(f, _MISSING), b.get(f, _MISSING)
				if not _same(va, vb):
					fields[f].append((i, va, vb))
		n = len(missing) + len(extra) + sum(len(v) for v in fields.values()) + (0 if order_ok else 1)
		total += n
		print(f"{key}: {len(mine)} exported / {len(ref)} in snapshot" + ("" if n else " - identical"))
		if missing:
			print(f"  missing ({len(missing)}): {missing[:10]}")
		if extra:
			print(f"  extra ({len(extra)}): {extra[:10]}")
		if not order_ok:
			print("  order differs")
		for f, xs in fields.items():
			print(f"  {f}: {len(xs)} differ, e.g. " + "; ".join(f"{i}: {va!r} (snapshot {vb!r})" for i, va, vb in xs[:3]))
	# the maps must hold the lists' own objects
	shared = [
		("ITEM", "ITEMS", "code"), ("ITEM", "SERVICE_ITEMS", "code"), ("SUPPLIER", "SUPPLIERS", "id"),
		("CUSTOMER", "CUSTOMERS", "id"), ("ACCOUNT", "COA", "code"),
	]
	for mk, lk, idk in shared:
		bad = [x[idk] for x in m[lk] if m[mk].get(x[idk]) is not x]
		if bad:
			total += len(bad)
			print(f"{mk} does not hold the objects of {lk}: {bad[:5]}")
	bad = [x["code"] for c in m["COST_CENTRES"] for x in m["COST_CENTRES"][c] if m["COST_CENTRE"].get(x["code"]) is not x]
	if bad:
		total += len(bad)
		print(f"COST_CENTRE does not hold the objects of COST_CENTRES: {bad[:5]}")
	if len(m["ITEM"]) != len(m["ITEMS"]) + len(m["SERVICE_ITEMS"]):
		total += 1
		print("ITEM has records outside ITEMS / SERVICE_ITEMS")
	print(f"differences: {total}")
	return total
