<?php

namespace App\Enums;

enum InteractionType: string
{
    case Phone = 'phone';
    case Email = 'email';
    case Sms = 'sms';
    case Chat = 'chat';

    /** @return list<string> */
    public static function values(): array
    {
        return array_column(self::cases(), 'value');
    }
}
