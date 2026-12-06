<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\ListCompaniesRequest;
use App\Models\Contact;
use Illuminate\Http\JsonResponse;

/**
 * Company names already used on contacts, for the company picker in the contact form, so
 * people choose "Acme Logistics" instead of typing a fourth spelling of it. Company stays a
 * free-text field on the contact (no companies table): a name that is not here is simply
 * saved as typed. Only companies of contacts the user may see are offered (an agent's
 * suggestions come from their own customers), and archived contacts are left out.
 *
 * Matching is by the start of the name, case-insensitive, at most 8 names, alphabetical.
 * A prefix is a range on the (archived_at, company) index; matching any word inside the
 * name was measured 84 ms (team lead) to 260 ms (a 50k-contact agent) at 250k contacts,
 * against under 2 ms for a prefix (benchmarks/companies.php), so it is not offered.
 */
class CompanyController extends Controller
{
    public const LIMIT = 8;

    public function index(ListCompaniesRequest $request): JsonResponse
    {
        $search = trim((string) $request->validated('search'));

        $names = Contact::query()
            ->visibleTo($request->user())
            ->whereNull('archived_at')
            ->whereNotNull('company')
            ->where('company', '!=', '')
            ->when($search !== '', function ($query) use ($search): void {
                $term = addcslashes($search, '%_\\');
                $query->where('company', 'like', $term.'%');
            })
            ->distinct()
            ->orderBy('company')
            ->limit(self::LIMIT)
            ->pluck('company');

        return response()->json(['data' => $names->values()]);
    }
}
