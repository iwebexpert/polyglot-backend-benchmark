<?php

declare(strict_types=1);

namespace App\Api\Contract;

/** A percentage from 0 to 99.99. */
final readonly class Percent extends DecimalString
{
    public const string PATTERN = '^\d{1,2}(\.\d{1,2})?$';
    public const string DESCRIPTION = 'Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.';
    public const string EXAMPLE = '6.00';
}
