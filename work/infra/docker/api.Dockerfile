# API, worker and migrations. Build context: work/
ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PHOENIX_VAR_DIR=/var/phoenix
WORKDIR /srv/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/alembic.ini ./
COPY backend/migrations ./migrations
COPY backend/phoenix ./phoenix
COPY backend/seed ./seed
RUN useradd --system --uid 10001 phoenix && install -d -o phoenix /var/phoenix
USER phoenix
CMD ["uvicorn", "phoenix.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header", "--no-access-log", "--proxy-headers", "--forwarded-allow-ips", "*"]
