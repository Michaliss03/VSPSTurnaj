"""Veto configuration and state transitions. Persistence is handled by store.py."""
import base64
import io
import json
import os
import time
import secrets
from pathlib import Path
from typing import Literal

from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

catalog = json.loads(Path(os.getenv("MAP_CATALOG", Path(__file__).with_name("catalog.json"))).read_text())
Team = Literal["A", "B"]
OPEN = {"WAITING_FOR_TEAMS", "READY"}


class RuleError(ValueError):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def require(condition, message, status=422):
    if not condition:
        raise RuleError(message, status)


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Step(Contract):
    action: Literal["BAN", "PICK", "DECIDER", "SIDE_PICK"]
    team: Team | None = None
    mapPosition: int | None = Field(default=None, ge=1, le=5)
    step: int | None = Field(default=None, ge=1)


class PresentationConfig(Contract):
    banDurationMs: int = Field(default=3500, ge=0, le=30000)
    pickDurationMs: int = Field(default=4500, ge=0, le=30000)
    deciderDurationMs: int = Field(default=5500, ge=0, le=30000)
    sideResultDurationMs: int = Field(default=3500, ge=0, le=30000)
    transitionDurationMs: int = Field(default=450, ge=0, le=2000)


PRESENTATION_DEFAULTS = PresentationConfig().model_dump()
PRESENTATION_DURATIONS = {
    "BAN": "banDurationMs",
    "PICK": "pickDurationMs",
    "DECIDER": "deciderDurationMs",
    "SIDE_RESULT": "sideResultDurationMs",
}


class Settings(Contract):
    title: str = Field(default="Tournament match", min_length=1, max_length=80)
    format: Literal[1, 3, 5] = 3
    first: Team = "A"
    maps: list[str] = Field(default_factory=lambda: list(catalog["preset"]), min_length=1, max_length=24)
    custom: list[Step] | None = Field(default=None, max_length=32)
    sides: Literal["disabled", "opponent", "A", "B", "admin", "knife"] = "opponent"
    sideTiming: Literal["immediate", "after_veto"] = "immediate"
    presentation: PresentationConfig = Field(default_factory=PresentationConfig)
    bo1Label: Literal["DECIDER", "MATCH MAP"] = "DECIDER"
    seconds: int = Field(default=0, ge=0, le=3600)
    timeout: Literal["pause", "random", "first", "intervention"] = "pause"
    confirm: bool = True

    @model_validator(mode="after")
    def valid(self):
        names = [n.strip() for n in self.maps]
        require(all(0 < len(n) <= 40 for n in names) and len(set(n.casefold() for n in names)) == len(names), "Map names must be unique and 1–40 characters.")
        self.maps = names
        seq = sequence(self)
        remaining, played, deciders, assigned = len(names), 0, 0, set()
        for i, s in enumerate(seq, 1):
            require(s.step in (None, i), "Step numbers must follow sequence order.")
            if s.action == "SIDE_PICK":
                require(s.team and s.mapPosition and s.mapPosition <= played and s.mapPosition not in assigned, "Side steps need a team and a previously selected, unassigned map position.")
                assigned.add(s.mapPosition)
                continue
            require(s.mapPosition is None, "Only side steps reference a map position.")
            if s.action == "DECIDER":
                require(remaining == 1 and s.team is None, "Decider must resolve the last available map automatically.")
                deciders += 1
            else:
                require(s.team and remaining > 1, "Ban and pick steps need a team and at least two available maps.")
            remaining -= 1
            played += int(s.action != "BAN")
        require(remaining == 0 and played == self.format and deciders == 1, "Sequence must consume the pool and produce the format's map count with one decider.")
        return self


def other(team):
    return "B" if team == "A" else "A"


def sequence(cfg):
    if cfg.custom is not None:
        return cfg.custom
    require(len(cfg.maps) == 7, "Standard sequences require seven maps. Supply a custom sequence for another pool size.")
    actions = {1: ["BAN"] * 6, 3: ["BAN", "BAN", "PICK", "PICK", "BAN", "BAN"], 5: ["BAN", "BAN"] + ["PICK"] * 4}
    return [Step(action=a, team=cfg.first if i % 2 == 0 else other(cfg.first)) for i, a in enumerate(actions[cfg.format])] + [Step(action="DECIDER")]


