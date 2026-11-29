# Decimal arithmetic for money: rounding, precision and speed in eight languages

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Decimal arithmetic for money

All eight backends compute the same annuity payment with the same rounding policy, yet with seven
different decimal number types. This document describes the policy, how each type represents money,
how the results were checked, and why the speed of these calculations says more about the decimal
types than about the languages.

## The calculation

A fixed monthly payment for a loan `P` over `n` months at an annual rate of `rate` percent:

```
r = rate / 12 / 100
A = P × r × (1 + r)^n / ((1 + r)^n − 1)      (A = P / n when r = 0)
total = A × n
overpayment (total interest) = total − P
```

`total` is `A × n`: the adjustment of the last payment in a real repayment schedule is out of scope,
and so are schedules themselves, APR, fees and day-count conventions. Mortgage Lab is a controlled
experiment, not a lending system.

## The rounding policy

The same in every backend, kept in one place in each domain:

1. Money is rounded **once, at the end, to cents, half away from zero** ("commercial" rounding:
   `HALF_UP` in Java/Kotlin and decimal.js, `ROUND_HALF_UP` in Python's `decimal`,
   `RoundingMode::HalfAwayFromZero` in PHP, `MidpointRounding.AwayFromZero` in .NET, `MidpointAwayFromZero`
   in rust_decimal, `DivRound`/`Round` in shopspring/decimal). Not banker's rounding.
2. Non-terminating intermediate values, the monthly rate `r` and the growth factor `(1 + r)^n`, keep
   **20 fractional digits**.
3. No binary floating point anywhere: no `float`, `double` or JavaScript `number` touches money.
4. On the wire money is a **string**: `MoneyInput` `^\d{1,12}(\.\d{1,2})?$`, `Money` (exactly two
   decimals, `^-?\d+\.\d{2}$`), `Percent` `^\d{1,2}(\.\d{1,2})?$`. JSON numbers would be parsed into
   float64 by JavaScript clients.

## Seven decimal types

Kotlin and Java share `java.math.BigDecimal`; every other backend has its own type.

| Backend | Type | Representation | Precision | Arithmetic | `(1 + r)^n` | Allocation |
| --- | --- | --- | --- | --- | --- | --- |
| Go | `shopspring/decimal` 1.6 | `big.Int` coefficient × 10^exp | arbitrary | methods (`a.Mul(b)`) | exact (`PowInt32`), then rounded to 20 places | a new `big.Int` per operation |
| NestJS | `decimal.js` 10.6 | array of base-10⁷ digits, exponent, sign | arbitrary, **configured to 60 significant digits per operation** | methods (`a.mul(b)`) | rounded to 60 digits at every step | a new object per operation |
| .NET | `System.Decimal` | 96-bit integer × 10^−scale, scale 0–28 | **28–29 significant digits** | `+ − * /` in the language | squaring loop, rounded to ~28 digits at every multiplication | none: a value type |
| Kotlin | `java.math.BigDecimal` | `BigInteger` unscaled value × 10^−scale | arbitrary | operators via Kotlin (`a * b`), division only with an explicit scale | exact (`pow`), then rounded to 20 places | a new object per operation |
| Rust | `rust_decimal` 1.43 | 96-bit integer × 10^−scale, scale 0–28 | **28 significant digits** | `+ − * /` through operator traits | squaring loop, rounded to 28 digits at every multiplication | none: a `Copy` value type |
| Java | `java.math.BigDecimal` | as Kotlin | arbitrary | methods (`a.multiply(b)`), division only with an explicit scale | exact (`pow`), then rounded to 20 places | a new object per operation |
| PHP | `BcMath\Number` (PHP 8.5, ext-bcmath) | base-10 digits with a scale | arbitrary; **division truncates** at the scale it is given | methods (`$a->mul($b)`; the operators are overloaded too) | exact (`pow`), then rounded to 20 places | a new immutable object per operation |
| Python | `decimal` (standard library, libmpdec in C) | coefficient in base-10¹⁹ words × 10^exp | arbitrary, **configured to 60 significant digits per operation** (a dedicated `Context`) | `Context` methods (`ctx.multiply(a, b)`); the operators would use the thread-local context | `Context.power`, 60 digits, then rounded to 20 places | a new object per operation |

