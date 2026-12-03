<?php

use Illuminate\Support\Facades\Schedule;

// Safety net against drift in the denormalised contacts.last_interaction_at column:
// re-derive it for every contact that had an interaction logged in the last day.
Schedule::command('contacts:reconcile-last-interaction --since-hours=26')
    ->dailyAt('03:15')
    ->withoutOverlapping()
    ->onOneServer();
