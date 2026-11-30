# Build context is the repo root (see docker-compose.yml)
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app/sensor_service
COPY sensor_service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY common /app/common
COPY sensor_service /app/sensor_service

CMD ["python", "main.py"]