The code reads differently in each language:

```go
// Go: shopspring/decimal
r := annualRatePercent.DivRound(monthlyRateDivisor, intermediateScale)
growth, _ := one.Add(r).PowInt32(int32(months)) // exact for positive powers
growth = growth.Round(intermediateScale)
monthly = principal.Mul(r).Mul(growth).DivRound(growth.Sub(one), MoneyScale)
```

```ts
// TypeScript: decimal.js through an isolated clone (precision 60, ROUND_HALF_UP)
const r = new Dec(annualRatePercent).div(1200).toDecimalPlaces(INTERMEDIATE_SCALE);
const growth = r.plus(1).pow(months).toDecimalPlaces(INTERMEDIATE_SCALE);
monthly = new Dec(principal).mul(r).mul(growth).div(growth.minus(1)).toDecimalPlaces(MONEY_SCALE);
```

```csharp
// C#: System.Decimal with operators; Math.Pow exists only for double
var r = Math.Round(annualRatePercent / 1200m, IntermediateScale, MidpointRounding.AwayFromZero);
var growth = Math.Round(Pow(1 + r, months), IntermediateScale, MidpointRounding.AwayFromZero);
return Math.Round(principal * r * growth / (growth - 1), MoneyScale, MidpointRounding.AwayFromZero);
```

```rust
// Rust: rust_decimal, a 128-bit Copy type with operators and explicit rounding strategies
let r = (annual_rate_percent / MONTHLY_RATE_DIVISOR).round_dp_with_strategy(20, MidpointAwayFromZero);
let growth = pow(Decimal::ONE + r, n).round_dp_with_strategy(20, MidpointAwayFromZero);
(principal * r * growth / (growth - Decimal::ONE)).round_dp_with_strategy(2, MidpointAwayFromZero)
```

```kotlin
// Kotlin: java.math.BigDecimal; every division names its scale and rounding mode
val r = annualRatePercent.divide(MONTHLY_RATE_DIVISOR, INTERMEDIATE_SCALE, RoundingMode.HALF_UP)
val growth = (BigDecimal.ONE + r).pow(months).setScale(INTERMEDIATE_SCALE, RoundingMode.HALF_UP)
(principal * r * growth).divide(growth - BigDecimal.ONE, MONEY_SCALE, RoundingMode.HALF_UP)
```

```java
// Java: the same BigDecimal, through methods
var r = annualRatePercent.divide(MONTHLY_RATE_DIVISOR, INTERMEDIATE_SCALE, RoundingMode.HALF_UP);
var growth = BigDecimal.ONE.add(r).pow(months).setScale(INTERMEDIATE_SCALE, RoundingMode.HALF_UP);
principal.multiply(r).multiply(growth).divide(growth.subtract(BigDecimal.ONE), MONEY_SCALE, RoundingMode.HALF_UP);
```

```php
// PHP: BcMath\Number; division truncates, so Decimals::divide divides to one more digit and rounds
$r = Decimals::divide($annualRatePercent, 1200, self::INTERMEDIATE_SCALE);
$growth = (new Number(1))->add($r)->pow($months)->round(self::INTERMEDIATE_SCALE, RoundingMode::HalfAwayFromZero);
$monthly = Decimals::divide($principal->mul($r)->mul($growth), $growth->sub(1), self::MONEY_SCALE);
```

