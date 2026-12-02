"""Exam profiles for the AI mock test (Prelims only).

One entry per exam the Timed Mock Test can imitate. The CLIENT has a matching
list (client/src/data/mock-exam-profiles.js) for timing and display;
`tests_mock_profiles.py` checks the two agree. Patterns follow the Jobs
Tracker data (client/src/data/recruitment/exams-*.js).

Every Prelims here is built from the three sections the generator understands
— English Language, Quantitative Aptitude, Reasoning Ability — so section
NAMES stay canonical; what differs per exam is the count, marks, negative
marking, which sections exist, difficulty band and topic mix.

Exams whose Prelims is mostly General Awareness / economics (RBI Grade B,
NABARD, SEBI, PFRDA, IRDAI) are deliberately NOT here: AI-written current
affairs would be unreliable and dated.

plan tuple: (section, questions, section marks, marks per question, negative per question, qualifying_only)
"""
from __future__ import annotations

EN, QA, RA = "English Language", "Quantitative Aptitude", "Reasoning Ability"

# ── topic pools ──────────────────────────────────────────────────────────────
PO_POOL = {
    EN: [
        "Reading Comprehension (one passage, each question on a different aspect)",
        "Cloze Test with contextual blanks",
        "Error Spotting on subject-verb agreement, prepositions and parallelism",
        "Para Jumble and sentence rearrangement",
        "Sentence Improvement and phrase replacement",
        "Single and double Fillers, plus Word Swap",
    ],
    QA: [
        "Approximation and Simplification",
        "Quadratic Equation comparison of x and y",
        "Number Series, both missing term and wrong term",
        "Table or Pie chart Data Interpretation with a shared data set",
        "Arithmetic: percentage, profit and loss, simple and compound interest",
        "Arithmetic: time and work, time-speed-distance, boats, pipes, mixtures",
    ],
    RA: [
        "Linear seating: 8 persons in two parallel rows facing each other, plus a second variable",
        "Circular or square seating: 8 persons, mixed facing (some inward, some outward), plus one attribute",
        "Floor-and-flat puzzle: 7-8 persons across floors with a second variable such as colour or salary",
        "Month/date scheduling puzzle: 8 persons across months and two dates each",
        "Syllogism with 'Only a few', possibility conclusions and the either-or case",
        "Coded inequalities, coded blood relations, and direction sense with a distance calculation",
    ],
}

# RRB-grade and clerk-grade papers set single-variable puzzles and shorter
# arithmetic; the PO pool would make the mock harder than the real exam.
MODERATE_POOL = {
    EN: [
        "Reading Comprehension (one passage, factual and vocabulary questions)",
        "Cloze Test",
        "Error Spotting on common grammar rules",
        "Para Jumble of 5-6 sentences",
        "Single Fillers and phrase replacement",
        "Word Swap and sentence improvement",
    ],
    QA: [
        "Simplification and Approximation",
        "Number Series, both missing term and wrong term",
        "Quadratic Equation comparison of x and y",
        "Table, bar or pie chart Data Interpretation with a shared data set",
        "Arithmetic: percentage, average, ratio, profit and loss, simple and compound interest",
        "Arithmetic: time and work, time-speed-distance, boats, pipes, mixtures",
    ],
    RA: [
        "Linear seating: 8 persons in a single row, all facing the same direction",
        "Circular seating: 8 persons facing the centre, with one additional attribute",
        "Floor puzzle: 7-8 persons across floors, one variable only",
        "Month or day scheduling puzzle: 7-8 persons, one event each",
        "Syllogism, including 'Only a few' and the either-or case",
        "Inequalities, blood relations, direction sense, order and ranking, alphanumeric series",
    ],
}

