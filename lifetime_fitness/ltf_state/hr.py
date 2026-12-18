"""Frappe HR in the shape of the Lifetime Fitness engine: state.hr (export_hr) and the HR masters (hr_masters).

The inverse of setup/hr.py:
  employees     Employee (+ the ltf_* custom fields), the current Salary Structure Assignment (basic and
                allowances) and the Sales Person linked to (or named like) the employee
  holidays      Holiday List rows that are not weekly offs, per company
  shifts, slots Shift Type (times, grace) and its holiday list's weekly offs (working days)
  groups        the options of Employee.ltf_payroll_group ("PG-AE-OFF · Office staff")
  allowance     Leave Allocation, where it differs from the demo's leave policy
  att           Attendance that is not the simulated biometric punch: manual corrections
  leaves        Leave Application
  overtime, production, additions, deductions
                Additional Salary, by salary component
  claims        Expense Claim, paid with the payroll that took its REIMB-... Additional Salary
  loans         Employee Advance, its payment entry (LNV-...) and its recovery Additional Salaries
  payruns       Payroll Entry, its Salary Slips, the WPS bank entry (SPAY-...) and the contribution payment (SIP-...)
What ERPNext does not keep (overtime hours and type, production tasks, notes, approval ids, piece rates,
time-slot names and breaks, payroll group descriptions ...) comes from the demo's snapshot record with the
same number; records that are not in the snapshot get the engine's defaults. Records the screens made or
changed (hr_apply.py) keep those fields in LTF Store "hr_extra" ({collection: {id: fields}}), laid over
the snapshot record.

Check: bench --site frontend execute lifetime_fitness.ltf_state.hr.compare_hr
"""

import copy
import re
import time
from collections import defaultdict
from datetime import date, datetime, timedelta

import frappe
from frappe.utils import flt, get_last_day, getdate, nowdate

from lifetime_fitness.ltf_state import common
from lifetime_fitness.ltf_state.common import CO_ORDER, r2
from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.hr import ADDITION_COMPONENT, DEDUCTION_COMPONENT, LEAVE_TYPE, js_hash

SYSTEM_USERS = {None, "", "Administrator", "Guest"}
LEAVE_KIND = {v: k for k, v in LEAVE_TYPE.items()}  # "Annual Leave" -> "Annual"
ADDITION_KIND = {v: k for k, v in ADDITION_COMPONENT.items()}  # "Special Allowance" -> "Allowance"
DEDUCTION_REASON = {v: k for k, v in DEDUCTION_COMPONENT.items()}  # "Traffic Fine Recovery" -> "Traffic fine recovery"
FIXED = {"Basic": "basic", "Housing Allowance": "housing", "Transport Allowance": "transport", "Other Allowance": "other"}
OVERTIME, PRODUCTION, REIMBURSEMENT, RECOVERY = "Overtime", "Production Wages", "Expense Reimbursement", "Advance & Loan Recovery"
LOSS_OF_PAY, SOCIAL_INSURANCE, EMPLOYER_SI, GRATUITY = "Loss of Pay", "Social Insurance", "Employer Social Insurance", "End of Service Gratuity"
ERPNEXT_CLAIM_TYPES = {"Calls", "Food", "Medical", "Others", "Travel"}  # HRMS's own types, not the demo's
DEFAULT_WEEK = {"AE": [1, 2, 3, 4, 5], "SA": [0, 1, 2, 3, 4], "QA": [0, 1, 2, 3, 4]}
NEW = 10**9  # sort position of records that are not in the snapshot


# ---------------------------------------------------------------------------------------------
# small helpers


def _d(v):
	return str(v)[:10] if v else None


def _hm(v):
	"""A Time (timedelta), Datetime or "HH:MM[:SS]" value as "HH:MM"."""
	if v is None or v == "":
		return None
	if isinstance(v, timedelta):
		s = int(v.total_seconds())
		return f"{s // 3600:02d}:{s % 3600 // 60:02d}"
	if isinstance(v, datetime):
		return v.strftime("%H:%M")
	s = str(v).strip()
	if " " in s:
		s = s.split(" ", 1)[1]
	h, _, rest = s.partition(":")
	return f"{int(h):02d}:{rest[:2]}"


def _min(t):
	return int(t[:2]) * 60 + int(t[3:5])


def _time(m):
	return f"{m // 60:02d}:{m % 60:02d}"


def _dow(ds):
	"""JavaScript getUTCDay(): 0 = Sunday."""
	return (date.fromisoformat(ds).weekday() + 1) % 7


def _num(v):
	"""Whole numbers as int, like the engine's JSON."""
	v = flt(v)
	return int(v) if v == int(v) else v


def _leave_kind(leave_type):
	if leave_type in LEAVE_KIND:
		return LEAVE_KIND[leave_type]
	return leave_type[:-6] if leave_type and leave_type.endswith(" Leave") else leave_type


def default_allowance(c, kind, joined, year):
	"""The demo's yearly leave allowance (defaultAllowance in the engine)."""
	years = int(year) - int(joined[:4])
	if kind == "Annual":
		return 22 if c == "AE" else (21 if c == "SA" else 18) + (5 if years >= 5 else 0)
	return {"Sick": 15, "Emergency": 5, "Hajj": 10 if years >= 2 else 0}.get(kind, 0)


def _put(rec, key, value):
	"""Set an optional key the engine leaves undefined (absent from its JSON) when empty."""
	if value not in (None, "", [], {}):
		rec[key] = value


def snapshot():
	return D.state()["hr"]


EXTRA_KEY = "hr_extra"


def load_extras() -> dict:
	"""What the screens recorded that ERPNext has no field for: {collection: {id: {field: value}}}."""
	from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import get

	try:
		return get(EXTRA_KEY) or {}
	except Exception:
		return {}


def today():
	"""The screens' date: site_config "ltf_today" pins it (the demo lives on 2026-12-14)."""
	return frappe.conf.get("ltf_today") or nowdate()


# ---------------------------------------------------------------------------------------------
# export


def export_hr(fallback=True) -> dict:
	"""state.hr from Frappe HR. fallback=False ignores the demo's snapshot, as for records made in ERPNext."""
	return _Export(fallback).run()


