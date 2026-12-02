"""Add the other exams' previous-year papers to the PYQ bank.

build_pyq.py owns the original 20 papers (IBPS PO / SBI PO 2026 / RRB PO
Prelims). This script adds everything else fetched from careerpower.in's
previous-year-paper pages into client/src/data/pyq-source/fetched/<page>/
(gitignored, like the rest of pyq-source):

  SBI PO, SBI Clerk, IBPS Clerk, RBI Assistant — Prelims
  IBPS PO, SBI PO, IBPS RRB PO, SBI Clerk, IBPS Clerk — Mains

Each paper is tagged with the Timed Mock Test profile it runs under
(`exam`, e.g. "sbi-clerk" or "sbi-po:mains"), so its sections get that exam's
timing and marking. The index is MERGED: papers this script does not own are
kept as they are, so either script can be re-run without dropping the other's.

Run from the repo root:  server/venv/bin/python scripts/pyq/build_more_pyq.py
"""
import json, os, re, sys
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_pyq as B
from parse_pyq import (linear_text, split_qa, parse_questions, parse_solutions,
                       parse_inline_answers, strip_inline_answers)

SRC = 'client/src/data/pyq-source/fetched/'
OUT, PAPER_DIR = B.OUT, B.PAPER_DIR

# Section names — must match client/src/data/mock-exam-profiles.js.
EN, QA, RA = 'English Language', 'Quantitative Aptitude', 'Reasoning Ability'
RCA, DAI = 'Reasoning & Computer Aptitude', 'Data Analysis & Interpretation'
GEB, GA, CK = 'General / Economy / Banking Awareness', 'General Awareness', 'Computer Knowledge'
GFA, RCA_CLERK = 'General / Financial Awareness', 'Reasoning Ability & Computer Aptitude'

AWARE = (r'\bbank\b|\bRBI\b|scheme|launched|minister|headquarter|capital of|currency|SEBI|NABARD|'
         r'committee|\bGDP\b|inflation|repo rate|insurance|\bpolicy\b|award|summit|appointed|Yojana|'
         r'national park|\bstate of\b|\bfund\b|\bloan\b|\bMSME|\bNPA\b|Basel|\bUPI\b|cheque|Governor')
COMP = (r'computer|software|hardware|\bCPU\b|keyboard|internet|operating system|\bMS\b|excel|e-?mail|'
        r'virus|network|\bLAN\b|\bURL\b|HTML|database|byte|\bRAM\b|\bROM\b|browser|shortcut key')
CUE = {
    EN: B.CUES['English Language'], QA: B.CUES['Quantitative Aptitude'], DAI: B.CUES['Quantitative Aptitude'],
    RA: B.CUES['Reasoning Ability'], RCA: B.CUES['Reasoning Ability'] + '|' + COMP,
    RCA_CLERK: B.CUES['Reasoning Ability'] + '|' + COMP,
    GA: AWARE, GEB: AWARE, GFA: AWARE, CK: COMP,
}

_orig_topic = B.topic_for
def topic_for(text, section):
    for name, pat in B.TOPIC_RULES:
        if re.search(pat, text, re.I | re.S):
            return name
    return {EN: 'English Language', QA: 'Arithmetic', DAI: 'Data Interpretation', RA: 'Reasoning',
            RCA: 'Reasoning', RCA_CLERK: 'Reasoning', CK: 'Computer Knowledge'}.get(section, 'General Awareness')
B.topic_for = topic_for  # emit() looks it up at call time


# Block sizes each section has had in that exam's papers. A memory-based paper
# reproduces whole sections, so its length (the highest question number) picks
# out which sections are present and how long each is; the ORDER varies and is
# found from the questions themselves.
SIZES = {
    # Clerk and RBI Assistant Prelims are 30 / 35 / 35. SBI PO moved to
    # 40 / 30 / 30 from the 2024-25 cycle, so it may be either.
    'prelims': {EN: (30,), QA: (35,), RA: (35,)},
    'sbi-po': {EN: (30, 40), QA: (35, 30), RA: (35, 30)},
    'ibps:mains': {RCA: (45,), DAI: (35,), GEB: (40,), EN: (35,)},
    'sbi-po:mains': {RCA: (40, 45), DAI: (30, 35), GEB: (50, 60), EN: (35, 40)},
    'rrb:mains': {RA: (40,), QA: (40,), GA: (40,), EN: (40,), CK: (40,)},
    'sbi-clerk:mains': {GFA: (50,), EN: (40,), QA: (50,), RCA_CLERK: (50,)},
    'ibps-clerk:mains': {GFA: (50,), EN: (40,), QA: (50,), RCA_CLERK: (50,)},
}


