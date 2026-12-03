<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\AgentDirectory;
use Illuminate\Http\JsonResponse;

class AgentController extends Controller
{
    public function index(AgentDirectory $directory): JsonResponse
    {
        $this->authorize('viewAgentDirectory', User::class);

        return response()->json(['data' => $directory->all()]);
    }
}