def hr_masters(hr=None) -> dict:
	"""The HR masters (data/hr.ts constants) from Frappe HR; pass export_hr()'s result to reuse it."""
	hr = hr or export_hr()
	snap = D.hr_masters()
	# the policy constants (ADDITION_KINDS, HR_GO_LIVE, OT_RATES, SOCIAL) are the demo's: copies, not the cached snapshot
	out = {k: copy.deepcopy(v) for k, v in snap.items() if k not in ("EMPLOYEES", "HOLIDAYS", "SHIFTS", "TIME_SLOTS", "PAYROLL_GROUPS")}
	out["EMPLOYEES"] = hr["employees"]
	out["HOLIDAYS"] = hr["holidays"]
	out["SHIFTS"] = hr["shifts"]
	out["TIME_SLOTS"] = hr["slots"]
	out["PAYROLL_GROUPS"] = hr["groups"]

	# departments of the three companies
	names = {r.department_name for r in frappe.get_all("Department", fields=["department_name", "company", "is_group"])
			 if common.co(r.company) and not r.is_group}
	known = [d for d in snap["DEPARTMENTS"] if d in names]
	out["DEPARTMENTS"] = known + sorted(names - set(known))

	# leave types and which of them are paid
	lts = frappe.get_all("Leave Type", fields=["name", "is_lwp"])
	kinds = {_leave_kind(r.name): not r.is_lwp for r in lts}
	order = [k for k in snap["LEAVE_TYPES"] if k in kinds] + sorted(k for k in kinds if k not in snap["LEAVE_TYPES"])
	out["LEAVE_TYPES"] = order
	out["PAID_LEAVE"] = {k: kinds[k] for k in order}

	# expense claim categories: the posting account of each type, VAT as the description says
	accounts = defaultdict(dict)
	for r in frappe.get_all("Expense Claim Account", fields=["parent", "company", "default_account"]):
		c = common.co(r.company)
		if c:
			accounts[r.parent][c] = common.acct(r.default_account)
	used = set(frappe.get_all("Expense Claim Detail", pluck="expense_type", distinct=True))
	snap_cats = {x["name"]: x for x in snap["CLAIM_CATEGORIES"]}
	cats = []
	for r in frappe.get_all("Expense Claim Type", fields=["name", "description"]):
		if r.name in ERPNEXT_CLAIM_TYPES and r.name not in snap_cats and r.name not in used:
			continue
		s = snap_cats.get(r.name, {})
		acc = next((accounts[r.name][c] for c in CO_ORDER if accounts[r.name].get(c)), None) or s.get("account")
		desc = r.description or ""
		vat = "VAT recoverable" in desc if desc.startswith("Demo category") else s.get("vat", False)
		cats.append({"name": r.name, "account": acc, "vat": vat})
	pos = {x["name"]: i for i, x in enumerate(snap["CLAIM_CATEGORIES"])}
	out["CLAIM_CATEGORIES"] = sorted(cats, key=lambda x: (pos.get(x["name"], NEW), x["name"]))

	# staff recoveries: the account each recovery component credits
	comp_acc = _component_accounts()
	out["DEDUCTION_REASONS"] = [
		{"name": x["name"], "account": comp_acc.get(DEDUCTION_COMPONENT.get(x["name"]), x["account"])} for x in snap["DEDUCTION_REASONS"]
	]
	return out


def _component_accounts():
	"""Salary component -> the demo account code it posts to (the same in every company)."""
	out = {}
	for r in frappe.get_all("Salary Component Account", fields=["parent", "company", "account"], order_by="parent, idx"):
		if common.co(r.company) and r.account:
			out.setdefault(r.parent, common.acct(r.account))
	return out


