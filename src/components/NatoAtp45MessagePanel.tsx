import React, { useMemo, useState } from 'react';
import VerificationBadge from './VerificationBadge';
import { computeNatoAtp45DownwindHazard } from '../utils/radiologicalPhysicsKernels';
import {
  downloadBlob,
  generateNatoCbrn1Message,
  generateNatoCbrn3Message,
  type NatoAtp45MessageInput
} from '../services/tacticalGisExportService';

interface NatoAtp45MessagePanelProps {
  input: NatoAtp45MessageInput;
  defaultMode?: 'CBRN1' | 'CBRN3';
}

export const NatoAtp45MessagePanel: React.FC<NatoAtp45MessagePanelProps> = ({
  input,
  defaultMode = 'CBRN3'
}) => {
  const [msgMode, setMsgMode] = useState<'CBRN1' | 'CBRN3'>(defaultMode);
  const [copied, setCopied] = useState(false);
  const [drillMode, setDrillMode] = useState(false);
  const [guessBearingDeg, setGuessBearingDeg] = useState<string>('');
  const [guessHalfAngleDeg, setGuessHalfAngleDeg] = useState<string>('');
  const [drillGraded, setDrillGraded] = useState<{
    bearingOk: boolean;
    angleOk: boolean;
    deltaBearing: number;
    deltaAngle: number;
  } | null>(null);

  const hazard = useMemo(
    () =>
      computeNatoAtp45DownwindHazard(
        input.threatType,
        input.windSpeedMps,
        input.windFromDeg,
        input.stabilityClass,
        input.scaleValue ?? 1.0
      ),
    [input.threatType, input.windSpeedMps, input.windFromDeg, input.stabilityClass, input.scaleValue]
  );

  const formattedMessage = useMemo(
    () => (msgMode === 'CBRN1' ? generateNatoCbrn1Message(input) : generateNatoCbrn3Message(input)),
    [msgMode, input]
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(formattedMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  };

  const handleDownload = () => {
    downloadBlob(`NATO_ATP45_${msgMode}_${input.threatType.toUpperCase()}.txt`, formattedMessage, 'text/plain;charset=utf-8');
  };

  const handleGradeDrill = () => {
    const bVal = parseFloat(guessBearingDeg);
    const aVal = parseFloat(guessHalfAngleDeg);
    const rawDiff = Number.isFinite(bVal) ? Math.abs((((bVal - hazard.downwindBearingDeg) % 360) + 540) % 360 - 180) : 999;
    const angleDiff = Number.isFinite(aVal) ? Math.abs(aVal - hazard.halfAngleDeg) : 999;
    setDrillGraded({
      bearingOk: rawDiff <= 2.0,
      angleOk: angleDiff <= 1.0,
      deltaBearing: rawDiff,
      deltaAngle: angleDiff
    });
  };

  const isRevealed = !drillMode || (drillGraded !== null && drillGraded.bearingOk && drillGraded.angleOk);

  return (
    <div className="panel" style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: '1.0rem', color: '#f59e0b' }}>
              NATO ATP-45 / STANAG 2103 CBRN Reporting &amp; Hazard Prediction
            </h3>
            <VerificationBadge testId="VTEST-66" label="ATP-45 Sector" />
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', marginTop: '3px' }}>
            Generates formatted {msgMode === 'CBRN1' ? 'CBRN 1 Observer Report' : 'CBRN 3 Downwind Hazard Prediction'} from live meteorological &amp; hazard geometry.
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-sm ${drillMode ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.76rem', padding: '5px 10px' }}
            onClick={() => {
              setDrillMode(prev => !prev);
              setDrillGraded(null);
            }}
          >
            {drillMode ? 'Exit Blind Drill' : 'Blind Drill Mode'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${msgMode === 'CBRN1' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.76rem', padding: '5px 10px' }}
            onClick={() => setMsgMode('CBRN1')}
          >
            CBRN 1 Report
          </button>
          <button
            type="button"
            className={`btn btn-sm ${msgMode === 'CBRN3' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.76rem', padding: '5px 10px' }}
            onClick={() => setMsgMode('CBRN3')}
          >
            CBRN 3 Hazard
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.76rem', padding: '5px 10px' }}
            onClick={handleCopy}
            disabled={!isRevealed}
          >
            {copied ? '✓ Copied' : 'Copy Message'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.76rem', padding: '5px 10px' }}
            onClick={handleDownload}
            disabled={!isRevealed}
          >
            Download .txt
          </button>
        </div>
      </div>

      {drillMode && (
        <div
          style={{
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            borderRadius: '6px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          <div style={{ fontSize: '0.8rem', color: '#fde68a' }}>
            <strong>STANAG 2103 Field Drill:</strong> Wind FROM{' '}
            <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{Math.round(input.windFromDeg)}&deg;</span> at{' '}
            <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{input.windSpeedMps.toFixed(1)} m/s</span> ({(input.windSpeedMps * 3.6).toFixed(1)} km/h), Stability Class{' '}
            <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{input.stabilityClass}</span>, Threat:{' '}
            <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{input.threatType.toUpperCase()}</span>. Compute downwind corridor before unlocking the formatted STANAG message.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end' }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.72rem' }}>Your Downwind Bearing (&deg;)</label>
              <input
                type="number"
                className="form-control"
                style={{ width: '160px' }}
                placeholder="e.g. 60"
                value={guessBearingDeg}
                onChange={e => setGuessBearingDeg(e.target.value)}
              />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.72rem' }}>Your Sector Half-Angle (&plusmn;&deg;)</label>
              <input
                type="number"
                className="form-control"
                style={{ width: '160px' }}
                placeholder="e.g. 20"
                value={guessHalfAngleDeg}
                onChange={e => setGuessHalfAngleDeg(e.target.value)}
              />
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleGradeDrill}>
              Check ATP-45 Answer
            </button>
          </div>
          {drillGraded && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', fontSize: '0.78rem', fontFamily: 'var(--font-mono)' }}>
              <span style={{ color: drillGraded.bearingOk ? '#34d399' : '#f87171', fontWeight: 700 }}>
                Bearing: {drillGraded.bearingOk ? 'PASS' : `FAIL (Δ=${drillGraded.deltaBearing.toFixed(1)}°, expected ${Math.round(hazard.downwindBearingDeg)}°)`}
              </span>
              <span style={{ color: drillGraded.angleOk ? '#34d399' : '#f87171', fontWeight: 700 }}>
                Half-Angle: {drillGraded.angleOk ? 'PASS' : `FAIL (Δ=${drillGraded.deltaAngle.toFixed(1)}°, expected ±${hazard.halfAngleDeg}°)`}
              </span>
            </div>
          )}
        </div>
      )}

      {isRevealed ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
            <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.16)' }}>
              <span style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'block' }}>DOWNWIND CORRIDOR</span>
              <strong style={{ color: '#00e5ff', fontFamily: 'var(--font-mono)', fontSize: '0.92rem' }}>
                {String(Math.round(hazard.downwindBearingDeg)).padStart(3, '0')}&deg; ({String(Math.round(hazard.leftRadialDeg)).padStart(3, '0')}&deg;&ndash;{String(Math.round(hazard.rightRadialDeg)).padStart(3, '0')}&deg;)
              </strong>
            </div>
            <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.16)' }}>
              <span style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'block' }}>SECTOR HALF-ANGLE</span>
              <strong style={{ color: '#e2e8f0', fontFamily: 'var(--font-mono)', fontSize: '0.92rem' }}>
                &plusmn;{hazard.halfAngleDeg}&deg; (Class {hazard.stabilityClass})
              </strong>
            </div>
            <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.16)' }}>
              <span style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'block' }}>ZONE I RELEASE RADIUS</span>
              <strong style={{ color: '#f59e0b', fontFamily: 'var(--font-mono)', fontSize: '0.92rem' }}>
                {hazard.zone1RadiusKm.toFixed(2)} km
              </strong>
            </div>
            <div style={{ background: 'rgba(0,0,0,0.35)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(148,163,184,0.16)' }}>
              <span style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'block' }}>ZONE II DOWNWIND</span>
              <strong style={{ color: '#ef4444', fontFamily: 'var(--font-mono)', fontSize: '0.92rem' }}>
                {hazard.zone2DownwindKm.toFixed(2)} km
              </strong>
            </div>
          </div>

          <textarea
            readOnly
            value={formattedMessage}
            rows={10}
            style={{
              width: '100%',
              background: '#050811',
              color: '#fbbf24',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.80rem',
              padding: '12px',
              borderRadius: '6px',
              border: '1px solid var(--color-border)',
              lineHeight: 1.5
            }}
          />
        </>
      ) : (
        <div style={{ padding: '16px', textAlign: 'center', fontSize: '0.82rem', color: '#94a3b8', background: 'rgba(0,0,0,0.28)', borderRadius: '6px', border: '1px dashed rgba(245, 158, 11, 0.35)' }}>
          Corridor telemetry &amp; formatted {msgMode} STANAG message locked until Blind Drill answers pass (&plusmn;2&deg; bearing, &plusmn;1&deg; half-angle).
        </div>
      )}
    </div>
  );
};
