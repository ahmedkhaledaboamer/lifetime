"""ERPNext's books in the shape of the Lifetime Fitness engine (frontend/src/engine/core.ts State).

export() -> {"masters": {...}, "state": {...}}. Built by:
  masters.py  companies, warehouses, items, customers, suppliers, accounts, cost centres, sales persons, FX
  docs.py     the business documents (engine Doc) with their lines, links and statuses
  ledgers.py  general ledger, stock ledger and bins
  misc.py     approvals, cheques, counters, closed periods, roles, users and the screens' settings (LTF Store)
  hr.py       employees, leave, attendance, overtime, claims, loans, payruns (state.hr) and HR masters
check.py compares the result with the demo snapshot the books were loaded from.
"""

from frappe.utils import nowdate

from lifetime_fitness.ltf_state import common


def export(today=None):
	from lifetime_fitness.ltf_state.docs import export_docs
	from lifetime_fitness.ltf_state.hr import export_hr, hr_masters
	from lifetime_fitness.ltf_state.ledgers import export_ledgers
	from lifetime_fitness.ltf_state.masters import export_masters
	from lifetime_fitness.ltf_state.misc import export_misc

	import frappe

	common.clear()
	# site_config "ltf_today" pins the screens' date (comparing with the demo, which lives on 2026-12-14)
	today = today or frappe.conf.get("ltf_today") or nowdate()
	misc = export_misc()
	approval_of = {}
	for a in misc["approvals"]:  # newest first: a document points at its latest request
		approval_of.setdefault(a["docNo"], a["id"])
	docs = export_docs(today, approval_of)
	ledgers = export_ledgers()
	hr = export_hr()
	masters = export_masters()
	masters["hr"] = hr_masters(hr)
	seq = max([n.get("id", 0) for n in misc["notes"]] + [40000]) + 1000
	state = {
		"today": today, "docs": docs, "gl": ledgers["gl"], "sle": ledgers["sle"], "bins": ledgers["bins"],
		"counters": misc["counters"], "cheques": misc["cheques"], "approvals": misc["approvals"], "notes": misc["notes"],
		"einvUsed": misc["einvUsed"], "closedPeriods": misc["closedPeriods"], "bankCleared": misc["bankCleared"],
		"roles": misc["roles"], "users": misc["users"], "creditLimits": misc["creditLimits"], "thresholds": misc["thresholds"],
		"audit": misc["audit"], "printFormats": misc["printFormats"], "targets": misc["targets"],
		"rebateSchemes": misc["rebateSchemes"], "pricingRules": misc["pricingRules"], "customFields": misc["customFields"],
		"userDefaults": misc["userDefaults"], "dataFilters": misc["dataFilters"], "attachments": misc["attachments"],
		"hr": hr, "seq": seq, "version": 0, "user": "System", "seeding": False,
	}
	return {"masters": masters, "state": state}
