import { createClient } from "./server";

/**
 * Guards the routes an import is made of. Importing needs an account, and
 * hiding the button does not enforce that: these routes fetch from YouTube and
 * Songsterr on our servers for anyone who calls them.
 *
 * Returns the 401 to send back, or `null` to carry on. A build with no Supabase
 * project has no accounts to require, so it stays open; that is local
 * development, where songs live in the browser.
 */
export async function requireUser(message = "Sign in to import songs."): Promise<Response | null> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ) {
    return null;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return null;
  return Response.json({ error: message }, { status: 401 });
}
