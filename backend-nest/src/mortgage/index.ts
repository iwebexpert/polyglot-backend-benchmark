// The mortgage domain: programs, input validation, eligibility rules and
// annuity math. It knows nothing about HTTP, NestJS or storage.
export * from './annuity.js';
export * from './calculate.js';
export * from './model.js';
export * from './rules.js';
