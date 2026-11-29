<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Program;
use OpenApi\Attributes as OA;

#[OA\Schema(additionalProperties: false)]
final readonly class ProgramList
{
    /** @param list<ProgramDto> $programs */
    public function __construct(public array $programs)
    {
    }

    /** @param list<Program> $programs */
    public static function from(array $programs): self
    {
        return new self(array_map(ProgramDto::from(...), $programs));
    }
}
