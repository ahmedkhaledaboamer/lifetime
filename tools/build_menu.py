"""Writes the Lifetime Fitness menu as standard Frappe v16 files: one module + sidebar per demo section,
the app's dock (the icon rail) listing them in the demo's order, and the icon sprite they use.

Run from the repo root:  python tools/build_menu.py
Then `bench --site <site> migrate` loads them.
"""

import json
import os

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lifetime_fitness")
APP = "lifetime_fitness"
STAMP = "2026-12-17 12:00:00.000000"


def scrub(s):
	return s.lower().replace(" ", "_").replace("&", "and").replace("-", "_")


def f(doctype, *conds):
	"""Sidebar item filters, in Frappe's list filter format."""
	return json.dumps([[doctype, *c, False] for c in conds])


# (label, link_type, link_to, icon, extra) ; a str entry starts a collapsible section
def L(label, link_to, icon=None, link_type="DocType", filters=None, default=False, url=None):
	return {"label": label, "link_type": link_type, "link_to": link_to, "icon": icon, "filters": filters,
			"is_default_module": 1 if default else 0, "url": url}


SECTIONS = [
	("LTF Dashboard", "Dashboard", "ltf-gauge", [
		L("Dashboard", "ltf-dashboard", "gauge", link_type="Page", default=True),
		"Quick create",
		L("New Quotation", None, "file-plus", link_type="URL", url="/desk/quotation/new"),
		L("New Sales Order", None, "file-plus", link_type="URL", url="/desk/sales-order/new"),
		L("New Sales Invoice", None, "file-plus", link_type="URL", url="/desk/sales-invoice/new"),
		L("Customer Receipt", None, "file-plus", link_type="URL", url="/desk/payment-entry/new?payment_type=Receive&party_type=Customer"),
		L("New Purchase Order", None, "file-plus", link_type="URL", url="/desk/purchase-order/new"),
		L("Supplier Payment", None, "file-plus", link_type="URL", url="/desk/payment-entry/new?payment_type=Pay&party_type=Supplier"),
		L("New Journal Entry", None, "file-plus", link_type="URL", url="/desk/journal-entry/new"),
		L("Stock Transfer", None, "file-plus", link_type="URL", url="/desk/stock-entry/new?stock_entry_type=Material%20Transfer"),
	]),
	("LTF Companies", "Company Management", "ltf-building", [
		L("Companies", "Company", "building-2", default=True),
		L("Inter-company", "Sales Invoice", "arrow-left-right", filters=f("Sales Invoice", ["is_internal_customer", "=", 1])),
		L("Exchange Rates", "Currency Exchange", "coins", default=True),
	]),
	("LTF Sales", "Sales & CRM", "ltf-hand-coins", [
		L("Customers", "Customer", "users", default=True),
		L("Quotations", "Quotation", "file-text", default=True),
		L("Sales Orders", "Sales Order", "clipboard-list", default=True),
		L("Delivery Notes", "Delivery Note", "truck", default=True),
		L("Sales Invoices", "Sales Invoice", "receipt", default=True),
		L("Advance Invoices", "Sales Invoice", "hand-coins", filters=f("Sales Invoice", ["name", "like", "ADV-%"])),
		L("Sales Returns", "Sales Invoice", "undo-2", filters=f("Sales Invoice", ["is_return", "=", 1], ["docstatus", "=", 1])),
		L("Sales Return Orders", "Sales Invoice", "package-x", filters=f("Sales Invoice", ["is_return", "=", 1], ["docstatus", "=", 0])),
		"Pricing",
		L("Price Lists", "Item Price", "tag", default=True),
		L("Pricing Rules", "Pricing Rule", "percent", filters=f("Pricing Rule", ["selling", "=", 1]), default=True),
		L("Rebate Credit Notes", "Journal Entry", "badge-percent", filters=f("Journal Entry", ["voucher_type", "=", "Credit Note"])),
		"Performance",
		L("Sales Persons", "Sales Person", "user-check", default=True),
		L("Targets", "Sales Person Target Variance Based On Item Group", "target", link_type="Report", default=True),
		L("Sales Analytics", "Sales Analytics", "chart-line", link_type="Report", default=True),
		L("Sales Register", "Sales Register", "sheet", link_type="Report", default=True),
		L("Gross Profit", "Gross Profit", "trending-up", link_type="Report", default=True),
	]),
	("LTF Purchase", "Purchase", "ltf-shopping-cart", [
		L("Suppliers", "Supplier", "factory", default=True),
		L("Material Requests", "Material Request", "clipboard-list", default=True),
		L("RFQ & Comparison", "Request for Quotation", "messages-square", default=True),
		L("Supplier Quotations", "Supplier Quotation", "file-text", default=True),
		L("Purchase Orders", "Purchase Order", "shopping-cart", default=True),
		L("Purchase Receipts", "Purchase Receipt", "package-check", filters=f("Purchase Receipt", ["is_return", "=", 0]), default=True),
		L("Purchase Invoices", "Purchase Invoice", "receipt", filters=f("Purchase Invoice", ["is_return", "=", 0]), default=True),
		L("Purchase Returns", "Purchase Receipt", "undo-2", filters=f("Purchase Receipt", ["is_return", "=", 1], ["docstatus", "=", 1])),
		L("Purchase Return Orders", "Purchase Receipt", "package-x", filters=f("Purchase Receipt", ["is_return", "=", 1], ["docstatus", "=", 0])),
		L("Landed Cost Vouchers", "Landed Cost Voucher", "ship", default=True),
		"Analysis",
		L("Quotation Comparison", "Supplier Quotation Comparison", "scale", link_type="Report", default=True),
		L("Supplier Price History", "Item Prices", "history", link_type="Report", default=True),
		L("Buying Pricing Rules", "Pricing Rule", "percent", filters=f("Pricing Rule", ["buying", "=", 1])),
		L("Reorder Levels", "Itemwise Recommended Reorder Level", "bell-ring", link_type="Report", default=True),
		L("Purchase Analytics", "Purchase Analytics", "chart-line", link_type="Report", default=True),
	]),
	("LTF Inventory", "Inventory", "ltf-boxes", [
		L("Item Master", "Item", "package", default=True),
		L("Warehouses", "Warehouse", "warehouse", default=True),
		L("Stock Balance", "Stock Balance", "layers", link_type="Report", default=True),
		L("Stock Entries", "Stock Entry", "arrow-left-right", default=True),
		L("Stock Reconciliation", "Stock Reconciliation", "scale", default=True),
		L("Damaged & Expired", "Stock Entry", "trash-2", filters=f("Stock Entry", ["purpose", "=", "Material Issue"])),
		"Serial & Batch",
		L("Batches", "Batch", "boxes", default=True),
		L("Serial Numbers", "Serial No", "scan-barcode", default=True),
		L("Serial No Ledger", "Serial No Ledger", "list", link_type="Report", default=True),
		L("Batch-wise Balance", "Batch-Wise Balance History", "history", link_type="Report", default=True),
		"Reports",
		L("Stock Ledger", "Stock Ledger", "book-open", link_type="Report", default=True),
		L("Stock Ageing", "Stock Ageing", "hourglass", link_type="Report", default=True),
		L("Stock Projected Qty", "Stock Projected Qty", "chart-bar", link_type="Report", default=True),
	]),
	("LTF Finance", "Finance & Accounting", "ltf-landmark", [
		L("Chart of Accounts", "Account", "network", default=True),
		L("Cost Centres", "Cost Center", "split", default=True),
		L("General Ledger", "General Ledger", "book-open", link_type="Report", default=True),
		L("Journal Entries", "Journal Entry", "notebook-pen", default=True),
		L("Expense Vouchers", "Journal Entry", "receipt", filters=f("Journal Entry", ["name", "like", "EXP-%"])),
		L("Prepaid Expenses", "Journal Entry", "calendar-clock", filters=f("Journal Entry", ["name", "like", "PPE-%"])),
		L("Payment Entries", "Payment Entry", "banknote", default=True),
		L("Cash & Bank Transfers", "Payment Entry", "arrow-left-right", filters=f("Payment Entry", ["payment_type", "=", "Internal Transfer"])),
		L("Payment Requests", "Payment Request", "send", default=True),
		"Receivables & Payables",
		L("Receivables", "Accounts Receivable", "arrow-down-to-line", link_type="Report", default=True),
		L("Payables", "Accounts Payable", "arrow-up-from-line", link_type="Report", default=True),
		L("Payment Reconciliation", "Payment Reconciliation", "git-merge", default=True),
		"Banking",
		L("Bank Accounts", "Bank Account", "landmark", default=True),
		L("Bank Reconciliation", "Bank Reconciliation Tool", "check-check", default=True),
		L("Cheques & PDC", "Payment Entry", "file-check", filters=f("Payment Entry", ["mode_of_payment", "=", "Cheque"])),
		L("Multi-Currency", "Exchange Rate Revaluation", "coins", default=True),
		L("Accounting Periods", "Accounting Period", "lock", default=True),
	]),
	("LTF Service", "Service", "ltf-wrench", [
		L("Service Completion Notes", "Delivery Note", "clipboard-check", filters=f("Delivery Note", ["name", "like", "SCN-%"])),
		L("Service Items", "Item", "wrench", filters=f("Item", ["item_group", "=", "Service"])),
	]),
	("LTF HR", "HR & Payroll", "ltf-id-card", [
		L("Employees", "Employee", "id-card", default=True),
		L("Attendance", "Attendance", "calendar-check", default=True),
		L("Time Slots", "Shift Type", "clock", default=True),
		L("Shift Management", "Shift Assignment", "calendar-range", default=True),
		L("Holidays", "Holiday List", "tree-palm", default=True),
		"Leave",
		L("Leave Requests", "Leave Application", "plane", default=True),
		L("Leave Allowance", "Leave Allocation", "calendar-plus", default=True),
		"Pay & claims",
		L("Overtime", "Overtime Slip", "timer", default=True),
		L("Expense Claims", "Expense Claim", "receipt", default=True),
		L("Additional Payments", "Additional Salary", "circle-plus", filters=f("Additional Salary", ["type", "=", "Earning"]), default=True),
		L("Deduction over Expenses", "Additional Salary", "circle-minus", filters=f("Additional Salary", ["type", "=", "Deduction"])),
		L("Advance & Loan Requests", "Employee Advance", "hand-coins", default=True),
		"Payroll",
		L("Payroll Groups", "Salary Structure", "users-round", default=True),
		L("Salary Assignments", "Salary Structure Assignment", "link", default=True),
		L("Payroll (Payruns)", "Payroll Entry", "wallet", default=True),
		L("Salary Slips", "Salary Slip", "file-text", default=True),
		"HR Reports",
		L("Salary Register", "Salary Register", "sheet", link_type="Report", default=True),
		L("Monthly Attendance", "Monthly Attendance Sheet", "calendar-days", link_type="Report", default=True),
		L("Leave Balance", "Employee Leave Balance", "scale", link_type="Report", default=True),
		L("Activity Log", "Activity Log", "activity", default=True),
	]),
	("LTF Tax", "Tax & E-Invoicing", "ltf-receipt", [
		L("UAE VAT & E-Invoicing", "UAE VAT 201", "flag", link_type="Report", default=True),
		L("KSA VAT & ZATCA", "LTF VAT Return", "flag", link_type="Report", default=True),
		L("E-Invoice Status", "Sales Invoice", "qr-code", filters=f("Sales Invoice", ["ltf_einv_status", "is", "set"])),
		L("Corporate Tax & Zakat", "General Ledger", "landmark", link_type="Report"),
		"Templates",
		L("Sales Tax Templates", "Sales Taxes and Charges Template", "file-cog", default=True),
		L("Purchase Tax Templates", "Purchase Taxes and Charges Template", "file-cog", default=True),
		L("Tax Rules", "Tax Rule", "list-checks", default=True),
	]),
	("LTF Reports", "Financial Reports", "ltf-chart", [
		L("Profit & Loss", "Profit and Loss Statement", "trending-up", link_type="Report", default=True),
		L("Balance Sheet", "Balance Sheet", "scale", link_type="Report", default=True),
		L("Trial Balance", "Trial Balance", "list", link_type="Report", default=True),
		L("Cash Flow", "Cash Flow", "waves", link_type="Report", default=True),
		L("Consolidated", "Consolidated Financial Statement", "combine", link_type="Report", default=True),
		"More reports",
		L("Receivables Summary", "Accounts Receivable Summary", "arrow-down-to-line", link_type="Report", default=True),
		L("Payables Summary", "Accounts Payable Summary", "arrow-up-from-line", link_type="Report", default=True),
		L("Purchase Register", "Purchase Register", "sheet", link_type="Report", default=True),
		L("Profitability Analysis", "Profitability Analysis", "chart-pie", link_type="Report", default=True),
	]),
	("LTF Approvals", "Workflow & Approvals", "ltf-approvals", [
		L("Pending Approvals", "Workflow Action", "inbox", filters=f("Workflow Action", ["status", "=", "Open"]), default=True),
		L("Workflows", "Workflow", "git-pull-request-arrow", default=True),
	]),
	("LTF Users", "User Management", "ltf-users", [
		L("Users", "User", "users", default=True),
		L("Roles & Permissions", "Role Profile", "shield-check", default=True),
		L("Role Permission Manager", "permission-manager", "lock", link_type="Page", default=True),
		L("Data Filters", "User Permission", "filter", default=True),
		L("Audit Trail", "Version", "history", default=True),
	]),
	("LTF Settings", "Settings", "ltf-settings", [
		L("General", "System Settings", "settings", default=True),
		L("Company Settings", "Global Defaults", "building", default=True),
		L("Custom Fields", "Custom Field", "text-cursor-input", default=True),
		L("Data Import", "Data Import", "upload", default=True),
		L("Print Formats", "Print Format", "printer", default=True),
		L("Letter Heads", "Letter Head", "file-image", default=True),
	]),
]


