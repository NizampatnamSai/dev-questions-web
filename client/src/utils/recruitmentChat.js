// Builds the data context the Jobs Tracker chat sends with each question.
//
// The context is built from the SAME enriched rows the page renders —
// eligibility verdicts, vacancy estimates, RJ/AP figures — so the AI answers
// from exactly what the user sees, and labels figures the way the page does.
//
// It has two parts, kept small enough for the model's token budget:
//   1. An index: one line per recruitment (all tabs). Enough for comparison
//      questions ("which pay over ₹1 lakh?", "which have no interview?").
//   2. Full records for the exams the question is about — named in the
//      question, open in the detail view, or carried over from earlier turns.

import { cutoffForStage } from "../data/recruitment/cutoffs-2026.js";
import { STATUS, ELIGIBILITY, TABS, VACANCY_SCOPE, UNANNOUNCED_STATUSES } from "../data/recruitment/model.js";

const MAX_CHARS = 17000;
const MAX_FOCUS_EXAMS = 3;

const n = (v) => (v == null ? null : Number(v).toLocaleString("en-IN"));
const money = (f) => {
  if (!f || f.value == null) return null;
  const r = f.max != null && f.max !== f.value ? `₹${n(f.value)}–${n(f.max)}` : `₹${n(f.value)}`;
  return `${r} (${(f.provenance || "").toLowerCase().replace("_", " ")})`;
};

function vacancyText(row) {
  const v = row.cycle.vacancies;
  if (v?.value != null) return `${n(v.value)} (official${v.note ? `; ${v.note}` : ""})`;
  const e = row.vacancyEstimate;
  if (e) return `NOT announced — estimate ~${n(e.value)}${e.max != null ? `–${n(e.max)}` : ""} (range of past official totals: ${e.basis.map((b) => `${b.year}: ${n(b.value)}`).join(", ")})`;
  return "NOT announced (no past figure to estimate from)";
}

function stateText(row) {
  const scope = row.exam.vacancyScope;
  if (scope === "ALL_INDIA" || scope === "BANK_WISE") return `${VACANCY_SCOPE[scope]} — no state split`;
  return row.states
    .map((s) => {
      const label = s.value == null ? "not announced"
        : s.provenance === "HISTORICAL" ? `${n(s.value)} (historical — the ${s.year} cycle's figure; this cycle's is not announced)`
        : `${n(s.value)} (${s.provenance.toLowerCase()})`;
      return `${s.name}${s.unit ? ` (${s.unit})` : ""}: ${label}`;
    })
    .join("; ");
}

function indexLine(row) {
  const { exam, cycle, elig } = row;
  const unannounced = UNANNOUNCED_STATUSES.has(cycle.status);
  return [
    `${exam.name} [${exam.orgShort}] — ${cycle.label} (year ${cycle.year})`,
    `status: ${STATUS[cycle.status].label}${unannounced ? " (NOT officially announced)" : ""}`,
    `vacancies: ${row.cycle.vacancies?.value != null ? n(row.cycle.vacancies.value) + " official" : row.vacancyEstimate ? `not announced, est ~${n(row.vacancyEstimate.value)}${row.vacancyEstimate.max != null ? "–" + n(row.vacancyEstimate.max) : ""}` : "not announced"}`,
    `state vacancies: ${stateText(row)}`,
    `in-hand: ${money(exam.salary.inHand) || "not verified"}`,
    `eligibility: ${ELIGIBILITY[elig.status].label}`,
    `interview: ${exam.hasInterview ? "yes" : "no"}`,
    `PO overlap ~${exam.overlap?.pct}%`,
    `tabs: ${exam.tabs.map((t) => TABS[t].short).join("/")}`,
  ].join(" | ");
}

function cutoffText(c) {
  if (!c) return null;
  const v = (x) => (Array.isArray(x) ? `${x[0]}-${x[1]}` : x);
  const rows = c.rows.map((r) => `${r.label}: ${["ur", "obc", "ews", "sc", "st"].filter((k) => r[k] != null).map((k) => `${k.toUpperCase()} ${v(r[k])}`).join(", ")}`).join(" | ");
  return `2026 cut-off (${c.status.toLowerCase()}, out of ${c.outOf}): ${rows || "none published"}. ${c.note || ""}`;
}

function patternText(exam) {
  return exam.pattern
    .map((st) => {
      const secs = st.sections
        .map((s) => `${s.subject}${s.questions != null || s.marks != null ? ` ${s.questions ?? "?"}Q/${s.marks ?? "?"}M` : ""}${s.minutes != null ? `/${s.minutes}min` : ""}`)
        .join("; ");
      const tot = `total ${st.totalQuestions ?? "?"}Q, ${st.totalMarks ?? "?"} marks, ${st.totalMinutes != null ? st.totalMinutes + " min" : "time n/a"}`;
      const extra = [
        st.sectionalTiming != null && `sectional timing: ${st.sectionalTiming ? "yes" : "no (composite)"}`,
        st.negative && `negative: ${st.negative}`,
        st.sectionalCutoff && `sectional cut-off: ${st.sectionalCutoff}`,
        st.overallCutoff && `overall cut-off: ${st.overallCutoff}`,
        st.qualifyingOnly && "qualifying only (not in final merit)",
        st.note,
        cutoffText(cutoffForStage(exam.cutoffs, st.stage)),
      ].filter(Boolean).join("; ");
      return `  ${st.stage}: ${secs} — ${tot}${extra ? `; ${extra}` : ""}`;
    })
    .join("\n");
}

