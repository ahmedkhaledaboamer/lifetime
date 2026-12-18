"""Frappe HR set up like the Lifetime Fitness ERP demo's HR & payroll module, with its 2026 history.

Masters: departments, designations, holiday lists per shift, shift types, leave types, expense claim
types, salary components and one salary structure per company, the 28 employees with their salary
structure assignments and leave allocations.

History (from HR go-live, January 2026): leave applications, daily attendance (the demo's simulated
biometric punches), expense claims, staff advances and loans (Employee Advance), overtime, production
wages, commissions and staff recoveries (Additional Salary), and the eleven monthly payruns per company
(Payroll Entry -> Salary Slips -> accrual and employer-contribution journals -> WPS bank entry ->
social insurance payment), all posting the same ledger amounts as the demo.

Safe to run again: everything that exists is skipped.
Run: bench --site frontend execute lifetime_fitness.setup.hr.run
"""

import time
import traceback
from collections import defaultdict
from datetime import date, timedelta

import frappe
from frappe.utils import flt, get_last_day, getdate

from lifetime_fitness.setup import data as D
from lifetime_fitness.setup.data import COMPANY_IDS
from lifetime_fitness.setup.masters import ensure, set_single, try_delete

LOG = "/home/frappe/frappe-bench/logs/ltf_hr.log"
TODAY = "2026-12-14"  # the demo's "today": attendance and leave stop here
YEAR = 2026

# salary components: name -> (abbr, type, demo account, liability account for employer contributions)
COMPONENTS = {
	"Basic": ("BS", "Earning", "6100", None),
	"Housing Allowance": ("HA", "Earning", "6100", None),
	"Transport Allowance": ("TA", "Earning", "6100", None),
	"Other Allowance": ("OA", "Earning", "6100", None),
	"Overtime": ("OT", "Earning", "6100", None),
	"Production Wages": ("PW", "Earning", "6100", None),
	"Commission": ("COM", "Earning", "6100", None),
	"Bonus": ("BON", "Earning", "6100", None),
	"Incentive": ("INC", "Earning", "6100", None),
	"Arrears": ("ARR", "Earning", "6100", None),
	"Special Allowance": ("SPA", "Earning", "6100", None),
	"Expense Reimbursement": ("REIMB", "Earning", "2450", None),
	"Loss of Pay": ("LOP", "Deduction", "6100", None),
	"Social Insurance": ("SI", "Deduction", "2460", None),
	"Advance & Loan Recovery": ("LOAN", "Deduction", "1450", None),
	"Traffic Fine Recovery": ("TFR", "Deduction", "6500", None),
	"Damaged Stock Recovery": ("DSR", "Deduction", "5300", None),
	"Personal Phone Usage": ("PPU", "Deduction", "6300", None),
	"Company Expense Recovery": ("CER", "Deduction", "6800", None),
	"Employer Social Insurance": ("ESI", "Employer Contribution", "6110", "2460"),
	"End of Service Gratuity": ("EOSB", "Employer Contribution", "6120", "2470"),
}
ADDITION_COMPONENT = {"Commission": "Commission", "Bonus": "Bonus", "Incentive": "Incentive", "Arrears": "Arrears", "Allowance": "Special Allowance"}
DEDUCTION_COMPONENT = {
	"Traffic fine recovery": "Traffic Fine Recovery", "Damaged stock recovery": "Damaged Stock Recovery",
	"Personal phone usage": "Personal Phone Usage", "Company expense recovery": "Company Expense Recovery",
}
LEAVE_TYPE = {"Annual": "Annual Leave", "Sick": "Sick Leave", "Emergency": "Emergency Leave", "Unpaid": "Unpaid Leave", "Hajj": "Hajj Leave"}
DEPARTMENT = {"Management": "Management", "Finance": "Finance", "Sales": "Sales", "Procurement": "Procurement",
			  "Warehouse": "Warehouse", "Service": "Service", "HR & Admin": "HR & Admin"}
WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]  # JS getUTCDay order


def log(*a):
	line = " ".join(str(x) for x in a)
	print(line, flush=True)
	with open(LOG, "a") as f:
		f.write(line + "\n")


def hm():
	return D.hr_masters()


def hs():
	return D.state()["hr"]


def user_of(name):
	return {u["name"]: u["email"] for u in D.state()["users"]}.get(name) or "Administrator"


def stamp(doctype, name, owner_name=None, created=None):
	sets, vals = [], []
	if owner_name:
		sets.append("owner=%s")
		vals.append(user_of(owner_name))
	if created:
		sets += ["creation=%s", "modified=%s"]
		vals += [f"{created} 09:00:00", f"{created} 09:00:00"]
	if sets:
		frappe.db.sql(f"update `tab{doctype}` set {', '.join(sets)} where name=%s", (*vals, name))


def acc(code, c):
	return D.account(code, c)


def company(c):
	return D.company_name(c)


def emp_by_id():
	return {e["id"]: e for e in hs()["employees"]}


def dow(d):
	"""JavaScript getUTCDay(): 0 = Sunday."""
	return (getdate(d).weekday() + 1) % 7


def days(a, b):
	d = getdate(a)
	while d <= getdate(b):
		yield d
		d += timedelta(days=1)


# ---------------------------------------------------------------------------------------------
# entry point


def run(steps=None):
	frappe.flags.mute_emails = True
	frappe.flags.mute_messages = True
	all_steps = [
		settings, custom_fields, account_types, departments, designations, holiday_lists, shift_types, leave_types,
		expense_claim_types, salary_components, salary_structures, employees, holiday_assignments, salary_assignments, leave_allocations,
		leave_applications, attendance, expense_claims, advances, additional_salaries, payroll, claims_paid,
	]
	wanted = set(steps.split(",")) if steps else None
	for step in all_steps:
		if wanted and step.__name__ not in wanted:
			continue
		started = time.time()
		log("step:", step.__name__)
		step()
		frappe.db.commit()
		log(f"   {step.__name__} done in {time.time() - started:.0f}s")
	frappe.clear_cache()
	log("hr done")


# ---------------------------------------------------------------------------------------------
# settings and masters


