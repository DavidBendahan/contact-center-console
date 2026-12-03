<?php

namespace App\Policies;

use App\Models\User;

class UserPolicy
{
    /** The agent directory exists for assignment and filtering, which are team-lead tools. */
    public function viewAgentDirectory(User $user): bool
    {
        return $user->isTeamLead();
    }
}
