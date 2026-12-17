# v0.10.0 · Changelog

Prepared 17 December 2026. Pending review.

## Added

- Added Dataset Snapshots (Advanced) with four analysis filters, destination preview, collapsible controls and scoped exports. The published library supports project, slot, process step and device searches.
- Connected Electrical Analysis to the shared snapshot workflow. Added custom device names and checks for missing publication fields.
- Added schema 5 device packages using `measurement-rows-v1`. Read the JSON parts in the order specified by `metadata.files`. Insertion parts store shared fields once per block of up to 5,000 rows.

## Fixed

- Restored saved wafer layouts across dataset loads and comparisons. Legacy MPW47_DT runs default to MPW47_DT_Wafer_v1. Other runs default to StandardWaferMPW_v1.
- Applied wafer coordinates consistently and included insertion-only CSV loss values in device metrics.
- Added a public catalogue fallback for anonymous GitHub API failures.

## Compatibility

The existing catalogue still resolves previous storage paths. This release does not migrate measurements or change database revisions. Older clients may not understand the new device packages. Deploy the reader before publishing new packages.

Implementation spans the snapshot, comparison and electrical panels, app routing, GitHub library, wafer templates, parsers and analysis helpers. Regression coverage lives in `scripts/test-library-analytics.mjs`.

[Previous changelog](../v0.9.0/CHANGELOG.md) · [Release checklist](RELEASE_CHECKLIST.md)