def settings():
	set_single(
		"HR Settings",
		leave_approver_mandatory_in_leave_application=0, expense_approver_mandatory_in_expense_claim=0,
		send_birthday_reminders=0, send_work_anniversary_reminders=0, send_holiday_reminders=0,
		send_leave_notification=0, emp_created_by="Naming Series", standard_working_hours=8,
	)
	set_single(
		"Payroll Settings",
		payroll_based_on="Leave", include_holidays_in_total_working_days=1, email_salary_slip_to_employee=0,
		process_payroll_accounting_entry_based_on_employee=0, show_leave_balances_in_salary_slip=1,
	)


def custom_fields():
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	groups = "\n".join(sorted({f"{g['id']} · {g['name']}" for g in hm()["PAYROLL_GROUPS"]}))
	create_custom_fields({
		"Employee": [
			dict(fieldname="ltf_nationality", label="Nationality", fieldtype="Data", insert_after="gender"),
			dict(fieldname="ltf_payroll_group", label="Payroll Group", fieldtype="Select", options=groups, insert_after="designation"),
			dict(fieldname="ltf_national_id", label="Emirates ID / Iqama / QID", fieldtype="Data", insert_after="ltf_nationality"),
			dict(fieldname="ltf_id_expiry", label="ID Expiry", fieldtype="Date", insert_after="ltf_national_id"),
		],
	}, update=True)


def account_types():
	"""Staff advances are receivable from employees and salaries payable is the payroll payable account."""
	for c in COMPANY_IDS:
		frappe.db.set_value("Account", acc("1450", c), "account_type", "Receivable")
		frappe.db.set_value("Account", acc("2450", c), "account_type", "Payable")


def departments():
	for c in COMPANY_IDS:
		for d in hm()["DEPARTMENTS"]:
			name = f"{DEPARTMENT[d]} - {c}"
			ensure("Department", name, {"department_name": DEPARTMENT[d], "company": company(c), "parent_department": "All Departments"})
		# ERPNext's default departments are not part of the demo
		for row in frappe.get_all("Department", {"company": company(c)}, pluck="name"):
			if row.rsplit(" - ", 1)[0] not in DEPARTMENT.values():
				try_delete("Department", row)


def designations():
	for e in hm()["EMPLOYEES"]:
		ensure("Designation", e["designation"], {"designation_name": e["designation"]})


def shift_off_days(sh):
	return [WEEKDAY[i] for i in range(7) if i not in sh["days"]]


def holiday_list_name(sh):
	return f"{sh['c']} {YEAR} · {sh['name']}"


def holiday_lists():
	public = defaultdict(list)
	for h in hs()["holidays"]:
		public[h["c"]].append(h)
	for sh in hm()["SHIFTS"]:
		name = holiday_list_name(sh)
		if frappe.db.exists("Holiday List", name):
			continue
		doc = frappe.new_doc("Holiday List")
		doc.holiday_list_name = name
		doc.from_date, doc.to_date = f"{YEAR}-01-01", f"{YEAR}-12-31"
		doc.color = "#fa4e1d"
		seen = set()
		for h in sorted(public[sh["c"]], key=lambda x: x["d"]):
			doc.append("holidays", {"holiday_date": h["d"], "description": h["name"], "weekly_off": 0})
			seen.add(h["d"])
		off = {i for i in range(7) if i not in sh["days"]}
		for d in days(doc.from_date, doc.to_date):
			if dow(d) in off and str(d) not in seen:
				doc.append("holidays", {"holiday_date": d, "description": WEEKDAY[dow(d)], "weekly_off": 1})
		doc.holidays.sort(key=lambda r: getdate(r.holiday_date))
		doc.insert(ignore_permissions=True)
	for c in COMPANY_IDS:
		office = next(s for s in hm()["SHIFTS"] if s["c"] == c and s["id"].endswith("OFF"))
		frappe.db.set_value("Company", company(c), "default_holiday_list", holiday_list_name(office))


def shift_name(sh):
	return f"{sh['name']} - {sh['c']}"


def shift_types():
	slots = {s["id"]: s for s in hm()["TIME_SLOTS"]}
	for sh in hm()["SHIFTS"]:
		sl = slots[sh["slot"]]
		ensure("Shift Type", shift_name(sh), {
			"start_time": sl["start"] + ":00", "end_time": sl["end"] + ":00", "holiday_list": holiday_list_name(sh),
			"enable_auto_attendance": 0, "color": "Orange",
			"late_entry_grace_period": sl["grace"], "enable_late_entry_marking": 1,
		}, set_name=True)


def leave_types():
	paid = hm()["PAID_LEAVE"]
	for k, name in LEAVE_TYPE.items():
		ensure("Leave Type", name, {
			"leave_type_name": name, "is_lwp": 0 if paid[k] else 1, "allow_negative": 1,
			"include_holiday": 0, "is_carry_forward": 1 if k == "Annual" else 0,
			"max_leaves_allowed": 30 if k == "Annual" else 0,
		})
	for name in ("Casual Leave", "Compensatory Off", "Privilege Leave", "Leave Without Pay", "Sick Leave"):
		if name not in LEAVE_TYPE.values():
			try_delete("Leave Type", name)


def expense_claim_types():
	for cat in hm()["CLAIM_CATEGORIES"]:
		name = cat["name"]
		if frappe.db.exists("Expense Claim Type", name):
			continue
		doc = frappe.new_doc("Expense Claim Type")
		doc.expense_type = name
		doc.description = f"Demo category · posts to {cat['account']}" + (" · VAT recoverable" if cat["vat"] else "")
		for c in COMPANY_IDS:
			doc.append("accounts", {"company": company(c), "default_account": acc(cat["account"], c)})
		doc.insert(ignore_permissions=True)


