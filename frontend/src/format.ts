import type { Money, Percent, PropertyType, ReasonCode } from '@mortgage-lab/contracts';

// Decimals arrive as strings. Intl.NumberFormat formats numeric strings exactly,
// without converting them to a binary float first.
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const pct = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const formatMoney = (value: Money): string => usd.format(value as Intl.StringNumericLiteral);
export const formatPercent = (value: Percent): string => `${pct.format(value as Intl.StringNumericLiteral)}%`;

// Record<Union, …> is exhaustive: when Go adds an enum value, `make contracts`
// regenerates the union and the build fails here until a label is added.
export const propertyTypeLabels: Record<PropertyType, string> = {
  new_building: 'New construction',
  secondary: 'Existing home',
};

export const reasonLabels: Record<ReasonCode, string> = {
  down_payment_too_low: 'Down payment too low',
  property_type_not_allowed: 'Property type not eligible',
  family_program_required: 'Family program participants only',
};
