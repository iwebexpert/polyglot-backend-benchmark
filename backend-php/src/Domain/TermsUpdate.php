<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/** Program terms to change; null fields stay as they are. */
final readonly class TermsUpdate
{
    public function __construct(
        public ?Number $annualRate = null,
        public ?Number $minDownPaymentPercent = null,
    ) {
    }
}
