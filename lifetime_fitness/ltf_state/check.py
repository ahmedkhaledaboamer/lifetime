"""Checks the state rebuilt from ERPNext against the demo snapshot it was imported from.

bench --site frontend execute lifetime_fitness.ltf_state.check.docs --kwargs '{"show": 3}'
Prints, per document type and field, how many documents differ, with examples.
"""

import json
from collections import Counter, defaultdict

from frappe.utils import flt


def same(a, b):
	if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
		return abs(flt(a) - flt(b)) < 0.0051
	if isinstance(a, dict) and isinstance(b, dict):
		return set(a) == set(b) and all(same(a[k], b[k]) for k in a)
	if isinstance(a, list) and isinstance(b, list):
		return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
	return a == b


def line_diff(a, b):
	"""Which line fields differ (first difference)."""
	if len(a or []) != len(b or []):
		return f"count {len(a or [])} vs {len(b or [])}"
	for i, (x, y) in enumerate(zip(a, b)):
		for k in sorted(set(x) | set(y)):
			if not same(x.get(k), y.get(k)):
				return f"line{i}.{k}"
	return None


def docs(show=2, types=None, today=None, fields=None):
	from lifetime_fitness.ltf_state.docs import export_docs
	from lifetime_fitness.setup import data as D

	snap = D.state()
	today = today or snap["today"]
	approval_of = {a["docNo"]: a["id"] for a in snap["approvals"]}
	mine = export_docs(today, approval_of)
	want = set(types.split(",")) if types else None
	only = set(fields.split(",")) if fields else None
	theirs = {x["no"]: x for x in snap["docs"]}
	ours = {x["no"]: x for x in mine}
	missing = [n for n in theirs if n not in ours and (not want or theirs[n]["type"] in want)]
	extra = [n for n in ours if n not in theirs and (not want or ours[n]["type"] in want)]
	print(f"demo {len(theirs)} docs, erpnext {len(ours)}; missing {len(missing)} {missing[:8]}; extra {len(extra)} {extra[:8]}")
	diffs = defaultdict(Counter)
	examples = defaultdict(list)
	for no, t in theirs.items():
		o = ours.get(no)
		if not o or (want and t["type"] not in want):
			continue
		for k in sorted(set(t) | set(o)):
			if only and k not in only:
				continue
			a, b = t.get(k), o.get(k)
			if same(a, b):
				continue
			if k == "lines":
				sub = line_diff(a, b)
				label = f"lines:{sub.split('.', 1)[-1] if sub and '.' in sub else sub}"
			else:
				label = k
			diffs[t["type"]][label] += 1
			if len(examples[(t["type"], label)]) < int(show):
				if k == "lines":
					i = sub.split(".")[0][4:] if sub and sub.startswith("line") else None
					a = a[int(i)] if i and i.isdigit() and a else a
					b = b[int(i)] if i and i.isdigit() and b else b
				examples[(t["type"], label)].append((no, a, b))
	for typ, c in sorted(diffs.items()):
		print(f"\n== {typ}")
		for label, n in c.most_common():
			print(f"   {label}: {n}")
			for no, a, b in examples[(typ, label)]:
				print(f"      {no}: demo={json.dumps(a, ensure_ascii=False, default=str)[:300]}")
				print(f"      {' ' * len(no)}  erp ={json.dumps(b, ensure_ascii=False, default=str)[:300]}")
	# order
	pos_t = [n for n in (x["no"] for x in snap["docs"]) if n in ours]
	pos_o = [x["no"] for x in mine if x["no"] in theirs]
	moved = sum(1 for a, b in zip(pos_t, pos_o) if a != b)
	print(f"\norder: {moved} of {len(pos_t)} positions differ")


