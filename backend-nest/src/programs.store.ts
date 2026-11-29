import { Injectable } from '@nestjs/common';

import { defaultPrograms, type Program, type TermsUpdate, withTerms } from './mortgage/index.js';

export class ProgramNotFoundError extends Error {
  constructor() {
    super('program not found');
  }
}

/**
 * In-memory program store
 *
 * No lock is needed: Node runs handlers on one thread and nothing here awaits,
 * so a read-modify-write never interleaves with another request. Callers get
 * copies, so stored data changes only through these methods.
 */
@Injectable()
export class ProgramsStore {
  #programs: Program[] = defaultPrograms();

  list(): Program[] {
    return this.#programs.map(clone);
  }

  updateTerms(id: string, update: TermsUpdate): Program {
    const index = this.#programs.findIndex((p) => p.id === id);
    if (index < 0) throw new ProgramNotFoundError();
    const updated = withTerms(this.#programs[index], update);
    this.#programs[index] = updated;
    return clone(updated);
  }
}

// Decimal values are immutable, only the array needs copying.
const clone = (p: Program): Program => ({ ...p, propertyTypes: [...p.propertyTypes] });
