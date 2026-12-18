// Lifetime Fitness desk shell: the Lifetime Fitness ERP demo's frame around Frappe Desk.
// One dark sidebar with the client logo, the demo's navigation tree (same labels, same order, each
// opening the matching Frappe screen); a top bar with global search,
// company and financial-year selectors, quick create, notifications, theme and the user menu.
// Frappe's own dock and module sidebar are hidden (see ltf_desk.css, body.ltf-shell).
(function () {
	// /desk on its own (and Frappe's app chooser, and the old desk dashboard) opens the Lifetime Fitness
	// screens at /ltf, before the desk loads anything.
	if (/^\/(desk|app)(\/desktop|\/ltf-dashboard)?\/?$/.test(location.pathname)) {
		location.replace("/ltf/dashboard");
		return;
	}

	const ltf = (window.ltf = window.ltf || {});
	const IMG = "/assets/lifetime_fitness/images/";

	// ------------------------------------------------------------------------------------------
	// icons (lucide, as in the demo)
	const ICONS = {
		"gauge": '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
		"building2": '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
		"hand-coins": '<path d="M11 15h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 17"/><path d="m7 21 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9"/><path d="m2 16 6 6"/><circle cx="16" cy="9" r="2.9"/><circle cx="6" cy="5" r="3"/>',
		"shopping-cart": '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
		"boxes": '<path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z"/><path d="m7 16.5-4.74-2.85"/><path d="m7 16.5 5-3"/><path d="M7 16.5v5.17"/><path d="M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z"/><path d="m17 16.5-5-3"/><path d="m17 16.5 4.74-2.85"/><path d="M17 16.5v5.17"/><path d="M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0l-3 1.8Z"/><path d="M12 8 7.26 5.15"/><path d="m12 8 4.74-2.85"/><path d="M12 13.5V8"/>',
		"landmark": '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
		"wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
		"id-card": '<path d="M16 10h2"/><path d="M16 14h2"/><path d="M6.17 15a3 3 0 0 1 5.66 0"/><circle cx="9" cy="11" r="2"/><rect x="2" y="5" width="20" height="14" rx="2"/>',
		"receipt-text": '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/>',
		"file-bar-chart2": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 18v-1"/><path d="M12 18v-6"/><path d="M16 18v-3"/>',
		"git-pull-request-arrow": '<circle cx="5" cy="6" r="3"/><path d="M5 9v12"/><circle cx="19" cy="18" r="3"/><path d="m15 9-3-3 3-3"/><path d="M12 6h5a2 2 0 0 1 2 2v7"/>',
		"users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
		"settings": '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
		"chevron-right": '<path d="m9 18 6-6-6-6"/>',
		"search": '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
		"bell": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
		"plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
		"sun": '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
		"moon": '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
		"menu": '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
		"log-out": '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
		"user-circle2": '<path d="M18 20a6 6 0 0 0-12 0"/><circle cx="12" cy="10" r="4"/><circle cx="12" cy="12" r="10"/>',
		"panel-left-close": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m16 15-3-3 3-3"/>',
		"panel-left-open": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>',
		"sliders-horizontal": '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
		"building": '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>',
		"file-text": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
		"package": '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
		"truck": '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
		"book-open": '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
		"play-circle": '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
		"trending-up": '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
		"wallet": '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
		"receipt": '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
		"piggy-bank": '<path d="M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-11-.3-11 5 0 1.8 0 3 2 4.5V20h4v-2h3v2h4v-4c1-.5 1.7-1 2-2h2v-4h-2c0-1-.5-1.5-1-2V5z"/><path d="M2 9v1c0 1.1.9 2 2 2h1"/><path d="M16 11h.01"/>',
		"percent": '<line x1="19" x2="5" y1="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
		"arrow-down-to-line": '<path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/>',
		"arrow-up-from-line": '<path d="m18 9-6-6-6 6"/><path d="M12 3v14"/><path d="M5 21h14"/>',
		"file-warning": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
		"check-circle2": '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
		"alert-triangle": '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
		"minus-circle": '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
		"calendar-range": '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M3 10h18"/><path d="M8 2v4"/><path d="M17 14h-6"/><path d="M13 18H7"/><path d="M7 14h.01"/><path d="M17 18h.01"/>',
		"arrow-down-right": '<path d="m7 7 10 10"/><path d="M17 7v10H7"/>',
		"arrow-up-right": '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
		"minus": '<path d="M5 12h14"/>',
		"x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
		"inbox": '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
		"arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
		"info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
	};
	ltf.icon = (name, size = 18, cls = "", style = "") =>
		`<svg class="ltf-i ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${style ? ` style="${style}"` : ""}>${ICONS[name] || ""}</svg>`;

	// ------------------------------------------------------------------------------------------
	// formatting, as the demo's lib/format.ts
	const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	const num = (n, d = 2) =>
		(Number.isFinite(+n) ? +n : 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
	ltf.fmt = {
		num,
		money: (n, cur, d = 2) => `${cur ? cur + " " : ""}${n < 0 ? "-" : ""}${num(Math.abs(n), d)}`,
		compact: (n, cur) => {
			const a = Math.abs(n), s = n < 0 ? "-" : "";
			const v = a >= 1e6 ? num(a / 1e6, 2) + "M" : a >= 1e3 ? num(a / 1e3, 1) + "K" : num(a, 0);
			return `${cur ? cur + " " : ""}${s}${v}`;
		},
		pct: (n, d = 1) => `${Number.isFinite(+n) ? num(n, d) : "0.0"}%`,
		date: (d) => (d ? `${String(d).slice(8, 10)} ${MON[Number(String(d).slice(5, 7)) - 1]} ${String(d).slice(0, 4)}` : ""),
		month: (ym) => `${MON[Number(String(ym).slice(5, 7)) - 1]} ${String(ym).slice(2, 4)}`,
	};
	const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
	ltf.esc = esc;

	// ------------------------------------------------------------------------------------------
	// preferences: sidebar collapsed, company scope, financial year (per browser, as the demo)
	const PREFS_KEY = "ltf.prefs";
	let stored = {};
	try {
		stored = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
	} catch (e) {
		stored = {};
	}
	ltf.prefs = Object.assign({ collapsed: false, scope: "ALL", fy: String(new Date().getFullYear()) }, stored);
	ltf.setPrefs = (p) => {
		Object.assign(ltf.prefs, p);
		localStorage.setItem(PREFS_KEY, JSON.stringify(ltf.prefs));
		applyPrefs();
		document.dispatchEvent(new CustomEvent("ltf:prefs", { detail: Object.assign({}, ltf.prefs) }));
	};

	// ------------------------------------------------------------------------------------------
	// navigation: the demo's menu, each page opened in Frappe
	const enc = (v) => encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v));
	const R = (path, opts) =>
		"/desk/" + path + (opts ? "?" + Object.entries(opts).map(([k, v]) => k + "=" + enc(v)).join("&") : "");
	const RPT = (name, opts) => R("query-report/" + encodeURIComponent(name), opts);
	const like = (p) => ["like", p];
	// [label, href, permission, company, "alt"]: permission is a DocType name, "R:<report>" or "P:<page>";
	// "alt" marks a second way into a list that has its home in another group
	const NAV = [
		{ key: "dashboard", label: "Dashboard", icon: "gauge", to: R("ltf-dashboard"), perm: "P:ltf-dashboard" },
		{ key: "companies", label: "Company Management", icon: "building2", children: [
			["Companies", R("company"), "Company"],
			["Inter-company", R("sales-invoice", { is_internal_customer: 1 }), "Sales Invoice", null, "alt"],
			["Exchange Rates", R("currency-exchange"), "Currency Exchange"],
		] },
		{ key: "sales", label: "Sales & CRM", icon: "hand-coins", children: [
			["Customers", R("customer"), "Customer"],
			["Quotations", R("quotation"), "Quotation"],
			["Sales Orders", R("sales-order"), "Sales Order"],
			["Delivery Notes", R("delivery-note", { is_return: 0 }), "Delivery Note"],
			["Sales Invoices", R("sales-invoice", { is_return: 0 }), "Sales Invoice"],
			["Advance Invoices", R("sales-invoice", { name: like("ADV-%") }), "Sales Invoice"],
			["Sales Returns", R("sales-invoice", { is_return: 1, docstatus: 1 }), "Sales Invoice"],
			["Sales Return Orders", R("sales-invoice", { name: like("SRO-%") }), "Sales Invoice"],
			["Price Lists", R("item-price"), "Item Price"],
			["Pricing Rules", R("pricing-rule", { selling: 1 }), "Pricing Rule"],
			["Rebates", R("pricing-rule", { rate_or_discount: "Discount Percentage" }), "Pricing Rule"],
			["Rebate Credit Notes", R("journal-entry", { name: like("RBT-%") }), "Journal Entry"],
			["Targets", RPT("Sales Person Target Variance Based On Item Group"), "R:Sales Person Target Variance Based On Item Group"],
			["Sales Analytics", RPT("Sales Analytics"), "R:Sales Analytics"],
		] },
		{ key: "purchase", label: "Purchase", icon: "shopping-cart", children: [
			["Suppliers", R("supplier"), "Supplier"],
			["Material Requests", R("material-request"), "Material Request"],
			["RFQ & Comparison", R("request-for-quotation"), "Request for Quotation"],
			["Purchase Orders", R("purchase-order"), "Purchase Order"],
			["Purchase Receipts", R("purchase-receipt", { is_return: 0 }), "Purchase Receipt"],
			["Purchase Invoices", R("purchase-invoice", { is_return: 0 }), "Purchase Invoice"],
			["Purchase Returns", R("purchase-receipt", { is_return: 1, docstatus: 1 }), "Purchase Receipt"],
			["Purchase Return Orders", R("purchase-receipt", { name: like("PRO-%") }), "Purchase Receipt"],
			["Landed Cost Vouchers", R("landed-cost-voucher"), "Landed Cost Voucher"],
			["Supplier Price History", RPT("Item Prices"), "R:Item Prices"],
			["Buying Pricing Rules", R("pricing-rule", { buying: 1 }), "Pricing Rule"],
			["Reorder Levels", RPT("Itemwise Recommended Reorder Level"), "R:Itemwise Recommended Reorder Level"],
		] },
		{ key: "inventory", label: "Inventory", icon: "boxes", children: [
			["Item Master", R("item"), "Item"],
			["Warehouses", R("warehouse"), "Warehouse"],
			["Stock Balance", RPT("Stock Balance"), "R:Stock Balance"],
			["Stock Entries", R("stock-entry"), "Stock Entry"],
			["Stock Reconciliation", R("stock-reconciliation"), "Stock Reconciliation"],
			["Damaged & Expired", R("stock-entry", { purpose: "Material Issue" }), "Stock Entry"],
			["Batches", R("batch"), "Batch"],
			["Serial Numbers", R("serial-no"), "Serial No"],
			["Barcodes", R("item/view/report"), "Item"],
			["Stock Ledger", RPT("Stock Ledger"), "R:Stock Ledger"],
			["Stock Ageing", RPT("Stock Ageing"), "R:Stock Ageing"],
		] },
		{ key: "finance", label: "Finance & Accounting", icon: "landmark", children: [
			["Chart of Accounts", R("account/view/tree"), "Account"],
			["Cost Centres", R("cost-center/view/tree"), "Cost Center"],
			["General Ledger", RPT("General Ledger"), "R:General Ledger"],
			["Journal Entries", R("journal-entry"), "Journal Entry"],
			["Expense Vouchers", R("journal-entry", { name: like("EXP-%") }), "Journal Entry"],
			["Prepaid Expenses", R("journal-entry", { name: like("PPE-%") }), "Journal Entry"],
			["Payment Entries", R("payment-entry"), "Payment Entry"],
			["Cash & Bank Transfers", R("payment-entry", { payment_type: "Internal Transfer" }), "Payment Entry"],
			["Payment Requests", R("payment-request"), "Payment Request"],
			["Receivables", RPT("Accounts Receivable"), "R:Accounts Receivable"],
			["Payables", RPT("Accounts Payable"), "R:Accounts Payable"],
			["Payment Reconciliation", R("payment-reconciliation"), "Payment Reconciliation"],
			["Banking", R("bank-account"), "Bank Account"],
			["Cheques & PDC", R("payment-entry", { mode_of_payment: "Cheque" }), "Payment Entry"],
			["Multi-Currency", R("exchange-rate-revaluation"), "Exchange Rate Revaluation"],
			["Accounting Periods", R("accounting-period"), "Accounting Period"],
		] },
		{ key: "service", label: "Service", icon: "wrench", children: [
			["Service Completion Notes", R("delivery-note", { name: like("SCN-%") }), "Delivery Note"],
			["Service Items", R("item", { item_group: "Service" }), "Item"],
		] },
		{ key: "hr", label: "HR & Payroll", icon: "id-card", children: [
			["HR Dashboard", R("dashboard-view/Human Resource"), "Employee"],
			["Employees", R("employee"), "Employee"],
			["Attendance", R("attendance"), "Attendance"],
			["Time Slots", R("shift-type"), "Shift Type"],
			["Shift Management", R("shift-assignment"), "Shift Assignment"],
			["Holidays", R("holiday-list"), "Holiday List"],
			["Leave Requests", R("leave-application"), "Leave Application"],
			["Leave Allowance", R("leave-allocation"), "Leave Allocation"],
			["Overtime", R("additional-salary", { salary_component: "Overtime" }), "Additional Salary"],
			["Expense Claims", R("expense-claim"), "Expense Claim"],
			["Additional Payments", R("additional-salary", { type: "Earning" }), "Additional Salary"],
			["Deduction over Expenses", R("additional-salary", { type: "Deduction" }), "Additional Salary"],
			["Production Wages", R("additional-salary", { salary_component: "Production Wages" }), "Additional Salary"],
			["Advance & Loan Requests", R("employee-advance"), "Employee Advance"],
			["Advance & Loan Vouchers", R("payment-entry", { name: like("LNV-%") }), "Payment Entry"],
			["Payroll Groups", R("salary-structure"), "Salary Structure"],
			["Payroll (Payruns)", R("payroll-entry"), "Payroll Entry"],
			["Activity Log", R("activity-log"), "Activity Log"],
			["HR Reports", RPT("Salary Register"), "R:Salary Register"],
		] },
		{ key: "tax", label: "Tax & E-Invoicing", icon: "receipt-text", children: [
			["UAE VAT & E-Invoicing", RPT("LTF VAT Return", { company: "Life Time Fitness Trading LLC" }), "R:LTF VAT Return", "AE"],
			["KSA VAT & ZATCA", RPT("LTF VAT Return", { company: "Life Time Fitness Trading Co." }), "R:LTF VAT Return", "SA"],
			["Qatar Tax", RPT("LTF VAT Return", { company: "Life Time Fitness Trading WLL" }), "R:LTF VAT Return", "QA"],
			["Corporate Tax & Zakat", RPT("Profit and Loss Statement"), "R:Profit and Loss Statement"],
			["Tax Templates", R("sales-taxes-and-charges-template"), "Sales Taxes and Charges Template"],
		] },
		{ key: "reports", label: "Financial Reports", icon: "file-bar-chart2", children: [
			["All Reports", R("report"), "Report"],
			["Profit & Loss", RPT("Profit and Loss Statement"), "R:Profit and Loss Statement"],
			["Balance Sheet", RPT("Balance Sheet"), "R:Balance Sheet"],
			["Trial Balance", RPT("Trial Balance"), "R:Trial Balance"],
			["Cash Flow", RPT("Cash Flow"), "R:Cash Flow"],
			["Consolidated", RPT("Consolidated Financial Statement"), "R:Consolidated Financial Statement"],
		] },
		{ key: "approvals", label: "Workflow & Approvals", icon: "git-pull-request-arrow", to: R("workflow-action", { status: "Open" }), perm: "Workflow Action" },
		{ key: "users", label: "User Management", icon: "users", children: [
			["Users", R("user"), "User"],
			["Roles & Permissions", R("role-profile"), "Role Profile"],
			["Data Filters", R("user-permission"), "User Permission"],
			["Audit Trail", R("version"), "Version"],
		] },
		{ key: "settings", label: "Settings", icon: "settings", children: [
			["General", R("system-settings"), "System Settings"],
			["Custom Fields", R("custom-field"), "Custom Field"],
			["Data Import", R("data-import"), "Data Import"],
		] },
	];
	ltf.NAV = NAV;
	// quick create: [label, doctype, values]
	const QUICK = [
		["Quotation", "Quotation"], ["Sales Order", "Sales Order"], ["Sales Invoice", "Sales Invoice"],
		["Customer receipt", "Payment Entry", { payment_type: "Receive", party_type: "Customer" }],
		["Material Request", "Material Request"], ["Purchase Order", "Purchase Order"],
		["Supplier payment", "Payment Entry", { payment_type: "Pay", party_type: "Supplier" }],
		["Journal Entry", "Journal Entry"], ["Expense voucher", "Journal Entry", { naming_series: "EXP-.ABBR.-.YY.-.#####" }],
		["Cash / bank transfer", "Payment Entry", { payment_type: "Internal Transfer" }],
		["Stock Transfer", "Stock Entry", { stock_entry_type: "Material Transfer" }], ["Stock Count", "Stock Reconciliation"],
		["Service note", "Delivery Note", { naming_series: "SCN-.ABBR.-.YY.-.#####" }],
		["Leave request", "Leave Application"], ["Payrun", "Payroll Entry"],
	];

	const boot = () => window.frappe && frappe.boot;
	const me = () => (boot() && frappe.boot.user && frappe.boot.user.name) || (frappe.session && frappe.session.user);
	const isAdmin = () => me() === "Administrator";
	let info = null;
	function allowed(perm, co) {
		if (co && info && info.companies && !info.companies.some((c) => c.abbr === co)) return false;
		if (!perm || isAdmin()) return true;
		if (perm.startsWith("P:")) return (frappe.boot.allowed_pages || []).includes(perm.slice(2));
		if (perm.startsWith("R:")) {
			const r = frappe.boot.allowed_reports || frappe.boot.user.all_reports || {};
			return Array.isArray(r) ? r.includes(perm.slice(2)) : perm.slice(2) in r;
		}
		return frappe.model && frappe.model.can_read ? frappe.model.can_read(perm) : true;
	}
	// a module's own address (/desk/ltf-sales) has no page: it opens the first entry of its menu group
	// (rewritten before the router reads it on a fresh load, redirected in onRoute otherwise)
	const homeOf = (slug, nav) => {
		if (!/^ltf-[a-z]+$/.test(slug) || slug === "ltf-dashboard") return null;
		const g = nav.find((n) => n.key !== "dashboard" && slug === "ltf-" + n.key) || nav.find((n) => n.key !== "dashboard" && slug.includes(n.key));
		return g ? g.to || g.children[0][1] : null;
	};
	{
		const m = location.pathname.match(/^\/(?:desk|app)\/([^/]+)\/?$/);
		const href = m && homeOf(m[1], NAV);
		if (href) history.replaceState(history.state, "", href);
	}
	const visibleNav = () =>
		NAV.map((n) => (n.children ? Object.assign({}, n, { children: n.children.filter((c) => allowed(c[2], c[3])) }) : n)).filter((n) =>
			n.children ? n.children.length : allowed(n.perm)
		);

	// which menu entry the current page belongs to: the longest matching path; of entries opening the
	// same list with different filters, the one last clicked
	const segs = (path) =>
		path.replace(/^\/(desk|app)\/?/, "").split("/").filter(Boolean).map((s) => decodeURIComponent(s).toLowerCase());
	function activeHref() {
		const cur = segs(location.pathname);
		const last = sessionStorage.getItem("ltf.nav.last");
		let best = null, score = 0;
		const consider = (href, key, alt) => {
			const [p, qs] = href.split("?");
			const s = segs(p);
			const at = [0, 1].find((o) => s.every((x, i) => cur[o + i] === x));
			if (at === undefined) return;
			let sc = s.length * 10 + (at === 0 ? 2 : 0);
			if (href === last) sc += 50;
			else if ((qs || "") === location.search.slice(1)) sc += 5;
			else if (!qs) sc += 3;
			if (at === 1 && key && cur[0].includes(key)) sc += 4; // the workspace in the URL (/desk/ltf-sales/...)
			if (alt) sc -= 1;
			if (sc > score) (best = href), (score = sc);
		};
		NAV.forEach((n) => (n.to ? consider(n.to, n.key) : n.children.forEach((c) => consider(c[1], n.key, c[4] === "alt"))));
		return best;
	}

	// ------------------------------------------------------------------------------------------
	// sidebar
	const open = {};
	let sb, top;

	function buildSidebar() {
		sb = document.createElement("aside");
		sb.className = "ltf-sb";
		sb.setAttribute("aria-label", "Main navigation");
		sb.innerHTML =
			`<div class="sb-brand"><a href="/ltf/dashboard" class="client-logo" title="Lifetime Fitness">` +
			`<img class="cl-full" src="${IMG}ltf-logo.png" alt="Lifetime Fitness"><img class="cl-mark" src="${IMG}ltf-mark.png" alt="Lifetime Fitness"></a>` +
			`<div class="sb-role"></div></div>` +
			`<nav class="sb-nav"></nav>`;
		sb.addEventListener("click", (e) => {
			const a = e.target.closest("a[href]");
			if (a) {
				sessionStorage.setItem("ltf.nav.last", a.getAttribute("href"));
				document.body.classList.remove("ltf-mobile-open");
				return; // Frappe's router follows the link
			}
			const b = e.target.closest("button[data-group]");
			if (!b) return;
			const k = b.dataset.group;
			const isOpen = b.getAttribute("aria-expanded") === "true";
			if (ltf.prefs.collapsed && window.innerWidth > 860) {
				Object.keys(open).forEach((x) => (open[x] = false));
				open[k] = true;
				ltf.setPrefs({ collapsed: false });
			} else open[k] = !isOpen;
			renderNav();
		});
		const scrim = document.createElement("div");
		scrim.className = "ltf-scrim";
		scrim.addEventListener("click", () => document.body.classList.remove("ltf-mobile-open"));
		document.body.appendChild(sb);
		document.body.appendChild(scrim);
	}

	function renderNav() {
		if (!sb) return;
		const act = activeHref();
		const html = ['<div class="sb-section">Navigation</div>'];
		for (const n of visibleNav()) {
			if (n.to) {
				html.push(`<a href="${n.to}" class="sb-item${act === n.to ? " active" : ""}" title="${esc(n.label)}">${ltf.icon(n.icon)}<span class="sb-label">${esc(n.label)}</span></a>`);
				continue;
			}
			const isAct = n.children.some((c) => c[1] === act);
			const isOpen = open[n.key] !== undefined ? open[n.key] : isAct;
			html.push(
				`<div><button class="sb-item${isAct ? " active" : ""}" data-group="${n.key}" title="${esc(n.label)}" aria-expanded="${isOpen}">` +
					`${ltf.icon(n.icon)}<span class="sb-label">${esc(n.label)}</span>${ltf.icon("chevron-right", 15, "sb-chev" + (isOpen ? " open" : ""))}</button>` +
					(isOpen
						? `<div class="sb-sub">${n.children.map((c) => `<a href="${c[1]}"${c[1] === act ? ' class="active"' : ""}>${esc(c[0])}</a>`).join("")}</div>`
						: "") +
					`</div>`
			);
		}
		const nav = sb.querySelector(".sb-nav");
		const y = nav.scrollTop;
		nav.innerHTML = html.join("");
		nav.scrollTop = y;
	}

	// ------------------------------------------------------------------------------------------
	// top bar
	function scopeOptions() {
		const cos = (info && info.companies) || [];
		return (
			(cos.length > 1 ? `<option value="ALL">All companies (AED)</option>` : "") +
			cos.map((c) => `<option value="${esc(c.name)}">${esc(c.short)} · ${esc(c.currency)}</option>`).join("")
		);
	}

	function buildTopbar() {
		top = document.createElement("header");
		top.className = "ltf-top";
		top.innerHTML =
			`<button class="ltf-btn ghost icon show-sm" data-act="mobile" aria-label="Open menu">${ltf.icon("menu")}</button>` +
			`<button class="ltf-btn ghost icon hide-sm" data-act="collapse"></button>` +
			`<div class="ltf-gsearch"><div class="ltf-search-in">${ltf.icon("search", 15)}` +
			`<input class="ltf-input" placeholder="Search customers, items, documents…" aria-label="Global search" autocomplete="off">` +
			`<span class="ltf-kbd hide-sm">Ctrl K</span></div><div class="ltf-results" hidden></div></div>` +
			`<div class="ltf-grow"></div>` +
			`<select class="ltf-select hide-sm" style="width:200px" data-act="scope" aria-label="Company"></select>` +
			`<select class="ltf-select hide-sm" style="width:112px" data-act="fy" aria-label="Financial year"></select>` +
			`<div class="ltf-pop"><button class="ltf-btn primary icon" data-act="quick" aria-label="Quick create" title="Quick create">${ltf.icon("plus")}</button><div class="ltf-menu" data-menu="quick" hidden style="width:230px"></div></div>` +
			`<div class="ltf-pop"><button class="ltf-btn ghost icon" data-act="bell" aria-label="Notifications" style="position:relative">${ltf.icon("bell")}<span class="ltf-bell-dot" hidden></span></button><div class="ltf-menu" data-menu="bell" hidden style="width:380px;padding:0"></div></div>` +
			`<button class="ltf-btn ghost icon" data-act="theme"></button>` +
			`<div class="ltf-pop"><button class="ltf-btn ghost" data-act="user" style="padding:0 4px;height:40px" aria-label="User menu"><span class="ltf-avatar"></span>` +
			`<span class="ltf-col hide-sm" style="gap:0;text-align:left;line-height:1.2"><b class="u-name" style="font-size:12.5px"></b><span class="xs muted u-role"></span></span></button>` +
			`<div class="ltf-menu" data-menu="user" hidden></div></div>`;
		document.body.appendChild(top);

		top.addEventListener("click", (e) => {
			const b = e.target.closest("[data-act]");
			if (!b || b.tagName === "SELECT") return;
			const act = b.dataset.act;
			if (act === "collapse") ltf.setPrefs({ collapsed: !ltf.prefs.collapsed });
			else if (act === "mobile") document.body.classList.add("ltf-mobile-open");
			else if (act === "theme") toggleTheme();
			else if (["quick", "bell", "user"].includes(act)) toggleMenu(act);
		});
		top.querySelector('[data-act="scope"]').addEventListener("change", (e) => setScope(e.target.value));
		top.querySelector('[data-act="fy"]').addEventListener("change", (e) => ltf.setPrefs({ fy: e.target.value }));
		document.addEventListener("mousedown", (e) => {
			if (!e.target.closest(".ltf-pop")) closeMenus();
			if (!e.target.closest(".ltf-gsearch")) showResults(false);
		});
		setupSearch();
	}

	function setScope(scope) {
		ltf.setPrefs({ scope });
		// new documents default to the chosen company
		if (scope !== "ALL") {
			if (frappe.defaults.set_user_default_local) frappe.defaults.set_user_default_local("company", scope);
			frappe
				.xcall("frappe.core.doctype.session_default_settings.session_default_settings.set_session_default_values", {
					default_values: { company: scope },
				})
				.catch(() => {});
		}
		loadBell();
	}

	// ------------------------------------------------------------------------------------------
	// menus
	let menuOpen = "";
	function closeMenus() {
		menuOpen = "";
		if (top) top.querySelectorAll(".ltf-menu").forEach((m) => (m.hidden = true));
	}
	function toggleMenu(name) {
		const was = menuOpen;
		closeMenus();
		if (was === name) return;
		menuOpen = name;
		const m = top.querySelector(`[data-menu="${name}"]`);
		if (name === "quick") renderQuick(m);
		if (name === "bell") renderBell(m);
		if (name === "user") renderUser(m);
		m.hidden = false;
	}
	function renderQuick(m) {
		const items = QUICK.filter((q) => isAdmin() || (frappe.model.can_create && frappe.model.can_create(q[1])));
		m.innerHTML =
			`<div class="mh">Create new</div>` +
			items.map((q) => `<button class="mi" data-i="${QUICK.indexOf(q)}">${ltf.icon("plus", 14)}${esc(q[0])}</button>`).join("");
		m.onclick = (e) => {
			const b = e.target.closest("[data-i]");
			if (!b) return;
			const [, dt, values] = QUICK[+b.dataset.i];
			closeMenus();
			const v = Object.assign({}, values || {});
			if (ltf.prefs.scope !== "ALL") v.company = ltf.prefs.scope;
			frappe.new_doc(dt, v);
		};
	}
	function renderUser(m) {
		const u = info || {};
		const can = (dt) => isAdmin() || frappe.model.can_read(dt);
		const dark = document.documentElement.getAttribute("data-theme") === "dark";
		m.innerHTML =
			`<div style="padding:8px 10px"><b>${esc(u.name || me())}</b><div class="small muted">${esc(u.email || "")}</div>` +
			`<div class="ltf-row mt-8" style="gap:4px">${(u.companies || []).map((c) => coTag(c)).join("")}</div></div><div class="sep"></div>` +
			(can("User") ? `<button class="mi" data-go="/desk/user">${ltf.icon("user-circle2", 15)}Users & roles</button>` : "") +
			(can("System Settings") ? `<button class="mi" data-go="/desk/system-settings">${ltf.icon("settings", 15)}Settings</button>` : "") +
			`<button class="mi" data-go="/desk/user/${encodeURIComponent(me())}">${ltf.icon("sliders-horizontal", 15)}My defaults</button>` +
			(can("Leave Application") ? `<button class="mi" data-go="/desk/leave-application">${ltf.icon("id-card", 15)}My HR (leave, claims, payslips)</button>` : "") +
			`<button class="mi" data-act2="theme">${ltf.icon(dark ? "sun" : "moon", 15)}${dark ? "Light mode" : "Dark mode"}</button>` +
			`<div class="sep"></div><button class="mi" data-act2="logout">${ltf.icon("log-out", 15)}Sign out / switch user</button>`;
		m.onclick = (e) => {
			const b = e.target.closest("button");
			if (!b) return;
			closeMenus();
			if (b.dataset.go) frappe.set_route(b.dataset.go);
			else if (b.dataset.act2 === "theme") toggleTheme();
			else if (b.dataset.act2 === "logout") frappe.app.logout();
		};
	}
	const coTag = (c) => `<span class="ltf-co" style="background:${c.color}" title="${esc(c.name)}">${esc(c.abbr)}</span>`;
	ltf.coTag = coTag;

	function toggleTheme() {
		const dark = document.documentElement.getAttribute("data-theme") === "dark";
		const theme = dark ? "light" : "dark";
		document.documentElement.setAttribute("data-theme-mode", theme);
		if (frappe.ui && frappe.ui.set_theme) frappe.ui.set_theme();
		else document.documentElement.setAttribute("data-theme", theme);
		frappe.xcall("frappe.core.doctype.user.user.switch_theme", { theme: dark ? "Light" : "Dark" }).catch(() => {});
		paintTop();
		document.dispatchEvent(new CustomEvent("ltf:theme"));
	}

	// ------------------------------------------------------------------------------------------
	// notifications
	const READ_KEY = "ltf.read-alerts";
	let alerts = [];
	const readIds = () => {
		try {
			return JSON.parse(localStorage.getItem(READ_KEY) || "[]");
		} catch (e) {
			return [];
		}
	};
	function loadBell() {
		frappe
			.xcall("lifetime_fitness.shell.notifications", { scope: ltf.prefs.scope })
			.then((r) => {
				alerts = r || [];
				paintBell();
				if (menuOpen === "bell") renderBell(top.querySelector('[data-menu="bell"]'));
			})
			.catch(() => {});
	}
	function paintBell() {
		const read = readIds();
		const unread = alerts.filter((x) => !read.includes(x.id)).length;
		const dot = top.querySelector(".ltf-bell-dot");
		dot.hidden = !unread;
		dot.textContent = unread;
		top.querySelector('[data-act="bell"]').setAttribute("aria-label", `Notifications${unread ? `, ${unread} unread` : ""}`);
	}
	function renderBell(m) {
		const read = readIds();
		const unread = alerts.filter((x) => !read.includes(x.id)).length;
		m.innerHTML =
			`<div class="ltf-row" style="padding:12px 14px;border-bottom:1px solid var(--ltf-border)"><b class="ltf-grow">Notifications</b>` +
			(unread ? `<button class="ltf-btn ghost sm" data-mark="1">Mark all as read</button>` : "") +
			`</div><div style="max-height:420px;overflow-y:auto">` +
			alerts
				.map(
					(n, i) =>
						`<button class="mi" data-n="${i}" style="align-items:flex-start;padding:10px 14px;border-radius:0;opacity:${read.includes(n.id) ? 0.6 : 1}">` +
						`<span class="ltf-dot" style="background:var(--ltf-${n.tone});margin-top:6px"></span><span class="ltf-col" style="gap:2px"><b style="font-weight:600">${esc(n.title)}</b><span class="small muted">${esc(n.body)}</span></span></button>`
				)
				.join("") +
			(alerts.length ? "" : `<div class="small muted" style="padding:16px">You are all caught up.</div>`) +
			`</div>`;
		m.onclick = (e) => {
			if (e.target.closest("[data-mark]")) {
				localStorage.setItem(READ_KEY, JSON.stringify(alerts.map((x) => x.id)));
				paintBell();
				renderBell(m);
				return;
			}
			const b = e.target.closest("[data-n]");
			if (!b) return;
			const n = alerts[+b.dataset.n];
			closeMenus();
			go(n.route, n.options);
		};
	}
	function go(route, options) {
		if (options) frappe.route_options = Object.assign({}, options);
		frappe.set_route(...route);
	}
	ltf.go = go;

	// ------------------------------------------------------------------------------------------
	// global search
	function setupSearch() {
		const box = top.querySelector(".ltf-gsearch");
		const input = box.querySelector("input");
		const res = box.querySelector(".ltf-results");
		let results = [], sel = 0, timer = null, seq = 0;
		const pages = (q) => {
			const out = [];
			for (const n of visibleNav()) {
				if (n.to && n.label.toLowerCase().includes(q)) out.push({ icon: n.icon, label: n.label, sub: "Page", href: n.to });
				(n.children || []).forEach((c) => c[0].toLowerCase().includes(q) && out.push({ icon: n.icon, label: c[0], sub: `Page · ${n.label}`, href: c[1] }));
			}
			return out;
		};
		const paint = () => {
			const q = input.value.trim();
			if (q.length < 2) return showResults(false);
			res.innerHTML = results.length
				? results
						.map((r, j) => `<div class="res${j === sel ? " on" : ""}" data-j="${j}">${ltf.icon(r.icon || "file-text", 16, "faint")}<div class="ltf-col ltf-grow" style="gap:0"><b style="font-weight:600">${esc(r.label)}</b><span class="xs muted">${esc(r.sub)}</span></div></div>`)
						.join("")
				: `<div class="small muted" style="padding:12px">No results for “${esc(q)}”. Try a customer name, item code, barcode or document number.</div>`;
			showResults(true);
		};
		const run = () => {
			const q = input.value.trim();
			if (q.length < 2) return showResults(false);
			const mine = ++seq;
			const local = pages(q.toLowerCase());
			results = local.slice(0, 14);
			sel = 0;
			paint();
			frappe
				.xcall("lifetime_fitness.shell.search", { q })
				.then((r) => {
					if (mine !== seq) return;
					results = local.concat(r || []).slice(0, 14);
					paint();
				})
				.catch(() => {});
		};
		const pick = (r) => {
			showResults(false);
			input.value = "";
			input.blur();
			if (r.href) {
				sessionStorage.setItem("ltf.nav.last", r.href);
				frappe.set_route(r.href);
			} else go(r.route, r.options);
		};
		input.addEventListener("input", () => {
			clearTimeout(timer);
			timer = setTimeout(run, 180);
		});
		input.addEventListener("focus", () => input.value.trim().length >= 2 && paint());
		input.addEventListener("keydown", (e) => {
			if (e.key === "ArrowDown") (sel = Math.min(sel + 1, results.length - 1)), paint(), e.preventDefault();
			else if (e.key === "ArrowUp") (sel = Math.max(sel - 1, 0)), paint(), e.preventDefault();
			else if (e.key === "Enter" && results[sel]) pick(results[sel]);
			else if (e.key === "Escape") showResults(false);
		});
		res.addEventListener("mousedown", (e) => {
			const d = e.target.closest("[data-j]");
			if (!d) return;
			e.preventDefault();
			pick(results[+d.dataset.j]);
		});
		res.addEventListener("mousemove", (e) => {
			const d = e.target.closest("[data-j]");
			if (d && +d.dataset.j !== sel) {
				sel = +d.dataset.j;
				res.querySelectorAll(".res").forEach((x, j) => x.classList.toggle("on", j === sel));
			}
		});
		window.addEventListener(
			"keydown",
			(e) => {
				if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
					e.preventDefault();
					e.stopPropagation();
					input.focus();
				}
			},
			true
		);
	}
	function showResults(on) {
		const res = top && top.querySelector(".ltf-results");
		if (res) res.hidden = !on;
	}

	// ------------------------------------------------------------------------------------------
	// painting
	function applyPrefs() {
		document.body.classList.toggle("ltf-collapsed", !!ltf.prefs.collapsed);
		paintTop();
	}
	function paintTop() {
		if (!top) return;
		const c = top.querySelector('[data-act="collapse"]');
		c.innerHTML = ltf.icon(ltf.prefs.collapsed ? "panel-left-open" : "panel-left-close");
		c.title = ltf.prefs.collapsed ? "Expand sidebar" : "Collapse sidebar";
		c.setAttribute("aria-label", c.title);
		const dark = document.documentElement.getAttribute("data-theme") === "dark";
		const t = top.querySelector('[data-act="theme"]');
		t.innerHTML = ltf.icon(dark ? "sun" : "moon");
		t.title = dark ? "Light mode" : "Dark mode";
		t.setAttribute("aria-label", "Toggle theme");
		if (!info) return;
		const s = top.querySelector('[data-act="scope"]');
		if (!s.options.length) s.innerHTML = scopeOptions();
		if (![...s.options].some((o) => o.value === ltf.prefs.scope)) ltf.prefs.scope = s.options.length ? s.options[0].value : "ALL";
		s.value = ltf.prefs.scope;
		const f = top.querySelector('[data-act="fy"]');
		if (!f.options.length) f.innerHTML = (info.years || []).map((y) => `<option value="${esc(y)}">FY ${esc(y)}</option>`).join("");
		if (![...f.options].some((o) => o.value === ltf.prefs.fy) && f.options.length) ltf.prefs.fy = f.options[0].value;
		f.value = ltf.prefs.fy;
		top.querySelector(".ltf-avatar").textContent = info.initials || "";
		top.querySelector(".u-name").textContent = info.name || "";
		top.querySelector(".u-role").textContent = info.role || "";
		sb.querySelector(".sb-role").textContent = info.role || "";
	}

	function ensureShell() {
		if (!document.body || !boot() || !frappe.boot.user || frappe.boot.user.name === "Guest") return false;
		if (!document.querySelector(".main-section")) return false;
		document.body.classList.add("ltf-shell");
		if (!sb || !sb.isConnected) buildSidebar(), renderNav();
		if (!top || !top.isConnected) buildTopbar();
		applyPrefs();
		return true;
	}

	let started = false;
	function start() {
		if (started || !ensureShell()) return;
		started = true;
		frappe
			.xcall("lifetime_fitness.shell.info")
			.then((r) => {
				info = r;
				ltf.info = r;
				top.querySelector('[data-act="scope"]').innerHTML = scopeOptions();
				top.querySelector('[data-act="fy"]').innerHTML = "";
				paintTop();
				renderNav();
				document.dispatchEvent(new CustomEvent("ltf:info", { detail: r }));
			})
			.catch(() => {});
		loadBell();
		setInterval(loadBell, 120000);
		if (frappe.router && frappe.router.on) frappe.router.on("change", onRoute);
		window.addEventListener("popstate", () => setTimeout(onRoute, 0));
		// keep the shell attached if Frappe rewrites the body's classes
		new MutationObserver(() => {
			if (!document.body.classList.contains("ltf-shell") || !sb.isConnected || !top.isConnected) ensureShell();
		}).observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
	}
	function onRoute() {
		const route = (frappe.get_route && frappe.get_route()) || [];
		if (route[0] === "desktop" || route[0] === "ltf-dashboard" || (!route.length && frappe.boot && frappe.boot.home_page === "desktop")) {
			location.assign("/ltf/dashboard");
			return;
		}
		if (route.length === 1 && homeOf(route[0], NAV)) {
			if (frappe.msg_dialog) frappe.msg_dialog.hide();
			const home = homeOf(route[0], visibleNav());
			if (home) frappe.set_route(home);
			else location.assign("/ltf/dashboard");
			return;
		}
		renderNav();
		showResults(false);
		closeMenus();
	}

	let tries = 0;
	const kick = () => {
		start();
		if (!started && tries++ < 200) setTimeout(kick, 50);
	};
	if (window.jQuery) jQuery(document).on("app_ready", kick);
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", kick);
	else kick();
})();