```python
# Python: decimal with a dedicated context (60 digits, ROUND_HALF_UP) and explicit quantize steps
r = round_intermediate(d.divide(annual_rate_percent, MONTHLY_RATE_DIVISOR))
growth = round_intermediate(d.power(d.add(ONE, r), months))
monthly = round_money(d.divide(d.multiply(d.multiply(principal, r), growth), d.subtract(growth, ONE)))
```

### Traps met along the way

- **Kotlin:** `BigDecimal`'s `/` operator keeps the dividend's scale, so `6 / 1200` is `0`; it is never
  used. `==` compares the scale as well (`2.0 != 2.00`); comparisons use `compareTo` and `signum()`.
- **Go:** `Decimal.Div` uses the mutable global `decimal.DivisionPrecision`; only `DivRound` and
  `Round` are used, so no global setting can change a result.
- **TypeScript:** decimal.js has one global configuration; the domain uses `Decimal.clone()` so that no
  other code (or library) can change precision or rounding.
- **.NET:** `decimal` has no `Pow`; a six-line squaring loop does it, stopping before the last squaring
  to avoid an overflow for 360-month terms.
- **Java:** the same traps as Kotlin; in addition `divide(divisor)` without a scale throws for a
  non-terminating quotient such as `14 / 1200`.
- **PHP:** `BcMath\Number::div` truncates at the scale it is given and has no rounding mode; correct
  rounding needs one extra digit and an explicit `round()`. `bcmath` is not compiled into the official
  PHP images and must be installed as an extension.
- **Python:** `decimal`'s operators and the built-in `round()` use the thread-local context, whose default
  is 28 digits with **banker's rounding** (`ROUND_HALF_EVEN`), and any library can change it. The domain
  calls the methods of its own `Context` and rounds with `quantize(..., rounding=ROUND_HALF_UP)`.
- **Rust:** `rust_decimal` panics on overflow with the plain operators (the `checked_*` methods return
  `None` instead). The domain only calls the calculation for validated inputs (rate below 100%, at most
  360 months), for which the same squaring loop stays far below the 7.9 × 10²⁸ limit.

## How correctness was checked

Agreement between eight implementations does not prove that any of them is right. Three independent
checks back the numbers:

1. **Reference values in the unit tests**, computed outside the backends' code in Python (the test comments
   name the `decimal` module, and the Python backend's tests exact `fractions.Fraction` arithmetic; the
   oracle below is the check that shares nothing with any backend),
   including textbook cases ($100,000 at 6% for 30 years is $599.55 a month) and a case that lands
   exactly on half a cent ($99.90 over 60 months at 0% is $1.665, rounded to $1.67).
2. **An exact oracle** ([`tools/oracle.mjs`](../tools/oracle.mjs)): the policy reimplemented with
   JavaScript `BigInt` rational arithmetic, sharing no code and no library with the backends. The
   differential test checks every successful calculation against it.
3. **Exact arithmetic without intermediate rounding**, from the same oracle: the payment with `r` and
   `(1 + r)^n` kept as exact fractions, rounded to cents only at the end. It measures whether the
   20-digit intermediate rounding of the policy ever changes a cent.

