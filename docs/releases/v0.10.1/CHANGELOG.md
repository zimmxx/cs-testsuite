# v0.10.1 · Changelog

- Load up to eight measurement files concurrently while fetching metadata and route configuration.
- Revalidate cached public files on repeat loads. Authenticated GitHub reads retain their existing cache policy.
- Reduce work in trace parsing and propagation spectrum fitting. Each measurement contributes to its matching wavelength windows in the original order.
- Show the file count and live percentage, followed by the calculation stage or a visible error if the dataset fails to load.

The measurement format, wafer layout selection and fit criteria are unchanged.

[Previous changelog](../v0.10.0/CHANGELOG.md) · [Verification](RELEASE_CHECKLIST.md)
