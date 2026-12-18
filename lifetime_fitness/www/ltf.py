"""/ltf/...: the Lifetime Fitness ERP screens (the React app in frontend/, built into public/ltf and this page's
ltf.html). Signed-in users only, but for /ltf/login (Frappe's /login comes here, see hooks.website_redirects);
the app reads and writes ERPNext through lifetime_fitness.ltf_api."""

import frappe

no_cache = 1


LOGIN = "/ltf/login"


def get_context(context):
	context.guest = 0
	if frappe.session.user == "Guest":
		# the demo's own sign-in page (pages/Login.tsx), signing in to Frappe; every other screen needs a session
		if frappe.request.path.rstrip("/") != LOGIN:
			frappe.local.flags.redirect_location = LOGIN + "?redirect-to=" + frappe.utils.quote(frappe.request.full_path.rstrip("?"))
			raise frappe.Redirect(302)  # not cached by the browser: once signed in, the same address opens the screen
		context.guest = 1
	context.csrf_token = frappe.sessions.get_csrf_token()
	context.no_cache = 1
	return context
