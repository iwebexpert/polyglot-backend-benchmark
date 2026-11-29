<?php

declare(strict_types=1);

namespace App\Api\Contract;

use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\Constraints as Assert;

/**
 * The structure of a JSON body, checked before it is bound to a DTO.
 *
 * The Serializer stops at the first type error and the Validator only sees a DTO that could be
 * built; the contract (shared with the other backends) reports every structural error at once,
 * with its location, before any business rule runs. So each request DTO declares the shape of
 * its JSON object with Symfony Validator constraints on the decoded array: one constraint list
 * per field, evaluated in sequence (one error per field), plus unknown and missing fields.
 */
final class Shape
{
    /**
     * @param array<string, Constraint> $required
     * @param array<string, Constraint> $optional
     * @param int<0, max>               $minProperties
     */
    public static function object(array $required, array $optional = [], int $minProperties = 0): Constraint
    {
        $collection = new Assert\Collection(
            fields: array_map(static fn (Constraint $c) => new Assert\Required($c), $required)
                + array_map(static fn (Constraint $c) => new Assert\Optional($c), $optional),
            allowExtraFields: false,
            allowMissingFields: false,
            extraFieldsMessage: 'unexpected property',
            missingFieldsMessage: 'required property is missing',
        );

        return 0 === $minProperties ? $collection : new Assert\Sequentially([
            $collection,
            new Assert\Count(min: $minProperties, minMessage: 'expected object with at least {{ limit }} properties'),
        ]);
    }

    /** @param class-string<DecimalString> $type */
    public static function decimalString(string $type): Constraint
    {
        return self::sequence('string', new Assert\Regex(
            pattern: '/'.$type::PATTERN.'/D',
            message: 'expected string matching '.$type::PATTERN,
        ));
    }

    public static function integer(int $minimum, int $maximum): Constraint
    {
        return self::sequence(
            'int',
            new Assert\GreaterThanOrEqual($minimum, message: 'expected number >= {{ compared_value }}'),
            new Assert\LessThanOrEqual($maximum, message: 'expected number <= {{ compared_value }}'),
        );
    }

    public static function boolean(): Constraint
    {
        return self::sequence('bool');
    }

    /** @param class-string<\BackedEnum> $enum */
    public static function enum(string $enum): Constraint
    {
        $values = array_map(static fn (\BackedEnum $case) => $case->value, $enum::cases());

        return self::sequence('string', new Assert\Choice(
            choices: $values,
            message: \sprintf('expected value to be one of "%s"', implode(', ', $values)),
        ));
    }

    /** The JSON type first (null included), then the value: one error per field. */
    private static function sequence(string $type, Constraint ...$constraints): Constraint
    {
        $message = 'expected '.(['int' => 'integer', 'bool' => 'boolean'][$type] ?? $type);

        return new Assert\Sequentially([
            new Assert\NotNull(message: $message),
            new Assert\Type($type, message: $message),
            ...$constraints,
        ]);
    }
}
