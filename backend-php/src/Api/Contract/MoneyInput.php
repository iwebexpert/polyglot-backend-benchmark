<?php

declare(strict_types=1);

namespace App\Api\Contract;

/** A non-negative amount sent by a client. */
final readonly class MoneyInput extends DecimalString
{
    public const string PATTERN = '^\d{1,12}(\.\d{1,2})?$';
    public const string DESCRIPTION = 'Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.';
    public const string EXAMPLE = '500000.00';
}
