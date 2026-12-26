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
_MAIN_LOOP: asyncio.AbstractEventLoop | None = None


def register_main_loop(loop: asyncio.AbstractEventLoop | None) -> None:
    """Register FastAPI's main asyncio loop so sync threadpool endpoints can schedule simulator tasks."""
    global _MAIN_LOOP
    _MAIN_LOOP = loop


def _target_loop() -> asyncio.AbstractEventLoop | None:
    if _MAIN_LOOP is not None and not _MAIN_LOOP.is_closed() and _MAIN_LOOP.is_running():
        return _MAIN_LOOP
    return None


def subscribe_order(order_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue(maxsize=32)
    _SUBSCRIBERS[order_id].add(queue)
    return queue


def unsubscribe_order(order_id: str, queue: asyncio.Queue) -> None:
    if order_id in _SUBSCRIBERS:
        _SUBSCRIBERS[order_id].discard(queue)
        if not _SUBSCRIBERS[order_id]:
            del _SUBSCRIBERS[order_id]


def _enqueue_nowait(queue: asyncio.Queue, payload: dict) -> None:
    try:
        queue.put_nowait(payload)
    except asyncio.QueueFull:
        pass


def publish_order_event(order_id: str, payload: dict) -> None:
    queues = list(_SUBSCRIBERS.get(order_id, ()))
    if not queues:
        return
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    loop = _target_loop()
    for queue in queues:
        if running is not None and (loop is None or running is loop):
            _enqueue_nowait(queue, payload)
        elif loop is not None:
            loop.call_soon_threadsafe(_enqueue_nowait, queue, payload)
        else:
            _enqueue_nowait(queue, payload)


def _cancel_task_on_loop(order_id: str) -> None:
    task = _ACTIVE_TASKS.pop(order_id, None)
    if task and not task.done():
        task.cancel()


def cancel_simulator_task(order_id: str) -> None:
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    loop = _target_loop()
    if running is not None and (loop is None or running is loop):
        _cancel_task_on_loop(order_id)
    elif loop is not None:
        loop.call_soon_threadsafe(_cancel_task_on_loop, order_id)
    else:
        _cancel_task_on_loop(order_id)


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


def _ensure_task_on_loop(loop: asyncio.AbstractEventLoop, order_id: str, step_seconds: float) -> None:
    if order_id in _ACTIVE_TASKS and not _ACTIVE_TASKS[order_id].done():
        return
    _ACTIVE_TASKS[order_id] = loop.create_task(_run_order_progression(order_id, step_seconds))


def start_order_simulator(order_id: str) -> None:
    settings = get_settings()
    if not settings.enable_order_simulator or settings.order_sim_step_seconds <= 0:
        return
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is not None:
        _ensure_task_on_loop(running, order_id, settings.order_sim_step_seconds)
        return
    loop = _target_loop()
    if loop is not None:
        loop.call_soon_threadsafe(_ensure_task_on_loop, loop, order_id, settings.order_sim_step_seconds)
