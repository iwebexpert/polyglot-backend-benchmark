<?php

declare(strict_types=1);

namespace App\Api\Contract;

use OpenApi\Attributes as OA;

/** RFC 9457 problem details, in the same shape as the other backends: {status, title, detail, errors}. */
#[OA\Schema(required: ['status', 'title', 'detail'])]
final readonly class ErrorModel
{
    /** @param non-empty-list<ErrorDetail>|null $errors */
    public function __construct(
        #[OA\Property(description: 'HTTP status code', format: 'int32', minimum: 0)]
        public int $status,
        #[OA\Property(description: 'A short, human-readable summary of the problem type.')]
        public string $title,
        #[OA\Property(description: 'A human-readable explanation specific to this occurrence of the problem.')]
        public string $detail,
        #[OA\Property(description: 'Individual errors, for validation failures')]
        public ?array $errors = null,
    ) {
    }
}