def segment(qs, exam):
    """Assign each question NUMBER to a section by scoring every layout whose
    block sizes add up to the paper's length — one cue vote per question, so a
    few long puzzle stems cannot outweigh thirty short questions."""
    from itertools import permutations, combinations, product
    sizes = SIZES.get(exam, SIZES['prelims'])
    # The paper's length: the smallest layout that reaches the last question
    # number sitting in an unbroken run. Reconstructions keep the official
    # numbering even when they leave a section out (SBI PO Mains 2023 runs
    # 1-70 then 121-155, General Awareness omitted), and a lone stray "Q220"
    # inside a solution write-up must not count.
    totals = set()
    for k in range(1, len(sizes) + 1):
        for subset in combinations(list(sizes), k):
            for counts in product(*(sizes[s] for s in subset)):
                totals.add(sum(counts))
    last = max((n for n in qs if n <= max(totals) and (n - 1 in qs or n + 1 in qs)), default=0)
    fits = [t for t in sorted(totals) if t >= last]
    if not fits:
        raise ValueError(f'no {exam} layout reaches question {last}')
    total = fits[0]
    qs = {n: q for n, q in qs.items() if 1 <= n <= total}
    vote = {}
    for n, q in qs.items():
        t = (q['directions'] or '') + ' ' + q['stem'] + ' ' + ' '.join(q['options'].values())
        hits = {s: len(re.findall(CUE[s], t, re.I)) for s in sizes}
        # English cue words win outright: a reading passage about banking or
        # the economy trips every awareness keyword but is still English.
        if hits.get(EN):
            vote[n] = {EN}
            continue
        top = max(hits.values())
        vote[n] = {s for s, h in hits.items() if top and h == top}
    best = None
    names = list(sizes)
    for k in range(1, len(names) + 1):
        for subset in combinations(names, k):
            for counts in product(*(sizes[s] for s in subset)):
                if sum(counts) != total:
                    continue
                for order in permutations(zip(subset, counts)):
                    assign, i = {}, 1
                    for name, c in order:  # noqa: B007
                        for n in range(i, i + c):
                            assign[n] = name
                        i += c
                    score = sum(1 for n in qs if assign[n] in vote[n])
                    if best is None or score > best[0]:
                        best = (score, assign)
    if best is None:
        raise ValueError(f'no {exam} layout adds up to {total} questions')
    return {n: best[1][n] for n in qs}


def load(qpdf, spdf=None):
    raw = linear_text(SRC + qpdf)
    ss = parse_solutions(linear_text(SRC + spdf)) if spdf else parse_solutions(split_qa(raw)[1])
    keyed = sum(1 for v in ss.values() if v['ans'])
    inline = parse_inline_answers(raw)
    if len(inline) > keyed:
        ss = {n: {'ans': a, 'sol': ''} for n, a in inline.items()}
        raw = strip_inline_answers(raw)
    qs = B.spread_directions(parse_questions(raw))
    return qs, ss


# (id, exam profile, name, year, shift, parts)
# parts: [(question pdf, solution pdf | None, section | None)] — a section on a
# part means the file is one subject (older split papers); else it is detected.
def P(q, s=None, sec=None):
    return (q, s, sec)

