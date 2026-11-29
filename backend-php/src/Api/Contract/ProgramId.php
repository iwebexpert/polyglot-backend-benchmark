<?php

declare(strict_types=1);

namespace App\Api\Contract;

/** The {id} path parameter of a program: at most 64 characters. */
final readonly class ProgramId
{
    public const int MAX_LENGTH = 64;

    public function __construct(public string $value)
    {
    }
}
