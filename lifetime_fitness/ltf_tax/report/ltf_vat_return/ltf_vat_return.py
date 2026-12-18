"""VAT return by box for one company and period, as the Lifetime Fitness tax module prepares it:
UAE (5%, imports under the reverse charge), KSA (15%, import VAT paid at customs), Qatar (no VAT yet).

Figures come from submitted invoices, debit/credit notes, rebate notes and VAT-bearing expense vouchers.
"""

import re

import frappe
from frappe import _
from frappe.utils import flt

VAT_RATE = {"AE": 5, "SA": 15, "QA": 0}
TAX_ID_LABEL = {"AE": "TRN", "SA": "VAT No.", "QA": "CR No."}
BASE_IN_DESCRIPTION = re.compile(r"on ([\d,]+\.?\d*)\s*$")


def execute(filters=None):
	f = frappe._dict(filters or {})
	if not f.company:
		frappe.throw(_("Choose a company"))
	if not f.from_date or not f.to_date:
		frappe.throw(_("Choose the period"))
	abbr = frappe.get_cached_value("Company", f.company, "abbr")
	cur = frappe.get_cached_value("Company", f.company, "default_currency")
	r = vat_return(f.company, cur, f.from_date, f.to_date)

	def row(box, label, amount=None, vat=None, bold=False, indent=0):
		return {"box": box, "description": label, "amount": amount, "vat": vat, "bold": 1 if bold else 0, "indent": indent, "currency": cur}

	ae = abbr == "AE"
	data = [
		row("1", _("Standard-rated supplies"), r.sales, r.out_vat),
		row("2", _("Zero-rated / inter-company supplies"), r.zero, 0),
		row("3", _("Credit notes issued"), -r.ret, -r.ret_vat),
	]
	if ae:
		data.append(row("4", _("Imports of goods under reverse charge (VAT due)"), r.rc_base, r.rc_vat))
	data.append(row("", _("Total output VAT"), None, r.out_vat - r.ret_vat + r.rc_vat, bold=True))
	data.append(row("5" if ae else "4", _("Standard-rated domestic expenses and purchases"), r.purch, r.in_vat))
	if ae:
		data.append(row("6", _("Reverse-charge VAT on imports recovered"), r.rc_base, r.rc_vat))
	else:
		data.append(row("5", _("Imports: VAT paid to customs, recovered"), r.imp_base, r.imp_vat))
	data.append(row("", _("Total recoverable input VAT"), None, r.input_total, bold=True))
	data.append(row("", _("Net VAT payable") if r.net >= 0 else _("Net VAT refundable"), None, r.net, bold=True))
	if r.imports:
		data.append(row("", _("Memo: imports without VAT (foreign-currency bills)"), r.imports, None, indent=1))

	columns = [
		{"fieldname": "box", "label": _("Box"), "fieldtype": "Data", "width": 70},
		{"fieldname": "description", "label": _("Description"), "fieldtype": "Data", "width": 420},
		{"fieldname": "amount", "label": _("Amount ({0})", [cur]), "fieldtype": "Currency", "options": "currency", "width": 170},
		{"fieldname": "vat", "label": _("VAT ({0})", [cur]), "fieldtype": "Currency", "options": "currency", "width": 170},
		{"fieldname": "currency", "label": _("Currency"), "fieldtype": "Link", "options": "Currency", "hidden": 1},
	]
	tax_id = frappe.get_cached_value("Company", f.company, "tax_id")
	note = (
		_("Imports from outside the UAE are self-assessed under the reverse charge: the VAT is declared and recovered in the same return, so it costs nothing in cash.")
		if ae
		else _("VAT on imports is paid to customs at clearance and then recovered as input VAT.")
		if abbr == "SA"
		else _("Qatar has not introduced VAT. LTF Qatar invoices at 0%, with a VAT template ready to switch on when the law takes effect.")
	)
	message = (
		f"<div style='padding:4px 2px'><b>{_('VAT return')} · {VAT_RATE.get(abbr, 0)}%</b>"
		f"{f' · {TAX_ID_LABEL.get(abbr, _('Tax ID'))} {frappe.utils.escape_html(tax_id)}' if tax_id else ''}"
		f"<div class='text-muted small' style='margin-top:4px'>{note} "
		f"{_('A live system files the return on the authority’s portal; this report prepares the figures.')}</div></div>"
	)
	summary = [
		{"label": _("Output VAT"), "value": r.out_vat - r.ret_vat + r.rc_vat, "datatype": "Currency", "currency": cur},
		{"label": _("Input VAT"), "value": r.input_total, "datatype": "Currency", "currency": cur},
		{"label": _("Net VAT payable") if r.net >= 0 else _("Net VAT refundable"), "value": abs(r.net), "datatype": "Currency",
		 "currency": cur, "indicator": "Red" if r.net > 0 else "Green"},
	]
	return columns, data, message, None, summary


