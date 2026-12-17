"""Optional contract check. Read peer code with -I -B, use only synthetic in-memory rows."""
import json
import sqlite3
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(sys.argv[1]).resolve(strict=True)))
import fulfillment as peer

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE history(oid INTEGER, version INTEGER, state TEXT)")

def save():
    db.execute("INSERT INTO history VALUES(?,?,?)", (s["id"], s["version"], json.dumps(s)))

def item(line, name, sku, unit, quantity, spec):
    return dict(line=line, name=name, sku=sku, qty=quantity, spec=spec, source_ids=[], unit=unit)

def picked(r, qty):
    return dict(line=r["line"], stock_sku=r["sku"], picked=qty, arrived=0, signed=0,
                sent=0, tracked=False, source="", base=r["qty"], short=0)

rice = item("010", "演示米", "SIM-A", "袋", 100, "25kg")
oil = item("020", "模拟油", "SIM-B", "桶", 9, "5L")
s = dict(id=17091, version=4, confirmed=True, demo=True, updated="2026-12-16T08:15",
         customer="合成学校", rows=[rice, oil], plan=dict(lines=[picked(rice,80), picked(oil,2)]))
save()
peer.step(db,s,dict(line="010", op="amend", qty=70, note="合成减量"))
s["version"] += 1
save()
for back in (9,10):
    try:
        peer.step(db,s,dict(line="010", op="approve", back=back, note="模拟实退"))
    except ValueError as err:
        assert back == 9 and "实退数量" in str(err), err
    else:
        assert back == 10
assert s["plan"]["lines"][0]["picked"] == 70
peer.record_comparison(db,s,"010",80)
s["version"] += 1
save()
assert s["comparison"] == dict(before=4,after=6,line="010")
sys.stdout.buffer.write(peer.comparison_zip(db,s))
db.close()

