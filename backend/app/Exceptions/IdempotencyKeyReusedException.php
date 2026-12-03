<?php

namespace App\Exceptions;

use RuntimeException;

/**
 * The same Idempotency-Key was sent with a different request body. That is a client bug
 * (a key reused across two different submissions), not a retry, so it is refused rather
 * than silently returning the first interaction.
 */
final class IdempotencyKeyReusedException extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('This Idempotency-Key was already used for a different interaction.');
    }
}
