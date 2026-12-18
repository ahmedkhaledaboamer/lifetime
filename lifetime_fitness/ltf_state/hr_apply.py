"""The HR & payroll write path: what an action of the screens changed in state.hr, recorded in Frappe HR.

apply_hr(action, hr, gl, approvals) runs inside ltf_api.apply's transaction (it never commits). `hr` is the
browser's delta of state.hr (bridge.ts persist): {key: {changed: [...] | {k: v}, removed: [...]}}. Every
changed record is brought to the engine's state in ERPNext, so ltf_state.hr.export_hr() rebuilds what the
engine holds after the action:

  slots, shifts      Shift Type times and grace, its holiday list's weekly offs; names, breaks and ids in LTF Store
  groups             the Employee "Payroll Group" options (Property Setter); description and flags in LTF Store
  holidays           every holiday list of the company (setHoliday, read from the action: the delta's keys are
                     holiday names, which repeat)
  employees          Employee, Holiday List Assignment, Salary Structure Assignment (pay changes), leave
                     allocations; the allowance split and piece rate in LTF Store
  allowance          Leave Allocation of the year
  att                Attendance marked by a person (Holiday / Weekend marks, notes: LTF Store)
  leaves             Leave Application: open, approved / rejected (submitted), cancelled; "returned" in LTF Store
  overtime, production, additions, deductions
                     Additional Salary (the details ERPNext has no field for: LTF Store)
  claims             Expense Claim: draft, approved (submitted, with its REIMB-... Additional Salary), rejected,
                     cancelled, paid
  loans              Employee Advance (workflow states), its LNV-... payment entry, its recovery Additional Salaries
  payruns            Payroll Entry with the engine's salary slips (draft, recalculated, submitted with the accrual
                     journals), the SPAY-... salary bank entry, the SIP-... contribution payment, cancellation

The engine simulates the biometric punches; ERPNext keeps them as Attendance. Changes that move the simulated
days (a new employee, another shift, other shift days or times, a holiday in the past, a cleared mark) make
the Attendance again for the employees concerned, so attendance and payslip day counts stay the engine's.

The general ledger rows the engine posted (gl) are checked against what ERPNext posted for the same vouchers.
ERPNext refusing anything raises frappe.ValidationError with its message.
"""

import copy
from collections import defaultdict
from datetime import timedelta

import frappe
from frappe.utils import flt, get_last_day, getdate

from lifetime_fitness.ltf_state import common
from lifetime_fitness.ltf_state import hr as R
from lifetime_fitness.ltf_state.common import r2
from lifetime_fitness.setup import data as D
from lifetime_fitness.setup import hr as S

ORDER = ("slots", "shifts", "groups", "employees", "allowance", "att", "leaves",
		 "overtime", "production", "additions", "deductions", "claims", "loans", "payruns")
TIMED = ("Present", "Late", "Half Day")
ATT_STATUS = ("Present", "Late", "Absent", "Half Day", "On Leave")  # marks ERPNext Attendance can hold
HR_VOUCHERS = ("Payroll Entry", "Salary Payment", "Expense Claim", "Employee Loan")
WEEKDAY = S.WEEKDAY


def apply_hr(action: dict, hr: dict, gl: list, approvals: list | None) -> None:
	"""Records in Frappe HR what the action changed in state.hr. Raises frappe.ValidationError when ERPNext refuses."""
	if not hr and not (action or {}).get("type") == "setHoliday":
		return
	# the screens' roles decide who may do what (the engine checked them): the documents are made as the system
	# (as ltf_state.apply does) and stamped with the person who acted
	actor = frappe.session.user
	if actor != "Administrator":
		frappe.set_user("Administrator")
	run = _Apply(action or {}, hr or {}, gl or [], approvals)
	try:
		run.run()
	except frappe.ValidationError:
		raise
	except Exception as e:  # ERPNext refused in some other way (duplicate name, missing link...): a readable message
		frappe.log_error(title=f"LTF HR {run.type}", message=frappe.get_traceback())
		msg = str(e).strip() or type(e).__name__
		raise frappe.ValidationError(f"ERPNext could not record this {run.type or 'change'}: {msg}") from e
	finally:
		if frappe.session.user != actor:
			frappe.set_user(actor)


def first_of(ym):
	return f"{ym}-01"


def next_month(ym):
	y, m = int(ym[:4]), int(ym[5:7])
	return f"{y + m // 12}-{m % 12 + 1:02d}"


def _days(a, b):
	d, end = getdate(a), getdate(b)
	while d <= end:
		yield str(d)
		d += timedelta(days=1)


