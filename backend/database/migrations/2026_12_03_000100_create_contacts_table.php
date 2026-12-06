<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('contacts', function (Blueprint $table) {
            $table->id();
            $table->string('name');
            $table->string('email')->nullable();
            $table->string('phone', 40)->nullable();
            // Digits only, maintained by the model. Lets "054-558 1234" match "0545581234".
            $table->string('phone_normalized', 40)->nullable();
            $table->string('company')->nullable();
            $table->foreignId('assigned_agent_id')->nullable()->constrained('users')->nullOnDelete();
            $table->enum('status', ['new', 'active', 'pending', 'resolved'])->default('new');

            // Optimistic-locking token. Incremented on every update; an update that carries a
            // stale version is rejected with 409 instead of silently overwriting. (DECISIONS 4)
            $table->unsignedInteger('version')->default(1);

            // Denormalised MAX(interactions.occurred_at) for this contact. Written in the same
            // transaction as the interaction insert. It is what makes "sort by most recent
            // interaction" an index scan over contacts instead of an aggregate over 10M
            // interaction rows. (DECISIONS 2, ARCHITECTURE 3)
            $table->dateTime('last_interaction_at')->nullable();

            // Archive = soft delete. History is never destroyed through the API.
            $table->dateTime('archived_at')->nullable();
            $table->timestamps();

            // Index design, measured on 250k contacts / 2M interactions (ARCHITECTURE 2):
            //
            //  * `archived_at` follows the equality columns in every list index. Every list
            //    query has `archived_at IS NULL`, which MySQL treats as an equality, so the
            //    filter is answered from the index instead of a row lookup per candidate.
            //  * Every list index ends in (sort column, id): keyset pagination reads rows in
            //    index order with a unique tie-breaker, so the list query shapes this app issues need
            //    no filesort (the archived-only list, a range on archived_at, is the exception).
            //
            // Agent view, the common case: an agent only ever sees their own contacts, so
            // assigned_agent_id is the leading equality on most queries in the system.
            $table->index(['assigned_agent_id', 'archived_at', 'last_interaction_at', 'id'], 'contacts_agent_recent_idx');
            $table->index(['assigned_agent_id', 'archived_at', 'created_at', 'id'], 'contacts_agent_created_idx');
            //
            // Team-lead view filtered by status. Also a covering index for the status counts.
            $table->index(['status', 'archived_at', 'last_interaction_at', 'id'], 'contacts_status_recent_idx');
            $table->index(['status', 'archived_at', 'created_at', 'id'], 'contacts_status_created_idx');
            //
            // Team-lead view with no filter: a plain ordered range scan.
            $table->index(['archived_at', 'last_interaction_at', 'id'], 'contacts_recent_idx');
            $table->index(['archived_at', 'created_at', 'id'], 'contacts_created_idx');
            //
            // Not indexed here: name/email/company/phone (name got sort indexes later, in
            // 2026_12_06_000100). Search is a substring match
            // (LIKE '%term%'), which a B-tree cannot serve. See ARCHITECTURE 2 for the plan.
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('contacts');
    }
};
