// extrair-pitch — edge function do Supabase `monco`. A lógica está em nucleo.mjs (testada em Node).
// Segredos (painel → Edge Functions → Secrets): ANTHROPIC_API_KEY (opcional: a chave do monco por omissão),
// CASCA_ORIGENS (opcional: origens com CORS, por omissão https://nimble.monco.io).
// SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY são postos pelo Supabase.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { tratar } from "./nucleo.mjs";

Deno.serve((req: Request) =>
  tratar(req, {
    env: Deno.env.toObject(),
    fetch,
    claude: (apiKey: string) => new Anthropic({ apiKey, maxRetries: 1, timeout: 120_000 }),
  })
);
