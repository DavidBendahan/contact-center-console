<?php

namespace App\Models;

use App\Enums\ContactStatus;
use Carbon\CarbonImmutable;
use Database\Factories\ContactFactory;
use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * @property int $id
 * @property string $name
 * @property string|null $email
 * @property string|null $phone
 * @property string|null $phone_normalized
 * @property string|null $company
 * @property int|null $assigned_agent_id
 * @property ContactStatus $status
 * @property int $version
 * @property CarbonImmutable|null $last_interaction_at
 * @property CarbonImmutable|null $archived_at
 * @property CarbonImmutable $created_at
 * @property CarbonImmutable $updated_at
 * @property-read User|null $assignedAgent
 */
class Contact extends Model
{
    /** @use HasFactory<ContactFactory> */
    use HasFactory;

    // Archive is implemented as Laravel's soft delete on an `archived_at` column, so every
    // query excludes archived contacts by default and the archived path is explicit.
    use SoftDeletes;

    public const DELETED_AT = 'archived_at';

    /** @var list<string> */
    protected $fillable = ['name', 'email', 'phone', 'company', 'status', 'assigned_agent_id'];

    /** @var array<string, mixed> */
    protected $attributes = ['status' => 'new', 'version' => 1];

    protected function casts(): array
    {
        return [
            'status' => ContactStatus::class,
            'version' => 'integer',
            'last_interaction_at' => 'immutable_datetime',
            'archived_at' => 'immutable_datetime',
            'created_at' => 'immutable_datetime',
            'updated_at' => 'immutable_datetime',
        ];
    }

    protected static function booted(): void
    {
        static::saving(function (Contact $contact): void {
            if ($contact->isDirty('phone')) {
                $contact->phone_normalized = self::normalizePhone($contact->phone);
            }
        });
    }

    public static function normalizePhone(?string $phone): ?string
    {
        if ($phone === null) {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $phone);

        return $digits === '' ? null : $digits;
    }

    /**
     * Which contacts may this user see at all. Agents: only their own, never archived ones
     * (the same rule as ContactPolicy::view). Team leads: all.
     *
     * This is the list-side half of authorization (the policy is the record-side half).
     * Applied in the query, not by filtering rows afterwards, so pagination and counts are
     * correct and nothing outside the user's scope is ever read.
     *
     * @param  Builder<Contact>  $query
     */
    #[Scope]
    protected function visibleTo(Builder $query, User $user): void
    {
        if (! $user->isTeamLead()) {
            $query->where('assigned_agent_id', $user->id)->whereNull('archived_at');
        }
    }

    /** @return BelongsTo<User, $this> */
    public function assignedAgent(): BelongsTo
    {
        return $this->belongsTo(User::class, 'assigned_agent_id');
    }

    /** @return HasMany<Interaction, $this> */
    public function interactions(): HasMany
    {
        return $this->hasMany(Interaction::class);
    }
}