class _Export:
	def __init__(self, fallback=True):
		self.today = today()
		self.S = snapshot() if fallback else {k: {} if isinstance(v, dict) else [] for k, v in snapshot().items()}
		self.ids = set(CO_ORDER) | {c for c in common.companies()[1]}
		self.snap = {
			k: {(x[key] if isinstance(key, str) else tuple(x[f] for f in key)): (i, x) for i, x in enumerate(self.S[k])}
			for k, key in (("employees", "id"), ("holidays", ("c", "d")), ("shifts", "id"), ("slots", "id"), ("groups", "id"),
						   ("leaves", "no"), ("overtime", "no"), ("claims", "no"), ("additions", "no"), ("deductions", "no"),
						   ("production", "no"), ("loans", "no"), ("payruns", "no"))
		}
		# what the screens stored for records they made or changed, laid over the snapshot record
		self.extra = load_extras()
		for coll, recs in self.extra.items():
			if coll not in self.snap or not isinstance(recs, dict):
				continue
			for k, fields in recs.items():
				key = tuple(k.split("|", 1)) if coll == "holidays" else k
				hit = self.snap[coll].get(key)
				self.snap[coll][key] = (hit[0], {**hit[1], **fields}) if hit else (NEW, dict(fields))

	def s(self, coll, key):
		"""The snapshot record with this id ({} if there is none)."""
		hit = self.snap[coll].get(key)
		return hit[1] if hit else {}

	def pos(self, coll, key):
		hit = self.snap[coll].get(key)
		return hit[0] if hit else NEW

	def by(self, owner, snap_rec, field="by"):
		"""Who did it: the document's owner, or for documents loaded by Administrator the demo's user."""
		if owner not in SYSTEM_USERS:
			return common.user(owner)
		return (snap_rec or {}).get(field) or "System"

	def ordered(self, coll, recs, key, new_key=None):
		"""Records in the snapshot keep their place (the engine's array order); new ones follow in the
		order they were made, as the engine appends them."""
		new_key = new_key or (lambda r: (self.created.get(key(r), ""), key(r)))
		return sorted(recs, key=lambda r: (self.pos(coll, key(r)), new_key(r)))

	# -----------------------------------------------------------------------------------------

	def run(self):
		self.created = {}
		self.load()
		employees = self.employees()
		self.emp = {e["id"]: e for e in employees}
		allowance = self.allowance()
		leaves = self.leaves()
		self.calendar({"holidays": self.holidays, "shifts": self.shifts, "slots": self.slots, "leaves": leaves})
		att = self.attendance_marks()
		overtime, production, additions, deductions = self.inputs()
		groups = self.groups(employees, overtime, production)
		claims = self.claims()
		loans = self.loans()
		hr = {
			"employees": employees, "holidays": self.holidays, "shifts": self.shifts, "slots": self.slots, "groups": groups,
			"allowance": allowance, "att": att, "leaves": leaves, "overtime": overtime, "claims": claims, "additions": additions,
			"deductions": deductions, "production": production, "loans": loans,
		}
		hr["payruns"] = self.payruns(hr)
		return hr

	# -----------------------------------------------------------------------------------------
	# loading

	def load(self):
		self.dept = {r.name: r.department_name for r in frappe.get_all("Department", fields=["name", "department_name"])}
		self.load_calendars()
		self.load_payroll()

	def load_calendars(self):
		"""Holiday lists (public holidays and weekly offs) by company, shift types as shifts and time slots."""
		emp_co = {r.name: common.co(r.company) for r in frappe.get_all("Employee", fields=["name", "company"])}
		shift_types = frappe.get_all(
			"Shift Type", fields=["name", "start_time", "end_time", "holiday_list", "late_entry_grace_period"], order_by="name"
		)
		lists = frappe.get_all("Holiday List", fields=["name"], order_by="name", pluck="name")
		defaults = {}
		list_co = {}
		for r in frappe.get_all("Company", fields=["name", "default_holiday_list"]):
			c = common.co(r.name)
			if c and r.default_holiday_list:
				defaults[c] = r.default_holiday_list
				list_co.setdefault(r.default_holiday_list, c)
		for r in shift_types:
			base, sep, abbr = r.name.rpartition(" - ")
			if sep and abbr in self.ids and r.holiday_list:
				list_co.setdefault(r.holiday_list, abbr)
		for r in frappe.get_all("Holiday List Assignment", {"docstatus": 1}, ["applicable_for", "assigned_to", "holiday_list"]):
			c = common.co(r.assigned_to) if r.applicable_for == "Company" else emp_co.get(r.assigned_to)
			if c:
				list_co.setdefault(r.holiday_list, c)
		for name in lists:
			first = name.split(" ", 1)[0]
			if first in self.ids:
				list_co.setdefault(name, first)
		self.list_co = list_co

		rows = frappe.db.sql(
			"""select parent, holiday_date, description, weekly_off from `tabHoliday`
			where parenttype = 'Holiday List' order by parent, holiday_date""",
			as_dict=True,
		)
		weekly_off = defaultdict(set)
		public = defaultdict(list)
		for r in rows:
			if r.weekly_off:
				weekly_off[r.parent].add(_dow(_d(r.holiday_date)))
			else:
				public[r.parent].append(r)
		self.weekly_off = weekly_off

		# public holidays: every list of the company, its default list first
		hol = {}
		for name in sorted(public, key=lambda n: (n != defaults.get(list_co.get(n)), n)):
			c = list_co.get(name)
			if not c:
				continue
			for r in public[name]:
				hol.setdefault((c, _d(r.holiday_date)), {"c": c, "d": _d(r.holiday_date), "name": r.description or ""})
		self.holidays = self.ordered("holidays", list(hol.values()), lambda h: (h["c"], h["d"]),
									 lambda h: (CO_ORDER.index(h["c"]) if h["c"] in CO_ORDER else 9, h["d"]))
		if ((self.extra.get("meta") or {}).get("holidays") or {}).get("byDate"):
			self.holidays.sort(key=lambda h: h["d"])  # the screens sort them by date once one is added (stable)

		# time slots: the demo's (as the screens last saved them, and the ones they added), plus one for each
		# shift type whose times match none of them
		ex_slots = self.extra.get("slots") or {}
		slots = [{**x, **ex_slots.get(x["id"], {})} for x in self.S["slots"]]
		known = {x["id"] for x in slots}
		slots += [dict(ex_slots[k], id=k) for k in sorted(ex_slots, key=lambda k: (len(k), k)) if k not in known]
		shifts = []
		self.shift_id = {}
		by_name = {(x["c"], x["name"]): x for _i, x in self.snap["shifts"].values() if x.get("c") and x.get("name")}
		for r in shift_types:
			base, sep, abbr = r.name.rpartition(" - ")
			c = abbr if sep and abbr in self.ids else list_co.get(r.holiday_list)
			if not c:
				continue
			name = base if sep and abbr == c else r.name
			s = by_name.get((c, name), {})
			times = (_hm(r.start_time), _hm(r.end_time), int(r.late_entry_grace_period or 0))
			slot = next((x for x in slots if x["id"] == s.get("slot") and (x["start"], x["end"], x["grace"]) == times), None) or next(
				(x for x in slots if (x["start"], x["end"], x["grace"]) == times), None
			)
			if not slot:
				slot = {"id": f"TS-{len(slots) + 1:02d}", "name": name, "start": times[0], "end": times[1], "breakMin": 60, "grace": times[2]}
				slots.append(slot)
			off = weekly_off.get(r.holiday_list)
			days = [i for i in range(7) if i not in off] if off else list(s.get("days") or DEFAULT_WEEK.get(c, [1, 2, 3, 4, 5]))
			shifts.append({"id": s.get("id"), "c": c, "name": name, "slot": slot["id"], "days": days, "_st": r.name})
		used = {x["id"] for x in shifts if x["id"]}
		for x in shifts:
			if not x["id"]:
				n = 1
				while f"SH-{x['c']}-{n:02d}" in used:
					n += 1
				x["id"] = f"SH-{x['c']}-{n:02d}"
				used.add(x["id"])
			self.shift_id[x.pop("_st")] = x["id"]
		self.shifts = self.ordered("shifts", shifts, lambda x: x["id"], lambda x: x["id"])
		self.slots = slots

	def load_payroll(self):
		"""Salary slips with their component rows, additional salaries and salary structure assignments."""
		self.slips = frappe.get_all(
			"Salary Slip", {"docstatus": ["<", 2]},
			["name", "employee", "employee_name", "department", "payroll_entry", "start_date", "end_date", "posting_date", "net_pay", "docstatus"],
		)
		slip = {s.name: s for s in self.slips}
		self.details = defaultdict(list)
		for r in frappe.db.sql(
			"""select sd.parent, sd.parentfield, sd.salary_component, sd.amount, sd.additional_salary
			from `tabSalary Detail` sd join `tabSalary Slip` ss on ss.name = sd.parent
			where sd.parenttype = 'Salary Slip' and ss.docstatus < 2 order by sd.parent, sd.parentfield, sd.idx""",
			as_dict=True,
		):
			self.details[r.parent].append(r)
		# additional salary -> the payrun that paid it (submitted slips of a payroll entry)
		self.paid_in = {}
		for name, rows in self.details.items():
			ss = slip[name]
			if ss.docstatus == 1 and ss.payroll_entry:
				for r in rows:
					if r.additional_salary:
						self.paid_in[r.additional_salary] = ss.payroll_entry
		self.adds = frappe.get_all(
			"Additional Salary", {"docstatus": 1},
			["name", "employee", "company", "salary_component", "type", "amount", "payroll_date", "ref_doctype", "ref_docname", "owner", "creation"],
			order_by="creation, name",
		)
		self.add_by_name = {r.name: r for r in self.adds}
		self.comp_type = {r.name: r.type for r in frappe.get_all("Salary Component", fields=["name", "type"])}
		self.comp_acc = _component_accounts()

	# -----------------------------------------------------------------------------------------
	# masters

	def employees(self):
		rows = frappe.get_all(
			"Employee",
			fields=[
				"name", "employee_name", "company", "gender", "date_of_joining", "relieving_date", "status", "department",
				"designation", "payroll_cost_center", "default_shift", "company_email", "personal_email", "cell_number",
				"bank_ac_no", "iban", "valid_upto", "ltf_nationality", "ltf_national_id", "ltf_id_expiry", "ltf_payroll_group",
			],
			order_by="name",
		)
		pay = self.fixed_pay()
		sps = frappe.get_all("Sales Person", fields=["name", "employee", "is_group"])
		sp_of_emp = {r.employee: r.name for r in sps if r.employee}
		sp_of_name = {r.name: r.name for r in sps if not r.is_group}
		out = []
		for r in rows:
			c = common.co(r.company)
			if not c:
				continue
			s = self.s("employees", r.name)
			shift = self.shift_id.get(r.default_shift) or s.get("shift") or next((x["id"] for x in self.shifts if x["c"] == c), None)
			group = (r.ltf_payroll_group or "").split(" · ", 1)[0].strip() or s.get("group") or f"PG-{c}-OFF"
			basic, housing, transport, other = pay(r.name, s)
			sp = sp_of_emp.get(r.name) or sp_of_name.get(r.employee_name)
			e = {
				"id": r.name, "c": c, "name": r.employee_name, "nationality": r.ltf_nationality or s.get("nationality") or "",
				"gender": {"Male": "M", "Female": "F"}.get(r.gender) or s.get("gender") or "M",
				"dept": self.dept.get(r.department) or s.get("dept") or "", "designation": r.designation or "",
				"joined": _d(r.date_of_joining),
			}
			_put(e, "left", _d(r.relieving_date))
			e.update({
				"group": group, "shift": shift, "cc": common.cc(r.payroll_cost_center) or s.get("cc"),
				"basic": basic, "housing": housing, "transport": transport, "other": other,
			})
			_put(e, "pieceRate", s.get("pieceRate"))  # not kept in ERPNext
			_put(e, "sp", common.sp(sp) if sp else None)
			e.update({
				"email": r.company_email or r.personal_email or s.get("email") or "", "phone": r.cell_number or "",
				"iban": r.bank_ac_no or r.iban or "", "idNo": r.ltf_national_id or "", "idExpiry": _d(r.ltf_id_expiry) or "",
				"passportExpiry": _d(r.valid_upto) or "", "active": r.status == "Active",
			})
			out.append(e)
		return self.ordered("employees", out, lambda e: e["id"], lambda e: (CO_ORDER.index(e["c"]) if e["c"] in CO_ORDER else 9, e["id"]))

	def fixed_pay(self):
		"""(employee, snapshot record) -> basic, housing, transport, other. Basic is the salary structure
		assignment's base; the allowances (its variable) are split as in the demo or the latest salary slip."""
		ssa = {}
		today = self.today
		for r in frappe.get_all("Salary Structure Assignment", {"docstatus": 1}, ["employee", "from_date", "base", "variable"],
								order_by="from_date, creation"):
			if r.employee not in ssa or _d(r.from_date) <= today:
				ssa[r.employee] = r
		last = {}
		slip = {s.name: s for s in self.slips if s.docstatus == 1}
		for name, rows in self.details.items():
			ss = slip.get(name)
			if not ss:
				continue
			if ss.employee in last and last[ss.employee][0] >= _d(ss.start_date):
				continue
			split = {"basic": 0.0, "housing": 0.0, "transport": 0.0, "other": 0.0}
			for r in rows:
				if r.salary_component in FIXED and r.parentfield == "earnings":
					split[FIXED[r.salary_component]] += flt(r.amount)
			last[ss.employee] = (_d(ss.start_date), split)

		def pay(emp, s):
			a = ssa.get(emp)
			if not a:
				return tuple(s.get(k, 0) for k in ("basic", "housing", "transport", "other"))
			basic, variable = _num(r2(a.base)), r2(a.variable)
			if s and all(k in s for k in ("housing", "transport", "other")) and r2(s["housing"] + s["transport"] + s["other"]) == variable:
				return basic, s["housing"], s["transport"], s["other"]
			sl = last.get(emp, (None, None))[1]
			if sl and r2(sl["housing"] + sl["transport"] + sl["other"]) == variable:
				return basic, _num(r2(sl["housing"])), _num(r2(sl["transport"])), _num(r2(sl["other"]))
			return basic, _num(variable), 0, 0

		return pay

	def groups(self, employees, overtime, production):
		"""The payroll group options of the Employee form. ERPNext keeps only the id and name: a new group
		pays overtime or production wages when its employees have them."""
		options = frappe.db.get_value("Property Setter", {"doc_type": "Employee", "field_name": "ltf_payroll_group", "property": "options"}, "value")
		if not options:
			options = frappe.db.get_value("Custom Field", {"dt": "Employee", "fieldname": "ltf_payroll_group"}, "options") or ""
		found = {}
		for opt in [o.strip() for o in options.split("\n") if o.strip()]:
			gid, _sep, gname = opt.partition(" · ")
			found[gid.strip()] = gname.strip()
		emp_co = {}
		for e in employees:
			found.setdefault(e["group"], "")
			emp_co.setdefault(e["group"], e["c"])
		group_of = {e["id"]: e["group"] for e in employees}
		with_ot = {group_of.get(x["emp"]) for x in overtime}
		with_prod = {group_of.get(x["emp"]) for x in production}
		out = []
		for i, (gid, gname) in enumerate(found.items()):
			s = self.s("groups", gid)
			parts = gid.split("-")
			c = parts[1] if len(parts) > 2 and parts[1] in self.ids else emp_co.get(gid) or s.get("c")
			if not c:
				continue
			out.append({
				"id": gid, "c": c, "name": gname or s.get("name") or gid, "description": s.get("description", ""),
				"overtime": s.get("overtime", gid in with_ot), "production": s.get("production", gid in with_prod),
			})
			self.created[gid] = (CO_ORDER.index(c) if c in CO_ORDER else 9, i)
		return self.ordered("groups", out, lambda g: g["id"])

	# -----------------------------------------------------------------------------------------
	# leave and attendance

	def allowance(self):
		"""Leave allocated where it is not the demo's default allowance, and every allowance the screens set
		(LTF Store: the engine keeps those even at the policy's number; unpaid leave is not allocated in ERPNext)."""
		alloc = defaultdict(float)
		years = set()
		for r in frappe.get_all("Leave Allocation", {"docstatus": 1},
								["employee", "leave_type", "from_date", "new_leaves_allocated", "total_leaves_allocated"]):
			y = _d(r.from_date)[:4]
			alloc[(r.employee, y, _leave_kind(r.leave_type))] += flt(r.total_leaves_allocated or r.new_leaves_allocated)
			years.add((r.employee, y))
		lts = frappe.get_all("Leave Type", fields=["name", "is_lwp"])
		kinds = [_leave_kind(r.name) for r in lts]
		unpaid = {_leave_kind(r.name) for r in lts if r.is_lwp}
		out = {}
		for emp, y in sorted(years):
			e = self.emp.get(emp)
			if not e:
				continue
			for kind in kinds:
				v = r2(alloc.get((emp, y, kind), 0))
				if v != default_allowance(e["c"], kind, e["joined"], y):
					out[f"{emp}|{y}|{kind}"] = _num(v)
		for key, x in (self.extra.get("allowance") or {}).items():
			emp, y, kind = key.split("|")
			if emp in self.emp:
				out[key] = _num(r2(flt(x.get("days")) if kind in unpaid else alloc.get((emp, y, kind), 0)))
		return out

	def leaves(self):
		rows = frappe.get_all(
			"Leave Application",
			fields=["name", "employee", "leave_type", "company", "from_date", "to_date", "total_leave_days", "description",
					"posting_date", "status", "docstatus", "leave_approver", "owner", "creation"],
		)
		out = []
		for r in rows:
			c = common.co(r.company)
			if not c or r.employee not in self.emp:
				continue
			s = self.s("leaves", r.name)
			if r.docstatus == 2 or r.status == "Cancelled":
				status = "Cancelled"
			elif r.status == "Rejected":
				status = "Rejected"
			elif r.docstatus == 1 and r.status == "Approved":
				status = "Approved"
			else:  # an open application; "returned for revision" is the screens' own state (kept in LTF Store)
				status = "Returned" if s.get("status") == "Returned" else "Pending"
			lv = {
				"no": r.name, "emp": r.employee, "c": c, "type": _leave_kind(r.leave_type), "from": _d(r.from_date), "to": _d(r.to_date),
				"days": _num(r2(r.total_leave_days)), "reason": r.description or s.get("reason") or "", "status": status,
				"applied": _d(r.posting_date), "by": self.by(r.owner, s),
			}
			_put(lv, "approval", s.get("approval"))
			# who decided: the approver of a decided application; the screens keep it (LTF Store) also on
			# requests resubmitted or cancelled after a decision
			decided = status in ("Approved", "Rejected", "Returned")
			# (the name the screens recorded first: a decision by someone without an approver login, e.g. Administrator,
			# leaves ERPNext's default approver on the application)
			_put(lv, "decidedBy", s.get("decidedBy") or (common.user(r.leave_approver) if decided and r.leave_approver else None))
			out.append(lv)
			self.created[r.name] = str(r.creation)
		return self.ordered("leaves", out, lambda x: x["no"])

	def calendar(self, hr):
		self.hol = {(h["c"], h["d"]) for h in hr["holidays"]}
		self.shift = {x["id"]: x for x in hr["shifts"]}
		self.slot = {x["id"]: x for x in hr["slots"]}
		self.on_leave = defaultdict(list)
		for lv in hr["leaves"]:
			if lv["status"] == "Approved":
				self.on_leave[lv["emp"]].append((lv["from"], lv["to"], lv["type"]))

	def shift_of(self, e):
		return self.shift.get(e["shift"]) or next(x for x in self.shift.values() if x["c"] == e["c"])

	def simulate(self, e, ds):
		"""The engine's day without a manual mark (dayAttendance): holiday, rest day, leave, or the simulated punch."""
		if ds < e["joined"] or (e.get("left") and ds > e["left"]):
			return None
		sh = self.shift_of(e)
		sl = self.slot.get(sh["slot"]) or next(iter(self.slot.values()))
		if (e["c"], ds) in self.hol:
			return {"status": "Holiday"}
		if _dow(ds) not in sh["days"]:
			return {"status": "Weekend"}
		if any(a <= ds <= b for a, b, _t in self.on_leave.get(e["id"], ())):
			return {"status": "On Leave"}
		if ds > self.today:
			return {"status": "Scheduled"}
		r, r2_, r3 = js_hash(f"{e['id']}|{ds}"), js_hash(f"{ds}|{e['id']}"), js_hash(f"{e['id']}{ds}x")
		if r < 0.008 and e["group"].endswith("OPS"):
			return {"status": "Absent"}
		start, end = _min(sl["start"]), _min(sl["end"])
		late = r < 0.09
		in_m = start + sl["grace"] + 1 + int(r2_ * 40) if late else start - 15 + int(r2_ * (15 + sl["grace"]))
		return {"status": "Late" if late else "Present", "in": _time(in_m), "out": None if ds == self.today else _time(end + int(r3 * 35))}

	def attendance_marks(self):
		"""Attendance that is not what the engine simulates becomes a manual mark: anything a person
		marked, or a record whose status or punches differ from the simulated day. Attendance made by
		leave applications is the engine's own leave. A mark ERPNext has no attendance status for (Holiday,
		Weekend) is kept whole in LTF Store."""
		ex_att = self.extra.get("att") or {}
		snap_att = dict(self.S["att"])
		for k, v in ex_att.items():
			snap_att[k] = {**snap_att.get(k, {}), **v}
		self.att_rows = frappe.get_all(
			"Attendance", {"docstatus": 1},
			["name", "employee", "attendance_date", "status", "late_entry", "leave_type", "leave_application", "in_time", "out_time",
			 "owner", "creation", "modified"],
			order_by="attendance_date, employee",
		)
		marks = {}
		for r in self.att_rows:
			e = self.emp.get(r.employee)
			if not e or r.leave_application:
				continue
			ds = _d(r.attendance_date)
			status = {"Present": "Late" if r.late_entry else "Present", "Work From Home": "Present"}.get(r.status, r.status)
			timed = status in ("Present", "Late", "Half Day")
			tin, tout = (_hm(r.in_time), _hm(r.out_time)) if timed else (None, None)
			key = f"{e['id']}|{ds}"
			manual = r.owner not in SYSTEM_USERS or key in ex_att
			sim = self.simulate(e, ds)
			same = bool(sim) and sim["status"] == status and (
				not timed or (sim.get("in") == tin and (sim.get("out") == tout or (tout is None and _d(r.creation) == ds)))
			)
			if not manual and same:
				continue
			s = snap_att.get(key, {})
			m = {"emp": e["id"], "d": ds, "status": status}
			_put(m, "in", tin)
			_put(m, "out", tout)
			_put(m, "note", s.get("note"))
			m["by"] = self.by(r.owner, s)
			m["at"] = s.get("at") or _d(r.modified)
			marks[key] = m
		for key, x in ex_att.items():
			if key not in marks and x.get("status") in ("Holiday", "Weekend") and x.get("emp") in self.emp:
				m = {"emp": x["emp"], "d": x["d"], "status": x["status"]}
				_put(m, "note", x.get("note"))
				m["by"] = x.get("by") or "System"
				m["at"] = x.get("at") or x["d"]
				marks[key] = m
		return marks

	# -----------------------------------------------------------------------------------------
	# payroll inputs

	def bucket(self, comp, kind=None):
		"""Salary component -> the engine's input list (or slip field)."""
		if comp in FIXED:
			return FIXED[comp]
		special = {OVERTIME: "ot", PRODUCTION: "prod", REIMBURSEMENT: "claims", RECOVERY: "loan", LOSS_OF_PAY: "lop",
				   SOCIAL_INSURANCE: "si", EMPLOYER_SI: "employerSi", GRATUITY: "gratuity"}
		if comp in special:
			return special[comp]
		if comp in ADDITION_KIND:
			return "add"
		if comp in DEDUCTION_REASON:
			return "ded"
		kind = kind or self.comp_type.get(comp)
		return {"Earning": "add", "earnings": "add", "Deduction": "ded", "deductions": "ded"}.get(kind)

	def overtime_kind(self, e, d, amount):
		"""ERPNext keeps an overtime's amount only. The engine's amount is hours x hourly rate x the overtime
		rate, so take the type whose rate gives whole quarter hours, rest-day overtime first on a rest day or
		holiday. Returns (kind, rate, hours)."""
		rates = D.hr_masters()["OT_RATES"]
		sim = self.simulate(e, d)
		prefer = "Rest day / holiday" if sim and sim["status"] in ("Holiday", "Weekend") and "Rest day / holiday" in rates else "Normal"
		kinds = [prefer] + [k for k in rates if k != prefer]
		hourly = r2(e["basic"] / 30 / 8)
		if not hourly:
			return prefer, rates[prefer], 0
		for k in kinds:
			h = round(flt(amount) / (hourly * rates[k]) * 4) / 4
			if h > 0 and abs(r2(h * hourly * rates[k]) - flt(amount)) < 0.005:
				return k, rates[k], _num(h)
		return prefer, rates[prefer], _num(r2(flt(amount) / (hourly * rates[prefer])))

	def piece_rates(self):
		"""Employee -> piece rate: the demo's, or the largest rate that divides all their production wages."""
		from math import gcd

		cents = defaultdict(int)
		for r in self.adds:
			if self.bucket(r.salary_component, r.type) == "prod":
				cents[r.employee] = gcd(cents[r.employee], int(round(flt(r.amount) * 100)))
		return lambda e: e.get("pieceRate") or (_num(r2(cents[e["id"]] / 100)) if cents.get(e["id"]) else None)

	def inputs(self):
		ot, prod, adds, deds = [], [], [], []
		piece_rate = self.piece_rates()
		for r in self.adds:
			e = self.emp.get(r.employee)
			c = common.co(r.company)
			if not e or not c:
				continue
			b = self.bucket(r.salary_component, r.type)
			pd = _d(r.payroll_date)
			amount = _num(r2(r.amount))
			payrun = self.paid_in.get(r.name)
			self.created[r.name] = str(r.creation)
			if b == "ot":
				s = self.s("overtime", r.name)
				if s and "hours" in s:
					hours, kind, rate, reason = s["hours"], s["kind"], s["rate"], s.get("reason", "")
				else:
					kind, rate, hours = self.overtime_kind(e, pd, amount)
					reason = ""
				x = {"no": r.name, "emp": e["id"], "c": c, "d": pd, "hours": hours, "kind": kind, "rate": rate, "amount": amount,
					 "reason": reason, "by": self.by(r.owner, s)}
				_put(x, "payrun", payrun)
				ot.append(x)
			elif b == "prod":
				s = self.s("production", r.name)
				if s and "task" in s:
					task, units, rate = s["task"], s["units"], s["rate"]
				else:  # ERPNext keeps the amount only: units at the employee's piece rate
					rate = piece_rate(e) or amount
					units = flt(amount) / rate if rate else 1
					units, rate = (_num(units), rate) if units == int(units) else (1, amount)
					task = "Production wages"
				x = {"no": r.name, "emp": e["id"], "c": c, "d": pd, "task": task, "units": units, "rate": rate, "amount": amount}
				_put(x, "ref", s.get("ref"))
				x["by"] = self.by(r.owner, s)
				_put(x, "payrun", payrun)
				prod.append(x)
			elif b == "add":
				s = self.s("additions", r.name)
				x = {"no": r.name, "emp": e["id"], "c": c, "ym": pd[:7], "kind": ADDITION_KIND.get(r.salary_component, r.salary_component),
					 "amount": amount, "note": s.get("note", ""), "by": self.by(r.owner, s)}
				_put(x, "payrun", payrun)
				adds.append(x)
			elif b == "ded":
				s = self.s("deductions", r.name)
				# the reason is free text and the date can lie outside the payroll month: the screens keep both
				x = {"no": r.name, "emp": e["id"], "c": c, "ym": pd[:7], "d": s.get("d") or pd,
					 "reason": s.get("reason") or DEDUCTION_REASON.get(r.salary_component, r.salary_component),
					 "account": self.comp_acc.get(r.salary_component) or s.get("account"), "amount": amount, "by": self.by(r.owner, s)}
				_put(x, "payrun", payrun)
				deds.append(x)
		self.order = {}
		res = []
		for coll, recs in (("overtime", ot), ("production", prod), ("additions", adds), ("deductions", deds)):
			recs = self.ordered(coll, recs, lambda x: x["no"])
			self.order.update({x["no"]: i for i, x in enumerate(recs)})
			res.append(recs)
		return res

	def claims(self):
		rows = frappe.get_all(
			"Expense Claim",
			fields=["name", "employee", "company", "posting_date", "approval_status", "status", "docstatus", "remark",
					"total_claimed_amount", "total_sanctioned_amount", "total_taxes_and_charges", "owner", "creation"],
		)
		first = {}
		for r in frappe.get_all("Expense Claim Detail", fields=["parent", "expense_date", "expense_type", "description", "default_account"],
								order_by="parent, idx"):
			first.setdefault(r.parent, r)
		paid_runs = self.paid_runs()
		out = []
		for r in rows:
			c = common.co(r.company)
			if not c or r.employee not in self.emp:
				continue
			s = self.s("claims", r.name)
			line = first.get(r.name) or frappe._dict()
			payrun = self.paid_in.get(f"REIMB-{r.name}")
			net = r2(r.total_sanctioned_amount if r.docstatus == 1 else (r.total_claimed_amount or r.total_sanctioned_amount))
			vat = r2(r.total_taxes_and_charges)
			if r.docstatus == 2:
				status = "Cancelled"
			elif r.approval_status == "Rejected":
				status = "Rejected"
			elif r.docstatus == 0:  # "returned for revision" is the screens' own state (kept in LTF Store)
				status = "Returned" if s.get("status") == "Returned" else "Pending"
			else:
				status = "Paid" if r.status == "Paid" or (payrun and payrun in paid_runs) else "Approved"
			x = {
				"no": r.name, "emp": r.employee, "c": c, "d": _d(line.expense_date or r.posting_date), "category": line.expense_type,
				"account": common.acct(line.default_account) if line.default_account else s.get("account"),
				"net": _num(net), "vat": _num(vat), "total": _num(r2(net + vat)), "desc": r.remark or line.description or "",
				"status": status, "by": self.by(r.owner, s),
			}
			_put(x, "approval", s.get("approval"))
			if r.docstatus == 1:
				x["posted"] = _d(r.posting_date)
			_put(x, "payrun", payrun)
			out.append(x)
			self.created[r.name] = str(r.creation)
		out = self.ordered("claims", out, lambda x: x["no"])
		self.order.update({x["no"]: i for i, x in enumerate(out)})
		return out

	def paid_runs(self):
		if not hasattr(self, "_paid_runs"):
			self.load_payment_journals()
		return self._paid_runs

	def load_payment_journals(self):
		"""Payroll entry -> its salary bank entry (WPS) and its social insurance payment."""
		rows = frappe.db.sql(
			"""select je.name, je.posting_date, je.owner, je.voucher_type, je.user_remark,
				jea.account, jea.debit, jea.credit, jea.reference_type, jea.reference_name
			from `tabJournal Entry` je join `tabJournal Entry Account` jea on jea.parent = je.name
			where je.docstatus = 1 and je.voucher_type = 'Bank Entry'
			and (je.name in (select parent from `tabJournal Entry Account` where reference_type = 'Payroll Entry')
				or je.user_remark like '%%(payroll %%)%%')
			order by je.posting_date, je.name, jea.idx""",
			as_dict=True,
		)
		je = defaultdict(list)
		for r in rows:
			je[r.name].append(r)
		paid, social = {}, {}
		for name, lines in je.items():
			h = lines[0]
			bank = next((x.account for x in lines if flt(x.credit) > 0), None)
			rec = {"d": _d(h.posting_date), "by": common.user(h.owner), "account": common.acct(bank), "vn": name}
			runs = {x.reference_name for x in lines if x.reference_type == "Payroll Entry" and x.reference_name}
			for run in runs:
				paid.setdefault(run, rec)
			m = re.search(r"\(payroll (\S+?)\)", h.user_remark or "")
			if m and not runs:
				social.setdefault(m.group(1), rec)
		self._paid_runs, self._social = paid, social

	def loans(self):
		rows = frappe.get_all(
			"Employee Advance",
			fields=["name", "employee", "company", "posting_date", "purpose", "advance_amount", "status", "docstatus", "workflow_state", "owner",
					"creation"],
		)
		vouchers = {}
		for r in frappe.db.sql(
			"""select per.reference_name, pe.name, pe.posting_date, pe.paid_from, pe.owner
			from `tabPayment Entry Reference` per join `tabPayment Entry` pe on pe.name = per.parent
			where pe.docstatus = 1 and per.reference_doctype = 'Employee Advance' order by pe.posting_date, pe.name""",
			as_dict=True,
		):
			vouchers.setdefault(r.reference_name, {"no": r.name, "d": _d(r.posting_date), "account": common.acct(r.paid_from), "by": common.user(r.owner)})
		recovery = defaultdict(list)
		for r in self.adds:
			if r.ref_doctype == "Employee Advance" and r.ref_docname:
				m = re.search(r"(\d{4}-\d{2})$", r.name)
				recovery[r.ref_docname].append((m.group(1) if m else _d(r.payroll_date)[:7], r))
		out = []
		for r in rows:
			c = common.co(r.company)
			if not c or r.employee not in self.emp:
				continue
			s = self.s("loans", r.name)
			amount = _num(r2(r.advance_amount))
			m = re.match(r"^(Cash Advance|Loan): (.*) \((\d+) instalments? from (\d{4}-\d{2})\)$", r.purpose or "", re.S)
			if m:
				kind, reason, n, start = m.group(1), m.group(2), int(m.group(3)), m.group(4)
			else:
				rec = sorted(recovery.get(r.name, []), key=lambda x: x[0])
				kind, reason = s.get("kind", "Cash Advance"), r.purpose or s.get("reason") or ""
				n, start = len(rec) or s.get("instalments", 1), (rec[0][0] if rec else s.get("startYm") or _d(r.posting_date)[:7])
			if recovery.get(r.name):
				schedule = []
				for ym, a in sorted(recovery[r.name], key=lambda x: x[0]):
					sc = {"ym": ym, "amount": _num(r2(a.amount))}
					_put(sc, "payrun", self.paid_in.get(a.name))
					schedule.append(sc)
			else:  # not paid out yet: the engine's even instalments
				each = r2(flt(amount) / n) if n else 0
				y, mo = int(start[:4]), int(start[5:7])
				schedule = []
				for i in range(n):
					yy, mm = y + (mo - 1 + i) // 12, (mo - 1 + i) % 12 + 1
					schedule.append({"ym": f"{yy}-{mm:02d}", "amount": _num(r2(flt(amount) - each * (n - 1)) if i == n - 1 else each)})
			voucher = vouchers.get(r.name)
			if r.docstatus == 2:
				status = "Cancelled"
			elif r.docstatus == 0:
				status = {"Rejected": "Rejected", "Returned for Revision": "Returned"}.get(r.workflow_state, "Pending")
			elif not voucher and r.status in ("Unpaid", "Draft"):
				status = "Approved"
			elif r.status in ("Returned", "Claimed") or (schedule and all(x.get("payrun") for x in schedule)):
				status = "Closed"
			else:
				status = "Disbursed"
			x = {
				"no": r.name, "emp": r.employee, "c": c, "kind": kind, "amount": amount, "instalments": n, "startYm": start, "reason": reason,
				"status": status, "applied": _d(r.posting_date), "by": self.by(r.owner, s), "schedule": schedule,
			}
			_put(x, "approval", s.get("approval"))
			if voucher:
				x["voucher"] = voucher
			out.append(x)
			self.created[r.name] = str(r.creation)
		out = self.ordered("loans", out, lambda x: x["no"])
		self.order.update({x["no"]: i for i, x in enumerate(out)})
		return out

	# -----------------------------------------------------------------------------------------
	# payruns

	def day_stats(self):
		"""(employee, yyyy-mm) -> days present, late, absent, half days and unpaid leave days, from Attendance."""
		lwp = set(frappe.get_all("Leave Type", {"is_lwp": 1}, pluck="name"))
		st = defaultdict(lambda: {"present": 0, "late": 0, "absent": 0, "half": 0, "unpaid": 0})
		for r in self.att_rows:
			x = st[(r.employee, _d(r.attendance_date)[:7])]
			if r.status in ("Present", "Work From Home"):
				x["present"] += 1
				x["late"] += 1 if r.late_entry else 0
			elif r.status == "Half Day":
				x["half"] += 1
			elif r.status == "Absent":
				x["absent"] += 1
			elif r.status == "On Leave" and r.leave_type in lwp:
				x["unpaid"] += 1
		return st

	def scheduled(self, e, first, last):
		"""Working days still ahead in the month (the engine counts them as worked in a draft payrun)."""
		n = 0
		d = max(getdate(first), getdate(self.today) + timedelta(days=1))
		while d <= getdate(last):
			sim = self.simulate(e, str(d))
			n += 1 if sim and sim["status"] == "Scheduled" else 0
			d += timedelta(days=1)
		return n

	def payruns(self, hr):
		if not hasattr(self, "_paid_runs"):
			self.load_payment_journals()
		stats = self.day_stats()
		ot_hours = {x["no"]: x["hours"] for x in hr["overtime"]}
		order = self.order
		emp_pos = {e["id"]: i for i, e in enumerate(hr["employees"])}
		by_pe = defaultdict(list)
		for ss in self.slips:
			if ss.payroll_entry:
				by_pe[ss.payroll_entry].append(ss)
		pe_emps = defaultdict(list)
		for r in frappe.get_all("Payroll Employee Detail", fields=["parent", "employee", "employee_name", "department"], order_by="parent, idx"):
			pe_emps[r.parent].append(r)
		out = []
		for r in frappe.get_all("Payroll Entry", fields=["name", "company", "posting_date", "start_date", "end_date", "docstatus", "owner", "creation"]):
			c = common.co(r.company)
			if not c:
				continue
			s = self.s("payruns", r.name)
			snap_slips = {x["emp"]: x for x in s.get("slips", [])}
			frozen = s.get("days") or {}
			first, last = _d(r.start_date), _d(r.end_date)
			ym = first[:7]
			dim = get_last_day(getdate(first)).day
			slips = []
			sss = sorted(by_pe.get(r.name, []), key=lambda x: (emp_pos.get(x.employee, NEW), x.employee))
			for ss in sss:
				e = self.emp.get(ss.employee) or {}
				sl = self.slip(ss, self.details.get(ss.name, []), e, snap_slips.get(ss.employee, {}), stats, ym, dim, first, last, ot_hours, order)
				# the day counts of the slip's calculation (the screens' record of it, or the demo's for its posted
				# slips): later attendance or calendar changes do not move them
				fz = frozen.get(ss.employee)
				ps = snap_slips.get(ss.employee) or {}
				if fz:
					sl["worked"], sl["lopDays"], sl["late"] = fz
				elif ss.docstatus == 1 and "worked" in ps:
					sl["worked"], sl["lopDays"], sl["late"] = ps["worked"], ps["lopDays"], ps["late"]
				slips.append(sl)
			if not sss:  # a draft payroll entry has no salary slips yet: its employees at their fixed pay
				for pr in sorted(pe_emps.get(r.name, []), key=lambda x: (emp_pos.get(x.employee, NEW), x.employee)):
					e = self.emp.get(pr.employee)
					if e:
						slips.append(self.draft_slip(e, pr, stats, ym, dim, first, last))
			if r.docstatus == 2:
				status = "Cancelled"
				if s.get("slips"):  # ERPNext deletes the draft slips of a cancelled payroll entry: the screens kept them
					slips = copy.deepcopy(s["slips"])
			elif r.docstatus == 0 or not any(x.docstatus == 1 for x in sss):
				status = "Draft"
			else:
				status = "Paid" if r.name in self._paid_runs else "Submitted"
			by = self.by(r.owner, s)
			run = {
				"no": r.name, "c": c, "ym": ym, "group": s.get("group", ""), "d": _d(r.posting_date), "status": status, "slips": slips,
				"by": by, "created": s.get("created") or _d(r.creation),
			}
			if status in ("Submitted", "Paid"):
				run["submitted"] = {"d": _d(r.posting_date), "by": (s.get("submitted") or {}).get("by") or by}
			if status == "Paid":
				run["paid"] = self._paid_runs[r.name]
			if r.name in self._social and status in ("Submitted", "Paid"):
				run["social"] = self._social[r.name]
			out.append(run)
			self.created[r.name] = str(r.creation)
		# the demo's runs keep their place; new ones follow in the order they were made (the engine appends them)
		return self.ordered("payruns", out, lambda x: x["no"])

	def days(self, e, stats, ym, first, last):
		x = stats.get((e.get("id"), ym)) or {"present": 0, "late": 0, "absent": 0, "half": 0, "unpaid": 0}
		sched = self.scheduled(e, first, last) if e and last > self.today else 0
		return _num(r2(x["present"] + x["half"] * 0.5 + sched)), _num(r2(x["absent"] + x["half"] * 0.5 + x["unpaid"])), x["late"]

	def slip(self, ss, rows, e, s, stats, ym, dim, first, last, ot_hours, order):
		amt = defaultdict(float)
		refs = {"ot": [], "prod": [], "add": [], "ded": [], "claims": [], "loans": []}
		for d in rows:
			b = self.bucket(d.salary_component, d.parentfield)
			if not b or (d.parentfield == "employer_contributions" and b not in ("employerSi", "gratuity")):
				continue
			amt[b] += flt(d.amount)
			name = d.additional_salary
			if not name:
				continue
			if b in ("ot", "prod", "add", "ded"):
				refs[b].append(name)
			elif b == "claims":
				refs["claims"].append(name[6:] if name.startswith("REIMB-") else name)
			elif b == "loan":
				a = self.add_by_name.get(name)
				m = re.search(r"(\d{4}-\d{2})$", name)
				refs["loans"].append({"no": a.ref_docname if a else name, "ym": m.group(1) if m else ym, "amount": _num(r2(d.amount))})
		for k in ("ot", "prod", "add", "ded", "claims"):
			refs[k].sort(key=lambda n: (order.get(n, NEW), n))
		refs["loans"].sort(key=lambda x: (order.get(x["no"], NEW), x["ym"]))
		v = {k: r2(amt[k]) for k in ("basic", "housing", "transport", "other", "lop", "ot", "prod", "add", "si", "loan", "ded", "claims", "employerSi", "gratuity")}
		worked, lop_days, late = self.days(e, stats, ym, first, last)
		gross = r2(v["basic"] + v["housing"] + v["transport"] + v["other"] - v["lop"] + v["ot"] + v["prod"] + v["add"])
		n = _num
		return {
			"emp": ss.employee, "name": ss.employee_name, "dept": self.dept.get(ss.department) or s.get("dept") or e.get("dept", ""),
			"cc": s.get("cc") or e.get("cc"), "days": dim, "worked": worked, "lopDays": lop_days, "late": late,
			"basic": n(v["basic"]), "housing": n(v["housing"]), "transport": n(v["transport"]), "other": n(v["other"]), "lop": n(v["lop"]),
			"otHours": n(r2(sum(flt(ot_hours.get(x, 0)) for x in refs["ot"]))), "ot": n(v["ot"]), "prod": n(v["prod"]), "add": n(v["add"]),
			"gross": n(gross), "si": n(v["si"]), "loan": n(v["loan"]), "ded": n(v["ded"]), "claims": n(v["claims"]), "net": n(r2(ss.net_pay)),
			"employerSi": n(v["employerSi"]), "gratuity": n(v["gratuity"]), "refs": refs,
		}

	def draft_slip(self, e, pr, stats, ym, dim, first, last):
		worked, lop_days, late = self.days(e, stats, ym, first, last)
		fixed = r2(e["basic"] + e["housing"] + e["transport"] + e["other"])
		return {
			"emp": e["id"], "name": pr.employee_name or e["name"], "dept": self.dept.get(pr.department) or e["dept"], "cc": e["cc"],
			"days": dim, "worked": worked, "lopDays": lop_days, "late": late, "basic": e["basic"], "housing": e["housing"],
			"transport": e["transport"], "other": e["other"], "lop": 0, "otHours": 0, "ot": 0, "prod": 0, "add": 0, "gross": _num(fixed),
			"si": 0, "loan": 0, "ded": 0, "claims": 0, "net": _num(fixed), "employerSi": 0, "gratuity": 0,
			"refs": {"ot": [], "prod": [], "add": [], "ded": [], "claims": [], "loans": []},
		}