function syllabusText(exam, { subtopics = true } = {}) {
  return exam.syllabus
    .map((st) =>
      `  ${st.stage}:\n` +
      st.subjects
        .map((s) => `    ${s.subject}: ${s.topics.map((t) => (subtopics && t.sub ? `${t.topic} (${t.sub.join(", ")})` : t.topic)).join("; ")}`)
        .join("\n")
    )
    .join("\n");
}

function examDetail(exam, rows, opts) {
  const e = exam.eligibility;
  const s = exam.salary;
  const lines = [
    `### ${exam.fullName} (${exam.name})`,
    `Organization: ${exam.organization}. Post: ${exam.post}. Category: ${exam.category}. Stages: ${exam.stages.join(" → ")}. Official site: ${exam.officialSite?.url}`,
    `Pattern basis: ${exam.patternBasis.text} (confidence ${exam.patternBasis.confidence})`,
    "Cycles:",
    ...rows.map((r) => {
      const c = r.cycle;
      const a = c.application || {};
      return [
        `  - ${c.label} (year ${c.year}): ${STATUS[c.status].label}${UNANNOUNCED_STATUSES.has(c.status) ? " — NOT officially announced" : ""}${c.statusNote ? `. ${c.statusNote}` : ""}`,
        `    vacancies: ${vacancyText(r)}`,
        `    state vacancies: ${stateText(r)}`,
        `    applications: ${a.start || "not announced"} to ${a.end || "not announced"}${a.note ? ` (${a.note})` : ""}; exam dates: ${c.examDates?.text || "not announced"}`,
        `    notification: ${c.notificationLink?.url || "none yet"}; apply: ${c.status === "APPLICATION_OPEN" && c.applyLink ? c.applyLink.url : "not open"}`,
        c.forecast && `    forecast: ${c.forecast.level} confidence — ${c.forecast.basis}`,
        c.categoryVacancies && `    category split: Gen ${c.categoryVacancies.general}, OBC ${c.categoryVacancies.obc}, SC ${c.categoryVacancies.sc}, ST ${c.categoryVacancies.st}, EWS ${c.categoryVacancies.ews}`,
        `    ELIGIBILITY VERDICT for the candidate (authoritative, computed by the tracker — report as given): ${ELIGIBILITY[r.elig.status].label}. Reasons: ${r.elig.reasons.map((x) => x.text).join(" ")}`,
        `    priority rank in its tab(s): ${Object.entries(r.rank).map(([t, k]) => `${TABS[t].short} #${k}`).join(", ")}`,
      ].filter(Boolean).join("\n");
    }),
    exam.history?.length ? `Past cycles: ${exam.history.map((h) => `${h.year}: ${n(h.vacancies.value)} (${h.vacancies.note})`).join("; ")}` : null,
    `Eligibility rules (reference only — the verdicts above already apply them to the candidate): ${e.qualification}. Min graduation %: ${e.minPct ? `${e.minPct.general}% (reserved ${e.minPct.reserved ?? "n/a"}%)` : "none"}. Age ${e.age.min ?? "-"}–${e.age.max} (${e.age.basis}); OBC-NCL +${e.obcRelax}; ${e.otherRelax}. Experience: ${e.experience}. Final-year: ${e.finalYear || "as per notification"}. B.Tech + IT experience: ${e.btech?.note}`,
    `Salary: basic ${money(s.basic) || "not verified"}; pay scale ${s.payScale || "not verified"}; gross/month ${money(s.gross) || "not verified"}; deductions ${money(s.deductions) || "n/a"}; in-hand/month ${money(s.inHand) || "not verified"}; CTC ${money(s.ctc) || "not announced"}. Allowances: ${s.components.map((c) => `${c.label}: ${c.text}`).join(" ")}${s.note ? ` Note: ${s.note}` : ""}`,
    "Exam pattern:",
    patternText(exam),
    "Syllabus:",
    syllabusText(exam, opts),
    `Interview: ${exam.interview.exists ? `${exam.interview.marks} marks; ${exam.interview.weightage}. Prep topics: ${exam.interview.topics.map((t) => t.topic + (t.sub ? ` (${t.sub.join(", ")})` : "")).join("; ")}` : `No interview. ${exam.interview.weightage}`}`,
    `Preparation: IBPS PO overlap ~${exam.overlap.pct}% (${exam.overlap.note}). Common: ${exam.prep.common.join("; ")}. Additional: ${exam.prep.additional.join("; ") || "none"}. Time: ${exam.prep.time}. Resources: ${exam.prep.resources.join("; ")}. PYQs: ${exam.prep.pyq}. Mock: ${exam.prep.mock.note}`,
  ];
  return lines.filter(Boolean).join("\n");
}

