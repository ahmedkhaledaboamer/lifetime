import frappe

APP_NAME = "Lifetime Fitness ERP"
LOGO = "/assets/lifetime_fitness/images/ltf-logo.png"
MARK = "/assets/lifetime_fitness/images/ltf-mark.png"
FAVICON = "/assets/lifetime_fitness/images/ltf-icon-32.png"


def after_install():
	apply_branding()


def apply_branding():
	"""Brand the site as Lifetime Fitness: name, logos and favicon in Desk, website and login."""
	ws = frappe.get_single("Website Settings")
	ws.app_name = APP_NAME
	ws.app_logo = LOGO
	ws.favicon = FAVICON
	ws.splash_image = LOGO
	ws.footer_logo = LOGO
	ws.flags.ignore_mandatory = True
	ws.save(ignore_permissions=True)

	frappe.db.set_single_value("Navbar Settings", "app_logo", MARK)
	frappe.db.set_single_value("System Settings", "app_name", APP_NAME)
	# home is the Lifetime Fitness dashboard, never Frappe's app chooser
	frappe.db.set_default("desktop:home_page", "ltf-dashboard")
	frappe.db.set_single_value("System Settings", "default_app", "lifetime_fitness")
	set_default_print_formats()
	frappe.clear_cache()


def set_default_print_formats():
	"""Sales invoices print as the Lifetime Fitness tax invoice (bilingual with the e-invoice QR in KSA)."""
	from frappe.custom.doctype.property_setter.property_setter import make_property_setter

	for doctype, print_format in (("Sales Invoice", "LTF Tax Invoice"),):
		if frappe.db.exists("Print Format", print_format):
			make_property_setter(doctype, None, "default_print_format", print_format, "Data", for_doctype=True)
