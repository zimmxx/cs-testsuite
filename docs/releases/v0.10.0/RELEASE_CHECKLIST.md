# v0.10.0 · Release checklist

## Local verification

- [x] Run the regression suite and Vite production build.
- [x] Check MPW47_DT and standard wafer positions and switch between datasets.
- [x] Search for MPW47_DT and open the published metadata editor.
- [x] Load an existing MPW49 insertion dataset. Save and reload synthetic heater and electrical datasets.
- [x] Export a selected electrical snapshot as a portable package.
- [x] Verify device package routing, publication and restoration against mocked GitHub responses.

## Before release

- [ ] Review the PR and confirm that the measurement catalogue and data folders are unchanged.
- [ ] Verify authenticated publication and reload on a test branch using non-sensitive fixtures.
- [ ] Merge, deploy and check the Help links and catalogue from the deployed application.