def salary_components():
	for name, (abbr, kind, account, liability) in COMPONENTS.items():
		if frappe.db.exists("Salary Component", name):
			doc = frappe.get_doc("Salary Component", name)
			if doc.type != kind:
				continue
		else:
			doc = frappe.new_doc("Salary Component")
			doc.salary_component = name
		doc.salary_component_abbr = abbr
		doc.type = kind
		doc.depends_on_payment_days = 0
		doc.is_tax_applicable = 0
		doc.remove_if_zero_valued = 1
		doc.description = {"Social Insurance": "GPSSA (UAE), GOSI (KSA), GRSIA (Qatar) employee share for nationals",
						   "Employer Social Insurance": "Employer share of GPSSA / GOSI / GRSIA",
						   "End of Service Gratuity": "Monthly end-of-service accrual for expatriates"}.get(name)
		doc.set("accounts", [])
		for c in COMPANY_IDS:
			row = {"company": company(c), "account": acc(account, c)}
			if liability:
				row["liability_account"] = acc(liability, c)
			doc.append("accounts", row)
		doc.flags.ignore_permissions = True
		doc.save()
	for name in ("Arrear", "Income Tax", "Leave Encashment"):
		try_delete("Salary Component", name)


def structure_name(c):
	return f"LTF Monthly Salary - {c}"


def salary_structures():
	"""One structure per company. Amounts come from each employee's pay (see payroll()), so the
	structure lists the components with no formula."""
	for c in COMPANY_IDS:
		name = structure_name(c)
		if frappe.db.exists("Salary Structure", name):
			continue
		doc = frappe.new_doc("Salary Structure")
		doc.name = name
		doc.company = company(c)
		doc.currency = D.currency(c)
		doc.is_active = "Yes"
		doc.payroll_frequency = "Monthly"
		doc.payment_account = acc("1120", c)
		for comp, (abbr, kind, *_x) in COMPONENTS.items():
			field = {"Earning": "earnings", "Deduction": "deductions", "Employer Contribution": "employer_contributions"}[kind]
			if not doc.meta.has_field(field):
				continue
			doc.append(field, {"salary_component": comp, "abbr": abbr, "amount": 0, "amount_based_on_formula": 0})
		doc.insert(set_name=name, ignore_permissions=True)
		doc.submit()


def dob(e):
	"""The demo has no birth dates; derive a stable one (employees joined in their late twenties)."""
	n = sum(ord(ch) for ch in e["id"])
	return date(int(e["joined"][:4]) - 27 - n % 9, 1 + n % 12, 1 + n % 27)


def employees():
	shifts = {s["id"]: s for s in hm()["SHIFTS"]}
	groups = {g["id"]: g for g in hm()["PAYROLL_GROUPS"]}
	users = {u["name"]: u["email"] for u in D.state()["users"]}
	for e in hs()["employees"]:
		if frappe.db.exists("Employee", e["id"]):
			continue
		sh = shifts[e["shift"]]
		user = users[e["name"]] if e["name"] in users and frappe.db.exists("User", users[e["name"]]) else None
		make_employee(e, shift_name(sh), holiday_list_name(sh), f"{e['group']} · {groups[e['group']]['name']}", user)
		stamp("Employee", e["id"], None, e["joined"])


def employee_values(e, shift_type, holiday_list, group_label, cost_center=None):
	"""The Employee fields of one demo employee (engine Employee record)."""
	first, _sp, last = e["name"].partition(" ")
	return {
		"first_name": first, "last_name": last, "employee_name": e["name"], "gender": {"M": "Male", "F": "Female"}[e["gender"]],
		"date_of_birth": dob(e), "date_of_joining": e["joined"], "company": company(e["c"]),
		"status": "Active" if e.get("active", True) and not e.get("left") else "Left", "relieving_date": e.get("left"),
		"department": f"{DEPARTMENT.get(e['dept'], e['dept'])} - {e['c']}", "designation": e["designation"],
		"payroll_cost_center": cost_center or D.cost_centre(e["cc"]), "holiday_list": holiday_list, "default_shift": shift_type,
		"company_email": e["email"], "prefered_contact_email": "Company Email", "cell_number": e.get("phone"),
		"salary_mode": "Bank", "bank_name": D.masters()["COMPANIES"][e["c"]].get("bank"), "bank_ac_no": e.get("iban"),
		"iban": valid_iban(e.get("iban")), "valid_upto": e.get("passportExpiry"), "ctc": flt(fixed_pay(e) * 12), "salary_currency": D.currency(e["c"]),
		"ltf_nationality": e["nationality"], "ltf_national_id": e.get("idNo"), "ltf_id_expiry": e.get("idExpiry"),
		"ltf_payroll_group": group_label, "employment_type": "Full-time",
		"create_user_permission": 0,
	}


def make_employee(e, shift_type, holiday_list, group_label, user_id=None, cost_center=None):
	"""Inserts one employee under the demo's id (EMP-AE-001)."""
	doc = frappe.new_doc("Employee")
	values = employee_values(e, shift_type, holiday_list, group_label, cost_center)
	meta = doc.meta
	for k, v in values.items():
		if meta.has_field(k) or k == "employee_name":
			doc.set(k, v)
	if user_id:
		doc.user_id = user_id
	doc.flags.ignore_permissions = True
	doc.insert(set_name=e["id"])
	return doc


def valid_iban(raw):
	"""The demo's IBANs are placeholders; keep the country, bank and account digits and set valid check digits."""
	if not raw:
		return None
	s = "".join(ch for ch in raw.replace("(demo)", "") if ch.isalnum()).upper()
	country, bban = s[:2], s[4:]
	digits = "".join(str(ord(ch) - 55) if ch.isalpha() else ch for ch in bban + country + "00")
	return f"{country}{98 - int(digits) % 97:02d}{bban}"


def holiday_assignments():
	"""HRMS v16 resolves holiday lists through Holiday List Assignments: the office list for each
	company, and each employee's shift list from 2026 (or their joining date)."""
	shifts = {s["id"]: s for s in hm()["SHIFTS"]}
	todo = []
	for c in COMPANY_IDS:
		office = next(s for s in hm()["SHIFTS"] if s["c"] == c and s["id"].endswith("OFF"))
		todo.append(("Company", company(c), holiday_list_name(office), f"{YEAR}-01-01"))
	for e in hs()["employees"]:
		todo.append(("Employee", e["id"], holiday_list_name(shifts[e["shift"]]), max(e["joined"], f"{YEAR}-01-01")))
	for applicable_for, assigned_to, holiday_list, from_date in todo:
		if frappe.db.exists("Holiday List Assignment", {"assigned_to": assigned_to, "docstatus": 1}):
			continue
		make_holiday_assignment(applicable_for, assigned_to, holiday_list, from_date)


