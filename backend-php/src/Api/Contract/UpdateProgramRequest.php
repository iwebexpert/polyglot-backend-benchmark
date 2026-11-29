<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\TermsUpdate;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraint;

#[OA\Schema(
    description: 'New program terms. Fields that are not sent stay unchanged.',
    additionalProperties: false,
    minProperties: 1,
)]
final readonly class UpdateProgramRequest implements RequestBody
{
    public function __construct(
        #[OA\Property(description: 'New annual interest rate, %. Must be greater than 0.', example: '5.50')]
        public ?Percent $annualRate = null,
        #[OA\Property(description: 'New minimum down payment, % of the property price.', example: '15.00')]
        public ?Percent $minDownPaymentPercent = null,
    ) {
    }

    public static function shape(): Constraint
    {
        return Shape::object([], [
            'annualRate' => Shape::decimalString(Percent::class),
            'minDownPaymentPercent' => Shape::decimalString(Percent::class),
        ], minProperties: 1);
    }

    public function toDomain(): TermsUpdate
    {
        return new TermsUpdate($this->annualRate?->value, $this->minDownPaymentPercent?->value);
    }
}
