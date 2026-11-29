import type { Program, UpdateProgramRequest } from '@mortgage-lab/contracts';
import { listProgramsOptions, updateProgramMutation } from '@mortgage-lab/contracts/react-query';
import { zUpdateProgramRequest } from '@mortgage-lab/contracts/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { normalizeDecimal } from './calculator.ts';
import { type FieldErrors, serverErrors, zodErrors } from './errors.ts';
import { propertyTypeLabels } from './format.ts';

type TermField = keyof UpdateProgramRequest;
const termFields: readonly TermField[] = ['annualRate', 'minDownPaymentPercent'];
const termLabels: Record<TermField, string> = { annualRate: 'Rate, %', minDownPaymentPercent: 'Min. down payment, %' };

export function Programs() {
  const programs = useQuery(listProgramsOptions());

  if (programs.isPending) return <p className="muted">Loading…</p>;
  if (programs.isError) return <p className="error">{serverErrors(programs.error, []).form}</p>;

  return (
    <div className="programs">
      <div className="program head">
        <span>Program</span>
        <span>{termLabels.annualRate}</span>
        <span>{termLabels.minDownPaymentPercent}</span>
        <span>Conditions</span>
        <span />
      </div>
      {programs.data.programs.map((p) => (
        // Remount on new server values, so inputs show the canonical saved terms.
        <ProgramRow key={`${p.id}:${p.annualRate}:${p.minDownPaymentPercent}`} program={p} />
      ))}
    </div>
  );
}

function ProgramRow({ program }: { program: Program }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Record<TermField, string>>({
    annualRate: program.annualRate,
    minDownPaymentPercent: program.minDownPaymentPercent,
  });
  const [clientErrors, setClientErrors] = useState<FieldErrors<TermField> | null>(null);

  const update = useMutation({
    ...updateProgramMutation(),
    // Terms affect the program list and every calculation: refetch all active queries.
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const errors = clientErrors ?? serverErrors(update.error, termFields);

  // PATCH sends only the fields that changed.
  const patch: UpdateProgramRequest = {};
  for (const field of termFields) {
    const value = normalizeDecimal(values[field]);
    if (value !== program[field]) patch[field] = value;
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const result = zUpdateProgramRequest.safeParse(patch);
    if (!result.success) return setClientErrors(zodErrors(result.error));
    setClientErrors(null);
    update.mutate({ path: { id: program.id }, body: result.data });
  }

  const conditions = [
    program.propertyTypes.length ? program.propertyTypes.map((t) => propertyTypeLabels[t]).join(', ') : 'Any property',
    program.familyProgramOnly && 'family program only',
  ].filter(Boolean);

  return (
    <form className="program" onSubmit={save} noValidate>
      <strong>{program.name}</strong>
      {termFields.map((field) => (
        <span className="field" key={field}>
          <input
            inputMode="decimal"
            value={values[field]}
            onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
            aria-invalid={!!errors[field]}
            aria-label={`${program.name}: ${termLabels[field]}`}
          />
          {errors[field] && <span className="error">{errors[field]}</span>}
        </span>
      ))}
      <span className="muted">{conditions.join('; ')}</span>
      <span>
        <button type="submit" disabled={Object.keys(patch).length === 0 || update.isPending}>
          Save
        </button>
        {errors.form && <span className="error">{errors.form}</span>}
      </span>
    </form>
  );
}
