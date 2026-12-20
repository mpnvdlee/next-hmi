"""Sequence configuration and runtime state.

A project defines named sequences in ``sequences.json``. Each sequence is an
ordered list of steps. The runner reads and writes datasource tags and keeps
the live run in ``sequence_state.json``.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SequenceStatus = Literal[
    "idle",
    "running",
    "held",
    "waiting",
    "finished",
    "fault",
]

StepType = Literal[
    "write",
    "waitUntil",
    "wait",
    "if",
    "while",
    "repeat",
    "ask",
    "message",
    "fault",
    "finish",
]

CompareOp = Literal["eq", "ne", "gt", "gte", "lt", "lte", "truthy", "falsy"]


class SequenceCondition(BaseModel):
    """A comparison against one live tag."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    tag: str
    op: CompareOp = "truthy"
    value: Any = None
    value_tag: str = Field(default="", alias="valueTag")


class SequenceStep(BaseModel):
    """One step. Nested steps live on ``if``, ``while`` and ``repeat``."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    id: str = ""
    type: StepType
    label: str = ""
    tag: str = ""
    value: Any = None
    value_tag: str = Field(default="", alias="valueTag")
    add: float | None = None
    condition: SequenceCondition | None = None
    timeout_s: float = Field(default=0, alias="timeoutSeconds")
    duration_s: float = Field(default=0, alias="durationSeconds")
    max_iterations: int = Field(default=0, alias="maxIterations")
    count: int | None = None
    count_tag: str = Field(default="", alias="countTag")
    message: str = ""
    then_steps: list[SequenceStep] = Field(default_factory=list, alias="then")
    else_steps: list[SequenceStep] = Field(default_factory=list, alias="else")
    steps: list[SequenceStep] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_shape(self) -> SequenceStep:
        if self.type == "write" and not self.tag:
            raise ValueError("write step needs a tag")
        if self.type == "waitUntil":
            if self.condition is None:
                raise ValueError("waitUntil step needs a condition")
            if self.timeout_s <= 0:
                raise ValueError("waitUntil step needs timeoutSeconds greater than 0")
        if self.type == "wait" and self.duration_s <= 0:
            raise ValueError("wait step needs durationSeconds greater than 0")
        if self.type == "if" and self.condition is None:
            raise ValueError("if step needs a condition")
        if self.type == "while":
            if self.condition is None:
                raise ValueError("while step needs a condition")
            if self.max_iterations < 1:
                raise ValueError("while step needs maxIterations of at least 1")
            if self.timeout_s <= 0:
                raise ValueError("while step needs timeoutSeconds greater than 0")
        if self.type == "repeat":
            if self.count is None and not self.count_tag:
                raise ValueError("repeat step needs count or countTag")
            if self.count is not None and self.count < 1:
                raise ValueError("repeat count must be at least 1")
        if self.type == "ask" and not self.message:
            raise ValueError("ask step needs a message")
        if self.type == "fault" and not self.message:
            raise ValueError("fault step needs a message")
        return self


class SequenceDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = ""
    name: str = ""
    steps: list[SequenceStep] = Field(default_factory=list)
    abort_steps: list[SequenceStep] = Field(default_factory=list, alias="abortSteps")


class SequenceConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = 1
    sequences: list[SequenceDefinition] = Field(default_factory=list)


class SequenceRun(BaseModel):
    """Live state of one sequence, shown on every screen."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    status: SequenceStatus = "idle"
    step_id: str = Field(default="", alias="stepId")
    step_label: str = Field(default="", alias="stepLabel")
    message: str = ""
    fault: str = ""


class SequenceState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    runs: dict[str, SequenceRun] = Field(default_factory=dict)
