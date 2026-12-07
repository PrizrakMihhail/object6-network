import { createScanHandler } from './scan.ts';

Deno.serve(createScanHandler({
  readersJson: Deno.env.get('CHECKPOINT_READERS'),
  supabaseUrl: Deno.env.get('SUPABASE_URL'),
  serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