PAPERS = [
    # ── SBI PO Prelims ─────────────────────────────────────────────────────
    ('sbipo-2020-prelims', 'sbi-po', 'SBI PO Prelims 2020', '2020', 'Memory-based reconstruction',
     [P('sbi-po/sbi-po-prelims-2020.pdf', 'sbi-po/sbi-po-prelims-2020-solution.pdf')]),
    ('sbipo-2021-prelims', 'sbi-po', 'SBI PO Prelims 2021', '2021', 'Memory-based reconstruction',
     [P('sbi-po/SBI-PO-Prelims-2021.pdf', 'sbi-po/SBI-PO-Prelims-2021-Solution.pdf')]),
    ('sbipo-2022-prelims', 'sbi-po', 'SBI PO Prelims 2022', '2022', 'Memory-based reconstruction',
     [P('sbi-po/SBI-PO-Prelims-Memory-Based-Paper-2022.pdf')]),
    ('sbipo-2022-prelims-p2', 'sbi-po', 'SBI PO Prelims 2022 — Paper 2', '2022', 'Shift-wise memory-based paper',
     [P('sbi-po/SBI-PO-Prelims-Previous-Year-Paper-2022-Mock-2.pdf')]),
    ('sbipo-2022-prelims-p3', 'sbi-po', 'SBI PO Prelims 2022 — Paper 3', '2022', 'Shift-wise memory-based paper',
     [P('sbi-po/SBI-PO-Prelims-Previous-Year-Paper-2022-Mock-3-1.pdf')]),
    ('sbipo-2022-prelims-dec19a', 'sbi-po', 'SBI PO Prelims 2022 — 19 Dec (Paper 4)', '2022', 'Memory-based · 19 Dec 2022',
     [P('sbi-po/SBI-PO-Pre-2022-19th-Dec-Shift-Wise-Previous-Year-Paper-Mock-04.pdf')]),
    ('sbipo-2022-prelims-dec19b', 'sbi-po', 'SBI PO Prelims 2022 — 19 Dec (Paper 5)', '2022', 'Memory-based · 19 Dec 2022',
     [P('sbi-po/SBI-PO-Pre-2022-19th-Dec-Shift-Wise-Previous-Year-Paper-Mock-5.pdf')]),
    ('sbipo-2022-prelims-dec20', 'sbi-po', 'SBI PO Prelims 2022 — 20 Dec', '2022', 'Memory-based · 20 Dec 2022',
     [P('sbi-po/SBI-PO-Pre-2022-20th-Dec-Shift-Wise-Previous-Year-Paper-Mock-6.pdf')]),
    ('sbipo-2023-prelims-nov01', 'sbi-po', 'SBI PO Prelims 2023 — 1 Nov', '2023', 'Memory-based · 1 Nov 2023',
     [P('sbi-po/SBI-PO-Pre-Memory-Based-Paper-Mock-01-1-Nov-2023.pdf')]),
    ('sbipo-2025-prelims-mar08-s1', 'sbi-po', 'SBI PO Prelims 2024-25 — 8 Mar (Shift 1)', '2025', 'Memory-based · 8 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Paper-8-Mar-2025-1st-shift.pdf')]),
    ('sbipo-2025-prelims-mar08-s2', 'sbi-po', 'SBI PO Prelims 2024-25 — 8 Mar (Shift 2)', '2025', 'Memory-based · 8 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Question-Paper-8-Mar-2025-2nd-shift-1.pdf')]),
    ('sbipo-2025-prelims-mar08-s3', 'sbi-po', 'SBI PO Prelims 2024-25 — 8 Mar (Shift 3)', '2025', 'Memory-based · 8 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Paper-8-March-2025-3rd-shift.pdf')]),
    ('sbipo-2025-prelims-mar08-s4', 'sbi-po', 'SBI PO Prelims 2024-25 — 8 Mar (Shift 4)', '2025', 'Memory-based · 8 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Paper-8-March-2025-4th-shift.pdf')]),
    ('sbipo-2025-prelims-mar16', 'sbi-po', 'SBI PO Prelims 2024-25 — 16 Mar (Shift 1)', '2025', 'Memory-based · 16 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Paper-16-Mar-2025-1st-shift.pdf')]),
    ('sbipo-2025-prelims-mar24', 'sbi-po', 'SBI PO Prelims 2024-25 — 24 Mar (Shift 1)', '2025', 'Memory-based · 24 Mar 2025',
     [P('sbi-po/SBI-PO-Pre-2024-25-Memory-Based-Paper-24-Mar-2025-1st-shift-1.pdf')]),
    ('sbipo-2025-prelims-aug04-s1', 'sbi-po', 'SBI PO Prelims 2025 — 4 Aug (Shift 1)', '2025', 'Memory-based · 4 Aug 2025',
     [P('sbi-po/SBI-PO-Pre-2025-Memory-Based-Paper-Based-on-4th-August-1st-Shift.pdf')]),
    ('sbipo-2025-prelims-aug04-s2', 'sbi-po', 'SBI PO Prelims 2025 — 4 Aug (Shift 2)', '2025', 'Memory-based · 4 Aug 2025',
     [P('sbi-po/SBI-PO-Pre-2025-Memory-Based-Paper-Based-on-4th-August-2nd-Shift.pdf')]),
    ('sbipo-2025-prelims-aug05', 'sbi-po', 'SBI PO Prelims 2025 — 5 Aug', '2025', 'Memory-based · 5 Aug 2025',
     [P('sbi-po/SBI-PO-Pre-5th-Aug-2025-Memory-Based-Formatted-file.pdf')]),
    # These two were first built by build_pyq.py with the old 30 / 35 / 35
    # blueprint, which filed English Q31-40 under Quant; 2026 is 40 / 30 / 30.
    ('sbipo-2026-prelims-aug01', 'sbi-po', 'SBI PO Prelims 2026 — 1 Aug (Shift 1)', '2026', 'Memory-based · 1 Aug 2026',
     [P('../sbipo-2026-aug01-s1.pdf')]),
    ('sbipo-2026-prelims-aug02', 'sbi-po', 'SBI PO Prelims 2026 — 2 Aug (Shift 1)', '2026', 'Memory-based · 2 Aug 2026',
     [P('../sbipo-2026-aug02-s1.pdf')]),
    ('sbipo-2026-prelims-aug01-s2', 'sbi-po', 'SBI PO Prelims 2026 — 1 Aug (Shift 2)', '2026', 'Memory-based · 1 Aug 2026',
     [P('sbi-po/SBI-PO-Pre-Memory-Based-Paper-1st-August-2026-S2-exam.pdf')]),

    # ── SBI Clerk Prelims ──────────────────────────────────────────────────
    ('sbiclerk-2018-prelims', 'sbi-clerk', 'SBI Clerk Prelims 2018', '2018', 'Memory-based · English section only',
     [P('sbi-clerk/English_SBI_Clerk_Pre_2018_Memory_Based_Questions.pdf', 'sbi-clerk/English_SBI_Clerk_Pre_2018_Memory_Based_Solutions.pdf', EN)]),
    ('sbiclerk-2021-prelims', 'sbi-clerk', 'SBI Clerk Prelims 2021', '2021', 'Memory-based reconstruction',
     [P('sbi-clerk/sbi-clerk-prelims-question-paper-2021.pdf', 'sbi-clerk/sbi-clerk-prelims-question-paper-solution-2021.pdf')]),
    ('sbiclerk-2022-prelims', 'sbi-clerk', 'SBI Clerk Prelims 2022', '2022', 'Memory-based reconstruction',
     [P('sbi-clerk/sbi-clerk-question-paper-2022.pdf')]),
    ('sbiclerk-2022-prelims-p2', 'sbi-clerk', 'SBI Clerk Prelims 2022 — Paper 2', '2022', 'Shift-wise memory-based paper',
     [P('sbi-clerk/SBI-Clerk-Prelims-Previous-Year-Paper-2022-Mock-2-1.pdf')]),
    ('sbiclerk-2022-prelims-p5', 'sbi-clerk', 'SBI Clerk Prelims 2022 — Paper 5', '2022', 'Shift-wise memory-based paper',
     [P('sbi-clerk/SBI-Clerk-Prelims-Previous-Year-Paper-2022-Mock-5.pdf')]),
    ('sbiclerk-2022-prelims-nov19', 'sbi-clerk', 'SBI Clerk Prelims 2022 — 19 Nov', '2022', 'Memory-based · 19 Nov 2022',
     [P('sbi-clerk/SBI-Clerk-Prelims-2022-19th-Nov-Shift-wise-PYP-Mock-02.pdf')]),
    ('sbiclerk-2022-prelims-nov20', 'sbi-clerk', 'SBI Clerk Prelims 2022 — 20 Nov', '2022', 'Memory-based · 20 Nov 2022',
     [P('sbi-clerk/SBI-Clerk-Prelims-2022-20th-Nov-Shift-wise-PYP-Mock-02.pdf')]),
    ('sbiclerk-2023-prelims', 'sbi-clerk', 'SBI Clerk Prelims 2023', '2023', 'Memory-based reconstruction',
     [P('sbi-clerk/SBI-Clerk-Previous-Year-Paper-2023.pdf')]),
    ('sbiclerk-2023-prelims-p2', 'sbi-clerk', 'SBI Clerk Prelims 2023 — Paper 2', '2023', 'Shift-wise memory-based paper',
     [P('sbi-clerk/SBI-Clerk-Pre-2023-Memory-Based-Mock-02.pdf')]),
    ('sbiclerk-2023-prelims-p3', 'sbi-clerk', 'SBI Clerk Prelims 2023 — Paper 3', '2023', 'Shift-wise memory-based paper',
     [P('sbi-clerk/SBI-Clerk-Pre-2023-Memory-Based-Mock-03.pdf')]),
    ('sbiclerk-2025-prelims-feb22-s1', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 22 Feb (Shift 1)', '2025', 'Memory-based · 22 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-22-Feb-2025-1st-shift-English.pdf')]),
    ('sbiclerk-2025-prelims-feb22-s3', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 22 Feb (Shift 3)', '2025', 'Memory-based · 22 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-22-Feb-2025-3rd-shift.pdf')]),
    ('sbiclerk-2025-prelims-feb22-s4', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 22 Feb (Shift 4)', '2025', 'Memory-based · 22 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-22-Feb-2025-4th-shift.pdf')]),
    ('sbiclerk-2025-prelims-feb27-s1', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 27 Feb (Shift 1)', '2025', 'Memory-based · 27 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-27-Feb-2025-1st-shift-1.pdf')]),
    ('sbiclerk-2025-prelims-feb27-s2', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 27 Feb (Shift 2)', '2025', 'Memory-based · 27 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-27-Feb-2025-2nd-shift.pdf')]),
    ('sbiclerk-2025-prelims-feb28-s1', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 28 Feb (Shift 1)', '2025', 'Memory-based · 28 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-28-Feb-2025-1st-shift.pdf')]),
    ('sbiclerk-2025-prelims-feb28-s2', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 28 Feb (Shift 2)', '2025', 'Memory-based · 28 Feb 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-28-Feb-2025-2nd-Shift.pdf')]),
    ('sbiclerk-2025-prelims-mar01', 'sbi-clerk', 'SBI Clerk Prelims 2024-25 — 1 Mar (Shift 1)', '2025', 'Memory-based · 1 Mar 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2024-25-Memory-Based-Paper-01-Mar-2025-1st-shift.pdf')]),
    ('sbiclerk-2025-prelims-sep20-s1', 'sbi-clerk', 'SBI Clerk Prelims 2025 — 20 Sep (Shift 1)', '2025', 'Memory-based · 20 Sep 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2025-Memory-Based-Paper-Based-on-20th-Sep-1st-Shift.pdf')]),
    ('sbiclerk-2025-prelims-sep20-s2', 'sbi-clerk', 'SBI Clerk Prelims 2025 — 20 Sep (Shift 2)', '2025', 'Memory-based · 20 Sep 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2025-Memory-Based-Paper-Based-on-20th-Sep-2nd-Shift.pdf')]),
    ('sbiclerk-2025-prelims-sep21', 'sbi-clerk', 'SBI Clerk Prelims 2025 — 21 Sep (Shift 1)', '2025', 'Memory-based · 21 Sep 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2025-Memory-Based-Paper-21-Sep-2025-1st-shift.pdf')]),
    ('sbiclerk-2025-prelims-sep21-b', 'sbi-clerk', 'SBI Clerk Prelims 2025 — 21 Sep (Shift 1, second copy)', '2025', 'Memory-based · 21 Sep 2025',
     [P('sbi-clerk/SBI-Clerk-Pre-2025-Memory-Based-Question-Paper-21-Sep-2025-1st-shift.pdf')]),
    ('sbiclerk-2026-prelims-sep26-s1', 'sbi-clerk', 'SBI Clerk Prelims 2026 — 26 Sep (Shift 1)', '2026', 'Memory-based · 26 Sep 2026',
     [P('sbi-clerk/SBI-Clerk-Pre-Memory-Based-Paper-26th-September-2026-S1-exam.pdf')]),
    ('sbiclerk-2026-prelims-sep26-s2', 'sbi-clerk', 'SBI Clerk Prelims 2026 — 26 Sep (Shift 2)', '2026', 'Memory-based · 26 Sep 2026',
     [P('sbi-clerk/SBI-Clerk-Pre-Memory-Based-Paper-26th-September-2026-S2-exam.pdf')]),
    ('sbiclerk-2026-prelims-sep27-s1', 'sbi-clerk', 'SBI Clerk Prelims 2026 — 27 Sep (Shift 1)', '2026', 'Memory-based · 27 Sep 2026',
     [P('sbi-clerk/SBI-Clerk-Pre-Memory-Based-Paper-27th-September-2026-S1-exam.pdf')]),

    # ── IBPS Clerk Prelims ─────────────────────────────────────────────────
    ('ibpsclerk-2017-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2017', '2017', 'Memory-based · English and Reasoning only',
     [P('ibps-clerk/IBPS_Clerk_Prelims_2017_Memory_Based_English_Language_Questions.pdf',
        'ibps-clerk/IBPS_Clerk_Prelims_2017_Memory_Based_English_Language_Solutions.pdf', EN),
      P('ibps-clerk/IBPS_Clerk_Prelims_2017_Memory_Based_Reasoning_Ability_Questions.pdf',
        'ibps-clerk/IBPS_Clerk_Prelims_2017_Memory_Based_Reasoning_Ability_Solutions.pdf', RA)]),
    ('ibpsclerk-2020-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2020', '2020', 'Memory-based · 5 Dec 2020',
     [P('ibps-clerk/Formatted-IBPS-Clerk-Prelims-2020-Memory-Based-Mock-Paper-Based-on-5th-December-Questions--1.pdf',
        'ibps-clerk/Formatted-IBPS-Clerk-Prelims-2020-Memory-Based-Mock-Paper-Based-on-5th-December-Solutions-.pdf')]),
    ('ibpsclerk-2021-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2021', '2021', 'Memory-based reconstruction',
     [P('ibps-clerk/ibps-clerk-question-paper-2021.pdf', 'ibps-clerk/ibps-clerk-solution-2021.pdf')]),
    ('ibpsclerk-2022-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2022', '2022', 'Memory-based reconstruction',
     [P('ibps-clerk/ibps-clerk-question-paper-2022.pdf')]),
    ('ibpsclerk-2023-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2023', '2023', 'Memory-based reconstruction',
     [P('ibps-clerk/ibps-clerk-question-paper-2023.pdf')]),
    ('ibpsclerk-2024-prelims', 'ibps-clerk', 'IBPS Clerk Prelims 2024', '2024', 'Memory-based reconstruction',
     [P('ibps-clerk/IBPS-Clerk-Pre-2024-Memory-Based-Question-Paper.pdf')]),
    ('ibpsclerk-2025-prelims-oct04-s1', 'ibps-clerk', 'IBPS Clerk Prelims 2025 — 4 Oct (Shift 1)', '2025', 'Memory-based · 4 Oct 2025',
     [P('ibps-clerk/IBPS-Clerk-Pre-2025-Memory-Based-Paper-Based-on-4-Oct-1st-Shift.pdf')]),
    ('ibpsclerk-2025-prelims-oct04-s2', 'ibps-clerk', 'IBPS Clerk Prelims 2025 — 4 Oct (Shift 2)', '2025', 'Memory-based · 4 Oct 2025',
     [P('ibps-clerk/IBPS-Clerk-Pre-2025-Memory-Based-Paper-4-Oct-2025-2nd-shift.pdf')]),
    ('ibpsclerk-2025-prelims-oct04-s3', 'ibps-clerk', 'IBPS Clerk Prelims 2025 — 4 Oct (Shift 3)', '2025', 'Memory-based · 4 Oct 2025',
     [P('ibps-clerk/IBPS-Clerk-Pre-2025-Memory-Based-Paper-4-Oct-2025-3rd-shift.pdf')]),
    ('ibpsclerk-2025-prelims-oct04-s4', 'ibps-clerk', 'IBPS Clerk Prelims 2025 — 4 Oct (Shift 4)', '2025', 'Memory-based · 4 Oct 2025',
     [P('ibps-clerk/IBPS-Clerk-Pre-2025-Memory-Based-Paper-4-Oct-2025-4th-shift.pdf')]),
    ('ibpsclerk-2025-prelims-oct05', 'ibps-clerk', 'IBPS Clerk Prelims 2025 — 5 Oct', '2025', 'Memory-based · 5 Oct 2025',
     [P('ibps-clerk/ibps-clerk-5-october-english-question-paper.pdf')]),

    # ── RBI Assistant Prelims ──────────────────────────────────────────────
    ('rbiasst-2016-prelims', 'rbi-assistant', 'RBI Assistant Prelims 2016', '2016', 'Memory-based reconstruction',
     [P('rbi-assistant/RBI_Assistant_Pre-Previous_Year_Paper_2016-1.pdf', 'rbi-assistant/RBI_Assistant_Previous_Year_Paper_2016_solution.pdf')]),
    ('rbiasst-2017-prelims', 'rbi-assistant', 'RBI Assistant Prelims 2017', '2017', 'Memory-based reconstruction',
     [P('rbi-assistant/Memory-Based-RBI-Assistant-Pre-2017-1.pdf', 'rbi-assistant/Formatted-Memory-Based-RBI-Assistant-Pre-2017-Solutions-.pdf')]),
    ('rbiasst-2020-prelims', 'rbi-assistant', 'RBI Assistant Prelims 2020', '2020', 'Memory-based reconstruction',
     [P('rbi-assistant/RBI-Assistant-Pre-Previous-Year-Question-Paper-2020.pdf')]),
    ('rbiasst-2023-prelims', 'rbi-assistant', 'RBI Assistant Prelims 2023 — 18 Nov', '2023', 'Memory-based · 18 Nov 2023',
     [P('rbi-assistant/RBI-Asst-Pre-2023-Memory-Based-Paper-18.-Nov.2023-English-With-Sol.pdf')]),
    ('rbiasst-2023-prelims-b', 'rbi-assistant', 'RBI Assistant Prelims 2023 — 18 Nov (second copy)', '2023', 'Memory-based · 18 Nov 2023',
     [P('rbi-assistant/RBI-Asst-Pre-2023-Memory-Based-Question-Paper-18.-Nov.2023-English-With-Sol.pdf')]),

    # ── IBPS PO Mains ──────────────────────────────────────────────────────
    ('ibpspo-2017-mains', 'ibps:mains', 'IBPS PO Mains 2017', '2017', 'Memory-based · Reasoning, Quant and English',
     [P('ibps-po/ibps-po-mains-2017-reasoning.pdf', 'ibps-po/ibps-po-mains-2017-reasoning-solution.pdf', RCA),
      P('ibps-clerk/IBPS_PO_Mains_2017_memory_based_questions_of_Quantative_Aptitude.pdf',
        'ibps-clerk/IBPS_PO_Mains_2017_memory_based_questions_of_Quantative_Aptitude_Solutions.pdf', DAI),
      P('ibps-po/ibps-po-mains-2017-english.pdf', 'ibps-po/ibps-po-mains-2017-english-solution.pdf', EN)]),
    ('ibpspo-2018-mains', 'ibps:mains', 'IBPS PO Mains 2018', '2018', 'Memory-based · partial Reasoning, GA and English',
     [P('ibps-po/ibps-po-mains-2018-reasoning.pdf', 'ibps-po/ibps-po-mains-2018-reasoning-solution.pdf', RCA),
      P('ibps-po/ibps-po-mains-2018-ga.pdf', 'ibps-po/ibps-po-mains-2018-ga-solution.pdf', GEB),
      P('ibps-po/ibps-po-mains-2018-english.pdf', 'ibps-po/ibps-po-mains-2018-english-solution.pdf', EN)]),
    ('ibpspo-2021-mains', 'ibps:mains', 'IBPS PO Mains 2021', '2021', 'Memory-based reconstruction',
     [P('ibps-po/Formatted-IBPS-PO-Mains-Previous-Year-Paper-2021-Questions-with-Solutions-1.pdf')]),
    ('ibpspo-2022-mains', 'ibps:mains', 'IBPS PO Mains 2022', '2022', 'Memory-based · objective sections without GA',
     [P('ibps-po/IBPS-PO-Mains-Previous-Year-Paper-2022.pdf')]),
    ('ibpspo-2023-mains', 'ibps:mains', 'IBPS PO Mains 2023', '2023', 'Memory-based · objective sections without GA',
     [P('ibps-po/IBPS-PO-Mains-Previous-Year-Paper-2023.pdf')]),

    # ── SBI PO Mains ───────────────────────────────────────────────────────
    ('sbipo-2021-mains', 'sbi-po:mains', 'SBI PO Mains 2021', '2021', 'Memory-based · objective sections without GA',
     [P('sbi-po/SBI-PO-Mains-2021.pdf')]),
    ('sbipo-2022-mains', 'sbi-po:mains', 'SBI PO Mains 2022', '2022', 'Memory-based · objective sections without GA',
     [P('sbi-po/SBI-PO-Mains-Previous-Year-Paper-2022.pdf')]),
    ('sbipo-2023-mains', 'sbi-po:mains', 'SBI PO Mains 2023', '2023', 'Memory-based · objective sections without GA',
     [P('sbi-po/SBI-PO-Mains-Previous-Year-Paper-2023.pdf')]),
    ('sbipo-2025-mains-may05', 'sbi-po:mains', 'SBI PO Mains 2024-25 — 5 May', '2025', 'Memory-based · 5 May 2025',
     [P('sbi-po/SBI-PO-Mains-Reasoning-Memory-Based-Question-Paper-05.05.2025.pdf', None, RCA),
      P('sbi-po/SBI-PO-Mains-Data-Analysis-Interpretation-Section-Memory-Based-Paper-05.05.2025.pdf', None, DAI),
      P('sbi-po/SBI-PO-Mains-English-Section-Memory-Based-Paper-05.05.2025.pdf', None, EN)]),

    # ── IBPS RRB PO Mains ──────────────────────────────────────────────────
    ('rrbpo-2022-mains', 'rrb:mains', 'IBPS RRB PO Mains 2022', '2022', 'Memory-based reconstruction',
     [P('ibps-rrb/IBPS-RRB-PO-Mains-Previous-Year-Paper-2022.pdf')]),
    ('rrbpo-2023-mains', 'rrb:mains', 'IBPS RRB PO Mains 2023', '2023', 'Memory-based reconstruction',
     [P('ibps-rrb/IBPS-RRB-PO-Mains-Previous-Year-Paper-2023.pdf')]),
    ('rrbpo-2024-mains', 'rrb:mains', 'IBPS RRB PO Mains 2024', '2024', 'Memory-based · all five sections',
     [P('ibps-rrb/IBPS-RRB-PO-Mains-Previous-Year-Paper-2024-English-File.pdf')]),

    # ── SBI Clerk Mains ────────────────────────────────────────────────────
    ('sbiclerk-2021-mains', 'sbi-clerk:mains', 'SBI Clerk Mains 2021', '2021', 'Memory-based · objective sections without GA',
     [P('sbi-clerk/sbi-clerk-mains-2021-question-paper.pdf')]),
    ('sbiclerk-2022-mains', 'sbi-clerk:mains', 'SBI Clerk Mains 2022', '2022', 'Memory-based · objective sections without GA',
     [P('sbi-clerk/SBI-Clerk-Mains-Previous-Year-Paper-2022.pdf')]),
    ('sbiclerk-2024-mains', 'sbi-clerk:mains', 'SBI Clerk Mains 2023-24', '2024', 'Memory-based · objective sections without GA',
     [P('sbi-clerk/SBI-Clerk-Mains-Memory-Based-2023-2024.pdf')]),
    ('sbiclerk-2025-mains-apr10', 'sbi-clerk:mains', 'SBI Clerk Mains 2024-25 — 10 Apr', '2025', 'Memory-based · 10 Apr 2025',
     [P('sbi-clerk/SBI-Clerk-Mains-2024-25-Memory-Based-Paper-10.04.2025-1st-shift.pdf')]),

    # ── IBPS Clerk Mains ───────────────────────────────────────────────────
    ('ibpsclerk-2017-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2017', '2017', 'Memory-based · GA, Quant and Reasoning',
     [P('ibps-clerk/IBPS_Clerk_Mains_2017_memory_based_questions_of_General_Awareness.pdf',
        'ibps-clerk/IBPS_Clerk_Mains_2017_memory_based_questions_of_General_Awareness_Solution.pdf', GFA),
      P('ibps-clerk/IBPS-clerk-mains-2017memory-based-paper-Quantitative-aptitude.pdf',
        'ibps-clerk/IBPS-clerk-mains-2017memory-based-paper-Quantitative-aptitude-Solution.pdf', QA),
      P('ibps-clerk/IBPS_CLERK_MAINS_2017_Reasoning_Memory_Based_Questions.pdf',
        'ibps-clerk/IBPS_CLERK_MAINS_2017_Reasoning_Memory_Based_Question_SOLUTION.pdf', RCA_CLERK)]),
    # The source's 2018 Reasoning files are swapped: "_Questions" holds the
    # solutions and "_SOL" the questions.
    ('ibpsclerk-2018-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2018', '2018', 'Memory-based reconstruction',
     [P('ibps-clerk/IBPS_Clerk_Mains_2018_GA_memory_based_questions.pdf', 'ibps-clerk/IBPS_Clerk_Mains_2018_GA_memory_based_solutions.pdf', GFA),
      P('ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_English_Questions.pdf', 'ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_English_SOL.pdf', EN),
      P('ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_Quant_Questions.pdf', 'ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_Quant_SOL.pdf', QA),
      P('ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_Reasoning_SOL.pdf', 'ibps-clerk/IBPS_CLERK_MAINS_2018_Memory_Based_Reasoning_Questions.pdf', RCA_CLERK)]),
    ('ibpsclerk-2021-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2021', '2021', 'Memory-based · objective sections without GA',
     [P('ibps-clerk/ibps-clerk-mains-question-paper-2021.pdf', 'ibps-clerk/ibps-clerk-mains-solution-2021.pdf')]),
    ('ibpsclerk-2022-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2022', '2022', 'Memory-based · objective sections without GA',
     [P('ibps-clerk/IBPS-Clerk-Mains-Previous-Year-Paper-2022.pdf')]),
    ('ibpsclerk-2023-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2023', '2023', 'Memory-based · objective sections without GA',
     [P('ibps-clerk/IBPS-Clerk-Mains-2023-Memory-Based-1-1.pdf')]),
    ('ibpsclerk-2024-mains', 'ibps-clerk:mains', 'IBPS Clerk Mains 2024', '2024', 'Memory-based · all four sections',
     [P('ibps-clerk/IBPS-Clerk-Mains-Memory-Based-Paper-2024.pdf')]),
]

