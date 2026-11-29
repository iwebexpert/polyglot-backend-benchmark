<?php

declare(strict_types=1);

namespace App\Domain;

/** Why a program is unavailable. Clients branch on codes; messages are for people. */
enum ReasonCode: string
{
    case DownPaymentTooLow = 'down_payment_too_low';
    case PropertyTypeNotAllowed = 'property_type_not_allowed';
    case FamilyProgramRequired = 'family_program_required';
}
