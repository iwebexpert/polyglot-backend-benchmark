<?php

declare(strict_types=1);

namespace App\Domain;

/** The input violates business rules: the request must be rejected. */
final class InvalidInput extends \DomainException
{
    /** @param non-empty-list<FieldError> $errors every violation, in rule order */
    public function __construct(public readonly array $errors)
    {
        parent::__construct('invalid input');
    }
}