class Identity(Contract):
    name: str = Field(min_length=1, max_length=48)
    logo: str = Field(default="", max_length=180000)

    @field_validator("logo")
    @classmethod
    def image(cls, v):
        if not v:
            return ""
        try:
            prefix, raw = v.split(",", 1)
            require(prefix in ("data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"), "Unsupported logo format.")
            img = Image.open(io.BytesIO(base64.b64decode(raw, validate=True)))
            require(img.format in ("PNG", "JPEG", "WEBP") and img.width * img.height <= 4_000_000, "Invalid logo dimensions.")
            img.thumbnail((128, 128))
            out = io.BytesIO()
            img.convert("RGBA").save(out, "PNG")
            return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()
        except Exception as exc:
            raise ValueError("Use a PNG, JPEG or WebP logo under 128 KiB and four megapixels.") from exc


class NewLobby(Contract):
    settings: Settings = Field(default_factory=Settings)
    A: Identity = Field(default_factory=lambda: Identity(name="Team Alpha"))
    B: Identity = Field(default_factory=lambda: Identity(name="Team Bravo"))


class Command(Contract):
    op: Literal["settings","setup","ready","start","pause","resume","reset","cancel","action","knife","rotate"]
    version: int = Field(ge=1)
    team: Team | None = None
    identity: Identity | None = None
    settings: Settings | None = None
    action: Literal["BAN","PICK","SIDE_PICK"] | None = None
    map: str | None = Field(default=None, max_length=40)
    side: Literal["T","CT"] | None = None


def reset(s):
    s.update(status="WAITING_FOR_TEAMS", cursor=0, presentation=None, history=[], order=[], current=None, deadline=None, pauseReason=None, remainingTime=None, completedAt=None, vetoComplete=False, sidesComplete=False)
    s["sequence"] = [x.model_dump(exclude_none=True) for x in sequence(Settings(**s["settings"]))]
    for team in s["teams"].values():
        team["ready"] = False


def available(s):
    used = {h["map"] for h in s["history"] if h["action"] != "SIDE_PICK"}
    return [m for m in s["settings"]["maps"] if m not in used]


def record(s, action, team, name, now, automatic=False, side=None):
    s["history"].append(dict(matchId=s["id"], attempt=s["attempt"], step=len(s["history"])+1, team=team, action=action, map=name, timestamp=now, version=s["version"], automatic=automatic, side=side))
    if action in ("PICK","DECIDER"):
        s["order"].append(dict(map=name, team=team, action=action, side=None, chooser=None, knifeWinner=None, method=None))


def present(s, kind, name, now, team=None):
    config = s["settings"].get("presentation", PRESENTATION_DEFAULTS)
    duration_key = PRESENTATION_DURATIONS.get(kind)
    duration = config.get(duration_key, 0) if duration_key else None
    if duration == 0:
        return False
    s["presentation"] = dict(
        eventId=f'{s["id"]}:{s["attempt"]}:{s["version"]}:{kind}',
        type=kind, map=name, team=team, startedAt=now,
        expiresAt=now + duration / 1000 if duration is not None else None,
    )
    if duration is not None:
        s.update(current=None, deadline=None)
    return True


def finish_presentation(s, now):
    s["presentation"] = None
    if s["status"] == "IN_PROGRESS":
        advance(s, now)


def starting_side_step(s, position):
    item = s["order"][position - 1]
    mode = s["settings"]["sides"]
    if item["side"] or mode == "disabled":
        return None
    knife = mode == "knife" or (mode == "opponent" and item["action"] == "DECIDER")
    actor = item["knifeWinner"] if knife else (other(item["team"]) if mode == "opponent" else mode)
    return dict(action="SIDE_PICK" if actor else "KNIFE_RESULT",
                team=actor or "admin", mapPosition=position)


def advance(s, now):
    s["current"] = None
    s["vetoComplete"] = not available(s)
    position = len(s["order"])
    if (
        s["settings"].get("sideTiming") == "immediate"
        and position
        and s["order"][-1]["action"] == "PICK"
        and not any(step["action"] == "SIDE_PICK" and step["mapPosition"] == position
                    for step in s["sequence"])
    ):
        s["current"] = starting_side_step(s, position)
    while not s["current"] and s["cursor"] < len(s["sequence"]):
        step = s["sequence"][s["cursor"]]
        if step["action"] != "DECIDER":
            s["current"] = dict(step)
            break
        name = available(s)[0]
        record(s, "DECIDER", None, name, now, True)
        s["cursor"] += 1
        s["vetoComplete"] = True
        if present(s, "DECIDER", name, now):
            return
    if not s["current"]:
        for i in range(1, len(s["order"]) + 1):
            s["current"] = starting_side_step(s, i)
            if s["current"]:
                break
    cur = s["current"]
    if cur and cur["action"] == "SIDE_PICK":
        present(s, "SIDE_SELECTION", s["order"][cur["mapPosition"] - 1]["map"], now, cur["team"])
    s["sidesComplete"] = not s["current"] and s["vetoComplete"]
    if s["sidesComplete"]:
        s.update(status="COMPLETED", completedAt=now)
    secs = s["settings"]["seconds"]
    s["deadline"] = now + secs if secs and s["current"] else None


