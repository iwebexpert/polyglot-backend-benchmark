<?php

declare(strict_types=1);

namespace App\Api\Contract;

use App\Domain\Annuity;
use App\Domain\Decimals;
use BcMath\Number;
use Nelmio\ApiDocBundle\Model\Model;
use Nelmio\ApiDocBundle\ModelDescriber\SelfDescribingModelInterface;
use OpenApi\Annotations\Schema;

/**
 * A decimal string on the wire. Money never travels as a JSON number: JavaScript would parse it
 * into a binary float. Each subclass is a named OpenAPI component with a pattern, a description
 * and an example; responses always carry exactly two fractional digits.
 */
abstract readonly class DecimalString implements SelfDescribingModelInterface
{
    public const string PATTERN = '';
    public const string DESCRIPTION = '';
    public const string EXAMPLE = '';

    final public function __construct(public Number $value)
    {
    }

    /** Parses text matching the pattern (ASCII digits only) into an exact decimal. */
    public static function parse(string $text): ?static
    {
        return static::matches($text) ? new static(new Number($text)) : null;
    }

    /** @phpstan-assert-if-true numeric-string $text */
    public static function matches(string $text): bool
    {
        // Without the /u modifier PCRE's \d matches ASCII digits only; /D makes "$" match at the
        // very end, as in the JSON Schema pattern (otherwise it would accept a trailing newline).
        return 1 === preg_match('/'.static::PATTERN.'/D', $text);
    }

    public function toWire(): string
    {
        return Decimals::fixed($this->value, Annuity::MONEY_SCALE);
    }

    public static function describe(Schema $schema, Model $model): void
    {
        $schema->type = 'string';
        $schema->pattern = static::PATTERN;
        $schema->description = static::DESCRIPTION;
        $schema->examples = [static::EXAMPLE];
    }
}
