<?php

declare(strict_types=1);

namespace App\Domain;

final readonly class Reason
{
    public function __construct(
        public ReasonCode $code,
        public string $message,
    ) {
    }
}
