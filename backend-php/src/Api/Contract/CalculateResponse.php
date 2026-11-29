<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Offer;
use OpenApi\Attributes as OA;

#[OA\Schema(additionalProperties: false)]
final readonly class CalculateResponse
{
    /** @param list<OfferDto> $offers */
    public function __construct(
        #[OA\Property(description: 'One offer per program, in program order.')]
        public array $offers,
    ) {
    }

    /** @param list<Offer> $offers */
    public static function from(array $offers): self
    {
        return new self(array_map(OfferDto::from(...), $offers));
    }
}
