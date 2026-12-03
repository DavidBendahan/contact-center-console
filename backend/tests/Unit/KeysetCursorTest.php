<?php

namespace Tests\Unit;

use App\Support\KeysetCursor;
use Illuminate\Foundation\Testing\TestCase;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;

/** Boots the framework (validation messages need it) but never touches the database. */
class KeysetCursorTest extends TestCase
{
    public function test_a_cursor_round_trips_including_a_null_sort_value(): void
    {
        foreach (['2026-01-02 03:04:05', null] as $value) {
            $token = (new KeysetCursor('last_interaction_at', 'desc', $value, 42))->encode();
            $decoded = KeysetCursor::decode($token, 'last_interaction_at', 'desc');

            $this->assertSame($value, $decoded->value);
            $this->assertSame(42, $decoded->id);
            $this->assertMatchesRegularExpression('/^[A-Za-z0-9_-]+$/', $token, 'cursor must be URL-safe');
        }
    }

    public function test_a_cursor_is_rejected_under_a_different_sort_or_direction(): void
    {
        $token = (new KeysetCursor('created_at', 'desc', '2026-01-01 00:00:00', 1))->encode();

        foreach ([['last_interaction_at', 'desc'], ['created_at', 'asc']] as [$sort, $direction]) {
            try {
                KeysetCursor::decode($token, $sort, $direction);
                $this->fail("Cursor accepted under {$sort} {$direction}");
            } catch (ValidationException $e) {
                $this->assertArrayHasKey('cursor', $e->errors());
            }
        }
    }

    /** @return array<string, array{string}> */
    public static function malformed(): array
    {
        return [
            'not base64' => ['%%%'],
            'not json' => [rtrim(strtr(base64_encode('hello'), '+/', '-_'), '=')],
            'id is a string' => [rtrim(strtr(base64_encode('{"s":"created_at","d":"desc","v":null,"id":"1"}'), '+/', '-_'), '=')],
            'value is not a datetime' => [rtrim(strtr(base64_encode('{"s":"created_at","d":"desc","v":"1 OR 1=1","id":1}'), '+/', '-_'), '=')],
            'id is not positive' => [rtrim(strtr(base64_encode('{"s":"created_at","d":"desc","v":null,"id":0}'), '+/', '-_'), '=')],
            'missing value key' => [rtrim(strtr(base64_encode('{"s":"created_at","d":"desc","id":1}'), '+/', '-_'), '=')],
            'NUL byte in the value' => [rtrim(strtr(base64_encode('{"s":"created_at","d":"desc","v":"2026-01-01\\u0000 00:00:00","id":1}'), '+/', '-_'), '=')],
        ];
    }

    #[DataProvider('malformed')]
    public function test_malformed_cursors_are_a_validation_error_not_a_crash(string $token): void
    {
        $this->expectException(ValidationException::class);
        KeysetCursor::decode($token, 'created_at', 'desc');
    }
}
