<?php

/**
 * Reproducible query benchmarks behind the numbers in ARCHITECTURE.md.
 *
 * It runs the application's REAL query code (ContactListQuery, KeysetPaginator, ContactStats)
 * against a production-sized database, captures the SQL those classes issue, and for each
 * statement records EXPLAIN ANALYZE and the median of repeated executions. Two deliberately
 * naive alternatives (OFFSET paging, sorting by an aggregate) are measured the same way for
 * comparison.
 *
 * Setup (a separate database, so dev data is untouched), from backend/:
 *
 *   mysql -uroot -e "CREATE DATABASE contact_center_bench"        # grant your DB user on it
 *   DB_DATABASE=contact_center_bench php artisan migrate:fresh --seed --force
 *   DB_DATABASE=contact_center_bench php artisan demo:generate-volume --contacts=250000 --interactions=2000000
 *   DB_DATABASE=contact_center_bench php artisan contacts:reconcile-last-interaction --sync --chunk=2000
 *   DB_DATABASE=contact_center_bench php benchmarks/run.php
 *
 * Writes benchmarks/results/<mysql version>/summary.md and explain.txt.
 * The generator is seeded, so the same options produce the same rows, except that dates
 * are relative to the moment it ran.
 */

use App\Http\Requests\ListContactsRequest;
use App\Models\Contact;
use App\Models\User;
use App\Services\ContactListQuery;
use App\Services\ContactStats;
use App\Support\KeysetCursor;
use App\Support\KeysetPaginator;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$database = (string) DB::selectOne('SELECT DATABASE() AS db')->db;
if (! str_ends_with($database, '_bench')) {
    fwrite(STDERR, "Run this against a *_bench database (got {$database}).\n");
    exit(2);
}
config(['cache.default' => 'array']); // measure MySQL, never a cache hit
const RUNS = 7;

$version = (string) DB::selectOne('SELECT VERSION() AS v')->v;
$counts = ['contacts' => DB::table('contacts')->count(), 'interactions' => DB::table('interactions')->count()];
$lead = User::where('role', 'team_lead')->firstOrFail();
$agent = User::where('role', 'agent')->withCount('assignedContacts')->orderByDesc('assigned_contacts_count')->firstOrFail();
$busiest = (int) DB::table('interactions')->select('contact_id')->groupBy('contact_id')->orderByRaw('COUNT(*) DESC')->value('contact_id');
$list = app(ContactListQuery::class);
$timelineContact = Contact::withTrashed()->findOrFail($busiest);
$timelineOwner = $timelineContact->assigned_agent_id !== null
    ? User::findOrFail($timelineContact->assigned_agent_id)
    : User::where('role', 'team_lead')->firstOrFail();

/** Runs $fn and returns the first SELECT it issued on `contacts` or `interactions`, with bindings inlined. */
function capture(Closure $fn): string
{
    $captured = [];
    DB::listen(function (QueryExecuted $q) use (&$captured): void {
        $captured[] = $q->toRawSql();
    });
    $fn();
    DB::getEventDispatcher()->forget(QueryExecuted::class);

    foreach ($captured as $sql) {
        if (preg_match('/^select .* from `(contacts|interactions)`/i', $sql)) {
            return $sql;
        }
    }
    throw new RuntimeException('No query captured.');
}

/** @return array{median_ms: float, explain: string} */
function measure(string $sql): array
{
    DB::select($sql); // warm the buffer pool
    $times = [];
    for ($i = 0; $i < RUNS; $i++) {
        $t = hrtime(true);
        DB::select($sql);
        $times[] = (hrtime(true) - $t) / 1e6;
    }
    sort($times);
    $explain = implode("\n", array_map(fn ($r) => (array) $r === [] ? '' : array_values((array) $r)[0], DB::select('EXPLAIN ANALYZE '.$sql)));

    return ['median_ms' => $times[intdiv(RUNS, 2)], 'explain' => $explain];
}

$page = fn (User $user, array $filters, string $sort = 'last_interaction_at', ?string $cursor = null, string $direction = 'desc') => KeysetPaginator::paginate(
    query: $list->build($user, $filters)->with('assignedAgent:id,name'),
    sortColumn: ListContactsRequest::SORT_COLUMNS[$sort] ?? $sort, direction: $direction, perPage: 25, cursorToken: $cursor, cursorSortName: $sort,
);

