<?php

declare(strict_types=1);

namespace App\Domain;

/** A number of months outside 1..360. */
final class MonthsOutOfRange extends \RangeException
{
    public function __construct(public readonly int $months)
    {
        parent::__construct(\sprintf('months must be within 1..%d, got %d', Annuity::MAX_MONTHS, $months));
    }
}
