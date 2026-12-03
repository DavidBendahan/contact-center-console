<?php

namespace App\Services;

use App\Exceptions\EditConflictException;
use App\Models\Contact;
use Illuminate\Support\Facades\DB;

/**
 * Optimistic locking (DECISIONS 4).
 *
 * The client sends back the `version` it loaded. The UPDATE only matches if the row still
 * has that version, and bumps it in the same statement, so the check and the write are a
 * single atomic operation in MySQL. There is no read-then-write window for a second agent
 * to slip through, and no lock is held while an agent is looking at the form.
 */
final class ContactUpdater
{
    /**
     * @param  array<string, mixed>  $changes  validated, fillable attributes only
     */
    public function update(Contact $contact, array $changes, int $expectedVersion): Contact
    {
        if (array_key_exists('phone', $changes)) {
            $changes['phone_normalized'] = Contact::normalizePhone($changes['phone']);
        }

        foreach ($changes as $key => $value) {
            if ($value instanceof \BackedEnum) {
                $changes[$key] = $value->value;
            }
        }

        $affected = Contact::query()
            ->whereKey($contact->getKey())
            ->where('version', $expectedVersion)
            ->update([
                ...$changes,
                'version' => DB::raw('version + 1'),
                'updated_at' => now(),
            ]);

        $fresh = Contact::withTrashed()->with('assignedAgent')->whereKey($contact->getKey())->firstOrFail();

        if ($affected === 0) {
            throw new EditConflictException($fresh);
        }

        return $fresh;
    }
}
