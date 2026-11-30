"""RabbitMQ helpers. All services share one durable topic exchange.

Routing keys:
    reading.raw.<city>        sensor      -> ingestion
    reading.processed.<city>  ingestion   -> ml-worker, gateway
    prediction.<city>         ml-worker   -> gateway
"""
import json
import logging
import os
import time

import pika

EXCHANGE = "aq.events"
log = logging.getLogger("broker")


def _url() -> str:
    return os.getenv("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/%2F")


def connect(retries: int = 60, delay: float = 2.0) -> pika.BlockingConnection:
    params = pika.URLParameters(_url())
    params.heartbeat = 60
    for attempt in range(1, retries + 1):
        try:
            return pika.BlockingConnection(params)
        except pika.exceptions.AMQPConnectionError:
            log.warning("RabbitMQ not ready (attempt %d/%d)", attempt, retries)
            time.sleep(delay)
    raise RuntimeError("could not connect to RabbitMQ")


# Work queues every service declares on connect (declaring is idempotent).
# Because publishers declare them too, a message sent before its consumer has
# started waits in the queue instead of being dropped by the exchange.
WORK_QUEUES = {
    "ingestion.raw": ["reading.raw.*"],
    "ml.work": ["reading.processed.*"],
}


def declare_topology(ch):
    ch.exchange_declare(EXCHANGE, exchange_type="topic", durable=True)
    for queue, keys in WORK_QUEUES.items():
        ch.queue_declare(queue, durable=True)
        for key in keys:
            ch.queue_bind(queue, EXCHANGE, routing_key=key)


class Publisher:
    """Not thread-safe: use one Publisher per thread."""

    def __init__(self):
        self._conn = None
        self._ch = None

    def _ensure(self):
        if self._conn is None or self._conn.is_closed:
            self._conn = connect()
            self._ch = self._conn.channel()
            declare_topology(self._ch)

    def publish(self, routing_key: str, payload: dict):
        for attempt in range(2):
            try:
                self._ensure()
                self._ch.basic_publish(
                    exchange=EXCHANGE,
                    routing_key=routing_key,
                    body=json.dumps(payload).encode(),
                    properties=pika.BasicProperties(content_type="application/json", delivery_mode=2),
                )
                return
            except pika.exceptions.AMQPError:
                self._conn = None
                if attempt == 1:
                    raise

    def process_events(self):
        """Keep heartbeats flowing while the publishing thread is idle."""
        if self._conn is not None and self._conn.is_open:
            self._conn.process_data_events(time_limit=0)


def consume_forever(queue: str, binding_keys: list, handler, prefetch: int = 10, exclusive: bool = False):
    """Blocking consume loop with auto-reconnect.

    Named durable queue  -> competing consumers (replicas share the work).
    exclusive=True       -> private queue per process (every replica gets every event).
    """
    while True:
        try:
            conn = connect()
            ch = conn.channel()
            declare_topology(ch)
            if exclusive:
                q = ch.queue_declare("", exclusive=True).method.queue
            else:
                ch.queue_declare(queue, durable=True)
                q = queue
            for key in binding_keys:
                ch.queue_bind(q, EXCHANGE, routing_key=key)
            ch.basic_qos(prefetch_count=prefetch)

            def _cb(channel, method, _props, body):
                try:
                    handler(json.loads(body))
                    channel.basic_ack(method.delivery_tag)
                except Exception:
                    log.exception("handler failed; message dropped")
                    channel.basic_nack(method.delivery_tag, requeue=False)

            ch.basic_consume(q, _cb)
            log.info("consuming %s %s", q, binding_keys)
            ch.start_consuming()
        except (pika.exceptions.AMQPError, RuntimeError):
            log.exception("consumer connection lost; reconnecting")
            time.sleep(3)
