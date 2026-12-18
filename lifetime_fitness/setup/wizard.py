"""Finish Frappe's setup wizard with the first Lifetime Fitness company (UAE).

Run: bench --site frontend execute lifetime_fitness.setup.wizard.run
"""

import frappe


def run():
	if frappe.is_setup_complete():
		print("Setup already complete")
		return
	from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

	args = {
		"language": "English",
		"country": "United Arab Emirates",
		"timezone": "Asia/Dubai",
		"currency": "AED",
		"full_name": "Administrator",
		"company_name": "Life Time Fitness Trading LLC",
		"company_abbr": "AE",
		"chart_of_accounts": "Standard",
		"fy_start_date": "2025-01-01",
		"fy_end_date": "2025-12-31",
		"domains": ["Distribution"],
		"setup_demo": 0,
	}
	print(setup_complete(args))
	frappe.db.commit()
	print("setup complete:", frappe.is_setup_complete())
