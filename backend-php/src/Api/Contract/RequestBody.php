<?php

declare(strict_types=1);

namespace App\Api\Contract;

use Symfony\Component\Validator\Constraint;

/** A JSON request body: its shape is checked before the Serializer binds it to the class. */
interface RequestBody
{
    public static function shape(): Constraint;
}
