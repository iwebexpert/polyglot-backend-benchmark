<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/** A rule an input violates: the field, a message for people and the offending value. */
final readonly class FieldError
{
    public function __construct(
        public string $field,
        public string $message,
        public Number|int $value,
    ) {
    }
}