def make_holiday_assignment(applicable_for, assigned_to, holiday_list, from_date):
	doc = frappe.new_doc("Holiday List Assignment")
	doc.applicable_for = applicable_for
	doc.assigned_to = assigned_to
	doc.holiday_list = holiday_list
	doc.from_date = from_date
	doc.flags.ignore_permissions = True
	doc.insert()
	doc.submit()
	return doc


def fixed_pay(e):
	return flt(e["basic"] + e["housing"] + e["transport"] + e["other"], 2)


def salary_assignments():
	for e in hs()["employees"]:
		if frappe.db.exists("Salary Structure Assignment", {"employee": e["id"], "docstatus": 1}):
			continue
		make_salary_assignment(e, max(e["joined"], f"{YEAR}-01-01"))


def make_salary_assignment(e, from_date):
	"""The employee's pay from this date: basic as the base, the allowances as the variable."""
	doc = frappe.new_doc("Salary Structure Assignment")
	doc.employee = e["id"]
	doc.salary_structure = structure_name(e["c"])
	doc.company = company(e["c"])
	doc.currency = D.currency(e["c"])
	doc.from_date = from_date
	doc.base = e["basic"]
	doc.variable = flt(e["housing"] + e["transport"] + e["other"])
	doc.payroll_payable_account = acc("2450", e["c"])
	doc.flags.ignore_permissions = True
	doc.insert()
	doc.submit()
	return doc


def allowance(e, kind):
	"""The demo's default yearly leave allowance."""
	years = YEAR - int(e["joined"][:4])
	c = e["c"]
	if kind == "Annual":
		return 22 if c == "AE" else (21 if c == "SA" else 18) + (5 if years >= 5 else 0)
	return {"Sick": 15, "Emergency": 5, "Hajj": 10 if years >= 2 else 0}.get(kind, 0)


def leave_allocations():
	custom = hs().get("allowance") or {}
	for e in hs()["employees"]:
		for kind, lt in LEAVE_TYPE.items():
			if kind == "Unpaid":
				continue
			days_ = custom.get(f"{e['id']}|{YEAR}|{kind}", allowance(e, kind))
			if not days_ or frappe.db.exists("Leave Allocation", {"employee": e["id"], "leave_type": lt, "docstatus": 1}):
				continue
			make_leave_allocation(e, lt, max(e["joined"], f"{YEAR}-01-01"), f"{YEAR}-12-31", days_)


def make_leave_allocation(e, leave_type, from_date, to_date, days_, description="Yearly allowance (demo policy)"):
	doc = frappe.new_doc("Leave Allocation")
	doc.employee = e["id"]
	doc.leave_type = leave_type
	doc.company = company(e["c"])
	doc.from_date = from_date
	doc.to_date = to_date
	doc.new_leaves_allocated = days_
	doc.description = description
	doc.flags.ignore_permissions = True
	doc.insert()
	doc.submit()
	return doc


# ---------------------------------------------------------------------------------------------
# leave, attendance


def leave_applications():
	for lv in sorted(hs()["leaves"], key=lambda x: (x["from"], x["no"])):
		if frappe.db.exists("Leave Application", lv["no"]):
			continue
		doc = leave_application_doc(lv)
		doc.leave_approver = user_of(lv["decidedBy"]) if lv.get("decidedBy") and frappe.db.exists("User", user_of(lv["decidedBy"])) else None
		try:
			doc.insert(set_name=lv["no"])
			if lv["status"] == "Approved":
				doc.submit()
			stamp("Leave Application", lv["no"], lv.get("by"), lv.get("applied"))
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			log("   failed leave", lv["no"], traceback.format_exc().strip().splitlines()[-1][:200])


def leave_application_doc(lv):
	"""A new (unsaved) Leave Application for an engine LeaveReq: open, or approved when the demo approved it."""
	doc = frappe.new_doc("Leave Application")
	doc.employee = lv["emp"]
	doc.leave_type = LEAVE_TYPE.get(lv["type"], lv["type"])
	doc.company = company(lv["c"])
	doc.from_date, doc.to_date = lv["from"], lv["to"]
	doc.description = lv.get("reason")
	doc.posting_date = lv.get("applied") or lv["from"]
	doc.status = "Approved" if lv["status"] == "Approved" else "Open"
	doc.leave_approver = None
	doc.follow_via_email = 0
	doc.flags.ignore_permissions = True
	return doc


_HASH_SEED = 2166136261


def js_hash(s):
	"""The demo's string hash (FNV-1a with a murmur finaliser), in unsigned 32-bit arithmetic."""
	x = _HASH_SEED
	for ch in s:
		x ^= ord(ch)
		x = (x * 16777619) & 0xFFFFFFFF
	x ^= x >> 16
	x = (x * 0x85EBCA6B) & 0xFFFFFFFF
	x ^= x >> 13
	x = (x * 0xC2B2AE35) & 0xFFFFFFFF
	x ^= x >> 16
	return x / 4294967296


def to_min(t):
	return int(t[:2]) * 60 + int(t[3:5])


def to_time(m):
	return f"{m // 60:02d}:{m % 60:02d}"


