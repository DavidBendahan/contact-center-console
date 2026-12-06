<?php

/*
 * Company picker queries (GET /api/companies) against the *_bench database: the controller's
 * exact SQL for a team lead and the busiest agent, empty search and a typed prefix.
 * Run: docker compose exec -e DB_DATABASE=contact_center_bench app php benchmarks/companies.php
 */

use App\Http\Controllers\Api\CompanyController;
use App\Http\Requests\ListCompaniesRequest;
use App\Models\User;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if (! str_ends_with((string) DB::selectOne('SELECT DATABASE() AS db')->db, '_bench')) {
    fwrite(STDERR, "Run this against a *_bench database.\n");
    exit(2);
}
$lead = User::where('role', 'team_lead')->firstOrFail();
$agent = User::where('role', 'agent')->withCount('assignedContacts')->orderByDesc('assigned_contacts_count')->firstOrFail();
$prefix = substr((string) DB::table('contacts')->whereNotNull('company')->value('company'), 0, 3);

function sqlFor(User $user, string $search): string
{
    $sql = '';
    DB::listen(function (QueryExecuted $q) use (&$sql): void {
        $sql = $q->toRawSql();
    });
    $request = ListCompaniesRequest::create('/api/companies', 'GET', ['search' => $search]);
    $request->setUserResolver(fn () => $user);
    $request->setContainer(app())->validateResolved();
    app(CompanyController::class)->index($request);
    DB::getEventDispatcher()->forget(QueryExecuted::class);

    return $sql;
}

printf("contacts: %d\n\n| Scenario | Median of 7 |\n|---|---|\n", DB::table('contacts')->count());
foreach ([['Team lead, empty', $lead, ''], ["Team lead, \"{$prefix}\"", $lead, $prefix], ['Agent, empty', $agent, ''], ["Agent, \"{$prefix}\"", $agent, $prefix]] as [$name, $user, $search]) {
    $sql = sqlFor($user, $search);
    DB::select($sql);
    $t = [];
    for ($i = 0; $i < 7; $i++) {
        $s = hrtime(true);
        DB::select($sql);
        $t[] = (hrtime(true) - $s) / 1e6;
    }
    sort($t);
    printf("| %s | %.2f ms |\n", $name, $t[3]);
    $plan = DB::select('EXPLAIN ANALYZE '.$sql);
    fwrite(STDERR, "## {$name}\n".substr((string) array_values((array) $plan[0])[0], 0, 600)."\n\n");
}
