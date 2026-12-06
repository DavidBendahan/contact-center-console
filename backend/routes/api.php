<?php

use App\Http\Controllers\Api\AgentController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CompanyController;
use App\Http\Controllers\Api\ContactAssignmentController;
use App\Http\Controllers\Api\ContactController;
use App\Http\Controllers\Api\InteractionController;
use App\Http\Middleware\EnsureExpectedUser;
use App\Http\Middleware\ThrottleLogin;
use Illuminate\Support\Facades\Route;

/*
| All routes are JSON. Authorization is enforced here and in policies, never only in the UI.
|
| Archived contacts: route-model binding excludes them by default. The routes that a team
| lead legitimately uses on an archived contact opt in with withTrashed(); ContactPolicy
| then answers 404 for agents and 403 for edits, so opting in never widens access.
*/

Route::prefix('auth')->group(function (): void {
    Route::post('login', [AuthController::class, 'login'])->middleware(ThrottleLogin::class);
    Route::middleware('auth:sanctum')->group(function (): void {
        Route::get('me', [AuthController::class, 'me']);
        Route::post('logout', [AuthController::class, 'logout'])->middleware(EnsureExpectedUser::class);
    });
});

Route::middleware(['auth:sanctum', 'throttle:api', EnsureExpectedUser::class])->group(function (): void {
    Route::get('agents', [AgentController::class, 'index']);
    Route::get('companies', [CompanyController::class, 'index']);

    Route::get('contacts/stats', [ContactController::class, 'stats']);
    Route::get('contacts', [ContactController::class, 'index']);
    Route::post('contacts', [ContactController::class, 'store']);
    Route::get('contacts/{contact}', [ContactController::class, 'show'])->withTrashed();
    Route::patch('contacts/{contact}', [ContactController::class, 'update'])->withTrashed();
    Route::delete('contacts/{contact}', [ContactController::class, 'destroy']);
    Route::post('contacts/{contact}/restore', [ContactController::class, 'restore'])->withTrashed();
    Route::put('contacts/{contact}/assignment', [ContactAssignmentController::class, 'update'])->withTrashed();

    Route::get('contacts/{contact}/interactions', [InteractionController::class, 'index'])->withTrashed();
    Route::post('contacts/{contact}/interactions', [InteractionController::class, 'store'])->withTrashed();
});
