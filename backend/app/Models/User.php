<?php

namespace App\Models;

use App\Enums\Role;
use App\Services\AgentDirectory;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

/**
 * @property int $id
 * @property string $name
 * @property string $email
 * @property Role $role
 */
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable;

    /** @var list<string> */
    protected $fillable = ['name', 'email', 'password', 'role'];

    /** @var list<string> */
    protected $hidden = ['password', 'remember_token'];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'role' => Role::class,
        ];
    }

    protected static function booted(): void
    {
        // Staff changes are the only thing that changes the agent directory, so they are
        // the only thing that invalidates its cache entry.
        $invalidate = fn () => app(AgentDirectory::class)->invalidate();
        static::saved($invalidate);
        static::deleted($invalidate);
    }

    public function isTeamLead(): bool
    {
        return $this->role === Role::TeamLead;
    }

    /** @return HasMany<Contact, $this> */
    public function assignedContacts(): HasMany
    {
        return $this->hasMany(Contact::class, 'assigned_agent_id');
    }
}
