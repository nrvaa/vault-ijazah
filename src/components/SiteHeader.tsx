import { createSupabaseServerClient } from "@/lib/supabase/server";
import { FeatureLink } from "@/components/FeatureLink";

export async function SiteHeader() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <header className="border-b border-slate-200 bg-white">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 text-sm">
        <FeatureLink href="/" className="mr-auto font-semibold text-brand-900">
          🎓 Vault Ijazah Digital
        </FeatureLink>
        <FeatureLink href="/verify" className="text-slate-600 hover:text-brand-700">
          Verifikasi
        </FeatureLink>
        {user ? (
          <>
            <FeatureLink href="/issuer" className="text-slate-600 hover:text-brand-700">
              Dasbor
            </FeatureLink>
            <form action="/auth/signout" method="post">
              <button className="text-slate-600 hover:text-red-700">Keluar</button>
            </form>
          </>
        ) : (
          <FeatureLink href="/login" className="btn-primary">
            Masuk
          </FeatureLink>
        )}
      </nav>
    </header>
  );
}
