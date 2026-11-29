<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Reason;
use App\Domain\ReasonCode;
use OpenApi\Attributes as OA;

/** Published as the "Reason" component. */
#[OA\Schema(additionalProperties: false)]
final readonly class ReasonDto
{
    public function __construct(
        #[OA\Property(example: 'down_payment_too_low')]
        public ReasonCode $code,
        #[OA\Property(example: 'down payment must be at least 30% of the price (3000000.00)')]
        public string $message,
    ) {
    }

    public static function from(Reason $r): self
    {
        return new self($r->code, $r->message);
    }
}
