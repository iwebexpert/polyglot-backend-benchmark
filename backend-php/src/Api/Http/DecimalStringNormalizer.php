<?php

declare(strict_types=1);

namespace App\Api\Http;

use App\Api\Contract\DecimalString;
use App\Api\Contract\Money;
use App\Api\Contract\MoneyInput;
use App\Api\Contract\Percent;
use Symfony\Component\Serializer\Exception\NotNormalizableValueException;
use Symfony\Component\Serializer\Normalizer\DenormalizerInterface;
use Symfony\Component\Serializer\Normalizer\NormalizerInterface;

/** Decimal strings on the wire: "6.00" ↔ Percent, MoneyInput and Money. */
final class DecimalStringNormalizer implements NormalizerInterface, DenormalizerInterface
{
    /** @param array<string, mixed> $context */
    public function normalize(mixed $data, ?string $format = null, array $context = []): string
    {
        \assert($data instanceof DecimalString);

        return $data->toWire();
    }

    /** @param array<string, mixed> $context */
    public function supportsNormalization(mixed $data, ?string $format = null, array $context = []): bool
    {
        return $data instanceof DecimalString;
    }

    /** @param array<string, mixed> $context */
    public function denormalize(mixed $data, string $type, ?string $format = null, array $context = []): DecimalString
    {
        \assert(\is_string($data) && is_subclass_of($type, DecimalString::class));

        return $type::parse($data) ?? throw new NotNormalizableValueException('expected string matching '.$type::PATTERN);
    }

    /** @param array<string, mixed> $context */
    public function supportsDenormalization(mixed $data, string $type, ?string $format = null, array $context = []): bool
    {
        return \is_string($data) && is_subclass_of($type, DecimalString::class);
    }

    public function getSupportedTypes(?string $format): array
    {
        return [MoneyInput::class => true, Money::class => true, Percent::class => true];
    }
}
