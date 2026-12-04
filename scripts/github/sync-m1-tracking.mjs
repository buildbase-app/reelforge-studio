#!/usr/bin/env node
// Sync the Milestone 1 tracking issue (#530) with the state of the issues it lists.
// Needs the GitHub CLI signed in (`gh auth login`); uses the REST API only.
//
//   node scripts/github/sync-m1-tracking.mjs            # dry run: print what would change
//   node scripts/github/sync-m1-tracking.mjs --write    # update the issue body
//   node scripts/github/sync-m1-tracking.mjs --body-in body.md --issues-in issues.json --body-out new.md
//                                                       # offline: no GitHub calls (tests, review)
//
// What it does, and nothing else:
// - ticks an item when its issue is closed and unticks it when it is open again
//   (closed as not planned is ticked and marked "not planned");
// - rewrites each item's status (buildable, blocked on owner, manual) and area from its labels;
// - adds milestone issues the list does not have yet, under the section for their `plan:` label
//   (or "Added since the list was built" when they have none);
// - recomputes the "(X of Y done)" counts and the Progress line.
// Text around the list (how to pick up an issue, the footer) is left as it is.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const REPO = process.env.M1_REPO || "buildbase-app/reelforge-studio";
const TRACKING = Number(process.env.M1_TRACKING_ISSUE || 530);

// Section heading (text before " (") for each plan label. Items without one go to UNSORTED.
const SECTION_FOR_PLAN = {
  "plan:security": "Security",
  "plan:pricing": "Pricing and checkout",
  "plan:sign-in": "Sign-in",
  "plan:content": "Content, layout and docs",
  "plan:licensing": "Licensing",
};
const UNSORTED = "Added since the list was built";

const ITEM = /^- \[( |x)\] #(\d+)(?: · .*)?$/;
const HEADING = /^### (.+?)(?: \((\d+) of (\d+) done\))?$/;

function gh(path) {
  const out = execFileSync("gh", ["api", path], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function fetchIssues(milestone) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = gh(
      `repos/${REPO}/issues?milestone=${milestone}&state=all&per_page=100&page=${page}`,
    );
    all.push(...batch.filter((i) => !i.pull_request));
    if (batch.length < 100) return all;
  }
}

/** @param {{labels: Array<{name: string}|string>}} issue */
const labelsOf = (issue) =>
  issue.labels.map((l) => (typeof l === "string" ? l : l.name));

export function statusOf(labels) {
  if (labels.includes("blocked-on-owner")) return "blocked on owner";
  if (labels.includes("buildable")) return "buildable";
  if (labels.includes("manual")) return "manual";
  return "not triaged";
}

export function areaOf(labels) {
  const parts = [];
  if (labels.includes("area:studio")) parts.push("studio");
  if (labels.includes("area:store")) parts.push("site");
  if (labels.includes("area:ops")) parts.push("ops");
  if (!parts.length && labels.includes("plan:owner")) parts.push("owner");
  return parts.join("/") || "unassigned";
}

export function itemLine(issue) {
  const labels = labelsOf(issue);
  const done = issue.state === "closed";
  const notPlanned =
    done && issue.state_reason === "not_planned" ? " · not planned" : "";
  return `- [${done ? "x" : " "}] #${issue.number} · ${statusOf(labels)} · ${areaOf(labels)}${notPlanned}`;
}

/**
 * @param {string} body current tracking issue body
 * @param {Array<object>} issues every issue in the milestone (REST shape: number, state, state_reason, labels)
 * @returns {{ body: string, changes: string[] }}
 */