def day_attendance(e, d, sh, sl, holidays, leaves):
	"""One day of the demo's simulated attendance (see dayAttendance in the demo's HR engine)."""
	ds = str(d)
	if ds < e["joined"] or (e.get("left") and ds > e["left"]):
		return None
	mark = hs()["att"].get(f"{e['id']}|{ds}")
	if mark:
		late = max(0, to_min(mark["in"]) - to_min(sl["start"]) - sl["grace"]) if mark.get("in") else 0
		return {"status": mark["status"], "in": mark.get("in"), "out": mark.get("out"), "late": late if mark["status"] == "Late" else 0, "note": mark.get("note"), "by": mark.get("by")}
	if (e["c"], ds) in holidays:
		return {"status": "Holiday"}
	if dow(d) not in sh["days"]:
		return {"status": "Weekend"}
	if any(l["from"] <= ds <= l["to"] for l in leaves.get(e["id"], [])):
		return {"status": "On Leave"}
	if ds > TODAY:
		return None
	r, r2, r3 = js_hash(f"{e['id']}|{ds}"), js_hash(f"{ds}|{e['id']}"), js_hash(f"{e['id']}{ds}x")
	if r < 0.008 and e["group"].endswith("OPS"):
		return {"status": "Absent"}
	start, end = to_min(sl["start"]), to_min(sl["end"])
	late_in = r < 0.09
	in_m = start + sl["grace"] + 1 + int(r2 * 40) if late_in else start - 15 + int(r2 * (15 + sl["grace"]))
	out_m = end + int(r3 * 35)
	return {"status": "Late" if late_in else "Present", "in": to_time(in_m), "out": None if ds == TODAY else to_time(out_m),
			"late": in_m - start - sl["grace"] if late_in else 0}


def attendance():
	shifts = {s["id"]: s for s in hm()["SHIFTS"]}
	slots = {s["id"]: s for s in hm()["TIME_SLOTS"]}
	holidays = {(h["c"], h["d"]) for h in hs()["holidays"]}
	leaves = defaultdict(list)
	for lv in hs()["leaves"]:
		if lv["status"] == "Approved":
			leaves[lv["emp"]].append(lv)
	existing = {(r.employee, str(r.attendance_date)) for r in frappe.get_all("Attendance", {"docstatus": ["<", 2]}, ["employee", "attendance_date"])}
	n = 0
	for e in hs()["employees"]:
		sh = shifts[e["shift"]]
		sl = slots[sh["slot"]]
		for d in days(f"{YEAR}-01-01", TODAY):
			if (e["id"], str(d)) in existing:
				continue
			a = day_attendance(e, d, sh, sl, holidays, leaves)
			if not a or a["status"] in ("Holiday", "Weekend", "On Leave"):
				continue
			doc = attendance_doc(e, d, a, shift_name(sh), sl["breakMin"])
			doc.insert()
			doc.submit()
			if a.get("by"):
				stamp("Attendance", doc.name, a["by"], str(d))
			n += 1
			if n % 300 == 0:
				frappe.db.commit()
				log(f"   attendance {n} ({e['id']} {d})")
	log(f"   attendance records made: {n}")


def attendance_values(d, a, break_min):
	"""Attendance fields for one engine day {status, in, out}: status, late entry, punches and hours worked."""
	v = {
		"status": {"Late": "Present", "Half Day": "Half Day"}.get(a["status"], a["status"]),
		"late_entry": 1 if a["status"] == "Late" else 0,
		"in_time": f"{d} {a['in']}:00" if a.get("in") else None,
		"out_time": f"{d} {a['out']}:00" if a.get("out") else None,
		"working_hours": 0,
	}
	if a.get("in") and a.get("out"):
		v["working_hours"] = flt(max(0, to_min(a["out"]) - to_min(a["in"]) - break_min) / 60, 2)
	return v


def attendance_doc(e, d, a, shift_type, break_min):
	"""A new (unsaved) Attendance for one day of the engine's attendance."""
	doc = frappe.new_doc("Attendance")
	doc.employee = e["id"]
	doc.company = company(e["c"])
	doc.attendance_date = d
	doc.shift = shift_type
	v = attendance_values(d, a, break_min)
	doc.status = v["status"]
	doc.late_entry = v["late_entry"]
	if v["in_time"]:
		doc.in_time = v["in_time"]
	if v["out_time"]:
		doc.out_time = v["out_time"]
		doc.working_hours = v["working_hours"]
	doc.flags.ignore_permissions = True
	return doc


# ---------------------------------------------------------------------------------------------
# claims, advances, payroll inputs


def expense_claims():
	emps = emp_by_id()
	for x in sorted(hs()["claims"], key=lambda r: (r.get("posted") or r["d"], r["no"])):
		if frappe.db.exists("Expense Claim", x["no"]):
			continue
		doc = expense_claim_doc(x, D.cost_centre(emps[x["emp"]]["cc"]))
		try:
			doc.insert(set_name=x["no"])
			if x["status"] != "Pending":
				doc.submit()
			stamp("Expense Claim", x["no"], x.get("by"), x["d"])
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			log("   failed claim", x["no"], traceback.format_exc().strip().splitlines()[-1][:200])


def expense_claim_doc(x, cost_center):
	"""A new (unsaved) Expense Claim for an engine ClaimRec: one expense line, recoverable VAT as a tax row,
	payable to the employee through 2450 Salaries Payable."""
	c = x["c"]
	doc = frappe.new_doc("Expense Claim")
	doc.employee = x["emp"]
	doc.company = company(c)
	doc.posting_date = x.get("posted") or x["d"]
	doc.currency = D.currency(c)
	doc.exchange_rate = 1
	doc.payable_account = acc("2450", c)
	doc.cost_center = cost_center
	doc.approval_status = "Draft" if x["status"] in ("Pending", "Returned", "Cancelled") else "Approved"
	doc.expense_approver = None
	doc.remark = x.get("desc")
	doc.append("expenses", {
		"expense_date": x["d"], "expense_type": x["category"], "description": x.get("desc"),
		"amount": x["net"], "sanctioned_amount": x["net"], "cost_center": cost_center,
		"default_account": acc(x["account"], c),
	})
	if flt(x.get("vat")):
		doc.append("taxes", {"account_head": acc("1400", c), "description": "Recoverable VAT", "rate": 0,
							 "tax_amount": x["vat"], "cost_center": cost_center})
	doc.flags.ignore_permissions = True
	return doc


def advance_purpose(x):
	"""Employee Advance purpose: the engine's kind, reason and recovery plan (ltf_state.hr reads them back)."""
	return f"{x['kind']}: {x['reason']} ({x['instalments']} instalment{'s' if x['instalments'] != 1 else ''} from {x['startYm']})"