# ── difficulty bands (inserted as rule 9 of the system prompt) ───────────────
BAND_PO = (
    "9. DIFFICULTY FLOOR — this is an SBI/IBPS PO-grade paper, not a school test. Every question must "
    "take a prepared candidate 45-90 seconds and at least THREE chained steps. Concretely:\n"
    "   • Arithmetic: never a single formula. Instead: a marked price WITH a discount AND a markup; a ratio "
    "some years ago PLUS a relation to a third person; successive percentage deductions where each "
    "applies to what remains.\n"
    "   • Reasoning: a puzzle must carry TWO or THREE variables at once (person + floor + colour), "
    "with 7-8 entities, and the clues must require elimination rather than direct reading.\n"
    "   • English: an RC question must need inference across sentences, not a phrase lookup.\n"
    "   Mark 'difficulty' honestly as Moderate or Hard.\n"
)
BAND_MODERATE = (
    "9. DIFFICULTY BAND — {exam} sits a clear step BELOW SBI/IBPS PO. Every question must still take "
    "TWO or THREE steps and 40-70 seconds — never a one-line lookup — but do not reach for PO-grade traps.\n"
    "   • Reasoning: puzzles carry 7-8 entities with ONE main variable plus at most one attribute. "
    "Standalone items — inequality, syllogism, blood relation, direction — solvable in under a minute.\n"
    "   • Arithmetic: two or three chained steps, not four or five.\n"
    "   • English: factual RC, standard grammar; no obscure vocabulary.\n"
    "   Mark 'difficulty' honestly as Easy or Moderate, with Hard only occasionally.\n"
)
BAND_CLERK = (
    "9. DIFFICULTY BAND — {exam} is a CLERK / ASSISTANT-level Prelims, easier than any PO paper. "
    "Questions should take 30-50 seconds with one or two steps.\n"
    "   • Reasoning: puzzles of 5-7 entities with one variable; direct inequalities; simple coding.\n"
    "   • Arithmetic: one or two steps with clean numbers.\n"
    "   • English: short RC, common grammar errors, everyday vocabulary.\n"
    "   Mark 'difficulty' honestly — mostly Easy or Moderate.\n"
)


def _plan(*sections):
    # Negative = a quarter of the ROUNDED per-question marks, exactly as the
    # client computes it, so both sides score a paper identically.
    out = []
    for name, q, marks, neg, qual in sections:
        per = round(marks / q, 2)
        # Round half UP, like JavaScript's Math.round — Python's round() is
        # half-even and would give 0.312 where the client has 0.313.
        quarter = int(per / 4 * 1000 + 0.5) / 1000
        out.append((name, q, marks, per, -quarter if neg else 0.0, qual))
    return out


