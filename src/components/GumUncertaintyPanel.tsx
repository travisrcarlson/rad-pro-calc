import React, { useMemo, useState } from 'react';
import { computeGUMUncertaintyBudget } from '../utils/radiologicalPhysicsKernels';

export interface GumUncertaintyFactor {
  id: string;
  label: string;
  defaultStdPct: number;
  sensitivity?: number;
  maxPct?: number;
}

interface GumUncertaintyPanelProps {
  title?: string;
  nominalValue: number;
  unit: string;
  complianceLimit?: { value: number; label: string };
  factors: GumUncertaintyFactor[];
}

function formatCompact(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  if (abs === 0) return '0';
  if (abs >= 1000) return val.toFixed(1);
  if (abs >= 10) return val.toFixed(2);
  if (abs >= 0.1) return val.toFixed(3);
  return val.toFixed(4);
}

export const GumUncertaintyPanel: React.FC<GumUncertaintyPanelProps> = ({
  title = 'ISO/IEC Guide 98-3 (GUM k = 2) Expanded Uncertainty Budget',
  nominalValue,
  unit,
  complianceLimit,
  factors
}) => {
  const [stdOverrides, setStdOverrides] = useState<Record<string, number>>({});

  const factorRows = useMemo(() => {
    const raw = factors.map(f => {
      const uPct = Math.max(0, stdOverrides[f.id] ?? f.defaultStdPct);
      const sensitivity = Math.max(0.1, Number.isFinite(f.sensitivity) ? (f.sensitivity as number) : 1.0);
      const effectivePct = sensitivity * uPct;
      return {
        ...f,
        uPct,
        sensitivity,
        effectivePct
      };
    });
    const budget = computeGUMUncertaintyBudget(raw.map(r => r.effectivePct), 2.0);
    const totalSq = Math.max(1e-12, budget.ucPct * budget.ucPct);
    const rowsWithShare = raw.map(r => ({
      ...r,
      varianceSharePct: ((r.effectivePct * r.effectivePct) / totalSq) * 100.0
    }));
    return { rows: rowsWithShare, budget };
  }, [factors, stdOverrides]);

  const nominal = Number.isFinite(nominalValue) ? Math.max(0, nominalValue) : 0;
  const expandedAbs = nominal * (factorRows.budget.expandedPct / 100.0);
  const lowerBound = Math.max(0, nominal - expandedAbs);
  const upperBound = nominal + expandedAbs;

  let guardStatus: 'PASS' | 'GUARD_BAND' | 'EXCEEDED' | null = null;
  if (complianceLimit && complianceLimit.value > 0) {
    if (nominal > complianceLimit.value) {
      guardStatus = 'EXCEEDED';
    } else if (upperBound > complianceLimit.value) {
      guardStatus = 'GUARD_BAND';
    } else {
      guardStatus = 'PASS';
    }
  }

  return (
    <div
      style={{
        background: 'rgba(6, 12, 22, 0.78)',
        border: '1px solid rgba(56, 189, 248, 0.3)',
        borderRadius: '8px',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#38bdf8' }}>
          ± {title}
        </div>
        {guardStatus && complianceLimit && (
          <span
            style={{
              fontSize: '0.68rem',
              fontFamily: 'var(--font-mono)',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '4px',
              background:
                guardStatus === 'PASS'
                  ? 'rgba(16, 185, 129, 0.16)'
                  : guardStatus === 'GUARD_BAND'
                    ? 'rgba(245, 158, 11, 0.18)'
                    : 'rgba(239, 68, 68, 0.18)',
              border:
                guardStatus === 'PASS'
                  ? '1px solid rgba(16, 185, 129, 0.45)'
                  : guardStatus === 'GUARD_BAND'
                    ? '1px solid rgba(245, 158, 11, 0.45)'
                    : '1px solid rgba(239, 68, 68, 0.45)',
              color:
                guardStatus === 'PASS'
                  ? '#34d399'
                  : guardStatus === 'GUARD_BAND'
                    ? '#fbbf24'
                    : '#f87171'
            }}
          >
            {guardStatus === 'PASS'
              ? `PASS WITH k=2 MARGIN (< ${complianceLimit.label})`
              : guardStatus === 'GUARD_BAND'
                ? `GUARD-BAND WARNING (Upper 95% > ${complianceLimit.label})`
                : `EXCEEDS ${complianceLimit.label}`}
          </span>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
        <div style={{ background: 'rgba(0,0,0,0.32)', padding: '7px 10px', borderRadius: '6px' }}>
          <span style={{ fontSize: '0.67rem', color: '#94a3b8', display: 'block' }}>EXPANDED RESULT (k = 2, 95.45%)</span>
          <strong style={{ color: '#e2e8f0', fontFamily: 'var(--font-mono)', fontSize: '0.88rem' }}>
            {formatCompact(nominal)} &plusmn; {formatCompact(expandedAbs)} {unit}
          </strong>
        </div>
        <div style={{ background: 'rgba(0,0,0,0.32)', padding: '7px 10px', borderRadius: '6px' }}>
          <span style={{ fontSize: '0.67rem', color: '#94a3b8', display: 'block' }}>95% COVERAGE INTERVAL</span>
          <strong style={{ color: '#00e5ff', fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>
            [{formatCompact(lowerBound)}, {formatCompact(upperBound)}] {unit}
          </strong>
        </div>
        <div style={{ background: 'rgba(0,0,0,0.32)', padding: '7px 10px', borderRadius: '6px' }}>
          <span style={{ fontSize: '0.67rem', color: '#94a3b8', display: 'block' }}>COMBINED / EXPANDED RELATIVE</span>
          <strong style={{ color: '#fbbf24', fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>
            u_c = {factorRows.budget.ucPct.toFixed(2)}% &rarr; U = &plusmn;{factorRows.budget.expandedPct.toFixed(2)}%
          </strong>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {factorRows.rows.map(f => {
          const maxSlider = f.maxPct ?? 15;
          return (
            <div
              key={f.id}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(150px, 1.3fr) 110px 76px minmax(75px, 0.8fr)',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.74rem'
              }}
            >
              <span style={{ color: '#cbd5e1' }}>
                {f.label}
                {f.sensitivity !== 1 ? (
                  <span style={{ color: '#94a3b8', fontFamily: 'var(--font-mono)', fontSize: '0.68rem' }}>
                    {' '}(c_i={f.sensitivity.toFixed(2)})
                  </span>
                ) : null}
              </span>
              <input
                type="range"
                min={0}
                max={maxSlider}
                step={0.25}
                value={f.uPct}
                aria-label={`${f.label} standard uncertainty %`}
                onChange={e =>
                  setStdOverrides(prev => ({
                    ...prev,
                    [f.id]: Number(e.target.value)
                  }))
                }
              />
              <span style={{ fontFamily: 'var(--font-mono)', color: '#e2e8f0', textAlign: 'right' }}>
                &plusmn;{f.uPct.toFixed(2)}%
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <div style={{ flex: 1, height: '5px', background: 'rgba(148, 163, 184, 0.2)', borderRadius: '3px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(2, f.varianceSharePct)).toFixed(1)}%`,
                      height: '100%',
                      background: '#38bdf8'
                    }}
                  />
                </div>
                <span style={{ fontSize: '0.66rem', color: '#94a3b8', fontFamily: 'var(--font-mono)', minWidth: '34px', textAlign: 'right' }}>
                  {f.varianceSharePct.toFixed(0)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
