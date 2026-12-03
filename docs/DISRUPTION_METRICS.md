# Incident metrics

Open **Simulator → Metrics → Incidents**. The section has two independent sources:
completed paired-run comparisons from audited Parquet analysis, and Prometheus
message counters from the currently observed engine processes. Historical results
remain readable and exportable when live metrics are unavailable.

## Publishing completed comparisons

The read-only `GET /api/disruption-reports` catalogue reads JSON files from
`HTC_DISRUPTION_REPORTS_DIR`. By default this is a `disruption-reports` directory
beside the configured replay Parquet directory. On Beluga the shared output mount
resolves this to `/engine-output/reports/disruption-reports`. Publish a validated
record there atomically through a writer of the output volume; the UI needs only
read access. Refresh comparisons to discover it without restarting the UI.

`GET /api/disruption-reports?id=<filename-without-json-extension>` returns the
validated, normalized comparison. IDs contain letters, numbers, underscores and
hyphens. Each file is limited to 2 MiB. The catalogue considers at most 200 valid
JSON filenames in alphabetical order, then sorts valid reports by audit date.
Malformed records are skipped and counted; path traversal and symlinks outside
the catalogue are rejected. Missing catalogues yield an empty state.

A user can also import a JSON record locally. Importing changes only that browser
view and does not upload or persist the record. The same schema and size limits
apply to server and browser imports. The accepted format is the audited platform
pilot record, or its normalized API representation; see
`apps/web/tests/fixtures/disruption-comparison.json`. Validation requires completed
runs, matching controls and engine versions, distinct execution IDs, finite
measurements, consistent decision and population counts, and explicit missing
statistics for empty cohorts. This checks record consistency; publishing still
requires auditing the underlying runs.

The initial record comes from the Toulouse Car/Walk subset of the 1% scenario,
seed 42, with identical baseline/incident demand, full network and 86,400-tick
horizon. New simulation runs do not automatically produce paired comparisons:
finish and reconcile both runs with the platform analysis scripts before
publishing another record.

## Interpretation and exports

Historical panels show execution completion, before-entry decisions and reasons,
matched-trip effects, configured incidents, and scope/quality. Time deltas convert
ticks using the record's seconds-per-tick value. Mean effects apply to audited
matched trips; missing trips and people with inconsistent schedule totals remain
separate. Elapsed time uses the original trip start and distance includes
interruption segments, as recorded by the paired-run analyzer.

Live panels use `htc_messages_sent_total` for `LinkEntryOffer`,
`DisruptionEntryDenied`, `VehicleEntryDecisionRequest` and
`VehicleEntryDecisionReply`. These count protocol messages since process start;
they are not traveler outcome counts. Absent series display as unavailable.
Collection warnings remain visible and exportable.

Individual CSV, JSON, LaTeX, PNG, SVG and PDF panel exports, section PDF, complete
PDF, and report ZIP use the existing metrics export system. Complete reports load
the catalogue before collecting sections and freeze the selected comparison
while exporting. Historical panels carry both execution IDs and the complete
recorded-run scope independently of the live metrics time window. Scope panels
retain exclusions, sampling/storage quality, measurement method, and unavailable
measures. Records from HTC 3.16.1 may include `summary.disruptionOutcomes` v1:
completed and horizon-censored wait interval counts/seconds, canceled activities
(ReturnToOrigin), and skipped activities (SkipActivity). These come from actual
intervals and executed plan edits. Horizon waiting is elapsed waiting through the
cut, not a prediction of its total eventual duration. Older records remain
**not instrumented**, rather than showing measured zeros. The live outcome panel
reads `htc_disruption_wait_seconds_{sum,count}` and
`htc_disruption_removed_activities_total`, separately from protocol message counts.
A single synthetic paired pilot does not establish a general population effect.

Validation: `npm run test:disruptions`, `npm run test:i18n`,
`npm run test:reports`, and `npm run build` in `apps/web`.