def sidebar_items(entries):
	items, in_section = [], False
	for e in entries:
		if isinstance(e, str):
			items.append({"added": 0, "child": 0, "collapsible": 1, "hidden": 0, "icon": None, "indent": 1,
						  "is_default_module": 0, "keep_closed": 0, "label": e, "link_type": "DocType",
						  "open_in_new_tab": 0, "show_arrow": 0, "type": "Section Break"})
			in_section = True
			continue
		row = {"added": 0, "child": 1 if in_section else 0, "collapsible": 1, "hidden": 0, "icon": e["icon"],
			   "indent": 0, "is_default_module": e["is_default_module"], "keep_closed": 0, "label": e["label"],
			   "link_to": e["link_to"], "link_type": e["link_type"], "open_in_new_tab": 0, "show_arrow": 0,
			   "type": "Link"}
		if e.get("filters"):
			row["filters"] = e["filters"]
		if e.get("url"):
			row["url"] = e["url"]
		items.append(row)
	return items


def write(path, doc):
	os.makedirs(os.path.dirname(path), exist_ok=True)
	with open(path, "w", encoding="utf-8", newline="\n") as fh:
		json.dump(doc, fh, indent=1, ensure_ascii=False)
		fh.write("\n")


def main():
	modules = ["Lifetime Fitness"]
	dock_items = []
	for name, title, icon, entries in SECTIONS:
		folder = scrub(name)
		modules.append(name)
		pkg = os.path.join(ROOT, folder)
		os.makedirs(pkg, exist_ok=True)
		open(os.path.join(pkg, "__init__.py"), "a").close()
		write(os.path.join(pkg, "sidebar", folder, f"{folder}.json"), {
			"app": APP, "creation": STAMP, "docstatus": 0, "doctype": "Sidebar", "header_icon": f"{icon}-soft",
			"idx": 0, "items": sidebar_items(entries), "modified": STAMP, "modified_by": "Administrator",
			"module": name, "name": name, "owner": "Administrator", "standard": 1, "title": title,
		})
		dock_items.append({"added": 0, "hidden": 0, "icon": f"{icon}-soft", "link_to": name, "link_type": "Sidebar", "title": title})
	write(os.path.join(ROOT, "dock", APP, f"{APP}.json"), {
		"app": APP, "creation": STAMP, "docstatus": 0, "doctype": "Dock", "idx": 0, "items": dock_items,
		"modified": STAMP, "modified_by": "Administrator", "name": APP, "owner": "Administrator", "standard": 1,
	})
	with open(os.path.join(ROOT, "modules.txt"), "w", encoding="utf-8", newline="\n") as fh:
		fh.write("\n".join(modules) + "\n")
	print("wrote", len(SECTIONS), "sidebars, the dock and modules.txt")


if __name__ == "__main__":
	main()
