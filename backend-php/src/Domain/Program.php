<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/** A bank mortgage program. Percent values are plain numbers: 6 means 6%. */
final readonly class Program
{
    /** @param list<PropertyType> $propertyTypes allowed property types; empty means any */
    public function __construct(
        public string $id,
        public string $name,
        public Number $annualRate,
        public Number $minDownPaymentPercent,
        public array $propertyTypes,
        public bool $familyProgramOnly,
    ) {
    }

    /**
     * A copy with the update applied.
     *
     * @throws InvalidInput every rule the new terms violate
     */
    public function withTerms(TermsUpdate $update): self
    {
        $program = clone ($this, [
            'annualRate' => $update->annualRate ?? $this->annualRate,
            'minDownPaymentPercent' => $update->minDownPaymentPercent ?? $this->minDownPaymentPercent,
        ]);
        Rules::validate($program, Rules::PROGRAM_CHECKS);

        return $program;
    }
}
