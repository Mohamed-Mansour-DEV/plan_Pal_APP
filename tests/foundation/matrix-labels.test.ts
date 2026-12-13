import { describe, expect, it } from 'vitest';
import { explanationLabel, sourceLabel } from '../../apps/web/src/features/matrix/labels';

const base = { source: 'evidence_policy', state: 'classified', important_lock: false, urgent_lock: false } as const;

describe('DC-013 source labels never call a user-set quadrant AI-generated', () => {
  it('uses the paid label only when nothing is locked by the user', () => {
    expect(explanationLabel(base)).toBe('Paid contextual assignment');
    expect(sourceLabel(base)).toBe('Paid contextual assignment');
  });

  it('says "Partly set by you" when one dimension is locked', () => {
    for (const lock of [{ important_lock: true }, { urgent_lock: true }]) {
      expect(explanationLabel({ ...base, ...lock })).toBe('Partly set by you');
      expect(sourceLabel({ ...base, ...lock })).toBe('Partly set by you');
    }
  });

  it('keeps manual, failed and unassigned states distinct', () => {
    expect(explanationLabel({ ...base, source: 'manual' })).toBeNull();
    expect(sourceLabel({ ...base, source: 'manual' })).toBe('Manual');
    expect(explanationLabel({ ...base, state: 'failed' })).toBe('Automated classification failed');
    expect(sourceLabel({ ...base, source: null, state: 'manual_required' })).toBe('Not assigned');
  });
});
