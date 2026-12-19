# Motion Verification

## Purpose

A screenshot proves what a page looked like at one instant. It does not prove that an animated or live region is advancing. Motion verification checks that a configured region changes over time, while keeping evidence storage and processing reasonable.

## Recommended default

- **Observation window:** 30 seconds.
- **Retained evidence:** five screenshots, including the beginning and end of the observation.
- **Capture schedule:** three interior capture times are selected irregularly within the observation window. Do not use a fixed cadence across runs.
- **Intermediate analysis:** perform lightweight visual comparisons between retained captures. Intermediate samples are temporary and discarded after analysis; they are not stored as evidence images.
- **Video:** disabled by default. Allow opt-in video or failure-only diagnostic recording.

The observation duration, retained capture count, sampling strategy, and comparison thresholds must be configurable per test. Thirty seconds is a sensible default, not a universal requirement.

## Why irregular sampling

Fixed intervals can repeatedly coincide with similar phases of a looping animation. Irregular capture times reduce that risk and make repeated runs less likely to observe the same phases. Randomisation does not mathematically guarantee detection, so the report must describe the evidence actually collected and avoid claiming certainty.

Use a recorded random seed or record the chosen timestamps in the report so a run is reproducible and auditable.

## What to compare

- Compare consecutive retained captures and the overall observation, not only the first and last images.
- Restrict comparisons to the configured target element or screen region.
- Ignore or mask known dynamic-but-irrelevant areas such as clocks, cursors, blinking indicators, and rotating controls.
- Where possible, compare the target's rendered visual content rather than the entire page.
- Use a lightweight downscaled or region-limited representation for temporary comparisons; preserve full-resolution retained screenshots as the inspectable evidence.
- Distinguish actual visual movement from page repaint noise, antialiasing, and tiny incidental changes using configurable thresholds.

## Result semantics

- **PASS:** meaningful changes were detected across the required portions of the observation window, consistent with the configured motion expectation.
- **FAIL:** the target was available for assessment but remained static, or movement stopped in a way that violates the configured expectation.
- **INCONCLUSIVE:** the target did not load, was obscured, could not be isolated reliably, or the captured evidence was insufficient to judge.

A motion test must not infer that a remote data feed is broken merely because its source has not published a new frame. Profiles should describe the expected behaviour: for example, a locally cycling animation may advance frequently, while an observed satellite layer may update only when new source frames arrive. The test should verify the behaviour actually expected of the interface, not assume every data layer changes continuously.

## Reporting

Each motion result should include:

- Target selector or region description.
- Observation duration and browser/viewport details.
- Actual retained screenshot timestamps and selected random seed.
- Comparison outcomes for each interval.
- Thresholds and masks applied.
- Any console, page, or network errors observed during the same window.
- Final PASS, FAIL, or INCONCLUSIVE result with a concise reason.

The report must never say an animation is healthy based solely on unrelated page changes.

## Resource policy

Store only the configured retained screenshots by default. Discard temporary comparison samples after analysis. Do not encode or retain video unless explicitly requested or enabled by a diagnostic policy. This keeps routine runs compact while allowing longer observation windows when accuracy matters more than shaving a few seconds off the test.
