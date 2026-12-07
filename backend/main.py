import asyncio
import os
import time
import json
import logging
from collections import Counter, defaultdict, deque
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from sqlalchemy.exc import OperationalError
from . import store
from .domain import NewLobby, Command, RuleError, require, catalog

ROOT = Path(__file__).resolve().parent.parent
clients = defaultdict(dict)
windows = {}
EVENTS = {"setup":"team:updated","ready":"team:ready","start":"veto:started","pause":"match:paused","resume":"match:resumed","reset":"match:reset","action":"veto:action","knife":"side:selection","timeout":"timer:updated"}


def limit(key, maximum, seconds):
    now = time.monotonic()
    if len(windows)>2048:
        for k in list(windows):
            if windows[k][-1]<now-60:
                del windows[k]
    q = windows.setdefault(key,deque())
    while q and q[0]<=now-seconds:
        q.popleft()
    require(len(q)<maximum,"Too many requests. Try again shortly.",429)
    q.append(now)


PRESENTATION_EVENTS = {
    "BAN": "veto:map_banned",
    "PICK": "veto:map_picked",
    "DECIDER": "veto:decider_confirmed",
    "SIDE_SELECTION": "side:selection_required",
    "SIDE_RESULT": "side:selection_confirmed",
}


def notify(mid, name):
    for wake, data in clients.get(mid,{}).items():
        data["event"] = name
        wake.set()


async def timers():
    while True:
        await asyncio.sleep(.3)
        try:
            for mid in await run_in_threadpool(store.due):
                s = await run_in_threadpool(store.commit,None,None,mid)
                if s:
                    notify(mid,"timer:updated")
        except OperationalError:
            logging.getLogger("krouzek-banovani").warning("Timer database unavailable; retrying.")
            await asyncio.sleep(1)


@asynccontextmanager
async def lifespan(app):
    store.migrate()
    task=asyncio.create_task(timers())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task


app = FastAPI(title="Kroužek banování match API",lifespan=lifespan,docs_url=None,redoc_url=None)


def origin_ok(scope):
    origin = scope.headers.get("origin")
    return not origin or origin == os.getenv("APP_ORIGIN",str(scope.url.scheme).replace("ws","http")+"://"+scope.headers.get("host",""))


class BodyLimit:
    def __init__(self,app):
        self.app=app

    async def __call__(self,scope,receive,send):
        if scope["type"]!="http" or scope["method"] not in ("POST","PATCH","PUT"):
            return await self.app(scope,receive,send)
        body = bytearray()
        while True:
            msg = await receive()
            if msg["type"]=="http.disconnect":
                return
            body.extend(msg.get("body",b""))
            if len(body)>420000:
                return await JSONResponse({"error":"Request too large."},413)(scope,receive,send)
            if not msg.get("more_body"):
                break
        async def replay():
            nonlocal body
            if body is None:
                return await receive()
            data, body = bytes(body), None
            return {"type":"http.request","body":data,"more_body":False}
        await self.app(scope,replay,send)


app.add_middleware(BodyLimit)


