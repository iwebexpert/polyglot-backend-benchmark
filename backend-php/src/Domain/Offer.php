<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

/**
 * The outcome of matching an application against one program: either a payment or every
 * reason the program cannot be offered, never both, never neither.
 */
final readonly class Offer
{
    /** @param list<Reason> $reasons */
    private function __construct(
        public Program $program,
        public Number $loanAmount,
        public ?Payment $payment,
        public array $reasons,
    ) {
    }

    public static function available(Program $program, Number $loanAmount, Payment $payment): self
    {
        return new self($program, $loanAmount, $payment, []);
    }

    /** @param non-empty-list<Reason> $reasons */
    public static function unavailable(Program $program, Number $loanAmount, array $reasons): self
    {
        return new self($program, $loanAmount, null, $reasons);
    }
}
