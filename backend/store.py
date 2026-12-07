"""A versioned match aggregate and append-only ledger, committed together."""
import hashlib
import hmac
import secrets
import os
import time
from pathlib import Path

from sqlalchemy import (MetaData, Table, Column, String, Integer, Float, JSON, ForeignKey,
                        UniqueConstraint, create_engine, select, update, insert, event, text)
from .domain import RuleError, require, reset, transition, expire, finish_presentation

url = os.getenv("DATABASE_URL", "sqlite:///data/vetoline.db")
if url == "sqlite:///data/vetoline.db":
    Path("data").mkdir(exist_ok=True)
engine = create_engine(url, pool_pre_ping=True)
if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def sqlite_settings(conn, _):
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=10000")

meta = MetaData()
schema = Table("schema_revision", meta, Column("version", Integer, primary_key=True))
matches = Table("matches", meta, Column("id", String(64), primary_key=True), Column("public", String(64), unique=True, nullable=False), Column("version", Integer, nullable=False), Column("deadline", Float, index=True), Column("state", JSON, nullable=False))
credentials = Table("capabilities", meta, Column("digest", String(64), primary_key=True), Column("match", ForeignKey("matches.id"), nullable=False,index=True), Column("role", String(8), nullable=False), Column("nonce", String(64)), Column("created",Float,nullable=False), Column("revoked",Float))
ledger = Table("match_events",meta,Column("id",Integer,primary_key=True),Column("match",ForeignKey("matches.id"),nullable=False),Column("version",Integer,nullable=False),Column("event",JSON,nullable=False),UniqueConstraint("match","version"))


def migrate():
    meta.create_all(engine)
    with engine.begin() as db:
        revision = db.scalar(select(schema.c.version))
        if revision is None:
            db.execute(insert(schema).values(version=1))
        elif revision != 1:
            raise RuntimeError("Unsupported database schema revision.")


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def team_token(admin, nonce):
    return hmac.new(admin.encode(),nonce.encode(),hashlib.sha256).hexdigest()


def add_key(db, mid, role, admin):
    nonce = secrets.token_urlsafe(24) if role != "admin" else None
    raw = team_token(admin,nonce) if nonce else admin
    db.execute(insert(credentials).values(digest=digest(raw),match=mid,role=role,nonce=nonce,created=time.time()))


def log(db,s,op,role,now,detail):
    db.execute(insert(ledger).values(match=s["id"],version=s["version"],event=dict(op=op,role=role,timestamp=now,version=s["version"],attempt=s["attempt"],detail=detail)))


def create(c):
    mid, public, admin = (secrets.token_urlsafe(n) for n in (16,18,32))
    now = time.time()
    s = dict(id=mid,publicId=public,version=1,attempt=1,createdAt=now,updatedAt=now,settings=c.settings.model_dump(),teams={t:getattr(c,t).model_dump() for t in ("A","B")})
    reset(s)
    with engine.begin() as db:
        db.execute(insert(matches).values(id=mid,public=public,version=1,state=s))
        for role in ("admin","A","B"):
            add_key(db,mid,role,admin)
        log(db,s,"create","admin",now,{"from":"CREATED","to":s["status"]})
    return {"admin":f"/lobby/{mid}?token={admin}","id":mid}


def auth(db, token, public):
    if token:
        row = db.execute(select(credentials.c.match,credentials.c.role).where(credentials.c.digest==digest(token),credentials.c.revoked.is_(None))).first()
        require(row,"Invalid or revoked capability.",403)
        return row
    mid = db.scalar(select(matches.c.id).where(matches.c.public==public))
    require(mid,"Match not found.",404)
    return mid,"spectator"


def snapshot(token,public):
    with engine.connect() as db:
        mid,role = auth(db,token,public)
        s = db.scalar(select(matches.c.state).where(matches.c.id==mid))
        result = dict(state=s,role=role,serverTime=time.time())
        if role == "admin":
            links = dict(admin=f"/lobby/{mid}?token={token}",watch="/watch/"+s["publicId"],overlay="/overlay/"+s["publicId"])
            for r in db.execute(select(credentials).where(credentials.c.match==mid,credentials.c.nonce.is_not(None),credentials.c.revoked.is_(None))).mappings():
                links[r["role"]] = "/team/"+team_token(token,r["nonce"])
            result["links"] = links
        return result


def audit(token):
    with engine.connect() as db:
        mid,role = auth(db,token,None)
        require(role=="admin","Administrator permission required.",403)
        return list(db.scalars(select(ledger.c.event).where(ledger.c.match==mid).order_by(ledger.c.version)))


def commit(token,c=None,timer_id=None):
    with engine.begin() as db:
        if engine.dialect.name == "sqlite":
            db.execute(text("BEGIN IMMEDIATE"))
        if timer_id:
            mid,role=timer_id,"timer"
        else:
            mid,role=auth(db,token,None)
        s = db.scalar(select(matches.c.state).where(matches.c.id==mid).with_for_update())
        if not timer_id:
            # Rotation may have committed while this transaction waited for the match.
            auth(db,token,None)
        now = time.time()
        expired = s["deadline"] is not None and now >= s["deadline"]
        presentation_end = (s.get("presentation") or {}).get("expiresAt")
        presentation_due = presentation_end is not None and now >= presentation_end
        if timer_id and not expired and not presentation_due:
            return None
        old = s["version"]
        if not expired and not presentation_due:
            require(c.version==old,"This match changed. Review the current turn.",409)
        s.update(version=old+1,updatedAt=now)
        count = len(s["history"])
        previous_presentation = s.get("presentation")
        if presentation_due:
            finish_presentation(s, now)
            op, role, detail = "presentation:completed", "timer", {}
        elif expired:
            expire(s,now)
            op, role, detail = "timeout","timer",{"policy":s["settings"]["timeout"]}
        else:
            transition(s,c,role,now)
            op, detail = c.op,c.model_dump(exclude_none=True,exclude={"identity","settings","version"})
            if op == "settings":
                detail["settings"] = s["settings"]
            if op == "setup":
                detail["name"] = c.identity.name
                detail["hasLogo"] = bool(c.identity.logo)
            if op=="rotate":
                db.execute(update(credentials).where(credentials.c.match==mid,credentials.c.role==c.team,credentials.c.revoked.is_(None)).values(revoked=now))
                add_key(db,mid,c.team,token)
        affected = db.execute(update(matches).where(matches.c.id==mid,matches.c.version==old).values(state=s,version=old+1,deadline=(s.get("presentation") or {}).get("expiresAt") or s["deadline"]))
        require(affected.rowcount==1,"Concurrent update. Retry from current state.",409)
        detail.update(actions=s["history"][count:],status=s["status"])
        if s.get("presentation") != previous_presentation:
            detail.update(presentation=s.get("presentation"), previousPresentation=previous_presentation)
        log(db,s,op,role,now,detail)
    if (expired or presentation_due) and not timer_id:
        raise RuleError("Match phase changed. Review the updated match.",409)
    return s


def due():
    with engine.connect() as db:
        return list(db.scalars(select(matches.c.id).where(matches.c.deadline <= time.time()).limit(100)))


if __name__ == "__main__":
    migrate()

