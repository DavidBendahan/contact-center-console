<?php

namespace App\Enums;

enum ContactStatus: string
{
    case New = 'new';
    case Active = 'active';
    case Pending = 'pending';
    case Resolved = 'resolved';

    /** @return list<string> */
    public static function values(): array
    {
        return array_column(self::cases(), 'value');
    }
}