The reference results ([results.md](results.md#functional-equivalence)) list how many offers were
checked: none differed from the oracle, and exact arithmetic gave the same cent in every tested case. The
policy rounds `r` and `(1 + r)^n` to 20 decimal places, an absolute error of at most 5 × 10⁻²¹ each, so it
can only change a cent when the exact payment lies extremely close to a half-cent boundary; for inputs
constructed to lie there, the policy and exact arithmetic can differ.

decimal.js and Python's `decimal` (60 digits per operation), `System.Decimal` and `rust_decimal`
(28 digits per operation) do not compute `(1 + r)^n` exactly, yet they matched the exact computation of
Go, Kotlin, Java and PHP in every case tested. This is an empirical result over the tested inputs, not a
proof for every possible input. With 28 significant digits, `(1 + r)^n` keeps 20 decimal places only while
it is below 10⁸, which high rates at long terms exceed, and a model of .NET's calculation gave a different
cent from the policy for constructed loans of about $10,000,000,000 and more whose payment lies within
about 10⁻¹⁷ of a cent of a half cent (a model, not a run of the backends;
[details](functional-testing.md#differences-on-inputs-the-tests-do-not-send)).

## Why the speed differs so much

The in-process benchmark ([results.md](results.md#financial-calculations-in-process)) spans more than two
orders of magnitude for one payment: 0.54 µs (`System.Decimal`) to 100 µs (`BcMath\Number`). The times
group by the design of the types and by this algorithm, not by the languages; each stack uses one library,
so this is an observation, not an experiment that changes only the type:

- **Go, Kotlin, Java and PHP compute `(1 + r)^n` exactly.** `r` has 20 decimal places, so `(1 + r)^360`
  has 7,200 decimal places before it is rounded: numbers that grow to about 24,000 bits during the
  repeated squaring. Arbitrary precision pays for that size: Go's `big.Int` needs about 18 µs, Java's
  `BigInteger` about 39 µs (Kotlin and Java run the same JDK code and allocate the same 51 KB per payment),
  and bcmath, which works on decimal digits, about 100 µs.
- **decimal.js and Python's `decimal` round every operation to 60 digits**, so their numbers stay small.
  decimal.js works on arrays of digits in JavaScript (about 15 µs); Python's `decimal` is libmpdec, written
  in C, and needs about 2.7 µs, including the interpreter's overhead.
- **`System.Decimal` and `rust_decimal` are 128-bit value types** (a 96-bit integer with a scale) with
  integer arithmetic on a fixed size: the numbers themselves need no heap allocation (the .NET harness
  measured 64 bytes per payment, outside the arithmetic; Rust none), every product and quotient is rounded
  to 28–29 significant digits, 0.54 and 0.61 µs on the main machine. The same design in two languages gave
  a similar speed there; on the second machine `rust_decimal` took 1.17 µs against .NET's 0.63 µs.

An implementation that rounds the growth factor at every squaring step (as decimal.js, Python and .NET do
by construction) would make Go, Kotlin, Java and PHP much faster. The backends were not tuned for the
benchmark: all eight implement the policy in the most direct way their type allows, and the results show
what that costs.

For a calculator that serves forms, none of the eight is a bottleneck: the slowest needs about 100 µs per
payment. The numbers matter when a service prices large batches, for example re-rating a portfolio after
a rate change. Over HTTP the picture differs again: Python's fast decimal type does not make its API
fast, because the framework and the interpreter cost more per request than the arithmetic
([results.md](results.md#http)).

**On a second machine.** The same harness ran on an AMD Ryzen 7 H 255 (x86-64) with the same inputs, and
every checksum again equalled the oracle's. The order of the types barely changed: the two 128-bit types
first, then CPython's `decimal`, then the arbitrary-precision types and decimal.js, `BcMath\Number` last.
The times did not change by the same factor: `BigDecimal` (Java and Kotlin) took 0.98–1.07× its time on
the M4 Max, `System.Decimal` and `BcMath\Number` 1.12–1.23×, shopspring/decimal 1.3–1.4×, CPython's
`decimal` 1.6–1.7×, decimal.js 1.4–1.8× and `rust_decimal` 1.5–1.9×. Why `BigDecimal` alone ran as fast on
both machines was not investigated. The comparison of the two machines is in
[platforms.md](platforms.md#financial-arithmetic-in-process).

## What a production system would add

- A `Money` type with a currency, not only an amount.
- An explicit, documented rounding mode per product and jurisdiction; banker's rounding, rounding of
  each instalment and last-payment adjustment are common requirements.
- Repayment schedules, APR, fees and day-count conventions, each with its own regulatory rules.
- Property-based tests against an exact oracle over the whole input space, not only random samples.

---

Previous: [Methodology](methodology.md) · Next: [Functional equivalence](functional-testing.md) · [All documents](README.md)