# ---------------------------------------------------------------------------------------------
# check against the demo's snapshot


def _same(a, b):
	if isinstance(a, bool) or isinstance(b, bool):
		return a is b or a == b and type(a) is type(b)
	if isinstance(a, (int, float)) and isinstance(b, (int, float)):
		return abs(a - b) < 0.005
	if isinstance(a, dict) and isinstance(b, dict):
		return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
	if isinstance(a, list) and isinstance(b, list):
		return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
	return a == b


ABSENT = "<absent>"


def _diff(a, b, path, label, out):
	"""Field-by-field differences of two records; nested slips are matched by employee."""
	if isinstance(a, dict) and isinstance(b, dict):
		for k in list(a) + [k for k in b if k not in a]:
			_diff(a.get(k, ABSENT), b.get(k, ABSENT), f"{path}.{k}" if path else k, label, out)
	elif path.endswith("slips") and isinstance(a, list) and isinstance(b, list):
		ia, ib = {x["emp"]: x for x in a}, {x["emp"]: x for x in b}
		for emp in list(ia) + [x for x in ib if x not in ia]:
			_diff(ia.get(emp, ABSENT), ib.get(emp, ABSENT), f"{path}[]", f"{label} {emp}", out)
	elif not _same(a, b):
		out.append((path, label, a, b))


