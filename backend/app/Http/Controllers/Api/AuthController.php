<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\LoginRequest;
use App\Http\Resources\UserResource;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

/**
 * Sanctum SPA (cookie) authentication. The session id lives in an HttpOnly cookie, so no
 * credential is ever readable by JavaScript. See DECISIONS 7.
 */
class AuthController extends Controller
{
    public function login(LoginRequest $request): UserResource
    {
        if (! Auth::guard('web')->attempt($request->validated())) {
            // Same message for unknown email and wrong password: no account enumeration.
            throw ValidationException::withMessages(['email' => 'These credentials do not match our records.']);
        }

        // New session id after login prevents session fixation.
        $request->session()->regenerate();

        return new UserResource(Auth::guard('web')->user());
    }

    public function me(Request $request): UserResource
    {
        return new UserResource($request->user());
    }

    public function logout(Request $request): Response
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->noContent();
    }
}
