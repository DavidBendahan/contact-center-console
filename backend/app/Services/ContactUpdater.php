<?php

namespace App\Services;

use App\Exceptions\EditConflictException;
use App\Models\Contact;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * Every write to a contact's fields goes through here (edit, reassignment, archive,
 * restore), so all of them follow one contract:
 *
 *  1. lock the contact row for the length of a very short transaction;
 *  2. re-authorize against that locked, current row (it may have been reassigned or
 *     archived since the request was authorized), so a user who has lost access gets a
 *     404/403 and never sees the record's new state;
 *  3. compare the version the client loaded (optimistic locking, DECISIONS 4): a stale
 *     version is a 409 carrying the current record, which the caller is allowed to see;
 *  4. apply the change and bump the version.
 *
 * The row lock is held for milliseconds, only while saving. Nothing is locked while an
 * agent is looking at a form: that is still optimistic concurrency from the user's
 * point of view.
 */
final class ContactUpdater
{
    /**
     * @param  'update'|'assign'|'archive'|'restore'  $ability
     * @param  array<string, mixed>  $changes  validated attributes only
     * @param  int|null  $expectedVersion  null skips the conflict check: used for archive and
     *                                     restore, which overwrite no field a person edited
     *                                     (they still bump the version, so a stale edit form
     *                                     open elsewhere gets a 409 instead of a silent save)
     */
    public function update(Contact $contact, User $actor, string $ability, array $changes, ?int $expectedVersion): Contact
    {
        return DB::transaction(function () use ($contact, $actor, $ability, $changes, $expectedVersion): Contact {
            $locked = Contact::withTrashed()->whereKey($contact->getKey())->lockForUpdate()->firstOrFail();

            Gate::forUser($actor)->authorize($ability, $locked);

            if ($expectedVersion !== null && $locked->version !== $expectedVersion) {
                throw new EditConflictException($locked->load('assignedAgent'));
            }

            if (array_key_exists('phone', $changes)) {
                $changes['phone_normalized'] = Contact::normalizePhone($changes['phone']);
            }

            $locked->forceFill($changes);
            $locked->version = $locked->version + 1;
            $locked->save();

            return $locked->refresh()->load('assignedAgent');
        }, attempts: 3);
    }
}
