<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Program;
use App\Domain\PropertyType;
use OpenApi\Attributes as OA;

/** Published as the "Program" component (nelmio_api_doc.models.names). */
#[OA\Schema(description: 'A bank program with its current terms.', additionalProperties: false)]
final readonly class ProgramDto
{
    /** @param list<PropertyType> $propertyTypes */
    public function __construct(
        #[OA\Property(example: 'bank-a')]
        public string $id,
        #[OA\Property(example: 'Bank A')]
        public string $name,
        #[OA\Property(description: 'Annual interest rate, %.')]
        public Percent $annualRate,
        #[OA\Property(description: 'Minimum down payment, % of the property price.', example: '20.00')]
        public Percent $minDownPaymentPercent,
        #[OA\Property(description: 'Allowed property types; empty means any.', example: ['new_building'])]
        public array $propertyTypes,
        #[OA\Property(description: 'Only for borrowers who meet the family program conditions.')]
        public bool $familyProgramOnly,
    ) {
    }

    public static function from(Program $p): self
    {
        return new self(
            $p->id,
            $p->name,
            new Percent($p->annualRate),
            new Percent($p->minDownPaymentPercent),
            $p->propertyTypes,
            $p->familyProgramOnly,
        );
    }
}
