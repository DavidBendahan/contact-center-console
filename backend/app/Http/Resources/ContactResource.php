<?php

namespace App\Http\Resources;

use App\Models\Contact;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Contact */
class ContactResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'email' => $this->email,
            'phone' => $this->phone,
            'company' => $this->company,
            'status' => $this->status->value,
            'assigned_agent_id' => $this->assigned_agent_id,
            'assigned_agent' => $this->whenLoaded('assignedAgent', fn () => $this->assignedAgent
                ? ['id' => $this->assignedAgent->id, 'name' => $this->assignedAgent->name]
                : null),
            'version' => $this->version,
            'last_interaction_at' => $this->last_interaction_at?->toIso8601ZuluString(),
            'archived_at' => $this->archived_at?->toIso8601ZuluString(),
            'created_at' => $this->created_at->toIso8601ZuluString(),
            'updated_at' => $this->updated_at->toIso8601ZuluString(),
        ];
    }
}
