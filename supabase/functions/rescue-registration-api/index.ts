import { serve } from "../_shared/http.ts";
import { register } from "../_shared/accounts.ts";

Deno.serve(serve(1_200_000, register));