// ── which exams is the question about? ───────────────────────────────────────
const STOP = new Set(["the", "of", "and", "for", "in", "general", "generalist", "officer", "i", "a"]);
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);

/**
 * Score each exam by how much of its short name appears in the text. Words in
 * parentheses ("(Office Assistant)", "(CSA)") count as aliases. Only the best
 * matches are kept, so "SBI PO" does not also pull in "SBI Clerk".
 */
export function detectExams(text, exams) {
  const have = new Set(words(text));
  const scored = exams.map((ex) => {
    const core = words(ex.name.replace(/\(.*?\)/g, "")).filter((w) => !STOP.has(w));
    const alias = words((ex.name.match(/\((.*?)\)/) || [])[1] || "").filter((w) => !STOP.has(w));
    const coreHit = core.filter((w) => have.has(w)).length;
    const aliasHit = alias.length > 0 && alias.every((w) => have.has(w));
    // A full alias match ("office assistant", "csa") identifies the exam on
    // its own. Ties go to the more specific name: "IBPS RRB Clerk" fully
    // matches both "IBPS Clerk" and "IBPS RRB Clerk", and means the latter.
    const fraction = core.length ? coreHit / core.length : 0;
    const score = Math.max(fraction, aliasHit ? 0.9 : 0) + coreHit * 0.01;
    return { id: ex.id, score, hit: coreHit > 0 || aliasHit };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  if (best < 0.6) return [];
  return scored
    .filter((s) => s.hit && s.score >= best - 0.005)
    .slice(0, MAX_FOCUS_EXAMS)
    .map((s) => s.id);
}

const GENERAL = /\b(exams|recruitments|jobs|which|list|all|any|every|compare)\b/i;
const REFERS_BACK = /\b(it|its|it's|this|that|these|those|same|there|them|their)\b|^\s*(and|also|what about|how about)\b/i;
export function isFollowUp(q) {
  return !GENERAL.test(q) && (REFERS_BACK.test(q) || q.trim().split(/\s+/).length <= 4);
}

/**
 * @param {object} args
 * @param {Array} args.rows       enriched rows (all tabs)
 * @param {object} args.dataset   dataset ({ profile, updated, researchNote })
 * @param {string|null} args.dob
 * @param {string} args.question
 * @param {Array<{role:string, content:string}>} args.history
 * @param {string|null} args.focusExamId  exam open in the detail view
 * @returns {{ context: string, focus: string[] }}
 */
export function buildChatContext({ rows, dataset, dob, question, history = [], focusExamId = null }) {
  const exams = [...new Map(rows.map((r) => [r.exam.id, r.exam])).values()];

  // Exams in focus: named in this question → else open in the detail view →
  // else named in the last user turns (follow-ups like "and its syllabus?").
  let focus = detectExams(question, exams);
  if (!focus.length && focusExamId) focus = [focusExamId];
  // Carry an exam over from earlier turns only for follow-ups ("and its
  // syllabus?", "what about that exam's salary?") — not for new, general
  // questions like "which exams pay over ₹1 lakh?".
  if (!focus.length && isFollowUp(question)) {
    for (const t of [...history].reverse()) {
      if (t.role !== "user") continue;
      focus = detectExams(t.content, exams);
      if (focus.length) break;
    }
  }

  const p = dataset.profile;
  const header = [
    `Data as of ${dataset.updated}. ${dataset.researchNote || ""}`,
    `Candidate profile: ${p.qualification}, graduation ≈${p.graduationPct}%, ${p.experience}, ${p.category}, lives in ${p.state}, tracks ${(p.preferredStates || [p.state]).join(" & ")}, current salary ${p.currentSalary}, target in-hand ₹${n(p.targetInHand)}+/month. ${dob ? "Age checks are already included in each eligibility verdict." : "Date of birth not given, so age is unchecked in the verdicts."}`,
    "Figure labels: official = from the cycle's notification as reported; estimated = derived, not official; historical = an earlier cycle's figure; not announced = not published.",
  ].join("\n");

  const unique = [...new Map(rows.map((r) => [r.key, r])).values()];
  const index = "## All recruitments (index)\n" + unique.map(indexLine).join("\n");

  const detailFor = (opts) =>
    focus
      .map((id) => examDetail(exams.find((e) => e.id === id), unique.filter((r) => r.exam.id === id), opts))
      .join("\n\n");

  // Token budget: a question about specific exams gets just their full
  // records; a general question gets just the index. Sending both doubled the
  // tokens per question and ran into the provider's per-minute limit.
  let context;
  if (focus.length) {
    let details = detailFor({ subtopics: true });
    if (details.length > MAX_CHARS - header.length) details = detailFor({ subtopics: false });
    context = `${header}\n\n## Full records for the exams asked about\n${details}`;
  } else {
    context = `${header}\n\n${index}`;
  }
  if (context.length > MAX_CHARS) context = context.slice(0, MAX_CHARS - 40) + "\n[index truncated]";
  return { context, focus };
}
