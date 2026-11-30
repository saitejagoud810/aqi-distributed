# Build context is the repo root (see docker-compose.yml)
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app/ml_service
COPY ml_service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common /app/common
COPY ml_service /app/ml_service
# Train at build time so the image always ships a model
RUN python train.py
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8002"]
