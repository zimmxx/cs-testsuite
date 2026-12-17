import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
after(() => server.close());
const { normalizeDatasetAnalyticsReview, normalizeDatasetAnalyticsSummary } = await server.ssrLoadModule('/src/lib/githubLibrary.js');
const { computePropagationLoss, createPropagationAnalyzer, computeInsertionLoss, computeHeaterEfficiency } = await server.ssrLoadModule('/src/lib/analysis.js');
const { readNamedTextRows, buildNormalizedRows } = await server.ssrLoadModule('/src/lib/parsers.js');
const reviewHelpers = await server.ssrLoadModule('/src/lib/datasetReview.js');
const libraryHelpers = await server.ssrLoadModule('/src/lib/githubLibrary.js');
const packageHelpers = await server.ssrLoadModule('/src/lib/wstProjectPackage.js');

test('measurement catalogue reads the configured GitHub branch and can fall back to v1', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let hasV2 = true;
  const respond = (data) => Response.json({ content: Buffer.from(JSON.stringify(data)).toString('base64') });
  globalThis.fetch = async (url, options) => {
    const request = new URL(url);
    requests.push({ url: request, cache: options.cache });
    if (request.pathname.endsWith('library-analytics.json')) return new Response(null, { status: 503 });
    if (request.pathname.endsWith('library-index-v2.json')) {
      return hasV2 ? respond([{ id: 'new-from-github' }]) : new Response(null, { status: 404 });
    }
    return respond([{ id: 'legacy-dataset' }]);
  };

  try {
    const config = { owner: 'owner', repo: 'repository', branch: 'measurements/new' };
    assert.deepEqual(await libraryHelpers.readGithubMeasurementCatalogue(config), {
      catalog: [{ id: 'new-from-github' }], schemaVersion: 2, analyticsIndex: []
    });
    hasV2 = false;
    assert.deepEqual(await libraryHelpers.readGithubMeasurementCatalogue(config), {
      catalog: [{ id: 'legacy-dataset' }], schemaVersion: 1, analyticsIndex: []
    });
    assert.ok(requests.every(({ url, cache }) => url.pathname.startsWith('/repos/owner/repository/contents/')
      && url.searchParams.get('ref') === config.branch && cache === 'no-store'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function waveguideReviewRows() {
  return ['Chip1', 'Chip2'].flatMap(chip_id => [1, 2, 3, 4].flatMap(index =>
    [1540, 1550, 1560].map(wavelength_nm => ({
      chip_id, waveguide_id: `WG${index}`, metric_family: 'propagation',
      relative_length_mm: [0, 4, 11, 19][index - 1], wavelength_nm,
      loss_db: 5 + [0, 4, 11, 19][index - 1] * 0.3 + (index === 3 ? 12 : 0),
      die_x: null, die_y: null
    }))));
}

test('per-chip exclusions refit every wavelength without renumbering, changing lengths or deleting raw traces', () => {
  const rows = waveguideReviewRows();
  const original = JSON.stringify(rows);
  const result = computePropagationLoss(rows, { excludedWaveguideIdsByChip: { Chip1: ['WG3'] } });
  const chip = result.byChip.find(item => item.chipId === 'Chip1');
  const otherChip = result.byChip.find(item => item.chipId === 'Chip2');
  assert.deepEqual(chip.samples.map(row => [row.waveguide_id, row.relative_length_mm]), [['WG1', 0], ['WG2', 4], ['WG4', 19]]);
  assert.ok(Math.abs(chip.lossDbPerCm - 3) < 1e-10);
  assert.ok(chip.spectralSeries.every(point => point.sampleCount === 3 && Math.abs(point.lossDbPerCm - 3) < 1e-10));
  assert.equal(chip.transmissionSeries.length, 4);
  assert.equal(chip.transmissionSeries.find(item => item.waveguideId === 'WG3').excluded, true);
  assert.equal(otherChip.samples.length, 4);
  assert.equal(otherChip.passMse, false);
  assert.equal(JSON.stringify(rows), original);
  assert.equal(computePropagationLoss(rows).byChip[0].samples.length, 4);
});

test('too few included lengths leaves chip available for recovery and contributes no fitted value', () => {
  for (const excluded of [['WG2', 'WG3', 'WG4'], ['WG1', 'WG2', 'WG3', 'WG4']]) {
    const result = computePropagationLoss(waveguideReviewRows(), { excludedWaveguideIdsByChip: { Chip1: excluded } });
    const chip = result.byChip.find(item => item.chipId === 'Chip1');
    assert.equal(chip.fit, null);
    assert.equal(chip.rSquared, null);
    assert.equal(chip.lossDbPerCm, null);
    assert.equal(chip.passMse, false);
    assert.equal(chip.transmissionSeries.length, 4);
    assert.equal(result.byChip.length, 2);
    assert.ok(!result.waferMetric.some(item => item.chipId === 'Chip1'));
  }
});

test('interactive waveguide edits reuse other chip fits and retain the selected chip trace points', () => {
  const rows = waveguideReviewRows();
  const analyze = createPropagationAnalyzer(rows);
  const before = analyze();
  const exclusions = { Chip1: ['WG3'] };
  const edited = analyze(exclusions);

  assert.deepEqual(edited, computePropagationLoss(rows, { excludedWaveguideIdsByChip: exclusions }));
  assert.equal(edited.byChip[1], before.byChip[1]);
  assert.ok(before.byChip[0].rSquared < 1);
  assert.ok(Math.abs(edited.byChip[0].rSquared - 1) < 1e-10);
  assert.equal(edited.byChip[0].transmissionSeries[2].points, before.byChip[0].transmissionSeries[2].points);
  assert.equal(edited.validByChip.length, 1);
  assert.deepEqual(analyze(), before);
});

test('propagation-only waveguide exclusions preserve original transmission summary metrics', () => {
  const rows = waveguideReviewRows();
  const baseline = computePropagationLoss(rows).byChip[0];
  const reviewed = computePropagationLoss(rows, { excludedWaveguideIdsByChip: { Chip1: ['WG1'] } }).byChip[0];
  assert.deepEqual(reviewed.transmissionSummary, baseline.transmissionSummary);
  assert.equal(reviewed.transmissionSummary.waveguideId, 'WG1');
  assert.ok(!reviewed.samples.some(row => row.waveguide_id === 'WG1'));
});

test('per-chip exclusions survive metadata, manifests, analytics cache and portable package round trip', async () => {
  const exclusions = { Chip1: ['WG3'], Chip2: ['WG2', 'WG4'] };
  const dataset = { id: 'review-test', projectName: 'MPW48', label: 'Review test', rawRows: waveguideReviewRows(), sourceMeta: { excludedWaveguideIdsByChip: exclusions }, analyticsReview: { excludedWaveguideIdsByChip: exclusions } };
  const metadata = libraryHelpers.buildDatasetMetadata(dataset, {}, [], {}, {});
  assert.deepEqual(metadata.analyticsReview.excludedWaveguideIdsByChip, exclusions);
  for (const value of [libraryHelpers.buildDatasetManifestEntry({}, [], {}, {}, metadata), libraryHelpers.buildDatasetManifestEntryV2({}, [], {}, {}, metadata), libraryHelpers.buildLibraryAnalyticsEntry(dataset)]) {
    assert.deepEqual(value.analyticsReview.excludedWaveguideIdsByChip, exclusions);
  }
  const exported = await packageHelpers.createWstProjectPackage([dataset]);
  const imported = await packageHelpers.importWstProjectPackage({ arrayBuffer: () => exported.blob.arrayBuffer(), name: exported.fileName });
  assert.deepEqual(imported.datasets[0].analyticsReview.excludedWaveguideIdsByChip, exclusions);
  assert.deepEqual(imported.datasets[0].sourceMeta.excludedWaveguideIdsByChip, exclusions);
  assert.deepEqual(imported.datasets[0].rawRows, dataset.rawRows);
  assert.deepEqual(normalizeDatasetAnalyticsReview().excludedWaveguideIdsByChip, {});
  assert.deepEqual(normalizeDatasetAnalyticsReview({ excludedWaveguideIdsByChip: { Chip1: ['WG3', 'WG3', null], Chip2: 'invalid' } }).excludedWaveguideIdsByChip, { Chip1: ['WG3'] });
});

test('processing verdict distinguishes unreviewed, all-passing and missing or failed fits', () => {
  assert.equal(reviewHelpers.processingVerdict(null).label, 'Not evaluated');
  assert.equal(reviewHelpers.processingVerdict({ measuredChips: 4, fittedChips: null }).label, 'Not evaluated');
  assert.equal(reviewHelpers.processingVerdict({ selectedChipCount: 4, fittedChips: 4 }).label, 'Meets fit criteria');
  assert.equal(reviewHelpers.processingVerdict({ selectedChipCount: 4, fittedChips: 3 }).label, 'Needs fit review');
  assert.equal(reviewHelpers.processingVerdict({ selectedChipCount: 4, fittedChips: 0 }).label, 'Needs fit review');
  assert.equal(reviewHelpers.datasetFields(null).slot, 'Unknown');
});

test('manual approval is independent of processing fits and defaults safely for old datasets', () => {
  assert.deepEqual(reviewHelpers.testTeamApproval({ testTeamApproval: 'Accepted with conditions' }), { label: 'Accepted with conditions', tone: 'issues' });
  assert.equal(reviewHelpers.testTeamApproval({ analyticsReview: { fittedChips: 4, selectedChipCount: 4 } }).label, 'Awaiting review');
  assert.equal(reviewHelpers.normalizeTestTeamApproval('invalid'), 'Awaiting review');
  assert.equal(reviewHelpers.normalizeTestTeamApproval('Pass'), 'Accepted');
  assert.equal(reviewHelpers.normalizeTestTeamApproval('Pass with issues'), 'Accepted with conditions');
  assert.equal(reviewHelpers.normalizeTestTeamApproval('Fail'), 'Rejected');
  assert.equal(reviewHelpers.testTeamApproval({ namingOverrides: { testTeamApproval: 'Fail' }, testTeamApproval: 'Pass' }).label, 'Rejected');
});

const githubCatalogueConfig = {
  owner: 'example', repo: 'example', branch: 'main', token: 'test-token',
  manifestPath: 'library-index.json', manifestPathV2: 'library-index-v2.json', analyticsIndexPath: 'library-analytics.json'
};

function catalogueDataset(id) {
  return {
    id, label: id, projectName: 'MPW48', schemaVersion: 2,
    folder: `sample-data/wst/${id}`, files: ['Chip1_WG1.txt'],
    analyticsReview: { fittedChips: 1, selectedChipCount: 1 }
  };
}

function mockCatalogueGithub({ states, moveBranch = false, rejectTree = false, folderFiles = [] }) {
  const trees = [];
  const commits = [];
  const refUpdates = [];
  let head = 'initial';
  const fetch = async (url, options = {}) => {
    const request = new URL(url);
    const path = request.pathname.replace('/repos/example/example', '');
    const method = options.method || 'GET';
    const body = options.body && JSON.parse(options.body);
    if (method === 'GET' && path === '/git/ref/heads/main') return Response.json({ object: { sha: head } });
    if (method === 'GET' && path.startsWith('/git/commits/')) {
      return Response.json({ tree: { sha: `base-${path.split('/').at(-1)}` } });
    }
    if (method === 'GET' && path.startsWith('/contents/')) {
      const ref = request.searchParams.get('ref');
      assert.ok(['initial', 'concurrent'].includes(ref), 'read catalogue and files from the pinned commit');
      if (path.startsWith('/contents/public/')) return Response.json(folderFiles.map(name => ({ type: 'file', name })));
      const key = path.endsWith('index-v2.json') ? 'v2' : 'legacy';
      const data = states[ref][key];
      return data === undefined ? new Response(null, { status: 404 })
        : Response.json({ content: Buffer.from(JSON.stringify(data)).toString('base64') });
    }
    if (method === 'POST' && path === '/git/trees') {
      trees.push(body);
      if (rejectTree) return Response.json({ message: 'Tree could not be created' }, { status: 422 });
      return Response.json({ sha: `tree-${trees.length}` });
    }
    if (method === 'POST' && path === '/git/commits') {
      commits.push(body);
      return Response.json({ sha: `commit-${commits.length}` });
    }
    if (method === 'PATCH' && path === '/git/refs/heads/main') {
      refUpdates.push(body);
      assert.equal(body.force, false);
      if (moveBranch && head === 'initial') {
        head = 'concurrent';
        return Response.json({ message: 'Update is not a fast forward' }, { status: 422 });
      }
      head = body.sha;
      return Response.json({ object: { sha: head } });
    }
    assert.fail(`Unexpected GitHub request: ${method} ${path}`);
  };
  return { fetch, trees, commits, refUpdates, get head() { return head; } };
}

test('published approval and current review updates do not upload measurement traces', async () => {
  const originalFetch = globalThis.fetch;
  const dataset = catalogueDataset('published');
  const github = mockCatalogueGithub({ states: { initial: { legacy: [dataset], v2: [dataset] } } });
  globalThis.fetch = github.fetch;
  try {
    const metadata = { testTeamApproval: 'Accepted with conditions', testTeamComments: 'One die needs follow-up', analyticsReview: dataset.analyticsReview };
    const result = await libraryHelpers.updatePublishedDatasetMetadataOnGithub({ ...githubCatalogueConfig, dataset, metadata });
    const writes = github.trees.flatMap(tree => tree.tree);
    assert.deepEqual(writes.map(write => write.path), ['public/sample-data/wst/published/metadata.json', 'library-index.json', 'library-index-v2.json', 'library-analytics.json']);
    assert.equal(JSON.parse(writes[0].content).testTeamApproval, 'Accepted with conditions');
    assert.equal(result.manifestV2[0].testTeamApproval, 'Accepted with conditions');
    assert.equal(result.manifestV2[0].analyticsReview.fittedChips, 1);
    assert.deepEqual(result.manifestV2[0].files, dataset.files);
    assert.equal(github.refUpdates.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('wafer layouts follow the dataset and preserve explicit overrides', async () => {
  const { datasetWaferTemplate, getWaferTemplateLayout } = await server.ssrLoadModule('/src/lib/waferTemplates.js');
  const dt = datasetWaferTemplate({ projectName: 'MPW47_DT' });
  assert.equal(dt.waferTemplateName, 'MPW47_DT_Wafer_v1');
  assert.equal(getWaferTemplateLayout(dt.waferTemplateId).length, 55);
  const standard = datasetWaferTemplate({ projectName: 'MPW47_DTU' });
  assert.equal(standard.waferTemplateName, 'StandardWaferMPW_v1');
  assert.equal(getWaferTemplateLayout(standard.waferTemplateId).length, 101);
  assert.deepEqual(datasetWaferTemplate({ projectName: 'MPW47_DT' }, { waferTemplate: standard }), standard);
  assert.deepEqual(datasetWaferTemplate({ waferTemplateId: dt.waferTemplateId }), dt);
  const custom = { waferTemplateId: 'test-layout', waferTemplateName: 'Custom', waferTemplateNotchOrientation: 'north',
    waferTemplateLayout: getWaferTemplateLayout(dt.waferTemplateId) };
  assert.deepEqual(datasetWaferTemplate({ sourceMeta: custom }), custom);
  const [chip] = buildNormalizedRows([{ __normalized: true, chip_id: 'Chip12' }], {}, dt);
  assert.deepEqual([chip.die_x, chip.die_y], [2, 7]);
});

test('insertion-only CSV columns produce device metrics', () => {
  const rows = [1549, 1550, 1551].map((nm) => ({ chip: 'Chip12', nm, il: nm === 1550 ? 2 : 3 }));
  const normalized = buildNormalizedRows(rows, { chip_id: 'chip', wavelength_nm: 'nm', insertion_loss_db: 'il' },
    { defaultMetricFamily: 'insertion', measurementType: 'InsertionLoss' });
  assert.equal(computeInsertionLoss(normalized).byBlock[0].insertionLossDb, 2);
});

test('advanced snapshot filters agree with storage routing and preserve legacy optical entries', () => {
  const { snapshotFamily, snapshotFolder, SNAPSHOT_ANALYSES } = libraryHelpers;
  assert.deepEqual(SNAPSHOT_ANALYSES.map(({ type }) => snapshotFolder(type)), [
    'sample-data/wst', 'sample-data/wst-insertion', 'sample-data/wst-heater', 'sample-data/wst-electrical'
  ]);
  for (const { type } of SNAPSHOT_ANALYSES) {
    assert.equal(snapshotFamily({ display: { measurementType: type } }), type);
    assert.equal(snapshotFamily({ measurementType: type }), type);
  }
  assert.equal(snapshotFamily({ measurementType: 'InsertionLoss', folder: 'sample-data/wst/legacy' }), 'InsertionLoss');
  assert.equal(snapshotFamily({ measurementType: 'InsertionLossCutback' }), 'PropagationLoss');
  assert.equal(snapshotFamily({ sourceMeta: { measurementType: 'ElectricalIV' } }), 'ElectricalIV');
});

test('device packages publish atomically and reload measurements, settings and wafer layouts', async () => {
  const { createElectricalProject, parseElectricalFile, readElectricalProject } = await server.ssrLoadModule('/src/lib/electricalAnalysis.js');
  const trace = parseElectricalFile('MPW47_DT_Slot5_Chip12_D1.txt', '0 0\n1 0.01\n2 0.02');
  const { files, ...electricalProject } = createElectricalProject([trace], { throughOrigin: true }, {}, 'test');
  const input = [
    ['ElectricalIV', 'electrical', files, { electricalProject }],
    ['HeaterEfficiency', 'heater', [{ __normalized: true, metric_family: 'heater', chip_id: 'Chip12',
      pi_power_mw: 16, heater_trace_series: [{ points: [{ wavelengthNm: 1550, lossDb: 2 }] }] }], { heaterPeakProminenceDb: 3 }],
    ['InsertionLoss', 'insertion', Array.from({ length: 5001 }, (_, index) => ({
      __normalized: true, metric_family: 'insertion', chip_id: 'Chip12', source_name: 'Ring.txt',
      block_name: 'Ring_R10', wavelength_nm: 1500 + index / 100, loss_db: 1 + index / 1000
    })), { launchPowerDbm: 10 }]
  ];
  for (const [measurementType, family, rawRows, settings] of input) {
    const namingOverrides = {
      projectName: 'MPW47_DT', slot: 'Slot5', processStep: 'Step58A', platformLabel: 'SOI220nmActive',
      measurementDate: '2026-09-03', measurementType, buildingBlockLabel: 'Device_1',
      ...(family === 'electrical' ? {} : { opticalMode: '1550nm_TE', alignmentMode: 'OperatorAlign' })
    };
    const packageData = libraryHelpers.buildGithubDatasetPackage({
      rawRows, namingOverrides, sourceMeta: { ...settings, measurementType }
    });
    const originalFetch = globalThis.fetch;
    const github = mockCatalogueGithub({ states: { initial: { legacy: [], v2: [] } } });
    globalThis.fetch = github.fetch;
    try {
      const result = await libraryHelpers.publishDatasetPackageToGithub({ ...githubCatalogueConfig, packageData });
      assert.equal(github.refUpdates.length, 1);
      const entry = result.manifestV2[0];
      assert.ok(entry.folder.startsWith(`sample-data/wst-${family}/`));
      assert.equal(libraryHelpers.snapshotFamily(entry), measurementType);
      assert.ok(entry.folder.startsWith(libraryHelpers.snapshotFolder(measurementType) + '/'));
      const writes = github.trees.flatMap(tree => tree.tree);
      const read = name => JSON.parse(writes.find(file => file.path === `public/${entry.folder}/${name}`).content);
      const metadata = read('metadata.json');
      const restored = libraryHelpers.restoreDeviceBundle(entry, metadata, entry.files.map(read));
      assert.deepEqual(restored.rows, rawRows);
      assert.equal(restored.sourceMeta.waferTemplateName, 'MPW47_DT_Wafer_v1');
      assert.deepEqual(metadata.settings, settings);
      if (family !== 'electrical') {
        const analyze = family === 'heater' ? computeHeaterEfficiency : computeInsertionLoss;
        const original = buildNormalizedRows(rawRows, {}, { ...settings, measurementType, ...metadata.waferTemplate });
        const reloaded = buildNormalizedRows(restored.rows, restored.columnMap, restored.sourceMeta);
        assert.deepEqual(analyze(reloaded), analyze(original));
        assert.equal(reloaded[0].die_x, 2);
      }
      assert.throws(() => libraryHelpers.restoreDeviceBundle(entry, metadata, []));
      if (family === 'electrical') {
        const project = libraryHelpers.electricalSnapshotProject(restored.rows, restored.sourceMeta);
        assert.equal(readElectricalProject(project).settings.throughOrigin, true);
      }
    } finally { globalThis.fetch = originalFetch; }
  }
});

function cataloguePackage() {
  return {
    identity: { folderName: 'new-dataset', label: 'New dataset' },
    manifestEntry: catalogueDataset('new-dataset'),
    manifestEntryV2: catalogueDataset('new-dataset'),
    traceFiles: [{ fileName: 'Chip1_WG1.txt', content: '1550\t0.1' }],
    readme: '# New dataset',
    metadataFileName: 'metadata.json', metadataContent: '{}',
    configFileName: 'route-config.json', configContent: '{}',
    legacyConfigFileName: 'waveguide-config.json', legacyConfigContent: '{}',
    filenameManifestFileName: 'filename-manifest.csv', filenameManifestContent: 'original_filename,trace_filename'
  };
}

test('publishing preserves current catalogue entries and retries on top of a concurrent publish', async () => {
  const originalFetch = globalThis.fetch;
  const current = catalogueDataset('current');
  const earlierLegacy = catalogueDataset('legacy-only');
  const concurrent = catalogueDataset('concurrent');
  const github = mockCatalogueGithub({
    moveBranch: true,
    states: {
      initial: { legacy: [current, earlierLegacy], v2: [current] },
      concurrent: { legacy: [current, earlierLegacy, concurrent], v2: [current, concurrent] }
    }
  });
  globalThis.fetch = github.fetch;
  try {
    const result = await libraryHelpers.publishDatasetPackageToGithub({
      ...githubCatalogueConfig, packageData: cataloguePackage(),
      existingManifest: [catalogueDataset('stale-browser-only')], existingManifestV2: []
    });
    const expected = ['concurrent', 'current', 'legacy-only', 'new-dataset'];
    assert.deepEqual(result.manifest.map(entry => entry.id).sort(), expected);
    assert.deepEqual(result.manifestV2.map(entry => entry.id).sort(), expected);
    assert.deepEqual(github.commits.map(commit => commit.parents), [['initial'], ['concurrent']]);
    assert.deepEqual(github.refUpdates, [{ sha: 'commit-1', force: false }, { sha: 'commit-2', force: false }]);
    const lastTree = github.trees.at(-1);
    assert.equal(lastTree.base_tree, 'base-concurrent');
    assert.ok(lastTree.tree.some(write => write.path.endsWith('/new-dataset/Chip1_WG1.txt')));
    assert.deepEqual(JSON.parse(lastTree.tree.find(write => write.path === 'library-analytics.json').content).map(entry => entry.id).sort(), expected);
    assert.equal(github.head, 'commit-2');
  } finally { globalThis.fetch = originalFetch; }
});

test('publish failure leaves the branch unchanged, including its catalogue', async () => {
  const originalFetch = globalThis.fetch;
  const current = catalogueDataset('current');
  const github = mockCatalogueGithub({ states: { initial: { v2: [current] } }, rejectTree: true });
  globalThis.fetch = github.fetch;
  try {
    await assert.rejects(libraryHelpers.publishDatasetPackageToGithub({
      ...githubCatalogueConfig, packageData: cataloguePackage()
    }), /Tree could not be created/);
    assert.deepEqual(github.refUpdates, []);
    assert.equal(github.head, 'initial');
  } finally { globalThis.fetch = originalFetch; }
});

test('large publishes chain tree batches and update the branch only once', async () => {
  const originalFetch = globalThis.fetch;
  const github = mockCatalogueGithub({ states: { initial: { v2: [] } } });
  const packageData = cataloguePackage();
  const content = '1550\t0.1\n'.repeat(250_000);
  packageData.traceFiles = ['Chip1_WG1.txt', 'Chip1_WG2.txt'].map(fileName => ({ fileName, content }));
  globalThis.fetch = github.fetch;
  try {
    await libraryHelpers.publishDatasetPackageToGithub({ ...githubCatalogueConfig, packageData });
    assert.deepEqual(github.trees.map(tree => tree.base_tree), ['base-initial', 'tree-1']);
    assert.equal(github.commits[0].tree, 'tree-2');
    assert.equal(github.refUpdates.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('deleting a dataset removes its files and index records in the same commit', async () => {
  const originalFetch = globalThis.fetch;
  const dataset = catalogueDataset('delete-me');
  const other = catalogueDataset('keep-me');
  const github = mockCatalogueGithub({
    states: { initial: { legacy: [dataset, other], v2: [dataset, other] } },
    folderFiles: ['Chip1_WG1.txt', 'metadata.json', 'unlisted.txt']
  });
  globalThis.fetch = github.fetch;
  try {
    const result = await libraryHelpers.deletePublishedDatasetFromGithub({ ...githubCatalogueConfig, dataset });
    const writes = github.trees.flatMap(tree => tree.tree);
    assert.deepEqual(writes.filter(write => write.sha === null).map(write => write.path), [
      'public/sample-data/wst/delete-me/Chip1_WG1.txt', 'public/sample-data/wst/delete-me/metadata.json'
    ]);
    assert.deepEqual(result.manifestV2, [other]);
    assert.equal(github.refUpdates.length, 1);
    assert.equal(github.commits[0].tree, 'tree-1');
  } finally { globalThis.fetch = originalFetch; }
});

test('step descriptions and comments survive publication manifests and portable snapshots', async () => {
  const identity = libraryHelpers.applyDatasetNamingOverrides({ id: 'example', projectName: 'MPW48' }, {
    stepDescription: 'After cleaning', testTeamComments: 'Check die 2', testTeamApproval: 'Accepted with conditions'
  });
  const dataset = { id: 'example', projectName: 'MPW48', rawRows: [{ chip_id: '1', wavelength_nm: 1550 }], namingOverrides: identity, analyticsReview: { fittedChips: 1, selectedChipCount: 1 } };
  const metadata = libraryHelpers.buildDatasetMetadata(dataset, identity, [], {}, {});
  for (const manifest of [libraryHelpers.buildDatasetManifestEntry(identity, [], {}, {}, metadata), libraryHelpers.buildDatasetManifestEntryV2(identity, [], {}, {}, metadata)]) {
    assert.equal(manifest.stepDescription, 'After cleaning');
    assert.equal(manifest.testTeamComments, 'Check die 2');
    assert.equal(manifest.testTeamApproval, 'Accepted with conditions');
  }
  const updated = libraryHelpers.buildUpdatedPublishedDatasetManifestEntry({}, {}, { stepDescription: '', testTeamComments: 'Reviewed' });
  assert.equal(updated.stepDescription, '');
  assert.equal(updated.testTeamComments, 'Reviewed');
  const exported = await packageHelpers.createWstProjectPackage([dataset]);
  const imported = await packageHelpers.importWstProjectPackage({ arrayBuffer: () => exported.blob.arrayBuffer(), name: exported.fileName });
  assert.equal(imported.datasets[0].namingOverrides.stepDescription, 'After cleaning');
  assert.equal(imported.datasets[0].namingOverrides.testTeamApproval, 'Accepted with conditions');
  assert.equal(imported.datasets[0].analyticsReview.fittedChips, 1);
});

test('missing review settings remain unset across JSON and repeated normalization', () => {
  const empty = normalizeDatasetAnalyticsReview();
  assert.deepEqual(normalizeDatasetAnalyticsReview(JSON.parse(JSON.stringify(empty))), empty);
  for (const value of [null, undefined, '', '  ', 'invalid', Infinity]) {
    const review = normalizeDatasetAnalyticsReview({
      totalChipCount: value,
      propagationSettings: Object.fromEntries(Object.keys(empty.propagationSettings).map(key => [key, value]))
    });
    assert.equal(review.totalChipCount, null);
    assert.ok(Object.values(review.propagationSettings).every(setting => setting === null));
  }
});

test('explicit settings and real zero values survive normalization', () => {
  const review = normalizeDatasetAnalyticsReview({
    failedFits: 0,
    propagationSettings: {
      propagationTargetWavelengthNm: '1550', propagationWindowNm: 0,
      propagationSpectralStepNm: '10', propagationMseThreshold: 0
    }
  });
  assert.equal(review.failedFits, 0);
  assert.deepEqual(review.propagationSettings, {
    propagationTargetWavelengthNm: 1550, propagationWindowNm: 0,
    propagationSpectralStepNm: 10, propagationMseThreshold: 0
  });
  assert.equal(normalizeDatasetAnalyticsSummary({ propagationAverage: null }).propagationAverage, null);
  assert.equal(normalizeDatasetAnalyticsSummary({ propagationAverage: 0 }).propagationAverage, 0);
});

test('published traces with null review settings retain defaults and produce a propagation fit', () => {
  const review = normalizeDatasetAnalyticsReview({ propagationSettings: {
    propagationTargetWavelengthNm: null, propagationWindowNm: null,
    propagationSpectralStepNm: null, propagationMseThreshold: null
  } });
  const settings = {
    propagationTargetWavelengthNm: 1550, propagationWindowNm: 5,
    propagationSpectralStepNm: 10, propagationMseThreshold: 0.5,
    ...Object.fromEntries(Object.entries(review.propagationSettings).filter(([, value]) => value !== null && value !== undefined))
  };
  const rawRows = [1, 2, 3].flatMap(index => {
    const power = 10 ** ((10 - (5 + (index - 1) * 1.2)) / 10) / 1000;
    return readNamedTextRows(`Chip40_WG${index}.txt`, `1545\t${power}\n1550\t${power}\n1555\t${power}`);
  });
  const rows = buildNormalizedRows(rawRows, {}, { waveguideLengthByIndex: { 1: 0, 2: 4, 3: 8 } });
  const result = computePropagationLoss(rows, {
    targetWavelengthNm: settings.propagationTargetWavelengthNm,
    windowNm: settings.propagationWindowNm,
    spectralStepNm: settings.propagationSpectralStepNm,
    mseThreshold: settings.propagationMseThreshold
  });
  assert.equal(result.byChip.length, 1);
  assert.equal(result.byChip[0].samples.length, 3);
  assert.equal(result.passRate, 100);
  assert.ok(Math.abs(result.summaryStats.avgPropagationLossDbPerCm - 3) < 1e-10);
});
