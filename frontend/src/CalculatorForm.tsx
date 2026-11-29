import type { CalculateRequest } from '@mortgage-lab/contracts';
import { zCalculateRequest, zPropertyType } from '@mortgage-lab/contracts/zod';
import { type FormEvent, type ReactNode, useState } from 'react';

import { type CalculatorField, type CalculatorValues, initialValues, validateCalculator } from './calculator.ts';
import type { FieldErrors } from './errors.ts';
import { propertyTypeLabels } from './format.ts';

// Limits and options are read from the generated schemas, i.e. from Go.
const term = zCalculateRequest.shape.termYears;

type Props = {
  onSubmit: (request: CalculateRequest) => void;
  serverErrors: FieldErrors<CalculatorField>;
  pending: boolean;
};

export function CalculatorForm({ onSubmit, serverErrors, pending }: Props) {
  const [values, setValues] = useState(initialValues);
  const [checkBusinessRules, setCheckBusinessRules] = useState(true);
  const [clientErrors, setClientErrors] = useState<FieldErrors<CalculatorField> | null>(null);
  const errors = clientErrors ?? serverErrors;

  const set = <F extends CalculatorField>(field: F, value: CalculatorValues[F]) =>
    setValues((v) => ({ ...v, [field]: value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = validateCalculator(values, checkBusinessRules);
    if (result.ok) {
      setClientErrors(null);
      onSubmit(result.request);
    } else {
      setClientErrors(result.errors);
    }
  }

  return (
    <form className="calculator" onSubmit={submit} noValidate>
      <Field label="Property price, $" error={errors.price}>
        <input
          inputMode="decimal"
          value={values.price}
          onChange={(e) => set('price', e.target.value)}
          aria-invalid={!!errors.price}
        />
      </Field>
      <Field label="Down payment, $" error={errors.downPayment}>
        <input
          inputMode="decimal"
          value={values.downPayment}
          onChange={(e) => set('downPayment', e.target.value)}
          aria-invalid={!!errors.downPayment}
        />
      </Field>
      <Field label={`Term, years (${term.minValue}–${term.maxValue})`} error={errors.termYears}>
        <input
          type="number"
          min={term.minValue ?? undefined}
          max={term.maxValue ?? undefined}
          value={values.termYears}
          onChange={(e) => set('termYears', e.target.value)}
          aria-invalid={!!errors.termYears}
        />
      </Field>
      <Field label="Property type" error={errors.propertyType}>
        <select value={values.propertyType} onChange={(e) => set('propertyType', zPropertyType.parse(e.target.value))}>
          {zPropertyType.options.map((type) => (
            <option key={type} value={type}>
              {propertyTypeLabels[type]}
            </option>
          ))}
        </select>
      </Field>
      <label className="check">
        <input
          type="checkbox"
          checked={values.familyProgram}
          onChange={(e) => set('familyProgram', e.target.checked)}
        />
        I qualify for the family program
      </label>

      <label className="check hint">
        <input type="checkbox" checked={checkBusinessRules} onChange={(e) => setCheckBusinessRules(e.target.checked)} />
        Check cross-field rules in the browser (clear to see the backend's 422 response)
      </label>

      {errors.form && <p className="error">{errors.form}</p>}
      <button type="submit" disabled={pending}>
        {pending ? 'Calculating…' : 'Calculate'}
      </button>
    </form>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {error && <span className="error">{error}</span>}
    </label>
  );
}
