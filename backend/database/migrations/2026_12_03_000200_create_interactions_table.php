<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('interactions', function (Blueprint $table) {
            $table->id();
            // restrict, not cascade: contacts are archived, never hard-deleted through the API,
            // and removing a contact's history should never happen as a side effect.
            $table->foreignId('contact_id')->constrained('contacts')->restrictOnDelete();
            $table->enum('type', ['phone', 'email', 'sms', 'chat']);
            // Exposed in the API as `timestamp`. Named occurred_at here because `timestamp`
            // is a MySQL type keyword and because it can differ from created_at (an agent
            // logging a call ten minutes after it ended).
            $table->dateTime('occurred_at');
            $table->text('note');
            // created_by gets its own index automatically from the foreign key.
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            // Client-supplied key for retry safety, and a SHA-256 of what was asked for (author,
            // type, note, timestamp or "server time"). A replay must match the fingerprint;
            // the same key with any other request is refused. NULL for seeded/imported rows.
            $table->uuid('idempotency_key')->nullable();
            $table->char('request_fingerprint', 64)->nullable();
            $table->timestamps();

            // Contact details timeline: WHERE contact_id = ? ORDER BY occurred_at DESC, id DESC.
            // This is why individual contact pages stay fast at 10M rows.
            $table->index(['contact_id', 'occurred_at', 'id'], 'interactions_contact_timeline_idx');

            // Retry safety lives in the database, not in application code: two concurrent
            // retries cannot both pass a check and both insert. (DECISIONS 3)
            $table->unique(['contact_id', 'idempotency_key'], 'interactions_contact_idempotency_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('interactions');
    }
};