BODY = {'sbi': 'SBI', 'rbi': 'RBI', 'ibp': 'IBPS', 'rrb': 'IBPS'}


def build_one(pid, exam, year, parts):
    qs, ss, sec, seq = {}, {}, {}, 0
    combined = [p for p in parts if p[2] is None]
    if combined:
        qs, ss = load(combined[0][0], combined[0][1])
        sec = segment(qs, exam)
        qs = {n: q for n, q in qs.items() if n in sec}
    else:
        for qpdf, spdf, section in parts:
            sub_q, sub_s = load(qpdf, spdf)
            for orig in sorted(sub_q):
                seq += 1
                qs[seq], ss[seq], sec[seq] = sub_q[orig], sub_s.get(orig, {}), section
    qlist, flagged, unans = B.emit(qs, ss, sec, year, pid)
    # Unlike the original bank, questions that cannot be answered from the text
    # (a chart printed as an image, or an expression / options lost the same
    # way) are left out rather than shipped with a warning.
    usable = [q for q in qlist if not q['question'].startswith('⚠️')
              and '⚠️ This set is based on a chart' not in (q.get('passage') or '')]
    return usable, len(qlist) - len(usable), unans


def _build(paper):
    pid, exam, _name, year, _shift, parts = paper
    try:
        return build_one(pid, exam, year, parts)
    except (FileNotFoundError, ValueError) as e:
        return f'{e}'


