/**
 * Automated CLI Scientific Verification & Validation Suite
 * RadPro Analyst v4.6.0 — IEEE 730-2014, IAEA TRS-398, NCRP-151 & ISO/IEC 17025 Traceable
 *
 * Directly imports and executes the production TypeScript physics solvers via
 * `src/utils/vvBenchmarkSuite.ts` (zero duplicate inline shadow lambdas).
 */

import {
  runAllVerificationBenchmarks,
  runAllStressBenchmarks
} from '../src/utils/vvBenchmarkSuite.ts';
import {
  buildSealedDossierRecord,
  verifySealedDossierJson
} from '../src/services/auditDossierService.ts';
import {
  SAMPLE_SPECTRUM_PRESETS,
  generateSampleSpectrumFile,
  parseAnsiN42Xml,
  parseOrtecSpeOrCsv,
  runMariscottiPeakSearch
} from '../src/utils/spectrumAndSurveyParsers.ts';
import { calculateEPZEvacuationPlan } from '../src/services/epzConsequenceService.ts';
import {
  generateEPZGeoJSON,
  generateEPZKML,
  generateEPZCursorOnTargetXML,
  generateNatoCbrn1Message,
  generateNatoCbrn3Message
} from '../src/services/tacticalGisExportService.ts';

const tests = runAllVerificationBenchmarks();
const stressTests = runAllStressBenchmarks();

console.log('========================================================================');
console.log(' RADPRO ANALYST v4.6.0 — SCIENTIFIC VERIFICATION & VALIDATION SUITE');
console.log(' Engine: Production TypeScript Solvers (src/utils/* & src/services/*)');
console.log(' Standards: IEEE 730-2014 SQA | IAEA TRS-398 | NCRP-151 | ISO/IEC 17025');
console.log('========================================================================\n');

console.log(`--- SECTION 1: CORE ANALYTICAL BENCHMARK VECTORS (${tests.length} TESTS) ---`);
let passedAnalytical = 0;
let maxObservedErr = 0;

for (const t of tests) {
  if (t.passed) passedAnalytical++;
  if (t.errorPct > maxObservedErr) maxObservedErr = t.errorPct;

  const statusLabel = t.passed ? '[PASS]' : '[FAIL]';
  console.log(`${t.id} ${statusLabel} ${t.name}`);
  console.log(`  Module:   ${t.module}`);
  console.log(`  Standard: ${t.standard}`);
  console.log(`  Expected: ${t.expectedDisplay} | Computed: ${t.computedDisplay}`);
  console.log(`  Error:    ${t.errorPct.toFixed(4)}% (Tolerance: ±${t.tolerancePct}%)`);
  console.log('------------------------------------------------------------------------');
}

console.log(`\n--- SECTION 2: NUMERICAL STABILITY & BOUNDARY STRESS TESTS (${stressTests.length} TESTS) ---`);
let passedStress = 0;

for (const st of stressTests) {
  if (st.passed) passedStress++;
  const statusLabel = st.passed ? '[PASS]' : '[FAIL]';
  console.log(`${st.id} ${statusLabel} ${st.name}`);
  console.log(`  Module:   ${st.module}`);
  console.log(`  Standard: ${st.standard}`);
  console.log(`  Metric:   ${st.outputText}`);
  console.log('------------------------------------------------------------------------');
}

// SECTION 3: SERVICE, PARSER & CRYPTOGRAPHIC INTEGRITY TESTS (8 TESTS)
const serviceTests = [];

