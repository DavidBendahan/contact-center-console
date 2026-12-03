<?php

namespace Tests\Unit;

use App\Models\Contact;
use PHPUnit\Framework\TestCase;

class PhoneNormalizationTest extends TestCase
{
    public function test_formatting_is_removed_so_search_ignores_it(): void
    {
        $this->assertSame('0545581234', Contact::normalizePhone('054-558 1234'));
        $this->assertSame('972545581234', Contact::normalizePhone('+972 (54) 558-1234'));
        $this->assertNull(Contact::normalizePhone('---'));
        $this->assertNull(Contact::normalizePhone(null));
    }
}
