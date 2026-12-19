# Motion Verification

## Purpose

A screenshot proves what a page looked like at one instant. It does not prove that an animated or live region is advancing. Motion verification checks a specifically configured target region over time, with stronger confirmation before declaring a freeze and targeted video diagnostics only when video can help resolve uncertainty.

## Applicability and explicit target

Motion/video diagnostics are opt-in per check. A profile must declare:
- that the check is a motion check;
- the target element selector or explicit screen region to observe;
- the expected behaviour and approximate update cadence;
- optional masks for unrelated dynamic content.

A generic page, API, status, text, value, or interaction failure must never trigger motion video. No configured motion target means no motion video. For example, a broken online indicator is investigated through DOM, network, and API evidence; a suspected frozen satellite animation is investigated visually within its map imagery region.

## Standard two-round observation

Defaults are deliberately accuracy-oriented, not minimum-duration:
- **Round 1:** 30 seconds, five retained screenshots.
- **Round 2:** if Round 1 suggests a freeze, observe for another 30 seconds and retain five more screenshots.
- Each round uses a newly generated irregular schedule. The start and end are included; interior capture times vary between runs and between rounds.
- Record the actual timestamps and random seed/schedule so the observation can be reproduced.
- Perform lightweight comparisons between captures. Any temporary/downscaled comparison data is discarded after analysis.
- Keep all ten retained screenshots when both rounds are needed.

Two rounds provide 60 seconds of evidence and reduce the chance that one unlucky sampling schedule repeatedly lands on the same phase of a looping animation. They do not mathematically prove that every possible animation is broken; expected cadence and browser health must also be considered.

## Decision and video escalation

1. If Round 1 shows expected movement, report PASS. Do not run Round 2 or record video.
2. If Round 1 suggests no movement, run Round 2 with a different irregular schedule.
3. If both rounds show no meaningful movement, the target was continuously observable, and browser timing/visibility were healthy, report FAIL (suspected/confirmed static target according to the configured expectation). **Do not record video merely to reconfirm clear evidence.**
4. If the two rounds conflict, movement is intermittent, the target is difficult to isolate, browser scheduling was disrupted, or evidence otherwise remains ambiguous, escalate to targeted video diagnostics.
5. Video is also available when explicitly requested by the user/profile, even if the snapshots appear conclusive.

Video escalation is allowed only for a motion check with a declared target region. Record the actual browser output, not a slideshow assembled from screenshots. Capture only the relevant browser/page context and preserve the original screenshots, both schedules, comparison results, and reason for escalation. Video should be bounded by a configurable duration (30 seconds initially) and retained only when the diagnostic policy says it is useful. If recording cannot resolve the issue, report INCONCLUSIVE rather than guessing.

## What to compare

- Compare consecutive retained captures and each round, not only the first and last images.
- Restrict analysis to the configured target element or screen region.
- Mask unrelated dynamic content such as clocks, cursors, blinking indicators, controls, and map labels where appropriate.
- Prefer rendered visual content within the target over whole-page comparisons.
- Use region-limited/downscaled representations for lightweight comparisons; retain full-resolution screenshots as evidence.
- Apply configurable thresholds to avoid treating repaint noise, antialiasing, or tiny incidental changes as meaningful motion.
- Detect intermittent freezes and distinguish a repeated source frame from a browser that stopped rendering when available evidence permits.

## Expected behaviour and data freshness

Animation health and source-data freshness are separate checks. A weather animation may cycle through already-loaded frames while the upstream satellite feed is stale; conversely, a source may publish a new frame while the display fails to advance. Profiles should declare which behaviour is being tested.

Do not assume every layer changes continuously. A radar sweep, animated precipitation markers, satellite frame player, and source-data timestamp have different expected cadences. A slow or unchanged upstream feed must not be misclassified as a broken local animation.

## Result semantics

- **PASS:** meaningful target movement satisfies the configured expectation.
- **FAIL:** the target was assessable but remained static or violated the configured movement expectation across the confirmation observations.
- **INCONCLUSIVE:** the target did not load, was obscured, could not be isolated, browser timing/visibility was unreliable, or the evidence remained ambiguous after permitted diagnostics.

Unrelated page changes must never produce a motion PASS.

## Reporting

Each result should include:
- target selector/region and expected behaviour/cadence;
- observation duration, browser and viewport details;
- actual capture timestamps and schedules for each round;
- comparison outcomes per interval and thresholds/masks applied;
- browser visibility and timing diagnostics;
- console, page, and network errors observed during the observation;
- whether video escalation occurred and the exact reason;
- final PASS, FAIL, or INCONCLUSIVE result with a concise evidence-based explanation.

## Resource policy

Store the configured retained screenshots. Discard temporary comparison samples. Do not encode or retain video during normal successful runs or when two healthy observation rounds clearly establish a static target. Record video only for explicitly requested diagnostics or ambiguous motion results where the configured target makes video relevant. Non-motion failures never trigger video.
