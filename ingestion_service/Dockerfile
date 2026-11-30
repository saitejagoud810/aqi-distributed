# Build context is the repo root (see docker-compose.yml)
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app/ingestion_service
COPY ingestion_service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common /app/common
COPY ingestion_service /app/ingestion_service

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001"]
