# v0.10.0 · Advanced dataset snapshots

Choose **Library → Dataset Snapshots (Advanced)** and select the analysis. Changing the selection filters the library and leaves loaded measurements intact. For electrical sweeps, choose **Use latest electrical data** to bring the current fits and notes into the preview.

| Analysis | New folder under `public/sample-data/` | Saved measurements |
| --- | --- | --- |
| Propagation loss | `wst/` | Existing traces, route configuration and fit review |
| Insertion loss | `wst-insertion/` | Spectrum rows, mappings and launch power |
| Heater efficiency | `wst-heater/` | Parsed sweeps, results and tracking settings |
| Electrical I–V | `wst-electrical/` | Original source text, fit settings, views and notes |

1. Check the wafer layout, project, slot, process step, date and device in **Current Publish Preview**.
2. Choose **Save Dataset Snapshot** to save locally. Use **Apply to Loaded Snapshot** to update an existing local copy.
3. Check the repository and branch in **GitHub settings**. Choose **Save to GitHub** on the intended row.
4. Refresh the GitHub library, search for the project and reload it to verify the saved analysis.

Keep original heater workbooks separately. Review electrical source text and notes before publishing. Package exports are unencrypted. Bulk exports follow the selected analysis, while imports retain all included types. Use the original Dataset Snapshots page for cross-analysis exports.

[User guide](../../USER_GUIDE.md) · [Changelog](CHANGELOG.md)
