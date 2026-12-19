# Motion Verification

Motion verification is opt-in per check and requires a target CSS selector. Whole-page motion is deliberately unsupported, preventing clocks, blinking controls, labels, and unrelated page activity from producing false passes. The runner captures the target element and compares decoded PNG pixels rather than file metadata.

## Observation policy

- Round 1 observes for 30 seconds by default and retains five screenshots at irregular, seeded times.
- Lightweight target-only samples are compared every two seconds by default; temporary samples are discarded.
- If no motion is found, Round 2 observes for another 30 seconds with a different seed and schedule.
- A configured `expectedUpdateMs` can trigger a second round when static intervals exceed the expected cadence, even if some movement occurred.
- Reports retain seeds, schedules, timestamps, thresholds, changed-pixel ratios, visibility state, timer delays, and screenshots.
- Shorter durations are supported for controlled tests; production defaults remain 30 seconds per round.

If evidence conflicts, an optional bounded Playwright video diagnostic can be recorded in a separate context. It captures actual browser output, not a slideshow. It is a replay of the target URL, so an intermittent fault may not recur. Ordinary HTTP, status, value, interaction, and static checks never trigger video. Set `video: false` to disable escalation.

## Result semantics

- **PASS:** meaningful pixel change is detected within the configured expected cadence.
- **FAIL:** two healthy independent rounds show no meaningful target movement.
- **INCONCLUSIVE:** target observation fails, browser visibility/timing is unreliable, or evidence remains ambiguous after permitted diagnostics.

## Example

```json
{
  "name": "Satellite animation advances",
  "type": "motion",
  "selector": "#satellite-animation",
  "expected": "continuous",
  "expectedUpdateMs": 5000,
  "durationMs": 30000,
  "retainedScreenshots": 5,
  "sampleIntervalMs": 2000,
  "pixelThreshold": 24,
  "changedRatioThreshold": 0.002,
  "video": true,
  "videoDurationMs": 30000
}
```

For GaugeIQ, satellite imagery and radar animation/dots should have separate target selectors. Feed freshness remains a separate timestamp/API check; movement alone does not prove new source data.
