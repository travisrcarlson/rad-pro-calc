import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRegulatory } from '../../context/RegulatoryContext';
import { AuditDossierModal } from '../../components/AuditDossierModal';
import { type CalculationDossierPayload } from '../../services/auditDossierService';
import VerificationBadge from '../../components/VerificationBadge';
import { GumUncertaintyPanel } from '../../components/GumUncertaintyPanel';
import { CANONICAL_NUCLIDE_REGISTRY } from '../../utils/canonicalNuclidePhysics';
import {
  computeDutchBbsRadiotoxicity,
  evaluateDutchBbsExemption,
  NL_BBS_BIJLAGE3_EXEMPTION_TABLE,
  evaluateDutchBbsMixture,
  computeAnvsSiteBoundaryMID,
  type DutchBbsMixtureItem
} from '../../utils/radiologicalPhysicsKernels';

interface Level4AScenarioPreset {
  id: string;
  title: string;
  subtitle: string;
  nuclide: string;
  activity: number;
  activityUnit: 'kBq' | 'MBq' | 'GBq';
  activityGBq: number;
  lungClass: 'F' | 'M' | 'S';
  handlingFactor: number;
  sampleMassG: number;
  notes: string;
  pipelines: {
    label: string;
    route: string;
    distanceM?: number;
    shieldMaterial?: 'Lead' | 'Steel' | 'Concrete' | 'Tungsten' | 'Water' | 'Depleted Uranium';
    shieldThicknessCm?: number;
  }[];
}

const LEVEL_4A_SCENARIOS: Level4AScenarioPreset[] = [
  {
    id: 'l4a-i131',
    title: 'C-Lab I-131 Radiochemistry',
    subtitle: '50 MBq I-131 • Type F • f_hand = 1.0 • 100 g',
    nuclide: 'I-131',
    activity: 50,
    activityUnit: 'MBq',
    activityGBq: 0.05,
    lungClass: 'F',
    handlingFactor: 1.0,
    sampleMassG: 100,
    notes: 'Volatile thyroid tracer synthesis in fume hood; evaluate Re_inh lab tier, decay-in-storage hold time, and 1 cm Pb shielding.',
    pipelines: [
      { label: 'M24 Decay Hold Time', route: '/decay?isotope=I-131&activity=0.05&unit=GBq' },
      { label: 'M14 Lead Shielding', route: '/shielding?isotope=I-131&activity=0.05&unit=GBq&material=Lead&thickness=1.0', shieldMaterial: 'Lead', shieldThicknessCm: 1.0 },
      { label: 'M03 Internal e(50)', route: '/internal-dose?isotope=I-131&activity=0.00005' }
    ]
  },
  {
    id: 'l4a-p32',
    title: 'D-Lab Beta Bench Assay',
    subtitle: '10 MBq P-32 • Type M • f_hand = 1.0 • 50 g',
    nuclide: 'P-32',
    activity: 10,
    activityUnit: 'MBq',
    activityGBq: 0.01,
    lungClass: 'M',
    handlingFactor: 1.0,
    sampleMassG: 50,
    notes: 'High-energy pure β⁻ (1.71 MeV max) labeling bench check for D/C-Lab boundary, Lucite/PMMA bremsstrahlung control, and storage decay.',
    pipelines: [
      { label: 'M24 Decay Hold Time', route: '/decay?isotope=P-32&activity=0.01&unit=GBq' },
      { label: 'M01 External Check', route: '/dose?isotope=P-32&activity=0.01&unit=GBq&distance=0.5', distanceM: 0.5 }
    ]
  },
  {
    id: 'l4a-tc99m',
    title: 'B-Lab Mo-99 / Tc-99m Elution & Shipment',
    subtitle: '3.7 GBq Tc-99m • Type F • f_hand = 10 • 20 g',
    nuclide: 'Tc-99m',
    activity: 3.7,
    activityUnit: 'GBq',
    activityGBq: 3.7,
    lungClass: 'F',
    handlingFactor: 10,
    sampleMassG: 20,
    notes: 'Hospital / university generator elution workflow coupling transient parent-daughter milking with ADR / IAEA SSR-6 Type A dispatch.',
    pipelines: [
      { label: 'M24 Mo-99/Tc-99m Milking', route: '/decay?isotope=Mo-99&activity=3.7&unit=GBq' },
      { label: 'M15 ADR/SSR-6 Dispatch', route: '/transport?isotope=Tc-99m&activity=3.7&unit=GBq' },
      { label: 'M14 0.5 cm Pb Shield', route: '/shielding?isotope=Tc-99m&activity=3.7&unit=GBq&material=Lead&thickness=0.5', shieldMaterial: 'Lead', shieldThicknessCm: 0.5 }
    ]
  },
  {
    id: 'l4a-cs137',
    title: 'Sealed Calibration & NDT Source Check',
    subtitle: '185 GBq Cs-137 • Type F • f_hand = 100 • 500 g',
    nuclide: 'Cs-137',
    activity: 185,
    activityUnit: 'GBq',
    activityGBq: 185,
    lungClass: 'F',
    handlingFactor: 100,
    sampleMassG: 500,
    notes: 'Closed-source reference scenario comparing unshielded H*(10) at 1 m, 2.5 cm Lead attenuation, and SSR-6 Category II/III-YELLOW labeling.',
    pipelines: [
      { label: 'M01 H*(10) @ 1 m', route: '/dose?isotope=Cs-137&activity=185&unit=GBq&distance=1.0', distanceM: 1.0 },
      { label: 'M14 2.5 cm Pb Shield', route: '/shielding?isotope=Cs-137&activity=185&unit=GBq&material=Lead&thickness=2.5', shieldMaterial: 'Lead', shieldThicknessCm: 2.5 },
      { label: 'M15 SSR-6 Package', route: '/transport?isotope=Cs-137&activity=185&unit=GBq' }
    ]
  }
];

interface WorkerRecord {
  id: string;
  name: string;
  department: string;
  doseTEDE: number; // mSv Whole Body
  doseLDE: number;  // mSv Lens of Eye
  doseSDE: number;  // mSv Shallow Dose Extremities
}

const INITIAL_WORKERS: WorkerRecord[] = [
  { id: 'W001', name: 'Operator A-01', department: 'Industrial Radiography', doseTEDE: 3.5, doseLDE: 4.0, doseSDE: 12.0 },
  { id: 'W002', name: 'Operator B-02', department: 'Hot Cell / Radiochemistry', doseTEDE: 14.8, doseLDE: 22.0, doseSDE: 135.0 },
  { id: 'W003', name: 'Operator C-03', department: 'Waste Conditioning', doseTEDE: 0.1, doseLDE: 0.1, doseSDE: 0.5 },
];

type WorkspaceTab = 'roster' | 'injector' | 'standards' | 'bbs_lab';

function formatBqReadable(bq: number): string {
  if (!Number.isFinite(bq) || bq <= 0) return '0 Bq';
  if (bq >= 1e12) return `${+(bq / 1e12).toPrecision(4)} TBq`;
  if (bq >= 1e9) return `${+(bq / 1e9).toPrecision(4)} GBq`;
  if (bq >= 1e6) return `${+(bq / 1e6).toPrecision(4)} MBq`;
  if (bq >= 1e3) return `${+(bq / 1e3).toPrecision(4)} kBq`;
  return `${+bq.toPrecision(4)} Bq`;
}