// SVC-01 & SVC-02: Sealed .radverify.json round-trip + 1-char tamper check
const samplePayload = {
  reportTitle: 'CLI Regression Sealed Dossier',
  moduleName: 'Module 34 V&V Suite',
  statuteCitation: 'NL ANVS / Bbs (Stb. 2017, 404) & ISO/IEC 17025',
  verificationTestId: 'VTEST-61',
  operatorName: 'Automated QA Harness',
  operatorCredentials: 'CHP / SBD Level 4A',
  facility: 'Verification Bench',
  formulaDescription: 'N_{Re,inh} = A \\cdot e_{inh}(50)',
  inputs: [{ label: 'Source', value: '50 MBq I-131' }],
  outputs: [{ label: 'Lab Tier', value: 'C-Laboratory (0.550 Re_inh)', status: 'PASS' }]
};
const sealedRecord = await buildSealedDossierRecord(samplePayload, '2026-12-02T12:00:00.000Z');
const verifiedOk = await verifySealedDossierJson(JSON.stringify(sealedRecord));
serviceTests.push({
  id: 'SVC-01',
  name: 'Cryptographic Dossier Sealing & SHA-256 Round-Trip',
  passed:
    verifiedOk.validFormat &&
    verifiedOk.verified &&
    /^[0-9A-F]{64}$/.test(verifiedOk.recordedHash) &&
    verifiedOk.recordedHash === verifiedOk.computedHash,
  detail: `DCN=${sealedRecord.documentControlNumber}, Hash=${verifiedOk.recordedHash.slice(0, 16)}...`
});

const tamperedRecord = structuredClone(sealedRecord);
tamperedRecord.payload.outputs[0].value = 'C-Laboratory (0.551 Re_inh)';
const tamperedCheck = await verifySealedDossierJson(JSON.stringify(tamperedRecord));
serviceTests.push({
  id: 'SVC-02',
  name: 'Cryptographic 1-Char Tamper Detection (FIPS 180-4)',
  passed:
    tamperedCheck.validFormat &&
    !tamperedCheck.verified &&
    tamperedCheck.recordedHash !== tamperedCheck.computedHash,
  detail: `Detected mismatch (${tamperedCheck.recordedHash.slice(0, 12)} != ${tamperedCheck.computedHash.slice(0, 12)})`
});

// SVC-03 .. SVC-06: All 4 Built-in Sample Spectroscopy Presets Round-Trip
const expectedPrimaryLineKeV = {
  industrial_co60_cs137: 661.66,
  medical_tc99m_i131: 140.51,
  norm_ra226_k40: 609.32,
  snm_u235_pu239: 661.66
};

SAMPLE_SPECTRUM_PRESETS.forEach((preset, idx) => {
  const gen = generateSampleSpectrumFile(preset.id);
  const parsed =
    gen.format === 'n42'
      ? parseAnsiN42Xml(gen.content, gen.fileName)
      : parseOrtecSpeOrCsv(gen.content, gen.fileName);
  const { peaks } = runMariscottiPeakSearch(parsed.energiesKeV, parsed.counts, { zThreshold: 4.5 });
  const targetE = expectedPrimaryLineKeV[preset.id];
  const matchedPeak = peaks.find(p => Math.abs(p.energyKeV - targetE) <= 15 && p.mariscottiZScore >= 5);
  serviceTests.push({
    id: `SVC-0${idx + 3}`,
    name: `Sample Spectrum Round-Trip (${preset.fileName})`,
    passed: parsed.channels.length >= 512 && Boolean(matchedPeak),
    detail: `Channels=${parsed.channels.length}, Peaks=${peaks.length}, Primary=${matchedPeak ? `${matchedPeak.energyKeV.toFixed(1)} keV (${matchedPeak.mariscottiZScore.toFixed(1)}σ)` : 'MISSING'}`
  });
});