def employee_advance_doc(x):
	"""A new (unsaved) Employee Advance for an engine LoanRec."""
	c = x["c"]
	doc = frappe.new_doc("Employee Advance")
	doc.employee = x["emp"]
	doc.company = company(c)
	doc.posting_date = x["applied"]
	doc.purpose = advance_purpose(x)
	doc.advance_amount = x["amount"]
	doc.currency = D.currency(c)
	doc.exchange_rate = 1
	doc.advance_account = acc("1450", c)
	doc.mode_of_payment = "Cash" if (x.get("voucher") or {}).get("account") == "1110" else "Bank Transfer"
	doc.repay_unclaimed_amount_from_salary = 1
	doc.flags.ignore_permissions = True
	return doc


def make_advance_payment(x, v):
	"""The Cash Advance / Loan Voucher (LNV-...): a payment entry paying the advance from cash or bank."""
	from hrms.overrides.employee_payment_entry import get_payment_entry_for_employee

	pe = get_payment_entry_for_employee("Employee Advance", x["no"], bank_account=acc(v["account"], x["c"]))
	pe.posting_date = v["d"]
	pe.reference_no = v["no"]
	pe.reference_date = v["d"]
	pe.remarks = f"{x['kind']} paid to {x['emp']}: {x['reason']}"
	pe.flags.ignore_permissions = True
	pe.insert(set_name=v["no"])
	pe.submit()
	return pe


def advances():
	"""Cash advances and staff loans: an Employee Advance each, paid by a payment entry (LNV-...)
	and recovered through payroll (Additional Salary, see additional_salaries())."""
	for x in hs()["loans"]:
		c = x["c"]
		if not frappe.db.exists("Employee Advance", x["no"]):
			doc = employee_advance_doc(x)
			doc.insert(set_name=x["no"])
			if x["status"] != "Pending":
				doc.submit()
			stamp("Employee Advance", x["no"], x.get("by"), x["applied"])
		v = x.get("voucher")
		if v and not frappe.db.exists("Payment Entry", v["no"]):
			make_advance_payment(x, v)
			stamp("Payment Entry", v["no"], v.get("by"), v["d"])
		frappe.db.commit()


def payrun_month():
	"""payrun number -> its month (yyyy-mm)."""
	return {p["no"]: p["ym"] for p in hs()["payruns"]}


def payroll_date(ym, d=None):
	first = getdate(f"{ym}-01")
	last = get_last_day(first)
	if d and first <= getdate(d) <= last:
		return getdate(d)
	return min(last, first + timedelta(days=24))


# Payroll inputs as Additional Salary rows: (name, employee, company id, salary component, amount, payrun, date,
# by, remark, (ref doctype, ref name)). One builder per engine record kind.


def overtime_row(x):
	return (x["no"], x["emp"], x["c"], "Overtime", x["amount"], x.get("payrun"), x["d"], x.get("by"),
			f"{x['hours']} h {x['kind'].lower()} overtime at {x['rate']}x" + (f": {x['reason']}" if x.get("reason") else ""), None)


def production_row(x):
	return (x["no"], x["emp"], x["c"], "Production Wages", x["amount"], x.get("payrun"), x["d"], x.get("by"),
			f"{x['task']}: {x['units']} x {x['rate']}", None)


def addition_row(x):
	return (x["no"], x["emp"], x["c"], ADDITION_COMPONENT[x["kind"]], x["amount"], x.get("payrun"), f"{x['ym']}-15", x.get("by"),
			x.get("note") or x["kind"], None)


def deduction_row(x, component=None):
	return (x["no"], x["emp"], x["c"], component or DEDUCTION_COMPONENT[x["reason"]], x["amount"], x.get("payrun"), x.get("d") or f"{x['ym']}-15",
			x.get("by"), x["reason"], None)


def claim_row(x):
	"""The reimbursement of an approved expense claim with the next salary (REIMB-<claim>)."""
	return (f"REIMB-{x['no']}", x["emp"], x["c"], "Expense Reimbursement", x["total"], x.get("payrun"),
			x.get("posted") or x["d"], x.get("by"), f"Reimbursement of expense claim {x['no']}", ("Expense Claim", x["no"]))


def loan_rows(x):
	"""The recovery instalments of a paid advance or loan (<loan>-<yyyy-mm>)."""
	return [(f"{x['no']}-{s['ym']}", x["emp"], x["c"], "Advance & Loan Recovery", s["amount"], s.get("payrun"), f"{s['ym']}-01",
			 x.get("by"), f"{x['kind']} {x['no']} instalment {s['ym']}", ("Employee Advance", x["no"])) for s in x["schedule"]]


def additional_salary_doc(row, ym):
	"""A new (unsaved) Additional Salary for one input row, paid in month ym."""
	name, emp, c, comp, amount, payrun, d, by, remark, ref = row
	doc = frappe.new_doc("Additional Salary")
	doc.employee = emp
	doc.company = company(c)
	doc.salary_component = comp
	doc.amount = amount
	doc.currency = D.currency(c)
	doc.payroll_date = payroll_date(ym, d)
	doc.overwrite_salary_structure_amount = 0
	doc.deduct_full_tax_on_selected_payroll_date = 0
	if ref and ref[0] == "Employee Advance":
		doc.ref_doctype, doc.ref_docname = ref
	if doc.meta.has_field("remarks"):
		doc.remarks = remark
	doc.flags.ignore_permissions = True
	return doc


def additional_salaries():
	runs = payrun_month()
	rows = []
	for x in hs()["overtime"]:
		rows.append(overtime_row(x))
	for x in hs()["production"]:
		rows.append(production_row(x))
	for x in hs()["additions"]:
		rows.append(addition_row(x))
	for x in hs()["deductions"]:
		rows.append(deduction_row(x))
	for x in hs()["claims"]:
		if x["status"] in ("Paid", "Approved"):
			rows.append(claim_row(x))
	for x in hs()["loans"]:
		if x["status"] not in ("Disbursed", "Closed"):
			continue
		rows += loan_rows(x)
	n = 0
	for row in rows:
		name, emp, c, comp, amount, payrun, d, by, remark, ref = row
		if frappe.db.exists("Additional Salary", name):
			continue
		ym = runs.get(payrun) or str(d)[:7]
		doc = additional_salary_doc(row, ym)
		try:
			doc.insert(set_name=name)
			doc.submit()
			stamp("Additional Salary", name, by, str(d))
			n += 1
			if n % 100 == 0:
				frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			log("   failed additional salary", name, traceback.format_exc().strip().splitlines()[-1][:200])
	log(f"   additional salaries made: {n}")


