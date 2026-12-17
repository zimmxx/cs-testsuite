# v0.10.1 · Release verification

- [x] Run all 78 regression tests and the Vite production build.
- [x] Compare the previous and new parser and fit results for all 760,040 rows of MPW48 Slot5 Step31 RIB, including a run with waveguide exclusions. Verify additional overlapping-window cases.
- [x] Load MPW47_DT Slot5 locally and confirm that all 217 files and 2,821,217 rows are available.
- [x] Verify live file progress, the calculation stage and successful completion on a 40-file dataset.
- [x] Confirm that GitHub Pages returns HTTP 304 when revalidating an unchanged asset.
- [ ] After deployment, time cold and repeat loads on GitHub Pages using the same datasets. Local timings and previous live timings came from different environments.
