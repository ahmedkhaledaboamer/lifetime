"""Lookups shared by the state builders: ERPNext names -> the engine's ids.

Company "Life Time Fitness Trading LLC" -> "AE"; account "1200 - Accounts Receivable - AE" -> "1200";
warehouse "Dubai Main Warehouse - AE" -> "Dubai Main Warehouse"; cost centre "CC-AE-01 - Dubai Distribution - AE"
-> "CC-AE-01"; user "priya.nair@ltf.demo" -> "Priya Nair" (Administrator -> "System"); sales person
"Tariq Hassan" -> "SP-03". Customers, suppliers, items and employees keep the demo's ids as ERPNext names.
"""

import math
from functools import lru_cache

import frappe
from frappe.utils import flt

CO_ORDER = ("AE", "SA", "QA")


def r2(v):
	"""The engine's rounding, lib/format.ts r2: Math.round((n + Number.EPSILON) * 100) / 100."""
	return math.floor((flt(v) + 2.220446049250313e-16) * 100 + 0.5) / 100


@lru_cache(maxsize=1)
def companies():
	"""{company name: id} and {id: row} for the three Lifetime Fitness companies."""
	rows = frappe.get_all("Company", fields=["name", "abbr", "default_currency"])
	return {r.name: r.abbr for r in rows}, {r.abbr: r for r in rows}


def co(name):
	return companies()[0].get(name)


@lru_cache(maxsize=1)
def _accounts():
	return {r.name: (r.account_number or r.name) for r in frappe.get_all("Account", fields=["name", "account_number"])}


def acct(name):
	return _accounts().get(name, name) if name else None


def wh(name):
	if not name:
		return None
	base, sep, abbr = name.rpartition(" - ")
	return base if sep and abbr in CO_ORDER else name


@lru_cache(maxsize=1)
def _cost_centres():
	return {r.name: (r.cost_center_number or r.name) for r in frappe.get_all("Cost Center", fields=["name", "cost_center_number"])}


def cc(name):
	return _cost_centres().get(name) if name else None


@lru_cache(maxsize=1)
def _users():
	m = {r.name: r.full_name for r in frappe.get_all("User", fields=["name", "full_name"])}
	m["Administrator"] = "System"
	m["Guest"] = "System"
	return m


def user(email):
	return _users().get(email, email or "System")


@lru_cache(maxsize=1)
def _sales_persons():
	from lifetime_fitness.setup import data as D

	m = {sp["name"]: sp_id for sp_id, sp in D.masters()["SALES_PERSONS"].items()}
	return m


def sp(name):
	return _sales_persons().get(name, name) if name else None


def clear():
	for f in (companies, _accounts, _cost_centres, _users, _sales_persons):
		f.cache_clear()
