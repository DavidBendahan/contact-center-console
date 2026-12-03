<?php

// No scheduled tasks. contacts:reconcile-last-interaction is run on demand: the API keeps
// contacts.last_interaction_at correct inside the write transaction, so drift can only come
// from writes that bypass the API, and those are the moment to run the repair.
