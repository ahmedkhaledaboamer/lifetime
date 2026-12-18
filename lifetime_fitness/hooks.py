app_name = "lifetime_fitness"
app_title = "Lifetime Fitness ERP"
app_publisher = "Apexaora Innovations"
app_description = "Lifetime Fitness theme, branding, setup and demo data for ERPNext and Frappe HR"
app_license = "Proprietary"
required_apps = ["erpnext"]

_V = "10"  # bump to bust browser caches after changing a theme file

# Desk (the /desk app): Lifetime Fitness design system on top of Frappe's Espresso tokens
app_include_css = [f"/assets/lifetime_fitness/css/ltf_desk.css?v={_V}"]
app_include_icons = [f"/assets/lifetime_fitness/icons/ltf-icons.svg?v={_V}"]
app_include_js = [f"/assets/lifetime_fitness/js/ltf_desk.js?v={_V}"]

# Website pages, including /login
web_include_css = [f"/assets/lifetime_fitness/css/ltf_web.css?v={_V}"]
web_include_js = [f"/assets/lifetime_fitness/js/ltf_web.js?v={_V}"]

app_logo_url = "/assets/lifetime_fitness/images/ltf-mark.png"

website_context = {
	"favicon": "/assets/lifetime_fitness/images/ltf-icon-32.png",
	"splash_image": "/assets/lifetime_fitness/images/ltf-logo.png",
}

add_to_apps_screen = [
	{
		"name": "lifetime_fitness",
		"logo": "/assets/lifetime_fitness/images/ltf-mark.png",
		"title": "Lifetime Fitness",
		"route": "/ltf/dashboard",
	}
]

# The Lifetime Fitness ERP screens (frontend/, built into public/ltf and www/ltf.html) at /ltf/...
website_route_rules = [{"from_route": "/ltf/<path:app_path>", "to_route": "ltf"}]
# signing in is the demo's own page (/ltf/login); Frappe's /login, where Frappe sends anyone not signed in, goes there
website_redirects = [
	{"source": "/login", "target": "/ltf/login", "forward_query_parameters": True, "redirect_http_status": 302},
	# the site root opens the demo itself (signed out: its login page)
	{"source": "/", "target": "/ltf/dashboard", "redirect_http_status": 302},
	# browsers that ask for the site's icon at the root get the Lifetime Fitness one
	{"source": "/favicon.ico", "target": "/assets/lifetime_fitness/images/favicon.ico", "redirect_http_status": 302},
]

after_install = "lifetime_fitness.install.after_install"
after_migrate = "lifetime_fitness.install.apply_branding"

# Jinja helpers for the Lifetime Fitness print formats (LTF Tax Invoice, Commercial Invoice, Packing List, Pro Forma)
jinja = {
	"methods": [
		"lifetime_fitness.printing.ltf_company",
		"lifetime_fitness.printing.ltf_party",
		"lifetime_fitness.printing.ltf_item",
		"lifetime_fitness.printing.ltf_packing",
		"lifetime_fitness.printing.ltf_serials",
		"lifetime_fitness.printing.ltf_vat_rate",
		"lifetime_fitness.printing.ltf_qr_payload",
		"lifetime_fitness.printing.ltf_qr_image",
		"lifetime_fitness.printing.ltf_titles",
	],
}

# any change to the books (made in the screens or in the desk) makes the screens reload them
_bump = "lifetime_fitness.ltf_api.bump_version"
doc_events = {"*": {"on_update": _bump, "on_submit": _bump, "on_cancel": _bump, "on_trash": _bump, "on_update_after_submit": _bump}}
