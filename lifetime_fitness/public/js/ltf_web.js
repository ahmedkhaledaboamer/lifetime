// Lifetime Fitness sign-in page: the demo's two-panel layout around Frappe's own login form.
// Only adds markup; Frappe's login script keeps handling the form.
(function () {
	const IMG = "/assets/lifetime_fitness/images/";
	const DEMO_USERS = [
		["Omar Haddad", "omar.haddad@ltf.demo", "Super Admin", "AE, SA, QA"],
		["Priya Nair", "priya.nair@ltf.demo", "Finance Manager", "AE, SA, QA"],
		["Rahul Menon", "rahul.menon@ltf.demo", "Accountant", "AE"],
		["Faisal Al Qahtani", "faisal.alqahtani@ltf.demo", "Accountant", "SA"],
		["Sara Al Mansoori", "sara.almansoori@ltf.demo", "Sales Manager", "AE, SA, QA"],
		["Daniel Costa", "daniel.costa@ltf.demo", "Purchase Manager", "AE, SA, QA"],
		["Imran Sheikh", "imran.sheikh@ltf.demo", "Inventory Manager", "AE, SA"],
		["Mariam Khoury", "mariam.khoury@ltf.demo", "HR Manager", "AE, SA, QA"],
	];
	const initials = (n) => n.split(" ").map((x) => x[0]).slice(0, 2).join("");

	// line-art skyline drawn for the demo (generic towers, not a specific building set)
	function skyline() {
		const b = [[0, 70, 40], [44, 46, 30], [78, 96, 34], [116, 60, 26], [146, 120, 22], [172, 84, 36], [212, 52, 28], [244, 150, 18], [266, 100, 30], [300, 64, 40], [344, 132, 24], [372, 78, 34], [410, 56, 30], [444, 108, 26], [474, 72, 38], [516, 48, 34], [554, 90, 28], [586, 62, 34]];
		return (
			'<svg class="lb-sky" viewBox="0 0 620 190" preserveAspectRatio="xMidYMax meet" aria-hidden="true">' +
			b.map(([x, h, w]) => `<rect x="${x}" y="${190 - h}" width="${w}" height="${h}" rx="1"/>`).join("") +
			'<path d="M253 40 L253 20 M249 40 L257 40"/><path d="M157 70 L157 54"/><path d="M356 58 L356 44"/></svg>'
		);
	}

	function brandPanel() {
		const el = document.createElement("aside");
		el.className = "ltf-l-brand";
		el.innerHTML = `
			<div class="lb-top">
				<span class="client-logo"><img src="${IMG}ltf-logo.png" alt="Lifetime Fitness"></span>
				<div class="lb-rule"><i></i>ERP<i></i></div>
			</div>
			<div class="lb-mid">
				<div class="lb-welcome">Welcome</div>
				<h1>One ERP for UAE, Saudi Arabia and Qatar.</h1>
				<p>An ERP by Apexaora Innovations, set up for <b>Lifetime Fitness Store</b>.</p>
			</div>
			<div class="lb-foot">
				${skyline()}
				<div class="lb-place"><span>Dubai · Riyadh · Doha</span><i></i><span class="ar" lang="ar">دبي · الرياض · الدوحة</span></div>
				<div class="lb-powered"><span class="logo-plate"><img src="${IMG}apexaora-logo.jpg" alt="Apexaora Innovations"></span>Powered by <b>Apexaora ERP</b></div>
				<div class="lb-copy">© ${new Date().getFullYear()} Apexaora Innovations. Demonstration environment with fictional data.</div>
			</div>`;
		return el;
	}

	function demoGrid() {
		const box = document.createElement("div");
		box.className = "lc-demo";
		box.innerHTML =
			'<div class="lc-demo-h">Demo: sign in as</div>' +
			'<div class="lc-demo-note">Use the demo password you were given. Pick a role to see how access changes.</div>' +
			'<div class="lc-grid">' +
			DEMO_USERS.map(
				([name, email, role, cos]) =>
					`<button type="button" class="demo-acc" data-email="${email}" aria-label="Use the ${role} demo account, ${name}">` +
					`<span class="avatar-i">${initials(name)}</span>` +
					`<span class="da-text"><b class="da-name">${name}</b><span class="da-role">${role} · ${cos}</span></span></button>`
			).join("") +
			"</div>";
		box.addEventListener("click", (e) => {
			const btn = e.target.closest(".demo-acc");
			if (!btn) return;
			const email = document.querySelector(".for-login #login_email") || document.querySelector("#login_email");
			if (email) {
				email.value = btn.dataset.email;
				email.dispatchEvent(new Event("input", { bubbles: true }));
			}
			box.querySelectorAll(".demo-acc").forEach((b) => b.classList.toggle("on", b === btn));
			const pw = document.querySelector(".for-login #login_password") || document.querySelector("#login_password");
			if (pw) pw.focus();
		});
		return box;
	}

	function decorateCards() {
		document.querySelectorAll("#page-login .login-content.page-card").forEach((card) => {
			if (card.querySelector(".lc-eyebrow")) return;
			const head = card.querySelector(".page-card-head-text");
			if (head) {
				const eb = document.createElement("div");
				eb.className = "lc-eyebrow";
				eb.innerHTML = '<span class="ar" lang="ar">مرحباً بك</span><i></i>Welcome';
				head.insertBefore(eb, head.firstChild);
			}
			if (card.closest(".for-login")) {
				const sub = card.querySelector(".page-card-subtitle");
				if (sub) sub.textContent = "Use your Apexaora ERP account.";
				card.appendChild(demoGrid());
			}
		});
	}

	function init() {
		if (!document.getElementById("page-login") || document.body.classList.contains("ltf-login")) return;
		document.body.classList.add("ltf-login");
		document.body.insertBefore(brandPanel(), document.body.firstChild);
		decorateCards();
	}

	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
	else init();
})();
