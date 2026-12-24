from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import datetime, timezone

from backend.app.config import get_settings
from backend.app.db import SessionLocal
from backend.app.models import Order, OrderEvent

ORDER_LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]

_STATUS_NOTES = {
    "ACCEPTED": "Restaurant accepted your order and started prep queue.",
    "PREPARING": "Kitchen is actively preparing your dishes.",
    "OUT_FOR_DELIVERY": "Delivery partner picked up your order and is on the way.",
    "DELIVERED": "Order delivered! Enjoy your meal.",
    "CANCELLED": "Order was cancelled.",
}

_ACTIVE_TASKS: dict[str, asyncio.Task] = {}
_SUBSCRIBERS: dict[str, set[asyncio.Queue]] = defaultdict(set)


def subscribe_order(order_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue(maxsize=32)
    _SUBSCRIBERS[order_id].add(queue)
    return queue


def unsubscribe_order(order_id: str, queue: asyncio.Queue) -> None:
    if order_id in _SUBSCRIBERS:
        _SUBSCRIBERS[order_id].discard(queue)
        if not _SUBSCRIBERS[order_id]:
            del _SUBSCRIBERS[order_id]


def publish_order_event(order_id: str, payload: dict) -> None:
    for queue in list(_SUBSCRIBERS.get(order_id, ())):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass


def cancel_simulator_task(order_id: str) -> None:
    task = _ACTIVE_TASKS.pop(order_id, None)
    if task and not task.done():
        task.cancel()


async def _run_order_progression(order_id: str, step_seconds: float) -> None:
    try:
        for next_status in ORDER_LIFECYCLE[1:]:
            await asyncio.sleep(step_seconds)
            db = SessionLocal()
            try:
                order = db.get(Order, order_id)
                if not order or order.status in {"CANCELLED", "DELIVERED"}:
                    return
                order.status = next_status
                order.updated_at = datetime.now(timezone.utc)
                note = _STATUS_NOTES[next_status]
                event = OrderEvent(order_id=order_id, status=next_status, note=note)
                db.add(event)
                db.commit()
                publish_order_event(
                    order_id,
                    {
                        "order_id": order_id,
                        "status": next_status,
                        "note": note,
                        "timestamp": order.updated_at.isoformat(),
                    },
                )
            finally:
                db.close()
    except asyncio.CancelledError:
        return
    finally:
        _ACTIVE_TASKS.pop(order_id, None)


def start_order_simulator(order_id: str) -> None:
    settings = get_settings()
    if not settings.enable_order_simulator or settings.order_sim_step_seconds <= 0:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    if order_id in _ACTIVE_TASKS and not _ACTIVE_TASKS[order_id].done():
        return
    task = loop.create_task(_run_order_progression(order_id, settings.order_sim_step_seconds))
    _ACTIVE_TASKS[order_id] = task
