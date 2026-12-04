import { test } from "node:test";
import assert from "node:assert/strict";
import { syncBody } from "./sync-m1-tracking.mjs";

const body = [
  "**Progress:** 0 of 3 done. 3 left. 2 items are buildable now; the rest wait on the owner (a login, a signature, money or a decision).",
  "",
  "### Security (0 of 2 done)",
  "- [ ] #1 · buildable · site",
  "- [ ] #2 · blocked on owner · ops",
  "",
  "### Licensing (0 of 1 done)",
  "- [ ] #3 · buildable · studio",
  "",
  "### Gallery bar (0 of 0 done)",
  "Also in this milestone: #9.",
  "",
  "---",
  "_footer_",
].join("\n");

const issue = (number, state, labels, state_reason = null) => ({
  number,
  state,
  state_reason,
  labels,
});

const issues = [
  issue(1, "closed", ["buildable", "area:store", "plan:security"], "completed"),
  issue(
    2,
    "closed",
    ["blocked-on-owner", "area:ops", "plan:security"],
    "not_planned",
  ),
  issue(3, "open", ["buildable", "area:studio", "plan:licensing"]),
  issue(4, "open", ["buildable", "area:store", "plan:security"]), // new, has a plan section
  issue(5, "open", ["blocked-on-owner", "area:ops"]), // new, no plan label
  issue(9, "closed", [], "completed"), // mentioned in the footer text: stays out of the list
  issue(530, "open", []), // the tracking issue itself
];

test("ticks closed items, adds new ones and recounts", () => {
  const { body: out, changes } = syncBody(body, issues);
  const lines = out.split("\n");
  assert.ok(lines.includes("- [x] #1 · buildable · site"));
  assert.ok(lines.includes("- [x] #2 · blocked on owner · ops · not planned"));
  assert.ok(lines.includes("- [ ] #3 · buildable · studio"));
  // #4 lands after the last Security item, before Licensing.
  assert.ok(
    lines.indexOf("- [ ] #4 · buildable · site") ===
      lines.indexOf("- [x] #2 · blocked on owner · ops · not planned") + 1,
  );
  assert.ok(lines.includes("### Security (2 of 3 done)"));
  // #5 goes to a new section before the footer.
  const unsorted = lines.indexOf(
    "### Added since the list was built (0 of 1 done)",
  );
  assert.ok(unsorted > 0 && unsorted < lines.indexOf("---"));
  assert.ok(lines.includes("- [ ] #5 · blocked on owner · ops"));
  assert.ok(!out.includes("#9 ·"));
  assert.ok(!out.includes("#530 ·"));
  assert.ok(
    out.startsWith(
      "**Progress:** 2 of 5 done. 3 left. 2 items are buildable now;",
    ),
  );
  assert.ok(out.endsWith("---\n_footer_"));
  assert.ok(changes.length > 0);
});

test("a second run changes nothing", () => {
  const once = syncBody(body, issues).body;
  const twice = syncBody(once, issues);
  assert.equal(twice.body, once);
  assert.deepEqual(twice.changes, []);
});

test("reopened issues are unticked", () => {
  const ticked = body.replace("- [ ] #3", "- [x] #3");
  const { body: out } = syncBody(ticked, issues);
  assert.ok(out.includes("- [ ] #3 · buildable · studio"));
});