def vat_return(company, currency, from_date, to_date):
	r = frappe._dict(sales=0.0, out_vat=0.0, zero=0.0, ret=0.0, ret_vat=0.0, purch=0.0, in_vat=0.0, imports=0.0,
					 rc_base=0.0, rc_vat=0.0, imp_base=0.0, imp_vat=0.0)
	args = {"company": company, "from": from_date, "to": to_date}

	# sales invoices, advance invoices and credit notes
	for d in frappe.db.sql(
		"""select is_return, base_net_total net, base_total_taxes_and_charges tax from `tabSales Invoice`
		where docstatus = 1 and company = %(company)s and posting_date between %(from)s and %(to)s""",
		args, as_dict=True,
	):
		if d.is_return:
			r.ret -= flt(d.net)
			r.ret_vat -= flt(d.tax)
		elif flt(d.tax):
			r.sales += flt(d.net)
			r.out_vat += flt(d.tax)
		else:
			r.zero += flt(d.net)

	# journal vouchers carrying VAT: rebate notes (output VAT reversed), expense vouchers and prepaid expenses
	vouchers = {}
	for je in frappe.db.sql(
		"""select je.name, acc.account_number num, sum(jea.debit - jea.credit) amt, sum(jea.debit) dr
		from `tabJournal Entry` je join `tabJournal Entry Account` jea on jea.parent = je.name
		join `tabAccount` acc on acc.name = jea.account
		where je.docstatus = 1 and je.company = %(company)s and je.posting_date between %(from)s and %(to)s
		and (je.name like 'RBT-%%' or je.name like 'EXP-%%' or je.name like 'PPE-%%')
		group by je.name, acc.account_number""",
		args, as_dict=True,
	):
		if je.name.startswith("RBT-"):
			if je.num == "2200":
				r.ret_vat += flt(je.amt)
			elif je.num and je.num.startswith("4"):
				r.ret += flt(je.amt)
		else:
			v = vouchers.setdefault(je.name, frappe._dict(net=0.0, vat=0.0))
			if je.num == "1400":
				v.vat += flt(je.amt)
			elif flt(je.dr) and je.num not in ("1110", "1120", "1130", "2100", "2400"):
				v.net += flt(je.dr)
	for v in vouchers.values():
		if v.vat:  # only vouchers with recoverable VAT belong in the return
			r.purch += v.net
			r.in_vat += v.vat

	# purchase invoices and debit notes
	invoices = frappe.db.sql(
		"""select name, is_return, currency, base_net_total net, base_total_taxes_and_charges tax from `tabPurchase Invoice`
		where docstatus = 1 and company = %(company)s and posting_date between %(from)s and %(to)s""",
		args, as_dict=True,
	)
	import_vat = {}
	if invoices:
		for t in frappe.db.sql(
			"""select ptc.parent, ptc.description, ptc.base_tax_amount, acc.account_number num, ptc.add_deduct_tax
			from `tabPurchase Taxes and Charges` ptc join `tabAccount` acc on acc.name = ptc.account_head
			where ptc.parenttype = 'Purchase Invoice' and ptc.parent in %(names)s and ptc.description like 'Import VAT recoverable%%'""",
			{"names": [d.name for d in invoices]}, as_dict=True,
		):
			m = BASE_IN_DESCRIPTION.search(t.description or "")
			import_vat[t.parent] = frappe._dict(
				reverse="reverse" in (t.description or "").lower(),
				vat=abs(flt(t.base_tax_amount)),
				base=flt(m.group(1).replace(",", "")) if m else 0.0,
			)
	for d in invoices:
		sign = -1 if d.is_return else 1
		imp = import_vat.get(d.name)
		if imp:
			if imp.reverse:
				r.rc_base += sign * imp.base
				r.rc_vat += sign * imp.vat
			else:
				r.imp_base += sign * imp.base
				r.imp_vat += sign * imp.vat
		elif d.currency == currency and flt(d.tax):
			r.purch += flt(d.net)
			r.in_vat += flt(d.tax)
		else:
			r.imports += flt(d.net)

	for k in r:
		r[k] = flt(r[k], 2)
	r.input_total = flt(r.in_vat + r.rc_vat + r.imp_vat, 2)
	# reverse-charge VAT is declared as output and recovered as input in the same return, so it nets to nil
	r.net = flt(r.out_vat - r.ret_vat - r.in_vat - r.imp_vat, 2)
	return r
