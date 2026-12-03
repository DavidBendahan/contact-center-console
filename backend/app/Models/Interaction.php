<?php

namespace App\Models;

use App\Enums\InteractionType;
use Carbon\CarbonImmutable;
use Database\Factories\InteractionFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Append-only record of a customer touchpoint. There is no update or delete endpoint:
 * a support timeline that can be rewritten is not a record of what happened.
 *
 * @property int $id
 * @property int $contact_id
 * @property InteractionType $type
 * @property CarbonImmutable $occurred_at
 * @property string $note
 * @property int $created_by
 * @property string|null $idempotency_key
 * @property string|null $request_fingerprint
 * @property CarbonImmutable $created_at
 * @property-read User|null $author
 * @property-read Contact $contact
 */
class Interaction extends Model
{
    /** @use HasFactory<InteractionFactory> */
    use HasFactory;

    /** @var list<string> */
    protected $fillable = ['contact_id', 'type', 'occurred_at', 'note', 'created_by', 'idempotency_key', 'request_fingerprint'];

    protected function casts(): array
    {
        return [
            'type' => InteractionType::class,
            'occurred_at' => 'immutable_datetime',
            'created_at' => 'immutable_datetime',
            'updated_at' => 'immutable_datetime',
        ];
    }

    /** @return BelongsTo<Contact, $this> */
    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class);
    }

    /** @return BelongsTo<User, $this> */
    public function author(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