// The row at depth 200,000 in (created_at desc, id desc): a deep keyset page starts after it.
$deep = DB::table('contacts')->whereNull('archived_at')->orderByDesc('created_at')->orderByDesc('id')->offset(199_999)->first();
$deepCursor = (new KeysetCursor('created_at', 'desc', (string) $deep->created_at, (int) $deep->id))->encode();

$scenarios = [
    'Team lead, first page, most recent interaction' => capture(fn () => $page($lead, [])),
    'Agent, first page, most recent interaction' => capture(fn () => $page($agent, [])),
    'Agent + status=pending, first page' => capture(fn () => $page($agent, ['status' => 'pending'])),
    'Team lead + status=pending, first page' => capture(fn () => $page($lead, ['status' => 'pending'])),
    'Team lead, keyset page at depth 200,000 (created_at)' => capture(fn () => $page($lead, [], 'created_at', $deepCursor)),
    // Added on ui-redesign: the status and name sorts and the last-contact filter.
    'Team lead, first page, sort by status' => capture(fn () => $page($lead, [], 'status', null, 'asc')),
    'Agent, first page, sort by status' => capture(fn () => $page($agent, [], 'status', null, 'asc')),
    'Team lead, first page, sort by name' => capture(fn () => $page($lead, [], 'name', null, 'asc')),
    'Agent, first page, sort by name' => capture(fn () => $page($agent, [], 'name', null, 'asc')),
    'Agent + last contact quiet (2+ weeks), first page' => capture(fn () => $page($agent, ['contacted' => 'quiet'])),
    'Team lead, search with no match (worst case)' => capture(fn () => $page($lead, ['search' => 'no-such-contact-zz'])),
    'Agent, search with no match' => capture(fn () => $page($agent, ['search' => 'no-such-contact-zz'])),
    'Team lead, status counts (no filter)' => capture(fn () => app(ContactStats::class)->forUser($lead, [])),
    'Agent, status counts' => capture(fn () => app(ContactStats::class)->forUser($agent, [])),
    // The same statement InteractionController::index() issues, for the contact's own agent
    // (the agent path is the one with the visibility subquery doing real work).
    'Timeline, first page of the busiest contact' => capture(function () use ($timelineContact, $timelineOwner) {
        return KeysetPaginator::paginate(
            query: $timelineContact->interactions()->getQuery()
                ->whereIn('contact_id', Contact::withTrashed()->visibleTo($timelineOwner)->whereKey($timelineContact->id)->select('id'))
                ->with('author:id,name'),
            sortColumn: 'occurred_at', direction: 'desc', perPage: 20, cursorToken: null, cursorSortName: 'occurred_at',
        );
    }),
    // Naive alternatives, for comparison (not used by the application):
    'NAIVE: OFFSET 200,000 (created_at)' => 'select * from `contacts` where `archived_at` is null order by `created_at` desc, `id` desc limit 26 offset 200000',
    'NAIVE: sort by MAX(interactions.occurred_at)' => 'select `contacts`.*, max(`interactions`.`occurred_at`) as `last_at` from `contacts` left join `interactions` on `interactions`.`contact_id` = `contacts`.`id` where `contacts`.`archived_at` is null group by `contacts`.`id` order by `last_at` desc, `contacts`.`id` desc limit 26',
];

$dir = __DIR__.'/results/mysql-'.preg_replace('/[^0-9.]/', '', explode('-', $version)[0]);
@mkdir($dir, 0775, true);
$summary = "# Benchmark results\n\nMySQL {$version}, {$counts['contacts']} contacts, {$counts['interactions']} interactions, "
    ."agent used: {$agent->email} ({$agent->assigned_contacts_count} contacts). Median of ".RUNS.' warm runs, measured '
    .'in PHP around the query (network to a local server included). Generated '.date('Y-m-d')." by benchmarks/run.php.\n\n"
    ."| Scenario | Median |\n|---|---|\n";
$explain = '';
foreach ($scenarios as $name => $sql) {
    fwrite(STDERR, "{$name}…\n");
    $result = measure($sql);
    $summary .= sprintf("| %s | %.2f ms |\n", $name, $result['median_ms']);
    $explain .= "## {$name}\n\n{$sql}\n\n{$result['explain']}\n\n";
}
file_put_contents("{$dir}/summary.md", $summary);
file_put_contents("{$dir}/explain.txt", $explain);
echo $summary;