const RegModule: React.FC = () => {
  const navigate = useNavigate();
  const { currentFramework, setFrameworkId, allFrameworks, frameworkId, setActiveSource } = useRegulatory();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('roster');
  const [workers, setWorkers] = useState<WorkerRecord[]>(INITIAL_WORKERS);
  const [isDossierOpen, setIsDossierOpen] = useState(false);

  // Injector Forms
  const [targetWorker, setTargetWorker] = useState('W001');
  const [doseAmount, setDoseAmount] = useState('1.0');
  const [doseType, setDoseType] = useState<'TEDE' | 'LDE' | 'SDE'>('TEDE');

  // Emergency Turn-Back, PSE & Declared Pregnant Worker Calculator State
  const [calcFieldRateMSvHr, setCalcFieldRateMSvHr] = useState<number>(25.0);
  const [calcPriorAnnualMSv, setCalcPriorAnnualMSv] = useState<number>(4.5);
  const [calcPriorLifetimePSE_mSv, setCalcPriorLifetimePSE_mSv] = useState<number>(30.0);
  const [calcFetalPriorMSv, setCalcFetalPriorMSv] = useState<number>(0.4);
  const [calcFetalMonthsLeft, setCalcFetalMonthsLeft] = useState<number>(6);

  // Dutch Bbs / Rbs Re_inh & D/C/B Radionuclide Lab Classification State
  const [bbsNuclide, setBbsNuclide] = useState<string>('I-131');
  const [bbsActivity, setBbsActivity] = useState<number>(50);
  const [bbsActivityUnit, setBbsActivityUnit] = useState<'kBq' | 'MBq' | 'GBq'>('MBq');
  const [bbsLungClass, setBbsLungClass] = useState<'F' | 'M' | 'S'>('F');
  const [bbsHandlingFactor, setBbsHandlingFactor] = useState<number>(1.0);
  const [bbsSampleMassG, setBbsSampleMassG] = useState<number>(100);

  // Multi-Nuclide Mixture & Mixed-Waste Sum-of-Fractions State (VTEST-63)
  interface MixtureRowState {
    id: string;
    symbol: string;
    activityMBq: number;
    lungClass: 'F' | 'M' | 'S';
    handlingFactor: number;
  }
  const [mixtureRows, setMixtureRows] = useState<MixtureRowState[]>([
    { id: 'mix-1', symbol: 'I-131', activityMBq: 20, lungClass: 'F', handlingFactor: 1.0 },
    { id: 'mix-2', symbol: 'P-32', activityMBq: 10, lungClass: 'M', handlingFactor: 1.0 },
    { id: 'mix-3', symbol: 'Tc-99m', activityMBq: 50, lungClass: 'F', handlingFactor: 1.0 }
  ]);
  const [mixtureMassGrams, setMixtureMassGrams] = useState<number>(500);

  // ANVS Site-Boundary MID Calculator State (VTEST-65)
  const [midRateAt1mUSvHr, setMidRateAt1mUSvHr] = useState<number>(500);
  const [midFenceDistM, setMidFenceDistM] = useState<number>(10);
  const [midAnnualHours, setMidAnnualHours] = useState<number>(2000);
  const [midUseFactor, setMidUseFactor] = useState<number>(0.25);
  const [midOccupancyT, setMidOccupancyT] = useState<number>(0.20);
  const [midShieldTrans, setMidShieldTrans] = useState<number>(0.10);

  // NL <-> EN Statutory Toggle & TU Delft Level 4A Blind Exam Mode
  const [bbsLang, setBbsLang] = useState<'en' | 'nl'>('en');
  const [examMode, setExamMode] = useState<boolean>(false);
  const [examGuessTier, setExamGuessTier] = useState<string>('C-Laboratory');
  const [examGuessHoldDays, setExamGuessHoldDays] = useState<string>('');
  const [examGuessMidOk, setExamGuessMidOk] = useState<'PASS' | 'EXCEEDED'>('PASS');
  const [examResult, setExamResult] = useState<{
    tierOk: boolean;
    holdOk: boolean;
    midOk: boolean;
  } | null>(null);

  const bbsNuclidesList = useMemo(
    () => Object.values(CANONICAL_NUCLIDE_REGISTRY).sort((a, b) => a.symbol.localeCompare(b.symbol)),
    []
  );

  const selectedBbsSpec = CANONICAL_NUCLIDE_REGISTRY[bbsNuclide] || bbsNuclidesList[0];
  const bbsActivityBq =
    bbsActivity * (bbsActivityUnit === 'GBq' ? 1e9 : bbsActivityUnit === 'MBq' ? 1e6 : 1e3);
  const selectedEInh50 = selectedBbsSpec
    ? selectedBbsSpec.e50InhalByClass_Sv_Bq[bbsLungClass]
    : 1e-8;
  const bbsLabResult = useMemo(
    () => computeDutchBbsRadiotoxicity(bbsActivityBq, selectedEInh50, bbsHandlingFactor),
    [bbsActivityBq, selectedEInh50, bbsHandlingFactor]
  );
  const bbsExemption = useMemo(
    () => evaluateDutchBbsExemption(bbsNuclide, bbsActivityBq, bbsSampleMassG),
    [bbsNuclide, bbsActivityBq, bbsSampleMassG]
  );
  const bbsMixtureResult = useMemo(() => {
    const items: DutchBbsMixtureItem[] = mixtureRows.map(r => ({
      symbol: r.symbol,
      activityBq: Math.max(0, r.activityMBq) * 1e6,
      lungClass: r.lungClass,
      handlingFactor: r.handlingFactor
    }));
    return evaluateDutchBbsMixture(items, mixtureMassGrams);
  }, [mixtureRows, mixtureMassGrams]);
  const anvsMidResult = useMemo(
    () =>
      computeAnvsSiteBoundaryMID(
        midRateAt1mUSvHr,
        midFenceDistM,
        midAnnualHours,
        midUseFactor,
        midOccupancyT,
        midShieldTrans
      ),
    [midRateAt1mUSvHr, midFenceDistM, midAnnualHours, midUseFactor, midOccupancyT, midShieldTrans]
  );

  // Dynamic Framework Limits
  const activeLimits = useMemo(() => ({
    TEDE: currentFramework.limits.occupationalAnnualEffective_mSv,
    LDE: currentFramework.limits.lensOfEyeAnnual_mSv,
    SDE: currentFramework.limits.skinAndExtremitiesAnnual_mSv
  }), [currentFramework]);

  const getALARAStatus = (dose: number, limit: number) => {
    const ratio = dose / limit;
    const percentage = (ratio * 100).toFixed(1) + '%';
    if (ratio >= 1.0) return { pct: percentage, color: '#ef4444', text: 'VIOLATION', badgeClass: 'hud-badge-danger' };
    if (ratio >= 0.3) return { pct: percentage, color: '#f97316', text: 'ALARA LEVEL II', badgeClass: 'hud-badge-accent' };
    if (ratio >= 0.1) return { pct: percentage, color: '#f59e0b', text: 'ALARA LEVEL I', badgeClass: 'hud-badge-warning' };
    return { pct: percentage, color: '#10b981', text: 'SAFE', badgeClass: 'hud-badge-success' };
  };

  const handleInjectDose = () => {
    const amt = parseFloat(doseAmount);
    if (isNaN(amt) || amt <= 0) return;

    setWorkers(workers.map(w => {
      if (w.id === targetWorker) {
        return {
          ...w,
          doseTEDE: doseType === 'TEDE' ? w.doseTEDE + amt : w.doseTEDE,
          doseLDE: doseType === 'LDE' ? w.doseLDE + amt : w.doseLDE,
          doseSDE: doseType === 'SDE' ? w.doseSDE + amt : w.doseSDE,
        };
      }
      return w;
    }));

    setDoseAmount('');
  };

  // Compute metrics for top HUD
  let violationCount = 0;
  let alaraCount = 0;
  let highestTEDE = 0;
  let highestWorker = '';

  workers.forEach(w => {
    const rT = w.doseTEDE / activeLimits.TEDE;
    const rL = w.doseLDE / activeLimits.LDE;
    const rS = w.doseSDE / activeLimits.SDE;
    const maxR = Math.max(rT, rL, rS);

    if (maxR >= 1.0) violationCount++;
    else if (maxR >= 0.1) alaraCount++;

    if (w.doseTEDE > highestTEDE) {
      highestTEDE = w.doseTEDE;
      highestWorker = w.name;
    }
  });

  const dossierPayload: CalculationDossierPayload = useMemo(() => ({
    reportTitle:
      bbsLang === 'nl'
        ? `Dossier Stralingsbescherming, Re_inh & Vergunningstoets — ${currentFramework.name}`
        : `Regulatory Dose Compliance & Lab Classification Dossier — ${currentFramework.name}`,
    moduleName:
      bbsLang === 'nl'
        ? 'Module 33: Naleving Bbs/Rbs, ALARA & ANVS Laboratoriumclassificatie'
        : 'Module 33: Regulatory Compliance, ALARA & NL Bbs Classification',
    statuteCitation: `${currentFramework.name} (${currentFramework.citation})`,
    verificationTestId: 'VTEST-01 / VTEST-61 / VTEST-62 / VTEST-63 / VTEST-65',
    operatorName: '',
    operatorCredentials: '',
    facility: '',
    notes: `Workforce ALARA & statutory evaluation (${workers.length} illustrative records): Whole Body (${activeLimits.TEDE} mSv), Lens of Eye (${activeLimits.LDE} mSv), Shallow Extremities (${activeLimits.SDE} mSv). NL Bbs single check: ${bbsActivity} ${bbsActivityUnit} ${bbsNuclide} (${bbsLabResult.reInhEffective.toPrecision(3)} Re_inh eff., ${bbsLabResult.labClass}; Bijlage 3 in ${bbsSampleMassG} g: ${bbsExemption.regulatoryStatus}). Mixture (${mixtureRows.length} nuclides, ${mixtureMassGrams} g): ${bbsMixtureResult.labClass}, ΣA/A_ex=${bbsMixtureResult.sumActivityFraction.toFixed(2)}. ANVS MID=${anvsMidResult.midMSvPerYr.toFixed(4)} mSv/yr.`,
    formulaDescription: 'R_{\\text{ALARA}} = \\max\\left(\\frac{\\text{TEDE}}{\\text{Limit}_{\\text{WB}}}, \\frac{\\text{LDE}}{\\text{Limit}_{\\text{Eye}}}, \\frac{\\text{SDE}}{\\text{Limit}_{\\text{Ext}}}\\right), \\quad \\sum_i \\frac{A_i}{A_{\\text{ex},i}} \\le 1, \\quad \\text{MID} \\le 0.1\\,\\text{mSv/yr}',
    inputs: [
      { label: bbsLang === 'nl' ? 'Wettelijk Kader' : 'Regulatory Framework', value: `${currentFramework.governingBody} (${currentFramework.name})` },
      { label: bbsLang === 'nl' ? 'Besluit / Richtlijn' : 'Statute / Directive', value: currentFramework.citation },
      { label: bbsLang === 'nl' ? 'Gecontroleerde Werknemers (Illustratief)' : 'Total Monitored Personnel (Illustrative)', value: `${workers.length} individuals` },
      { label: bbsLang === 'nl' ? 'Effectieve Dosislimiet (TEDE)' : 'Whole Body (TEDE) Limit', value: activeLimits.TEDE, unit: 'mSv/yr' },
      { label: bbsLang === 'nl' ? 'Ooglenslimiet (LDE)' : 'Lens of Eye (LDE) Limit', value: activeLimits.LDE, unit: 'mSv/yr' },
      { label: bbsLang === 'nl' ? 'Huid / Extremiteiten (SDE)' : 'Extremity (SDE) Limit', value: activeLimits.SDE, unit: 'mSv/yr' },
      { label: bbsLang === 'nl' ? 'Bbs Re_inh & Bijlage 3 Invoer' : 'Bbs Re_inh & Bijlage 3 Evaluation', value: `${bbsActivity} ${bbsActivityUnit} ${bbsNuclide} in ${bbsSampleMassG} g (Class ${bbsLungClass})`, unit: `e_inh=${selectedEInh50.toExponential(2)} Sv/Bq` },
      { label: bbsLang === 'nl' ? 'Nuclidenmengsel Invoer' : 'Multi-Nuclide Lab Mixture', value: `${mixtureRows.map(r => `${r.activityMBq} MBq ${r.symbol}`).join(' + ')} in ${mixtureMassGrams} g` },
      { label: bbsLang === 'nl' ? 'Terreingrens MID Parameters' : 'Site-Boundary MID Input', value: `${midRateAt1mUSvHr} µSv/h @ 1m, r=${midFenceDistM}m, ${midAnnualHours}h/yr, U=${midUseFactor}, T=${midOccupancyT}, T_sh=${midShieldTrans}` }
    ],
    outputs: [
      { label: bbsLang === 'nl' ? 'Limietoverschrijdingen' : 'Regulatory Violations', value: violationCount, status: violationCount > 0 ? 'EXCEEDED' : 'PASS' },
      { label: bbsLang === 'nl' ? 'ALARA Actieniveau Overschrijdingen' : 'ALARA Action Triggers', value: alaraCount, status: alaraCount > 0 ? 'WARNING' : 'PASS' },
      { label: bbsLang === 'nl' ? 'Hoogste Effectieve Jaardosis' : 'Peak Whole Body Accumulation', value: highestTEDE.toFixed(1), unit: 'mSv', status: highestTEDE > activeLimits.TEDE ? 'EXCEEDED' : 'PASS' },
      { label: bbsLang === 'nl' ? 'Hoogst Belaste Medewerker' : 'Peak Dose Recipient', value: highestWorker || 'None', status: 'PASS' },
      { label: bbsLang === 'nl' ? 'NL Bbs Laboratoriumklasse' : 'NL Bbs / Rbs Lab Tier', value: `${bbsLabResult.labClass} (${bbsLabResult.reInhEffective.toPrecision(3)} Re_inh)`, status: bbsLabResult.reInhEffective > 2000 ? 'WARNING' : 'PASS' },
      { label: bbsLang === 'nl' ? 'NL Bbs Bijlage 3 Vrijstellingstoets' : 'NL Bbs Bijlage 3 Exemption', value: bbsExemption.regulatoryStatus, status: bbsExemption.isExempt ? 'PASS' : 'WARNING' },
      { label: bbsLang === 'nl' ? 'Mengselklasse & Vervaltijd' : 'NL Bbs Mixture Tier & Hold', value: `${bbsMixtureResult.labClass} (${bbsMixtureResult.decayTimeToExemptDays === null ? 'COVRA / Long-Lived' : `${bbsMixtureResult.decayTimeToExemptDays.toFixed(1)} d`})`, status: bbsMixtureResult.isExempt ? 'PASS' : 'WARNING' },
      { label: bbsLang === 'nl' ? 'ANVS Terreingrens MID' : 'ANVS Site-Boundary MID', value: `${anvsMidResult.midMSvPerYr.toFixed(4)}`, unit: 'mSv/yr', status: anvsMidResult.isBelowMID ? 'PASS' : 'EXCEEDED' }
    ]
  }), [bbsLang, currentFramework, workers, activeLimits, violationCount, alaraCount, highestTEDE, highestWorker, bbsActivity, bbsActivityUnit, bbsNuclide, bbsLungClass, selectedEInh50, bbsLabResult, bbsSampleMassG, bbsExemption, mixtureRows, mixtureMassGrams, bbsMixtureResult, midRateAt1mUSvHr, midFenceDistM, midAnnualHours, midUseFactor, midOccupancyT, midShieldTrans, anvsMidResult]);

  return (
    <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      
      {/* Header */}
      <div className="panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span className="hud-badge hud-badge-primary">RADIATION PROTECTION OFFICER / SBD</span>
            <span className="hud-badge hud-badge-accent">{currentFramework.flagEmoji} {currentFramework.name} ({currentFramework.shortCode})</span>
            <VerificationBadge testId="VTEST-01" label="ICRP 103 / Bbs / 10 CFR 20" />
            <VerificationBadge testId="VTEST-61" label="NL Bbs Re_inh" />
            <VerificationBadge testId="VTEST-62" label="NL Bbs Bijlage 3" />
            <VerificationBadge testId="VTEST-63" label="NL Bbs Mixture" />
            <VerificationBadge testId="VTEST-65" label="ANVS MID" />
          </div>
          <h2 style={{ margin: '6px 0 0 0', fontSize: '1.4rem', letterSpacing: '0.03em' }}>
            Module 33 — Regulatory Dose Compliance &amp; ALARA Administration Dashboard
          </h2>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem', margin: '4px 0 0 0' }}>
            Compare occupational dose limits across 7 statutory regimes, evaluate Dutch ANVS / Bbs radiotoxicity equivalents (Re_inh), and audit illustrative ALARA exposure records.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'rgba(0,0,0,0.3)', padding: '6px 12px', borderRadius: '6px', border: '1px solid var(--color-border)' }}>
            <label style={{ fontSize: '0.82rem', color: '#94a3b8', margin: 0 }}>Regime:</label>
            <select
              className="form-control"
              value={frameworkId}
              onChange={e => {
                const matched = allFrameworks.find(f => f.id === e.target.value);
                if (matched) setFrameworkId(matched.id);
              }}
              style={{ fontWeight: 'bold', color: 'var(--color-primary)', width: '210px', padding: '4px 8px' }}
            >
              {allFrameworks.map(f => (
                <option key={f.id} value={f.id}>{f.flagEmoji} {f.name}</option>
              ))}
            </select>
          </div>

          <button
            className="btn btn-secondary"
            onClick={() => setIsDossierOpen(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', fontWeight: 600, padding: '7px 14px' }}
          >
            <span>Export Compliance Dossier</span>
          </button>
        </div>
      </div>

      {/* Top HUD Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
        <div className="hud-card">
          <span className="hud-metric-label">MONITORED WORKFORCE</span>
          <span className="hud-metric-value" style={{ color: 'var(--color-primary)' }}>
            {workers.length} <span style={{ fontSize: '0.85rem', color: '#94a3b8' }}>PERSONNEL</span>
          </span>
          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '4px' }}>
            Annual Period: Active Cycle
          </span>
        </div>

        <div className="hud-card">
          <span className="hud-metric-label">COMPLIANCE HEALTH</span>
          <span className="hud-metric-value">
            {violationCount > 0 ? (
              <span className="hud-badge hud-badge-danger">{violationCount} VIOLATION(S)</span>
            ) : alaraCount > 0 ? (
              <span className="hud-badge hud-badge-warning">{alaraCount} ALARA TRIGGERED</span>
            ) : (
              <span className="hud-badge hud-badge-success">100% COMPLIANT</span>
            )}
          </span>
          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '4px' }}>
            Standard: {activeLimits.TEDE} mSv TEDE / {activeLimits.LDE} mSv LDE
          </span>
        </div>

        <div className="hud-card">
          <span className="hud-metric-label">PEAK WHOLE BODY (TEDE)</span>
          <span className="hud-metric-value" style={{ color: highestTEDE > activeLimits.TEDE ? '#ef4444' : 'var(--color-accent)' }}>
            {highestTEDE.toFixed(2)} mSv
          </span>
          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '4px' }}>
            Worker: {highestWorker}
          </span>
        </div>

        <div className="hud-card">
          <span className="hud-metric-label">EYE LENS REGULATORY CAP</span>
          <span className="hud-metric-value" style={{ color: '#fff' }}>
            {activeLimits.LDE} mSv / yr
          </span>
          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '4px' }}>
            Directive: {currentFramework.shortCode}
          </span>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="tab-bar">
        <button
          className={`tab-btn ${activeTab === 'roster' ? 'active' : ''}`}
          onClick={() => setActiveTab('roster')}
        >
          Personnel Dosimetry Roster ({workers.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'bbs_lab' ? 'active' : ''}`}
          onClick={() => setActiveTab('bbs_lab')}
        >
          NL Bbs / Rbs Lab Classification (Re_inh)
        </button>
        <button
          className={`tab-btn ${activeTab === 'injector' ? 'active' : ''}`}
          onClick={() => setActiveTab('injector')}
        >
          Dose Record Injector Terminal
        </button>
        <button
          className={`tab-btn ${activeTab === 'standards' ? 'active' : ''}`}
          onClick={() => setActiveTab('standards')}
        >
          Regulatory Standards Matrix
        </button>
      </div>

      {/* Tab Content */}
      <div style={{ flex: 1, minHeight: '480px', position: 'relative' }}>
        
        {/* TAB 1: Personnel Dosimetry Roster */}
        {activeTab === 'roster' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{
              background: 'rgba(56, 189, 248, 0.08)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              borderRadius: '6px',
              padding: '9px 14px',
              fontSize: '0.79rem',
              color: '#cbd5e1'
            }}>
              <strong style={{ color: 'var(--color-primary)' }}>Illustrative Sample Dosimetry Roster:</strong>{' '}
              Non-operational demonstration records for evaluating ALARA &amp; statutory thresholds across jurisdictions. Use the Dose Record Injector tab to simulate exposure scenarios.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '16px' }}>
            {workers.map(w => {
              const statusT = getALARAStatus(w.doseTEDE, activeLimits.TEDE);
              const statusL = getALARAStatus(w.doseLDE, activeLimits.LDE);
              const statusS = getALARAStatus(w.doseSDE, activeLimits.SDE);

              const rT = w.doseTEDE / activeLimits.TEDE;
              const rL = w.doseLDE / activeLimits.LDE;
              const rS = w.doseSDE / activeLimits.SDE;
              const worstRatio = Math.max(rT, rL, rS);

              let cardBorder = '1px solid var(--color-border)';
              if (worstRatio >= 1.0) cardBorder = '1px solid #ef4444';
              else if (worstRatio >= 0.3) cardBorder = '1px solid #f97316';

              return (
                <div
                  key={w.id}
                  style={{
                    backgroundColor: 'rgba(5, 10, 18, 0.7)',
                    borderRadius: '8px',
                    padding: '18px',
                    border: cardBorder,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.3)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #1e293b', paddingBottom: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{ backgroundColor: '#1e293b', color: 'var(--color-primary)', width: '38px', height: '38px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '1.1rem', border: '1px solid #334155' }}>
                        {w.name.charAt(0)}
                      </div>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#fff' }}>{w.name}</h3>
                        <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>ID: {w.id} | Department: {w.department}</span>
                      </div>
                    </div>

                    {worstRatio >= 1.0 ? (
                      <span className="hud-badge hud-badge-danger">EXPOSURE VIOLATION</span>
                    ) : worstRatio >= 0.3 ? (
                      <span className="hud-badge hud-badge-accent">ALARA TIER II</span>
                    ) : (
                      <span className="hud-badge hud-badge-success">NORMAL</span>
                    )}
                  </div>

                  {/* Progress Meters */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    
                    {/* TEDE */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '4px' }}>
                        <span style={{ fontWeight: 600, color: '#cbd5e1' }}>Whole Body (TEDE)</span>
                        <span>
                          {w.doseTEDE.toFixed(2)} / {activeLimits.TEDE.toFixed(2)} mSv &nbsp;|&nbsp;{' '}
                          <span className={`hud-badge ${statusT.badgeClass}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                            {statusT.pct} ({statusT.text})
                          </span>
                        </span>
                      </div>
                      <div style={{ height: '6px', width: '100%', backgroundColor: '#1e293b', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, (w.doseTEDE / activeLimits.TEDE) * 100)}%`, backgroundColor: statusT.color, transition: 'all 0.5s ease' }}></div>
                      </div>
                    </div>

                    {/* LDE */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '4px' }}>
                        <span style={{ fontWeight: 600, color: '#cbd5e1' }}>Lens of Eye (LDE)</span>
                        <span>
                          {w.doseLDE.toFixed(2)} / {activeLimits.LDE.toFixed(2)} mSv &nbsp;|&nbsp;{' '}
                          <span className={`hud-badge ${statusL.badgeClass}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                            {statusL.pct} ({statusL.text})
                          </span>
                        </span>
                      </div>
                      <div style={{ height: '6px', width: '100%', backgroundColor: '#1e293b', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, (w.doseLDE / activeLimits.LDE) * 100)}%`, backgroundColor: statusL.color, transition: 'all 0.5s ease' }}></div>
                      </div>
                    </div>

                    {/* SDE */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '4px' }}>
                        <span style={{ fontWeight: 600, color: '#cbd5e1' }}>Extremities / Skin (SDE)</span>
                        <span>
                          {w.doseSDE.toFixed(2)} / {activeLimits.SDE.toFixed(2)} mSv &nbsp;|&nbsp;{' '}
                          <span className={`hud-badge ${statusS.badgeClass}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                            {statusS.pct} ({statusS.text})
                          </span>
                        </span>
                      </div>
                      <div style={{ height: '6px', width: '100%', backgroundColor: '#1e293b', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, (w.doseSDE / activeLimits.SDE) * 100)}%`, backgroundColor: statusS.color, transition: 'all 0.5s ease' }}></div>
                      </div>
                    </div>

                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}

        {/* TAB 2: NL ANVS / Bbs & Rbs Radiotoxicity Equivalent (Re_inh) & Lab Classification */}
        {activeTab === 'bbs_lab' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{
              background: 'rgba(249, 115, 22, 0.08)',
              border: '1px solid rgba(249, 115, 22, 0.3)',
              borderRadius: '8px',
              padding: '12px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#fb923c' }}>
                  {bbsLang === 'nl'
                    ? 'Nederlandse ANVS / Bbs Radiotoxiciteitsequivalent (Re_inh) & Labclassificatie'
                    : 'Netherlands ANVS / Bbs Radiotoxicity Equivalent (Re_inh) & Radionuclide Lab Classifier'}
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: '0.80rem', color: '#cbd5e1' }}>
                  {bbsLang === 'nl'
                    ? 'Berekent 1 Re_inh = 1 Sv / e_inh(50) uit ICRP-inhalatiecoëfficiënten en bepaalt de vereiste Bbs/Rbs open-bron laboratoriumklasse (D ≤ 0,2; C ≤ 20; B ≤ 2.000 Re_inh).'
                    : 'Computes 1 Re_inh = 1 Sv / e_inh(50) from ICRP inhalation dose coefficients and assigns Dutch Bbs/Rbs open-source laboratory tiers (D-Lab ≤ 0.2, C-Lab ≤ 20, B-Lab ≤ 2,000 Re_inh).'}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${bbsLang === 'nl' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ fontSize: '0.74rem', padding: '4px 10px', fontWeight: 700 }}
                  onClick={() => setBbsLang(prev => (prev === 'en' ? 'nl' : 'en'))}
                  title="Toggle NL / EN statutory headings, zone labels & compliance dossier language"
                >
                  {bbsLang === 'nl' ? 'NL / EN: Nederlands' : 'NL / EN: English'}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${examMode ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ fontSize: '0.74rem', padding: '4px 10px', fontWeight: 700 }}
                  onClick={() => {
                    setExamMode(prev => !prev);
                    setExamResult(null);
                  }}
                  title="Hide calculated lab tier, mixture hold time & MID answers for TU Delft Level 4A self-testing"
                >
                  {examMode
                    ? bbsLang === 'nl' ? 'Oefenmodus Sluiten' : 'Exit Level 4A Exam Mode'
                    : bbsLang === 'nl' ? 'Niveau 4A Oefentoets' : 'Level 4A Exam Mode'}
                </button>
                <VerificationBadge testId="VTEST-61" label="NL Bbs / Rbs Re_inh" />
              </div>
            </div>

            {examMode && (
              <div
                style={{
                  background: 'rgba(14, 116, 144, 0.14)',
                  border: '1px solid rgba(56, 189, 248, 0.45)',
                  borderRadius: '8px',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#38bdf8' }}>
                  {bbsLang === 'nl'
                    ? 'TU Delft Niveau 4A Oefentoets — Beantwoord zelf voordat de uitkomsten worden getoond'
                    : 'TU Delft Level 4A Blind Exam Mode — Enter your derived statutory answers to unlock live solutions'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', alignItems: 'end' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.73rem' }}>
                      1. {bbsLang === 'nl' ? 'Vereiste Labklasse (enkele nuclide)' : 'Single-Nuclide Lab Class'}
                    </label>
                    <select className="form-control" value={examGuessTier} onChange={e => setExamGuessTier(e.target.value)}>
                      <option value="D-Laboratory">D-Laboratory</option>
                      <option value="C-Laboratory">C-Laboratory</option>
                      <option value="B-Laboratory">B-Laboratory</option>
                      <option value="A-Class / Special ANVS License">A-Class / Special ANVS License</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.73rem' }}>
                      2. {bbsLang === 'nl' ? 'Vervaltijd Mengsel (dagen)' : 'Mixture Hold Time to Exempt (days)'}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      className="form-control"
                      placeholder={bbsMixtureResult.decayTimeToExemptDays === null ? 'COVRA (-1)' : 'e.g. 76.9'}
                      value={examGuessHoldDays}
                      onChange={e => setExamGuessHoldDays(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.73rem' }}>
                      3. {bbsLang === 'nl' ? 'ANVS Terreingrens MID Oordeel' : 'ANVS Site-Boundary MID Verdict'}
                    </label>
                    <select className="form-control" value={examGuessMidOk} onChange={e => setExamGuessMidOk(e.target.value as 'PASS' | 'EXCEEDED')}>
                      <option value="PASS">Compliant (&le; 0.1 mSv/yr)</option>
                      <option value="EXCEEDED">Exceeds MID (&gt; 0.1 mSv/yr)</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ height: '36px', fontWeight: 700 }}
                    onClick={() => {
                      const expectedHold = bbsMixtureResult.decayTimeToExemptDays;
                      const guessHold = parseFloat(examGuessHoldDays);
                      let holdOk = false;
                      if (expectedHold === null) {
                        holdOk = guessHold < 0;
                      } else if (expectedHold === 0) {
                        holdOk = Number.isFinite(guessHold) && Math.abs(guessHold) <= 0.1;
                      } else if (Number.isFinite(guessHold)) {
                        holdOk = Math.abs(guessHold - expectedHold) / expectedHold <= 0.05;
                      }
                      const expectedMidVerdict = anvsMidResult.isBelowMID ? 'PASS' : 'EXCEEDED';
                      setExamResult({
                        tierOk: examGuessTier === bbsLabResult.labClass,
                        holdOk,
                        midOk: examGuessMidOk === expectedMidVerdict
                      });
                    }}
                  >
                    Grade My Level 4A Solution
                  </button>
                </div>
                {examResult && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '0.78rem', fontFamily: 'var(--font-mono)' }}>
                    <span style={{ color: examResult.tierOk ? '#34d399' : '#f87171', fontWeight: 700 }}>
                      1) Lab Tier: {examResult.tierOk ? 'PASS' : `FAIL (Expected ${bbsLabResult.labClass})`}
                    </span>
                    <span style={{ color: examResult.holdOk ? '#34d399' : '#f87171', fontWeight: 700 }}>
                      2) Hold Time (&plusmn;5%): {examResult.holdOk ? 'PASS' : `FAIL (Expected ${bbsMixtureResult.decayTimeToExemptDays === null ? 'COVRA / -1' : `${bbsMixtureResult.decayTimeToExemptDays.toFixed(1)} d`})`}
                    </span>
                    <span style={{ color: examResult.midOk ? '#34d399' : '#f87171', fontWeight: 700 }}>
                      3) ANVS MID: {examResult.midOk ? 'PASS' : `FAIL (Expected ${anvsMidResult.isBelowMID ? 'Compliant' : 'Exceeds MID'})`}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
              {/* Controls */}
              <div style={{
                background: 'rgba(5, 10, 18, 0.72)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
                padding: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Radionuclide</label>
                    <select
                      className="form-control"
                      value={bbsNuclide}
                      onChange={e => setBbsNuclide(e.target.value)}
                    >
                      {bbsNuclidesList.map(n => (
                        <option key={n.symbol} value={n.symbol}>
                          {n.symbol} ({n.name})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Respiratory Type (ICRP)</label>
                    <select
                      className="form-control"
                      value={bbsLungClass}
                      onChange={e => setBbsLungClass(e.target.value as 'F' | 'M' | 'S')}
                    >
                      <option value="F">Type F (Fast — e_inh={selectedBbsSpec.e50InhalByClass_Sv_Bq.F.toExponential(2)} Sv/Bq)</option>
                      <option value="M">Type M (Moderate — e_inh={selectedBbsSpec.e50InhalByClass_Sv_Bq.M.toExponential(2)} Sv/Bq)</option>
                      <option value="S">Type S (Slow — e_inh={selectedBbsSpec.e50InhalByClass_Sv_Bq.S.toExponential(2)} Sv/Bq)</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: '10px' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Handled Activity</label>
                    <input
                      type="number"
                      min="0.001"
                      step="1"
                      className="form-control"
                      value={bbsActivity}
                      onChange={e => setBbsActivity(Math.max(0.0001, parseFloat(e.target.value) || 0.0001))}
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.76rem' }}>Unit</label>
                    <select
                      className="form-control"
                      value={bbsActivityUnit}
                      onChange={e => setBbsActivityUnit(e.target.value as 'kBq' | 'MBq' | 'GBq')}
                    >
                      <option value="kBq">kBq</option>
                      <option value="MBq">MBq</option>
                      <option value="GBq">GBq</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>
                    Operation / Containment Factor (f_hand)
                  </label>
                  <select
                    className="form-control"
                    value={bbsHandlingFactor}
                    onChange={e => setBbsHandlingFactor(parseFloat(e.target.value) || 1.0)}
                  >
                    <option value={0.1}>0.1 — Volatile / Dusty / Dry Powder Dispersion</option>
                    <option value={1}>1.0 — Standard Open Wet Radiochemistry (Reference)</option>
                    <option value={10}>10 — Simple Liquid Handling / Fume Hood Dilution</option>
                    <option value={100}>100 — Enclosed Vial Storage (Reference Only)</option>
                  </select>
                </div>

                <div style={{
                  fontSize: '0.76rem',
                  color: '#94a3b8',
                  background: 'rgba(0,0,0,0.35)',
                  padding: '9px 12px',
                  borderRadius: '6px',
                  fontFamily: 'var(--font-mono)'
                }}>
                  e_inh(50) [Type {bbsLungClass}]: <strong style={{ color: '#e2e8f0' }}>{selectedEInh50.toExponential(3)} Sv/Bq</strong><br />
                  Total Activity A: <strong style={{ color: '#e2e8f0' }}>{bbsActivityBq.toExponential(3)} Bq</strong>
                </div>
              </div>

              {/* Computed Re_inh & Lab Tier */}
              <div style={{
                background: 'rgba(5, 10, 18, 0.72)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
                padding: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div className="hud-card" style={{ padding: '10px 12px' }}>
                    <span className="hud-metric-label">1 Re_inh EQUIVALENT</span>
                    <span className="hud-metric-value" style={{ fontSize: '1.25rem', color: 'var(--color-primary)' }}>
                      {formatBqReadable(bbsLabResult.oneReInh_Bq)}
                    </span>
                    <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                      {bbsLabResult.oneReInh_Bq.toExponential(2)} Bq = 1 Sv inh.
                    </span>
                  </div>

                  <div className="hud-card" style={{ padding: '10px 12px' }}>
                    <span className="hud-metric-label">EFFECTIVE DEMAND (Re_inh)</span>
                    <span className="hud-metric-value" style={{ fontSize: '1.25rem', color: '#fb923c' }}>
                      {bbsLabResult.reInhEffective >= 0.01
                        ? bbsLabResult.reInhEffective.toFixed(3)
                        : bbsLabResult.reInhEffective.toExponential(2)} Re_inh
                    </span>
                    <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                      Nominal: {bbsLabResult.reInhNominal >= 0.01 ? bbsLabResult.reInhNominal.toFixed(3) : bbsLabResult.reInhNominal.toExponential(2)} Re_inh
                    </span>
                  </div>
                </div>

                <div style={{
                  background: 'rgba(0,0,0,0.4)',
                  border: `1px solid ${bbsLabResult.reInhEffective > 2000 ? '#ef4444' : bbsLabResult.reInhEffective > 20 ? '#f59e0b' : '#10b981'}`,
                  borderRadius: '6px',
                  padding: '12px 14px'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      <span style={{ fontSize: '0.70rem', color: '#94a3b8', textTransform: 'uppercase', display: 'block' }}>
                        {bbsLang === 'nl' ? 'VEREISTE NEDERLANDSE BBS / RBS LABKLASSE' : 'REQUIRED DUTCH BBS / RBS LABORATORY TIER'}
                      </span>
                      <strong style={{ fontSize: '1.1rem', color: '#fff' }}>
                        {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                          ? bbsLang === 'nl' ? 'Verborgen (Oefentoets — Dien antwoord in)' : 'Locked (Exam Mode — Submit answer above)'
                          : bbsLabResult.labClass}
                      </strong>
                    </div>
                    <span className={`hud-badge ${bbsLabResult.reInhEffective > 2000 ? 'hud-badge-danger' : bbsLabResult.reInhEffective > 20 ? 'hud-badge-warning' : 'hud-badge-success'}`}>
                      {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                        ? 'Exam Lock'
                        : bbsLabResult.zoneClassification}
                    </span>
                  </div>

                  <div style={{ marginTop: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', color: '#cbd5e1', marginBottom: '4px' }}>
                      <span>
                        {bbsLang === 'nl'
                          ? `Benutting klassegrens (${bbsLabResult.maxLabLimitReInh} Re_inh max)`
                          : `Tier Ceiling Utilization (${bbsLabResult.maxLabLimitReInh} Re_inh max)`}
                      </span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                          ? '--%'
                          : `${Math.min(999, bbsLabResult.utilizationPct).toFixed(1)}%`}
                      </span>
                    </div>
                    <div style={{ height: '6px', width: '100%', background: '#1e293b', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                          ? '0%'
                          : `${Math.min(100, bbsLabResult.utilizationPct)}%`,
                        background: bbsLabResult.reInhEffective > 2000 ? '#ef4444' : bbsLabResult.reInhEffective > 20 ? '#f59e0b' : '#10b981'
                      }} />
                    </div>
                  </div>
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                      <th style={{ padding: '5px 8px' }}>Lab Tier</th>
                      <th style={{ padding: '5px 8px' }}>Effective Ceiling</th>
                      <th style={{ padding: '5px 8px' }}>Zone (Bbs)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '5px 8px', color: '#e2e8f0', fontWeight: 600 }}>D-Laboratory</td>
                      <td style={{ padding: '5px 8px', fontFamily: 'monospace' }}>&le; 0.2 Re_inh</td>
                      <td style={{ padding: '5px 8px', color: '#94a3b8' }}>Bewaakte zone</td>
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '5px 8px', color: '#e2e8f0', fontWeight: 600 }}>C-Laboratory</td>
                      <td style={{ padding: '5px 8px', fontFamily: 'monospace' }}>&le; 20 Re_inh</td>
                      <td style={{ padding: '5px 8px', color: '#94a3b8' }}>Bewaakte zone</td>
                    </tr>
                    <tr>
                      <td style={{ padding: '5px 8px', color: '#e2e8f0', fontWeight: 600 }}>B-Laboratory</td>
                      <td style={{ padding: '5px 8px', fontFamily: 'monospace' }}>&le; 2,000 Re_inh</td>
                      <td style={{ padding: '5px 8px', color: '#94a3b8' }}>Gecontroleerde zone</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bbs Bijlage 3 Exemption & Decay-in-Storage Panel */}
            <div style={{
              background: 'rgba(5, 10, 18, 0.72)',
              border: '1px solid var(--color-border)',
              borderRadius: '8px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '1.0rem', color: '#38bdf8' }}>
                    NL Bbs Bijlage 3 / EU Euratom Annex VII Exemption &amp; Decay-in-Storage Check
                  </h4>
                  <p style={{ margin: '3px 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                    Evaluates statutory moderate-quantity exemption when A &le; A_ex OR C &le; C_ex (VTEST-62) and estimates hold time for waste release.
                  </p>
                </div>
                <VerificationBadge testId="VTEST-62" label="NL Bbs Bijlage 3" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', alignItems: 'end' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.75rem' }}>Sample / Waste Mass (g)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="10"
                    className="form-control"
                    value={bbsSampleMassG}
                    onChange={e => setBbsSampleMassG(Math.max(0.001, parseFloat(e.target.value) || 0.001))}
                  />
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">ACTIVITY RATIO (A / A_ex)</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.05rem', color: bbsExemption.known && bbsExemption.activityRatio <= 1 ? '#10b981' : '#f59e0b' }}>
                    {bbsExemption.known ? `${bbsExemption.activityRatio >= 0.01 ? bbsExemption.activityRatio.toFixed(2) : bbsExemption.activityRatio.toExponential(2)}×` : 'N/A'}
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    {bbsExemption.known ? `Limit: ${formatBqReadable(bbsExemption.exemptionActivityBq)}` : 'Not in quick table'}
                  </span>
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">CONC. RATIO (C / C_ex)</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.05rem', color: bbsExemption.known && bbsExemption.concentrationRatio <= 1 ? '#10b981' : '#f59e0b' }}>
                    {bbsExemption.known ? `${bbsExemption.concentrationRatio >= 0.01 ? bbsExemption.concentrationRatio.toFixed(2) : bbsExemption.concentrationRatio.toExponential(2)}×` : 'N/A'}
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    {bbsExemption.known ? `${bbsExemption.activityConcentrationBqPerG.toExponential(2)} / ${bbsExemption.exemptionConcBqPerG} Bq/g` : `${bbsExemption.activityConcentrationBqPerG.toExponential(2)} Bq/g`}
                  </span>
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">DECAY-IN-STORAGE HOLD</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.05rem', color: '#38bdf8' }}>
                    {bbsExemption.decayTimeToExemptDays === null
                      ? 'Long-lived / N/A'
                      : bbsExemption.decayTimeToExemptDays === 0
                        ? '0.0 d (Exempt)'
                        : `${bbsExemption.decayTimeToExemptDays >= 3650 ? `${(bbsExemption.decayTimeToExemptDays / 365.25).toFixed(1)} yr` : `${bbsExemption.decayTimeToExemptDays.toFixed(1)} d`}`}
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    Time to reach A_ex or C_ex
                  </span>
                </div>
              </div>

              <div style={{
                padding: '10px 14px',
                borderRadius: '6px',
                background: 'rgba(0,0,0,0.38)',
                border: `1px solid ${bbsExemption.isExempt ? '#10b981' : '#f59e0b'}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px'
              }}>
                <div>
                  <span style={{ fontSize: '0.72rem', color: '#94a3b8', display: 'block' }}>BIJLAGE 3 DISPOSITION ({bbsNuclide})</span>
                  <strong style={{ color: '#fff', fontSize: '0.94rem' }}>{bbsExemption.regulatoryStatus}</strong>
                </div>
                <span className={`hud-badge ${bbsExemption.isExempt ? 'hud-badge-success' : 'hud-badge-warning'}`}>
                  {bbsExemption.isExempt ? 'EXEMPT' : 'ANVS CONTROLLED'}
                </span>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginBottom: '6px' }}>
                  Click any nuclide row to load its Bijlage 3 thresholds into the evaluator:
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.74rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                      <th style={{ padding: '5px 8px' }}>Nuclide</th>
                      <th style={{ padding: '5px 8px' }}>A_ex (Total)</th>
                      <th style={{ padding: '5px 8px' }}>C_ex (Conc.)</th>
                      <th style={{ padding: '5px 8px' }}>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.values(NL_BBS_BIJLAGE3_EXEMPTION_TABLE).map(rec => (
                      <tr
                        key={rec.symbol}
                        onClick={() => setBbsNuclide(rec.symbol)}
                        style={{
                          cursor: 'pointer',
                          borderBottom: '1px solid rgba(255,255,255,0.05)',
                          background: bbsNuclide === rec.symbol ? 'rgba(56, 189, 248, 0.14)' : 'transparent'
                        }}
                      >
                        <td style={{ padding: '5px 8px', fontWeight: 700, color: bbsNuclide === rec.symbol ? '#38bdf8' : '#e2e8f0' }}>{rec.symbol}</td>
                        <td style={{ padding: '5px 8px', fontFamily: 'var(--font-mono)' }}>{formatBqReadable(rec.exemptionActivityBq)}</td>
                        <td style={{ padding: '5px 8px', fontFamily: 'var(--font-mono)' }}>{rec.exemptionConcBqPerG.toExponential(0)} Bq/g</td>
                        <td style={{ padding: '5px 8px', color: '#94a3b8' }}>{rec.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* TU Delft Level 4A / Coordinator Stralingsbescherming Worked Scenarios */}
            <div style={{
              background: 'rgba(5, 10, 18, 0.72)',
              border: '1px solid var(--color-border)',
              borderRadius: '8px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '1.0rem', color: '#fb923c' }}>
                  TU Delft Level 4A / Co&ouml;rdinator Stralingsbescherming Worked Scenarios
                </h4>
                <p style={{ margin: '3px 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                  Load a benchmark teaching scenario to populate Re_inh &amp; Bijlage 3 compliance above, or pipeline directly into decay, shielding, internal dose, or transport modules.
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
                {LEVEL_4A_SCENARIOS.map(sc => (
                  <div
                    key={sc.id}
                    style={{
                      background: 'rgba(15, 23, 42, 0.58)',
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                      borderRadius: '7px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '10px'
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.90rem', color: '#f8fafc' }}>{sc.title}</div>
                      <div style={{ fontSize: '0.73rem', fontFamily: 'var(--font-mono)', color: '#38bdf8', marginTop: '2px' }}>{sc.subtitle}</div>
                      <p style={{ margin: '6px 0 0 0', fontSize: '0.76rem', color: '#94a3b8', lineHeight: 1.45 }}>{sc.notes}</p>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                        onClick={() => {
                          setBbsNuclide(sc.nuclide);
                          setBbsActivity(sc.activity);
                          setBbsActivityUnit(sc.activityUnit);
                          setBbsLungClass(sc.lungClass);
                          setBbsHandlingFactor(sc.handlingFactor);
                          setBbsSampleMassG(sc.sampleMassG);
                          setActiveSource({
                            isotope: sc.nuclide,
                            activityGBq: sc.activityGBq
                          });
                        }}
                      >
                        Apply Preset
                      </button>
                      {sc.pipelines.map(p => (
                        <button
                          key={p.label}
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: '4px 9px', fontSize: '0.73rem' }}
                          onClick={() => {
                            setActiveSource({
                              isotope: sc.nuclide,
                              activityGBq: sc.activityGBq,
                              ...(p.distanceM ? { distanceM: p.distanceM } : {}),
                              ...(p.shieldMaterial ? { shieldMaterial: p.shieldMaterial } : {}),
                              ...(p.shieldThicknessCm !== undefined ? { shieldThicknessCm: p.shieldThicknessCm } : {})
                            });
                            navigate(p.route);
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Multi-Nuclide Mixture & Mixed-Waste Decay-in-Storage (VTEST-63) */}
            <div style={{
              background: 'rgba(5, 10, 18, 0.72)',
              border: '1px solid var(--color-border)',
              borderRadius: '8px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '1.0rem', color: '#38bdf8' }}>
                    Multi-Nuclide Lab Mixture &amp; Mixed-Waste Sum-of-Fractions Solver
                  </h4>
                  <p style={{ margin: '3px 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                    Evaluates combined Bbs &Sigma; Re_inh lab tier, &Sigma; A_i/A_ex,i &amp; &Sigma; C_i/C_ex,i exemption criteria, and bisection decay-in-storage hold time.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <VerificationBadge testId="VTEST-63" label="NL Bbs Mixture" />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                    onClick={() =>
                      setMixtureRows(prev => [
                        ...prev,
                        { id: `mix-${Date.now()}`, symbol: 'Co-60', activityMBq: 1.0, lungClass: 'M', handlingFactor: 1.0 }
                      ])
                    }
                  >
                    + Add Nuclide
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                    onClick={() => {
                      setMixtureRows([
                        { id: 'mix-1', symbol: 'I-131', activityMBq: 20, lungClass: 'F', handlingFactor: 1.0 },
                        { id: 'mix-2', symbol: 'P-32', activityMBq: 10, lungClass: 'M', handlingFactor: 1.0 },
                        { id: 'mix-3', symbol: 'Tc-99m', activityMBq: 50, lungClass: 'F', handlingFactor: 1.0 }
                      ]);
                      setMixtureMassGrams(500);
                    }}
                  >
                    Reset Sample Mix
                  </button>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                      <th style={{ padding: '6px 8px' }}>Nuclide</th>
                      <th style={{ padding: '6px 8px' }}>Activity (MBq)</th>
                      <th style={{ padding: '6px 8px' }}>Resp. Class</th>
                      <th style={{ padding: '6px 8px' }}>f_hand</th>
                      <th style={{ padding: '6px 8px' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mixtureRows.map(row => (
                      <tr key={row.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                        <td style={{ padding: '5px 8px' }}>
                          <select
                            className="form-control"
                            style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                            value={row.symbol}
                            onChange={e =>
                              setMixtureRows(prev => prev.map(r => (r.id === row.id ? { ...r, symbol: e.target.value } : r)))
                            }
                          >
                            {Object.values(NL_BBS_BIJLAGE3_EXEMPTION_TABLE).map(rec => (
                              <option key={rec.symbol} value={rec.symbol}>{rec.symbol}</option>
                            ))}
                          </select>
                        </td>
                        <td style={{ padding: '5px 8px' }}>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            className="form-control"
                            style={{ padding: '4px 8px', fontSize: '0.78rem', width: '110px' }}
                            value={row.activityMBq}
                            onChange={e =>
                              setMixtureRows(prev =>
                                prev.map(r =>
                                  r.id === row.id ? { ...r, activityMBq: Math.max(0, parseFloat(e.target.value) || 0) } : r
                                )
                              )
                            }
                          />
                        </td>
                        <td style={{ padding: '5px 8px' }}>
                          <select
                            className="form-control"
                            style={{ padding: '4px 8px', fontSize: '0.78rem', width: '80px' }}
                            value={row.lungClass}
                            onChange={e =>
                              setMixtureRows(prev =>
                                prev.map(r => (r.id === row.id ? { ...r, lungClass: e.target.value as 'F' | 'M' | 'S' } : r))
                              )
                            }
                          >
                            <option value="F">F</option>
                            <option value="M">M</option>
                            <option value="S">S</option>
                          </select>
                        </td>
                        <td style={{ padding: '5px 8px' }}>
                          <select
                            className="form-control"
                            style={{ padding: '4px 8px', fontSize: '0.78rem', width: '90px' }}
                            value={row.handlingFactor}
                            onChange={e =>
                              setMixtureRows(prev =>
                                prev.map(r =>
                                  r.id === row.id ? { ...r, handlingFactor: parseFloat(e.target.value) || 1.0 } : r
                                )
                              )
                            }
                          >
                            <option value={0.1}>0.1</option>
                            <option value={1}>1.0</option>
                            <option value={10}>10</option>
                            <option value={100}>100</option>
                          </select>
                        </td>
                        <td style={{ padding: '5px 8px' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={mixtureRows.length <= 1}
                            style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                            onClick={() => setMixtureRows(prev => prev.filter(r => r.id !== row.id))}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.74rem' }}>Total Mixture Mass (g)</label>
                  <input
                    type="number"
                    min="0.1"
                    step="50"
                    className="form-control"
                    value={mixtureMassGrams}
                    onChange={e => setMixtureMassGrams(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
                  />
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">&Sigma; Re_inh {bbsLang === 'nl' ? 'MENGSELKLASSE' : 'MIXED LAB TIER'}</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.0rem', color: '#fb923c' }}>
                    {bbsMixtureResult.labClass}
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    {bbsMixtureResult.sumReInhEffective >= 0.01 ? bbsMixtureResult.sumReInhEffective.toFixed(3) : bbsMixtureResult.sumReInhEffective.toExponential(2)} Re_inh
                  </span>
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">{bbsLang === 'nl' ? 'SOM-VAN-FRACTIES' : 'SUM-OF-FRACTIONS'} (&Sigma; A/A_ex)</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.0rem', color: bbsMixtureResult.sumActivityFraction <= 1 ? '#10b981' : '#f59e0b' }}>
                    {bbsMixtureResult.sumActivityFraction.toFixed(2)}×
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    &Sigma; C/C_ex: {bbsMixtureResult.sumConcentrationFraction.toFixed(2)}×
                  </span>
                </div>
                <div className="hud-card" style={{ padding: '10px 12px' }}>
                  <span className="hud-metric-label">{bbsLang === 'nl' ? 'VERVALTIJD TOT VRIJSTELLING' : 'MIXED-WASTE CLEARANCE HOLD'}</span>
                  <span className="hud-metric-value" style={{ fontSize: '1.0rem', color: bbsMixtureResult.requiresCovraLongTermDisposal ? '#ef4444' : '#38bdf8' }}>
                    {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                      ? bbsLang === 'nl' ? 'Verborgen (Oefentoets)' : 'Locked (Exam Mode)'
                      : bbsMixtureResult.decayTimeToExemptDays === null
                        ? 'COVRA Disposal'
                        : bbsMixtureResult.decayTimeToExemptDays === 0
                          ? '0.0 d (Exempt)'
                          : `${bbsMixtureResult.decayTimeToExemptDays.toFixed(1)} d`}
                  </span>
                  <span style={{ fontSize: '0.70rem', color: '#94a3b8' }}>
                    {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                      ? 'Solve Σ A_i/A_ex,i = 1 above'
                      : `${bbsLang === 'nl' ? 'Bepalend bij vrijgave' : 'Governs at clearance'}: ${bbsMixtureResult.governingNuclideAtClearance}`}
                  </span>
                </div>
              </div>
            </div>

            {/* ANVS Site-Boundary MID Calculator (VTEST-65) & NL <-> EN Glossary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
              <div style={{
                background: 'rgba(5, 10, 18, 0.72)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
                padding: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '1.0rem', color: '#10b981' }}>
                      {bbsLang === 'nl'
                        ? 'ANVS Terreingrens MID (≤ 0,1 mSv/jaar) Vergunningstoets'
                        : 'ANVS Site-Boundary MID (≤ 0.1 mSv/yr) Permit Calculator'}
                    </h4>
                    <p style={{ margin: '3px 0 0 0', fontSize: '0.77rem', color: '#94a3b8' }}>
                      {bbsLang === 'nl'
                        ? 'Berekent de jaarlijkse Maximaal Individuele Dosis (MID) op de terreingrens op basis van belasting, gebruiksfactor (U) en verblijfsfactor (T).'
                        : 'Computes annual Maximaal Individuele Dosis (MID) at facility terrain boundary from workload, use (U), and occupancy (T).'}
                    </p>
                  </div>
                  <VerificationBadge testId="VTEST-65" label="ANVS MID" />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Rate @ 1m (&mu;Sv/h)</label>
                    <input type="number" min="0" step="10" className="form-control" value={midRateAt1mUSvHr} onChange={e => setMidRateAt1mUSvHr(Math.max(0, parseFloat(e.target.value) || 0))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Fence Dist. (m)</label>
                    <input type="number" min="0.5" step="1" className="form-control" value={midFenceDistM} onChange={e => setMidFenceDistM(Math.max(0.5, parseFloat(e.target.value) || 0.5))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Hours / Year</label>
                    <input type="number" min="0" max="8760" step="100" className="form-control" value={midAnnualHours} onChange={e => setMidAnnualHours(Math.max(0, parseFloat(e.target.value) || 0))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Use Factor U (0–1)</label>
                    <input type="number" min="0" max="1" step="0.05" className="form-control" value={midUseFactor} onChange={e => setMidUseFactor(Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Occupancy T (0–1)</label>
                    <input type="number" min="0" max="1" step="0.05" className="form-control" value={midOccupancyT} onChange={e => setMidOccupancyT(Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '0.72rem' }}>Shield Trans. (0–1)</label>
                    <input type="number" min="0.0001" max="1" step="0.01" className="form-control" value={midShieldTrans} onChange={e => setMidShieldTrans(Math.min(1, Math.max(0.0001, parseFloat(e.target.value) || 0.0001)))} />
                  </div>
                </div>

                <div style={{
                  background: 'rgba(0,0,0,0.4)',
                  border: `1px solid ${anvsMidResult.isBelowTriviality ? '#10b981' : anvsMidResult.isBelowMID ? '#38bdf8' : '#ef4444'}`,
                  borderRadius: '6px',
                  padding: '10px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '8px'
                }}>
                  <div>
                    <span style={{ fontSize: '0.70rem', color: '#94a3b8', display: 'block' }}>
                      {bbsLang === 'nl' ? 'JAARLIJKSE TERREINGRENS MID' : 'ANNUAL SITE-BOUNDARY MID'}
                    </span>
                    <strong style={{ fontSize: '1.1rem', color: '#fff', fontFamily: 'var(--font-mono)' }}>
                      {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                        ? bbsLang === 'nl' ? 'Verborgen (Oefentoets)' : 'Locked (Exam Mode)'
                        : `${anvsMidResult.midMSvPerYr.toFixed(4)} mSv/yr (${anvsMidResult.midUSvPerYr.toFixed(1)} µSv/yr)`}
                    </strong>
                    <span style={{ fontSize: '0.74rem', color: '#cbd5e1', display: 'block', marginTop: '2px' }}>
                      {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                        ? 'Compute MID ≤ 0.1 mSv/yr above to unlock'
                        : anvsMidResult.statusLabel}
                    </span>
                  </div>
                  <span className={`hud-badge ${anvsMidResult.isBelowMID ? 'hud-badge-success' : 'hud-badge-danger'}`}>
                    {examMode && !(examResult?.tierOk && examResult?.holdOk && examResult?.midOk)
                      ? 'Exam Lock'
                      : `${anvsMidResult.utilizationPctOfMID.toFixed(1)}% OF MID`}
                  </span>
                </div>

                <GumUncertaintyPanel
                  title={bbsLang === 'nl' ? 'ANVS MID GUM (k = 2) Onzekerheidsmarge' : 'ANVS Site-Boundary MID GUM (k = 2) Guard-Band'}
                  nominalValue={anvsMidResult.midMSvPerYr}
                  unit="mSv/yr"
                  complianceLimit={{ value: 0.1, label: 'ANVS MID (0.1 mSv/yr)' }}
                  factors={[
                    { id: 'rate', label: 'Reference Dose Rate @ 1 m', defaultStdPct: 5.0, maxPct: 20 },
                    { id: 'dist', label: 'Fence Standoff (1/r²)', defaultStdPct: 2.0, sensitivity: 2.0, maxPct: 15 },
                    { id: 'ut', label: 'Workload / Occupancy (U·T)', defaultStdPct: 10.0, maxPct: 25 }
                  ]}
                />
              </div>

              <div style={{
                background: 'rgba(5, 10, 18, 0.72)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
                padding: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}>
                <h4 style={{ margin: 0, fontSize: '1.0rem', color: 'var(--color-primary)' }}>
                  NL Bbs &harr; EN Statutory Terminology Cross-Reference
                </h4>
                <details open>
                  <summary style={{ cursor: 'pointer', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '8px' }}>
                    Core Dutch Radiation Protection Terms (Level 4A / ANVS)
                  </summary>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.73rem' }}>
                    <tbody>
                      {[
                        ['Stralingsbeschermingsdeskundige (SBD)', 'Qualified Radiation Protection Expert (ACD / CD)'],
                        ['Toezichthoudend Medewerker (TMS)', 'Radiation Safety Officer / Local Supervisor (Level 4A/5B)'],
                        ['Radiotoxisch equivalent (Re_inh)', 'Activity yielding 1 Sv committed inhalation dose (1 Sv / e_inh)'],
                        ['Vrijstellingsgrens (Bijlage 3)', 'EU/NL statutory exemption limit (A_ex or C_ex)'],
                        ['Registratie- / Vergunningplicht', 'ANVS notification/registration vs. full license'],
                        ['Bewaakte / Gecontroleerde zone', 'Supervised (&gt;1 mSv/yr) / Controlled (&gt;6 mSv/yr) Zone'],
                        ['Maximaal Individuele Dosis (MID)', 'Annual terrain-boundary public dose limit (0.1 mSv/yr)'],
                        ['Verwaarloosbaarheidsgrens', 'Triviality screening level (10 &mu;Sv/yr effective)'],
                        ['Open / Ingekapselde bron', 'Unsealed dispersible vs. ISO 2919 sealed capsule'],
                        ['COVRA', 'Dutch Central Organization for Radioactive Waste']
                      ].map(([nlTerm, enDesc]) => (
                        <tr key={nlTerm} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <td style={{ padding: '4px 6px', fontWeight: 700, color: '#e2e8f0' }}>{nlTerm}</td>
                          <td style={{ padding: '4px 6px', color: '#94a3b8' }} dangerouslySetInnerHTML={{ __html: enDesc }} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Exposure Record Injector Terminal */}
        {activeTab === 'injector' && (
          <div style={{ maxWidth: '640px', background: 'rgba(5, 10, 18, 0.7)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--color-primary)' }}>
                Simulated Exposure Record Injector
              </h3>
              <p style={{ fontSize: '0.85rem', color: '#94a3b8', margin: '4px 0 0 0' }}>
                Use this testing terminal to inject hypothetical dosimeter readings directly into a worker file to verify regulatory breach thresholds and internal ALARA alarms.
              </p>
            </div>

            <div className="form-group">
              <label className="form-label">Target Personnel</label>
              <select className="form-control" value={targetWorker} onChange={e => setTargetWorker(e.target.value)}>
                {workers.map(w => <option key={w.id} value={w.id}>{w.name} ({w.id}) - {w.department}</option>)}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Anatomical Target Profile</label>
              <select className="form-control" value={doseType} onChange={e => setDoseType(e.target.value as 'TEDE' | 'LDE' | 'SDE')}>
                <option value="TEDE">Whole Body Deep Dose Equivalent (TEDE)</option>
                <option value="LDE">Lens of Eye Dose Equivalent (LDE)</option>
                <option value="SDE">Skin / Extremities Shallow Dose (SDE)</option>
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Recorded Dose Increment (mSv)</label>
              <input
                type="number"
                min="0.1"
                step="0.5"
                className="form-control"
                value={doseAmount}
                onChange={e => setDoseAmount(e.target.value)}
                placeholder="e.g. 2.5"
              />
            </div>

            <button
              className="btn btn-primary"
              style={{ padding: '10px 16px', fontWeight: 'bold', marginTop: '6px' }}
              onClick={handleInjectDose}
            >
              Inject Exposure Record Into Personnel File
            </button>
          </div>
        )}

        {/* TAB 3: Regulatory Standards Matrix & Emergency/PSE/Fetal Calculators */}
        {activeTab === 'standards' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ background: 'rgba(5, 10, 18, 0.7)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <h3 style={{ margin: 0, color: 'var(--color-primary)', fontSize: '1.15rem' }}>
                    {allFrameworks.length}-Regime International &amp; Federal Radiation Protection Concordance Matrix
                  </h3>
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.82rem', color: '#94a3b8' }}>
                    Click any regime header or use the top selector to switch the active enforcement framework across the application.
                  </p>
                </div>
                <span className="hud-badge hud-badge-accent">{currentFramework.flagEmoji} Active: {currentFramework.shortCode}</span>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #334155', background: 'rgba(0,0,0,0.4)', color: '#94a3b8', textAlign: 'left' }}>
                      <th style={{ padding: '10px 12px' }}>Statutory Dose Limit / Action Level</th>
                      {allFrameworks.map(f => (
                        <th
                          key={f.id}
                          onClick={() => setFrameworkId(f.id)}
                          style={{
                            padding: '10px 12px',
                            cursor: 'pointer',
                            color: f.id === frameworkId ? '#00e5ff' : '#e2e8f0',
                            background: f.id === frameworkId ? 'rgba(0, 229, 255, 0.1)' : 'transparent',
                            borderBottom: f.id === frameworkId ? '2px solid #00e5ff' : 'none'
                          }}
                        >
                          {f.flagEmoji} {f.shortCode}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Occupational Whole Body (TEDE / yr)</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace', fontWeight: 600, color: f.id === frameworkId ? '#00e5ff' : '#f59e0b' }}>
                          {f.limits.occupationalAnnualEffective_mSv} mSv ({f.limits.occupationalAnnualEffective_mSv / 10} rem)
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Lens of the Eye (LDE / yr)</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace', color: f.limits.lensOfEyeAnnual_mSv <= 20 ? '#10b981' : '#cbd5e1' }}>
                          {f.limits.lensOfEyeAnnual_mSv} mSv
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Skin &amp; Extremities (SDE / yr)</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace' }}>
                          {f.limits.skinAndExtremitiesAnnual_mSv} mSv
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Embryo / Fetus (Declared Pregnant Worker)</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace', color: '#38bdf8' }}>
                          {f.limits.embryoFetusDeclared_mSv} mSv
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Public Individual (Annual Limit)</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace' }}>
                          {f.limits.publicAnnualEffective_mSv} mSv
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Emergency — Critical Property / Infrastructure</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace', color: '#f97316' }}>
                          {f.limits.emergencyProperty_mSv} mSv
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td style={{ padding: '9px 12px', fontWeight: 'bold', color: '#fff' }}>Emergency — Life-Saving / Large Population</td>
                      {allFrameworks.map(f => (
                        <td key={f.id} style={{ padding: '9px 12px', fontFamily: 'monospace', color: '#ef4444', fontWeight: 700 }}>
                          {f.limits.emergencyLifeSaving_mSv} mSv
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              <div style={{ background: 'rgba(0, 229, 255, 0.06)', border: '1px solid rgba(0, 229, 255, 0.25)', padding: '10px 14px', borderRadius: '6px', fontSize: '0.8rem', color: '#cbd5e1' }}>
                <strong style={{ color: '#00e5ff' }}>{currentFramework.shortCode} Operational Guidance: </strong>
                {currentFramework.turnBackGuidanceNotes}
              </div>
            </div>

            {/* Interactive Emergency Turn-Back, Planned Special Exposure (PSE) & Fetal Budget Calculators */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '16px' }}>
              {/* Card 1: Emergency Turn-Back Stay-Time & Special Exposure */}
              <div style={{ background: 'rgba(5, 10, 18, 0.7)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <h4 style={{ margin: 0, color: '#00e5ff', fontSize: '1rem' }}>
                  Emergency Turn-Back Stay-Time &amp; Special Exposure Budget
                </h4>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Field Rate (mSv/h):</label>
                    <input
                      type="number"
                      step="5"
                      min="0.1"
                      className="form-control"
                      value={calcFieldRateMSvHr}
                      onChange={e => setCalcFieldRateMSvHr(Math.max(0.01, parseFloat(e.target.value) || 1))}
                      style={{ fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Prior YTD Dose (mSv):</label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      className="form-control"
                      value={calcPriorAnnualMSv}
                      onChange={e => setCalcPriorAnnualMSv(Math.max(0, parseFloat(e.target.value) || 0))}
                      style={{ fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Prior Lifetime PSE (mSv):</label>
                    <input
                      type="number"
                      step="10"
                      min="0"
                      className="form-control"
                      value={calcPriorLifetimePSE_mSv}
                      onChange={e => setCalcPriorLifetimePSE_mSv(Math.max(0, parseFloat(e.target.value) || 0))}
                      style={{ fontSize: '0.84rem' }}
                    />
                  </div>
                </div>

                {(() => {
                  const remAnnual = Math.max(0, activeLimits.TEDE - calcPriorAnnualMSv);
                  const stayRoutineMin = (remAnnual / calcFieldRateMSvHr) * 60.0;
                  const stayPropertyMin = (currentFramework.limits.emergencyProperty_mSv / calcFieldRateMSvHr) * 60.0;
                  const stayLifeMin = (currentFramework.limits.emergencyLifeSaving_mSv / calcFieldRateMSvHr) * 60.0;
                  const pseRemLifetime = Math.max(0, 250.0 - calcPriorLifetimePSE_mSv);
                  const pseAllowedYear = Math.min(50.0, pseRemLifetime);
                  const isUsFramework = frameworkId === 'US_NRC' || frameworkId === 'DOE_835';

                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: '3px solid #10b981' }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>Routine Stay-Time ({remAnnual.toFixed(1)} mSv left)</span>
                        <strong style={{ color: '#10b981', fontSize: '0.95rem', fontFamily: 'monospace' }}>{stayRoutineMin.toFixed(1)} min ({(stayRoutineMin / 60).toFixed(2)} h)</strong>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: '3px solid #f97316' }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>Property Protection ({currentFramework.limits.emergencyProperty_mSv} mSv)</span>
                        <strong style={{ color: '#f97316', fontSize: '0.95rem', fontFamily: 'monospace' }}>{stayPropertyMin.toFixed(1)} min ({(stayPropertyMin / 60).toFixed(2)} h)</strong>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: '3px solid #ef4444' }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>Life-Saving Ceiling ({currentFramework.limits.emergencyLifeSaving_mSv} mSv)</span>
                        <strong style={{ color: '#ef4444', fontSize: '0.95rem', fontFamily: 'monospace' }}>{stayLifeMin.toFixed(1)} min ({(stayLifeMin / 60).toFixed(2)} h)</strong>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: '3px solid #38bdf8' }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>
                          {isUsFramework ? '10 CFR 20.1206 PSE Remaining' : 'US 10 CFR 20.1206 PSE Ref.'}
                        </span>
                        <strong style={{ color: '#38bdf8', fontSize: '0.95rem', fontFamily: 'monospace' }}>{pseAllowedYear.toFixed(1)} mSv/yr ({pseRemLifetime.toFixed(0)} mSv life)</strong>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Card 2: Declared Pregnant Worker / Embryo-Fetus Monthly Dose Budget */}
              <div style={{ background: 'rgba(5, 10, 18, 0.7)', border: '1px solid var(--color-border)', borderRadius: '8px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <h4 style={{ margin: 0, color: '#00e5ff', fontSize: '1rem' }}>
                  Declared Pregnant Worker / Unborn Child Dose Budget ({currentFramework.shortCode})
                </h4>
                <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8' }}>
                  {frameworkId === 'NL_ANVS_BBS' || frameworkId === 'EURATOM_IRR'
                    ? `Bbs Art. 7.36 / EU 2013/59/Euratom statutory limit: ≤ ${currentFramework.limits.embryoFetusDeclared_mSv} mSv effective dose to the unborn child for the remainder of pregnancy after declaration.`
                    : frameworkId === 'IAEA_GSR3'
                      ? `IAEA GSR Part 3 / ICRP 103 protection principle: ≤ ${currentFramework.limits.embryoFetusDeclared_mSv} mSv equivalent to embryo/fetus after declaration (comparable to public ceiling).`
                      : `Evaluates uniform monthly exposure rate limits under ${currentFramework.shortCode} (Cap: ${currentFramework.limits.embryoFetusDeclared_mSv} mSv; NRC Reg Guide 8.13 uniform monthly constraint ≤ 0.5 mSv/mo).`}
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Dose Since Conception (mSv):</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      className="form-control"
                      value={calcFetalPriorMSv}
                      onChange={e => setCalcFetalPriorMSv(Math.max(0, parseFloat(e.target.value) || 0))}
                      style={{ fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.73rem', color: '#94a3b8' }}>Gestation Months Remaining (1–9):</label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      max="9"
                      className="form-control"
                      value={calcFetalMonthsLeft}
                      onChange={e => setCalcFetalMonthsLeft(Math.max(1, Math.min(9, parseInt(e.target.value, 10) || 1)))}
                      style={{ fontSize: '0.84rem' }}
                    />
                  </div>
                </div>

                {(() => {
                  const capMSv = currentFramework.limits.embryoFetusDeclared_mSv;
                  const remFetalMSv = Math.max(0, capMSv - calcFetalPriorMSv);
                  const uniformMonthlyMSv = remFetalMSv / calcFetalMonthsLeft;
                  // 10 CFR 20.1208(d): if embryo/fetus has already exceeded cap or is within 0.5 mSv of cap at declaration, additional dose <= 0.5 mSv
                  const isNearOrOverCap = calcFetalPriorMSv >= capMSv - 0.5;

                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: `3px solid ${isNearOrOverCap ? '#ef4444' : '#10b981'}` }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>Remaining Gestation Budget</span>
                        <strong style={{ color: isNearOrOverCap ? '#ef4444' : '#10b981', fontSize: '0.95rem', fontFamily: 'monospace' }}>
                          {remFetalMSv.toFixed(2)} mSv ({(remFetalMSv * 100).toFixed(0)} mrem)
                        </strong>
                      </div>
                      <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', borderLeft: '3px solid #38bdf8' }}>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>Uniform Monthly Allowance</span>
                        <strong style={{ color: '#38bdf8', fontSize: '0.95rem', fontFamily: 'monospace' }}>
                          {uniformMonthlyMSv.toFixed(3)} mSv / month
                        </strong>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}
      </div>
      <AuditDossierModal payload={dossierPayload} isOpen={isDossierOpen} onClose={() => setIsDossierOpen(false)} />
    </div>
  );
};

export default RegModule;
