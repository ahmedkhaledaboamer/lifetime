import json

import frappe
from frappe.model.document import Document


class LTFStore(Document):
	pass


def get(key, default=None):
	value = frappe.db.get_value("LTF Store", key, "value")
	return json.loads(value) if value else default


def put(key, value):
	text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=str)
	if frappe.db.exists("LTF Store", key):
		frappe.db.set_value("LTF Store", key, "value", text)
	else:
		frappe.get_doc({"doctype": "LTF Store", "key": key, "value": text}).insert(ignore_permissions=True)
