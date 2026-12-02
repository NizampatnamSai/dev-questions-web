"""Checks the server mock profiles (utils/mock_profiles.py) agree with the
client's (client/src/data/mock-exam-profiles.js): same exams, and for each the
same sections in the same order with the same questions, marks, per-question
marks, negative marking and qualifying flag.

Run:  venv/bin/python tests_mock_profiles.py   (needs node on PATH)
"""
import json
import subprocess
from pathlib import Path

from utils.mock_profiles import PROFILES, MAINS_PROFILES, SECTION_KIND

ROOT = Path(__file__).resolve().parent.parent
JS = ROOT / "client" / "src" / "data" / "mock-exam-profiles.js"

# IBPS PO / RRB PO plans live in the page; mirror them here so the comparison
# covers those two profiles as well.
script = f"""
const m = await import({json.dumps(str(JS))});
const S = (name, questions, marks, perQuestion, negative) => ({{ name, questions, marks, perQuestion, negative, seconds: 1200 }});
const ibps = [S("English Language", 30, 30, 1.0, -0.25), S("Quantitative Aptitude", 35, 30, 0.86, -0.215), S("Reasoning Ability", 35, 40, 1.14, -0.285)];
const rrb = [S("Reasoning Ability", 40, 40, 1.0, -0.25), S("Quantitative Aptitude", 40, 40, 1.0, -0.25)];
// Mirror of the page's MAINS_PLAN (IBPS PO Mains).
const ibpsMains = [S("Reasoning & Computer Aptitude", 45, 60, 1.33, -0.333), S("Data Analysis & Interpretation", 35, 60, 1.71, -0.429),
  S("General / Economy / Banking Awareness", 40, 40, 1.0, -0.25), S("English Language", 35, 40, 1.14, -0.285),
  {{ ...S("Descriptive — Essay & Letter", 2, 25, 12.5, null), descriptive: true }}];
const p = m.buildMockProfiles({{ ibps, rrb, ibpsMains }});
console.log(JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.plan.map((s) => [s.name, s.questions, s.marks, s.perQuestion, s.negative ?? 0, !!s.qualifying, !!s.descriptive])]))));
"""
out = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True).stdout
client = json.loads(out)

# Server view keyed like the client: "<exam>" for Prelims, "<exam>:mains" for Mains.
SERVER = {**PROFILES, **{f"{k}:mains": v for k, v in MAINS_PROFILES.items()}}
PROFILES = SERVER

problems = []
if set(client) != set(PROFILES):
    problems.append(f"exam ids differ: client-only {set(client) - set(PROFILES)}, server-only {set(PROFILES) - set(client)}")
for exam_id in sorted(set(client) & set(PROFILES)):
    c = client[exam_id]
    s = [list(t) for t in PROFILES[exam_id]["plan"]]
    if len(c) != len(s):
        problems.append(f"{exam_id}: {len(c)} sections on client, {len(s)} on server")
        continue
    for cs, ss in zip(c, s):
        name, q, marks, per, neg, qual = ss
        descriptive = SECTION_KIND.get(name) == "descriptive"
        if cs[0] != name or cs[1] != q or cs[2] != marks or abs(cs[3] - per) > 1e-9 or abs(cs[4] - neg) > 1e-9 or cs[5] != qual or cs[6] != descriptive:
            problems.append(f"{exam_id}: client {cs} != server {ss}")
        if name not in SECTION_KIND:
            problems.append(f"{exam_id}: section '{name}' has no generation kind on the server")

for exam_id, prof in PROFILES.items():
    # Marking sanity: negative is a quarter of the question's marks, or zero.
    for name, q, marks, per, neg, _qual in prof["plan"]:
        if abs(per - round(marks / q, 2)) > 0.01:
            problems.append(f"{exam_id}/{name}: per-question {per} != {marks}/{q}")
        # A quarter of the per-question marks — exact (IBPS: 60/35/4 = 0.429)
        # or of the rounded figure (1.25/4 = 0.313); either is a valid scheme.
        if neg not in (0, 0.0) and min(abs(abs(neg) - per / 4), abs(abs(neg) - marks / q / 4)) > 0.0011:
            problems.append(f"{exam_id}/{name}: negative {neg} is not 1/4 of {per}")

print("\n".join(problems) if problems else f"✓ {len(PROFILES)} exam profiles agree between client and server")
raise SystemExit(1 if problems else 0)
