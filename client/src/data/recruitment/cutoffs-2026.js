// 2026 cut-offs per exam and stage, shown under each stage's pattern.
//
// Checked 3 Dec 2026. `status`:
//   OFFICIAL   — released for the 2026 cycle (as reported; confirm on your scorecard)
//   ESTIMATED  — not released yet: the spread of estimates published by exam-prep sites
//   HISTORICAL — nothing usable for 2026; the last released figure, for reference
//   NONE       — nothing to show, and the note says why
// A cell is a number, a [low, high] range, or null. Where sites disagree, the
// range covers all of them rather than picking one.
//
// Keyed by exam id, then by the START of the stage name ("Prelims", "Mains",
// "Phase I "…), so a stage called "Prelims (Phase I)" matches "Prelims".

const all = (ur, obc, ews, sc, st, label = "All India") => ({ label, ur, obc, ews, sc, st });
const src = (name, url) => ({ name, url });

export const CUTOFFS_2026 = {
  "ibps-po": {
    Prelims: {
      status: "OFFICIAL", outOf: 100, rows: [all(49.68, 49.68, 49.68, 46.93, 40.72)],
      note: "Sectional minimum — General/EWS: English 10, Quant 6.50, Reasoning 12.50; SC/ST/OBC/PwBD: 7, 4, 7.75.",
      sources: [src("Career Power", "https://www.careerpower.in/ibps-po-cut-off.html"), src("Guidely", "https://guidely.in/exams/bank-insurance/ibps-po-cut-off")],
    },
    Mains: {
      status: "OFFICIAL", outOf: 225, rows: [all(75.16, 75.16, 75.16, 62.98, 44.36)],
      note: "Released 27 Nov 2026. Final (Mains + Interview) cut-off not released yet.",
      sources: [src("Career Power", "https://www.careerpower.in/ibps-po-cut-off.html"), src("Guidely", "https://guidely.in/exams/bank-insurance/ibps-po-cut-off")],
    },
  },
  "sbi-po": {
    Prelims: {
      status: "OFFICIAL", outOf: 100, rows: [all(66.25, 66.0, 64.75, 58.75, 52.75)],
      note: "Released 1 Sep 2026. No sectional cut-off in Prelims. One site lists EWS as 45.50 — an outlier.",
      sources: [src("BookOfExams", "https://www.bookofexams.in/notes/sbi-po-cut-off-2026/"), src("AIR Gurukul", "https://www.airgurukul.com/exams/sbi-po/cut-off")],
    },
    Mains: {
      status: "ESTIMATED", outOf: 230, rows: [all([75, 88], [68, 83], [75, 86], [60, 78], [58, 74])],
      note: "Result declared mid-October; no released cut-off found. Estimates differ widely, so the range covers all of them.",
      sources: [src("KollegeApply", "https://www.kollegeapply.com/exams/sbi-po-exam-cutoff"), src("PracticeMock", "https://www.practicemock.com/blog/sbi-po-mains-cut-off/")],
    },
  },
  "rrb-po": {
    Prelims: {
      status: "ESTIMATED", outOf: 80,
      rows: [all([52, 56], null, null, null, null, "Rajasthan"), all([35, 65], [34, 65], [35, 65], [30, 58], [26, 53], "Range across states")],
      note: "Held 21–22 Nov 2026; not released. Last year's General: Rajasthan 55.25. No published 2026 estimate for Andhra Pradesh — see the Cut-offs tab for its past years.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/ibps-rrb-po-prelims-expected-cut-off-2026/"), src("Oliveboard", "https://www.oliveboard.in/ibps-rrb-po-cut-off/")],
    },
    Mains: { status: "NONE", outOf: 200, rows: [], note: "Mains not held yet, and no state-wise 2026 estimate is published. Past years are in the Cut-offs tab." },
  },
  "rbi-grade-b": {
    "Phase I ": {
      status: "OFFICIAL", outOf: 200, rows: [all(108.75, 99.0, 86.0, 88.75, 86.75)],
      note: "General sectional minimum: General Awareness 39, English 14.50, Quant 14.50, Reasoning 29.25. Reported by exam-news sites from RBI's scorecard; RBI's own page was not readable.",
      sources: [src("Mockmentor", "https://www.mockmentor.in/rbi-grade-b/cut-off"), src("IndiaJobAlerts", "https://www.indiajobalerts.com/rbi-grade-b-phase-1-result-2026/")],
    },
    "Phase II": {
      status: "OFFICIAL", outOf: 300, rows: [all(186.0, 177.5, 168.75, 175.75, 172.5)],
      note: "Released 29 Oct 2026. Final (out of 375): UR 241.25, OBC 229.75, EWS 217.50, SC 224.00, ST 226.25.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/rbi-grade-b-cut-off/"), src("Brajesh Mohan", "https://www.brajeshmohan.in/2026/10/rbi-grade-b-2026-final-cut-off-and-past.html")],
    },
  },
  "nicl-ao": {
    Prelims: {
      status: "ESTIMATED", outOf: 100, rows: [all([70, 80], [68, 74], [65, 73], [62, 69], [53, 63])],
      note: "Held 17 Nov 2026; no released cut-off found. Last cycle: UR 70.75, OBC 70.50, EWS 69.50, SC 64.75, ST 58.25.",
      sources: [src("Oliveboard", "https://www.oliveboard.in/nicl-ao-cut-off/"), src("BankersAdda", "https://www.bankersadda.com/nicl-ao-cut-off/"), src("Testbook", "https://testbook.com/nicl-ao/cut-off")],
    },
    Mains: {
      status: "HISTORICAL", outOf: 250, rows: [all(141, 141, 138, 128.25, 116.25, "2024 cycle")],
      note: "Mains is on 22 Dec 2026; no 2026 estimate is published.",
      sources: [src("Oliveboard", "https://www.oliveboard.in/nicl-ao-cut-off/")],
    },
  },
  "uiic-ao": {
    Prelims: {
      status: "OFFICIAL", outOf: 100, rows: [all(71.25, 66.25, 64.5, 62.0, 54.5)],
      note: "Generalist. Released 13 Nov 2026. At least 5 marks needed in each section.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/uiic-ao-cut-off/")],
    },
    Mains: { status: "NONE", outOf: 250, rows: [], note: "Mains was scheduled for 30 Nov 2026; no figure or estimate is published." },
  },
  "sbi-clerk": {
    Prelims: {
      status: "OFFICIAL", outOf: 100,
      rows: [all(85.5, 85.5, 85.5, 78.75, 67.25, "Rajasthan"), all([17.25, 92.5], null, null, null, null, "Lowest–highest state (General)")],
      note: "Released 18 Nov 2026. No Andhra Pradesh figure appears in the published state list.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/sbi-clerk-prelims-cut-off-2026/")],
    },
    Mains: {
      status: "ESTIMATED", outOf: 200,
      rows: [all([83, 94], null, null, null, null, "Rajasthan"), all([89, 100], null, null, null, null, "Andhra Pradesh"), all([74, 103], null, null, null, null, "Range across states")],
      note: "General only — no category-wise estimate is published.",
      sources: [src("Mahendras", "https://www.mahendras.org/blogs/sbi-clerk-2026-expected-cut-off")],
    },
  },
  "ibps-clerk": {
    Prelims: {
      status: "ESTIMATED", outOf: 100,
      rows: [all([72, 84], null, null, null, null, "Rajasthan"), all([64, 75], null, null, null, null, "Andhra Pradesh"), all([40, 88], null, null, null, null, "Range across states")],
      note: "Held 10–11 Oct 2026; no released cut-off found. General only.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/ibps-clerk-prelims-expected-cut-off-2026/"), src("Testbook", "https://testbook.com/news/ibps-clerk-expected-cut-off-2026/"), src("Oliveboard", "https://www.oliveboard.in/ibps-clerk-cut-off/"), src("PracticeMock", "https://www.practicemock.com/blog/ibps-clerk-expected-cut-off-2026/")],
    },
    Mains: { status: "NONE", outOf: 200, rows: [], note: "Mains is on 27 Dec 2026. Published estimates use different scales (some out of 100, some out of 200) and contradict each other, so none is shown." },
  },
  "rrb-oa": {
    Prelims: {
      status: "HISTORICAL", outOf: 80, rows: [all(64.25, null, null, null, null, "Rajasthan (2025)"), all(69.25, null, null, null, null, "Andhra Pradesh (2025)")],
      note: "2026 Prelims is on 6, 12 and 13 Dec, so there is no estimate based on the paper yet.",
      sources: [src("Prepp", "https://prepp.in/ibps-rrb-clerk-exam/cutoff"), src("Mockmentor", "https://www.mockmentor.in/rrb-clerk/cut-off")],
    },
    Mains: {
      status: "HISTORICAL", outOf: 100, rows: [all(53.44, 49.13, 59.69, 57.88, 61.07, "Andhra Pradesh (2025)")],
      note: "On a 100-mark normalised scale, though the paper is 200 marks. No Rajasthan figure found.",
      sources: [src("EduTap", "https://edutap.in/rrb-clerk/cut-off/")],
    },
  },
  "rbi-assistant": {
    Prelims: {
      status: "OFFICIAL", outOf: 100,
      rows: [all(96.0, 94.75, 93.75, 90.75, 89.0, "Jaipur"), all(96.25, 95.0, 93.5, 93.0, null, "Hyderabad"), all([90.25, 96.75], null, null, null, null, "Lowest–highest office (General)")],
      note: "General/EWS sectional minimum: English 12, Numerical 14, Reasoning 14.",
      sources: [src("Career Power", "https://www.careerpower.in/rbi-assistant-cut-off.html"), src("KollegeApply", "https://www.kollegeapply.com/exams/rbi-assistant")],
    },
    Mains: {
      status: "ESTIMATED", outOf: 200, rows: [all([109, 129], null, null, null, null)],
      note: "Result declared 24 Sep 2026; no released office-wise cut-off found. General only.",
      sources: [src("BankersAdda", "https://www.bankersadda.com/rbi-assistant-mains-expected-cut-off-2026/")],
    },
  },
  "nicl-assistant": {
    Prelims: {
      status: "ESTIMATED", outOf: 100, rows: [all([81, 85], null, null, null, null, "Rajasthan"), all([78, 86], null, null, null, null, "Andhra Pradesh")],
      note: "Result is out, but no released cut-off was found. General only. Last cycle: Rajasthan 82.50, Andhra Pradesh 82.00.",
      sources: [src("Testbook", "https://testbook.com/news/nicl-assistant-expected-cut-off-2026/"), src("Career Power", "https://www.careerpower.in/blog/nicl-assistant-cut-off")],
    },
    Mains: { status: "NONE", outOf: 200, rows: [], note: "No figure or estimate is published for the 2026 Mains." },
  },
};

/** The cut-off entry for one stage of an exam, or null. */
export function cutoffForStage(cutoffs, stageName) {
  if (!cutoffs) return null;
  const s = `${stageName} `;
  const key = Object.keys(cutoffs).sort((a, b) => b.length - a.length).find((k) => s.startsWith(k));
  return key ? cutoffs[key] : null;
}