export function syncBody(body, issues) {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const changes = [];
  const listed = new Set();
  for (const line of lines) {
    const m = ITEM.exec(line);
    if (m) listed.add(Number(m[2]));
  }
  // Numbers the body already mentions outside the list (e.g. the footer) stay out of it.
  const mentioned = new Set(
    lines
      .filter((l) => !ITEM.test(l))
      .flatMap((l) => [...l.matchAll(/#(\d+)\b/g)].map((m) => Number(m[1]))),
  );

  // 1. Refresh listed items.
  for (let i = 0; i < lines.length; i++) {
    const m = ITEM.exec(lines[i]);
    if (!m) continue;
    const issue = byNumber.get(Number(m[2]));
    if (!issue) continue; // moved out of the milestone: leave the line as it is
    const next = itemLine(issue);
    if (next !== lines[i]) {
      changes.push(`#${m[2]}: "${lines[i].slice(2)}" -> "${next.slice(2)}"`);
      lines[i] = next;
    }
  }

  // 2. Add milestone issues the list does not have.
  const missing = issues
    .filter(
      (i) =>
        i.number !== TRACKING &&
        !listed.has(i.number) &&
        !mentioned.has(i.number),
    )
    .sort((a, b) => a.number - b.number);
  for (const issue of missing) {
    const plan = labelsOf(issue).find((l) => SECTION_FOR_PLAN[l]);
    const section = plan ? SECTION_FOR_PLAN[plan] : UNSORTED;
    let h = lines.findIndex((l) => HEADING.exec(l)?.[1] === section);
    if (h === -1) {
      // New section goes before the closing "---" footer (or at the end).
      let at = lines.lastIndexOf("---");
      if (at === -1) at = lines.length;
      lines.splice(
        at,
        0,
        `### ${section}`,
        "Milestone issues filed after the list was built. Sort them into an area when you pick one up.",
        "",
      );
      h = at;
    }
    // Insert after the last item of that section.
    let end = h + 1;
    let lastItem = -1;
    while (
      end < lines.length &&
      !lines[end].startsWith("## ") &&
      !lines[end].startsWith("### ") &&
      lines[end] !== "---"
    ) {
      if (ITEM.test(lines[end])) lastItem = end;
      end++;
    }
    let at = lastItem === -1 ? h + 1 : lastItem + 1;
    if (lastItem === -1) {
      while (at < end && lines[at] !== "") at++; // after the section's intro paragraph
    }
    lines.splice(at, 0, itemLine(issue));
    changes.push(`#${issue.number}: added under "${section}"`);
  }

  // 3. Section counts.
  for (let i = 0; i < lines.length; i++) {
    const m = HEADING.exec(lines[i]);
    if (!m) continue;
    let done = 0;
    let total = 0;
    for (
      let j = i + 1;
      j < lines.length &&
      !lines[j].startsWith("### ") &&
      !lines[j].startsWith("## ") &&
      lines[j] !== "---";
      j++
    ) {
      const it = ITEM.exec(lines[j]);
      if (!it) continue;
      total++;
      if (it[1] === "x") done++;
    }
    if (!total) continue;
    const next = `### ${m[1]} (${done} of ${total} done)`;
    if (next !== lines[i]) {
      changes.push(`heading: "${lines[i].slice(4)}" -> "${next.slice(4)}"`);
      lines[i] = next;
    }
  }

  // 4. Progress line.
  let done = 0;
  let total = 0;
  let buildable = 0;
  for (const line of lines) {
    const it = ITEM.exec(line);
    if (!it) continue;
    total++;
    if (it[1] === "x") done++;
    else if (/ · buildable · /.test(line)) buildable++;
  }
  const progress = lines.findIndex((l) => l.startsWith("**Progress:**"));
  if (progress !== -1) {
    const next = `**Progress:** ${done} of ${total} done. ${total - done} left. ${buildable} items are buildable now; the rest wait on the owner (a login, a signature, money or a decision).`;
    if (next !== lines[progress]) {
      changes.push(`progress: ${next.replace("**Progress:** ", "")}`);
      lines[progress] = next;
    }
  }
  return { body: lines.join("\n"), changes };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  const bodyIn = arg("--body-in");
  const issuesIn = arg("--issues-in");
  let body;
  let issues;
  if (bodyIn && issuesIn) {
    body = readFileSync(bodyIn, "utf8");
    issues = JSON.parse(readFileSync(issuesIn, "utf8"));
  } else {
    const tracking = gh(`repos/${REPO}/issues/${TRACKING}`);
    if (!tracking.milestone) throw new Error(`#${TRACKING} has no milestone`);
    body = tracking.body;
    issues = fetchIssues(tracking.milestone.number);
  }
  const result = syncBody(body, issues);
  for (const c of result.changes) console.log(c);
  console.log(`${result.changes.length} change(s).`);
  const out = arg("--body-out");
  if (out) writeFileSync(out, result.body);
  if (process.argv.includes("--write") && result.changes.length) {
    execFileSync(
      "gh",
      [
        "api",
        "-X",
        "PATCH",
        `repos/${REPO}/issues/${TRACKING}`,
        "--silent",
        "-F",
        "body=@-",
      ],
      {
        input: result.body,
      },
    );
    console.log(`Updated #${TRACKING}.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
