<?php

declare(strict_types=1);

namespace App\Api\Contract;

use OpenApi\Attributes as OA;

#[OA\Schema(required: ['location', 'message'])]
final readonly class ErrorDetail
{
    public function __construct(
        #[OA\Property(description: "Where the error occurred, e.g. 'body.downPayment' or 'path.id'")]
        public string $location,
        #[OA\Property(description: 'Error message text')]
        public string $message,
        #[OA\Property(description: 'The value at the given location')]
        public mixed $value = null,
    ) {
    }
}