class _Apply:
	def __init__(self, action, hr, gl, approvals):
		self.action = action
		self.type = action.get("type") or ""
		self.p = action.get("p") or {}
		self.user = action.get("user") or ""
		self.hr = hr
		self.gl = gl
		self.approvals = approvals or []
		self.today = R.today()
		self.go_live = first_of(D.hr_masters().get("HR_GO_LIVE") or "2026-01")
		self.extras = copy.deepcopy(R.load_extras())
		self.extras_dirty = False
		self.resync_emps = {}  # employee -> (from, to): simulated attendance to make again
		self.resync_shifts = set()  # shift ids whose employees' attendance is made again
		self.resync_days = set()  # (company, date)
		self._cal = None
		self._emails = None

	# -----------------------------------------------------------------------------------------
	# driver

	def run(self):
		common.clear()
		frappe.flags.mute_emails = True
		for coll in ORDER:
			delta = self.hr.get(coll)
			if not delta:
				continue
			changed, removed = (delta.get("changed"), delta.get("removed") or []) if isinstance(delta, dict) and "changed" in delta else (delta, [])
			getattr(self, f"sync_{coll}")(changed or ({} if coll in ("att", "allowance") else []), removed)
			if coll == "att":  # the calendar and the marks are in: make the simulated days again before leave is approved
				self.resync()
		if self.type == "setHoliday":
			self.set_holiday(self.p)
		self.resync()
		self.save_extras()
		self.check_gl()

	# -----------------------------------------------------------------------------------------
	# small helpers

	def extra(self, coll, key, fields=None, drop=()):
		"""Sets (or with fields=None and no drop, removes) what LTF Store keeps for a record."""
		recs = self.extras.setdefault(coll, {})
		before = copy.deepcopy(recs.get(key))
		if fields is None and not drop:
			recs.pop(key, None)
		else:
			rec = dict(recs.get(key) or {})
			for k in drop:
				rec.pop(k, None)
			rec.update(fields or {})
			if rec:
				recs[key] = rec
			else:
				recs.pop(key, None)
		if recs.get(key) != before:
			self.extras_dirty = True

	def save_extras(self):
		if self.extras_dirty:
			from lifetime_fitness.ltf_settings.doctype.ltf_store.ltf_store import put

			put(R.EXTRA_KEY, {k: v for k, v in self.extras.items() if v})
			self.extras_dirty = False

	def email(self, name):
		"""A user's login from the display name the engine records (Mariam Khoury -> mariam.khoury@ltf.demo)."""
		if not name:
			return None
		if self._emails is None:
			self._emails = {}
			for r in frappe.get_all("User", filters={"enabled": 1}, fields=["name", "full_name"], order_by="creation"):
				if r.full_name and r.name not in ("Administrator", "Guest"):
					self._emails.setdefault(r.full_name, r.name)
		return self._emails.get(name)

	def stamp(self, doctype, name, user_name, coll=None):
		"""The record's owner is the person who acted in the screens (the export reads `by` from it). A name
		with no user behind it (an employee without a login, as in the demo's seeding) is kept in LTF Store
		and the document left to Administrator, so that the export falls back to it."""
		email = self.email(user_name)
		if email:
			frappe.db.set_value(doctype, name, "owner", email, update_modified=False)
		elif user_name and coll:
			frappe.db.set_value(doctype, name, "owner", "Administrator", update_modified=False)
			self.extra(coll, name, {"by": user_name})

	def acc(self, code, c):
		try:
			name = S.acc(code, c)
		except KeyError:
			name = None
		if name and frappe.db.exists("Account", name):
			return name
		return frappe.db.get_value("Account", {"account_number": code, "company": S.company(c), "is_group": 0}, "name") or name

	def cc(self, code):
		if not code:
			return None
		return frappe.db.get_value("Cost Center", {"cost_center_number": code}, "name") or D.cost_centre(code)

	def head_office(self, c):
		return frappe.db.get_value("Company", S.company(c), "cost_center") or D.head_office(c)

	def cal(self):
		"""Holiday lists, shift types, shifts and time slots as the export sees them now."""
		if self._cal is None:
			self.save_extras()
			x = R._Export()
			x.created = {}
			x.load_calendars()
			self._cal = x
		return self._cal

	def shift_type(self, sid):
		return next((st for st, i in self.cal().shift_id.items() if i == sid), None)

	def slot_of(self, sid):
		cal = self.cal()
		sh = next((x for x in cal.shifts if x["id"] == sid), None)
		return next((x for x in cal.slots if sh and x["id"] == sh["slot"]), None) or (cal.slots[0] if cal.slots else None)

	def paid_inputs(self, names):
		"""The additional salaries among names that a submitted salary slip already paid."""
		names = [n for n in names if n]
		if not names:
			return set()
		return set(frappe.db.sql_list(
			"""select distinct sd.additional_salary from `tabSalary Detail` sd join `tabSalary Slip` ss on ss.name = sd.parent
			where ss.docstatus = 1 and sd.additional_salary in %(names)s""", {"names": tuple(names)}))

	def want_resync(self, emp, a, b):
		old = self.resync_emps.get(emp)
		self.resync_emps[emp] = (min(a, old[0]), max(b, old[1])) if old else (a, b)

	# -----------------------------------------------------------------------------------------
	# time slots, shifts, payroll groups, holidays

	def sync_slots(self, changed, removed):
		cal = self.cal()
		old = {x["id"]: x for x in cal.slots}
		shifts = list(cal.shifts)
		for v in changed:
			sid = v["id"]
			prev = old.get(sid)
			self.extra("slots", sid, {k: v[k] for k in ("name", "start", "end", "breakMin", "grace") if k in v})
			if prev and (prev["start"], prev["end"], int(prev["grace"])) != (v["start"], v["end"], int(v["grace"])):
				for sh in shifts:
					if sh["slot"] == sid:
						self.set_shift_times(self.shift_type(sh["id"]), v)
						self.resync_shifts.add(sh["id"])
		self._cal = None

	def set_shift_times(self, st, slot):
		if not st:
			return
		doc = frappe.get_doc("Shift Type", st)
		doc.start_time, doc.end_time = slot["start"] + ":00", slot["end"] + ":00"
		doc.late_entry_grace_period = int(slot["grace"])
		doc.flags.ignore_permissions = True
		doc.save()

	def sync_shifts(self, changed, removed):
		for v in changed:
			sid, c, name = v["id"], v["c"], v["name"].strip()
			days = sorted(int(d) for d in v["days"])
			slot = next((x for x in self.cal().slots if x["id"] == v["slot"]), None)
			if not slot:
				frappe.throw(f"Time slot {v['slot']} is not in ERPNext")
			st = self.shift_type(sid)
			if not st:
				hl = self.new_holiday_list(c, name, days)
				st = S.shift_name({"name": name, "c": c})
				frappe.get_doc({
					"doctype": "Shift Type", "name": st, "start_time": slot["start"] + ":00", "end_time": slot["end"] + ":00",
					"holiday_list": hl, "enable_auto_attendance": 0, "color": "Orange",
					"late_entry_grace_period": int(slot["grace"]), "enable_late_entry_marking": 1,
				}).insert(ignore_permissions=True, set_name=st)
			else:
				old = next(x for x in self.cal().shifts if x["id"] == sid)
				want = S.shift_name({"name": name, "c": c})
				if st != want:
					frappe.rename_doc("Shift Type", st, want, force=True, rebuild_search=False, show_alert=False)
					st = want
				doc = frappe.get_doc("Shift Type", st)
				if old["slot"] != v["slot"] or (R._hm(doc.start_time), R._hm(doc.end_time), int(doc.late_entry_grace_period or 0)) != (
					slot["start"], slot["end"], int(slot["grace"])):
					self.set_shift_times(st, slot)
					self.resync_shifts.add(sid)
				if sorted(old["days"]) != days:
					self.set_weekly_offs(doc.holiday_list, days)
					self.resync_shifts.add(sid)
			self.extra("shifts", sid, {"id": sid, "c": c, "name": name, "slot": v["slot"], "days": days})
			self._cal = None

	def company_list_range(self, c):
		default = frappe.db.get_value("Company", S.company(c), "default_holiday_list")
		if default:
			a, b = frappe.db.get_value("Holiday List", default, ["from_date", "to_date"])
			return str(a), str(b)
		y = self.today[:4]
		return f"{y}-01-01", f"{y}-12-31"

	def new_holiday_list(self, c, shift_name, days):
		"""A shift's holiday list: the company's public holidays and the shift's rest days."""
		name = S.holiday_list_name({"c": c, "name": shift_name})
		n = 2
		while frappe.db.exists("Holiday List", name):
			name = f"{S.holiday_list_name({'c': c, 'name': shift_name})} ({n})"
			n += 1
		a, b = self.company_list_range(c)
		doc = frappe.new_doc("Holiday List")
		doc.holiday_list_name = name
		doc.from_date, doc.to_date = a, b
		doc.color = "#fa4e1d"
		public = {h["d"]: h["name"] for h in self.cal().holidays if h["c"] == c and a <= h["d"] <= b}
		for d, desc in sorted(public.items()):
			doc.append("holidays", {"holiday_date": d, "description": desc, "weekly_off": 0})
		for d in _days(a, b):
			if R._dow(d) not in days and d not in public:
				doc.append("holidays", {"holiday_date": d, "description": WEEKDAY[R._dow(d)], "weekly_off": 1})
		doc.holidays.sort(key=lambda r: getdate(r.holiday_date))
		doc.insert(ignore_permissions=True)
		return doc.name

	def set_weekly_offs(self, holiday_list, days):
		doc = frappe.get_doc("Holiday List", holiday_list)
		public = {str(r.holiday_date) for r in doc.holidays if not r.weekly_off}
		rows = [r for r in doc.holidays if not r.weekly_off]
		doc.set("holidays", [])
		for r in rows:
			doc.append("holidays", {"holiday_date": r.holiday_date, "description": r.description, "weekly_off": 0})
		for d in _days(doc.from_date, doc.to_date):
			if R._dow(d) not in days and d not in public:
				doc.append("holidays", {"holiday_date": d, "description": WEEKDAY[R._dow(d)], "weekly_off": 1})
		doc.holidays.sort(key=lambda r: getdate(r.holiday_date))
		doc.flags.ignore_permissions = True
		doc.save()

	def group_options(self):
		value = frappe.db.get_value("Property Setter", {"doc_type": "Employee", "field_name": "ltf_payroll_group", "property": "options"}, "value")
		if not value:
			value = frappe.db.get_value("Custom Field", {"dt": "Employee", "fieldname": "ltf_payroll_group"}, "options") or ""
		return [o.strip() for o in value.split("\n") if o.strip()]

	def group_label(self, gid):
		return next((o for o in self.group_options() if o.split(" · ", 1)[0].strip() == gid), gid)

	def sync_groups(self, changed, removed):
		from frappe.custom.doctype.property_setter.property_setter import make_property_setter

		opts = self.group_options()
		before = list(opts)
		for v in changed:
			gid, name = v["id"], v["name"].strip()
			label = f"{gid} · {name}"
			i = next((k for k, o in enumerate(opts) if o.split(" · ", 1)[0].strip() == gid), None)
			if i is None:
				opts.append(label)
			elif opts[i] != label:
				frappe.db.sql("update `tabEmployee` set ltf_payroll_group = %s where ltf_payroll_group = %s", (label, opts[i]))
				opts[i] = label
			self.extra("groups", gid, {"c": v["c"], "name": name, "description": (v.get("description") or "").strip(),
									   "overtime": bool(v.get("overtime")), "production": bool(v.get("production"))})
		if opts != before:
			make_property_setter("Employee", "ltf_payroll_group", "options", "\n".join(opts), "Text", validate_fields_for_doctype=False)
			frappe.clear_cache(doctype="Employee")

	def set_holiday(self, p):
		"""setHoliday: adds (or with remove, takes away) a public holiday in every holiday list of the company."""
		c, d = p.get("c"), p.get("d")
		if not c or not d:
			return
		lists = sorted(n for n, co in self.cal().list_co.items() if co == c)
		for ln in lists:
			doc = frappe.get_doc("Holiday List", ln)
			off = {R._dow(str(r.holiday_date)) for r in doc.holidays if r.weekly_off}
			if p.get("remove"):
				rows = [r for r in doc.holidays if str(r.holiday_date) != d or r.weekly_off]
				if R._dow(d) in off and not any(str(r.holiday_date) == d for r in rows):
					rows.append(frappe._dict(holiday_date=d, description=WEEKDAY[R._dow(d)], weekly_off=1))
			else:
				self.cover(doc, d, off)
				rows = [r for r in doc.holidays if str(r.holiday_date) != d]
				rows.append(frappe._dict(holiday_date=d, description=(p.get("name") or "").strip(), weekly_off=0))
			rows.sort(key=lambda r: getdate(r.holiday_date))
			doc.set("holidays", [{"holiday_date": r.holiday_date, "description": r.description, "weekly_off": r.weekly_off} for r in rows])
			doc.flags.ignore_permissions = True
			doc.save()
		if not p.get("remove"):  # the engine sorts its holidays by date when one is added
			self.extra("meta", "holidays", {"byDate": True})
		if d <= self.today:
			self.resync_days.add((c, d))
		self._cal = None

	def cover(self, doc, d, off):
		"""Stretches a holiday list over the whole year of d, with the list's rest days."""
		a, b = str(doc.from_date), str(doc.to_date)
		if a <= d <= b:
			return
		na, nb = min(a, f"{d[:4]}-01-01"), max(b, f"{d[:4]}-12-31")
		for x in list(_days(na, a)) + list(_days(b, nb)):
			if (x < a or x > b) and R._dow(x) in off:
				doc.append("holidays", {"holiday_date": x, "description": WEEKDAY[R._dow(x)], "weekly_off": 1})
		doc.from_date, doc.to_date = na, nb

	# -----------------------------------------------------------------------------------------
	# employees

	def ensure_department(self, dept, c):
		name = f"{S.DEPARTMENT.get(dept, dept)} - {c}"
		if not frappe.db.exists("Department", name):
			frappe.get_doc({"doctype": "Department", "department_name": S.DEPARTMENT.get(dept, dept), "company": S.company(c),
							"parent_department": "All Departments"}).insert(ignore_permissions=True)
		return name

	def ensure_designation(self, designation):
		if designation and not frappe.db.exists("Designation", designation):
			frappe.get_doc({"doctype": "Designation", "designation_name": designation}).insert(ignore_permissions=True)

	def employee_pay(self, e):
		fields = {k: e.get(k, 0) for k in ("basic", "housing", "transport", "other")}
		fields["pieceRate"] = e.get("pieceRate") or None
		return fields

	def sync_employees(self, changed, removed):
		for e in changed:
			st = self.shift_type(e["shift"])
			if not st:
				frappe.throw(f"Shift {e['shift']} is not in ERPNext")
			hl = frappe.db.get_value("Shift Type", st, "holiday_list")
			self.ensure_department(e["dept"], e["c"])
			self.ensure_designation(e.get("designation"))
			if frappe.db.exists("Employee", e["id"]):
				self.update_employee(e, st, hl)
			else:
				self.new_employee(e, st, hl)
			self.extra("employees", e["id"], self.employee_pay(e))
			if e.get("sp"):
				sp = (D.masters().get("SALES_PERSONS") or {}).get(e["sp"], {}).get("name")
				if sp and frappe.db.exists("Sales Person", sp):
					frappe.db.set_value("Sales Person", sp, "employee", e["id"], update_modified=False)

	def new_employee(self, e, st, hl):
		user = self.email(e["name"])
		if user and frappe.db.exists("Employee", {"user_id": user}):
			user = None
		doc = S.make_employee(e, st, hl, self.group_label(e["group"]), user, cost_center=self.cc(e["cc"]))
		if doc.status != ("Active" if e.get("active", True) else "Left"):
			doc.db_set("status", "Active" if e.get("active", True) else "Left")
		self.stamp("Employee", e["id"], self.user)
		start = max(e["joined"], self.go_live)
		S.make_holiday_assignment("Employee", e["id"], hl, start)
		S.make_salary_assignment(e, start)
		year = max(e["joined"], self.today)[:4]
		for kind, lt in S.LEAVE_TYPE.items():
			days = R.default_allowance(e["c"], kind, e["joined"], year)
			if kind != "Unpaid" and days and frappe.db.exists("Leave Type", lt):
				S.make_leave_allocation(e, lt, max(e["joined"], f"{year}-01-01"), f"{year}-12-31", days)
		if e["joined"] <= self.today:
			self.want_resync(e["id"], e["joined"], self.today)

	def update_employee(self, e, st, hl):
		doc = frappe.get_doc("Employee", e["id"])
		if S.company(e["c"]) != doc.company:
			frappe.throw("An employee cannot move company. Record a leaving date and create the employee in the new company.")
		before = {"shift": doc.default_shift, "group": doc.ltf_payroll_group or "", "joined": str(doc.date_of_joining),
				  "left": str(doc.relieving_date or "")}
		values = S.employee_values(e, st, hl, self.group_label(e["group"]), self.cc(e["cc"]))
		values["status"] = "Active" if e.get("active", True) else "Left"
		for k in ("first_name", "last_name", "employee_name", "gender", "date_of_joining", "status", "relieving_date", "department",
				  "designation", "payroll_cost_center", "holiday_list", "default_shift", "company_email", "cell_number", "bank_ac_no",
				  "iban", "valid_upto", "ctc", "ltf_nationality", "ltf_national_id", "ltf_id_expiry", "ltf_payroll_group"):
			if doc.meta.has_field(k) or k == "employee_name":
				doc.set(k, values.get(k))
		doc.flags.ignore_permissions = True
		doc.save()
		if before["shift"] != st:
			for name in frappe.get_all("Holiday List Assignment", {"applicable_for": "Employee", "assigned_to": e["id"], "docstatus": 1}, pluck="name"):
				frappe.db.set_value("Holiday List Assignment", name, "holiday_list", hl, update_modified=False)
			if not frappe.db.exists("Holiday List Assignment", {"assigned_to": e["id"], "docstatus": 1}):
				S.make_holiday_assignment("Employee", e["id"], hl, max(e["joined"], self.go_live))
		ops = lambda g: g.split(" · ", 1)[0].strip().endswith("OPS")  # noqa: E731 - the engine's no-show simulation
		if (before["shift"] != st or before["joined"] != e["joined"] or before["left"] != (e.get("left") or "")
				or ops(before["group"]) != ops(e["group"])):
			self.want_resync(e["id"], self.go_live, self.today)
		self.update_pay(e)

	def update_pay(self, e):
		"""A pay change is a new salary structure assignment from today."""
		rows = frappe.get_all("Salary Structure Assignment", {"employee": e["id"], "docstatus": 1}, ["name", "from_date", "base", "variable"],
							  order_by="from_date, creation")
		cur = None
		for r in rows:
			if cur is None or str(r.from_date) <= self.today:
				cur = r
		base, variable = r2(e["basic"]), r2(flt(e["housing"]) + flt(e["transport"]) + flt(e["other"]))
		if cur and r2(cur.base) == base and r2(cur.variable) == variable:
			return
		start = max(self.today, e["joined"])
		for r in rows:
			if str(r.from_date) == start:
				ssa = frappe.get_doc("Salary Structure Assignment", r.name)
				ssa.flags.ignore_permissions = True
				ssa.cancel()
		S.make_salary_assignment(e, start)

	def sync_allowance(self, changed, removed):
		# the screens' allowance keys are kept in LTF Store too: the engine holds a key even when it is set to the
		# policy's number, and unpaid leave (which ERPNext does not allocate) can carry one
		for key, days in (changed or {}).items():
			emp, year, kind = key.split("|")
			self.set_allocation(emp, year, kind, flt(days))
			self.extra("allowance", key, {"days": days})
		for key in removed:  # back to the policy allowance
			emp, year, kind = key.split("|")
			e = frappe.db.get_value("Employee", emp, ["company", "date_of_joining"], as_dict=True)
			if e:
				self.set_allocation(emp, year, kind, R.default_allowance(common.co(e.company), kind, str(e.date_of_joining), year))
			self.extra("allowance", key)

	def set_allocation(self, emp, year, kind, days):
		lt = S.LEAVE_TYPE.get(kind, kind)
		if frappe.db.get_value("Leave Type", lt, "is_lwp"):
			return  # leave without pay is not allocated in ERPNext
		rows = frappe.get_all("Leave Allocation", {"employee": emp, "leave_type": lt, "docstatus": 1,
												   "from_date": ["between", [f"{year}-01-01", f"{year}-12-31"]]}, pluck="name")
		if rows:
			name = rows[0]
			if not days:
				doc = frappe.get_doc("Leave Allocation", name)
				doc.flags.ignore_permissions = True
				doc.cancel()
				return
			frappe.db.set_value("Leave Allocation", name, {"new_leaves_allocated": days, "total_leaves_allocated": days})
			frappe.db.sql("""update `tabLeave Ledger Entry` set leaves = %s where transaction_type = 'Leave Allocation'
				and transaction_name = %s and docstatus = 1 and is_carry_forward = 0 and leaves > 0""", (days, name))
		elif days:
			e = frappe.db.get_value("Employee", emp, ["company", "date_of_joining"], as_dict=True)
			S.make_leave_allocation({"id": emp, "c": common.co(e.company)}, lt, max(str(e.date_of_joining), f"{year}-01-01"),
									f"{year}-12-31", days, description="Leave allowance set in the screens")

	# -----------------------------------------------------------------------------------------
	# attendance

	def attendance_rows(self, emp, a, b):
		return frappe.get_all("Attendance", {"employee": emp, "attendance_date": ["between", [a, b]], "docstatus": ["<", 2]},
							  ["name", "attendance_date", "status", "late_entry", "in_time", "out_time", "shift", "owner", "leave_application",
							   "leave_type", "half_day_status", "modify_half_day_status", "docstatus"], order_by="attendance_date, creation")

	def drop_attendance(self, name, docstatus):
		doc = frappe.get_doc("Attendance", name)
		doc.flags.ignore_permissions = True
		if docstatus == 1:
			doc.cancel()
		else:
			doc.delete(ignore_permissions=True)

	def sync_att(self, changed, removed):
		for key, m in (changed or {}).items():
			emp, d = key.split("|", 1)
			for r in self.attendance_rows(emp, d, d):
				self.drop_attendance(r.name, r.docstatus)
			if m.get("status") in ATT_STATUS:
				self.mark_attendance(emp, d, m)
				self.extra("att", key, {k: m[k] for k in ("note", "by", "at") if m.get(k)}, drop=("note", "status", "emp", "d", "in", "out"))
			else:  # Holiday / Weekend: no Attendance status for them, the mark is kept whole
				self.extra("att", key, {k: v for k, v in m.items() if v not in (None, "")})
		for key in removed:  # a cleared correction: the day is the simulated one (or the approved leave) again
			emp, d = key.split("|", 1)
			for r in self.attendance_rows(emp, d, d):
				if not r.leave_application:
					self.drop_attendance(r.name, r.docstatus)
			self.extra("att", key)
			self.want_resync(emp, d, d)

	def mark_attendance(self, emp, d, m):
		e = frappe.db.get_value("Employee", emp, ["name", "company", "default_shift"], as_dict=True)
		if not e:
			frappe.throw(f"Employee {emp} is not in ERPNext")
		sid = self.cal().shift_id.get(e.default_shift)
		sl = self.slot_of(sid) or {"breakMin": 60}
		a = {"status": m["status"], "in": m.get("in") if m["status"] in TIMED else None, "out": m.get("out") if m["status"] in TIMED else None}
		doc = S.attendance_doc({"id": emp, "c": common.co(e.company)}, d, a, e.default_shift, sl["breakMin"])
		doc.insert()
		doc.submit()
		v = S.attendance_values(d, a, sl["breakMin"])
		# a person's mark wins over approved leave (HRMS would turn it into the leave's day)
		if doc.status != v["status"] or doc.leave_application or (m["status"] in ("Absent", "Present", "Late") and doc.half_day_status):
			doc.db_set({"status": v["status"], "leave_type": None, "leave_application": None, "late_entry": v["late_entry"],
						"half_day_status": None, "modify_half_day_status": 0}, update_modified=False)
		self.stamp("Attendance", doc.name, m.get("by") or self.user)

	def resync(self):
		"""Makes the simulated attendance (the engine's biometric punches) again where the calendar moved it."""
		if not (self.resync_emps or self.resync_shifts or self.resync_days):
			return
		self.save_extras()
		x = R._Export()
		x.created = {}
		x.load()
		emps = x.employees()
		x.emp = {e["id"]: e for e in emps}
		leaves = x.leaves()
		x.calendar({"holidays": x.holidays, "shifts": x.shifts, "slots": x.slots, "leaves": leaves})
		self._cal = x
		ranges = dict(self.resync_emps)
		for e in emps:
			if e["shift"] in self.resync_shifts:
				ranges[e["id"]] = (self.go_live, self.today)
		for c, d in self.resync_days:
			for e in emps:
				if e["c"] == c:
					old = ranges.get(e["id"])
					ranges[e["id"]] = (min(d, old[0]), max(d, old[1])) if old else (d, d)
		apps = defaultdict(list)
		for r in frappe.get_all("Leave Application", {"docstatus": 1, "status": "Approved"}, ["name", "employee", "from_date", "to_date", "leave_type"]):
			apps[r.employee].append(r)
		st_of = {i: st for st, i in x.shift_id.items()}
		for emp, (a, b) in sorted(ranges.items()):
			if emp in x.emp:
				self.resync_employee(x, x.emp[emp], max(a, self.go_live), min(b, self.today), apps.get(emp, []), st_of)
		self.resync_emps, self.resync_shifts, self.resync_days = {}, set(), set()
		self._cal = None

	def resync_employee(self, x, e, a, b, apps, st_of):
		if a > b:
			return
		rows = defaultdict(list)
		for r in self.attendance_rows(e["id"], a, b):
			rows[str(r.attendance_date)].append(r)
		sh = x.shift_of(e)
		sl = x.slot.get(sh["slot"]) or next(iter(x.slot.values()))
		st = st_of.get(sh["id"])
		marks = set((self.extras.get("att") or {}).keys())
		for d in _days(a, b):
			rs = rows.get(d, [])
			if any(r.owner not in R.SYSTEM_USERS and not r.leave_application for r in rs) or f"{e['id']}|{d}" in marks:
				continue  # a person's mark
			sim = x.simulate(e, d)
			status = sim["status"] if sim else None
			if status == "On Leave":
				if any(r.leave_application for r in rs):
					continue
				for r in rs:
					self.drop_attendance(r.name, r.docstatus)
				app = next((p for p in apps if str(p.from_date) <= d <= str(p.to_date)), None)
				if app:
					doc = frappe.get_doc({"doctype": "Attendance", "employee": e["id"], "company": S.company(e["c"]), "attendance_date": d,
										  "status": "On Leave", "leave_type": app.leave_type, "leave_application": app.name})
					doc.flags.ignore_validate = True
					doc.insert(ignore_permissions=True)
					doc.submit()
				continue
			want = sim if status in ("Present", "Late", "Absent") else None
			own = [r for r in rs if not r.leave_application and r.docstatus == 1]
			for r in rs:
				if not want or r.leave_application or r.docstatus != 1 or (own and r is not own[0]):
					self.drop_attendance(r.name, r.docstatus)
			if not want:
				continue
			v = S.attendance_values(d, want, sl["breakMin"])
			if own:
				r = own[0]
				same = (r.status == v["status"] and int(r.late_entry or 0) == v["late_entry"] and R._hm(r.in_time) == (want.get("in") or None)
						and R._hm(r.out_time) == (want.get("out") or None))
				if not same:
					frappe.db.set_value("Attendance", r.name, {**v, "shift": st}, update_modified=False)
			else:
				doc = S.attendance_doc(e, d, want, st, sl["breakMin"])
				doc.insert()
				doc.submit()

	# -----------------------------------------------------------------------------------------
	# leave

	def manual_rows(self, emp, a, b):
		return [r for r in self.attendance_rows(emp, a, b) if r.docstatus == 1 and r.owner not in R.SYSTEM_USERS and not r.leave_application]

	def restore_rows(self, rows):
		for r in rows:
			if frappe.db.exists("Attendance", r.name):
				frappe.db.set_value("Attendance", r.name, {"status": r.status, "leave_type": r.leave_type, "leave_application": None,
														   "half_day_status": r.half_day_status, "modify_half_day_status": r.modify_half_day_status,
														   "docstatus": 1}, update_modified=False)

	def fix_leave_days(self, name, days):
		"""The engine counts working days on the employee's shift; keep its count if HRMS counted otherwise."""
		cur = frappe.db.get_value("Leave Application", name, "total_leave_days")
		if days is None or flt(cur) == flt(days):
			return
		frappe.db.set_value("Leave Application", name, "total_leave_days", days, update_modified=False)
		frappe.db.sql("""update `tabLeave Ledger Entry` set leaves = %s where transaction_type = 'Leave Application'
			and transaction_name = %s and leaves < 0""", (-flt(days), name))

	@staticmethod
	def _no_attendance_check(doc):
		# the engine's own leave wins over the simulated punches of those days (HRMS refuses leave on days
		# with attendance; approving turns those days into leave)
		doc.validate_attendance = lambda: None

	def sync_leaves(self, changed, removed):
		for lv in changed:
			name = lv["no"]
			if not frappe.db.exists("Leave Application", name):
				doc = S.leave_application_doc(dict(lv, status="Pending"))
				self._no_attendance_check(doc)
				doc.insert(set_name=name)
				self.stamp("Leave Application", name, lv.get("by"), "leaves")
				self.fix_leave_days(name, lv.get("days"))
			self.leave_state(lv)
			# the engine keeps decidedBy once a request was decided (also when it is resubmitted or cancelled)
			fields = {k: lv.get(k) for k in ("approval", "decidedBy") if lv.get(k)}
			if lv["status"] == "Returned":
				fields["status"] = "Returned"
			self.extra("leaves", name, fields, drop=("status", "decidedBy"))

	def leave_state(self, lv):
		doc = frappe.get_doc("Leave Application", lv["no"])
		doc.flags.ignore_permissions = True
		st = lv["status"]
		approver = self.email(lv.get("decidedBy")) or self.email(self.user)
		if doc.docstatus == 0:
			if st in ("Pending", "Returned"):
				want = {"status": "Open"}
				if st == "Returned" and approver:
					want["leave_approver"] = approver
				if any(doc.get(k) != v for k, v in want.items()):
					doc.db_set(want)
			elif st in ("Approved", "Rejected"):
				doc.status = st
				if approver:
					doc.leave_approver = approver
				manual = self.manual_rows(lv["emp"], lv["from"], lv["to"]) if st == "Approved" else []
				self._no_attendance_check(doc)
				doc.submit()
				self.restore_rows(manual)
				self.fix_leave_days(doc.name, lv.get("days"))
			elif st == "Cancelled":
				doc.discard()
		elif doc.docstatus == 1 and st == "Cancelled":
			doc.cancel()

	# -----------------------------------------------------------------------------------------
	# overtime, production wages, additions, deductions

	def deduction_component(self, x):
		"""The recovery component that credits the engine's account: the reason's own, another recovery
		component with that account, or a new one for the account."""
		acc_of = R._component_accounts()
		comp = S.DEDUCTION_COMPONENT.get(x["reason"])
		if comp and acc_of.get(comp) == x["account"]:
			return comp
		for comp in S.DEDUCTION_COMPONENT.values():
			if acc_of.get(comp) == x["account"]:
				return comp
		name = f"Staff Recovery {x['account']}"
		if not frappe.db.exists("Salary Component", name):
			doc = frappe.new_doc("Salary Component")
			doc.salary_component = name
			doc.salary_component_abbr = f"REC{x['account']}"
			doc.type = "Deduction"
			doc.depends_on_payment_days = 0
			doc.is_tax_applicable = 0
			doc.remove_if_zero_valued = 1
			doc.description = "Staff recoveries credited to account " + x["account"]
			for c in D.COMPANY_IDS:
				account = self.acc(x["account"], c)
				if account:
					doc.append("accounts", {"company": S.company(c), "account": account})
			doc.insert(ignore_permissions=True)
		return name

	def input_row(self, coll, x):
		if coll == "overtime":
			return S.overtime_row(x), x["d"][:7]
		if coll == "production":
			return S.production_row(x), x["d"][:7]
		if coll == "additions":
			return S.addition_row(x), x["ym"]
		return S.deduction_row(x, self.deduction_component(x)), x["ym"]

	def input_extra(self, coll, x):
		if coll == "overtime":
			return {"hours": x["hours"], "kind": x["kind"], "rate": x["rate"], "reason": x.get("reason", "")}
		if coll == "production":
			f = {"task": x["task"], "units": x["units"], "rate": x["rate"]}
			if x.get("ref"):
				f["ref"] = x["ref"]
			return f
		if coll == "additions":
			return {"note": x.get("note", "")}
		return {"reason": x["reason"], "d": x["d"]}

	def make_input(self, row, ym, by, coll=None):
		name = row[0]
		old = frappe.db.get_value("Additional Salary", name, "docstatus")
		if old == 2:  # a cancelled one under the same number: the engine reuses numbers it no longer holds
			frappe.delete_doc("Additional Salary", name, force=1, ignore_permissions=True)
		doc = S.additional_salary_doc(row, ym)
		doc.insert(set_name=name)
		doc.submit()
		self.stamp("Additional Salary", name, by, coll)
		return doc

	def sync_inputs(self, coll, changed, removed):
		for x in changed:
			name = x["no"]
			row, ym = self.input_row(coll, x)
			cur = frappe.db.get_value("Additional Salary", name, ["docstatus", "amount", "payroll_date", "salary_component"], as_dict=True)
			if not cur or cur.docstatus != 1:
				self.make_input(row, ym, x.get("by") or self.user, coll)
			elif not x.get("payrun") and not self.paid_inputs([name]):
				want = {"amount": row[4], "payroll_date": str(S.payroll_date(ym, row[6])), "salary_component": row[3]}
				if (flt(cur.amount) != flt(want["amount"]) or str(cur.payroll_date) != want["payroll_date"]
						or cur.salary_component != want["salary_component"]):
					frappe.db.set_value("Additional Salary", name, want, update_modified=False)
			self.extra(coll, name, self.input_extra(coll, x))
		for name in removed:
			self.cancel_input(name)
			self.extra(coll, name)

	def cancel_input(self, name):
		if frappe.db.get_value("Additional Salary", name, "docstatus") != 1:
			return
		if self.paid_inputs([name]):
			frappe.throw(f"{name} is included in a submitted payroll and cannot be removed")
		doc = frappe.get_doc("Additional Salary", name)
		doc.flags.ignore_permissions = True
		doc.cancel()

	def sync_overtime(self, changed, removed):
		self.sync_inputs("overtime", changed, removed)

	def sync_production(self, changed, removed):
		self.sync_inputs("production", changed, removed)

	def sync_additions(self, changed, removed):
		self.sync_inputs("additions", changed, removed)

	def sync_deductions(self, changed, removed):
		self.sync_inputs("deductions", changed, removed)

	# -----------------------------------------------------------------------------------------
	# expense claims

	def sync_claims(self, changed, removed):
		for x in changed:
			name = x["no"]
			if not frappe.db.exists("Expense Claim", name):
				cc = frappe.db.get_value("Employee", x["emp"], "payroll_cost_center") or self.head_office(x["c"])
				doc = S.expense_claim_doc(dict(x, status="Pending"), cc)
				doc.insert(set_name=name)
				self.stamp("Expense Claim", name, x.get("by"), "claims")
			self.claim_state(x)
			fields = {"approval": x.get("approval")} if x.get("approval") else {}
			if x["status"] == "Returned":
				fields["status"] = "Returned"
				self.extra("claims", name, fields)
			else:
				self.extra("claims", name, fields, drop=("status",))

	def claim_state(self, x):
		doc = frappe.get_doc("Expense Claim", x["no"])
		doc.flags.ignore_permissions = True
		st = x["status"]
		approver = self.email(self.user)
		if doc.docstatus == 0:
			if st in ("Pending", "Returned") and doc.approval_status != "Draft":
				doc.approval_status = "Draft"
				doc.save()
			elif st == "Rejected" and doc.approval_status != "Rejected":
				doc.approval_status = "Rejected"
				if approver:
					doc.expense_approver = approver
				doc.save()
			elif st in ("Approved", "Paid"):
				doc.approval_status = "Approved"
				if approver:
					doc.expense_approver = approver
				doc.posting_date = x.get("posted") or self.today
				doc.submit()
			elif st == "Cancelled":
				doc.discard()
				return
		elif doc.docstatus == 1 and st == "Cancelled":
			doc.cancel()
			self.cancel_input(f"REIMB-{x['no']}")
			return
		if st in ("Approved", "Paid") and frappe.db.get_value("Additional Salary", f"REIMB-{x['no']}", "docstatus") != 1:
			row = S.claim_row(x)
			self.make_input(row, (x.get("posted") or x["d"])[:7], x.get("by"))
		if st == "Paid" and frappe.db.get_value("Expense Claim", x["no"], "status") != "Paid":
			S.mark_claim_paid(x["no"], x["total"])

	# -----------------------------------------------------------------------------------------
	# cash advances and loans

	def sync_loans(self, changed, removed):
		for x in changed:
			name = x["no"]
			if not frappe.db.exists("Employee Advance", name):
				doc = S.employee_advance_doc(dict(x, voucher=None))
				doc.insert(set_name=name)
				doc.db_set("workflow_state", "Pending Approval", update_modified=False)
				self.stamp("Employee Advance", name, x.get("by"), "loans")
			self.loan_state(x)
			self.extra("loans", name, {"approval": x["approval"]} if x.get("approval") else None)

	def loan_state(self, x):
		doc = frappe.get_doc("Employee Advance", x["no"])
		doc.flags.ignore_permissions = True
		st = x["status"]
		purpose = S.advance_purpose(x)
		if doc.purpose != purpose:
			doc.db_set("purpose", purpose, update_modified=False)
		if doc.docstatus == 0:
			state = {"Pending": "Pending Approval", "Returned": "Returned for Revision", "Rejected": "Rejected"}.get(st)
			if state:
				if doc.workflow_state != state:
					doc.db_set("workflow_state", state, update_modified=False)
				return
			if st == "Cancelled":
				doc.discard()
				doc.db_set("workflow_state", "Cancelled", update_modified=False)
				return
			# approved: submitting moves the workflow to its submitted state (Approved)
			doc.reload()
			doc.flags.ignore_permissions = True
			doc.submit()
		elif doc.docstatus == 1 and st == "Cancelled":
			doc.cancel()
			return
		v = x.get("voucher")
		if st in ("Disbursed", "Closed") and v and not frappe.db.exists("Payment Entry", v["no"]):
			doc.db_set("mode_of_payment", "Cash" if v.get("account") == "1110" else "Bank Transfer", update_modified=False)
			S.make_advance_payment(x, v)
			self.stamp("Payment Entry", v["no"], v.get("by"))
		if st in ("Disbursed", "Closed"):
			self.sync_schedule(x)

	def sync_schedule(self, x):
		"""The loan's recovery instalments as Additional Salaries (<loan>-<yyyy-mm>), as the engine's schedule has them."""
		want = {f"{x['no']}-{s['ym']}": s for s in x["schedule"]}
		have = {r.name: r for r in frappe.get_all("Additional Salary", {"ref_doctype": "Employee Advance", "ref_docname": x["no"], "docstatus": 1},
												  ["name", "amount", "payroll_date"])}
		paid = self.paid_inputs(list(want) + list(have))
		rows = {r[0]: r for r in S.loan_rows(x)}
		for name, s in want.items():
			cur = have.get(name)
			if cur:
				if name in paid:
					continue
				fields = {}
				if flt(cur.amount) != flt(s["amount"]):
					fields["amount"] = s["amount"]
				if str(cur.payroll_date) != first_of(s["ym"]):
					fields["payroll_date"] = first_of(s["ym"])
				if fields:
					frappe.db.set_value("Additional Salary", name, fields, update_modified=False)
			elif not s.get("payrun"):
				self.make_input(rows[name], s["ym"], x.get("by"))
		for name in have:
			if name not in want and name not in paid:
				self.cancel_input(name)

	# -----------------------------------------------------------------------------------------
	# payroll

	def sync_payruns(self, changed, removed):
		for run in changed:
			no = run["no"]
			pe_status = frappe.db.get_value("Payroll Entry", no, "docstatus")
			if pe_status is None:
				if run["status"] == "Cancelled":
					continue
				self.new_payrun(run)
				pe_status = 1
			st = run["status"]
			submitted = frappe.db.count("Salary Slip", {"payroll_entry": no, "docstatus": 1})
			if st == "Draft" and pe_status == 1 and not submitted:
				self.fill_payrun(run)
			elif st in ("Submitted", "Paid") and not submitted:
				drafts = self.fill_payrun(run)
				pe = frappe.get_doc("Payroll Entry", no)
				pe.flags.ignore_permissions = True
				S.submit_payroll(pe, drafts)
			if st == "Paid" and run.get("paid") and not frappe.db.exists("Journal Entry", run["paid"]["vn"]):
				self.pay_payrun(run)
			if run.get("social") and st in ("Submitted", "Paid") and not frappe.db.exists("Journal Entry", run["social"]["vn"]):
				S.social_entry(run, run["social"], head_office=self.head_office(run["c"]))
				self.stamp("Journal Entry", run["social"]["vn"], run["social"].get("by"))
			if st == "Cancelled" and pe_status == 1:
				if submitted:
					frappe.throw("Only draft payruns can be cancelled. Posted payroll is corrected in the next month.")
				pe = frappe.get_doc("Payroll Entry", no)
				pe.flags.ignore_permissions = True
				pe._cancel()  # hrms' cancel() queues it as a background job above 50 slips
			fields = {"group": run.get("group", ""), "created": run.get("created")}
			if run.get("submitted"):
				fields["submitted"] = run["submitted"]
			if st == "Cancelled":
				fields["slips"] = run["slips"]
			else:
				# a slip's day counts are those of its calculation: later attendance or calendar changes do not
				# move them (ERPNext keeps no such counts on the slip)
				fields["days"] = {sl["emp"]: [sl.get("worked"), sl.get("lopDays"), sl.get("late")] for sl in run["slips"]}
			self.extra("payruns", no, {k: v for k, v in fields.items() if v is not None}, drop=("days", "slips"))

	def new_payrun(self, run):
		emps = {}
		for sl in run["slips"]:
			r = frappe.db.get_value("Employee", sl["emp"], ["employee_name", "designation", "department"], as_dict=True)
			if not r:
				frappe.throw(f"Employee {sl['emp']} is not in ERPNext")
			dept = frappe.db.get_value("Department", r.department, "department_name") if r.department else sl.get("dept")
			emps[sl["emp"]] = {"name": r.employee_name, "dept": dept or sl.get("dept"), "designation": r.designation}
		pe = S.payroll_entry_doc(run, emps, payment_account=self.acc("1120", run["c"]), head_office=self.head_office(run["c"]))
		pe.insert(set_name=run["no"])
		pe.create_salary_slips = lambda: self.make_slips(pe)  # HRMS's own commits the transaction
		pe.submit()
		self.stamp("Payroll Entry", run["no"], run.get("by"), "payruns")

	def make_slips(self, pe):
		"""The payroll entry's draft salary slips (as hrms create_salary_slips_for_employees, without its commit)."""
		for row in pe.employees:
			if frappe.db.exists("Salary Slip", {"employee": row.employee, "start_date": pe.start_date, "end_date": pe.end_date, "docstatus": ["<", 2]}):
				frappe.throw(f"A salary slip for {row.employee} already exists for {str(pe.start_date)[:7]}")
			frappe.get_doc({
				"doctype": "Salary Slip", "employee": row.employee, "salary_slip_based_on_timesheet": pe.salary_slip_based_on_timesheet,
				"payroll_frequency": pe.payroll_frequency, "start_date": pe.start_date, "end_date": pe.end_date, "company": pe.company,
				"posting_date": pe.posting_date, "deduct_tax_for_unsubmitted_tax_exemption_proof": pe.deduct_tax_for_unsubmitted_tax_exemption_proof,
				"payroll_entry": pe.name, "exchange_rate": pe.exchange_rate, "currency": pe.currency,
			}).insert(ignore_permissions=True)
		pe.db_set({"status": "Submitted", "salary_slips_created": 1, "error_message": ""})

	def slip_inputs(self, sl):
		refs = sl.get("refs") or {}
		names = set(refs.get("ot", []) + refs.get("prod", []) + refs.get("add", []) + refs.get("ded", []))
		names |= {f"REIMB-{c}" for c in refs.get("claims", [])}
		names |= {f"{x['no']}-{x['ym']}" for x in refs.get("loans", [])}
		return names

	def place_inputs(self, emp, wanted, ym):
		"""Additional salaries are paid in the month of their payroll date: those the engine pays in this run move
		into the month (a claim approved after its month's payroll), those it does not move out (a deferred loan
		instalment), unless a submitted slip paid them already."""
		first = first_of(ym)
		last = str(get_last_day(getdate(first)))
		in_month = set(frappe.get_all("Additional Salary", {"employee": emp, "docstatus": 1, "payroll_date": ["between", [first, last]]}, pluck="name"))
		moves = {}
		for name in wanted - in_month:
			pd = frappe.db.get_value("Additional Salary", name, ["payroll_date", "docstatus"], as_dict=True)
			if not pd or pd.docstatus != 1:
				frappe.throw(f"{name} is not in ERPNext: recalculate the payrun")
			moves[name] = str(S.payroll_date(ym, pd.payroll_date))
		for name in in_month - wanted:
			moves[name] = first_of(next_month(ym))
		paid = self.paid_inputs(list(moves))
		for name, d in moves.items():
			if name in paid:
				frappe.throw(f"{name} was paid in an earlier payroll")
			frappe.db.set_value("Additional Salary", name, "payroll_date", d, update_modified=False)

	def fill_payrun(self, run):
		"""The engine's slips on the payroll entry's draft salary slips; returns them."""
		slips = {r.employee: r.name for r in frappe.get_all("Salary Slip", {"payroll_entry": run["no"], "docstatus": 0}, ["name", "employee"])}
		missing = [sl["emp"] for sl in run["slips"] if sl["emp"] not in slips]
		if missing:
			frappe.throw(f"Payroll {run['no']} has no salary slip for {', '.join(missing)}")
		drafts = []
		for sl in run["slips"]:
			wanted = self.slip_inputs(sl)
			self.place_inputs(sl["emp"], wanted, run["ym"])
			ss = frappe.get_doc("Salary Slip", slips[sl["emp"]])
			ss.flags.ignore_permissions = True
			S.fill_slip(ss, sl, run, keep=wanted)
			if abs(flt(ss.net_pay) - flt(sl["net"])) > 0.01:
				frappe.throw(f"ERPNext computes a net pay of {flt(ss.net_pay):,.2f} for {sl['emp']} where the payrun has {flt(sl['net']):,.2f}")
			drafts.append(ss)
		return drafts

	def pay_payrun(self, run):
		paid = run["paid"]
		frappe.db.set_value("Payroll Entry", run["no"], "payment_account", self.acc(paid["account"], run["c"]), update_modified=False)
		pe = frappe.get_doc("Payroll Entry", run["no"])
		pe.flags.ignore_permissions = True
		S.salary_bank_entry(pe, run, paid, rebuild_search=False)
		self.stamp("Journal Entry", paid["vn"], paid.get("by"))
		claims = {c for sl in run["slips"] for c in (sl.get("refs") or {}).get("claims", [])}
		for no in claims:
			total = frappe.db.get_value("Additional Salary", f"REIMB-{no}", "amount")
			if total is not None:
				S.mark_claim_paid(no, total)

	# -----------------------------------------------------------------------------------------
	# the ledger the engine expects

	def check_gl(self):
		want = defaultdict(lambda: defaultdict(float))
		for g in self.gl:
			if g.get("vt") in HR_VOUCHERS:
				want[(g["vt"], g["vn"])][g["a"]] += flt(g.get("dr")) - flt(g.get("cr"))
		problems = []
		for (vt, vn), accounts in want.items():
			got = self.erpnext_gl(vt, vn)
			for a in sorted(set(accounts) | set(got)):
				if abs(r2(accounts.get(a, 0)) - r2(got.get(a, 0))) > 0.05:
					problems.append(f"{vn} {a}: ERPNext {r2(got.get(a, 0)):,.2f}, screens {r2(accounts.get(a, 0)):,.2f}")
		if problems:
			frappe.throw("ERPNext posts other amounts than the screens: " + "; ".join(problems[:6]))

	def erpnext_gl(self, vt, vn):
		if vt == "Payroll Entry":
			vouchers = [("Journal Entry", n) for n in frappe.db.sql_list(
				"""select distinct jea.parent from `tabJournal Entry Account` jea join `tabJournal Entry` je on je.name = jea.parent
				where jea.reference_type = 'Payroll Entry' and jea.reference_name = %s and je.docstatus = 1
				and je.name not like 'SPAY-%%' and je.name not like 'SIP-%%'""", vn)]
		else:
			vouchers = [({"Salary Payment": "Journal Entry", "Expense Claim": "Expense Claim", "Employee Loan": "Payment Entry"}[vt], vn)]
		out = defaultdict(float)
		for dt, name in vouchers:
			for r in frappe.db.sql("""select account, sum(debit - credit) amt from `tabGL Entry` where voucher_type = %s and voucher_no = %s
				and is_cancelled = 0 group by account""", (dt, name), as_dict=True):
				out[common.acct(r.account)] += flt(r.amt)
		return out
