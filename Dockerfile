FROM node:22-bookworm-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY components ./components
COPY lib ./lib
COPY backend/skills/catalog.json ./backend/skills/catalog.json
COPY backend/equipment/catalog.json ./backend/equipment/catalog.json
COPY backend/examples/demo-furniture.json ./backend/examples/demo-furniture.json
COPY public ./public
RUN npm run build

FROM python:3.12-slim-bookworm AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /srv/cfa
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install -r backend/requirements.txt \
    && groupadd --gid 10001 cfa \
    && useradd --uid 10001 --gid cfa --create-home --shell /usr/sbin/nologin cfa \
    && mkdir -p -m 0700 /var/lib/novelexia-cfa \
    && chown cfa:cfa /var/lib/novelexia-cfa
COPY backend/*.py ./backend/
COPY backend/skills ./backend/skills
COPY backend/equipment ./backend/equipment
COPY backend/examples/demo-furniture.json ./backend/examples/demo-furniture.json
COPY public/brand/novelexia-horizontal-dark.svg ./public/brand/novelexia-horizontal-dark.svg
COPY --from=frontend /app/dist ./dist
USER 10001:10001
ENV CFA_DATA_DIR=/var/lib/novelexia-cfa \
    CFA_FRONTEND_DIST=/srv/cfa/dist \
    CFA_PUBLIC_ORIGIN=https://cfa-studio.novelexia.com \
    CFA_COOKIE_SECURE=true \
    CFA_ALLOWED_ORIGINS= \
    PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1
CMD ["python", "-m", "backend.server", "--host", "0.0.0.0"]
