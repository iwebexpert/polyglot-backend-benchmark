import type { CalculateRequest } from '@mortgage-lab/contracts';
import { calculateOffersOptions } from '@mortgage-lab/contracts/react-query';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { CalculatorForm } from './CalculatorForm.tsx';
import { calculatorFields, initialRequest } from './calculator.ts';
import { serverErrors } from './errors.ts';
import { Offers } from './Offers.tsx';
import { Programs } from './Programs.tsx';

export function App() {
  const [request, setRequest] = useState<CalculateRequest>(initialRequest);

  // POST /api/calculate is generated as a query (see contracts/openapi-ts.config.ts):
  // the request body is part of the query key, results are cached per input.
  const offers = useQuery({ ...calculateOffersOptions({ body: request }), placeholderData: keepPreviousData });

  return (
    <div className="page">
      <header>
        <h1>Mortgage Lab</h1>
        <p className="muted">An experimental mortgage calculator. All bank programs are fictional.</p>
      </header>

      <div className="layout">
        <section className="panel">
          <h2>Loan details</h2>
          <CalculatorForm
            onSubmit={setRequest}
            serverErrors={serverErrors(offers.error, calculatorFields)}
            pending={offers.isFetching}
          />
        </section>
        <section>
          <h2>Bank offers</h2>
          <Offers offers={offers.data?.offers} failed={offers.isError} stale={offers.isPlaceholderData} />
        </section>
      </div>

      <section className="panel">
        <h2>Bank programs</h2>
        <p className="muted">
          Changes are kept in the backend's memory (PATCH /api/programs/&#123;id&#125;) and recalculate the offers
          right away.
        </p>
        <Programs />
      </section>
    </div>
  );
}
