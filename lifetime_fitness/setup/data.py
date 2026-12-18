"""The Lifetime Fitness ERP demo, exported by tools/export_demo.ts, and the names it maps to in ERPNext."""

import gzip
import json
import os
from functools import lru_cache

DATA_FILE = os.path.join(os.path.dirname(__file__), "data", "ltf_demo.json.gz")

COMPANY_IDS = ("AE", "SA", "QA")


@lru_cache(maxsize=1)
def demo() -> dict:
	with gzip.open(DATA_FILE, "rt", encoding="utf-8") as f:
		return json.load(f)


def masters() -> dict:
	return demo()["masters"]


def hr_masters() -> dict:
	return demo()["hr_masters"]


def state() -> dict:
	return demo()["state"]


# ---- naming -------------------------------------------------------------------------------------


def company_name(c: str) -> str:
	return masters()["COMPANIES"][c]["name"]


def currency(c: str) -> str:
	return masters()["COMPANIES"][c]["currency"]


@lru_cache(maxsize=None)
def coa() -> dict:
	return {a["code"]: a for a in masters()["COA"]}


def account(code: str, c: str) -> str:
	"""ERPNext account name for a demo account code: '1200 - Accounts Receivable - AE'."""
	a = coa().get(code) or EXTRA_ACCOUNTS[code]
	return f"{code} - {a['name']} - {c}"


def warehouse(name: str, c: str) -> str:
	return f"{name} - {c}"


def cost_centre(code: str) -> str:
	cc = {x["code"]: x for x in all_cost_centres()}[code]
	return f"{code} - {cc['name']} - {cc['c']}"


def all_cost_centres() -> list:
	return [x for c in COMPANY_IDS for x in masters()["COST_CENTRES"][c]]


def main_warehouse(c: str) -> str:
	w = next(x for x in masters()["WAREHOUSES"][c] if x.get("main"))
	return warehouse(w["name"], c)


def head_office(c: str) -> str:
	return cost_centre(f"CC-{c}-00")


# Accounts ERPNext needs that the demo's chart does not have.
EXTRA_ACCOUNTS = {
	"5400": {"code": "5400", "name": "Expenses Included In Valuation", "root": "Expense", "parent": "5000"},
	"6950": {"code": "6950", "name": "Round Off", "root": "Expense", "parent": "6000"},
}

ACCOUNT_TYPES = {
	"1110": "Cash", "1120": "Bank", "1130": "Bank", "1200": "Receivable", "1300": "Stock", "1400": "Tax",
	"1600": "Fixed Asset", "1610": "Accumulated Depreciation", "2100": "Payable",
	"2150": "Stock Received But Not Billed", "2200": "Tax", "2500": "Tax", "3100": "Equity", "3200": "Equity",
	"4100": "Income Account", "4200": "Income Account", "4250": "Income Account", "4300": "Income Account",
	"5100": "Cost of Goods Sold", "5200": "Stock Adjustment", "5300": "Expense Account",
	"5400": "Expenses Included In Valuation", "6600": "Depreciation", "6950": "Round Off",
	**{c: "Expense Account" for c in ("6100", "6110", "6120", "6200", "6300", "6400", "6500", "6700", "6800")},
}

ROLE_PROFILES = {
	"Super Admin": [
		"System Manager", "Accounts Manager", "Accounts User", "Sales Manager", "Sales User", "Sales Master Manager",
		"Purchase Manager", "Purchase User", "Purchase Master Manager", "Stock Manager", "Stock User", "Item Manager",
		"HR Manager", "HR User", "Report Manager", "Dashboard Manager", "Workspace Manager", "Maintenance Manager",
		"Maintenance User", "Auditor", "Analytics",
	],
	"Finance Manager": [
		"Accounts Manager", "Accounts User", "Auditor", "Report Manager", "Sales User", "Purchase User", "Stock User",
		"HR User", "Dashboard Manager", "Analytics",
	],
	"Accountant": ["Accounts User", "Sales User", "Purchase User", "Stock User", "Report Manager"],
	"Sales Manager": ["Sales Manager", "Sales User", "Sales Master Manager", "Stock User", "Maintenance User", "Report Manager"],
	"Purchase Manager": ["Purchase Manager", "Purchase User", "Purchase Master Manager", "Stock User", "Report Manager"],
	"Inventory Manager": ["Stock Manager", "Stock User", "Item Manager", "Sales User", "Purchase User", "Report Manager"],
	"HR Manager": ["HR Manager", "HR User", "Report Manager"],
}

DEMO_PASSWORD = "LtfDemo@2026"
