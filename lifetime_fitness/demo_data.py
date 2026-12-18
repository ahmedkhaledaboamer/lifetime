"""Settings → Demo data: the demo's change log, backup, restore and reset, for the books in ERPNext.

The demo keeps every change as an action in the browser (store.log): Settings counts them and downloads them as a
backup, the audit trail lists them, "Reset demo data" rebuilds the books from the seed and a restore resets, then
replays a backup's actions. Here the books are ERPNext's database:
- every action saved (ltf_api.apply) is added to the log kept in LTF Store ("actionLog");
- "Reset demo data" loads the database as it was once the demo was imported: a copy taken by `create_baseline`
  (sites/<site>/private/ltf_baseline.sql.gz). Sign-in sessions and passwords are not part of it, so nobody is signed
  out and changed passwords stay;
- a restore resets, then the screens replay the backup's actions (each saved through ltf_api.apply).

Take the copy again after changing the demo data (`bench --site <site> execute lifetime_fitness.demo_data.create_baseline`).
"""

import json
import os
import shlex
import subprocess

import frappe

LOG_KEY = "actionLog"
BASELINE = "ltf_baseline.sql.gz"
KEEP = ("tabSessions", "__Auth")  # not reset: who is signed in, and passwords
STATUS = "ltf_reset_status"


# ---------------------------------------------------------------------------------------------
# the change log


def log():
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get

	return get(LOG_KEY) or []


def log_action(action):
	"""Adds an action saved in ERPNext to the log, as the demo's store keeps it: {type, p, user, at, ref}.
	One statement, so actions saved at the same moment each add their entry (and neither fails)."""
	entry = {k: action[k] for k in ("type", "p", "user", "at", "ref") if action.get(k) is not None}
	entry.setdefault("at", frappe.utils.now_datetime().isoformat())
	now, user = frappe.utils.now(), frappe.session.user
	frappe.db.sql(
		"""insert into `tabLTF Store` (name, `key`, value, creation, modified, owner, modified_by)
		values (%(k)s, %(k)s, json_array(json_extract(%(e)s, '$')), %(now)s, %(now)s, %(u)s, %(u)s)
		on duplicate key update modified = %(now)s, modified_by = %(u)s,
			value = json_array_append(coalesce(nullif(value, ''), '[]'), '$', json_extract(%(e)s, '$'))""",
		{"k": LOG_KEY, "e": json.dumps(entry, ensure_ascii=False, separators=(",", ":"), default=str), "now": now, "u": user},
	)


# ---------------------------------------------------------------------------------------------
# the baseline copy and the reset


def baseline_path():
	return os.path.abspath(frappe.get_site_path("private", BASELINE))


def _db():
	"""mariadb client arguments for the site's database (the password goes in the environment)."""
	c = frappe.conf
	args = ["-h", c.db_host or "127.0.0.1", "-P", str(c.db_port or 3306), "-u", c.db_user or c.db_name]
	return args, c.db_name, {**os.environ, "MYSQL_PWD": c.db_password}


def _shell(cmd, env):
	run = subprocess.run(["bash", "-o", "pipefail", "-c", cmd], env=env, capture_output=True, text=True)
	if run.returncode:
		raise Exception((run.stderr or run.stdout or "failed").strip()[-500:])


def create_baseline():
	"""Copies the database as it is now: what "Reset demo data" goes back to."""
	args, db, env = _db()
	path = baseline_path()
	os.makedirs(os.path.dirname(path), exist_ok=True)
	skip = " ".join(f"--ignore-table={shlex.quote(db + '.' + t)}" for t in KEEP)
	frappe.db.commit()
	_shell(f"mariadb-dump {' '.join(map(shlex.quote, args))} --single-transaction --quick --lock-tables=false "
		   f"--default-character-set=utf8mb4 {skip} {shlex.quote(db)} | gzip -1 > {shlex.quote(path + '.tmp')}", env)
	os.replace(path + ".tmp", path)
	print("baseline", path, round(os.path.getsize(path) / 1e6, 1), "MB")
	return path


def has_baseline():
	return os.path.exists(baseline_path())


def start_reset():
	"""Queues the reset (it takes about a minute); the screens follow it with `reset_status`."""
	if not has_baseline():
		frappe.throw("There is no copy of the demo data to reset to on this site.")
	status = frappe.cache.get_value(STATUS) or {}
	if status.get("state") in ("queued", "running"):
		return status
	status = {"state": "queued", "id": frappe.generate_hash(length=8), "by": frappe.session.user}
	frappe.cache.set_value(STATUS, status, expires_in_sec=6 * 3600)
	frappe.enqueue("lifetime_fitness.demo_data.reset", queue="long", timeout=3600, job_id="ltf_reset", deduplicate=True,
				   enqueue_after_commit=True, status_id=status["id"])
	return status


def reset(status_id=None):
	"""Loads the baseline copy into the site's database, then clears the caches and tells the screens to reload."""
	from lifetime_fitness.ltf_api import bump_version

	status = {"state": "running", "id": status_id}
	frappe.cache.set_value(STATUS, status, expires_in_sec=6 * 3600)
	try:
		args, db, env = _db()
		frappe.db.commit()  # no open transaction may hold a table the copy replaces
		_shell(f"gunzip -c {shlex.quote(baseline_path())} | mariadb {' '.join(map(shlex.quote, args))} "
			   f"--default-character-set=utf8mb4 {shlex.quote(db)}", env)
		frappe.db.rollback()
		frappe.clear_cache()
		bump_version()
		status["state"] = "done"
	except Exception as e:
		frappe.db.rollback()
		status.update(state="failed", error=str(e))
		frappe.log_error("Lifetime Fitness: reset demo data")
	frappe.cache.set_value(STATUS, status, expires_in_sec=6 * 3600)


def reset_status():
	return frappe.cache.get_value(STATUS) or {}
