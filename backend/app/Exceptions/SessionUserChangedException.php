<?php

namespace App\Exceptions;

use RuntimeException;

/** The session now belongs to someone other than the user the browser tab acted for. */
final class SessionUserChangedException extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('You are now signed in as someone else in this browser. Nothing was saved.');
    }
}