PROFILES: dict[str, dict] = {
    "ibps": {
        "name": "IBPS PO",
        "plan": [(EN, 30, 30, 1.0, -0.25, False), (QA, 35, 30, 0.86, -0.215, False), (RA, 35, 40, 1.14, -0.285, False)],
        "band": BAND_PO, "pool": PO_POOL, "quant_level": "po",
    },
    "sbi-po": {
        "name": "SBI PO",
        "plan": _plan((EN, 40, 40, True, False), (QA, 30, 30, True, False), (RA, 30, 30, True, False)),
        "band": BAND_PO, "pool": PO_POOL, "quant_level": "po",
    },
    "rrb": {
        "name": "IBPS RRB PO (Officer Scale I)",
        "plan": [(RA, 40, 40, 1.0, -0.25, False), (QA, 40, 40, 1.0, -0.25, False)],
        "band": BAND_MODERATE, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "esic-sso": {
        "name": "ESIC SSO (Social Security Officer)",
        "plan": _plan((EN, 30, 30, True, False), (RA, 35, 35, True, False), (QA, 35, 35, True, False)),
        "band": BAND_PO, "pool": PO_POOL, "quant_level": "po",
    },
    "lic-aao": {
        "name": "LIC AAO (Generalist)",
        # No negative marking; English is qualifying only (not in the 70-mark score).
        "plan": _plan((RA, 35, 35, False, False), (QA, 35, 35, False, False), (EN, 30, 30, False, True)),
        "band": BAND_MODERATE, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "insurance-ao": {
        "name": "PSU Insurance AO (NIACL / NICL / OICL / UIIC Generalist)",
        "plan": _plan((EN, 30, 30, True, False), (RA, 35, 35, True, False), (QA, 35, 35, True, False)),
        "band": BAND_MODERATE, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "sbi-clerk": {
        "name": "SBI Clerk (Junior Associate)",
        "plan": _plan((EN, 30, 30, True, False), (QA, 35, 35, True, False), (RA, 35, 35, True, False)),
        "band": BAND_CLERK, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "ibps-clerk": {
        "name": "IBPS Clerk (CSA)",
        "plan": _plan((EN, 30, 30, True, False), (QA, 35, 35, True, False), (RA, 35, 35, True, False)),
        "band": BAND_CLERK, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "rrb-oa": {
        "name": "IBPS RRB Office Assistant (Clerk)",
        "plan": _plan((RA, 40, 40, True, False), (QA, 40, 40, True, False)),
        "band": BAND_CLERK, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "rbi-assistant": {
        "name": "RBI Assistant",
        "plan": _plan((EN, 30, 30, True, False), (QA, 35, 35, True, False), (RA, 35, 35, True, False)),
        "band": BAND_CLERK, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
    "insurance-assistant": {
        "name": "PSU Insurance Assistant (NIACL / NICL / OICL / UIIC)",
        "plan": _plan((EN, 30, 30, True, False), (RA, 35, 35, True, False), (QA, 35, 35, True, False)),
        "band": BAND_CLERK, "pool": MODERATE_POOL, "quant_level": "rrb",
    },
}


def get_profile(exam_id: str | None) -> dict | None:
    return PROFILES.get(exam_id or "ibps")


def band_text(profile: dict) -> str:
    return profile["band"].replace("{exam}", profile["name"])


# ═══ MAINS ═══════════════════════════════════════════════════════════════════
# Mains papers add section types Prelims never had. How each is produced:
#   "quant"       — server-side generator (answers computed, never trusted)
#   "dai"         — generator for DI sets + arithmetic, AI for caselets / DS /
#                   quantity comparison / probability
#   "llm"         — AI, with a per-section topic pool
#   "static"      — AI, restricted to STABLE facts (definitions, institutions,
#                   established schemes). No current affairs: AI-written ones
#                   would be wrong or out of date.
#   "descriptive" — curated essay / letter prompts, typed answers, AI-evaluated
#                   after submission.
RCA = "Reasoning & Computer Aptitude"
DAI = "Data Analysis & Interpretation"
GEB = "General / Economy / Banking Awareness"
DESC = "Descriptive — Essay & Letter"
DESC_IBPS = "Descriptive — Essay & Comprehension"
DESC_SBI = "Descriptive — Communication Skills"
GA = "General Awareness"
CK = "Computer Knowledge"
GFA = "General / Financial Awareness"
RCA_CLERK = "Reasoning Ability & Computer Aptitude"
IFMA = "Insurance & Financial Market Awareness"
GKCA = "General Knowledge"
GESS = "General / Economy / Insurance & Social Security Awareness"

SECTION_KIND = {
    QA: "quant", DAI: "dai", RA: "llm", RCA: "llm", RCA_CLERK: "llm", EN: "llm",
    GEB: "static", GA: "static", CK: "static", GFA: "static", IFMA: "static", GKCA: "static", GESS: "static",
    DESC: "descriptive", DESC_IBPS: "descriptive", DESC_SBI: "descriptive",
}

MAINS_POOL = {
    RA: [
        "Puzzle: 8 persons, floors or boxes, with TWO further variables",
        "Seating: 8 persons in a square or circle, mixed facing, plus an attribute",
        "Machine Input-Output: a word/number arrangement over several steps",
        "Data Sufficiency (reasoning) with two statements",
        "Logical reasoning: statement & assumption, course of action, strengthen / weaken",
        "Coded inequalities, coded blood relations, direction sense with distance",
    ],
    RCA: [
        "Puzzle: 8 persons, floors or boxes, with TWO further variables",
        "Seating: 8 persons in a square or circle, mixed facing, plus an attribute",
        "Machine Input-Output: a word/number arrangement over several steps",
        "Data Sufficiency (reasoning) and logical reasoning: assumption, course of action, strengthen / weaken",
        "Coded inequalities, coded blood relations, direction sense with distance",
        "Computer Aptitude (stable facts only): fundamentals, MS Office, networking, internet, cyber security, DBMS",
    ],
    RCA_CLERK: [
        "Puzzle: 7-8 persons with one or two variables",
        "Seating arrangement: linear or circular, 7-8 persons",
        "Syllogism, inequalities and coding-decoding",
        "Blood relations, direction sense, order and ranking",
        "Input-output and data sufficiency (moderate)",
        "Computer Aptitude (stable facts only): fundamentals, MS Office, networking, internet, security",
    ],
    EN: [
        "Reading Comprehension: one passage, inference and vocabulary questions",
        "Cloze Test with contextual blanks",
        "Error detection and sentence improvement",
        "Para Jumbles, odd sentence out and paragraph completion",
        "Connectors, word usage and phrase replacement",
        "Column-based sentence formation and fillers",
    ],
    # Data Sufficiency was dropped: the AI kept producing statement-only stems
    # with no actual question. The generator covers DI sets and arithmetic.
    DAI: [
        "Caselet Data Interpretation: one paragraph of data in 'passage', then questions that each ASK for a different figure",
        "Quantity I vs Quantity II: compute both quantities; options are the standard 'Quantity I > Quantity II' set",
        "Probability word problems (balls, dice, cards) with exact fractions",
        "Permutation & Combination word problems (arrangements, selections, committees)",
    ],
    GEB: [
        "RBI: functions, monetary policy instruments (CRR, SLR, repo, reverse repo, OMO) — definitions only, never current rates",
        "Banking terms and products: NPA, Basel norms, KYC, types of accounts and cheques, NEFT / RTGS / IMPS / UPI",
        "Regulators and financial institutions: SEBI, IRDAI, PFRDA, NABARD, SIDBI, EXIM Bank — roles and headquarters",
        "Economic concepts: GDP, inflation, fiscal and current-account deficit, budget terminology, priority-sector lending",
        "Established government schemes (PMJDY, PMJJBY, PMSBY, APY, MUDRA, Stand-Up India): objectives and features",
        "Banking history and static GK: bank nationalisation, major committees, international financial bodies and HQs",
    ],
    GA: [
        "RBI functions and monetary policy instruments — definitions only, never current rates",
        "Banking terms, products and payment systems (NEFT, RTGS, IMPS, UPI)",
        "Regulators and financial institutions — roles and headquarters",
        "Established financial-inclusion schemes — objectives and features",
        "Rural & agricultural banking: NABARD, RRBs, KCC, priority-sector agriculture lending",
        "Static GK: international organisations and HQs, important days, banking history",
    ],
    CK: [
        "Computer fundamentals, generations and hardware",
        "Memory, storage devices and units",
        "Operating systems and software types",
        "MS Office: Word, Excel, PowerPoint features and shortcuts",
        "Networking, internet and protocols",
        "Cyber security, DBMS basics and abbreviations",
    ],
    IFMA: [
        "Principles of insurance: utmost good faith, insurable interest, indemnity, subrogation, contribution",
        "Life vs general insurance products and key terms (premium, sum assured, surrender value, riders)",
        "IRDAI: role and functions; reinsurance basics",
        "Established government insurance schemes (PMJJBY, PMSBY, PMFBY, Ayushman Bharat): features",
        "Money and capital markets: SEBI, stock exchanges, mutual funds, bonds — concepts",
        "Pension and financial planning concepts: NPS, APY, PFRDA",
    ],
    GKCA: [
        "International organisations and their headquarters",
        "Indian polity and constitution basics",
        "Indian geography and economy basics",
        "Important days, books and authors (classic works only)",
        "Science and technology concepts",
        "Static banking and insurance GK",
    ],
    GESS: [
        "Social security concepts: ESI Act 1948 benefits, EPF, gratuity, maternity benefit — established provisions",
        "Insurance principles and IRDAI's role",
        "Banking terms, RBI functions and monetary policy instruments — definitions only",
        "Economic concepts: GDP, inflation, fiscal deficit, budget terminology",
        "Established government welfare and insurance schemes: objectives and features",
        "Static GK: international organisations, labour and welfare bodies",
    ],
}
MAINS_POOL[GFA] = MAINS_POOL[GEB]

# Numeric answers are where the AI's general-awareness keys went wrong in
# testing (CET1 "6%", NEFT "8 batches", a PMJJBY "loan" of ₹2 lakh). Names,
# terms, functions and definitions came out right — so that is all it may ask.
STATIC_RULE = (
    "STATIC FACTS ONLY: ask only about stable, verifiable facts — definitions, functions, established "
    "institutions and schemes, history and static GK. NEVER ask about current rates, recent appointments, "
    "recent events, rankings, budget figures or anything that changes year to year.\n"
    "EVERY correct answer must be a NAME, TERM, DEFINITION, FUNCTION, PURPOSE or CONCEPT — never a number, "
    "percentage, ratio, amount, limit, count, year or date. Ask 'what is X' / 'which body does Y' / 'what is "
    "the purpose of Z', not 'how much' / 'how many' / 'when'. If you are not certain a fact is correct, do not use it."
)


# What each descriptive paper asks for, in order. "report|precis" draws one.
DESC_TASKS = {
    DESC: ["essay", "letter"],
    DESC_IBPS: ["essay", "comprehension"],
    DESC_SBI: ["email", "situation", "report|precis"],
}


def _desc(name, marks, qualifying=False):
    """Descriptive tasks sharing the section marks equally."""
    n = len(DESC_TASKS[name])
    return (name, n, marks, round(marks / n, 2), 0.0, qualifying)


MAINS_PROFILES: dict[str, dict] = {
    "ibps": {
        "name": "IBPS PO Mains",
        # CRP PO/MT-XVI (2026).
        "plan": [(RA, 40, 60, 1.5, -0.375, False), (DAI, 40, 60, 1.5, -0.375, False),
                 (GEB, 50, 60, 1.2, -0.3, False), (EN, 40, 20, 0.5, -0.125, False), _desc(DESC_IBPS, 25)],
        "band": BAND_PO, "pool": MAINS_POOL, "quant_level": "po",
    },
    "sbi-po": {
        "name": "SBI PO Mains",
        "plan": _plan((RCA, 40, 60, True, False), (DAI, 30, 60, True, False), (GEB, 60, 60, True, False), (EN, 40, 20, True, False))
                + [_desc(DESC_SBI, 30)],  # CRPD/PO/2026-27/09
        "band": BAND_PO, "pool": MAINS_POOL, "quant_level": "po",
    },
    "rrb": {
        "name": "IBPS RRB PO Mains",
        "plan": _plan((RA, 40, 50, True, False), (QA, 40, 50, True, False), (GA, 40, 40, True, False),
                      (EN, 40, 40, True, False), (CK, 40, 20, True, False)),
        "band": BAND_MODERATE, "pool": MAINS_POOL, "quant_level": "rrb",
    },
    "sbi-clerk": {
        "name": "SBI Clerk Mains",
        "plan": _plan((GFA, 50, 50, True, False), (EN, 40, 40, True, False), (QA, 50, 50, True, False), (RCA_CLERK, 50, 60, True, False)),
        "band": BAND_CLERK, "pool": MAINS_POOL, "quant_level": "rrb",
    },
    "ibps-clerk": {
        # CRP CSA-XVI (2026): no computer aptitude.
        "name": "IBPS Clerk Mains",
        "plan": _plan((GFA, 40, 50, True, False), (EN, 40, 40, True, False), (RA, 40, 60, True, False), (QA, 40, 50, True, False)),
        "band": BAND_CLERK, "pool": MAINS_POOL, "quant_level": "rrb",
    },
    "rbi-assistant": {
        "name": "RBI Assistant Mains",
        "plan": _plan((RA, 40, 40, True, False), (EN, 40, 40, True, False), (QA, 40, 40, True, False),
                      (GA, 40, 40, True, False), (CK, 40, 40, True, False)),
        "band": BAND_CLERK, "pool": MAINS_POOL, "quant_level": "rrb",
    },
    "lic-aao": {
        "name": "LIC AAO Mains",
        # No negative marking; the descriptive English paper is qualifying.
        "plan": _plan((RA, 30, 90, False, False), (GKCA, 30, 60, False, False), (DAI, 30, 90, False, False), (IFMA, 30, 60, False, False))
                + [_desc(DESC, 25, qualifying=True)],
        "band": BAND_MODERATE, "pool": MAINS_POOL, "quant_level": "rrb",
    },
    "esic-sso": {
        "name": "ESIC SSO Mains",
        "plan": [(RCA, 45, 60, 1.33, -0.333, False), (GESS, 40, 40, 1.0, -0.25, False),
                 (EN, 35, 40, 1.14, -0.285, False), (DAI, 35, 60, 1.71, -0.429, False)],
        "band": BAND_PO, "pool": MAINS_POOL, "quant_level": "po",
    },
}


def get_stage_profile(exam_id: str | None, stage: str | None) -> dict | None:
    if (stage or "prelims") == "mains":
        return MAINS_PROFILES.get(exam_id or "ibps")
    return PROFILES.get(exam_id or "ibps")


# ── Descriptive prompts ──────────────────────────────────────────────────────
# Curated, not generated: a fixed list gives sensible, exam-style topics every
# time and costs no AI call. One essay + one letter is drawn per paper.
ESSAY_TOPICS = [
    "Digital banking and financial inclusion in rural India",
    "Is a cashless economy desirable for India?",
    "The role of public sector banks in nation building",
    "Artificial intelligence: opportunity or threat for jobs in banking?",
    "Cyber security challenges in digital payments",
    "Climate change and the role of green finance",
    "Women's empowerment through self-help groups and microfinance",
    "MSMEs as the backbone of the Indian economy",
    "Rising non-performing assets: causes and remedies",
    "Startups and innovation in India: hype or real growth?",
    "Financial literacy as the foundation of financial inclusion",
    "Unified Payments Interface and the transformation of retail payments",
    "Ageing population and the need for pension reform",
    "Skill development and employability of India's youth",
    "Renewable energy transition and its financing",
    "Agricultural credit and farmer distress",
]
LETTER_PROMPTS = [
    "Write a letter to the Branch Manager of your bank complaining that an amount was debited from your account for a failed UPI transaction and has not been reversed.",
    "Write a letter to the editor of a newspaper about the need for financial-literacy camps in rural areas.",
    "Write a letter to the municipal commissioner about poor street lighting and its effect on safety in your locality.",
    "Write a letter to your bank requesting the closure of your savings account and transfer of the balance to another bank.",
    "Write a letter to a friend advising them on the importance of saving and investing early in their career.",
    "Write a letter to the Regional Manager of a bank suggesting ways to reduce long queues at the branch.",
    "Write a letter to the editor about the growing menace of online financial frauds and how people can protect themselves.",
    "Write a letter to your bank requesting an education loan, stating the course, cost and repayment plan.",
    "Write a letter to the District Collector requesting a bank branch or banking correspondent in your village.",
    "Write a letter to a customer-care head complaining about repeated unsolicited calls selling insurance products.",
]
EMAIL_PROMPTS = [
    "You are a branch manager. Write an email to your regional office requesting additional staff for the month-end rush, giving reasons.",
    "Write an email to a customer apologising for a delayed loan disbursement and explaining the next steps.",
    "Write an email to your team announcing a new customer-grievance procedure and what each member must do.",
    "Write an email to the IT department reporting repeated failures of the branch passbook-printing machine and asking for a replacement.",
    "Write an email to all customers of your branch warning them about phishing calls and listing safe-banking practices.",
    "Write an email to a vendor declining their proposal politely and stating the reasons.",
]
SITUATION_PROMPTS = [
    "A senior citizen says money was withdrawn from their account after they shared an OTP with a caller. They are distressed and blaming the branch. As the officer on duty, analyse the situation and state what you would do and why.",
    "Your branch is short-staffed on pension day, the queue is long and a colleague wants to leave early for a personal emergency. Analyse the situation and explain your decision.",
    "A loyal high-value customer asks you to skip a mandatory KYC step because they are in a hurry. Analyse the situation and explain how you would respond.",
    "You find that a colleague has been sharing their system password to speed up work. Analyse the situation and explain the action you would take.",
    "Your team is expected to meet a digital-onboarding target, but many customers in the area are not comfortable with smartphones. Analyse the situation and propose a plan.",
]
REPORT_PROMPTS = [
    "Write a report for your regional manager on a financial-literacy camp held by your branch, covering participation, outcome and recommendations.",
    "Write a report on the reasons for a fall in new savings accounts at your branch over two quarters, with recommendations.",
    "Write a report on customer feedback about the branch's digital-banking kiosk and the improvements needed.",
    "Write a report on a cyber-fraud awareness drive conducted for senior citizens in your area.",
]
# Original passages written for this app, used for comprehension and precis.
DESC_PASSAGES = [
    ("For many years, opening a bank account in a small village meant a day's lost wages and a long bus ride. Branches were far apart, forms were difficult, and staff had little time for customers whose deposits were tiny. Business correspondents changed part of this picture. A shopkeeper with a small device could now open an account, accept a deposit and pay out a pension in the same street where people bought their groceries. Yet access alone did not create use. Many accounts stayed idle because households saw no reason to keep money in them. Accounts came alive only when wages, subsidies and pensions began to arrive in them directly, and when people learnt that small, regular savings could protect them from a moneylender in a bad season. The lesson is that inclusion is a habit rather than an event. A bank that counts only the number of accounts opened is measuring the door, not the people who walk through it.",
     ["Why did opening a bank account in a village once cost people a day's wages?", "What made idle accounts come alive, according to the passage?", "Explain in your own words: 'A bank that counts only the number of accounts opened is measuring the door.'"]),
    ("Machines now read loan applications, answer customers at midnight and spot unusual payments within seconds. Banks welcome these tools because they reduce cost and error. But a decision made quickly is not always a decision made fairly. A system trained on past lending will quietly repeat past preferences: if a group was rarely given credit before, the machine may learn that it should rarely be given credit again. The customer who is refused sees no face and hears no reason. Regulators have therefore begun to ask a simple question: can the bank explain the decision in plain words? Explanation is not a burden placed on technology. It is the condition on which the public will trust it. Where a person can understand why they were refused, they can correct a mistake, challenge an injustice or improve their chances next time. Where they cannot, efficiency has been bought at the price of dignity.",
     ["Why do banks welcome automated systems?", "How can a system trained on past lending be unfair?", "Why does the author call explanation 'the condition on which the public will trust' technology?"]),
    ("A town that loses its lake rarely notices the day it happens. First a corner is filled for a road, then a wall rises, then the water that once spread quietly over an open field begins to enter kitchens each monsoon. Repairing the damage costs far more than protecting the lake would have done, but the two costs appear in different accounts. The profit from building is private and immediate; the cost of flooding is public and late. Green finance tries to bring the two accounts together. A lender that asks how a project treats water and waste before releasing money is not being sentimental. It is recognising that a borrower whose factory is flooded every second year will not repay on time. Environmental risk, in other words, is credit risk that has not yet presented its bill. The sooner it is priced, the smaller that bill is likely to be.",
     ["Why does a town rarely notice the loss of its lake?", "What does the author mean by 'the two costs appear in different accounts'?", "Why is it sensible for a lender to ask about water and waste?"]),
]
DESC_LIMITS = {"essay": 250, "letter": 150, "email": 120, "situation": 150, "report": 180, "precis": 60, "comprehension": 150}
DESC_TITLES = {"essay": "Essay Writing", "letter": "Letter Writing", "email": "Email Writing", "situation": "Situation Analysis",
               "report": "Report Writing", "precis": "Précis Writing", "comprehension": "Comprehension"}


def descriptive_items(section: str, rng) -> list[dict]:
    """The typed questions for one descriptive paper, drawn from the lists above."""
    out = []
    for task in DESC_TASKS.get(section, DESC_TASKS[DESC]):
        kind = rng.choice(task.split("|"))
        passage = None
        n = DESC_LIMITS[kind]
        if kind == "essay":
            q = f"Write an essay of about {n} words on: {rng.choice(ESSAY_TOPICS)}"
        elif kind in ("precis", "comprehension"):
            passage, questions = rng.choice(DESC_PASSAGES)
            if kind == "precis":
                q = f"Write a précis of the passage in about {n} words, with a suitable title."
            else:
                asks = " ".join(f"({c}) {x}" for c, x in zip("abc", questions))
                q = f"Read the passage and answer in your own words (about {n} words in all): {asks}"
        else:
            pool = {"letter": LETTER_PROMPTS, "email": EMAIL_PROMPTS, "situation": SITUATION_PROMPTS, "report": REPORT_PROMPTS}[kind]
            q = f"{rng.choice(pool)} (about {n} words)"
        out.append({"type": "descriptive", "kind": kind, "topic": DESC_TITLES[kind], "wordLimit": n, "question": q, "passage": passage})
    return out


FACT_CHECK_SYSTEM = (
    "You are a strict fact-checker for Indian bank-exam general awareness and computer questions. "
    "For each multiple-choice question decide whether the KEYED answer is factually correct, the question is "
    "unambiguous, and the fact is stable (not a current rate, recent appointment, recent event, ranking or "
    "budget figure). Mark 'wrong' any question whose correct answer is a number, percentage, amount, limit, "
    "count, year or date. Judge 'correct' only if you are confident. Reply with ONLY a JSON array: "
    '[{"i": <index>, "verdict": "correct" | "wrong" | "unsure"}].'
)
