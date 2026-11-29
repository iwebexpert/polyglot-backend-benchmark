<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Application;
use App\Domain\PropertyType;
use OpenApi\Attributes as OA;
use Symfony\Component\Validator\Constraint;

#[OA\Schema(description: 'A loan application.', additionalProperties: false)]
final readonly class CalculateRequest implements RequestBody
{
    public function __construct(
        #[OA\Property(description: 'Property price. Must be greater than 0.', example: '500000')]
        public MoneyInput $price,
        #[OA\Property(description: 'Down payment. Must be less than the price.', example: '100000')]
        public MoneyInput $downPayment,
        #[OA\Property(
            description: 'Loan term in years.',
            format: 'int32',
            maximum: Application::MAX_TERM_YEARS,
            minimum: Application::MIN_TERM_YEARS,
            example: 30,
        )]
        public int $termYears,
        #[OA\Property(example: 'new_building')]
        public PropertyType $propertyType,
        #[OA\Property(description: 'The borrower meets the family mortgage program conditions.', example: true)]
        public bool $familyProgram,
    ) {
    }

    public static function shape(): Constraint
    {
        return Shape::object([
            'price' => Shape::decimalString(MoneyInput::class),
            'downPayment' => Shape::decimalString(MoneyInput::class),
            'termYears' => Shape::integer(Application::MIN_TERM_YEARS, Application::MAX_TERM_YEARS),
            'propertyType' => Shape::enum(PropertyType::class),
            'familyProgram' => Shape::boolean(),
        ]);
    }

    public function toDomain(): Application
    {
        return new Application(
            $this->price->value,
            $this->downPayment->value,
            $this->termYears,
            $this->propertyType,
            $this->familyProgram,
        );
    }
}
