"""Sequence configuration and runtime command endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from models.sequence import SequenceConfig, SequenceRun
from pydantic import BaseModel, ConfigDict
from services.sequence_manager import SequenceError, sequence_manager
from services.websocket_manager import websocket_manager

from api.change_broadcast import broadcasts

router = APIRouter(prefix="/api/sequences", tags=["sequences"])


class SequenceStateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    runs: dict[str, SequenceRun]


def _raise(exc: SequenceError) -> None:
    status = 404 if exc.reason == "not_found" else 409
    raise HTTPException(status_code=status, detail=exc.reason) from exc


@router.get("/config", response_model=SequenceConfig)
def get_sequence_config() -> SequenceConfig:
    return sequence_manager.get_config()


@router.put("/config", response_model=SequenceConfig, dependencies=[broadcasts("sequences")])
async def put_sequence_config(body: SequenceConfig) -> SequenceConfig:
    try:
        sequence_manager.set_config(body)
    except SequenceError as exc:
        _raise(exc)
    await websocket_manager.recompute_priority_subscriptions()
    return sequence_manager.get_config()


@router.get("/state", response_model=SequenceStateResponse)
def get_sequence_state() -> SequenceStateResponse:
    return SequenceStateResponse(runs=sequence_manager.snapshot())
