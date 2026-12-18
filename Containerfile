# Lifetime Fitness ERP image: ERPNext + Frappe HR (built by frappe_docker's layered Containerfile
# from frappe_docker/apps.lifetime.json) plus this app.
#
# Build from this folder:
#   docker build -t lifetime/erpnext:16 -f Containerfile .
# The app uses plain CSS/JS assets, so no asset build step is needed.
ARG BASE_IMAGE=lifetime/erpnext-hrms:16
FROM ${BASE_IMAGE}

# PDF printing: Frappe v16 prints with its bundled Chromium headless shell, which needs these system
# libraries; Noto adds Arabic glyphs for the bilingual KSA tax invoice.
USER root
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
     fonts-noto-core fonts-liberation libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcups2t64 \
     libgbm1 libxcomposite1 libxdamage1 libxrandr2 libxkbcommon0 libpango-1.0-0 libcairo2 libasound2t64 \
     libnss3 libnspr4 libxfixes3 libdbus-1-3 \
  && rm -rf /var/lib/apt/lists/*

USER frappe
COPY --chown=frappe:0 . /home/frappe/frappe-bench/apps/lifetime_fitness

RUN cd /home/frappe/frappe-bench \
  && SITE_PACKAGES="$(env/bin/python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')" \
  && echo "/home/frappe/frappe-bench/apps/lifetime_fitness" > "${SITE_PACKAGES}/lifetime_fitness.pth" \
  && ln -sfn /home/frappe/frappe-bench/apps/lifetime_fitness/lifetime_fitness/public /home/frappe/frappe-bench/assets/lifetime_fitness \
  && env/bin/python -c "import lifetime_fitness; print('lifetime_fitness', lifetime_fitness.__version__)" \
  && (bench setup-chrome || echo "Chromium not downloaded now: Frappe fetches it on the first PDF")
