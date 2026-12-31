import { vi } from 'vitest';

/** Gives a component test a wide window. jsdom has none: `dom-setup` answers every media query with no, as a phone would. */
export function wideWindow(): void {
  const original = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...original(query), matches: !query.includes('max-width') }));
}
