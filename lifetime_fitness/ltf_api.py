"""Data API for the Lifetime Fitness ERP screens (/ltf, frontend/).

The screens run the demo's own engine in the browser; `state` hands it the books as ERPNext holds them,
in the engine's shape (documents with their lines, general ledger, stock ledger, bins, cheques, approvals,
HR), so every screen shows ERPNext's data with the demo's design.
"""

import gzip
import json

import frappe
from werkzeug.wrappers import Response


@frappe.whitelist()
def boot():
	"""Who is signed in, and the version of the books (the browser reloads the state when it changes)."""
	user = frappe.session.user
	return {"email": user, "full_name": frappe.utils.get_fullname(user), "version": data_version()}


@frappe.whitelist(allow_guest=True)
def login_users():
	"""The sign-in page's "Demo: sign in as" accounts (the screens' active users: name, email, role, companies).
	Set `ltf_demo_accounts: 0` in site_config to sign in without the list."""
	if not frappe.conf.get("ltf_demo_accounts", 1):
		return []
	from lifetime_fitness.ltf_state import misc
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get as store_get
	from lifetime_fitness.setup import data as D

	users = misc.users(store_get("users") or D.state().get("users") or [])
	return [{"id": u["id"], "name": u["name"], "email": u["email"], "role": u["role"], "companies": u["companies"], "active": u["active"]}
			for u in users if u.get("active")]


@frappe.whitelist()
def state():
	"""The books in the engine's shape, gzipped JSON: {today, masters, state}."""
	frappe.only_for(ROLES)
	body = cached_state()
	resp = Response(body, mimetype="application/json")
	resp.headers["Content-Encoding"] = "gzip"
	resp.headers["Cache-Control"] = "no-store"
	return resp


@frappe.whitelist(methods=["POST"])
def apply(action, created=None, updated=None, changes=None, hr=None, gl=None, sle=None, replay=None):
	"""Saves what an action in the screens did (ltf_state/apply.py). One transaction: all or nothing.
	The action joins the change log (demo_data.py): Settings counts it, backs it up, and the audit trail lists it."""
	frappe.only_for(ROLES)
	from lifetime_fitness.demo_data import log_action
	from lifetime_fitness.ltf_state.apply import apply as save

	load = lambda v, d: (json.loads(v) if isinstance(v, str) else v) or d  # noqa: E731
	action = load(action, {})
	# the action is the signed-in user's, whatever the browser says; restoring a backup (Super Admin) replays each
	# action as the user who made it
	if not (replay and "System Manager" in frappe.get_roles() and action.get("user") in replay_users()):
		action["user"] = frappe.utils.get_fullname(frappe.session.user)
	save(action, load(created, []), load(updated, []), load(changes, {}), load(hr, {}), load(gl, []), load(sle, []))
	log_action(action)
	bump_version()
	return {"version": data_version()}


def replay_users():
	from lifetime_fitness.ltf_state import misc
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get as store_get

	return {u["name"] for u in misc.users(store_get("users") or []) if u.get("name")} | {"Administrator"}


@frappe.whitelist(methods=["POST"])
def reset_demo():
	"""Settings → Reset demo data: ERPNext's books go back to the demo data as installed (queued, about a minute)."""
	frappe.only_for("System Manager")
	from lifetime_fitness.demo_data import start_reset

	return start_reset()


@frappe.whitelist()
def reset_status():
	frappe.only_for("System Manager")
	from lifetime_fitness.demo_data import reset_status as status

	return status()


ROLES = ("System Manager", "Accounts User", "Sales User", "Purchase User", "Stock User", "HR User", "Employee")


def data_version():
	return frappe.cache.get_value("ltf_state_version") or "0"


def bump_version(*args, **kwargs):
	"""doc_events hook: any submitted or changed business document makes the cached state stale."""
	doc = args[0] if args else None
	if doc is not None and getattr(doc, "doctype", None) in QUIET:
		return
	frappe.cache.set_value("ltf_state_version", frappe.generate_hash(length=10))


# records that change all the time and are not part of the books
QUIET = {"Comment", "Version", "Activity Log", "Access Log", "Error Log", "Scheduled Job Log", "Route History", "Session Default Settings",
		 "Notification Log", "Email Queue", "Communication", "Deleted Document", "Prepared Report", "Submission Queue",
		 "Repost Item Valuation", "Repost Payment Ledger", "Transaction Deletion Record", "View Log", "Document Follow", "DocShare",
		 "Workflow Action", "Energy Point Log", "User Settings", "Sessions", "Data Import Log", "Integration Request"}


def cached_state():
	key = f"ltf_state|{data_version()}"
	body = frappe.cache.get_value(key)
	if body is None:
		body = gzip.compress(json.dumps(build_state(), separators=(",", ":"), default=str).encode(), compresslevel=6)
		frappe.cache.set_value(key, body, expires_in_sec=6 * 3600)
	return body