def act(s, c, role, now, auto=False):
    require(s["status"] == "IN_PROGRESS", "Match is not running.", 409)
    cur = s["current"]
    require(cur, "Map presentation is in progress.", 409)
    require(cur["team"] == role or (role == "admin" and cur["action"] != "SIDE_PICK"),
            "Only the acting team can submit.", 403)
    s["presentation"] = None
    sequence_step = s["cursor"] < len(s["sequence"]) and cur == s["sequence"][s["cursor"]]
    if c.op == "knife":
        require(cur["action"] == "KNIFE_RESULT" and c.team and role == "admin", "Administrator must record the knife winner.", 403)
        s["order"][cur["mapPosition"]-1]["knifeWinner"] = c.team
    else:
        require(c.action == cur["action"], "Action does not match the current step.", 409)
        if c.action == "SIDE_PICK":
            item = s["order"][cur["mapPosition"]-1]
            require(not item["side"], "Starting sides are already assigned.", 409)
            require(c.side and c.map == item["map"], "Select a starting side for the current map.")
            chooser = c.team if cur["team"] == "admin" else cur["team"]
            require(chooser in ("A","B"), "Select the team receiving this starting side.")
            item.update(chooser=chooser, side=c.side, method="knife" if item["knifeWinner"] else ("custom" if sequence_step else s["settings"]["sides"]))
            record(s, c.action, chooser, c.map, now, auto, c.side)
        else:
            require(c.map in available(s), "Map is unavailable.", 409)
            record(s, c.action, cur["team"], c.map, now, auto)
        if sequence_step:
            s["cursor"] += 1
        s["vetoComplete"] = not available(s)
        kind = "SIDE_RESULT" if c.action == "SIDE_PICK" else c.action
        if present(s, kind, c.map, now, s["history"][-1]["team"]):
            return
    advance(s, now)


def expire(s, now):
    cur, policy = s["current"], s["settings"]["timeout"]
    if policy in ("random","first") and cur["action"] != "KNIFE_RESULT":
        choose = secrets.choice if policy == "random" else lambda options: options[0]
        side = cur["action"] == "SIDE_PICK"
        name = s["order"][cur["mapPosition"]-1]["map"] if side else choose(available(s))
        act(s, Command(op="action", version=s["version"], team="A", action=cur["action"], map=name, side=choose(["T","CT"]) if side else None), cur["team"], now, True)
    else:
        s.update(status="PAUSED", deadline=None, remainingTime=None, pauseReason="Team timed out; administrator intervention requested." if policy == "intervention" else "Turn timer expired.")


def transition(s, c, role, now):
    op, status = c.op, s["status"]
    if op in ("setup","ready"):
        who = c.team or role
        require(who in ("A","B") and (who == role or role == "admin"), "Team permission required.", 403)
        require(status in OPEN, "Teams are locked.", 409)
        if op == "setup":
            require(c.identity, "Team details required.")
            s["teams"][who].update(**c.identity.model_dump(), ready=False)
        else:
            s["teams"][who]["ready"] = True
        s["status"] = "READY" if all(t["ready"] for t in s["teams"].values()) else "WAITING_FOR_TEAMS"
    elif op in ("action","knife"):
        act(s, c, role, now)
    else:
        require(role == "admin", "Administrator permission required.", 403)
        if op == "start":
            require(status == "READY", "Both teams must be ready.", 409)
            s["status"] = "IN_PROGRESS"
            advance(s, now)
        elif op == "settings":
            require(status in OPEN and c.settings, "Settings are locked or missing.", 409)
            s["settings"] = c.settings.model_dump()
            reset(s)
        elif op == "reset":
            s["attempt"] += 1
            reset(s)
        elif op == "pause":
            require(status == "IN_PROGRESS", "Only an active match can pause.", 409)
            s.update(status="PAUSED", remainingTime=max(0,s["deadline"]-now) if s["deadline"] else None, deadline=None, pauseReason="Paused by administrator.")
        elif op == "resume":
            require(status == "PAUSED", "Match is not paused.", 409)
            secs = s["remainingTime"] or s["settings"]["seconds"]
            s.update(status="IN_PROGRESS", deadline=now+secs if secs and s["current"] else None, pauseReason=None)
            if not s.get("presentation") and not s["current"]:
                advance(s, now)
        elif op == "cancel":
            require(status not in ("COMPLETED","CANCELLED"), "Match already ended.", 409)
            s.update(status="CANCELLED", deadline=None, presentation=None)
        elif op == "rotate":
            require(c.team, "Select a team to rotate.")