# ---------------------------------------------------------------------------------------------
# payroll


def payroll(only=None):
	"""Each demo payrun becomes a Payroll Entry with the demo's salary slips, posted and paid."""
	emps = emp_by_id()
	for run in sorted(hs()["payruns"], key=lambda p: (p["d"], p["no"])):
		if only and run["no"] not in only.split(","):
			continue
		if run["status"] in ("Draft", "Cancelled"):
			continue
		try:
			payrun(run, emps)
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			log("   failed payrun", run["no"], "\n", traceback.format_exc())


def payrun(run, emps):
	c = run["c"]
	name = run["no"]
	if frappe.db.exists("Payroll Entry", name):
		pe = frappe.get_doc("Payroll Entry", name)
	else:
		pe = payroll_entry_doc(run, emps)
		pe.insert(set_name=name)
	if pe.docstatus == 0:
		pe.submit()  # creates the draft salary slips (with the month's additional salaries)
		stamp("Payroll Entry", name, run.get("by"), run["d"])

	slips = {r.employee: r.name for r in frappe.get_all("Salary Slip", {"payroll_entry": name, "docstatus": ["<", 2]}, ["name", "employee"])}
	drafts = []
	for sl in run["slips"]:
		ss = frappe.get_doc("Salary Slip", slips[sl["emp"]])
		if ss.docstatus == 0:
			fill_slip(ss, sl, run)
			drafts.append(ss)
	if len(slips) != len(run["slips"]):
		raise Exception(f"{name}: {len(slips)} salary slips made for {len(run['slips'])} employees · {pe.error_message or ''}")
	if drafts:
		submit_payroll(pe, drafts)

	paid = run.get("paid")
	if paid and not frappe.db.exists("Journal Entry", paid["vn"]):
		salary_bank_entry(pe, run, paid)
		stamp("Journal Entry", paid["vn"], paid.get("by"), paid["d"])

	social = run.get("social")
	if social and not frappe.db.exists("Journal Entry", social["vn"]):
		social_entry(run, social)
		stamp("Journal Entry", social["vn"], social.get("by"), social["d"])
	log(f"   payrun {name}: {len(run['slips'])} slips")


def payroll_entry_doc(run, emps, payment_account=None, head_office=None):
	"""A new (unsaved) Payroll Entry for an engine Payrun: the month, and the employees of its slips
	(emps: employee id -> engine Employee)."""
	c = run["c"]
	first = getdate(f"{run['ym']}-01")
	last = get_last_day(first)
	pe = frappe.new_doc("Payroll Entry")
	pe.company = company(c)
	pe.posting_date = run["d"]
	pe.payroll_frequency = "Monthly"
	pe.start_date, pe.end_date = first, last
	pe.currency = D.currency(c)
	pe.exchange_rate = 1
	pe.payroll_payable_account = acc("2450", c)
	pe.cost_center = head_office or D.head_office(c)
	pe.payment_account = payment_account or acc((run.get("paid") or {}).get("account") or "1120", c)
	pe.validate_attendance = 0
	for sl in run["slips"]:
		e = emps[sl["emp"]]
		pe.append("employees", {"employee": sl["emp"], "employee_name": e["name"], "department": f"{DEPARTMENT.get(e['dept'], e['dept'])} - {c}",
								"designation": e["designation"]})
	pe.flags.ignore_permissions = True
	return pe


def submit_payroll(pe, drafts):
	"""Submits the filled draft slips and posts the payroll accrual (and employer contribution) journals."""
	# as hrms' submit_salary_slips_for_employees, without swallowing errors
	frappe.flags.via_payroll_entry = True
	try:
		for ss in drafts:
			ss.submit()
	finally:
		frappe.flags.via_payroll_entry = False
	pe.reload()
	pe.make_accrual_jv_entry(drafts)
	pe.db_set({"salary_slips_submitted": 1, "status": "Submitted", "error_message": ""})


def salary_bank_entry(pe, run, paid, rebuild_search=True):
	"""The WPS salary transfer: the payroll entry's bank entry, renamed to the engine's voucher (SPAY-...)."""
	pe.reload()
	je = pe.make_bank_entry()
	if not je:
		raise Exception(f"{run['no']}: no bank entry made")
	je = frappe.get_doc("Journal Entry", je.name) if not isinstance(je, frappe.model.document.Document) else je
	old = je.name
	je.posting_date = paid["d"]
	je.cheque_no = f"WPS {run['ym']}"
	je.cheque_date = paid["d"]
	je.title = f"Salaries {run['ym']} · WPS transfer"
	je.save(ignore_permissions=True)
	frappe.rename_doc("Journal Entry", old, paid["vn"], force=True, rebuild_search=rebuild_search)
	je = frappe.get_doc("Journal Entry", paid["vn"])
	je.flags.ignore_permissions = True
	je.submit()
	return je


def social_entry(run, social, head_office=None):
	"""The social insurance / pension payment of a payrun (SIP-...): Dr contributions payable, Cr bank."""
	c = run["c"]
	amount = flt(sum(flt(s["si"]) + flt(s["employerSi"]) for s in run["slips"]), 2)
	scheme = hm()["SOCIAL"][c]["scheme"]
	je = frappe.new_doc("Journal Entry")
	je.company = company(c)
	je.voucher_type = "Bank Entry"
	je.posting_date = social["d"]
	je.cheque_no = f"{scheme} {run['ym']}"
	je.cheque_date = social["d"]
	je.title = f"{scheme} contribution {run['ym']}"
	je.user_remark = f"{scheme} contributions for {run['ym']} (payroll {run['no']})"
	je.append("accounts", {"account": acc("2460", c), "debit_in_account_currency": amount, "cost_center": head_office or D.head_office(c)})
	je.append("accounts", {"account": acc(social["account"], c), "credit_in_account_currency": amount, "cost_center": head_office or D.head_office(c)})
	je.flags.ignore_permissions = True
	je.insert(set_name=social["vn"])
	je.submit()
	return je


