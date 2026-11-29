<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/**
 * Rounding policy, kept in one place:
 *  - money is rounded once, at the end, to cents, half away from zero;
 *  - non-terminating intermediate values (monthly rate, growth factor) keep 20 fractional digits;
 *  - BcMath\Number is an arbitrary-precision decimal: +, − and × are exact, and every division
 *    names its scale (the / operator would silently truncate).
 */
final class Decimals
{
    public const \RoundingMode COMMERCIAL = \RoundingMode::HalfAwayFromZero;

    /**
     * The quotient rounded half away from zero to $scale fractional digits.
     *
     * bcmath truncates a quotient at the requested scale. Truncating at one extra digit and then
     * rounding gives exactly the half-away-from-zero result: whether the remainder reaches half a
     * unit is decided by that first extra digit alone.
     */
    public static function divide(Number $dividend, Number|int $divisor, int $scale): Number
    {
        return $dividend->div($divisor, $scale + 1)->round($scale, self::COMMERCIAL);
    }

    /** Shortest exact form: 20.00 → "20", 15.50 → "15.5". */
    public static function plain(Number $value): string
    {
        $text = (string) $value;

        return str_contains($text, '.') ? rtrim(rtrim($text, '0'), '.') : $text;
    }

    /** Exactly $scale fractional digits: 6 → "6.00". */
    public static function fixed(Number $value, int $scale): string
    {
        return (string) $value->round($scale, self::COMMERCIAL);
    }
}
