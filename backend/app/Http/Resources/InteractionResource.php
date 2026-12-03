<?php

namespace App\Http\Resources;

use App\Models\Interaction;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Interaction */
class InteractionResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'contact_id' => $this->contact_id,
            'type' => $this->type->value,
            'timestamp' => $this->occurred_at->toIso8601ZuluString(),
            'note' => $this->note,
            'created_by' => $this->whenLoaded('author', fn () => $this->author
                ? ['id' => $this->author->id, 'name' => $this->author->name]
                : null),
            'created_at' => $this->created_at->toIso8601ZuluString(),
        ];
    }
}
