// Exam profiles for the Timed Mock Test — Prelims and Mains.
//
// Patterns follow the Jobs Tracker data (data/recruitment/exams-*.js). The
// server has the matching list in server/utils/mock_profiles.py — section
// names, counts, marks and negative marking must agree;
// server/tests_mock_profiles.py checks that they do.
//
// Section names stay canonical ("English Language", "Quantitative Aptitude",
// "Reasoning Ability") because the generator, the question bank and the
// results screen key on them. What changes per exam is which sections exist,
// their order, counts, timing, marking and difficulty.
//
// IBPS PO and IBPS RRB PO plans are passed in from the page, where they are
// also used by the Pattern and RRB tabs — one definition, not two.

const EN = "English Language";
const QA = "Quantitative Aptitude";
const RA = "Reasoning Ability";

const MEDIUM = { [EN]: "English", [QA]: "English and Hindi", [RA]: "English and Hindi" };

/**
 * Flat-marking section: `marks` over `questions`, ¼ negative unless noNegative.
 * `per` / `neg` override the computed values where the official scheme fixes
 * them (IBPS-style 1.33 / 1.71 marks), so client and server never disagree on
 * a rounding edge.
 */
function sec(name, questions, marks, minutes, { noNegative = false, qualifying = false, descriptive = false, topics, per, neg } = {}) {
  const perQuestion = per ?? Math.round((marks / questions) * 100) / 100;
  return {
    name,
    questions,
    marks,
    seconds: minutes * 60,
    perQuestion,
    negative: noNegative || descriptive ? 0 : neg ?? -Math.round((perQuestion / 4) * 1000) / 1000,
    medium: MEDIUM[name] || "English",
    qualifying,
    ...(descriptive && { descriptive: true }),
    topics: topics || "",
  };
}

// Mains section names — must match server/utils/mock_profiles.py.
const RCA = "Reasoning & Computer Aptitude";
const DAI = "Data Analysis & Interpretation";
const GEB = "General / Economy / Banking Awareness";
const DESC = "Descriptive — Essay & Letter";
const DESC_SBI = "Descriptive — Communication Skills";
const GA = "General Awareness";
const CK = "Computer Knowledge";
const GFA = "General / Financial Awareness";
const RCA_CLERK = "Reasoning Ability & Computer Aptitude";
const IFMA = "Insurance & Financial Market Awareness";
const GKCA = "General Knowledge";
const GESS = "General / Economy / Insurance & Social Security Awareness";

const STATIC_NOTE =
  "Awareness and computer sections cover static facts only (definitions, institutions, established schemes) — AI-written current affairs would be unreliable, so revise current affairs separately.";
const DESC_NOTE = "The descriptive answers are typed and marked by AI after you submit — that score is an estimate.";

const T = {
  en: "Reading Comprehension, Cloze Test, Error Spotting, Fillers, Para Jumbles, Sentence Improvement",
  qa: "Simplification, Number Series, Quadratic Equations, Data Interpretation, Arithmetic word problems",
  ra: "Puzzles & Seating Arrangement, Syllogism, Inequalities, Coding-Decoding, Blood Relations, Direction, Order & Ranking",
};

export const MOCK_EXAM_GROUPS = [
  { id: "po", label: "PO / Officer" },
  { id: "insurance", label: "Insurance Officer" },
  { id: "clerk", label: "Clerk / Assistant" },
  { id: "other", label: "Other Govt." },
];

/**
 * Build the profile map. `ibps` / `rrb` are the page's existing IBPS PO and
 * RRB PO plans. Profile shape:
 *   { id, label, short, group, plan, note?, hasCutoffEstimate? }
 */
