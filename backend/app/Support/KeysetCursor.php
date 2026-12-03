<?php

namespace App\Support;

use Illuminate\Validation\ValidationException;

/**
 * An opaque keyset-pagination position: "continue after the row whose sort value is X and
 * whose id is Y". Encoded as base64url JSON so the client stores and returns it without
 * ever constructing it, which keeps the sort implementation out of the frontend.
 *
 * The cursor records the sort it was issued for. Reusing a cursor under a different
 * sort would silently skip or repeat rows, so that is rejected instead.
 */
final readonly class KeysetCursor
{
    public function __construct(
        public string $sort,
        public string $direction,
        public ?string $value,
        public int $id,
    ) {}

    public function encode(): string
    {
        $json = json_encode(['s' => $this->sort, 'd' => $this->direction, 'v' => $this->value, 'id' => $this->id], JSON_THROW_ON_ERROR);

        return rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    }

    public static function decode(string $token, string $expectedSort, string $expectedDirection): self
    {
        $json = base64_decode(strtr($token, '-_', '+/'), true);
        $data = $json === false ? null : json_decode($json, true);

        $valid = is_array($data)
            && is_string($data['s'] ?? null)
            && is_string($data['d'] ?? null)
            && array_key_exists('v', $data)
            && (is_string($data['v']) || $data['v'] === null)
            && is_int($data['id'] ?? null);

        if (! $valid) {
            throw ValidationException::withMessages(['cursor' => 'The cursor is malformed.']);
        }

        if ($data['s'] !== $expectedSort || $data['d'] !== $expectedDirection) {
            throw ValidationException::withMessages([
                'cursor' => 'The cursor was issued for a different sort order. Restart from the first page.',
            ]);
        }

        return new self($data['s'], $data['d'], $data['v'], $data['id']);
    }
}
