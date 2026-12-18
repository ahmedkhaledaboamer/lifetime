"""Helpers for the Lifetime Fitness print formats (Jinja methods, registered in hooks.jinja).

Same content as the demo's print preview: bilingual KSA tax invoice with the e-invoice QR (TLV, Base64),
commercial invoice with HS codes and origin, packing list with packages and gross weight, pro forma.
"""

import base64
import io
import math
import re

import frappe
from frappe.utils import flt, get_time, getdate

from lifetime_fitness.setup import data as D

ACCENT = "#c2380f"
PRINT = {  # the demo's default print settings per company
	"AE": {"arabic": False, "show_qr": False, "footer": "Thank you for your business.",
		   "iban": "AE07 0000 0000 0000 0000 001 (demo)",
		   "terms": "Goods remain the property of the seller until paid in full. Warranty as per manufacturer terms. Returns within 7 days in original packaging."},
	"SA": {"arabic": True, "show_qr": True, "footer": "Thank you for your business · شكراً لتعاملكم معنا",
		   "iban": "SA03 0000 0000 0000 0000 0002 (demo)",
		   "terms": "Prices include VAT where shown. Warranty as per manufacturer terms. Returns within 7 days with the original invoice."},
	"QA": {"arabic": False, "show_qr": False, "footer": "Thank you for your business.",
		   "iban": "QA58 0000 0000 0000 0000 0003 (demo)",
		   "terms": "Goods remain the property of the seller until paid in full. Warranty as per manufacturer terms."},
}
UNITS_PER_PACKAGE = {"Cardio": 1, "Strength": 1, "Free Weights": 4, "Accessories": 20, "Nutrition": 12, "Recovery": 10, "Service": 0}


def _abbr(company):
	return frappe.get_cached_value("Company", company, "abbr")


def ltf_company(company):
	"""Letter details and print settings for a company."""
	c = _abbr(company)
	m = D.masters()["COMPANIES"].get(c, {})
	p = PRINT.get(c, PRINT["AE"])
	return frappe._dict({
		"abbr": c, "name": company, "name_ar": m.get("nameAr"), "address": m.get("address"),
		"tax_label": m.get("taxIdLabel", "Tax ID"), "tax_id": frappe.get_cached_value("Company", company, "tax_id") or m.get("taxId"),
		"reg_no": m.get("regNo"), "phone": m.get("phone"), "email": m.get("email"), "bank": m.get("bank"),
		"bank_details": f"{m.get('bank')} · IBAN {p['iban']}", "accent": ACCENT, "arabic": p["arabic"],
		"show_qr": p["show_qr"], "zatca": c == "SA", "terms": p["terms"], "footer": p["footer"],
		"logo": "/assets/lifetime_fitness/images/ltf-logo-print.png",
	})


def ltf_party(doc):
	"""Customer or supplier block: name, city or country, email, tax number, group."""
	if doc.get("customer"):
		m = D.masters()["CUSTOMER"].get(doc.customer, {})
		group = frappe.get_cached_value("Customer", doc.customer, "customer_group")
		return frappe._dict({"kind": "customer", "name": doc.get("customer_name") or doc.customer, "place": m.get("city") or m.get("country"),
							 "email": m.get("email"), "tax_id": doc.get("tax_id") or frappe.get_cached_value("Customer", doc.customer, "tax_id"),
							 "walk_in": group == "Walk-in"})
	if doc.get("supplier"):
		m = D.masters()["SUPPLIER"].get(doc.supplier, {})
		return frappe._dict({"kind": "supplier", "name": doc.get("supplier_name") or doc.supplier, "place": m.get("country"),
							 "email": m.get("email"), "tax_id": frappe.get_cached_value("Supplier", doc.supplier, "tax_id"), "walk_in": False})
	return frappe._dict({"kind": "", "name": doc.get("party_name") or doc.get("title"), "walk_in": False})


