import type { Offer } from '@mortgage-lab/contracts';

import { formatMoney, formatPercent, reasonLabels } from './format.ts';

type Props = {
  offers: Offer[] | undefined;
  failed: boolean;
  stale: boolean; // previous results are shown while the new ones load
};

export function Offers({ offers, failed, stale }: Props) {
  if (failed) return <p className="muted">No calculation: fix the errors in the form.</p>;
  if (!offers) return <p className="muted">Calculating…</p>;
  return (
    <div className={stale ? 'offers stale' : 'offers'}>
      {offers.map((offer) => (
        <OfferCard key={offer.programId} offer={offer} />
      ))}
    </div>
  );
}

function OfferCard({ offer }: { offer: Offer }) {
  return (
    <article className={offer.available ? 'offer available' : 'offer unavailable'}>
      <header>
        <h3>{offer.programName}</h3>
        <span className="badge">{offer.available ? 'Available' : 'Unavailable'}</span>
      </header>
      <p className="muted">Rate {formatPercent(offer.annualRate)}</p>

      {offer.payment ? (
        <>
          <p className="monthly">
            {formatMoney(offer.payment.monthly)} <span>per month</span>
          </p>
          <dl>
            <dt>Loan amount</dt>
            <dd>{formatMoney(offer.loanAmount)}</dd>
            <dt>Total payments</dt>
            <dd>{formatMoney(offer.payment.total)}</dd>
            <dt>Total interest</dt>
            <dd>{formatMoney(offer.payment.overpayment)}</dd>
          </dl>
        </>
      ) : (
        <ul className="reasons">
          {offer.reasons.map((reason) => (
            <li key={reason.code}>
              {reasonLabels[reason.code]}
              <small>{reason.message}</small>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
