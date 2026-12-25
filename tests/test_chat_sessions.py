from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.db import SessionLocal
from backend.app.models import ChatMessage
from tests.conftest import make_eval_token


def test_chat_sessions_list_resume_delete_and_isolation(client: TestClient):
    u1 = make_eval_token(client, diet="veg", city="Bengaluru")
    u2 = make_eval_token(client, diet="nonveg", city="Mumbai")
    h1 = {"Authorization": f"Bearer {u1['token']}"}
    h2 = {"Authorization": f"Bearer {u2['token']}"}

    db = SessionLocal()
    try:
        db.add_all(
            [
                ChatMessage(user_id=u1["user_id"], session_id="s_old", role="user", content="Order masala dosa under 250"),
                ChatMessage(user_id=u1["user_id"], session_id="s_old", role="assistant", content="Found Dosa Hub!"),
                ChatMessage(user_id=u1["user_id"], session_id="s_new", role="user", content="Something spicy for dinner tonight"),
                ChatMessage(user_id=u2["user_id"], session_id="s_other", role="user", content="Chicken biryani in Mumbai"),
            ]
        )
        db.commit()
    finally:
        db.close()

    # u1 sees only their 2 sessions, newest first!
    s1 = client.get("/api/chat/sessions", headers=h1).json()["sessions"]
    assert [s["session_id"] for s in s1] == ["s_new", "s_old"]
    assert s1[0]["title"] == "Something spicy for dinner tonight"
    assert s1[1]["message_count"] == 2

    # u2 cannot see u1's sessions or history!
    s2 = client.get("/api/chat/sessions", headers=h2).json()["sessions"]
    assert [s["session_id"] for s in s2] == ["s_other"]
    assert client.get("/api/chat/history?session_id=s_old", headers=h2).json()["messages"] == []

    # Deleting s_old removes only s_old; s_new remains intact.
    assert client.delete("/api/chat/history?session_id=s_old", headers=h1).status_code == 200
    s1_after = client.get("/api/chat/sessions", headers=h1).json()["sessions"]
    assert [s["session_id"] for s in s1_after] == ["s_new"]