def _short(v, n=90):
	s = repr(v)
	return s if len(s) <= n else s[:n] + "..."


def _compare(title, snap, ours, key):
	"""Prints the differences of one collection and returns how many there are."""
	if isinstance(snap, dict) and key is None:
		snap_i, ours_i = snap, ours
	elif isinstance(snap, list) and key:
		kf = (lambda x: x[key]) if isinstance(key, str) else (lambda x: tuple(x[f] for f in key))
		snap_i, ours_i = {kf(x): x for x in snap}, {kf(x): x for x in ours}
	else:
		same = _same(snap, ours)
		print(f"== {title}: {'same' if same else 'DIFFERENT'}")
		if not same:
			print(f"   snapshot {_short(snap, 300)}\n   export   {_short(ours, 300)}")
		return 0 if same else 1
	missing = [k for k in snap_i if k not in ours_i]
	extra = [k for k in ours_i if k not in snap_i]
	diffs = []
	for k in snap_i:
		if k in ours_i:
			_diff(snap_i[k], ours_i[k], "", str(k), diffs)
	order = "" if not isinstance(snap, list) else (
		", same order" if [k for k in snap_i if k in ours_i] == [k for k in ours_i if k in snap_i] else ", ORDER DIFFERS")
	print(f"== {title}: snapshot {len(snap_i)}, export {len(ours_i)}{order}")
	if missing:
		print(f"   missing ({len(missing)}): {', '.join(map(str, missing[:8]))}{' ...' if len(missing) > 8 else ''}")
	if extra:
		print(f"   extra ({len(extra)}): {', '.join(map(str, extra[:8]))}{' ...' if len(extra) > 8 else ''}")
	by_field = defaultdict(list)
	for path, label, a, b in diffs:
		by_field[path].append((label, a, b))
	for path, rows in sorted(by_field.items()):
		eg = "; ".join(f"{label}: {_short(a, 60)} -> {_short(b, 60)}" for label, a, b in rows[:3])
		print(f"   {path}: {len(rows)} differ, e.g. {eg}")
	return len(missing) + len(extra) + len(diffs)