def fingerprint(qlist):
    return {re.sub(r'[^a-z]+', '', q['question'].lower())[:50] for q in qlist if len(q['question']) > 40}


def main():
    doc = json.load(open(OUT))
    mine = {p[0] for p in PAPERS}
    kept = [p for p in doc['papers'] if p['id'] not in mine]
    # Fingerprints of papers already in the bank, so a re-upload of the same
    # shift under another file name is caught instead of listed twice.
    seen = {}
    for p in kept:
        f = f'{PAPER_DIR}{p["id"]}.json'
        if os.path.exists(f):
            seen[p['id']] = fingerprint(json.load(open(f))['questions'])
    added, skipped = [], []
    with Pool(8) as pool:
        built = pool.map(_build, PAPERS)
    for (pid, exam, name, year, shift, parts), res in zip(PAPERS, built):
        if isinstance(res, str):
            skipped.append((pid, res)); continue
        qlist, flagged, unans = res
        if len(qlist) < 20:
            skipped.append((pid, f'only {len(qlist)} usable questions')); continue
        fp = fingerprint(qlist)
        dup = next((o for o, ofp in seen.items() if fp and len(fp & ofp) / len(fp) > 0.3), None)
        if dup:
            skipped.append((pid, f'duplicate of {dup}')); continue
        seen[pid] = fp
        counts = {}
        for q in qlist:
            counts[q['section']] = counts.get(q['section'], 0) + 1
        body = BODY.get(pid[:3], 'The exam body')
        added.append({
            'id': pid, 'name': name, 'year': year, 'shift': shift,
            'exam': exam, 'stage': 'mains' if exam.endswith(':mains') else 'prelims',
            'source': 'memory-based',
            'note': (f"Compiled from careerpower.in's memory-based paper — {body} never released the original. "
                     "Answer keys and worked solutions are the source's own."
                     + (f' {flagged} questions were left out because their chart, expression or options are images in the source.' if flagged else '')),
            'total': len(qlist),
            'sections': [{'name': s, 'count': c} for s, c in counts.items()],
        })
        with open(f'{PAPER_DIR}{pid}.json', 'w') as fh:
            json.dump({'id': pid, 'questions': qlist}, fh, ensure_ascii=False, indent=1)
        print(f'{name:52} {len(qlist):3} Qs  {" / ".join(f"{c} {s.split()[0]}" for s, c in counts.items()):40} '
              f'chart={flagged:2} unanswerable={len(unans)}')
    doc['papers'] = kept + added
    json.dump(doc, open(OUT, 'w'), ensure_ascii=False, indent=1)
    print(f'\nadded {len(added)} papers; index now {len(doc["papers"])}')
    for pid, why in skipped:
        print(f'  skipped {pid}: {why}')


if __name__ == '__main__':
    main()
