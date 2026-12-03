<?php

namespace App\Exceptions;

use App\Models\Contact;
use RuntimeException;

/**
 * Raised when an update carries a version that is no longer current: someone else saved
 * the contact after this client loaded it. Rendered as 409 with the record as it is now,
 * so the UI can show the agent what changed instead of just "error".
 */
final class EditConflictException extends RuntimeException
{
    public function __construct(public readonly Contact $current)
    {
        parent::__construct('This contact was changed by someone else after you opened it. Review the latest version and apply your changes again.');
    }
}