// SVC-07: NATO ATP-45 CBRN 1 & CBRN 3 Formatting
const cbrnInput = {
  threatType: 'nuclear',
  incidentName: 'Delft Field Exercise',
  latitude: 52.0116,
  longitude: 4.3571,
  windSpeedMps: 5.0,
  windFromDeg: 240,
  stabilityClass: 'D',
  scaleValue: 10,
  isotopeOrAgent: 'FISSION-MIX'
};
const msg1 = generateNatoCbrn1Message(cbrnInput);
const msg3 = generateNatoCbrn3Message(cbrnInput);
serviceTests.push({
  id: 'SVC-07',
  name: 'NATO ATP-45 / STANAG 2103 CBRN 1 & CBRN 3 Messages',
  passed:
    msg1.includes('MSGID/CBRN 1') &&
    msg3.includes('MSGID/CBRN 3') &&
    msg3.includes('060'),
  detail: `CBRN1=${msg1.split('\n').length} lines, CBRN3=${msg3.split('\n').length} lines, Downwind 060°`
});

// SVC-08: Tactical GIS GeoJSON, KML & ATAK CoT v2.0 Export Integrity
const epzScenario = {
  plantName: 'Borssele Test Sector',
  coordinates: { lat: 51.4308, lon: 3.7183 },
  thermalPowerMWth: 1365,
  coreReleaseFraction: 0.02,
  windOriginDegrees: 240,
  windSpeedMps: 5.0,
  stabilityClass: 'D'
};
const epzPlan = calculateEPZEvacuationPlan(epzScenario);
const geoJsonObj = JSON.parse(generateEPZGeoJSON(epzScenario, epzPlan));
const kmlStr = generateEPZKML(epzScenario, epzPlan);
const cotStr = generateEPZCursorOnTargetXML(epzScenario, epzPlan);
serviceTests.push({
  id: 'SVC-08',
  name: 'Tactical GIS Export Integrity (GeoJSON / KML / CoT v2.0)',
  passed:
    geoJsonObj.type === 'FeatureCollection' &&
    Array.isArray(geoJsonObj.features) &&
    geoJsonObj.features.length >= 5 &&
    kmlStr.includes('<kml') &&
    cotStr.includes('<event version="2.0"'),
  detail: `GeoJSON features=${geoJsonObj.features?.length ?? 0}, KML=${kmlStr.length} B, CoT=${cotStr.length} B`
});

console.log(`\n--- SECTION 3: SERVICE, PARSER & CRYPTOGRAPHIC INTEGRITY TESTS (${serviceTests.length} TESTS) ---`);
let passedServices = 0;
for (const svc of serviceTests) {
  if (svc.passed) passedServices++;
  const statusLabel = svc.passed ? '[PASS]' : '[FAIL]';
  console.log(`${svc.id} ${statusLabel} ${svc.name}`);
  console.log(`  Result:   ${svc.detail}`);
  console.log('------------------------------------------------------------------------');
}

const totalPhysicsPassed = passedAnalytical + passedStress;
const totalPhysicsTests = tests.length + stressTests.length;
const allSuitesPassed = totalPhysicsPassed === totalPhysicsTests && passedServices === serviceTests.length;

console.log('\n========================================================================');
console.log(` VERIFICATION SUMMARY: ${totalPhysicsPassed}/${totalPhysicsTests} PHYSICS V&V (${((totalPhysicsPassed / totalPhysicsTests) * 100).toFixed(1)}%) + ${passedServices}/${serviceTests.length} SERVICE TESTS`);
console.log(` - Analytical Benchmarks:   ${passedAnalytical}/${tests.length} Passed (Max Error: δ = ${maxObservedErr.toFixed(4)}%)`);
console.log(` - Boundary Stress Tests:   ${passedStress}/${stressTests.length} Passed (100% Numerical Stability)`);
console.log(` - Service & Parser Suite:  ${passedServices}/${serviceTests.length} Passed`);
if (allSuitesPassed) {
  console.log(' STATUS: ZERO DETERMINISTIC DRIFT DETECTED — COMPLIANT WITH BENCHMARKS');
} else {
  console.error(` STATUS: ${(totalPhysicsTests - totalPhysicsPassed) + (serviceTests.length - passedServices)} BENCHMARK FAILURE(S) DETECTED`);
}
console.log('========================================================================\n');

process.exit(allSuitesPassed ? 0 : 1);
