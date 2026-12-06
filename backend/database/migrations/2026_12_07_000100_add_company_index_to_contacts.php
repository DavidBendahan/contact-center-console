<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * The company picker (GET /api/companies) lists distinct company names of active
     * contacts in alphabetical order. (archived_at, company) lets a team lead's query read
     * them straight from the index; a name prefix narrows it to a range. An agent's
     * suggestions come through the agent's own index instead (a few thousand rows at most).
     */
    public function up(): void
    {
        Schema::table('contacts', function (Blueprint $table): void {
            $table->index(['archived_at', 'company'], 'contacts_archived_company_idx');
        });
    }

    public function down(): void
    {
        Schema::table('contacts', function (Blueprint $table): void {
            $table->dropIndex('contacts_archived_company_idx');
        });
    }
};
