<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

final readonly class Payment
{
    public function __construct(
        public Number $monthly, // fixed monthly payment
        public Number $total, // monthly × number of months
        public Number $overpayment, // total − principal
    ) {
    }
}
