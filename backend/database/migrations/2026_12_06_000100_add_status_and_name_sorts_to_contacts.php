<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Sort by status (in workflow order: new, active, pending, resolved) and by name.
 *
 * Keyset pagination needs a real, indexed column to seek on, so the workflow order is a
 * stored generated column: MySQL keeps it in step with `status` on every write, the app
 * never writes it, and an index can cover it. Same index shape as the existing list
 * indexes: (equality columns, archived_at, sort column, id). See DECISIONS 1.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('contacts', function (Blueprint $table) {
            $table->unsignedTinyInteger('status_rank')
                ->storedAs("CASE status WHEN 'new' THEN 1 WHEN 'active' THEN 2 WHEN 'pending' THEN 3 ELSE 4 END")
                ->after('status');

            $table->index(['assigned_agent_id', 'archived_at', 'status_rank', 'id'], 'contacts_agent_status_idx');
            $table->index(['archived_at', 'status_rank', 'id'], 'contacts_status_rank_idx');
            $table->index(['assigned_agent_id', 'archived_at', 'name', 'id'], 'contacts_agent_name_idx');
            $table->index(['archived_at', 'name', 'id'], 'contacts_name_idx');
        });
    }

    public function down(): void
    {
        Schema::table('contacts', function (Blueprint $table) {
            $table->dropIndex('contacts_agent_status_idx');
            $table->dropIndex('contacts_status_rank_idx');
            $table->dropIndex('contacts_agent_name_idx');
            $table->dropIndex('contacts_name_idx');
            $table->dropColumn('status_rank');
        });
    }
};
