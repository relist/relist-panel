import { describe, expect, it } from 'vitest';

import type { EffectiveVariable, VariableSource } from './types';
import { variableKeys, variablesNote } from './variables-note';

const row = (key: string, source: VariableSource, overrides: VariableSource[] = []): EffectiveVariable => ({
  key,
  overrides,
  secret: false,
  source,
  value: '',
});

describe('variablesNote', () => {
  it('says when all come from one place', () => {
    expect(variablesNote([row('A', 'environment'), row('B', 'environment')], 'production', false)).toBe('All from production.');
    expect(variablesNote([row('A', 'yaml')], 'production', false)).toBe('All from this file.');
  });

  it('names every place', () => {
    const rows = [row('A', 'environment'), row('B', 'compose', ['environment']), row('C', { set: { id: 1, name: 'db-credentials' } })];
    expect(variablesNote(rows, 'production', false)).toBe('From production, this Compose and db-credentials.');
  });

  it('names the key the file sets over the Environment', () => {
    const rows = [row('SMTP_HOST', 'environment', ['yaml']), row('SMTP_HOST', 'yaml')];
    expect(variablesNote(rows, 'production', false)).toBe('SMTP_HOST is also set in production. The one in this file is used.');
  });

  it('names every place such a key is set in', () => {
    const rows = [row('LOG_LEVEL', 'compose', ['environment', 'yaml']), row('LOG_LEVEL', 'yaml')];
    expect(variablesNote(rows, 'production', false)).toBe(
      'LOG_LEVEL is also set in production and this Compose. The one in this file is used.',
    );
  });

  it('names up to three such keys, then counts them', () => {
    const rows = ['A', 'B'].map((key) => row(key, 'environment', ['yaml']));
    expect(variablesNote(rows, 'production', false)).toBe('A and B are also set outside this file. The ones in this file are used.');
    const more = ['A', 'B', 'C', 'D'].map((key) => row(key, 'environment', ['yaml']));
    expect(variablesNote(more, 'production', false)).toBe('4 keys are also set outside this file. The ones in this file are used.');
  });

  it('says so when there are none, and when the draft is not what it read', () => {
    expect(variablesNote([], 'production', false)).toBe('None.');
    expect(variablesNote([row('A', 'environment')], 'production', true)).toBe('From the saved file. All from production.');
  });
});

describe('variableKeys', () => {
  it('lists a key set twice once, from A to Z', () => {
    expect(variableKeys([row('B', 'environment', ['yaml']), row('C', 'environment'), row('A', 'yaml'), row('B', 'yaml')])).toEqual(['A', 'B', 'C']);
  });
});