def build_state():
	from lifetime_fitness.demo_data import log
	from lifetime_fitness.ltf_state import export

	out = export()
	out["log"] = log()  # the change log (the demo's store.log)
	return out


@frappe.whitelist(methods=["POST"])
def apply_check(action, created=None, updated=None, changes=None, hr=None, gl=None, sle=None):
	"""For testing the screens against ERPNext: saves like `apply`, reads the books back, lists where ERPNext differs
	from what the engine holds (documents, ledger rows of the action, registers), then undoes everything."""
	frappe.only_for("System Manager")
	from lifetime_fitness.ltf_state import export
	from lifetime_fitness.ltf_state.apply import apply as save

	load = lambda v, d: (json.loads(v) if isinstance(v, str) else v) or d  # noqa: E731
	action, created, updated = load(action, {}), load(created, []), load(updated, [])
	changes, hr, gl, sle = load(changes, {}), load(hr, {}), load(gl, []), load(sle, [])
	action["user"] = frappe.utils.get_fullname(frappe.session.user)
	out = {"action": action.get("type"), "docs": {}, "gl": {}, "sle": {}, "registers": {}, "hr": {}}

	def norm(v):
		if isinstance(v, bool) or v is None or isinstance(v, str):
			return v
		if isinstance(v, (int, float)):
			return round(float(v), 2)
		if isinstance(v, dict):
			return {k: norm(x) for k, x in v.items()}
		if isinstance(v, (list, tuple)):
			return [norm(x) for x in v]
		return v

	same = lambda a, b: json.dumps(norm(a), sort_keys=True, default=str) == json.dumps(norm(b), sort_keys=True, default=str)  # noqa: E731
	try:
		save(action, created, updated, changes, hr, gl, sle)
		st = export()["state"]
		idx = {d["no"]: d for d in st["docs"]}
		for x in created + updated:
			y = idx.get(x["no"])
			if y is None:
				out["docs"][x["no"]] = "not in ERPNext"
				continue
			diff = {k: [x.get(k), y.get(k)] for k in set(x) | set(y) if k not in ("created", "owner") and not same(x.get(k), y.get(k))}
			if diff:
				out["docs"][x["no"]] = diff
		for key, rows, mine in (("gl", gl, st["gl"]), ("sle", sle, st["sle"])):
			fields = ("a", "dr", "cr", "party") if key == "gl" else ("item", "wh", "qty", "val")
			vns = {r["vn"] for r in rows}
			sig = lambda r: tuple(norm(r.get(f)) for f in fields)  # noqa: E731
			for vn in vns:
				a = sorted(sig(r) for r in rows if r["vn"] == vn)
				b = sorted(sig(r) for r in mine if r["vn"] == vn)
				if a != b:
					out[key][vn] = {"engine": a, "erpnext": b}
		for k, v in changes.items():
			if not same(v, st.get(k)):
				w = st.get(k)
				if isinstance(v, dict) and isinstance(w, dict):
					out["registers"][k] = {i: [v.get(i), w.get(i)] for i in set(v) | set(w) if not same(v.get(i), w.get(i))}
				elif isinstance(v, list) and isinstance(w, list):
					out["registers"][k] = [[a, b] for a, b in zip(v, w) if not same(a, b)][:3] or f"{len(v)} vs {len(w)} entries"
				else:
					out["registers"][k] = [v, w]
		def hr_key(x):
			return x.get("id") or x.get("no") or x.get("key") or (f"{x['c']}|{x['d']}" if x.get("c") and x.get("d") else x.get("name"))

		for k, v in hr.items():
			have = st["hr"].get(k)
			changed = v.get("changed") if isinstance(v, dict) and "changed" in v else v
			removed = v.get("removed") or [] if isinstance(v, dict) and "changed" in v else []
			if isinstance(changed, dict):  # a map (attendance marks, allowances...)
				for key, e in changed.items():
					y = (have or {}).get(key) if isinstance(have, dict) else None
					if not same(e, y):
						out["hr"][f"{k}:{key}"] = {"engine": e, "erpnext": y}
				for key in removed:
					if isinstance(have, dict) and key in have:
						out["hr"][f"{k}:{key}"] = {"engine": None, "erpnext": have[key]}
				continue
			for e in changed or []:
				if isinstance(e, dict) and isinstance(have, list):
					key = hr_key(e)
					y = next((h for h in have if hr_key(h) == key), None)
					if not same(e, y):
						out["hr"][f"{k}:{key}"] = {"engine": e, "erpnext": y}
			for key in removed:
				if isinstance(have, list) and any(hr_key(h) == key for h in have):
					out["hr"][f"{k}:{key}"] = {"engine": None, "erpnext": "still there"}
	except Exception as e:
		out["error"] = f"{type(e).__name__}: {e}"
		out["trace"] = frappe.get_traceback()[-1500:]
	finally:
		frappe.db.rollback()
	return out
