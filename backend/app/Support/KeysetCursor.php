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
        // Unescaped UTF-8 keeps a name-sort cursor short: a 255-letter name is at most 1,020
        // bytes (4 per letter), so the token stays under ListContactsRequest's 1,500 cap. With
        // \uXXXX escapes a long Hebrew or Arabic name would exceed it and the next page 422.
        $json = json_encode(['s' => $this->sort, 'd' => $this->direction, 'v' => $this->value, 'id' => $this->id], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    }

    public static function decode(string $token, string $expectedSort, string $expectedDirection): self
    {
        $json = base64_decode(strtr($token, '-_', '+/'), true);
        $data = $json === false ? null : json_decode($json, true);
        if (! is_array($data) || ! array_key_exists('v', $data)) {
            self::malformed();
        }

        $sort = $data['s'] ?? null;
        $direction = $data['d'] ?? null;
        $value = $data['v'];
        $id = $data['id'] ?? null;

        // The value goes into a SQL comparison (always as a bound parameter): it must have the
        // shape of the column it seeks on, and the id must be a real primary key.
        if (! is_string($sort) || ! is_string($direction) || ! is_int($id) || $id < 1
            || ! ($value === null || (is_string($value) && self::validValue($sort, $value)))) {
            self::malformed();
        }

        if ($sort !== $expectedSort || $direction !== $expectedDirection) {
            throw ValidationException::withMessages([
                'cursor' => 'The cursor was issued for a different sort order. Restart from the first page.',
            ]);
        }

        return new self($sort, $direction, $value, $id);
    }

    private static function malformed(): never
    {
        throw ValidationException::withMessages(['cursor' => 'The cursor is malformed.']);
    }

    private static function validValue(string $sort, string $value): bool
    {
        return match ($sort) {
            'status' => preg_match('/^[1-4]$/D', $value) === 1, // status_rank
            'name' => mb_strlen($value) <= 255 && ! str_contains($value, "\0"),
            default => self::isDatabaseDatetime($value),
        };
    }

    private static function isDatabaseDatetime(string $value): bool
    {
        // Check the exact shape first: createFromFormat() throws (ValueError) on input such
        // as a NUL byte, which would otherwise surface as a 500 instead of a 422.
        if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/D', $value) !== 1) {
            return false;
        }
        $parsed = \DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $value);

        return $parsed !== false && $parsed->format('Y-m-d H:i:s') === $value;
    }
}
