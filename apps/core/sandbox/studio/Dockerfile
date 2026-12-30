# Sandbox for analyst_design. Built once, run with no network, no mounts, read-only root and an unprivileged user.
#   docker build -t viper-studio:1 apps/core/sandbox/studio
FROM node:22-bookworm-slim AS js
WORKDIR /js
RUN npm init -y >/dev/null && npm install --ignore-scripts --no-audit --no-fund echarts@5.6.0 chart.js@4.4.9 d3@7.9.0 \
 && mkdir out && cp node_modules/echarts/dist/echarts.min.js node_modules/chart.js/dist/chart.umd.js node_modules/d3/dist/d3.min.js out/

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends chromium tini \
      libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-writer-nogui \
      fonts-inter fonts-roboto fonts-open-sans fonts-lato fonts-noto-core fonts-noto-color-emoji fonts-liberation fonts-crosextra-carlito \
 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt /opt/studio/requirements.txt
RUN pip install --no-cache-dir --no-compile -r /opt/studio/requirements.txt
COPY --from=js /js/out /opt/studio/js
COPY runner.py /opt/studio/runner.py
COPY studio.py /opt/studio/lib/studio.py
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin studio \
 && find / -xdev -perm /6000 -type f -exec chmod a-s {} + \
 && chmod -R a+rX,go-w /opt/studio
ENV HOME=/tmp/home MPLCONFIGDIR=/tmp/mpl MPLBACKEND=Agg PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/opt/studio/lib \
    OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 LANG=C.UTF-8
USER 10001:10001
WORKDIR /work
ENTRYPOINT ["tini", "-s", "--", "python", "-I", "/opt/studio/runner.py"]