@app.middleware("http")
async def headers(req, call):
    try:
        if req.url.path.startswith("/api"):
            limit(("http",req.client.host),600,60)
            require(origin_ok(req),"Origin rejected.",403)
        resp = await call(req)
    except RuleError as e:
        resp = JSONResponse({"error":str(e)},e.status)
    resp.headers.update({"Referrer-Policy":"no-referrer","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
    return resp


@app.exception_handler(RuleError)
async def domain_error(_, e):
    return JSONResponse({"error":str(e)},e.status)


@app.exception_handler(RequestValidationError)
async def invalid(_, e):
    return JSONResponse({"error":e.errors()[0]["msg"]},422)


def bearer(req):
    return req.headers.get("authorization","").removeprefix("Bearer ")


@app.get("/api/catalog")
def get_catalog():
    return catalog


@app.post("/api/lobbies",status_code=201)
async def new(req:Request,c:NewLobby):
    limit(("create",req.client.host),24,60)
    return await run_in_threadpool(store.create,c)


@app.get("/api/state")
def state(req:Request,public:str=""):
    return store.snapshot(bearer(req),public)


@app.get("/api/audit")
def get_audit(req:Request):
    return store.audit(bearer(req))


@app.get("/api/matches/{public}/result")
@app.get("/api/matches/{public}/history")
def result(public:str,req:Request):
    s=store.snapshot("",public)["state"]
    return s["history"] if req.url.path.endswith("/history") else s


async def mutate(token,c):
    s=await run_in_threadpool(store.commit,token,c)
    name = "veto:completed" if s["status"]=="COMPLETED" else ("side:selection" if c.action=="SIDE_PICK" else EVENTS.get(c.op,"lobby:updated"))
    notify(s["id"],name)
    return {"version":s["version"]}


@app.post("/api/command")
async def command(req:Request,c:Command):
    return await mutate(bearer(req),c)


@app.websocket("/live")
async def live(ws:WebSocket):
    wake=asyncio.Event()
    mid=None
    try:
        require(origin_ok(ws),"Origin rejected.",403)
        limit(("connect",ws.client.host),240,60)
        await ws.accept()
        hello=json.loads(await asyncio.wait_for(ws.receive_text(),8))
        require(isinstance(hello,dict),"Invalid handshake.")
        token,public=hello.get("token",""),hello.get("public","")
        require(isinstance(token,str) and isinstance(public,str) and max(len(token),len(public))<=128,"Invalid credentials.")
        snap=await run_in_threadpool(store.snapshot,token,public)
        mid,role=snap["state"]["id"],snap["role"]
        clients[mid][wake]={"event":"lobby:state","role":role}
        notify(mid,"team:joined" if role in ("A","B") else "connection:status")
        received=asyncio.create_task(ws.receive_text())
        version=0
        event_id=None
        async def send(event,payload):
            await ws.send_json(dict(event=event,matchId=mid,version=version,timestamp=time.time(),payload=payload))
        try:
            while True:
                event=clients[mid][wake]["event"]
                changed=wake.is_set()
                wake.clear()
                snap=await run_in_threadpool(store.snapshot,token,public)
                if snap["state"]["version"]!=version or changed:
                    first=version==0
                    version=snap["state"]["version"]
                    presentation=snap["state"].get("presentation")
                    next_event_id=presentation["eventId"] if presentation else None
                    if next_event_id != event_id:
                        event=PRESENTATION_EVENTS[presentation["type"]] if presentation else "presentation:completed"
                    event_id=next_event_id
                    snap["online"]=dict(Counter(x["role"] for x in clients[mid].values()))
                    await send("lobby:state" if first else event,snap)
                waiter=asyncio.create_task(wake.wait())
                try:
                    await asyncio.wait([received,waiter],timeout=2,return_when=asyncio.FIRST_COMPLETED)
                finally:
                    waiter.cancel()
                if received.done():
                    raw=received.result()
                    received=asyncio.create_task(ws.receive_text())
                    try:
                        limit(("ws",ws.client.host),240,60)
                        msg=json.loads(raw)
                        require(isinstance(msg,dict),"Invalid message.")
                        if msg.get("event")=="sync":
                            clients[mid][wake]["event"]="veto:state"
                            wake.set()
                        else:
                            ack=await mutate(token,Command.model_validate(msg.get("command")))
                            await send("ack",dict(**ack,requestId=msg.get("requestId")))
                    except (RuleError,ValidationError,ValueError) as e:
                        await send("error",{"message":str(e) if isinstance(e,RuleError) else "Invalid command."})
                        wake.set()
        finally:
            received.cancel()
            with suppress(asyncio.CancelledError,WebSocketDisconnect,RuntimeError):
                await received
    except (RuleError,ValueError,asyncio.TimeoutError):
        with suppress(RuntimeError,WebSocketDisconnect):
            await ws.close(code=1008)
    except WebSocketDisconnect:
        pass
    finally:
        if mid:
            clients[mid].pop(wake,None)
            notify(mid,"connection:status")
            if not clients[mid]:
                del clients[mid]


dist=ROOT/"dist"
app.mount("/assets",StaticFiles(directory=dist/"assets",check_dir=False),name="assets")


@app.get("/{route:path}",include_in_schema=False)
def page(route:str):
    if route.split("/")[0] not in ("","create","maps","guide","lobby","team","watch","overlay","results"):
        return JSONResponse({"error":"Page not found."},404)
    if not (dist/"index.html").exists():
        return JSONResponse({"error":"Build the interface with npm run build."},503)
    return FileResponse(dist/"index.html")