def ledgers(show=3):
	from lifetime_fitness.ltf_state.ledgers import export_ledgers
	from lifetime_fitness.setup import data as D

	snap = D.state()
	mine = export_ledgers()

	# general ledger: per voucher, the rows as (account, debit, credit, party)
	def vouchers(rows):
		v = defaultdict(Counter)
		for g in rows:
			v[(g["vt"], g["vn"])][(g["a"], round(flt(g["dr"]) - flt(g["cr"]), 2), g.get("party"))] += 1
		return v

	t, o = vouchers(snap["gl"]), vouchers(mine["gl"])
	print(f"GL rows demo {len(snap['gl'])}, erpnext {len(mine['gl'])}; vouchers demo {len(t)}, erpnext {len(o)}")
	print("  vt counts demo:", Counter(g["vt"] for g in snap["gl"]).most_common())
	print("  vt counts erp :", Counter(g["vt"] for g in mine["gl"]).most_common())
	missing = [k for k in t if k not in o]
	extra = [k for k in o if k not in t]
	print(f"  vouchers missing {len(missing)} {missing[:6]}; extra {len(extra)} {extra[:6]}")
	bad = defaultdict(list)
	for k in t:
		if k in o and t[k] != o[k]:
			bad[k[0]].append(k)
	for vt, ks in sorted(bad.items(), key=lambda kv: -len(kv[1])):
		print(f"  {vt}: {len(ks)} vouchers differ")
		for k in ks[:int(show)]:
			print(f"     {k[1]} demo {sorted(t[k].elements())}")
			print(f"     {' ' * len(k[1])} erp  {sorted(o[k].elements())}")
	# extra keys on rows
	for key in ("cc", "remark"):
		dt = Counter(g["vt"] for g in snap["gl"] if g.get(key))
		de = Counter(g["vt"] for g in mine["gl"] if g.get(key))
		print(f"  rows with {key}: demo {dict(dt)} erp {dict(de)}")
	# trial balance per company and account
	tb_t, tb_o = Counter(), Counter()
	for g in snap["gl"]:
		tb_t[(g["c"], g["a"])] += flt(g["dr"]) - flt(g["cr"])
	for g in mine["gl"]:
		tb_o[(g["c"], g["a"])] += flt(g["dr"]) - flt(g["cr"])
	diffs = sorted(((k, round(tb_t[k], 2), round(tb_o[k], 2)) for k in set(tb_t) | set(tb_o) if abs(tb_t[k] - tb_o[k]) > 1), key=lambda x: -abs(x[1] - x[2]))
	print(f"  trial balance accounts off by > 1: {len(diffs)}")
	for k, a, b in diffs[:15]:
		print(f"     {k}: demo {a:,.2f} erp {b:,.2f} diff {b - a:,.2f}")

	# stock ledger: per voucher, qty per item and warehouse
	def moves(rows):
		v = defaultdict(Counter)
		for s in rows:
			v[(s["vt"], s["vn"])][(s["item"], s["wh"])] += flt(s["qty"])
		return v

	t, o = moves(snap["sle"]), moves(mine["sle"])
	print(f"\nSLE rows demo {len(snap['sle'])}, erpnext {len(mine['sle'])}")
	print("  vt counts demo:", Counter(s["vt"] for s in snap["sle"]).most_common())
	print("  vt counts erp :", Counter(s["vt"] for s in mine["sle"]).most_common())
	bad = [k for k in t if {a: round(b, 3) for a, b in t[k].items() if b} != {a: round(b, 3) for a, b in o.get(k, {}).items() if b}]
	print(f"  vouchers with different quantities: {len(bad)} {bad[:5]}")
	ts = {(s["vn"], s["item"], s["wh"]): s for s in snap["sle"]}
	os_ = {(s["vn"], s["item"], s["wh"]): s for s in mine["sle"]}
	for f in ("rate", "val", "balQty", "balVal", "batch", "serials", "d"):
		n = [(k, ts[k].get(f), os_[k].get(f)) for k in ts if k in os_ and not same(ts[k].get(f), os_[k].get(f))]
		print(f"  field {f}: {len(n)} differ", n[:int(show)])

	# bins
	tb = {b["key"]: b for b in snap["bins"]}
	ob = {b["key"]: b for b in mine["bins"]}
	print(f"\nbins demo {len(tb)}, erpnext {len(ob)}; missing {[k for k in tb if k not in ob][:5]} extra {[k for k in ob if k not in tb][:5]}")
	for f in ("qty", "val"):
		n = [(k, tb[k][f], ob[k][f]) for k in tb if k in ob and not same(tb[k][f], ob[k][f])]
		print(f"  {f}: {len(n)} differ", n[:int(show)])
	n = [k for k in tb if k in ob and {(b["b"], b["qty"]) for b in tb[k]["batches"] if b["qty"]} != {(b["b"], b["qty"]) for b in ob[k]["batches"] if b["qty"]}]
	print(f"  batches: {len(n)} differ", [(k, tb[k]["batches"][:3], ob[k]["batches"][:3]) for k in n[:2]])
	n = [k for k in tb if k in ob and set(tb[k]["serials"]) != set(ob[k]["serials"])]
	print(f"  serial sets: {len(n)} differ", n[:3])
	n = [k for k in tb if k in ob and tb[k]["serials"] != ob[k]["serials"]]
	print(f"  serial order: {len(n)} differ")
	n = [k for k in tb if k in ob and [(b["b"], b["exp"], b["mfg"]) for b in tb[k]["batches"]] != [(b["b"], b["exp"], b["mfg"]) for b in ob[k]["batches"]]]
	print(f"  batch meta/order: {len(n)} differ", [(tb[k]["batches"][:2], ob[k]["batches"][:2]) for k in n[:1]])
