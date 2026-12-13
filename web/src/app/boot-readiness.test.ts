import { describe, expect, it } from 'vitest';

import { ALMOST_READY, bootWaitingOn, CHECKING_SIGN_IN, plainLeaveDelay } from './boot-readiness';

describe('bootWaitingOn', () => {
  it('waits for the Migration lock before any hold', () => {
    expect(bootWaitingOn({ lockSettled: false, holds: ['Loading projects'], capped: false, minShown: true })).toBe(CHECKING_SIGN_IN);
  });

  it('names the first hold still waiting', () => {
    expect(bootWaitingOn({ lockSettled: true, holds: [null, 'Checking services', 'Loading projects'], capped: false, minShown: true }))
      .toBe('Checking services');
  });

  it('is ready once the lock has settled and every hold is released', () => {
    expect(bootWaitingOn({ lockSettled: true, holds: [null, null], capped: false, minShown: true })).toBeNull();
    expect(bootWaitingOn({ lockSettled: true, holds: [], capped: false, minShown: true })).toBeNull();
  });

  it('stays up for its minimum once everything has answered', () => {
    expect(bootWaitingOn({ lockSettled: true, holds: [null], capped: false, minShown: false })).toBe(ALMOST_READY);
  });

  it('gives up waiting once the cap runs out', () => {
    expect(bootWaitingOn({ lockSettled: false, holds: ['Loading projects'], capped: true, minShown: false })).toBeNull();
  });
});

describe('plainLeaveDelay', () => {
  it('lets a plain splash leave at once before its spinner has shown', () => {
    expect(plainLeaveDelay(0)).toBe(0);
    expect(plainLeaveDelay(399)).toBe(0);
  });

  it('keeps a just-revealed spinner up for its minimum, so it never flashes', () => {
    expect(plainLeaveDelay(400)).toBe(500);
    expect(plainLeaveDelay(450)).toBe(450);
  });

  it('lets it leave once the minimum has passed', () => {
    expect(plainLeaveDelay(900)).toBe(0);
    expect(plainLeaveDelay(5000)).toBe(0);
  });
});