def fill_slip(ss, sl, run, keep=None):
	"""Put the demo slip's fixed pay, loss of pay, social insurance and employer contributions on the
	draft slip; the month's overtime, production wages, additions, recoveries, loan instalments and
	claim reimbursements are already on it as additional salary (keep: the additional salaries to keep,
	None for all of them)."""
	ss.posting_date = run["d"]
	keep_e = [r for r in ss.earnings if r.additional_salary and (keep is None or r.additional_salary in keep)]
	keep_d = [r for r in ss.deductions if r.additional_salary and (keep is None or r.additional_salary in keep)]
	ss.set("earnings", [])
	ss.set("deductions", [])
	ss.set("employer_contributions", [])
	for comp, v in (("Basic", sl["basic"]), ("Housing Allowance", sl["housing"]), ("Transport Allowance", sl["transport"]), ("Other Allowance", sl["other"])):
		if flt(v):
			ss.append("earnings", {"salary_component": comp, "abbr": COMPONENTS[comp][0], "amount": v, "default_amount": v})
	for r in keep_e:
		ss.append("earnings", r.as_dict(no_default_fields=True))
	for comp, v in (("Loss of Pay", sl["lop"]), ("Social Insurance", sl["si"])):
		if flt(v):
			ss.append("deductions", {"salary_component": comp, "abbr": COMPONENTS[comp][0], "amount": v, "default_amount": v})
	for r in keep_d:
		ss.append("deductions", r.as_dict(no_default_fields=True))
	for comp, v in (("Employer Social Insurance", sl["employerSi"]), ("End of Service Gratuity", sl["gratuity"])):
		if flt(v):
			ss.append("employer_contributions", {"salary_component": comp, "abbr": COMPONENTS[comp][0], "amount": v, "default_amount": v})
	ss.flags.ignore_permissions = True
	ss.save()
	if abs(flt(ss.net_pay) - flt(sl["net"])) > 0.01:
		log(f"   ! {ss.name} {sl['emp']} net {ss.net_pay} vs demo {sl['net']} "
			f"(earn {[(r.salary_component, r.amount) for r in ss.earnings]}, ded {[(r.salary_component, r.amount) for r in ss.deductions]})")


def claims_paid():
	"""Claims reimbursed with salaries are paid: the payroll's bank entry paid them."""
	for x in hs()["claims"]:
		if x["status"] == "Paid" and frappe.db.exists("Expense Claim", x["no"]):
			mark_claim_paid(x["no"], x["total"])


def mark_claim_paid(no, total):
	frappe.db.set_value("Expense Claim", no, {"status": "Paid", "total_amount_reimbursed": total}, update_modified=False)


# ---------------------------------------------------------------------------------------------
# check


def compare(c=None):
	"""HR ledger balances (2026) against the demo's."""
	codes = ("1450", "2450", "2460", "2470", "6100", "6110", "6120", "1400", "6300", "6400", "6500", "6800", "1110", "1120")
	vts = {"Payroll Entry", "Salary Payment", "Expense Claim", "Employee Loan"}
	for co in [c] if c else COMPANY_IDS:
		demo = defaultdict(float)
		for g in D.state()["gl"]:
			if g["c"] == co and g["vt"] in vts and g["a"] in codes:
				demo[g["a"]] += g["dr"] - g["cr"]
		rows = frappe.db.sql(
			"""select acc.account_number num, sum(gle.debit - gle.credit) amt from `tabGL Entry` gle
			join `tabAccount` acc on acc.name = gle.account
			where gle.is_cancelled = 0 and gle.company = %s and gle.posting_date >= '2026-01-01'
			and (gle.voucher_type in ('Expense Claim') or (gle.voucher_type = 'Payment Entry' and gle.voucher_no like 'LNV-%%') or (gle.voucher_type = 'Journal Entry' and gle.voucher_no in (
				select name from `tabJournal Entry` where docstatus = 1 and (name like 'SPAY-%%' or name like 'SIP-%%' or name like 'LNV-%%'
				or name in (select journal_entry from `tabSalary Slip` where docstatus = 1)
				or user_remark like 'Employer contribution accrual%%'))))
			group by acc.account_number""",
			company(co), as_dict=True,
		)
		ours = {r.num: flt(r.amt) for r in rows}
		print(f"== {co}")
		for code in codes:
			a, b = flt(demo.get(code), 2), flt(ours.get(code), 2)
			flag = "" if abs(a - b) < 0.05 else "   <<<"
			if a or b:
				print(f"   {code}: demo {a:>14,.2f}  frappe {b:>14,.2f}{flag}")


def verify_attendance():
	"""The ported attendance simulation gives the demo slips' late and loss-of-pay days."""
	shifts = {s["id"]: s for s in hm()["SHIFTS"]}
	slots = {s["id"]: s for s in hm()["TIME_SLOTS"]}
	holidays = {(h["c"], h["d"]) for h in hs()["holidays"]}
	leaves = defaultdict(list)
	for lv in hs()["leaves"]:
		if lv["status"] == "Approved":
			leaves[lv["emp"]].append(lv)
	paid = hm()["PAID_LEAVE"]
	emps = emp_by_id()
	ok = bad = 0
	for run in hs()["payruns"]:
		for sl in run["slips"]:
			e = emps[sl["emp"]]
			sh = shifts[e["shift"]]
			first = getdate(f"{run['ym']}-01")
			late = absent = unpaid = 0
			for d in days(first, get_last_day(first)):
				a = day_attendance(e, d, sh, slots[sh["slot"]], holidays, leaves)
				if not a:
					continue
				late += a["status"] == "Late"
				absent += a["status"] == "Absent"
				if a["status"] == "On Leave":
					lv = next(l for l in leaves[e["id"]] if l["from"] <= str(d) <= l["to"])
					unpaid += not paid[lv["type"]]
			if late == sl["late"] and absent + unpaid == sl["lopDays"]:
				ok += 1
			else:
				bad += 1
				if bad <= 5:
					print("mismatch", run["no"], sl["emp"], "late", late, sl["late"], "lop", absent + unpaid, sl["lopDays"])
	print("slips matching:", ok, "mismatching:", bad)