export function buildMockProfiles({ ibps, rrb, ibpsMains, ibpsMainsUntil2025 }) {
  const list = [
    { id: "ibps", label: "IBPS PO", short: "IBPS PO", group: "po", plan: ibps, hasCutoffEstimate: true },
    {
      id: "sbi-po", label: "SBI PO", short: "SBI PO", group: "po",
      plan: [sec(EN, 40, 40, 20, { topics: T.en }), sec(QA, 30, 30, 20, { topics: T.qa }), sec(RA, 30, 30, 20, { topics: T.ra })],
      note: "40 / 30 / 30 split, per SBI's 2026 advertisement.",
    },
    { id: "rrb", label: "IBPS RRB PO", short: "RRB PO", group: "po", plan: rrb },
    {
      id: "lic-aao", label: "LIC AAO", short: "LIC AAO", group: "insurance",
      plan: [
        sec(RA, 35, 35, 20, { noNegative: true, topics: T.ra }),
        sec(QA, 35, 35, 20, { noNegative: true, topics: T.qa }),
        sec(EN, 30, 30, 20, { noNegative: true, qualifying: true, topics: T.en }),
      ],
      note: "No negative marking. English is qualifying only — it is checked but not counted in the 70-mark score.",
    },
    {
      id: "insurance-ao", label: "Insurance AO (NIACL / NICL / OICL / UIIC)", short: "Insurance AO", group: "insurance",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(RA, 35, 35, 20, { topics: T.ra }), sec(QA, 35, 35, 20, { topics: T.qa })],
      note: "One mock for all four PSU general insurers — their AO Prelims share this shape.",
    },
    {
      id: "sbi-clerk", label: "SBI Clerk", short: "SBI Clerk", group: "clerk",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(QA, 35, 35, 20, { topics: T.qa }), sec(RA, 35, 35, 20, { topics: T.ra })],
    },
    {
      id: "ibps-clerk", label: "IBPS Clerk", short: "IBPS Clerk", group: "clerk",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(QA, 35, 35, 20, { topics: T.qa }), sec(RA, 35, 35, 20, { topics: T.ra })],
    },
    {
      id: "rrb-oa", label: "RRB Clerk (Office Assistant)", short: "RRB Clerk", group: "clerk",
      plan: [sec(RA, 40, 40, 25, { topics: T.ra }), sec(QA, 40, 40, 20, { topics: T.qa })],
      note: "Each section is separately timed (25 + 20 minutes), per the 2026 notification.",
    },
    {
      id: "rbi-assistant", label: "RBI Assistant", short: "RBI Asst.", group: "clerk",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(QA, 35, 35, 20, { topics: T.qa }), sec(RA, 35, 35, 20, { topics: T.ra })],
    },
    {
      id: "insurance-assistant", label: "Insurance Assistant (NIACL / NICL / OICL / UIIC)", short: "Insurance Asst.", group: "clerk",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(RA, 35, 35, 20, { topics: T.ra }), sec(QA, 35, 35, 20, { topics: T.qa })],
      note: "One mock for the four PSU insurers' Assistant Prelims.",
    },
    {
      id: "esic-sso", label: "ESIC SSO", short: "ESIC SSO", group: "other",
      plan: [sec(EN, 30, 30, 20, { topics: T.en }), sec(RA, 35, 35, 20, { topics: T.ra }), sec(QA, 35, 35, 20, { topics: T.qa })],
      note: "Based on the last SSO drive (2022).",
    },
  ];

  // Mains — exams whose Mains split the Jobs Tracker holds with high or medium
  // confidence, plus IBPS Clerk, whose split is confirmed by its previous-year
  // papers. (RRB Clerk and the PSU insurers' Mains splits are not verified, so
  // they have no Mains mock.)
  const mains = [
    { base: "ibps", plan: ibpsMains, previousPlan: ibpsMainsUntil2025, note: `2026 pattern (CRP PO/MT-XVI). ${STATIC_NOTE} ${DESC_NOTE}`, hasCutoffEstimate: false },
    {
      base: "sbi-po",
      plan: [sec(RCA, 40, 60, 50), sec(DAI, 30, 60, 45), sec(GEB, 60, 60, 45), sec(EN, 40, 20, 40), sec(DESC_SBI, 3, 30, 30, { descriptive: true })],
      previousPlan: [sec(RCA, 40, 50, 50), sec(DAI, 30, 50, 45), sec(GEB, 50, 60, 45), sec(EN, 35, 40, 40), sec(DESC, 2, 50, 30, { descriptive: true })],
      note: `2026 pattern (SBI advertisement CRPD/PO/2026-27/09). ${STATIC_NOTE} ${DESC_NOTE}`,
    },
    {
      base: "rrb",
      plan: [sec(RA, 40, 50, 30), sec(QA, 40, 50, 30), sec(GA, 40, 40, 15), sec(EN, 40, 40, 30), sec(CK, 40, 20, 15)],
      note: `English is offered here (the real paper lets you choose English or Hindi). ${STATIC_NOTE}`,
    },
    {
      base: "sbi-clerk",
      plan: [sec(GFA, 50, 50, 35), sec(EN, 40, 40, 35), sec(QA, 50, 50, 45), sec(RCA_CLERK, 50, 60, 45)],
      note: `Per SBI's 2026 Junior Associate advertisement. ${STATIC_NOTE}`,
    },
    {
      base: "ibps-clerk",
      plan: [sec(GFA, 40, 50, 20), sec(EN, 40, 40, 35), sec(RA, 40, 60, 35), sec(QA, 40, 50, 35)],
      previousPlan: [sec(GFA, 50, 50, 35), sec(EN, 40, 40, 35), sec(RCA_CLERK, 50, 60, 45), sec(QA, 50, 50, 45)],
      note: `2026 pattern (CRP CSA-XVI): 160 questions / 200 marks, 125 minutes. ${STATIC_NOTE}`,
    },
    {
      base: "rbi-assistant",
      plan: [sec(RA, 40, 40, 30), sec(EN, 40, 40, 30), sec(QA, 40, 40, 30), sec(GA, 40, 40, 25), sec(CK, 40, 40, 20)],
      note: STATIC_NOTE,
    },
    {
      base: "lic-aao",
      plan: [
        sec(RA, 30, 90, 40, { noNegative: true }), sec(GKCA, 30, 60, 20, { noNegative: true }),
        sec(DAI, 30, 90, 40, { noNegative: true }), sec(IFMA, 30, 60, 20, { noNegative: true }),
        sec(DESC, 2, 25, 30, { descriptive: true, qualifying: true }),
      ],
      note: `No negative marking; the descriptive English paper is qualifying. Pattern per recent notifications (medium confidence). ${STATIC_NOTE}`,
    },
    {
      base: "esic-sso",
      plan: [
        sec(RCA, 45, 60, 60, { per: 1.33, neg: -0.333 }), sec(GESS, 40, 40, 35),
        sec(EN, 35, 40, 40, { per: 1.14, neg: -0.285 }), sec(DAI, 35, 60, 45, { per: 1.71, neg: -0.429 }),
      ],
      note: `Based on the 2022 SSO drive. ${STATIC_NOTE}`,
    },
  ];

  const byId = Object.fromEntries(list.map((p) => [p.id, { ...p, base: p.id, stage: "prelims" }]));
  for (const m of mains) {
    const pre = byId[m.base];
    byId[`${m.base}:mains`] = {
      id: `${m.base}:mains`, base: m.base, stage: "mains", group: pre.group,
      label: pre.label, short: pre.short, plan: m.plan, ...(m.previousPlan && { previousPlan: m.previousPlan }), note: m.note, hasCutoffEstimate: false,
    };
  }
  return byId;
}

export const MOCK_STAGES = [
  { id: "prelims", label: "Prelims" },
  { id: "mains", label: "Mains" },
];

/** Recruitments in the Jobs Tracker that deliberately have no AI mock. */
export const MOCK_EXCLUDED_NOTE =
  "No AI mock for RBI Grade B, NABARD, SEBI, PFRDA or IRDAI — their Prelims are mostly General Awareness, economics and current affairs, which AI cannot write reliably — or for ECGC, GIC Re and AIC, whose patterns are not verified.";

/**
 * Exam id for a saved test that predates profile tracking (no `exam` field):
 * RRB papers were titled "IBPS RRB PO — AI Mock …", everything else was IBPS PO.
 */
export function inferMockExam(title = "") {
  return /IBPS RRB PO/i.test(title) ? "rrb" : "ibps";
}

/** The exam with the same base in the other stage, else the first exam of that stage. */
export function switchStage(profiles, currentId, stage) {
  const base = profiles[currentId]?.base || "ibps";
  const same = Object.values(profiles).find((p) => p.base === base && p.stage === stage);
  return (same || Object.values(profiles).find((p) => p.stage === stage)).id;
}
