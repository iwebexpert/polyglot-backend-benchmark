import { describe, expect, it } from 'vitest';

import { Dec, ValidationError } from './mortgage/index.js';
import { ProgramNotFoundError, ProgramsStore } from './programs.store.js';

describe('ProgramsStore', () => {
  it('updates terms', () => {
    const store = new ProgramsStore();
    store.updateTerms('bank-b', { annualRate: new Dec('7.25') });
    expect(store.list()[1].annualRate.toString()).toBe('7.25');

    expect(() => store.updateTerms('missing', { annualRate: new Dec(5) })).toThrow(ProgramNotFoundError);
    expect(() => store.updateTerms('bank-b', { annualRate: new Dec(0) })).toThrow(ValidationError);
    expect(store.list()[1].annualRate.toString()).toBe('7.25'); // a rejected update changes nothing
  });

  it('returns copies', () => {
    const store = new ProgramsStore();
    const list = store.list();
    list[0].name = 'changed';
    list[0].propertyTypes[0] = 'secondary';
    expect(store.list()[0]).toMatchObject({ name: 'Bank A', propertyTypes: ['new_building'] });
  });
});
