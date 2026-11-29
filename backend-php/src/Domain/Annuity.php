<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

final class Annuity
{
    public const int MONEY_SCALE = 2;
    public const int MAX_MONTHS = Application::MAX_TERM_YEARS * 12;
    private const int INTERMEDIATE_SCALE = 20;
    private const int MONTHLY_RATE_DIVISOR = 1200; // 12 months × 100%

    /**
     * Fixed monthly payment of an annuity loan:
     *
     *     A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,
     *
     * and A = P / n for a zero rate. The total is A × n: the last-payment adjustment of a real
     * repayment schedule is out of scope.
     *
     * @throws MonthsOutOfRange
     */
    public static function payment(Number $principal, Number $annualRatePercent, int $months): Payment
    {
        if ($months < 1 || $months > self::MAX_MONTHS) {
            throw new MonthsOutOfRange($months);
        }
        $r = Decimals::divide($annualRatePercent, self::MONTHLY_RATE_DIVISOR, self::INTERMEDIATE_SCALE);

        if (0 === $r->compare(0)) {
            $monthly = Decimals::divide($principal, $months, self::MONEY_SCALE);
        } else {
            // pow() with a positive integer exponent is exact (20 × n fractional digits).
            $growth = (new Number(1))->add($r)->pow($months)->round(self::INTERMEDIATE_SCALE, Decimals::COMMERCIAL);
            $monthly = Decimals::divide($principal->mul($r)->mul($growth), $growth->sub(1), self::MONEY_SCALE);
        }

        $total = $monthly->mul($months);

        return new Payment($monthly, $total, $total->sub($principal));
    }
}
