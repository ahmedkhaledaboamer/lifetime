// Lifetime Fitness dashboard: the Lifetime Fitness ERP demo's dashboard (pages/Dashboard.tsx) on ERPNext's
// books. Figures come from ltf_dashboard.get_dashboard; company and financial year come from the top bar
// (ltf_desk.js). Charts are SVG drawn with the geometry of the demo's recharts components (ComboChart,
// HBar, Donut): same margins, axis widths, nice ticks, bar sizing, pie angles and tooltips.

frappe.pages["ltf-dashboard"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: __("Dashboard"), single_column: true });
	wrapper.ltf_dashboard = new LTFDashboard(page);
};

frappe.pages["ltf-dashboard"].on_page_show = function (wrapper) {
	const d = wrapper.ltf_dashboard;
	if (!d) return;
	if (d.stale() || Date.now() - d.loaded_at > 5 * 60 * 1000) d.load();
};

// ==============================================================================================
// charts
const LTFChart = (() => {
	const RADIAN = Math.PI / 180;
	const cssv = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
	const palette = () => ({
		series: [1, 2, 3, 4, 5, 6].map((i) => cssv("--ltf-c" + i)),
		grid: cssv("--ltf-border"),
		text: cssv("--ltf-text-3"),
		surface: cssv("--ltf-surface"),
	});
	const F = () => window.ltf.fmt;
	const esc = (s) => window.ltf.esc(s);

	// text size, as recharts' getStringSize (a span in the page font)
	const canvas = document.createElement("canvas").getContext("2d");
	let family = null;
	const textWidth = (t, px) => {
		if (!family) family = getComputedStyle(document.querySelector(".ltf-dash") || document.body).fontFamily;
		canvas.font = `${px}px ${family}`;
		return canvas.measureText(String(t)).width;
	};

	// ---- recharts' nice ticks (getNiceTickValues)
	const digitCount = (v) => (v === 0 ? 1 : Math.floor(Math.log10(Math.abs(v))) + 1);
	function formatStep(rough, correction) {
		if (rough <= 0) return 0;
		const dc = digitCount(rough), dv = Math.pow(10, dc), ratio = rough / dv;
		const scale = dc !== 1 ? 0.05 : 0.1;
		return Math.ceil(ratio / scale + correction) * scale * dv;
	}
	function calcStep(min, max, count, correction = 0) {
		if (!Number.isFinite((max - min) / (count - 1))) return { step: 0, tickMin: 0, tickMax: 0 };
		const step = formatStep((max - min) / (count - 1), correction);
		let middle;
		if (min <= 0 && max >= 0) middle = 0;
		else {
			middle = (min + max) / 2;
			middle = middle - (middle % step);
		}
		let below = Math.ceil(+((middle - min) / step).toFixed(9));
		let up = Math.ceil(+((max - middle) / step).toFixed(9));
		const scaleCount = below + up + 1;
		if (scaleCount > count) return calcStep(min, max, count, correction + 1);
		if (scaleCount < count) {
			up = max > 0 ? up + (count - scaleCount) : up;
			below = max > 0 ? below : below + (count - scaleCount);
		}
		return { step, tickMin: middle - below * step, tickMax: middle + up * step };
	}
	function niceTicks(min, max, count = 5) {
		if (min === max) {
			if (min === 0) return [0, 1, 2, 3, 4].slice(0, count);
			const step = Math.pow(10, digitCount(min) - 1);
			const out = [];
			const mid = Math.floor(count / 2);
			for (let i = 0; i < count; i++) out.push(min - (mid - i) * step);
			return out;
		}
		const { step, tickMin, tickMax } = calcStep(min, max, count);
		const out = [];
		for (let v = tickMin; v <= tickMax + 0.1 * step; v += step) out.push(+v.toFixed(10));
		return out;
	}

	// ---- recharts' tick thinning: interval "preserveEnd", over the whole chart width
	function visibleTicks(ticks, size, start, end, gap) {
		const res = ticks.map((t) => Object.assign({}, t));
		for (let i = res.length - 1; i >= 0; i--) {
			const e = res[i];
			const s = size(e);
			e.tickCoord = e.coordinate;
			if (i === res.length - 1) {
				const g = e.coordinate + s / 2 - end;
				if (g > 0) e.tickCoord = e.coordinate - g;
			}
			if (e.tickCoord < start || e.tickCoord > end) continue;
			if (e.tickCoord - s / 2 - start >= 0 && e.tickCoord + s / 2 - end <= 0) {
				end = e.tickCoord - (s / 2 + gap);
				e.show = true;
			}
		}
		return res.filter((e) => e.show);
	}

	// ---- recharts' rectangle path (rounded corners [tl, tr, br, bl])
	function rect(x, y, w, h, r) {
		const max = Math.min(Math.abs(w) / 2, Math.abs(h) / 2);
		const ys = h >= 0 ? 1 : -1, xs = w >= 0 ? 1 : -1;
		const cw = (h >= 0 && w >= 0) || (h < 0 && w < 0) ? 1 : 0;
		if (!(max > 0)) return `M${x},${y}h${w}v${h}h${-w}Z`;
		const n = r.map((v) => (v > max ? max : v));
		let p = `M${x},${y + ys * n[0]}`;
		if (n[0] > 0) p += `A${n[0]},${n[0]},0,0,${cw},${x + xs * n[0]},${y}`;
		p += `L${x + w - xs * n[1]},${y}`;
		if (n[1] > 0) p += `A${n[1]},${n[1]},0,0,${cw},${x + w},${y + ys * n[1]}`;
		p += `L${x + w},${y + h - ys * n[2]}`;
		if (n[2] > 0) p += `A${n[2]},${n[2]},0,0,${cw},${x + w - xs * n[2]},${y + h}`;
		p += `L${x + xs * n[3]},${y + h}`;
		if (n[3] > 0) p += `A${n[3]},${n[3]},0,0,${cw},${x},${y + h - ys * n[3]}`;
		return p + "Z";
	}

	// recharts' bar slots in a band: 10% category gap, 4px between bars, size capped at maxBarSize
	function barSlots(band, k, maxSize) {
		const offset = band * 0.1;
		let gap = 4;
		if (band - 2 * offset - (k - 1) * gap <= 0) gap = 0;
		let orig = (band - 2 * offset - (k - 1) * gap) / k;
		if (orig > 1) orig = Math.floor(orig);
		const size = Math.min(orig, maxSize);
		return Array.from({ length: k }, (_, i) => ({ offset: offset + (orig + gap) * i + (orig - size) / 2, size }));
	}

	const tipRow = (color, name, value) =>
		`<div class="tt-r"><span><i class="ltf-dot" style="background:${color}"></i>${esc(name)}</span><b class="num">${esc(value)}</b></div>`;

	function placeTip(tip, box, x, y) {
		const W = box.clientWidth, H = box.clientHeight;
		const tw = tip.offsetWidth, th = tip.offsetHeight;
		let tx = x + 10 + tw > W ? Math.max(0, x - tw - 10) : x + 10;
		let ty = y + 10 + th > H ? Math.max(0, y - th - 10) : y + 10;
		tip.style.transform = `translate(${tx}px, ${ty}px)`;
	}

	// ---- ComboChart: bars, lines and areas over categories (ComposedChart, margin 8/8/0/0, Y axis 52px)
	function combo(box, o, animate) {
		const p = palette();
		const W = box.clientWidth, H = o.height || 260;
		if (!W) return;
		const L = 52, R = W - 8, T = 8, B = H - 30;
		const data = o.data || [];
		const n = data.length;
		const series = o.series.map((s, i) => Object.assign({ color: p.series[i % 6] }, s, s.color ? { color: s.color } : {}));
		const bars = series.filter((s) => !s.type || s.type === "bar");
		const hasBar = bars.length > 0;
		let lo = 0, hi = -Infinity;
		data.forEach((d) => series.forEach((s) => {
			const v = +d[s.key] || 0;
			lo = Math.min(lo, v);
			hi = Math.max(hi, v);
		}));
		if (!Number.isFinite(hi)) hi = 0;
		const ticks = niceTicks(lo, Math.max(hi, lo), 5);
		const d0 = ticks[0], d1 = ticks[ticks.length - 1];
		const y = (v) => (d1 === d0 ? B : B - ((v - d0) / (d1 - d0)) * (B - T));
		const band = n ? (R - L) / n : R - L;
		const step = n > 1 ? (R - L) / (n - 1) : 0;
		const cx = (i) => (hasBar ? L + band * i + band / 2 : n > 1 ? L + step * i : (L + R) / 2);
		const fmtX = o.fmtX || ((v) => v);
		const parts = [];
		// grid
		ticks.forEach((t) => parts.push(`<line x1="${L}" x2="${R}" y1="${y(t)}" y2="${y(t)}" stroke="${p.grid}"/>`));
		// x axis
		parts.push(`<line x1="${L}" x2="${R}" y1="${B}" y2="${B}" stroke="${p.grid}"/>`);
		const xt = visibleTicks(data.map((d, i) => ({ coordinate: cx(i), value: fmtX(d[o.x]) })), (e) => textWidth(e.value, 11), 0, W, 8);
		xt.forEach((t) => parts.push(`<text x="${t.tickCoord}" y="${B + 8}" dy="0.71em" text-anchor="middle" fill="${p.text}" font-size="11">${esc(t.value)}</text>`));
		// y axis
		ticks.forEach((t) => parts.push(`<text x="${L - 8}" y="${y(t)}" dy="0.355em" text-anchor="end" fill="${p.text}" font-size="11">${esc(F().compact(t))}</text>`));
		parts.push(`<g class="ltf-cursor"></g>`);
		if (o.zero && d0 <= 0 && d1 >= 0) parts.push(`<line x1="${L}" x2="${R}" y1="${y(0)}" y2="${y(0)}" stroke="${p.text}" stroke-dasharray="3 3"/>`);
		// series in order
		const slots = barSlots(band, bars.length, 28);
		const base = d0 <= 0 && d1 >= 0 ? 0 : d1 < 0 ? d1 : d0;
		const areaBase = d1 < 0 ? d1 : Math.max(Math.min(d0, d1), 0);
		const clipId = "ltfc" + Math.random().toString(36).slice(2, 8);
		if (animate) parts.push(`<defs><clipPath id="${clipId}"><rect class="ltf-reveal" x="${L}" y="0" width="${R - L}" height="${H}"/></clipPath></defs>`);
		series.forEach((s) => {
			if (!s.type || s.type === "bar") {
				const slot = slots[bars.indexOf(s)];
				data.forEach((d, i) => {
					const v = +d[s.key] || 0;
					const top = y(v), h = y(base) - y(v);
					if (!h) return;
					const x = L + band * i + slot.offset;
					parts.push(`<path class="ltf-bar${animate ? (h > 0 ? " up" : " down") : ""}" d="${rect(x, top, slot.size, h, [3, 3, 0, 0])}" fill="${s.color}"/>`);
				});
				return;
			}
			const pts = data.map((d, i) => [cx(i), y(+d[s.key] || 0)]);
			const line = pts.map((q, i) => `${i ? "L" : "M"}${q[0]},${q[1]}`).join("");
			const clip = animate ? ` clip-path="url(#${clipId})"` : "";
			if (s.type === "area") {
				const yb = y(areaBase);
				parts.push(`<g${clip}><path d="${line}L${pts[pts.length - 1][0]},${yb}L${pts[0][0]},${yb}Z" fill="${s.color}" fill-opacity="0.12" stroke="none"/>` +
					`<path d="${line}" fill="none" stroke="${s.color}" stroke-width="2"/></g>`);
			} else {
				parts.push(`<path class="${animate ? "ltf-draw" : ""}" pathLength="1" d="${line}" fill="none" stroke="${s.color}" stroke-width="2.2"/>`);
			}
		});
		parts.push(`<g class="ltf-active"></g>`);
		box.innerHTML = `<svg width="${W}" height="${H}" class="ltf-svg">${parts.join("")}</svg><div class="ltf-tt-wrap"><div class="tt"></div></div>`;

		// tooltip, cursor and active dots
		const svg = box.querySelector("svg"), tipWrap = box.querySelector(".ltf-tt-wrap"), tip = tipWrap.firstChild;
		const cursor = svg.querySelector(".ltf-cursor"), active = svg.querySelector(".ltf-active");
		svg.onmousemove = (e) => {
			const r = svg.getBoundingClientRect();
			const mx = e.clientX - r.left, my = e.clientY - r.top;
			if (!n || mx < L || mx > R || my < T || my > B) return hide();
			const i = Math.max(0, Math.min(n - 1, hasBar ? Math.floor((mx - L) / band) : n > 1 ? Math.round((mx - L) / step) : 0));
			cursor.innerHTML = hasBar
				? `<rect x="${L + band * i}" y="${T}" width="${band}" height="${B - T}" fill="${p.grid}" opacity="0.35"/>`
				: `<line x1="${cx(i)}" x2="${cx(i)}" y1="${T}" y2="${B}" stroke="#ccc"/>`;
			active.innerHTML = series
				.filter((s) => s.type === "line" || s.type === "area")
				.map((s) => `<circle cx="${cx(i)}" cy="${y(+data[i][s.key] || 0)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/>`)
				.join("");
			tip.innerHTML = `<div class="tt-h">${esc(fmtX(data[i][o.x]))}</div>` + series.map((s) => tipRow(s.color, s.name, F().money(+data[i][s.key] || 0, o.cur, 0))).join("");
			tipWrap.style.visibility = "visible";
			placeTip(tipWrap, box, cx(i), my);
		};
		const hide = () => {
			cursor.innerHTML = active.innerHTML = "";
			tipWrap.style.visibility = "hidden";
		};
		svg.onmouseleave = hide;
	}

	// ---- HBar: horizontal bars (BarChart layout vertical, margin 0/12/0/0, category axis 150px)
	function wrapWords(text, width) {
		// recharts' Text breaks a tick label into lines, measuring words in the page's base font size
		const words = String(text).split(/[ \f\n\r\t\v\u2028\u2029]+/);
		const space = textWidth("\u00A0", 13.5);
		const lines = [];
		words.forEach((w) => {
			const ww = textWidth(w, 13.5);
			const cur = lines[lines.length - 1];
			if (cur && cur.width + ww + space < width) {
				cur.words.push(w);
				cur.width += ww + space;
			} else lines.push({ words: [w], width: ww });
		});
		return lines.map((l) => l.words.join(" "));
	}
	function hbar(box, o, animate) {
		const p = palette();
		const W = box.clientWidth, H = o.height || 260;
		if (!W) return;
		const L = 150, R = W - 12, T = 0, B = H - 30;
		const data = o.data || [];
		const n = data.length;
		const color = o.color || p.series[0];
		let lo = 0, hi = 0;
		data.forEach((d) => {
			lo = Math.min(lo, +d[o.value] || 0);
			hi = Math.max(hi, +d[o.value] || 0);
		});
		const ticks = niceTicks(lo, hi, 5);
		const d0 = ticks[0], d1 = ticks[ticks.length - 1];
		const x = (v) => (d1 === d0 ? L : L + ((v - d0) / (d1 - d0)) * (R - L));
		const band = n ? (B - T) / n : B - T;
		const slot = barSlots(band, 1, 18)[0];
		const parts = [];
		ticks.forEach((t) => parts.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${B}" stroke="${p.grid}"/>`));
		const xt = visibleTicks(ticks.map((t) => ({ coordinate: x(t), value: F().compact(t) })), (e) => textWidth(e.value, 11), 0, W, 5);
		xt.forEach((t) => parts.push(`<text x="${t.tickCoord}" y="${B + 8}" dy="0.71em" text-anchor="middle" fill="${p.text}" font-size="11">${esc(t.value)}</text>`));
		data.forEach((d, i) => {
			let label = String(d[o.label] || "");
			if (label.length > 22) label = label.slice(0, 21) + "…";
			const lines = wrapWords(label, 150);
			const cy = T + band * i + band / 2;
			// recharts writes calc((n-1)/2 * -1em + 0.355em) and reduces it to one em value
			const first = `${+(0.355 - (lines.length - 1) / 2).toFixed(3)}em`;
			parts.push(`<text x="${L - 8}" y="${cy}" text-anchor="end" fill="${p.text}" font-size="11">` +
				lines.map((l, j) => `<tspan x="${L - 8}" dy="${j ? "1em" : first}">${esc(l)}</tspan>`).join("") + `</text>`);
		});
		parts.push(`<g class="ltf-cursor"></g>`);
		data.forEach((d, i) => {
			const v = +d[o.value] || 0;
			const w = x(v) - x(Math.max(d0, Math.min(0, d1)));
			if (!w) return;
			parts.push(`<path class="ltf-bar${animate ? " side" : ""}${o.onClick ? " click" : ""}" data-i="${i}" d="${rect(x(Math.max(d0, Math.min(0, d1))), T + band * i + slot.offset, w, slot.size, [0, 3, 3, 0])}" fill="${color}"/>`);
		});
		box.innerHTML = `<svg width="${W}" height="${H}" class="ltf-svg">${parts.join("")}</svg><div class="ltf-tt-wrap"><div class="tt"></div></div>`;
		const svg = box.querySelector("svg"), tipWrap = box.querySelector(".ltf-tt-wrap"), tip = tipWrap.firstChild;
		const cursor = svg.querySelector(".ltf-cursor");
		const hide = () => {
			cursor.innerHTML = "";
			tipWrap.style.visibility = "hidden";
		};
		svg.onmousemove = (e) => {
			const r = svg.getBoundingClientRect();
			const mx = e.clientX - r.left, my = e.clientY - r.top;
			if (!n || mx < L || mx > R || my < T || my > B) return hide();
			const i = Math.max(0, Math.min(n - 1, Math.floor((my - T) / band)));
			cursor.innerHTML = `<rect x="${L}" y="${T + band * i}" width="${R - L}" height="${band}" fill="${p.grid}" opacity="0.35"/>`;
			tip.innerHTML = `<div class="tt-h">${esc(data[i][o.label])}</div>` + tipRow(color, "Value", F().money(+data[i][o.value] || 0, o.cur, 0));
			tipWrap.style.visibility = "visible";
			placeTip(tipWrap, box, mx, T + band * i + band / 2);
		};
		svg.onmouseleave = hide;
		if (o.onClick) svg.onclick = (e) => {
			const b = e.target.closest("[data-i]");
			if (b) o.onClick(data[+b.dataset.i]);
		};
	}

	// ---- Donut: pie with 62%/92% radii, 1.5° padding, total in the middle and a legend
	const polar = (cx, cy, r, a) => [cx + Math.cos(-RADIAN * a) * r, cy + Math.sin(-RADIAN * a) * r];
	function sector(cx, cy, ri, ro, a0, a1) {
		const delta = Math.sign(a1 - a0) * Math.min(Math.abs(a1 - a0), 359.999);
		const e = a0 + delta;
		const big = +(Math.abs(delta) > 180);
		const [x0, y0] = polar(cx, cy, ro, a0), [x1, y1] = polar(cx, cy, ro, e);
		const [x2, y2] = polar(cx, cy, ri, e), [x3, y3] = polar(cx, cy, ri, a0);
		return `M${x0},${y0}A${ro},${ro},0,${big},${+(a0 > e)},${x1},${y1}L${x2},${y2}A${ri},${ri},0,${big},${+(a0 <= e)},${x3},${y3}Z`;
	}
	function donut(o) {
		const p = palette();
		const colors = o.colors || p.series;
		const size = o.height || 240;
		const data = o.data || [];
		const total = data.reduce((a, d) => a + (+d[o.value] || 0), 0);
		const cx = size / 2, cy = size / 2;
		const maxR = (size - 10) / 2;
		const ri = maxR * 0.62, ro = maxR * 0.92;
		const nz = data.filter((d) => +d[o.value]).length;
		const real = 360 - nz * 1.5;
		let a = 0;
		const paths = data.map((d, i) => {
			const v = +d[o.value] || 0;
			const start = i ? a + (v ? 1.5 : 0) : 0;
			const end = start + (total ? (v / total) * real : 0);
			a = end;
			return v ? `<path data-i="${i}" d="${sector(cx, cy, ri, ro, start, end)}" fill="${colors[i % colors.length]}" stroke="${p.surface}" stroke-width="2"/>` : "";
		});
		return (
			`<div class="ltf-row ltf-donut" style="align-items:center;gap:18px;flex-wrap:wrap">` +
			`<div class="ltf-donut-box" style="height:${size}px;width:${size}px;flex-shrink:0;position:relative">` +
			`<svg width="${size}" height="${size}" class="ltf-svg">${paths.join("")}</svg>` +
			`<div class="ltf-donut-mid"><div><div class="xs muted">Total</div><div style="font-weight:700">${esc(F().compact(total, o.cur))}</div></div></div>` +
			`<div class="ltf-tt-wrap"><div class="tt"></div></div></div>` +
			`<div class="ltf-col ltf-grow" style="gap:7px;min-width:160px">` +
			data.map((d, i) => `<div class="ltf-row small" style="gap:8px"><i class="ltf-dot" style="background:${colors[i % colors.length]}"></i><span class="ltf-grow muted">${esc(d[o.label] || "")}</span><b class="num">${total ? (((+d[o.value] || 0) / total) * 100).toFixed(1) : 0}%</b></div>`).join("") +
			`</div></div>`
		);
	}
	function bindDonut(el, o) {
		const box = el.querySelector(".ltf-donut-box");
		if (!box) return;
		const svg = box.querySelector("svg"), tipWrap = box.querySelector(".ltf-tt-wrap"), tip = tipWrap.firstChild;
		const total = (o.data || []).reduce((a, d) => a + (+d[o.value] || 0), 0);
		svg.onmousemove = (e) => {
			const s = e.target.closest("[data-i]");
			if (!s) return (tipWrap.style.visibility = "hidden");
			const d = o.data[+s.dataset.i];
			const r = svg.getBoundingClientRect();
			tip.innerHTML = `<div class="tt-h">${esc(d[o.label])}</div><b class="num">${esc(F().money(+d[o.value], o.cur, 0))}</b> · ${((+d[o.value] / total) * 100).toFixed(1)}%`;
			tipWrap.style.visibility = "visible";
			placeTip(tipWrap, box, e.clientX - r.left, e.clientY - r.top);
		};
		svg.onmouseleave = () => (tipWrap.style.visibility = "hidden");
	}

	const legend = (items) => `<div class="ltf-legend">${items.map(([l, c]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join("")}</div>`;
	return { combo, hbar, donut, bindDonut, legend, palette };
})();

// ==============================================================================================
// dashboard
const LTF_TONES = [
	[/^(Paid|Completed|Submitted|Approved|Cleared|Accepted|Reported|Ordered|In Stock|Active|Delivered|Posted|Profitable|Open period|Quotes Received)$/i, "success"],
	[/(Overdue|Rejected|Bounced|Cancelled|Lost|Expired|loss|Inactive|Closed)/i, "danger"],
	[/(Pending|Unpaid|Draft|Returned|Partly|To Bill|In Hand|Awaiting|Near|Break-even|Due|Issued|RFQ Sent)/i, "warning"],
	[/(To Deliver|To Receive|Open|Deposited|Return|In Transit)/i, "info"],
];
const LTF_TOURS = [
	{ title: "Quote to cash", need: "sal", route: ["List", "Quotation"], steps: ["Open a quotation and convert it to a sales order", "Deliver it from the warehouse (stock and cost of sales post)", "Invoice it, then record the customer receipt"] },
	{ title: "Credit control", need: "approve_so", route: ["List", "Workflow Action"], options: { status: "Open" }, steps: ["A sales order over the credit limit waits for approval", "Approve, reject or return it with a comment", "The order is released for delivery on approval"] },
	{ title: "Procure to pay", need: "pur", route: ["List", "Request for Quotation"], steps: ["Compare three supplier quotations side by side", "Create the purchase order from the best quote", "Receive goods, add landed cost, book the bill"] },
	{ title: "Saudi e-invoice", need: "fin", route: ["List", "Sales Invoice"], options: { company: "Life Time Fitness Trading Co." }, co: "SA", steps: ["Pick a KSA invoice", "Check its VAT and the ZATCA QR data", "Print the bilingual invoice with its ZATCA QR"] },
	{ title: "Month-end", need: "fin", route: ["List", "Accounting Period"], steps: ["Revalue foreign currency payables", "Review the trial balance", "Close the period to freeze postings"] },
	{ title: "Group reporting", need: "fin", multi: true, route: ["query-report", "Consolidated Financial Statement"], steps: ["Switch the company selector", "See balance sheet and P&L per company", "Consolidate in AED with inter-company eliminated"] },
];

class LTFDashboard {
	constructor(page) {
		this.page = page;
		this.loaded_at = 0;
		this.period = localStorage.getItem("ltf_dash_period") || "year";
		this.custom = null;
		this.charts = [];
		this.$root = $('<div class="ltf-dash"></div>').appendTo(page.main);
		this.$root.html(`<div class="ltf-dash-loading">${__("Loading dashboard…")}</div>`);
		this.bind();
		this.load();
		document.addEventListener("ltf:prefs", () => {
			if (this.stale()) this.load();
		});
		document.addEventListener("ltf:theme", () => this.d && this.render(false));
		let w = 0;
		new ResizeObserver(() => {
			const nw = this.$root[0].clientWidth;
			if (nw && nw !== w && this.d) {
				w = nw;
				this.drawCharts(false);
			}
		}).observe(this.$root[0]);
	}

	prefs() {
		const p = (window.ltf && ltf.prefs) || {};
		return { scope: p.scope || "ALL", fy: p.fy || String(new Date().getFullYear()) };
	}
	stale() {
		const p = this.prefs();
		return !this.d || this.asked.scope !== p.scope || this.asked.fy !== p.fy;
	}

	// ------------------------------------------------------------------ data
	load() {
		const p = this.prefs();
		this.asked = p;
		const args = { scope: p.scope, period: this.period, fy: p.fy };
		if (this.period === "custom" && this.custom) Object.assign(args, { from_date: this.custom.from, to_date: this.custom.to });
		this.$root.addClass("is-loading");
		return frappe
			.call({ method: "lifetime_fitness.ltf_dashboard.page.ltf_dashboard.ltf_dashboard.get_dashboard", args })
			.then((r) => {
				this.loaded_at = Date.now();
				this.d = r.message;
				if (!this.custom) this.custom = { from: frappe.datetime.add_days(this.d.anchor, -89), to: this.d.anchor };
				this.render(true);
			})
			.always(() => this.$root.removeClass("is-loading"));
	}

	bind() {
		const me = this;
		this.$root.on("click", "[data-period]", function () {
			me.period = $(this).attr("data-period");
			localStorage.setItem("ltf_dash_period", me.period);
			me.load();
		});
		this.$root.on("change", "input[data-custom]", function () {
			const v = $(this).val();
			if (!v) return;
			me.custom = Object.assign({}, me.custom, { [$(this).attr("data-custom")]: v });
			if (me.custom.from > me.custom.to) return me.render(false);
			me.load();
		});
		this.$root.on("click", "[data-route]", function (e) {
			e.preventDefault();
			const route = JSON.parse($(this).attr("data-route"));
			const opts = $(this).attr("data-options");
			if (opts) frappe.route_options = JSON.parse(opts);
			frappe.set_route(...route);
		});
		this.$root.on("click", "[data-tours]", () => this.tours());
	}

	// ------------------------------------------------------------------ helpers
	esc(s) {
		return ltf.esc(s);
	}
	ic(name, size = 15, style = "") {
		return ltf.icon(name, size, "", style);
	}
	route(route, options) {
		return `data-route='${this.esc(JSON.stringify(route))}'${options ? ` data-options='${this.esc(JSON.stringify(options))}'` : ""}`;
	}
	coOpts() {
		return this.d.scope === "ALL" ? {} : { company: this.d.scope };
	}
	co(abbr) {
		const c = (this.d.companies || []).find((x) => x.abbr === abbr) || { abbr, color: "#78716c", name: abbr };
		return ltf.coTag(c);
	}
	badge(text, tone) {
		const t = tone || (LTF_TONES.find(([re]) => re.test(text)) || [])[1] || "";
		return `<span class="ltf-badge ${t}">${this.esc(text)}</span>`;
	}
	delta(cur, prev, invert) {
		if (!prev) return `<span class="ltf-delta flat">${this.ic("minus", 11)}n/a</span>`;
		const pct = ((cur - prev) / Math.abs(prev)) * 100;
		const up = pct > 0.05, down = pct < -0.05;
		const good = invert ? down : up, bad = invert ? up : down;
		return `<span class="ltf-delta ${good ? "up" : bad ? "down" : "flat"}">${up ? this.ic("arrow-up-right", 12) : down ? this.ic("arrow-down-right", 12) : this.ic("minus", 11)}${Math.abs(pct).toFixed(1)}%</span>`;
	}
	card({ title, sub, actions, body, flush, cls, style }) {
		return `<section class="ltf-card ${cls || ""}"${style ? ` style="${style}"` : ""}>` +
			(title || actions ? `<div class="ltf-card-h"><div class="ltf-grow"><h3>${title || ""}</h3>${sub ? `<div class="sub">${sub}</div>` : ""}</div>${actions || ""}</div>` : "") +
			`<div class="ltf-card-b${flush ? " flush" : ""}">${body}</div></section>`;
	}
	btn(label, route, options) {
		return `<button class="ltf-btn sm ghost" ${this.route(route, options)}>${this.esc(label)}</button>`;
	}
	empty(title) {
		return `<div class="ltf-empty"><div class="e-ic">${this.ic("inbox", 20)}</div><div style="font-weight:650;color:var(--ltf-text)">${this.esc(title)}</div></div>`;
	}
	progress(pct, tone) {
		return `<div class="ltf-progress ${tone || (pct > 90 ? "bad" : pct > 75 ? "warn" : "")}"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
	}
	chart(kind, opts) {
		this.charts.push({ kind, opts });
		return `<div class="ltf-ch" data-chart="${this.charts.length - 1}" style="height:${opts.height || 260}px"></div>`;
	}

	// ------------------------------------------------------------------ render
	render(animate) {
		const d = this.d, f = ltf.fmt, cur = d.currency, p = d.perms;
		const fin = p.fin, sal = p.sal, stk = p.stk, pur = p.pur;
		const pal = LTFChart.palette().series;
		this.charts = [];
		this.animate = animate;
		const fmtX = d.daily ? (v) => f.date(v).slice(0, 6) : f.month;
		const html = [];

		// hero
		const allowed = d.companies || [];
		const scopeText = d.scope === "ALL"
			? `${allowed.length === 3 ? "All companies" : allowed.map((c) => c.short).join(" and ")}, consolidated in AED at demo rates`
			: (allowed.find((c) => c.name === d.scope) || {}).name || d.scope;
		const eyebrow = new Date(d.today + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
		const custom = this.period === "custom";
		const bad = custom && this.custom && this.custom.from > this.custom.to;
		html.push(
			`<div class="ltf-hero"><div class="ltf-grow"><div class="eyebrow">${this.esc(eyebrow)}</div><h1>Dashboard</h1>` +
			`<div class="sub">${this.esc(scopeText)} · ${f.date(d.from)} – ${f.date(d.to)} <span class="faint">· compared with ${f.date(d.prev_from)} – ${f.date(d.prev_to)}</span></div></div>` +
			`<div class="ltf-row wrap">` +
			`<button class="ltf-btn primary" data-tours="1">${this.ic("play-circle")}Guided tours</button>` +
			`<div class="ltf-seg">${[["today", "Today"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"], ["custom", "Custom"]].map(([k, l]) => `<button class="${this.period === k ? "on" : ""}" data-period="${k}">${l}</button>`).join("")}</div>` +
			(custom
				? `<span class="ltf-row" style="gap:6px">${this.ic("calendar-range", 16, "opacity:.6")}<input type="date" class="ltf-input sm" style="width:140px" data-custom="from" value="${this.custom.from}" max="${this.custom.to}"><span class="faint">to</span><input type="date" class="ltf-input sm" style="width:140px" data-custom="to" value="${this.custom.to}" min="${this.custom.from}" max="${d.today}"></span>`
				: "") +
			`</div></div>`
		);
		if (bad) html.push(`<div class="ltf-callout warning mb-16">The start date must be before the end date.</div>`);

		// business health
		if (fin) {
			const H = d.health, pl = d.pl, plp = d.plp;
			const hic = H.tone === "success" ? "check-circle2" : H.tone === "danger" ? "alert-triangle" : "minus-circle";
			const cells = [["Revenue", pl.net_revenue, plp.net_revenue], ["Cost of sales", pl.cost_of_sales, plp.cost_of_sales], ["Gross profit", pl.gross, plp.gross], ["Operating expenses", pl.opex_total, plp.opex_total], ["Net profit", pl.net, plp.net]];
			html.push(
				`<section class="ltf-card ltf-health mb-16" aria-label="Business health"><div class="h-left">` +
				`<div class="small muted">Business health · ${this.period === "year" ? `FY ${d.fy} to date` : "selected period"}</div>` +
				`<div class="h-status" style="color:var(--ltf-${H.tone})"><span class="ring" style="background:var(--ltf-${H.tone}-soft)">${this.ic(hic, 20)}</span>${this.esc(H.status)}</div>` +
				`<div class="small muted">Calculated from posted revenue, cost of sales and operating expenses. Break-even is a net result within ±0.5% of revenue.</div></div>` +
				`<div class="h-grid">` +
				cells.map(([l, v, pv]) => `<div class="h-cell"><div class="l">${l}</div><div class="v"${l === "Net profit" ? ` style="color:var(--ltf-${v >= 0 ? "success" : "danger"})"` : ""}>${f.compact(v, cur)}</div><div class="op">${this.delta(v, pv, l === "Cost of sales" || l === "Operating expenses")}</div></div>`).join("") +
				`<div class="h-cell"><div class="l">Net margin</div><div class="v">${f.pct(pl.margin)}</div><div class="op">Gross margin ${f.pct(pl.gross_margin)}</div></div>` +
				`</div></section>`
			);
		}

		// KPIs
		const PL = ["query-report", "Profit and Loss Statement"];
		const co = this.coOpts();
		const KPIS = [
			{ k: "revenue", label: "Revenue", icon: "trending-up", route: fin ? PL : ["query-report", "Sales Register"], show: fin || sal },
			{ k: "expenses", label: "Expenses", icon: "receipt", route: PL, invert: true, show: fin },
			{ k: "net", label: "Net profit", icon: "piggy-bank", route: PL, show: fin },
			{ k: "gross", label: "Gross profit", icon: "wallet", route: ["query-report", "Gross Profit"], show: fin || sal },
			{ k: "margin", label: "Net profit margin", icon: "percent", route: PL, pct: true, show: fin },
			{ k: "cash", label: "Cash & bank", icon: "landmark", route: ["List", "Bank Account"], show: fin, noco: true },
			{ k: "ar", label: "Accounts receivable", icon: "arrow-down-to-line", route: ["query-report", "Accounts Receivable"], invert: true, show: fin },
			{ k: "ap", label: "Accounts payable", icon: "arrow-up-from-line", route: ["query-report", "Accounts Payable"], invert: true, show: fin },
			{ k: "inv", label: "Inventory valuation", icon: "package", route: ["query-report", "Stock Balance"], show: fin || stk },
			{ k: "out", label: "Outstanding invoices", icon: "file-warning", route: ["List", "Sales Invoice"], invert: true, show: fin || sal, opts: Object.assign({ outstanding_amount: [">", 0], docstatus: 1, is_return: 0 }, co) },
		].filter((x) => x.show);
		html.push(
			`<div class="ltf-grid g5 mb-16">` +
			KPIS.map((x) => {
				const [v, pv] = d.kpi[x.k];
				const foot = x.pct
					? `<span class="ltf-delta ${v >= pv ? "up" : "down"}">${v >= pv ? "+" : ""}${(v - pv).toFixed(1)} pts</span>`
					: this.delta(v, pv, x.invert);
				const note = x.k === "out" ? `${d.outstanding.count} open · ${d.outstanding.overdue_count} overdue` : `vs ${x.pct ? f.pct(pv) : f.compact(pv, cur)}`;
				return `<button class="ltf-card ltf-kpi" ${this.route(x.route, x.opts || (x.noco ? null : co))} title="Open ${this.esc(x.label.toLowerCase())}">` +
					`<div class="k-top"><span class="k-ic">${this.ic(x.icon)}</span>${x.label}</div>` +
					`<div class="k-val"${x.k === "net" ? ` style="color:var(--ltf-${v >= 0 ? "success" : "danger"})"` : ""}>${x.pct ? f.pct(v) : f.compact(v, cur)}</div>` +
					`<div class="k-foot">${foot}<span>${note}</span></div></button>`;
			}).join("") +
			`</div>`
		);

		// revenue vs expenses / sales trend, revenue by company
		const byCo = (d.by_company || []).map((x) => Object.assign({}, x, { name: x.name }));
		const coCard = this.card({
			title: "Revenue by company",
			sub: "Before inter-company eliminations · AED at demo rates",
			body:
				(byCo.some((x) => x.revenue_aed) ? `<div class="ltf-donut-slot" data-donut="co"></div>` : this.empty("No revenue in this period")) +
				(fin ? `<div class="ltf-col mt-16" style="gap:8px">${byCo.map((x) => `<div class="ltf-row small">${this.co(x.abbr)}<span class="ltf-grow muted">Net profit</span><b class="num ${x.net_aed >= 0 ? "pos" : "neg"}">${f.money(x.net_aed, "AED", 0)}</b></div>`).join("")}</div>` : ""),
		});
		this.donuts = { co: { data: byCo.filter((x) => x.revenue_aed > 0), label: "name", value: "revenue_aed", cur: "AED", height: 200 } };
		if (fin) {
			html.push(`<div class="ltf-grid g-2-1 mb-16">` +
				this.card({
					title: "Revenue vs expenses", sub: d.daily ? "Daily" : "Monthly",
					actions: LTFChart.legend([["Revenue", pal[0]], ["Expenses", pal[2]], ["Net profit", pal[1]]]),
					body: this.chart("combo", { data: d.series, x: "key", cur, fmtX, zero: true, series: [{ key: "revenue", name: "Revenue" }, { key: "expenses", name: "Expenses", color: pal[2] }, { key: "net", name: "Net profit", type: "line", color: pal[1] }] }),
				}) + coCard + `</div>`);
		} else if (sal) {
			html.push(`<div class="ltf-grid g-2-1 mb-16">` +
				this.card({ title: "Sales trend", sub: d.daily ? "Daily net sales" : "Monthly net sales", body: this.chart("combo", { data: d.series, x: "key", cur, fmtX, series: [{ key: "revenue", name: "Net sales" }] }) }) +
				coCard + `</div>`);
		}

		// purchases (purchase roles without finance)
		if (!fin && pur) {
			const po = d.open_po || [];
			html.push(`<div class="ltf-grid g-2-1 mb-16">` +
				this.card({ title: "Purchases", sub: "Supplier bills including VAT", body: this.chart("combo", { data: d.series, x: "key", cur, fmtX, series: [{ key: "purchases", name: "Purchases", color: pal[3] }] }) }) +
				this.card({
					title: "Open purchase orders", sub: `${po.length} waiting for receipt or bill`, flush: true, actions: this.btn("Open", ["List", "Purchase Order"]),
					body: po.map((x) => `<div class="ltf-lrow click" ${this.route(["Form", "Purchase Order", x.name])}>${this.co(x.abbr)}<div class="ltf-col ltf-grow" style="gap:0;min-width:0"><b style="font-weight:600">${this.esc(x.name)}</b><span class="xs muted">${this.esc(x.supplier_name)} · ${this.esc(x.status)}</span></div><span class="num small">${f.compact(x.base_grand_total, x.currency)}</span></div>`).join("") || this.empty("No open purchase orders"),
				}) + `</div>`);
		}

		// profit trend, cash flow
		if (fin) {
			html.push(`<div class="ltf-grid g2 mb-16">` +
				this.card({ title: "Profit trend", sub: "Gross and net profit", body: this.chart("combo", { data: d.series, x: "key", cur, fmtX, height: 240, zero: true, series: [{ key: "gross", name: "Gross profit", type: "area", color: pal[0] }, { key: "net", name: "Net profit", type: "line", color: pal[1] }] }) }) +
				this.card({ title: "Cash flow", sub: "Money in and out of cash and bank accounts", body: this.chart("combo", { data: d.series, x: "key", cur, fmtX, height: 240, zero: true, series: [{ key: "cash_in", name: "Cash in", color: pal[1] }, { key: "cash_out", name: "Cash out", color: pal[3] }, { key: "net_cash", name: "Net cash", type: "line", color: pal[4] }] }) }) +
				`</div>`);
		}

		// top products, sales people
		if (sal) {
			const top = d.top || [], sp = d.sales_people || [];
			html.push(`<div class="ltf-grid g2 mb-16">` +
				this.card({
					title: "Top-selling products", sub: "By net sales value", actions: this.btn("View all", ["query-report", "Sales Analytics"]),
					body: top.length ? this.chart("hbar", { data: top, label: "name", value: "revenue", cur, height: 260, onClick: (x) => frappe.set_route("Form", "Item", x.item) }) : this.empty("No sales in this period"),
				}) +
				this.card({
					title: "Sales by salesperson", sub: "Net sales value",
					body: sp.length ? this.chart("hbar", { data: sp, label: "name", value: "revenue", cur, height: 260, color: pal[4] }) : this.empty("No sales in this period"),
				}) + `</div>`);
		}

		// ageing, expense breakdown
		if (fin) {
			const asAt = `As at ${f.date(d.today)}`;
			const opex = (d.opex || []).filter((x) => x.value > 0);
			this.donuts.opex = { data: opex, label: "name", value: "value", cur, height: 170 };
			html.push(`<div class="ltf-grid g3 mb-16">` +
				this.card({ title: "Receivables ageing", sub: asAt, actions: this.btn("Details", ["query-report", "Accounts Receivable"], co), body: this.chart("combo", { data: d.ar_ageing, x: "bucket", cur, height: 210, series: [{ key: "amount", name: "Receivable", color: pal[0] }] }) }) +
				this.card({ title: "Payables ageing", sub: asAt, actions: this.btn("Details", ["query-report", "Accounts Payable"], co), body: this.chart("combo", { data: d.ap_ageing, x: "bucket", cur, height: 210, series: [{ key: "amount", name: "Payable", color: pal[2] }] }) }) +
				this.card({ title: "Expense breakdown", sub: "Operating expenses in the period", body: d.pl.opex_total ? `<div class="ltf-donut-slot" data-donut="opex"></div>` : this.empty("No expenses in this period") }) +
				`</div>`);
		}

		// inventory turnover
		if (fin || stk) {
			const cat = d.categories || [];
			html.push(this.card({
				title: "Inventory turnover by category", sub: "Stock value now, cost of goods sold in the period, annualised turnover", cls: "mb-16",
				actions: this.btn("Stock ageing", ["query-report", "Stock Ageing"], co),
				body: `<div class="ltf-grid g-3-2">` +
					this.chart("combo", { data: cat, x: "category", cur, height: 230, series: [{ key: "value", name: "Stock value", color: pal[0] }, { key: "cogs", name: "Cost of sales", color: pal[1] }] }) +
					`<div class="ltf-table-wrap"><table class="ltf-t"><thead><tr><th>Category</th><th class="r">Stock value</th><th class="r">Turnover</th><th class="r">Days on hand</th></tr></thead><tbody>` +
					cat.map((x) => `<tr><td>${this.esc(x.category)}</td><td class="r">${f.compact(x.value, cur)}</td><td class="r">${(+x.turnover).toFixed(1)}×</td><td class="r">${x.days_on_hand || "—"}</td></tr>`).join("") +
					`</tbody></table></div></div>`,
			}));
		}

		// work queues
		const ap = d.approvals || [];
		const canWA = frappe.boot.user.name === "Administrator" || frappe.model.can_read("Workflow Action");
		const queues = [
			this.card({
				title: "Pending approvals", sub: `${d.approvals_count} waiting`, flush: true,
				actions: canWA ? this.btn("Open", ["List", "Workflow Action"], { status: "Open" }) : "",
				body: ap.map((a) => `<div class="ltf-lrow click" ${this.route(["Form", a.doctype, a.name])}>${this.co(a.abbr)}<div class="ltf-col ltf-grow" style="gap:0;min-width:0"><b class="ell" style="font-weight:600">${this.esc(a.summary)}</b><span class="xs muted">${this.esc(a.reason)}</span></div>${a.mine ? this.badge("Your action", "warning") : `<span class="num small">${f.compact(a.amount, a.currency)}</span>`}</div>`).join("") || this.empty("Nothing waiting"),
			}),
		];
		if (fin || stk) {
			const low = d.low_stock || [];
			queues.push(this.card({
				title: "Low stock alerts", sub: `${d.low_stock_count} items below reorder level`, flush: true,
				actions: this.btn("Reorder", ["query-report", "Itemwise Recommended Reorder Level"]),
				body: low.map((x) => `<div class="ltf-lrow click" ${this.route(["Form", "Item", x.item_code])}>${this.co(x.abbr)}<div class="ltf-col ltf-grow" style="gap:3px"><b style="font-weight:600">${this.esc(x.item_name)}</b>${this.progress((x.qty / x.lvl) * 100, x.qty === 0 ? "bad" : "warn")}</div><span class="num small nowrap">${+x.qty} / ${+x.lvl}</span></div>`).join("") || this.empty("All items above reorder level"),
			}));
		}
		if (fin || sal) {
			const od = d.overdue || [];
			queues.push(this.card({
				title: "Overdue invoices", sub: "Oldest first", flush: true,
				actions: fin ? this.btn("Collections", ["query-report", "Accounts Receivable"], co) : this.btn("Invoices", ["List", "Sales Invoice"], co),
				body: od.map((x) => `<div class="ltf-lrow click" ${this.route(["Form", "Sales Invoice", x.name])}>${this.co(x.abbr)}<div class="ltf-col ltf-grow" style="gap:0"><b style="font-weight:600">${this.esc(x.customer_name)}</b><span class="xs muted">${this.esc(x.name)} · ${x.days} days overdue</span></div><span class="num small neg">${f.money(x.outstanding, x.currency, 0)}</span></div>`).join("") || this.empty("No overdue invoices"),
			}));
		}
		html.push(`<div class="ltf-grid g3">${queues.join("")}</div>`);

		// recent transactions
		html.push(this.card({
			title: "Recent transactions", flush: true, cls: "mt-16",
			body: (d.recent || []).map((x) => `<div class="ltf-lrow click" ${this.route(["Form", x.doctype, x.name])}>${this.co(x.abbr)}<span class="mono" style="width:160px">${this.esc(x.name)}</span><span class="ltf-grow">${this.esc(x.doctype)}${x.party ? ` · ${this.esc(x.party)}` : ""}</span><span class="small muted hide-sm">${f.date(x.date)}</span>${this.badge(x.status)}<span class="num" style="width:120px;text-align:right">${f.money(x.amount, x.currency, 0)}</span></div>`).join(""),
		}));

		this.$root.html(html.join(""));
		this.$root.find("[data-donut]").each((_, el) => {
			const o = this.donuts[el.dataset.donut];
			const tmp = document.createElement("div");
			tmp.innerHTML = LTFChart.donut(o);
			const node = tmp.firstChild;
			el.replaceWith(node);
			LTFChart.bindDonut(node, o);
			if (animate) node.classList.add("anim");
		});
		this.drawCharts(animate);
	}

	drawCharts(animate) {
		this.$root.find("[data-chart]").each((_, el) => {
			const c = this.charts[+el.dataset.chart];
			if (c) LTFChart[c.kind](el, c.opts, animate);
		});
	}

	// ------------------------------------------------------------------ guided tours
	tours() {
		const d = this.d;
		const close = () => {
			ov.remove();
			$(document).off("keydown.ltf-tours");
		};
		const ov = $(`<div class="ltf-overlay"><div class="ltf-modal wide" role="dialog" aria-modal="true"><div class="modal-h"><h3>Guided tours</h3><button class="ltf-btn ghost icon sm" aria-label="Close" data-x>${this.ic("x", 16)}</button></div><div class="modal-b"><div class="ltf-dash-loading" style="padding:20px 0">Loading…</div></div><div class="modal-f"><button class="ltf-btn" data-x>Close</button></div></div></div>`).appendTo(document.body);
		ov.on("mousedown", (e) => e.target === ov[0] && close());
		ov.on("click", "[data-x]", close);
		$(document).on("keydown.ltf-tours", (e) => e.key === "Escape" && close());
		frappe.xcall("lifetime_fitness.shell.demo_counts").then((c) => {
			const a = c.access;
			const ok = (t) => (t.need === "approve_so" ? c.can_approve_so : a[t.need]) && (!t.multi || (d.companies || []).length > 1) && (!t.co || (d.companies || []).some((x) => x.abbr === t.co));
			const list = LTF_TOURS.filter(ok);
			const n = (v) => Number(v).toLocaleString("en-US");
			ov.find(".modal-b").html(
				`<p class="small muted" style="margin-top:0">Short flows that each open the right screen with live data. Only the flows your role can complete are listed.</p>` +
				`<div class="ltf-grid g2" style="gap:12px">` +
				list.map((t, i) => `<a href="#" class="ltf-card ltf-tour" ${this.route(t.route, t.options)}><div class="ltf-row">${this.ic("play-circle", 17, "color:var(--ltf-600)")}<b class="ltf-grow">${i + 1}. ${this.esc(t.title)}</b>${this.ic("arrow-right", 14, "color:var(--ltf-text-3)")}</div><ol class="small muted">${t.steps.map((s) => `<li>${this.esc(s)}</li>`).join("")}</ol></a>`).join("") +
				`</div><div class="ltf-callout neutral mt-16 small"><div><b>Data in this demo.</b> Fictional: ${c.companies} companies, ${n(c.customers)} customers, ${n(c.suppliers)} suppliers, ${n(c.items)} items, ${n(c.documents)} documents you can open${c.postings != null ? `, ${n(c.postings)} ledger postings` : ""}, ${c.from ? new Date(c.from + "T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "January 2025"} to ${ltf.fmt.date(c.today)}. Every figure is calculated from posted documents.</div></div>`
			);
			ov.on("click", ".ltf-tour", (e) => {
				e.preventDefault();
				const el = e.currentTarget;
				close();
				const opts = el.getAttribute("data-options");
				if (opts) frappe.route_options = JSON.parse(opts);
				frappe.set_route(...JSON.parse(el.getAttribute("data-route")));
			});
		});
	}
}
