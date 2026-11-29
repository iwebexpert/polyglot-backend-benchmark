<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Payment;
use OpenApi\Attributes as OA;

/** Published as the "Payment" component. */
#[OA\Schema(additionalProperties: false)]
final readonly class PaymentDto
{
    public function __construct(
        #[OA\Property(description: 'Monthly annuity payment.')]
        public Money $monthly,
        #[OA\Property(description: 'Sum of all payments.', example: '863352.00')]
        public Money $total,
        #[OA\Property(description: 'Total minus loan amount.', example: '463352.00')]
        public Money $overpayment,
    ) {
    }

    public static function from(Payment $p): self
    {
        return new self(new Money($p->monthly), new Money($p->total), new Money($p->overpayment));
    }
}