HR_KEYS = {
	"employees": "id", "holidays": ("c", "d"), "shifts": "id", "slots": "id", "groups": "id", "leaves": "no", "overtime": "no",
	"claims": "no", "additions": "no", "deductions": "no", "production": "no", "loans": "no", "payruns": "no",
}
MASTER_KEYS = {
	"EMPLOYEES": "id", "HOLIDAYS": ("c", "d"), "SHIFTS": "id", "TIME_SLOTS": "id", "PAYROLL_GROUPS": "id",
	"CLAIM_CATEGORIES": "name", "DEDUCTION_REASONS": "name",
}


def compare_hr(fallback=1):
	"""export_hr() and hr_masters() against the demo's snapshot, record by record and field by field.
	fallback=0 exports without the snapshot's help, to see what ERPNext alone gives (records made in ERPNext):
	bench --site frontend execute lifetime_fitness.ltf_state.hr.compare_hr --kwargs "{'fallback': 0}"
	"""
	common.clear()
	D.state()
	started = time.time()
	hr = export_hr(bool(int(fallback)))
	mid = time.time()
	hm = hr_masters(hr)
	done = time.time()
	print(f"export_hr {mid - started:.2f}s, hr_masters {done - mid:.2f}s")
	total = 0
	snap = snapshot()
	for k in snap:
		total += _compare(f"hr.{k}", snap[k], hr.get(k), HR_KEYS.get(k))
	for k in hr:
		if k not in snap:
			print(f"== hr.{k}: not in the snapshot")
			total += 1
	print()
	masters = D.hr_masters()
	for k in sorted(set(masters) | set(hm)):
		if k not in hm or k not in masters:
			print(f"== {k}: {'missing' if k not in hm else 'extra'}")
			total += 1
			continue
		total += _compare(k, masters[k], hm[k], MASTER_KEYS.get(k))
	print(f"\ntotal differences: {total}")
