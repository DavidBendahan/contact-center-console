<?php

use Illuminate\Support\Facades\Route;

// This service is an API. The SPA is served by the frontend container.
Route::get('/', fn () => response()->json(['service' => 'contact-center-api', 'docs' => 'see README.md']));
