<?php

declare(strict_types=1);

namespace App\Domain;

/**
 * Business rules as plain functions in lists. Input checks reject a request; eligibility rules
 * explain why one program cannot be offered for a valid application.
 */
final class Rules
{
    // -------------------------------------------------------------------------------------
    // Input validation: the input itself is wrong, the request must be rejected.
    // -------------------------------------------------------------------------------------

    /** @var list<\Closure(Application): ?FieldError> */
    public const array APPLICATION_CHECKS = [
        self::pricePositive(...),
        self::downPaymentNotNegative(...),
        self::downPaymentBelowPrice(...),
        self::termWithinLimits(...),
    ];

    /** @var list<\Closure(Program): ?FieldError> */
    public const array PROGRAM_CHECKS = [
        self::annualRateInRange(...),
        self::minDownPaymentInRange(...),
    ];

    // -------------------------------------------------------------------------------------
    // Eligibility: the input is valid, but a particular program cannot be offered.
    // -------------------------------------------------------------------------------------

    /** @var list<\Closure(Program, Application): ?Reason> */
    public const array ELIGIBILITY_RULES = [
        self::minDownPayment(...),
        self::allowedPropertyType(...),
        self::familyProgramOnly(...),
    ];

    /**
     * Runs all checks and reports every violation at once.
     *
     * @template T of object
     *
     * @param T                              $value
     * @param list<\Closure(T): ?FieldError> $checks
     *
     * @throws InvalidInput
     */
    public static function validate(object $value, array $checks): void
    {
        $errors = [];
        foreach ($checks as $check) {
            $error = $check($value);
            if (null !== $error) {
                $errors[] = $error;
            }
        }
        if ([] !== $errors) {
            throw new InvalidInput($errors);
        }
    }

    public static function pricePositive(Application $a): ?FieldError
    {
        return $a->price->compare(0) <= 0
            ? new FieldError('price', 'must be greater than 0', $a->price)
            : null;
    }

    public static function downPaymentNotNegative(Application $a): ?FieldError
    {
        return $a->downPayment->compare(0) < 0
            ? new FieldError('downPayment', 'must not be negative', $a->downPayment)
            : null;
    }

    public static function downPaymentBelowPrice(Application $a): ?FieldError
    {
        return $a->downPayment->compare($a->price) >= 0
            ? new FieldError('downPayment', 'must be less than the property price', $a->downPayment)
            : null;
    }

    public static function termWithinLimits(Application $a): ?FieldError
    {
        return $a->termYears < Application::MIN_TERM_YEARS || $a->termYears > Application::MAX_TERM_YEARS
            ? new FieldError(
                'termYears',
                \sprintf('must be within %d..%d years', Application::MIN_TERM_YEARS, Application::MAX_TERM_YEARS),
                $a->termYears,
            )
            : null;
    }

    public static function annualRateInRange(Program $p): ?FieldError
    {
        return $p->annualRate->compare(0) <= 0 || $p->annualRate->compare(100) >= 0
            ? new FieldError('annualRate', 'must be greater than 0 and less than 100', $p->annualRate)
            : null;
    }

    public static function minDownPaymentInRange(Program $p): ?FieldError
    {
        return $p->minDownPaymentPercent->compare(0) < 0 || $p->minDownPaymentPercent->compare(100) >= 0
            ? new FieldError('minDownPaymentPercent', 'must be at least 0 and less than 100', $p->minDownPaymentPercent)
            : null;
    }

    public static function minDownPayment(Program $p, Application $a): ?Reason
    {
        // downPayment / price >= min / 100, rewritten without division to stay exact.
        if ($a->downPayment->mul(100)->compare($a->price->mul($p->minDownPaymentPercent)) >= 0) {
            return null;
        }
        // Dividing by 100 is exact with two more fractional digits; the amount rounds up to cents.
        $product = $a->price->mul($p->minDownPaymentPercent);
        $required = $product->div(100, $product->scale + 2)->round(Annuity::MONEY_SCALE, \RoundingMode::PositiveInfinity);

        return new Reason(
            ReasonCode::DownPaymentTooLow,
            \sprintf(
                'down payment must be at least %s%% of the price (%s)',
                Decimals::plain($p->minDownPaymentPercent),
                Decimals::fixed($required, Annuity::MONEY_SCALE),
            ),
        );
    }

    public static function allowedPropertyType(Program $p, Application $a): ?Reason
    {
        if ([] === $p->propertyTypes || \in_array($a->propertyType, $p->propertyTypes, true)) {
            return null;
        }

        return new Reason(
            ReasonCode::PropertyTypeNotAllowed,
            'property type must be one of: '.implode(', ', array_map(static fn (PropertyType $t) => $t->value, $p->propertyTypes)),
        );
    }

    public static function familyProgramOnly(Program $p, Application $a): ?Reason
    {
        return $p->familyProgramOnly && !$a->familyProgram
            ? new Reason(ReasonCode::FamilyProgramRequired, 'available only to family program participants')
            : null;
    }

    /**
     * Every reason the program is unavailable for a valid application; empty means available.
     *
     * @return list<Reason>
     */
    public static function checkEligibility(Program $program, Application $application): array
    {
        $reasons = [];
        foreach (self::ELIGIBILITY_RULES as $rule) {
            $reason = $rule($program, $application);
            if (null !== $reason) {
                $reasons[] = $reason;
            }
        }

        return $reasons;
    }
}
