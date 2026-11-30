# Build context is the repo root (see docker-compose.yml)
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app/gateway
COPY gateway/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common /app/common
COPY gateway /app/gateway
COPY frontend /app/frontend
ENV FRONTEND_DIR=/app/frontend
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
