import unittest
import tempfile
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from collections import Counter

tmp = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = "sqlite:///" + Path(tmp.name,"tests.db").as_posix()
from backend import store
from backend.domain import Command, NewLobby, Settings, RuleError, available, expire
from pydantic import ValidationError
from sqlalchemy import update


class Tournament(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.migrate()

    @classmethod
    def tearDownClass(cls):
        store.engine.dispose()
        tmp.cleanup()

    def lobby(self, **kwargs):
        kwargs.setdefault("presentation", dict(banDurationMs=0, pickDurationMs=0, deciderDurationMs=0, sideResultDurationMs=0))
        self.admin=store.create(NewLobby(settings=Settings(**kwargs)))["admin"].split("=")[1]
        snap=store.snapshot(self.admin,"")
        self.tokens={t:snap["links"][t].split("/")[-1] for t in "AB"}
        self.s=snap["state"]
        self.public=self.s["publicId"]

    def do(self,role,op,**kwargs):
        token=self.tokens.get(role,self.admin)
        self.s=store.commit(token,Command(op=op,version=self.s["version"],**kwargs))

    def start(self):
        for t in "AB":
            self.do(t,"ready")
        self.do("admin","start")

    def veto(self):
        while self.s["current"] and self.s["current"]["action"] in ("BAN","PICK"):
            c=self.s["current"]
            self.do(c["team"],"action",action=c["action"],map=available(self.s)[0])

    def test_standard(self):
        for n in [1,3,5]:
            with self.subTest(n=n):
                self.lobby(format=n,first="B",sides="disabled")
                self.start()
                self.assertEqual(self.s["current"]["team"],"B")
                self.veto()
                counts=Counter(x["action"] for x in self.s["history"])
                self.assertEqual(counts,Counter(BAN=7-n,PICK=n-1,DECIDER=1))
                self.assertEqual(len(self.s["order"]),n)
                self.assertEqual(self.s["status"],"COMPLETED")
                self.assertEqual(available(self.s),[])
                self.assertEqual(store.snapshot("",self.public)["state"],self.s)

    def test_custom(self):
        self.lobby(sides="disabled",maps=["X","Y","Z"],custom=[{"action":"PICK","team":"B"},{"action":"SIDE_PICK","team":"A","mapPosition":1},{"action":"PICK","team":"A"},{"action":"DECIDER"}])
        self.start()
        self.veto()
        self.do("A","action",action="SIDE_PICK",side="T",map="X")
        self.veto()
        self.assertEqual(self.s["order"][0]["side"],"T")
        self.assertEqual(self.s["order"][-1]["map"],"Z")
        for steps in [[{"action":"DECIDER"}],[{"action":"SIDE_PICK","team":"A","mapPosition":1}]]:
            with self.assertRaises(ValidationError):
                Settings(custom=steps)

    def test_sides(self):
        self.lobby(sides="opponent",sideTiming="after_veto")
        self.start()
        self.veto()
        self.assertTrue(self.s["vetoComplete"])
        self.assertFalse(self.s["sidesComplete"])
        for i,t in enumerate("BA"):
            with self.assertRaises(RuleError):
                self.do("A" if t=="B" else "B","action",action="SIDE_PICK",side="CT",map=self.s["order"][i]["map"])
            self.do(t,"action",action="SIDE_PICK",side="CT",map=self.s["order"][i]["map"])
        self.assertEqual(self.s["current"]["action"],"KNIFE_RESULT")
        self.do("admin","knife",team="B")
        self.do("B","action",action="SIDE_PICK",side="T",map=self.s["order"][2]["map"])
        self.assertEqual(self.s["status"],"COMPLETED")

    def test_default_side_policy_across_formats(self):
        for format in (1, 3, 5):
            self.lobby(format=format)
            self.start()
            for i, action in enumerate(self.s["sequence"][:-1]):
                actor = action["team"]
                name = available(self.s)[0]
                self.do(actor, "action", action=action["action"], map=name)
                if action["action"] == "PICK":
                    chooser = "B" if actor == "A" else "A"
                    self.assertEqual(self.s["current"]["team"], chooser)
                    self.assertEqual(self.s["presentation"]["map"], name)
                    with self.assertRaises(RuleError):
                        self.do("admin", "action", action="SIDE_PICK", side="T", map=name)
                    self.do(chooser, "action", action="SIDE_PICK", side="CT", map=name)
                    entry = next(item for item in self.s["order"] if item["map"] == name)
                    self.assertEqual(entry["chooser"], chooser)
                    self.assertEqual(entry["method"], "opponent")
                self.assertEqual(self.s["cursor"], i + 1 if i < 5 else 7)
            self.assertEqual(self.s["current"]["action"], "KNIFE_RESULT")
            self.do("admin", "knife", team="A")
            self.do("A", "action", action="SIDE_PICK", side="T", map=self.s["order"][-1]["map"])
            self.assertEqual(self.s["status"], "COMPLETED")
            self.assertEqual(self.s["order"][-1]["method"], "knife")

    def test_permissions_reset_revoke(self):
        self.lobby()
        self.assertNotIn("links",store.snapshot("",self.public))
        with self.assertRaises(RuleError): self.do("A","start")
        with self.assertRaises(RuleError): self.do("A","ready",team="B")
        with self.assertRaises(RuleError): self.do("A","action",action="BAN",map="Ancient")
        self.start()
        with self.assertRaises(RuleError): self.do("B","action",action="BAN",map="Ancient")
        self.do("A","action",action="BAN",map="Ancient")
        with self.assertRaises(RuleError): self.do("B","action",action="BAN",map="Ancient")
        self.do("admin","reset")
        self.assertEqual(self.s["attempt"],2)
        self.assertEqual(self.s["history"],[])
        self.assertTrue(any(e["detail"].get("actions") for e in store.audit(self.admin)))
        self.do("admin","rotate",team="A")
        with self.assertRaises(RuleError): store.snapshot(self.tokens["A"],"")
        self.assertEqual(store.snapshot(self.tokens["B"],"")["role"],"B")

    def test_race(self):
        self.lobby()
        self.start()
        version=self.s["version"]
        def move(name):
            try:
                store.commit(self.tokens["A"],Command(op="action",action="BAN",version=version,map=name))
                return 200
            except RuleError as e:
                return e.status
        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(pool.map(move,["Ancient","Nuke"]),[200,409])
        self.assertEqual(len(store.snapshot("",self.public)["state"]["history"]),1)

    def test_timers(self):
        for policy in ["pause","intervention","first","random"]:
            self.lobby(seconds=30,timeout=policy)
            self.start()
            self.do("admin","pause")
            self.assertIsNone(self.s["deadline"])
            self.do("admin","resume")
            self.s["deadline"]=0
            with store.engine.begin() as db:
                db.execute(update(store.matches).where(store.matches.c.id==self.s["id"]).values(state=self.s,deadline=0))
            self.assertIn(self.s["id"],store.due())
            s=store.commit(None,timer_id=self.s["id"])
            if policy in ("first","random"):
                self.assertTrue(s["history"][0]["automatic"])
            else:
                self.assertEqual(s["status"],"PAUSED")