def ltf_item(item_code):
	"""HS code, country of origin and packing data of an item."""
	m = D.masters()["ITEM"].get(item_code) or {}
	cat = m.get("category") or frappe.get_cached_value("Item", item_code, "item_group")
	sup = D.masters()["SUPPLIER"].get(m.get("supplier"), {})
	return frappe._dict({"category": cat, "hs": D.masters()["HS_CODE"].get(cat, ""), "origin": sup.get("country", ""),
						 "service": cat == "Service", "kg": D.masters()["UNIT_KG"].get(cat, 0),
						 "per_package": UNITS_PER_PACKAGE.get(cat, 10)})


def ltf_packing(doc):
	"""Packing lines: packages and gross weight per stock line, with totals."""
	rows, pkgs, kg = [], 0, 0.0
	for row in doc.items:
		it = ltf_item(row.item_code)
		if it.service:
			continue
		units = flt(row.stock_qty or row.qty)
		n = max(1, math.ceil(units / (it.per_package or 10)))
		w = round(it.kg * units, 2)
		rows.append(frappe._dict({"row": row, "packages": n, "kg": w, "serials": ltf_serials(row)}))
		pkgs += n
		kg += w
	return frappe._dict({"rows": rows, "packages": pkgs, "kg": round(kg, 2)})


def ltf_serials(row):
	"""Serial numbers and batch of a line, from its serial and batch bundle."""
	bundle = row.get("serial_and_batch_bundle")
	if not bundle:
		return ""
	entries = frappe.get_all("Serial and Batch Entry", {"parent": bundle}, ["serial_no", "batch_no"], order_by="idx")
	serials = [e.serial_no for e in entries if e.serial_no]
	batch = next((e.batch_no for e in entries if e.batch_no), None)
	text = ""
	if serials:
		text = "S/N " + ", ".join(serials[:2]) + ("…" if len(serials) > 2 else "")
	if batch:
		text += (" · " if text else "") + f"Batch {batch}"
	return text


def ltf_vat_rate(doc):
	return (flt(doc.total_taxes_and_charges) / flt(doc.net_total) * 100) if flt(doc.net_total) else 0


def _tlv(fields):
	out = bytearray()
	for i, f in enumerate(fields, start=1):
		b = f.encode("utf-8") if isinstance(f, str) else f
		out += bytes([i, len(b)]) + b
	return base64.b64encode(bytes(out)).decode()


def ltf_qr_payload(doc):
	"""E-invoice QR content (ZATCA phase 1 TLV, Base64): seller, VAT number, time, total with VAT, VAT."""
	co = ltf_company(doc.company)
	stamp = f"{getdate(doc.posting_date).isoformat()}T{get_time(doc.posting_time or '00:00:00').strftime('%H:%M:%S')}Z"
	return _tlv([doc.company, re.sub(r"\D", "", co.tax_id or ""), stamp,
				 f"{flt(doc.grand_total):.2f}", f"{flt(doc.total_taxes_and_charges):.2f}"])


def ltf_qr_image(text, scale=3):
	"""QR code as a PNG data URI."""
	import pyqrcode

	q = pyqrcode.create(text, error="M")
	buf = io.BytesIO()
	q.png(buf, scale=scale, module_color=(15, 23, 42), background=(255, 255, 255), quiet_zone=2)
	return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def ltf_titles(doc):
	"""English and Arabic document titles, as the demo prints them."""
	party = ltf_party(doc)
	co = ltf_company(doc.company)
	name = doc.name or ""
	if doc.doctype == "Sales Invoice":
		if name.startswith("ADV-"):
			return "Advance Payment Invoice", "فاتورة دفعة مقدمة"
		if doc.is_return:
			return "Tax Credit Note", "إشعار دائن ضريبي"
		if co.zatca and party.walk_in:
			return "Simplified Tax Invoice", "فاتورة ضريبية مبسطة"
		return "Tax Invoice", "فاتورة ضريبية"
	return doc.doctype, ""
