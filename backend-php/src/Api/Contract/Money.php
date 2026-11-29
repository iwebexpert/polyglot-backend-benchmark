<?php

declare(strict_types=1);

namespace App\Api\Contract;

/** An amount returned by the API, always with two fractional digits. */
final readonly class Money extends DecimalString
{
    public const string PATTERN = '^-?\d+\.\d{2}$';
    public const string DESCRIPTION = 'Amount in US dollars: a decimal string with exactly 2 fractional digits.';
    public const string EXAMPLE = '2398.20';
}
