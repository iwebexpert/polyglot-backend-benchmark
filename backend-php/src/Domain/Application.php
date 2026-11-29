<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/** What a borrower submits to get offers. */
final readonly class Application
{
    public const int MIN_TERM_YEARS = 5;
    public const int MAX_TERM_YEARS = 30;

    public function __construct(
        public Number $price,
        public Number $downPayment,
        public int $termYears,
        public PropertyType $propertyType, // a closed enum: an unknown value cannot get this far
        public bool $familyProgram, // the borrower meets the family mortgage program conditions
    ) {
    }
}
