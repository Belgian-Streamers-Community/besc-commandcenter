import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/auth/actions";
import { createClient } from "@/lib/supabase/server";
import "./web-tickets.css";

export const dynamic = "force-dynamic";

export default async function TicketsLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <main className="portal-page web-tickets">
      <header className="portal-header">
        <Link href="/tickets"><Image src="/besc-logo.png" width={170} height={56} alt="BESC" /></Link>
        <div><span>SUPPORT</span><strong>Tickets</strong></div>
        {user && <form action={signOut}><button>Uitloggen</button></form>}
      </header>
      <section className="portal-content">{children}</section>
    </main>
  );
}
