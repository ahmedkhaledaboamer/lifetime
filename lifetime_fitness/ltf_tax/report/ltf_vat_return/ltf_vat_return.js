// VAT return by box, by quarter (the quarter filter fills the dates).

(function () {
	const today = frappe.datetime.get_today();
	const year = Number(today.slice(0, 4));
	const quarters = [];
	for (const y of [year, year - 1]) {
		for (let q = 4; q >= 1; q--) {
			const from = `${y}-${String(q * 3 - 2).padStart(2, "0")}-01`;
			if (from <= today) quarters.push(`${y}-Q${q}`);
		}
	}
	const range = (id) => {
		const [y, q] = [Number(id.slice(0, 4)), Number(id.slice(-1))];
		const from = `${y}-${String(q * 3 - 2).padStart(2, "0")}-01`;
		const to = frappe.datetime.month_end(`${y}-${String(q * 3).padStart(2, "0")}-01`);
		return [from, to < today ? to : today];
	};
	const [from, to] = range(quarters[0]);

	frappe.query_reports["LTF VAT Return"] = {
		filters: [
			{
				fieldname: "company",
				label: __("Company"),
				fieldtype: "Link",
				options: "Company",
				reqd: 1,
				default: frappe.defaults.get_user_default("Company"),
			},
			{
				fieldname: "quarter",
				label: __("Quarter"),
				fieldtype: "Select",
				options: quarters.join("\n"),
				default: quarters[0],
				on_change() {
					const q = frappe.query_report.get_filter_value("quarter");
					if (!q) return;
					const [f, t] = range(q);
					frappe.query_report.set_filter_value({ from_date: f, to_date: t });
				},
			},
			{ fieldname: "from_date", label: __("From Date"), fieldtype: "Date", reqd: 1, default: from },
			{ fieldname: "to_date", label: __("To Date"), fieldtype: "Date", reqd: 1, default: to },
		],
		formatter(value, row, column, data, default_formatter) {
			value = default_formatter(value, row, column, data);
			if (data && data.bold) value = `<b>${value}</b>`;
			return value;
		},
	};
})();
