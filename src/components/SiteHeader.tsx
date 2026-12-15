import { createSupabaseServerClient } from "@/lib/supabase/server";
import { FeatureLink } from "@/components/FeatureLink";
import { GraduationCapIcon } from "./Icons";

/** Status login hanya untuk tampilan menu. Bila Supabase/env bermasalah, anggap belum login
 *  agar halaman publik (beranda, verifikasi) tetap bisa dibuka. Otorisasi tetap di server. */
async function isLoggedIn(): Promise<boolean> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    console.error("[SiteHeader] NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY belum di-set.");
    return false;
  }
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return Boolean(user);
  } catch (err) {
    console.error("[SiteHeader] gagal membaca sesi:", err instanceof Error ? err.message : err);
    return false;
  }
}

export async function SiteHeader() {
  const user = await isLoggedIn();

  return (
    <header className="border-b border-slate-200 bg-white">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 text-sm">
        <FeatureLink href="/" className="mr-auto flex items-center gap-2 font-semibold text-brand-900">
          <GraduationCapIcon className="h-5 w-5 text-brand-600" />
          Vault Ijazah Digital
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
