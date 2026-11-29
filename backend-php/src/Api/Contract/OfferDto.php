<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Offer;
use OpenApi\Attributes as OA;

/** Published as the "Offer" component. */
#[OA\Schema(
    description: 'The offer of one program: a payment, or the reasons it is unavailable.',
    required: ['programId', 'programName', 'available', 'annualRate', 'loanAmount', 'reasons'],
    additionalProperties: false,
)]
final readonly class OfferDto
{
    /** @param list<ReasonDto> $reasons */
    public function __construct(
        #[OA\Property(example: 'bank-a')]
        public string $programId,
        #[OA\Property(example: 'Bank A')]
        public string $programName,
        public bool $available,
        #[OA\Property(description: 'Annual interest rate, %.')]
        public Percent $annualRate,
        #[OA\Property(description: 'Price minus down payment.', example: '400000.00')]
        public Money $loanAmount,
        #[OA\Property(description: 'Present only when the program is available.')]
        public ?PaymentDto $payment,
        #[OA\Property(description: 'Why the program is unavailable; empty when available.')]
        public array $reasons,
    ) {
    }

    public static function from(Offer $offer): self
    {
        return new self(
            $offer->program->id,
            $offer->program->name,
            null !== $offer->payment,
            new Percent($offer->program->annualRate),
            new Money($offer->loanAmount),
            null === $offer->payment ? null : PaymentDto::from($offer->payment),
            array_map(ReasonDto::from(...), $offer->reasons),
        );
    }
}
