import { type Application, Dec, ValidationError } from '../src/mortgage/index.js';

export const validApplication = (): Application => ({
  price: new Dec('10000000'),
  downPayment: new Dec('2000000'),
  termYears: 20,
  propertyType: 'new_building',
  familyProgram: true,
});

/** Fields reported by a ValidationError, in order; [] when valid. */
export function invalidFields(fn: () => unknown): string[] {
  try {
    fn();
    return [];
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return error.errors.map((e) => e.field);
  }
}
