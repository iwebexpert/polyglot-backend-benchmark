<?php

declare(strict_types=1);

namespace App\Domain;

/** The kind of property being bought. The value is the wire name, also used in messages. */
enum PropertyType: string
{
    case NewBuilding = 'new_building';
    case Secondary = 'secondary';
}
